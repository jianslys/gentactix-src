// GenTactix V2 frontend · M 族 CAD 几何 PixiJS v8 渲染器
// 覆盖：7 类几何（点/线段/空心圆/夹角弧+度数标牌/椭圆/空心或实心多边形/扇区）、
// 跨模式 dashGap 虚线渲染、未锁定椭圆 rx/ry 拖拽手柄、已锁定图形拒绝擦除抖动反馈。

import { Container, Graphics } from 'pixi.js';
import type { Vec2 } from '../engine/types';
import {
  boilJitter,
  drawDashedPolyline,
  drawDashedRect,
  drawPixiHandArrow,
  hexToPixiColor,
  parseCssRgba,
} from '../render/pixiDrawingHelpers';
import type { TacticalDragPreview } from '../render/tacticalPlanRenderer';
import { drawCadCursorAndMetricsHud } from './cadPreviewHud';
import { appendRoughPixiBadge, buildRoughInkPolyline, tracePolylineToGraphics } from './cadHandInk';
import {
  angleArcLabelPosition,
  geometryCentroid,
  getEllipseHandlePoints,
} from './cadGeometry';
import {
  PEN_COLOR_META,
  type PenColor,
  type TacticalGeometry,
  type TacticalGraphic,
} from './cadTypes';

export interface CadGeometryDrawOptions {
  isDraft: boolean;
  locked: boolean;
  dashGap: number;
  boilFrame: number;
  seed: number;
  invScale: number;
  alpha: number;
  offset?: Vec2;
  highlighted?: boolean;
  shaking?: boolean;
}

export function formatAngleDegrees(deg: number): string {
  const rounded = Math.round(deg * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}°` : `${rounded.toFixed(1)}°`;
}

function sampleCirclePoints(cx: number, cy: number, radius: number, steps = 48): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push({ x: cx + Math.cos(t) * radius, y: cy + Math.sin(t) * radius });
  }
  return pts;
}

function sampleRotatedEllipsePoints(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  rot: number,
  steps = 40,
): Vec2[] {
  const pts: Vec2[] = [];
  const cosR = Math.cos(rot);
  const sinR = Math.sin(rot);
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const lx = Math.cos(t) * rx;
    const ly = Math.sin(t) * ry;
    pts.push({
      x: cx + lx * cosR - ly * sinR,
      y: cy + lx * sinR + ly * cosR,
    });
  }
  return pts;
}

function sampleArcPoints(
  cx: number,
  cy: number,
  radius: number,
  startRad: number,
  sweepRad: number,
): Vec2[] {
  const steps = Math.max(16, Math.ceil((Math.abs(sweepRad) / (Math.PI * 2)) * 64));
  const pts: Vec2[] = [];
  for (let i = 0; i <= steps; i++) {
    const a = startRad + (sweepRad * i) / steps;
    pts.push({ x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius });
  }
  return pts;
}

function traceSolidOrDashed(g: Graphics, pts: Vec2[], dashGap: number, invScale: number): void {
  if (pts.length < 2) return;
  if (dashGap > 0) {
    drawDashedPolyline(g, pts, 10 * invScale, dashGap * invScale);
  } else {
    tracePolylineToGraphics(g, pts);
  }
}

function appendAngleDegreeBadge(
  labelLayer: Container,
  pos: Vec2,
  angleDeg: number,
  strokeHex: number,
  isWhite: boolean,
  invScale: number,
  alpha: number,
): void {
  appendRoughPixiBadge(
    labelLayer,
    pos,
    formatAngleDegrees(angleDeg),
    isWhite ? 0x2c261f : strokeHex,
    invScale,
    alpha,
    0xf2ead5,
    Math.round(angleDeg * 13 + pos.x),
  );
}

/** 绘制单个 CAD 战术几何图形（含干铅笔粗糙纹理、虚线间隙、夹角度数标签与锁定沸腾） */
export function drawCadPixiGeometry(
  g: Graphics,
  labelLayer: Container | null,
  geo: TacticalGeometry,
  color: PenColor,
  opts: CadGeometryDrawOptions,
): void {
  const meta = PEN_COLOR_META[color];
  const strokeHex = hexToPixiColor(meta.stroke);
  const fillParsed = parseCssRgba(meta.fill, strokeHex, 0.16);
  const inv = opts.invScale;
  const ox = opts.offset?.x ?? 0;
  const oy = opts.offset?.y ?? 0;
  const dashGap = Math.max(0, opts.dashGap);
  const j = (k: number) => (opts.locked ? boilJitter(opts.seed + k, opts.boilFrame, 1.45 * inv) : 0);
  const lineW = (opts.locked ? 3.2 : opts.isDraft ? 1.8 : 2.3) * inv;

  const strokeOutline = (pts: Vec2[]) => {
    if (pts.length < 2) return;
    const roughPts = buildRoughInkPolyline(pts, opts.seed + (opts.locked ? opts.boilFrame : 0), 0.72 * inv, 9 * inv);
    if (opts.shaking) {
      traceSolidOrDashed(g, roughPts, 0, inv);
      g.stroke({ width: lineW + 4 * inv, color: 0xb82924, alpha: 0.42 * opts.alpha, cap: 'butt', join: 'bevel' });
    } else if (opts.highlighted) {
      traceSolidOrDashed(g, roughPts, 0, inv);
      g.stroke({ width: lineW + 4.5 * inv, color: 0xd97706, alpha: 0.55 * opts.alpha, cap: 'butt', join: 'bevel' });
    }
    if (color === 'white') {
      traceSolidOrDashed(g, roughPts, dashGap, inv);
      g.stroke({ width: lineW + 2 * inv, color: 0x1e1a14, alpha: 0.42 * opts.alpha, cap: 'butt', join: 'bevel' });
    }
    traceSolidOrDashed(g, roughPts, dashGap, inv);
    g.stroke({ width: lineW, color: strokeHex, alpha: opts.alpha, cap: 'butt', join: 'bevel' });
    // 干铅笔二次偏移蹭粉叠痕，打断平滑向量感
    const dryPts = roughPts.map((pt, k) => ({
      x: pt.x + (k % 2 === 0 ? 0.52 : -0.35) * inv,
      y: pt.y + (k % 2 === 0 ? -0.35 : 0.48) * inv,
    }));
    traceSolidOrDashed(g, dryPts, Math.max(dashGap, 3), inv);
    g.stroke({ width: Math.max(0.8 * inv, lineW * 0.58), color: strokeHex, alpha: 0.34 * opts.alpha, cap: 'butt', join: 'bevel' });
  };

  switch (geo.kind) {
    case 'point': {
      const px = geo.pos.x + ox + j(1);
      const py = geo.pos.y + oy + j(2);
      const ringR = Math.max(7, geo.radiusM ?? 9.5) * inv;
      const ringPts = sampleCirclePoints(px, py, ringR, 28);
      strokeOutline(ringPts);

      const tick = ringR + 3.5 * inv;
      g.moveTo(px - tick, py).lineTo(px - ringR * 0.55, py);
      g.moveTo(px + ringR * 0.55, py).lineTo(px + tick, py);
      g.moveTo(px, py - tick).lineTo(px, py - ringR * 0.55);
      g.moveTo(px, py + ringR * 0.55).lineTo(px, py + tick);
      g.stroke({ width: lineW * 0.85, color: strokeHex, alpha: opts.alpha, cap: 'round' });

      if (color === 'white') {
        g.circle(px, py, 4.8 * inv).fill({ color: 0x1e1a14, alpha: 0.45 * opts.alpha });
      }
      g.circle(px, py, 3.8 * inv).fill({ color: strokeHex, alpha: opts.alpha });
      break;
    }

    case 'line': {
      const a: Vec2 = { x: geo.start.x + ox + j(1), y: geo.start.y + oy + j(2) };
      const b: Vec2 = { x: geo.end.x + ox + j(3), y: geo.end.y + oy + j(4) };
      strokeOutline([a, b]);
      const ang = Math.atan2(b.y - a.y, b.x - a.x) + Math.PI / 2;
      const tick = 7 * inv;
      g.moveTo(a.x - Math.cos(ang) * tick, a.y - Math.sin(ang) * tick);
      g.lineTo(a.x + Math.cos(ang) * tick, a.y + Math.sin(ang) * tick);
      g.moveTo(b.x - Math.cos(ang) * tick, b.y - Math.sin(ang) * tick);
      g.lineTo(b.x + Math.cos(ang) * tick, b.y + Math.sin(ang) * tick);
      g.stroke({ width: lineW, color: strokeHex, alpha: opts.alpha, cap: 'round' });
      break;
    }

    case 'circle': {
      const cx = geo.center.x + ox + j(1);
      const cy = geo.center.y + oy + j(2);
      const r = Math.max(6 * inv, geo.radiusM + j(3));
      const pts = sampleCirclePoints(cx, cy, r, 48);
      strokeOutline(pts);
      const cross = 3.5 * inv;
      g.moveTo(cx - cross, cy).lineTo(cx + cross, cy);
      g.moveTo(cx, cy - cross).lineTo(cx, cy + cross);
      g.stroke({ width: 1.2 * inv, color: strokeHex, alpha: 0.65 * opts.alpha, cap: 'round' });
      break;
    }

    case 'angle_arc': {
      const vx = geo.vertex.x + ox + j(1);
      const vy = geo.vertex.y + oy + j(2);
      const r = Math.max(10 * inv, geo.radiusM);
      const endAng = geo.startAngleRad + geo.sweepRad;
      const pStart = { x: vx + Math.cos(geo.startAngleRad) * r, y: vy + Math.sin(geo.startAngleRad) * r };
      const pEnd = { x: vx + Math.cos(endAng) * r, y: vy + Math.sin(endAng) * r };

      // 顶点到弧端点的辅助射线引线
      drawDashedPolyline(g, [{ x: vx, y: vy }, pStart], 4 * inv, 4 * inv);
      drawDashedPolyline(g, [{ x: vx, y: vy }, pEnd], 4 * inv, 4 * inv);
      g.stroke({ width: 1.15 * inv, color: strokeHex, alpha: 0.55 * opts.alpha, cap: 'round' });

      const arcPts = sampleArcPoints(vx, vy, r, geo.startAngleRad, geo.sweepRad);
      strokeOutline(arcPts);

      // 弧线起止短端点标记
      g.circle(pStart.x, pStart.y, 2.8 * inv).fill({ color: strokeHex, alpha: opts.alpha });
      g.circle(pEnd.x, pEnd.y, 2.8 * inv).fill({ color: strokeHex, alpha: opts.alpha });

      if (labelLayer) {
        const lbl = angleArcLabelPosition(geo, 14 * inv);
        appendAngleDegreeBadge(
          labelLayer,
          { x: lbl.x + ox, y: lbl.y + oy },
          geo.angleDeg,
          strokeHex,
          color === 'white',
          inv,
          opts.alpha,
        );
      }
      break;
    }

    case 'ellipse': {
      const pts = sampleRotatedEllipsePoints(
        geo.center.x + ox + j(1),
        geo.center.y + oy + j(2),
        Math.max(8 * inv, geo.rx + j(3)),
        Math.max(8 * inv, geo.ry + j(4)),
        geo.rotationRad,
        40,
      );
      g.poly(pts.flatMap((p) => [p.x, p.y]), true);
      g.fill({ color: fillParsed.color, alpha: fillParsed.alpha * opts.alpha });
      strokeOutline(pts);
      break;
    }

    case 'polygon': {
      if (geo.points.length < 2) break;
      const pts = geo.points.map((pt, idx) => ({
        x: pt.x + ox + j(idx * 2),
        y: pt.y + oy + j(idx * 2 + 1),
      }));
      const isClosed = geo.closed !== false && pts.length >= 3;
      if (isClosed) {
        if (geo.filled !== false) {
          g.poly(pts.flatMap((p) => [p.x, p.y]), true);
          g.fill({ color: fillParsed.color, alpha: fillParsed.alpha * opts.alpha });
        }
        strokeOutline([...pts, pts[0]!]);
      } else {
        strokeOutline(pts);
      }
      break;
    }

    case 'sector': {
      const sx = geo.origin.x + ox + j(1);
      const sy = geo.origin.y + oy + j(2);
      const r = Math.max(12 * inv, geo.radiusM + j(3));
      const a1 = geo.angleRad - geo.spreadRad / 2;
      const a2 = geo.angleRad + geo.spreadRad / 2;
      const arcSteps = Math.max(16, Math.ceil((geo.spreadRad / (Math.PI * 2)) * 48));
      const pts: Vec2[] = [{ x: sx, y: sy }];
      for (let i = 0; i <= arcSteps; i++) {
        const a = a1 + ((a2 - a1) * i) / arcSteps;
        pts.push({ x: sx + Math.cos(a) * r, y: sy + Math.sin(a) * r });
      }
      pts.push({ x: sx, y: sy });
      g.poly(pts.flatMap((p) => [p.x, p.y]), true);
      g.fill({ color: fillParsed.color, alpha: fillParsed.alpha * opts.alpha });
      strokeOutline(pts);
      break;
    }
  }
}

/** 选中未锁定图形的编辑叠加：椭圆暴露 rx/ry 四个拖拽手柄，其余显示质心框 */
export function drawCadSelectionOverlay(
  g: Graphics,
  item: TacticalGraphic,
  invScale: number,
  alpha: number,
): void {
  if (item.locked) return;

  if (item.geometry.kind === 'ellipse') {
    const handles = getEllipseHandlePoints(item.geometry);
    const rxPos = handles[0]!.pos;
    const rxNeg = handles[1]!.pos;
    const ryPos = handles[2]!.pos;
    const ryNeg = handles[3]!.pos;

    drawDashedPolyline(g, [rxNeg, rxPos], 4 * invScale, 3 * invScale);
    drawDashedPolyline(g, [ryNeg, ryPos], 4 * invScale, 3 * invScale);
    g.stroke({ width: 1.2 * invScale, color: 0x8c2620, alpha: 0.6 * alpha });

    const half = 5.2 * invScale;
    for (const h of handles) {
      g.rect(h.pos.x - half, h.pos.y - half, half * 2, half * 2)
        .fill({ color: 0xf7f1e3, alpha: 0.98 })
        .stroke({ width: 1.8 * invScale, color: 0x8c2620, alpha });
    }
    g.circle(item.geometry.center.x, item.geometry.center.y, 2.8 * invScale).fill({
      color: 0x8c2620,
      alpha: 0.85 * alpha,
    });
    return;
  }

  const c = geometryCentroid(item.geometry);
  drawDashedRect(g, c.x - 10 * invScale, c.y - 10 * invScale, 20 * invScale, 20 * invScale, 3 * invScale, 2 * invScale);
  g.stroke({ width: 1.5 * invScale, color: 0x8c2620, alpha });
}

/** 绘制实时交互草稿预览（含虚线间隙、夹角实时度数、多边形橡皮筋、连画锚点与串联箭头） */
export function drawCadPreviewOverlay(
  g: Graphics,
  previewLabelLayer: Container,
  preview: TacticalDragPreview,
  invScale: number,
): void {
  const removed = previewLabelLayer.removeChildren();
  for (const c of removed) c.destroy({ children: true, texture: false });

  const strokeHex = hexToPixiColor(PEN_COLOR_META[preview.color].stroke);
  const dashGap = Math.max(0, preview.dashGap ?? 0);

  if (preview.highlightGeometries) {
    for (const hg of preview.highlightGeometries) {
      drawCadPixiGeometry(g, null, hg, preview.color, {
        isDraft: false,
        locked: false,
        dashGap: 0,
        boilFrame: 0,
        seed: 701,
        invScale,
        alpha: 0.9,
        highlighted: true,
      });
    }
  }

  if (preview.geometry) {
    drawCadPixiGeometry(g, previewLabelLayer, preview.geometry, preview.color, {
      isDraft: true,
      locked: false,
      dashGap,
      boilFrame: 0,
      seed: 999,
      invScale,
      alpha: 0.9,
    });
  }

  if (preview.polygonPoints && preview.polygonPoints.length > 0) {
    const pts = preview.cursorWorld ? [...preview.polygonPoints, preview.cursorWorld] : preview.polygonPoints;
    if (preview.polygonFilled && pts.length >= 3) {
      const fillParsed = parseCssRgba(PEN_COLOR_META[preview.color].fill, strokeHex, 0.14);
      g.poly(pts.flatMap((p) => [p.x, p.y]), true).fill({ color: fillParsed.color, alpha: fillParsed.alpha * 0.75 });
    }
    if (pts.length >= 2) {
      traceSolidOrDashed(g, pts, dashGap > 0 ? dashGap : 5, invScale);
      g.stroke({ width: 2 * invScale, color: strokeHex, alpha: 0.9, cap: 'round', join: 'round' });
      if (preview.polygonClosed && pts.length >= 3) {
        drawDashedPolyline(g, [pts[pts.length - 1]!, pts[0]!], 4 * invScale, 4 * invScale);
        g.stroke({ width: 1.4 * invScale, color: strokeHex, alpha: 0.55, cap: 'round' });
      }
    }
    for (const pt of preview.polygonPoints) {
      g.circle(pt.x, pt.y, 3.2 * invScale).fill({ color: strokeHex, alpha: 0.9 });
    }
  }

  if (preview.anchorPoint) {
    const a = preview.anchorPoint;
    g.circle(a.x, a.y, 5 * invScale).stroke({ width: 1.6 * invScale, color: strokeHex, alpha: 0.85 });
    g.circle(a.x, a.y, 2 * invScale).fill({ color: strokeHex, alpha: 0.95 });
  }

  if (preview.chainFrom && preview.chainTo) {
    drawPixiHandArrow(g, preview.chainFrom, preview.chainTo, preview.color, false, 0, 777, invScale, 0.9);
  }

  drawCadCursorAndMetricsHud(g, previewLabelLayer, preview, invScale);
}
