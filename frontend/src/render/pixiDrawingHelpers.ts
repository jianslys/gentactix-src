// GenTactix V2 frontend · PixiJS v8 原生矢量绘制辅助库
// 全走 PixiJS Graphics GPU 顶点批处理，零离屏 Canvas 2D 纹理上传。

import { Graphics } from 'pixi.js';
import type { Vec2 } from '../engine/types';
import { buildRoughInkPolyline } from '../drawing/cadHandInk';
import { PEN_COLOR_META, type PenColor } from '../store/tacticalPlanStore';

/** 将 CSS hex 颜色 (#rrggbb) 转为 Pixi 数值颜色 */
export function hexToPixiColor(hex: string, fallback = 0x2c261f): number {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return parseInt(clean, 16);
  }
  return fallback;
}

/** 在 Pixi Graphics 上绘制虚线折线（原生顶点，无需 Canvas setLineDash；状态机步进免疫浮点死循环） */
export function drawDashedPolyline(
  g: Graphics,
  points: Vec2[],
  dashLen: number,
  gapLen: number,
  dashOffset = 0,
): void {
  if (points.length < 2 || !Number.isFinite(dashLen) || !Number.isFinite(gapLen) || dashLen <= 1e-4) {
    return;
  }
  if (gapLen <= 1e-4) {
    g.moveTo(points[0]!.x, points[0]!.y);
    for (let i = 1; i < points.length; i++) g.lineTo(points[i]!.x, points[i]!.y);
    return;
  }

  const period = dashLen + gapLen;
  const safeOffset = Number.isFinite(dashOffset) ? dashOffset : 0;
  const initPhase = ((safeOffset % period) + period) % period;
  let inDash = initPhase < dashLen;
  let remInPhase = inDash ? dashLen - initPhase : period - initPhase;
  if (remInPhase <= 1e-6) {
    inDash = !inDash;
    remInPhase = inDash ? dashLen : gapLen;
  }

  const minUnit = Math.min(dashLen, gapLen);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const segLen = Math.hypot(dx, dy);
    if (!Number.isFinite(segLen) || segLen < 1e-4) continue;
    const ux = dx / segLen;
    const uy = dy / segLen;

    let pos = 0;
    const maxSteps = Math.min(20_000, Math.ceil(segLen / minUnit) + 8);
    for (let stepIdx = 0; stepIdx < maxSteps && pos < segLen; stepIdx++) {
      const span = Math.min(remInPhase, segLen - pos);
      const nextPos = pos + span;
      if (inDash && span > 1e-6) {
        g.moveTo(a.x + ux * pos, a.y + uy * pos);
        g.lineTo(a.x + ux * nextPos, a.y + uy * nextPos);
      }
      if (nextPos <= pos) break;
      pos = nextPos;
      remInPhase -= span;
      if (remInPhase <= 1e-6) {
        inDash = !inDash;
        remInPhase = inDash ? dashLen : gapLen;
      }
    }
  }
}

/** 在 Pixi Graphics 上绘制虚线圆 */
export function drawDashedCircle(
  g: Graphics,
  cx: number,
  cy: number,
  radius: number,
  segments = 48,
): void {
  if (radius <= 0) return;
  const step = (Math.PI * 2) / segments;
  for (let i = 0; i < segments; i += 2) {
    const a1 = i * step;
    const a2 = (i + 0.95) * step;
    g.moveTo(cx + Math.cos(a1) * radius, cy + Math.sin(a1) * radius);
    g.lineTo(cx + Math.cos(a2) * radius, cy + Math.sin(a2) * radius);
  }
}

/** 在 Pixi Graphics 上绘制虚线矩形 */
export function drawDashedRect(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  dashLen: number,
  gapLen: number,
): void {
  const pts: Vec2[] = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
    { x, y },
  ];
  drawDashedPolyline(g, pts, dashLen, gapLen, 0);
}

/** 确定性伪随机抖动：用于 5 FPS（3 套手绘帧）的“沸腾线条”微颤 */
export function boilJitter(seed: number, boilFrame: number, amp: number): number {
  const x = Math.sin(seed * 12.9898 + boilFrame * 78.233) * 43758.5453;
  return ((x - Math.floor(x)) * 2 - 1) * amp;
}

/** 采样二次贝塞尔曲线为折点序列，供 Pixi 虚线手绘箭头使用 */
function sampleQuadCurve(p0: Vec2, p1: Vec2, p2: Vec2, steps = 16): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    pts.push({
      x: mt * mt * p0.x + 2 * mt * t * p1.x + t * t * p2.x,
      y: mt * mt * p0.y + 2 * mt * t * p1.y + t * t * p2.y,
    });
  }
  return pts;
}

/** 在世界坐标系（米）上用原生 Pixi Graphics 绘制战术手绘箭头 */
export function drawPixiHandArrow(
  g: Graphics,
  from: Vec2,
  to: Vec2,
  color: PenColor,
  locked: boolean,
  boilFrame: number,
  seed: number,
  invScale: number,
  alpha = 1,
): void {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 6 * invScale) return;

  const meta = PEN_COLOR_META[color];
  const strokeHex = hexToPixiColor(meta.stroke);
  const jx = locked ? boilJitter(seed + 1, boilFrame, 1.3 * invScale) : 0;
  const jy = locked ? boilJitter(seed + 2, boilFrame, 1.3 * invScale) : 0;
  const mid: Vec2 = { x: (from.x + to.x) / 2 + jx, y: (from.y + to.y) / 2 + jy };
  const pts = buildRoughInkPolyline(sampleQuadCurve(from, mid, to, 14), seed + boilFrame, 0.58 * invScale, 9 * invScale);

  const dash = (locked ? 9 : 7) * invScale;
  const gap = (locked ? 6 : 5) * invScale;
  const offset = locked ? (boilFrame % 3) * 5 * invScale : 0;

  if (color === 'white') {
    drawDashedPolyline(g, pts, dash, gap, offset);
    g.stroke({ width: (locked ? 5.2 : 3.8) * invScale, color: 0x1c1812, alpha: 0.45 * alpha, cap: 'butt', join: 'bevel' });
  }

  drawDashedPolyline(g, pts, dash, gap, offset);
  g.stroke({ width: (locked ? 3.2 : 2.1) * invScale, color: strokeHex, alpha, cap: 'butt', join: 'bevel' });

  const ang = Math.atan2(to.y - mid.y, to.x - mid.x);
  const headLen = (locked ? 11 : 9) * invScale;
  g.moveTo(to.x, to.y);
  g.lineTo(to.x - Math.cos(ang - 0.41) * headLen, to.y - Math.sin(ang - 0.41) * headLen);
  g.moveTo(to.x, to.y);
  g.lineTo(to.x - Math.cos(ang + 0.47) * headLen * 0.94, to.y - Math.sin(ang + 0.47) * headLen * 0.94);
  g.stroke({ width: (locked ? 3.2 : 2.1) * invScale, color: strokeHex, alpha, cap: 'butt', join: 'bevel' });
}

/** 解析 rgba(...) 字符串为 { color, alpha } */
export function parseCssRgba(css: string, fallbackColor = 0x8c2620, fallbackAlpha = 0.14): { color: number; alpha: number } {
  const m = css.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (m) {
    const r = Math.min(255, Number(m[1]));
    const g = Math.min(255, Number(m[2]));
    const b = Math.min(255, Number(m[3]));
    const a = m[4] !== undefined ? Number(m[4]) : 1;
    return { color: (r << 16) | (g << 8) | b, alpha: Number.isFinite(a) ? a : fallbackAlpha };
  }
  if (css.startsWith('#')) {
    return { color: hexToPixiColor(css, fallbackColor), alpha: fallbackAlpha };
  }
  return { color: fallbackColor, alpha: fallbackAlpha };
}
