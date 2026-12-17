// GenTactix V2 frontend · PixiJS v8 静态与环境层模块（L0 铺底 / L1 高清静态地形 / L2 破坏 / L3 AO / L7 天气 / L9 气氛组）
// 原则：全走原生 Pixi 场景图与一次性静态纹理，平移缩放零 Canvas 重绘、零 texSubImage2D 上传。

import { Container, Graphics, Sprite, Texture, TilingSprite } from 'pixi.js';
import { getArtImage } from '../art/assetLoader';
import { THEME_TOKENS } from '../art/themeTokens';
import type { TerrainModel, WorldSnapshot } from '../engine/types';
import type { WeatherMode } from '../store/layerStore';
import { renderLayer1BaseMap, type MapViewMode } from './canvasLayers';
import { hexToPixiColor } from './pixiDrawingHelpers';

const artTextureCache = new WeakMap<HTMLImageElement, Texture>();

export function getCachedArtTexture(img: HTMLImageElement | null | undefined): Texture | null {
  if (!img) return null;
  let tex = artTextureCache.get(img);
  if (!tex) {
    tex = Texture.from(img);
    artTextureCache.set(img, tex);
  }
  return tex;
}

/** 视口全屏铺底（确保任意缩放平移绝不露黑边） */
export function updateViewportBackground(g: Graphics, widthPx: number, heightPx: number, mapViewMode: MapViewMode): void {
  g.clear();
  const color = mapViewMode === 'tactical' ? hexToPixiColor(THEME_TOKENS.terrainPaper, 0xddd7bd) : 0x8b9571;
  g.rect(0, 0, Math.max(1, widthPx), Math.max(1, heightPx)).fill({ color, alpha: 1 });
}

/** L1 基础地形唯一静态离屏烘焙（最大边限制 2048px 保护老旧核显，2.5x 缩放仍锐利） */
export function bakeL1TerrainTexture(terrain: TerrainModel, mapViewMode: MapViewMode): Texture | null {
  if (typeof document === 'undefined') return null;
  const wM = Math.max(1, terrain.widthM);
  const hM = Math.max(1, terrain.heightM);
  const maxDim = 2048;
  const targetScale = Math.min(maxDim / wM, maxDim / hM, 3.0);
  const bakeW = Math.max(64, Math.round(wM * targetScale));
  const bakeH = Math.max(64, Math.round(hM * targetScale));

  const canvas = document.createElement('canvas');
  canvas.width = bakeW;
  canvas.height = bakeH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  renderLayer1BaseMap(
    ctx,
    terrain,
    {
      widthPx: bakeW,
      heightPx: bakeH,
      worldWidthM: wM,
      worldHeightM: hM,
      camera: { zoom: 1, panX: 0, panY: 0 },
    },
    mapViewMode,
  );
  return Texture.from(canvas);
}

/** L2 地形破坏层（世界米制坐标，挂在 worldContainer 下，平移缩放零重绘） */
export function rebuildL2Destruction(
  spriteLayer: Container,
  g: Graphics,
  snapshot: WorldSnapshot,
): void {
  g.clear();
  const removed = spriteLayer.removeChildren();
  for (const child of removed) {
    child.destroy({ children: true, texture: false });
  }

  for (const d of snapshot.destruction) {
    const r = Math.max(2, d.radiusM);
    if (d.kind === 'crater' || d.kind === 'scorch') {
      const decalTex = getCachedArtTexture(getArtImage(d.kind === 'scorch' ? 'decal.scorch' : 'decal.crater'));
      if (decalTex) {
        const sp = new Sprite(decalTex);
        sp.anchor.set(0.5);
        sp.position.set(d.pos.x, d.pos.y);
        sp.width = r * 2;
        sp.height = r * 2;
        spriteLayer.addChild(sp);
        continue;
      }
      g.circle(d.pos.x, d.pos.y, r).fill({ color: 0x544030, alpha: 0.42 });
      g.circle(d.pos.x, d.pos.y, r * 0.58).fill({ color: 0x261c16, alpha: 0.72 });
      g.circle(d.pos.x, d.pos.y, r * 0.48).stroke({ width: 1.2, color: 0x2a2018, alpha: 0.72 });
    } else if (d.kind === 'foxhole' || d.kind === 'trench') {
      const pts = d.points && d.points.length >= 2 ? d.points : [d.pos, { x: d.pos.x + 14, y: d.pos.y }];
      const decalTex = getCachedArtTexture(getArtImage(d.kind === 'trench' ? 'decal.trench' : 'decal.foxhole'));
      if (decalTex && pts.length >= 2) {
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = pts[i]!;
          const p1 = pts[i + 1]!;
          const len = Math.hypot(p1.x - p0.x, p1.y - p0.y) || r * 2;
          const sp = new Sprite(decalTex);
          sp.anchor.set(0.5);
          sp.position.set((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
          sp.rotation = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          sp.width = len;
          sp.height = r * 0.9;
          spriteLayer.addChild(sp);
        }
        continue;
      }
      g.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]!.x, pts[i]!.y);
      g.stroke({ width: d.kind === 'trench' ? 5.2 : 3.8, color: 0x5c4936, alpha: 0.95, cap: 'round', join: 'round' });
      g.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]!.x, pts[i]!.y);
      g.stroke({ width: 2.0, color: 0x31261b, alpha: 0.95, cap: 'round', join: 'round' });
    }
  }
}

/** L3 环境光遮蔽层（世界米制坐标，挂在 worldContainer 下，平移缩放零重绘） */
export function rebuildL3AmbientOcclusion(
  spriteLayer: Container,
  g: Graphics,
  terrain: TerrainModel,
): void {
  g.clear();
  const removed = spriteLayer.removeChildren();
  for (const child of removed) {
    child.destroy({ children: true, texture: false });
  }

  const aoTex = getCachedArtTexture(getArtImage('map.ao'));
  if (aoTex) {
    const sp = new Sprite(aoTex);
    sp.position.set(0, 0);
    sp.width = terrain.widthM;
    sp.height = terrain.heightM;
    sp.alpha = 0.45;
    spriteLayer.addChild(sp);
    return;
  }

  for (const hill of terrain.hills) {
    const r = Math.max(4, hill.radiusM * 0.9);
    g.circle(hill.center.x + 16, hill.center.y + 18, r).fill({ color: 0x20241c, alpha: 0.08 });
    g.circle(hill.center.x + 16, hill.center.y + 18, r * 0.62).fill({ color: 0x20241c, alpha: 0.11 });
  }

  if (terrain.river.length >= 2) {
    g.moveTo(terrain.river[0]!.x, terrain.river[0]!.y);
    for (let i = 1; i < terrain.river.length; i++) {
      g.lineTo(terrain.river[i]!.x, terrain.river[i]!.y);
    }
    g.stroke({ width: 22, color: 0x182226, alpha: 0.15, cap: 'round', join: 'round' });
  }
}

/** L7 世界特效 A 层（屏幕空间原生 Graphics，仅天气/昼夜/窗口尺寸改变时重建） */
export function rebuildL7Weather(
  g: Graphics,
  widthPx: number,
  heightPx: number,
  enabled: boolean,
  weather: WeatherMode,
  night: boolean,
): void {
  g.clear();
  if (!enabled) return;

  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);

  if (night) {
    g.rect(0, 0, w, h).fill({ color: 0x0f172a, alpha: 0.34 });
  }

  if (weather === 'fog') {
    // 不铺整屏灰白雾膜，避免遮暗原始地形/底图纹理
  } else if (weather === 'rain') {
    for (let x = 20; x < w; x += 40) {
      for (let y = 16; y < h; y += 48) {
        g.moveTo(x, y).lineTo(x - 6, y + 16);
      }
    }
    g.stroke({ width: 1, color: 0x94a3b8, alpha: 0.42 });
  } else {
    for (let x = 24; x < w; x += 52) {
      for (let y = 20; y < h; y += 50) {
        g.circle(x + ((y * 7) % 19), y, 2);
      }
    }
    g.fill({ color: 0xffffff, alpha: 0.55 });
  }

  // 照明弹局部柔和暖光（同心半透明原生圆）
  const fx = w * 0.65;
  const fy = h * 0.35;
  g.circle(fx, fy, 150).fill({ color: 0xfef08a, alpha: 0.06 });
  g.circle(fx, fy, 92).fill({ color: 0xfef08a, alpha: 0.09 });
  g.circle(fx, fy, 42).fill({ color: 0xfef08a, alpha: 0.08 });
}

/** 一次性生成 128×128 粗糙纸纤维噪点纹理（供 L9 TilingSprite GPU 平铺，真实干涩纸肌理） */
export function createPaperNoiseTexture(): Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const img = ctx.createImageData(128, 128);
  let seed = 1337;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const roll = seed & 0xff;
    const v = roll > 136 ? 216 : roll < 104 ? 46 : 132;
    img.data[i] = v;
    img.data[i + 1] = Math.max(0, v - 8);
    img.data[i + 2] = Math.max(0, v - 18);
    img.data[i + 3] = roll > 180 || roll < 68 ? 30 : 12;
  }
  ctx.putImageData(img, 0, 0);
  // 细微棉麻纸短纤维划丝，打破单一像素噪点均匀感
  ctx.lineWidth = 0.8;
  for (let f = 0; f < 46; f++) {
    seed = (seed * 16807) % 2147483647;
    const fx = seed % 128;
    seed = (seed * 16807) % 2147483647;
    const fy = seed % 128;
    seed = (seed * 16807) % 2147483647;
    const ang = ((seed % 360) * Math.PI) / 180;
    const len = 3 + (f % 5);
    ctx.strokeStyle = f % 2 === 0 ? 'rgba(42, 34, 24, 0.16)' : 'rgba(244, 236, 214, 0.14)';
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx + Math.cos(ang) * len, fy + Math.sin(ang) * len);
    ctx.stroke();
  }
  return Texture.from(c);
}

/** 一次性生成 256×256 径向暗角纹理（GPU 双线性拉伸满屏，零全屏纹理上传） */
export function createVignetteTexture(mode: MapViewMode): Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 128, 72, 128, 128, 154);
  if (mode === 'tactical') {
    grad.addColorStop(0, 'rgba(60, 52, 36, 0)');
    grad.addColorStop(1, 'rgba(72, 62, 44, 0.24)');
  } else {
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, 'rgba(10, 9, 8, 0.42)');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return Texture.from(c);
}

/** 一次性生成 256×256 主图近距感知圆软边雾纹理（中间透明、外缘暗雾） */
export function createFieldVisionFogTexture(): Texture | null {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  const grad = ctx.createRadialGradient(128, 128, 82, 128, 128, 128);
  grad.addColorStop(0, 'rgba(13, 20, 25, 0)');
  grad.addColorStop(1, 'rgba(13, 20, 25, 0.76)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 256);
  return Texture.from(c);
}

export interface L9AtmosphereRig {
  container: Container;
  paperTiling: TilingSprite | null;
  vignetteSprite: Sprite | null;
  noiseTex: Texture | null;
  fieldVigTex: Texture | null;
  tacticalVigTex: Texture | null;
}

export function createL9AtmosphereRig(widthPx: number, heightPx: number): L9AtmosphereRig {
  const container = new Container();
  const noiseTex = createPaperNoiseTexture();
  const grainTex = getCachedArtTexture(getArtImage('fx.paper_grain'));
  const fieldVigTex = createVignetteTexture('field');
  const tacticalVigTex = createVignetteTexture('tactical');

  let paperTiling: TilingSprite | null = null;
  const activePaperTex = grainTex ?? noiseTex;
  if (activePaperTex) {
    paperTiling = new TilingSprite({ texture: activePaperTex, width: widthPx, height: heightPx });
    container.addChild(paperTiling);
  }

  let vignetteSprite: Sprite | null = null;
  if (fieldVigTex) {
    vignetteSprite = new Sprite(fieldVigTex);
    vignetteSprite.width = widthPx;
    vignetteSprite.height = heightPx;
    container.addChild(vignetteSprite);
  }

  return { container, paperTiling, vignetteSprite, noiseTex, fieldVigTex, tacticalVigTex };
}

export function updateL9AtmosphereRig(
  rig: L9AtmosphereRig,
  widthPx: number,
  heightPx: number,
  enabled: boolean,
  mapViewMode: MapViewMode,
): void {
  rig.container.visible = enabled;
  const w = Math.max(1, widthPx);
  const h = Math.max(1, heightPx);

  if (rig.paperTiling) {
    const preferredTex = getCachedArtTexture(getArtImage('fx.paper_grain')) ?? rig.noiseTex;
    if (preferredTex && rig.paperTiling.texture !== preferredTex) {
      rig.paperTiling.texture = preferredTex;
    }
    rig.paperTiling.visible = enabled;
    rig.paperTiling.alpha = mapViewMode === 'tactical' ? 0.52 : 0.34;
    rig.paperTiling.width = w;
    rig.paperTiling.height = h;
  }

  if (rig.vignetteSprite) {
    rig.vignetteSprite.visible = false;
    rig.vignetteSprite.width = w;
    rig.vignetteSprite.height = h;
  }
}

export function destroyL9AtmosphereRig(rig: L9AtmosphereRig): void {
  rig.noiseTex?.destroy(true);
  rig.fieldVigTex?.destroy(true);
  rig.tacticalVigTex?.destroy(true);
}
