// GenTactix V2 frontend · L1 实战实景地表渲染器（WebGL2 世界空间无缝材质平铺 + 双三次平滑高程 + 解析等高线）
// 仅在 field 实战模式激活；彻底替换旧版 2048×2048 / 192×192 糊块烘焙，0.6x~36x 全倍率锐利且零平移重绘。

import {
  Assets,
  BufferImageSource,
  Container,
  GlProgram,
  Mesh,
  MeshGeometry,
  Shader,
  Texture,
} from 'pixi.js';
import type { TerrainModel } from '../engine/types';

const ATLAS_URL = '/assets/field/terrain/mc_terrain_atlas.png';
/** 每块 Minecraft 16×16 砖块在世界空间中的真实边长（米） */
const TILE_SIZE_M = 3.0;

const VERT_SRC = `#version 300 es
precision highp float;
in vec2 aPosition;
in vec2 aUV;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
out vec2 vUV;
out vec2 vWorldPos;
void main() {
  vUV = aUV;
  vWorldPos = aPosition;
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
in vec2 vUV;
in vec2 vWorldPos;
uniform sampler2D uAtlas;
uniform sampler2D uDataTex;
uniform vec4 uTerrainParams; // (cols, rows, elevRangeM, tileSizeM)
uniform vec4 uContourParams; // (minorStepM, majorStepM, minorAlpha, majorAlpha)
out vec4 fragColor;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

vec4 fetchCell(vec2 cellCoord, vec2 gridSize) {
  vec2 clamped = clamp(cellCoord, vec2(0.0), gridSize - 1.0);
  return texture(uDataTex, (clamped + 0.5) / gridSize);
}

float decodeElev(vec4 d, float elevRange) {
  return (d.r * 255.0 + d.g * (255.0 / 256.0)) / 255.0 * elevRange;
}

float catmullRom(float p0, float p1, float p2, float p3, float t) {
  float t2 = t * t;
  float t3 = t2 * t;
  return 0.5 * (
    (2.0 * p1) +
    (-p0 + p2) * t +
    (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 +
    (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3
  );
}

float sampleElevBicubic(vec2 uv, vec2 gridSize, float elevRange) {
  vec2 gc = uv * gridSize - 0.5;
  vec2 base = floor(gc);
  vec2 f = fract(gc);
  float rows[4];
  for (int j = -1; j <= 2; j++) {
    float e0 = decodeElev(fetchCell(base + vec2(-1.0, float(j)), gridSize), elevRange);
    float e1 = decodeElev(fetchCell(base + vec2( 0.0, float(j)), gridSize), elevRange);
    float e2 = decodeElev(fetchCell(base + vec2( 1.0, float(j)), gridSize), elevRange);
    float e3 = decodeElev(fetchCell(base + vec2( 2.0, float(j)), gridSize), elevRange);
    rows[j + 1] = catmullRom(e0, e1, e2, e3, f.x);
  }
  return catmullRom(rows[0], rows[1], rows[2], rows[3], f.y);
}

vec3 sampleAtlasKind(int kind, vec2 worldPos, float tileSizeM) {
  int k = clamp(kind, 0, 7);
  float col = float(k - (k / 4) * 4);
  float row = float(k / 4);
  vec2 tileCoord = worldPos / tileSizeM;
  vec2 localUv = fract(tileCoord);
  vec2 inset = vec2(1.0 / 64.0);
  vec2 safeUv = mix(inset, 1.0 - inset, localUv);
  vec2 atlasUv = (vec2(col, row) + safeUv) / vec2(4.0, 2.0);
  // Use continuous pre-fract derivatives in textureGrad to eliminate 1px tile-seam mipmap lines
  vec2 ddx = dFdx(tileCoord) * (1.0 - 2.0 / 64.0) / vec2(4.0, 2.0);
  vec2 ddy = dFdy(tileCoord) * (1.0 - 2.0 / 64.0) / vec2(4.0, 2.0);
  return textureGrad(uAtlas, atlasUv, ddx, ddy).rgb;
}

void main() {
  vec2 gridSize = uTerrainParams.xy;
  float elevRange = max(1.0, uTerrainParams.z);
  float tileSizeM = max(0.5, uTerrainParams.w);

  // 1. Organic border perturbation so 8m biome transitions curve naturally (zero harsh grid stairs)
  float n1 = valueNoise(vWorldPos * 0.14) - 0.5;
  float n2 = valueNoise(vWorldPos * 0.37 + 19.3) - 0.5;
  vec2 warpedGrid = vUV * gridSize - 0.5 + vec2(n1 * 0.28 + n2 * 0.12, n2 * 0.28 - n1 * 0.12);
  vec2 b0 = floor(warpedGrid);
  vec2 bf = fract(warpedGrid);
  vec2 sbf = bf * bf * (3.0 - 2.0 * bf);

  int k00 = int(floor(fetchCell(b0 + vec2(0.0, 0.0), gridSize).b * 8.0));
  int k10 = int(floor(fetchCell(b0 + vec2(1.0, 0.0), gridSize).b * 8.0));
  int k01 = int(floor(fetchCell(b0 + vec2(0.0, 1.0), gridSize).b * 8.0));
  int k11 = int(floor(fetchCell(b0 + vec2(1.0, 1.0), gridSize).b * 8.0));

  vec3 c00 = sampleAtlasKind(k00, vWorldPos, tileSizeM);
  vec3 c10 = sampleAtlasKind(k10, vWorldPos, tileSizeM);
  vec3 c01 = sampleAtlasKind(k01, vWorldPos, tileSizeM);
  vec3 c11 = sampleAtlasKind(k11, vWorldPos, tileSizeM);

  vec3 baseCol = mix(mix(c00, c10, sbf.x), mix(c01, c11, sbf.x), sbf.y);

  // Subtle macro variation across wide plains to break tile repetition from far zoom
  float macroNoise = valueNoise(vWorldPos * 0.032) * 0.65 + valueNoise(vWorldPos * 0.095) * 0.35;
  baseCol *= mix(0.92, 1.06, macroNoise);

  // 2. Smooth 16-bit bicubic elevation + gentle NW hillshading
  float elev = sampleElevBicubic(vUV, gridSize, elevRange);
  vec2 eps = 1.0 / gridSize;
  float ex = sampleElevBicubic(vUV + vec2(eps.x, 0.0), gridSize, elevRange) - elev;
  float ey = sampleElevBicubic(vUV + vec2(0.0, eps.y), gridSize, elevRange) - elev;
  vec3 normal = normalize(vec3(-ex * 0.18, -ey * 0.18, 1.0));
  float shade = dot(normal, normalize(vec3(-0.55, -0.60, 0.92)));
  baseCol *= clamp(0.86 + shade * 0.22, 0.84, 1.09);

  // 3. Infinitely crisp analytical contours via screen-space derivatives (fwidth)
  float fw = max(fwidth(elev), 1e-4);
  float minorStep = uContourParams.x;
  float majorStep = uContourParams.y;
  float dMinor = abs(fract(elev / minorStep + 0.5) - 0.5) * minorStep / fw;
  float dMajor = abs(fract(elev / majorStep + 0.5) - 0.5) * majorStep / fw;
  float minorLine = (1.0 - smoothstep(0.55, 1.45, dMinor)) * uContourParams.z;
  float majorLine = (1.0 - smoothstep(0.65, 1.65, dMajor)) * uContourParams.w;
  // Suppress contours on flat zero-elevation floor and open water
  float waterWeight =
    (k00 == 3 ? 1.0 : 0.0) * (1.0 - sbf.x) * (1.0 - sbf.y) +
    (k10 == 3 ? 1.0 : 0.0) * sbf.x * (1.0 - sbf.y) +
    (k01 == 3 ? 1.0 : 0.0) * (1.0 - sbf.x) * sbf.y +
    (k11 == 3 ? 1.0 : 0.0) * sbf.x * sbf.y;
  float contourMask = smoothstep(0.25, 1.2, elev) * (1.0 - smoothstep(0.15, 0.55, waterWeight));
  float lineAlpha = max(minorLine, majorLine) * contourMask;
  vec3 contourInk = vec3(0.18, 0.16, 0.13);
  vec3 finalCol = mix(baseCol, contourInk, lineAlpha);

  fragColor = vec4(finalCol, 1.0);
}
`;

function buildTerrainDataTexture(terrain: TerrainModel): {
  tex: Texture;
  cols: number;
  rows: number;
  elevRangeM: number;
} {
  const bin = terrain.binary;
  const cols = bin ? Math.max(2, bin.cols) : 96;
  const rows = bin ? Math.max(2, bin.rows) : 96;
  const raw = new Uint8Array(cols * rows * 4);

  let maxElev = 1.0;
  if (bin) {
    for (let i = 0; i < bin.elevationM.length; i++) {
      const e = bin.elevationM[i] ?? 0;
      if (e > maxElev) maxElev = e;
    }
    for (let i = 0; i < cols * rows; i++) {
      const elev = Math.max(0, bin.elevationM[i] ?? 0);
      const q16 = Math.max(0, Math.min(65535, Math.round((elev / maxElev) * 65535)));
      const kind = Math.max(0, Math.min(7, bin.kind[i] ?? 0));
      const off = i * 4;
      raw[off] = (q16 >> 8) & 0xff;
      raw[off + 1] = q16 & 0xff;
      raw[off + 2] = Math.round(((kind + 0.5) / 8) * 255);
      raw[off + 3] = 255;
    }
  } else {
    // Fallback synthesis from hills/patches/river when mock terrain lacks binary array
    const cellW = terrain.widthM / cols;
    const cellH = terrain.heightM / rows;
    const elevBuf = new Float32Array(cols * rows);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const wx = (c + 0.5) * cellW;
        const wy = (r + 0.5) * cellH;
        let h = 0;
        for (const hill of terrain.hills) {
          const d2 = (wx - hill.center.x) ** 2 + (wy - hill.center.y) ** 2;
          const r2 = Math.max(16, hill.radiusM * hill.radiusM);
          h += hill.heightM * Math.exp(-d2 / (0.65 * r2));
        }
        elevBuf[r * cols + c] = h;
        if (h > maxElev) maxElev = h;
      }
    }
    for (let i = 0; i < cols * rows; i++) {
      const q16 = Math.max(0, Math.min(65535, Math.round((elevBuf[i]! / maxElev) * 65535)));
      const off = i * 4;
      raw[off] = (q16 >> 8) & 0xff;
      raw[off + 1] = q16 & 0xff;
      raw[off + 2] = Math.round((0.5 / 8) * 255);
      raw[off + 3] = 255;
    }
  }

  const source = new BufferImageSource({
    resource: raw,
    width: cols,
    height: rows,
    format: 'rgba8unorm',
    scaleMode: 'nearest',
    addressMode: 'clamp-to-edge',
    autoGenerateMipmaps: false,
  });
  return { tex: new Texture({ source }), cols, rows, elevRangeM: maxElev };
}

export class PixiFieldTerrainLayer {
  public readonly container = new Container();
  private atlasTex: Texture | null = null;
  private atlasLoading = false;
  private dataTex: Texture | null = null;
  private mesh: Mesh<MeshGeometry, Shader> | null = null;
  private lastTerrain: TerrainModel | null = null;
  private onReadyCallback?: () => void;

  public setOnReady(cb: () => void): void {
    this.onReadyCallback = cb;
  }

  public isReady(): boolean {
    return Boolean(this.atlasTex && this.mesh);
  }

  public preloadAtlas(): void {
    if (this.atlasTex || this.atlasLoading || typeof window === 'undefined') return;
    if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) return;
    this.atlasLoading = true;
    void Assets.load<Texture>(ATLAS_URL)
      .then((tex) => {
        tex.source.scaleMode = 'linear';
        tex.source.autoGenerateMipmaps = true;
        tex.source.addressMode = 'clamp-to-edge';
        tex.source.style.update();
        this.atlasTex = tex;
        this.atlasLoading = false;
        if (this.lastTerrain) this.rebuild(this.lastTerrain);
        this.onReadyCallback?.();
      })
      .catch(() => {
        this.atlasLoading = false;
      });
  }

  public rebuild(terrain: TerrainModel): boolean {
    this.lastTerrain = terrain;
    this.preloadAtlas();
    if (!this.atlasTex) return false;

    const { tex: nextDataTex, cols, rows, elevRangeM } = buildTerrainDataTexture(terrain);
    const oldData = this.dataTex;
    this.dataTex = nextDataTex;

    const w = Math.max(1, terrain.widthM);
    const h = Math.max(1, terrain.heightM);
    const geom = new MeshGeometry({
      positions: new Float32Array([0, 0, w, 0, w, h, 0, h]),
      uvs: new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]),
      indices: new Uint32Array([0, 1, 2, 0, 2, 3]),
    });
    geom.batchMode = 'no-batch';

    const shader = new Shader({
      glProgram: GlProgram.from({
        vertex: VERT_SRC,
        fragment: FRAG_SRC,
        name: 'gentactix-field-mc-terrain',
      }),
      resources: {
        uAtlas: this.atlasTex.source,
        uDataTex: nextDataTex.source,
        terrainUniforms: {
          uTerrainParams: {
            value: new Float32Array([cols, rows, elevRangeM, TILE_SIZE_M]),
            type: 'vec4<f32>',
          },
          uContourParams: {
            value: new Float32Array([2.5, 10.0, 0.14, 0.28]),
            type: 'vec4<f32>',
          },
        },
      },
    });

    if (this.mesh) {
      const oldShader = this.mesh.shader;
      this.mesh.removeFromParent();
      this.mesh.destroy({ children: true });
      oldShader?.destroy();
      this.mesh = null;
    }
    this.mesh = new Mesh({ geometry: geom, shader });
    this.container.addChild(this.mesh);
    oldData?.destroy(true);
    return true;
  }

  public destroy(): void {
    if (this.mesh) {
      const oldShader = this.mesh.shader;
      this.mesh.destroy({ children: true });
      oldShader?.destroy();
      this.mesh = null;
    }
    this.dataTex?.destroy(true);
    this.dataTex = null;
    this.container.destroy({ children: true });
  }
}
