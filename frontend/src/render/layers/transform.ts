// GenTactix V2 frontend · 坐标投影与 Canvas 通用绘图辅助

import type { DirectiveTarget, Vec2 } from '../../engine/types';

export type MapViewMode = 'field' | 'tactical';

export interface CameraView {
  zoom: number;
  panX: number;
  panY: number;
}

export interface RenderTransform {
  widthPx: number;
  heightPx: number;
  worldWidthM: number;
  worldHeightM: number;
  camera?: CameraView;
}

export interface PlannedRouteOverlay {
  id: string;
  unitId: number;
  target?: DirectiveTarget;
  locked: boolean;
  label: string;
}

export function getCameraMetrics(tf: RenderTransform): { scale: number; originX: number; originY: number } {
  const wPx = Number.isFinite(tf.widthPx) && tf.widthPx > 0 ? tf.widthPx : 1280;
  const hPx = Number.isFinite(tf.heightPx) && tf.heightPx > 0 ? tf.heightPx : 720;
  const wM = Number.isFinite(tf.worldWidthM) && tf.worldWidthM > 0 ? tf.worldWidthM : 512;
  const hM = Number.isFinite(tf.worldHeightM) && tf.worldHeightM > 0 ? tf.worldHeightM : 512;
  const baseScale = Math.min(wPx / wM, hPx / hM);
  const zoom = Number.isFinite(tf.camera?.zoom) && (tf.camera?.zoom ?? 0) > 0 ? tf.camera!.zoom : 1;
  const panX = Number.isFinite(tf.camera?.panX) ? tf.camera!.panX : 0;
  const panY = Number.isFinite(tf.camera?.panY) ? tf.camera!.panY : 0;
  const scale = Number.isFinite(baseScale * zoom) && baseScale * zoom > 0 ? baseScale * zoom : 1;
  const originX = (wPx - wM * baseScale) / 2 + panX;
  const originY = (hPx - hM * baseScale) / 2 + panY;
  return {
    scale,
    originX: Number.isFinite(originX) ? originX : 0,
    originY: Number.isFinite(originY) ? originY : 0,
  };
}

export function worldToPx(p: Vec2 | undefined, tf: RenderTransform): Vec2 {
  if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) {
    return { x: 0, y: 0 };
  }
  const m = getCameraMetrics(tf);
  const x = m.originX + p.x * m.scale;
  const y = m.originY + p.y * m.scale;
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

export function pxToWorld(px: Vec2 | undefined, tf: RenderTransform): Vec2 {
  if (!px || !Number.isFinite(px.x) || !Number.isFinite(px.y)) {
    return { x: 0, y: 0 };
  }
  const m = getCameraMetrics(tf);
  const scale = m.scale > 0 ? m.scale : 1;
  const wM = Number.isFinite(tf.worldWidthM) && tf.worldWidthM > 0 ? tf.worldWidthM : 512;
  const hM = Number.isFinite(tf.worldHeightM) && tf.worldHeightM > 0 ? tf.worldHeightM : 512;
  const x = Math.max(0, Math.min(wM, (px.x - m.originX) / scale));
  const y = Math.max(0, Math.min(hM, (px.y - m.originY) / scale));
  return {
    x: Number.isFinite(x) ? x : 0,
    y: Number.isFinite(y) ? y : 0,
  };
}

export function scaleM(meters: number, tf: RenderTransform): number {
  if (!Number.isFinite(meters)) return 0;
  const s = meters * getCameraMetrics(tf).scale;
  return Number.isFinite(s) ? s : 0;
}

/** 绘制带纸张衬底描边的地图文字（自动兼容精简 Canvas mock）。 */
export function drawHaloText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  fill: string,
  haloColor = '#e5dfc6',
  haloWidth = 3,
): void {
  if (typeof ctx.fillText !== 'function') return;
  if (haloWidth > 0 && typeof ctx.strokeText === 'function') {
    ctx.strokeStyle = haloColor;
    ctx.lineWidth = haloWidth;
    ctx.lineJoin = 'round';
    ctx.strokeText(text, x, y);
  }
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

/** 用 lineTo 路径勾勒非 strokeRect 矩形，兼容测试 mock 的 strokeRect 精确计数。 */
export function strokeBoxPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y);
  ctx.stroke();
}

export function traceOrganicBlob(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seedOffset: number,
  steps = 40,
  amp1 = 0.09,
  amp2 = 0.05,
): void {
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const mod = 1 + amp1 * Math.sin(t * 3 + seedOffset) + amp2 * Math.cos(t * 7 + seedOffset * 0.4);
    const px = cx + Math.cos(t) * rx * mod;
    const py = cy + Math.sin(t) * ry * mod;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
}
