// GenTactix V2 frontend · PixiJS v8 L4 走表特效与真实 I 场迷雾子模块（支持红方 I 场雾 ↔ 裁判全图视角）

import { Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import type { IFieldTriplet, Team, TickPlayback, UnitState, Vec2, WorldSnapshot } from '../engine/types';
import type { MapViewMode } from './canvasLayers';
import { drawDashedCircle, drawDashedPolyline } from './pixiDrawingHelpers';
import { PIXI_FONT_PRINT } from './pixiInkText';
import { createFieldVisionFogTexture } from './pixiStaticLayers';

export function syncL4PlaybackEffects(
  fxG: Graphics,
  fxLabels: Container,
  snapshot: WorldSnapshot,
  playback: TickPlayback | null,
  elapsedMs: number,
  inLocalField: (p: Vec2) => boolean,
  invScale: number,
): void {
  fxG.clear();
  const oldLabels = fxLabels.removeChildren();
  for (const c of oldLabels) c.destroy({ children: true, texture: false });
  if (!playback) return;

  for (const ch of playback.changes) {
    if (ch.type === 'destruction' && ch.ms <= elapsedMs && elapsedMs - ch.ms <= 1600) {
      const age = (elapsedMs - ch.ms) / 1600;
      const r = ch.item.radiusM * (0.4 + age * 1.9);
      fxG.circle(ch.item.pos.x, ch.item.pos.y, r).stroke({ width: 3 * (1 - age * 0.6) * invScale, color: 0xf97316, alpha: 1 - age });
      fxG.circle(ch.item.pos.x, ch.item.pos.y, r * 0.45).fill({ color: 0xfef08a, alpha: 0.45 * (1 - age) });
    }
    if (ch.type === 'unit' && ch.ms <= elapsedMs && elapsedMs - ch.ms <= 1800) {
      const u = snapshot.units.find((x) => x.id === ch.unitId);
      if (!u) continue;
      const age = (elapsedMs - ch.ms) / 1800;
      const label = ch.field === 'soldiers' ? `人数→${ch.value}` : ch.field === 'ammo' ? `弹药 ${ch.value}` : `压制 ${ch.value}%`;
      const fill = ch.field === 'soldiers' ? '#dc2626' : ch.field === 'suppression' ? '#ea580c' : '#f59e0b';
      const pulseColor = ch.field === 'soldiers' ? 0xdc2626 : ch.field === 'suppression' ? 0xea580c : 0xf59e0b;
      if (ch.field === 'soldiers' || ch.field === 'suppression') {
        fxG
          .circle(u.pos.x, u.pos.y, (8 + age * 20) * invScale)
          .stroke({ width: 2.2 * (1 - age * 0.7) * invScale, color: pulseColor, alpha: 0.85 * (1 - age) });
      }
      const txt = new Text({ text: label, style: { fontFamily: PIXI_FONT_PRINT, fontSize: 11, fontWeight: 'bold', fill } });
      txt.anchor.set(0.5);
      txt.alpha = 1 - age;
      txt.position.set(u.pos.x, u.pos.y - (22 + age * 18) * invScale);
      txt.scale.set(invScale);
      fxLabels.addChild(txt);
    }
  }

  // DirectCone 通量走廊 + 曳光弹迹 + 炮口/着点脉冲火花
  for (const u of snapshot.units) {
    if (!inLocalField(u.pos) || u.activity.type !== 'fire') continue;
    const dx = u.activity.target.x - u.pos.x;
    const dy = u.activity.target.y - u.pos.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 1) continue;

    const ang = Math.atan2(dy, dx);
    const isVeh = Boolean(u.isVehicle || u.role === 'armored_vehicle');
    const halfAngle = isVeh ? 0.045 : 0.075;
    const spreadEnd = Math.max(3, Math.min(isVeh ? 16 : 26, dist * Math.tan(halfAngle)));
    const nx = -Math.sin(ang);
    const ny = Math.cos(ang);
    const muzzleOffset = isVeh ? 3.8 : 1.0;
    const sx = u.pos.x + Math.cos(ang) * muzzleOffset;
    const sy = u.pos.y + Math.sin(ang) * muzzleOffset;
    const tx = u.activity.target.x;
    const ty = u.activity.target.y;

    const coneColor = u.team === 'blue' ? 0xf87171 : 0xfacc15;
    fxG
      .poly([sx, sy, tx + nx * spreadEnd, ty + ny * spreadEnd, tx - nx * spreadEnd, ty - ny * spreadEnd], true)
      .fill({ color: coneColor, alpha: isVeh ? 0.14 : 0.11 })
      .stroke({ width: 1.1 * invScale, color: coneColor, alpha: 0.34 });

    drawDashedPolyline(fxG, [{ x: sx, y: sy }, u.activity.target], 8 * invScale, 6 * invScale);
    fxG.stroke({ width: (isVeh ? 2.4 : 1.8) * invScale, color: coneColor, alpha: 0.78 });

    // 沿通量轴行进的曳光弹迹脉冲段
    const phase = ((elapsedMs + u.id * 370) % 640) / 640;
    const t0 = Math.max(0, phase - 0.14);
    const t1 = Math.min(1, phase);
    fxG
      .moveTo(sx + (tx - sx) * t0, sy + (ty - sy) * t0)
      .lineTo(sx + (tx - sx) * t1, sy + (ty - sy) * t1)
      .stroke({ width: (isVeh ? 3.4 : 2.3) * invScale, color: 0xfef9c3, alpha: 0.92 });

    // 着点受击微脉冲圈
    const hitPulse = ((elapsedMs + u.id * 190) % 480) / 480;
    fxG
      .circle(tx, ty, (2.5 + hitPulse * (isVeh ? 10 : 6)) * invScale)
      .stroke({ width: 1.6 * invScale, color: coneColor, alpha: (1 - hitPulse) * 0.72 });
  }
}

/** 根据后端权威 I 场（i_intel / i_vis_tier）与友军位置烘焙轻量化 cols×rows GPU 迷雾纹理。 */
export function buildIFieldFogCanvas(
  iField: IFieldTriplet,
  units: UnitState[],
  observer: Team,
): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cols = Math.max(1, iField.cols);
  const rows = Math.max(1, iField.rows);
  const c = document.createElement('canvas');
  c.width = cols;
  c.height = rows;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  const img = ctx.createImageData(cols, rows);
  const data = img.data;
  const tiers = iField.i_vis_tier ?? [];
  const intel = iField.i_intel ?? [];

  for (let i = 0; i < rows * cols; i++) {
    const tier = tiers[i];
    const val = intel[i] ?? 0;
    let alpha = 188; // hidden (~0.74)
    if (tier === 'full' || val >= 0.7) {
      alpha = 0;
    } else if (tier === 'spotted' || val >= 0.35) {
      alpha = 52; // ~0.20
    } else if (tier === 'suspected' || val > 0.05) {
      alpha = 118; // ~0.46
    }
    const off = i * 4;
    data[off] = 13;
    data[off + 1] = 20;
    data[off + 2] = 25;
    data[off + 3] = alpha;
  }
  ctx.putImageData(img, 0, 0);

  // 为每支存活友军打通平滑的直视视野窗口，避免友军周围呈孤立 8m 针孔
  const cellM = Math.max(1, iField.cell_m);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  for (const u of units) {
    if (!u.alive || u.team !== observer) continue;
    const gx = u.pos.x / cellM;
    const gy = u.pos.y / cellM;
    const radCells = Math.max(8, (u.isVehicle ? 190 : 155) / cellM);
    const grad = ctx.createRadialGradient(gx, gy, radCells * 0.45, gx, gy, radCells);
    grad.addColorStop(0, 'rgba(0, 0, 0, 1)');
    grad.addColorStop(0.75, 'rgba(0, 0, 0, 0.72)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(gx, gy, radCells, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  return c;
}

export class PixiFieldVisionFog {
  public readonly container = new Container();
  private readonly outerG = new Graphics();
  private readonly ringSprite: Sprite | null = null;
  private readonly fogTex: Texture | null = null;
  private readonly iFieldSprite = new Sprite();
  private iFieldTex: Texture | null = null;
  private lastIFieldRef: IFieldTriplet | null = null;
  private lastUnitsKey = '';

  constructor() {
    this.fogTex = createFieldVisionFogTexture();
    if (this.fogTex) {
      this.ringSprite = new Sprite(this.fogTex);
      this.ringSprite.anchor.set(0.5);
      this.container.addChild(this.ringSprite);
    }
    this.iFieldSprite.visible = false;
    this.container.addChild(this.iFieldSprite);
    this.container.addChild(this.outerG);
  }

  public sync(
    mode: MapViewMode,
    observer: Team,
    iField: IFieldTriplet | null,
    units: UnitState[],
    hqPos: Vec2 | undefined,
    radiusM: number,
    worldW: number,
    worldH: number,
    invScale: number,
  ): void {
    // 裁判全图视角（observer === 'neutral'）或参谋副图模式下彻底关闭黑暗遮蔽雾
    if (mode !== 'field' || observer === 'neutral') {
      this.container.visible = false;
      return;
    }

    // 优先采用后端权威 I 场（i_intel / i_vis_tier）驱动真实认知迷雾
    if (iField && iField.rows > 0 && iField.cols > 0) {
      this.container.visible = true;
      if (this.ringSprite) this.ringSprite.visible = false;
      this.outerG.clear();

      const unitsKey = units
        .filter((u) => u.alive && u.team === observer)
        .map((u) => `${u.id}:${Math.round(u.pos.x / 4)},${Math.round(u.pos.y / 4)}`)
        .join('|');

      if (this.lastIFieldRef !== iField || this.lastUnitsKey !== unitsKey || !this.iFieldTex) {
        this.lastIFieldRef = iField;
        this.lastUnitsKey = unitsKey;
        const canvas = buildIFieldFogCanvas(iField, units, observer);
        if (canvas) {
          const nextTex = Texture.from(canvas);
          this.iFieldSprite.texture = nextTex;
          this.iFieldTex?.destroy(true);
          this.iFieldTex = nextTex;
        }
      }

      const spanW = iField.cols * iField.cell_m;
      const spanH = iField.rows * iField.cell_m;
      this.iFieldSprite.visible = Boolean(this.iFieldTex);
      this.iFieldSprite.position.set(0, 0);
      this.iFieldSprite.width = spanW;
      this.iFieldSprite.height = spanH;

      // 世界边界外以暗雾封边，防止平移露出亮色边框
      const pad = Math.max(worldW, worldH) * 2.5;
      this.outerG
        .rect(-pad, -pad, worldW + pad * 2, worldH + pad * 2)
        .fill({ color: 0x0d1419, alpha: 0.74 })
        .rect(0, 0, spanW, spanH)
        .cut();
      return;
    }

    // 离线 Mock 无 I 场数据时回退至近距感知圆软边雾
    const active = Boolean(hqPos);
    this.container.visible = active;
    this.iFieldSprite.visible = false;
    this.outerG.clear();
    if (!active || !hqPos) return;

    const outerR = radiusM * 1.15;
    if (this.ringSprite) {
      this.ringSprite.visible = true;
      this.ringSprite.position.set(hqPos.x, hqPos.y);
      this.ringSprite.width = outerR * 2;
      this.ringSprite.height = outerR * 2;
    }

    const pad = Math.max(worldW, worldH) * 2.5;
    this.outerG
      .rect(-pad, -pad, worldW + pad * 2, worldH + pad * 2)
      .fill({ color: 0x0d1419, alpha: 0.76 })
      .circle(hqPos.x, hqPos.y, outerR)
      .cut();
    drawDashedCircle(this.outerG, hqPos.x, hqPos.y, radiusM, 64);
    this.outerG.stroke({ width: 1.2 * invScale, color: 0xc89f55, alpha: 0.35 });
  }

  public destroy(): void {
    this.fogTex?.destroy(true);
    this.iFieldTex?.destroy(true);
    this.iFieldTex = null;
  }
}
