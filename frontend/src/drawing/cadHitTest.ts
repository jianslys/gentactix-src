// GenTactix V2 frontend · M 族 CAD 几何距离与命中检测内核（7 类几何 + 线段拾取 + 椭圆手柄）

import type { Vec2 } from '../engine/types';
import type {
  EllipseHandlePoint,
  TacticalGeometry,
  TacticalGraphic,
} from './cadTypes';

const TWO_PI = Math.PI * 2;

export function normalizeAngle(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let a = rad % TWO_PI;
  if (a > Math.PI) a -= TWO_PI;
  if (a < -Math.PI) a += TWO_PI;
  return a;
}

export function normalizeAnglePositive(rad: number): number {
  const m = rad % TWO_PI;
  return m < 0 ? m + TWO_PI : m;
}

/** 计算任意几何图形质心（用于箭头锚定、标牌与橡皮擦痕定位） */
export function geometryCentroid(g: TacticalGeometry): Vec2 {
  switch (g.kind) {
    case 'point':
      return { ...g.pos };
    case 'line':
      return { x: (g.start.x + g.end.x) / 2, y: (g.start.y + g.end.y) / 2 };
    case 'circle':
      return { ...g.center };
    case 'angle_arc': {
      const midAng = g.startAngleRad + g.sweepRad * 0.5;
      return {
        x: g.vertex.x + Math.cos(midAng) * g.radiusM,
        y: g.vertex.y + Math.sin(midAng) * g.radiusM,
      };
    }
    case 'ellipse':
      return { ...g.center };
    case 'polygon': {
      if (g.points.length === 0) return { x: 0, y: 0 };
      const sum = g.points.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
      return { x: sum.x / g.points.length, y: sum.y / g.points.length };
    }
    case 'sector':
      return {
        x: g.origin.x + Math.cos(g.angleRad) * (g.radiusM * 0.55),
        y: g.origin.y + Math.sin(g.angleRad) * (g.radiusM * 0.55),
      };
  }
}

/** 计算未锁定椭圆的四个 rx / ry 轴向拖拽手柄世界坐标 */
export function getEllipseHandlePoints(
  geo: Extract<TacticalGeometry, { kind: 'ellipse' }>,
): EllipseHandlePoint[] {
  const cos = Math.cos(geo.rotationRad);
  const sin = Math.sin(geo.rotationRad);
  return [
    { axis: 'rx+', kind: 'rx', pos: { x: geo.center.x + geo.rx * cos, y: geo.center.y + geo.rx * sin } },
    { axis: 'rx-', kind: 'rx', pos: { x: geo.center.x - geo.rx * cos, y: geo.center.y - geo.rx * sin } },
    { axis: 'ry+', kind: 'ry', pos: { x: geo.center.x - geo.ry * sin, y: geo.center.y + geo.ry * cos } },
    { axis: 'ry-', kind: 'ry', pos: { x: geo.center.x + geo.ry * sin, y: geo.center.y - geo.ry * cos } },
  ];
}

/** 检测光标是否命中未锁定椭圆的 rx / ry 手柄 */
export function hitTestEllipseHandle(
  graphic: TacticalGraphic,
  worldPt: Vec2,
  hitRadiusM = 12,
): EllipseHandlePoint | null {
  if (graphic.locked || graphic.geometry.kind !== 'ellipse') return null;
  let best: EllipseHandlePoint | null = null;
  let bestDist = hitRadiusM;
  for (const h of getEllipseHandlePoints(graphic.geometry)) {
    const d = Math.hypot(worldPt.x - h.pos.x, worldPt.y - h.pos.y);
    if (d <= bestDist) {
      bestDist = d;
      best = h;
    }
  }
  return best;
}

export function pointToSegmentDist(p: Vec2, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-4) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2));
  return Math.hypot(p.x - (a.x + vx * t), p.y - (a.y + vy * t));
}

export function pointInPolygon(p: Vec2, pts: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i]!.x;
    const yi = pts[i]!.y;
    const xj = pts[j]!.x;
    const yj = pts[j]!.y;
    const intersect = yi > p.y !== yj > p.y && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi + 1e-6) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function pointToPolygonEdgeDist(p: Vec2, pts: Vec2[], closed: boolean): number {
  if (pts.length === 0) return Infinity;
  if (pts.length === 1) return Math.hypot(p.x - pts[0]!.x, p.y - pts[0]!.y);
  let best = Infinity;
  const edgeCount = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < edgeCount; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % pts.length]!;
    const d = pointToSegmentDist(p, a, b);
    if (d < best) best = d;
  }
  return best;
}

export function pointToArcDist(
  p: Vec2,
  center: Vec2,
  radius: number,
  startAngleRad: number,
  sweepRad: number,
): number {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const dist = Math.hypot(dx, dy);
  const ang = normalizeAnglePositive(Math.atan2(dy, dx));
  const rel = normalizeAnglePositive(ang - startAngleRad);
  if (rel <= sweepRad) {
    return Math.abs(dist - radius);
  }
  const endAng = startAngleRad + sweepRad;
  const p1 = { x: center.x + Math.cos(startAngleRad) * radius, y: center.y + Math.sin(startAngleRad) * radius };
  const p2 = { x: center.x + Math.cos(endAng) * radius, y: center.y + Math.sin(endAng) * radius };
  return Math.min(Math.hypot(p.x - p1.x, p.y - p1.y), Math.hypot(p.x - p2.x, p.y - p2.y));
}

export function hitTestGeometry(geo: TacticalGeometry, worldPt: Vec2, hitRadiusM = 20): boolean {
  switch (geo.kind) {
    case 'point':
      return Math.hypot(worldPt.x - geo.pos.x, worldPt.y - geo.pos.y) <= Math.max(hitRadiusM, geo.radiusM ?? 10);
    case 'line':
      return pointToSegmentDist(worldPt, geo.start, geo.end) <= hitRadiusM;
    case 'circle':
      return Math.abs(Math.hypot(worldPt.x - geo.center.x, worldPt.y - geo.center.y) - geo.radiusM) <= hitRadiusM;
    case 'angle_arc':
      return pointToArcDist(worldPt, geo.vertex, geo.radiusM, geo.startAngleRad, geo.sweepRad) <= hitRadiusM;
    case 'ellipse': {
      const dx = worldPt.x - geo.center.x;
      const dy = worldPt.y - geo.center.y;
      const cos = Math.cos(-geo.rotationRad);
      const sin = Math.sin(-geo.rotationRad);
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      const norm = (lx * lx) / Math.max(100, geo.rx * geo.rx) + (ly * ly) / Math.max(100, geo.ry * geo.ry);
      return norm <= 1.25;
    }
    case 'polygon': {
      const isClosed = geo.closed !== false && geo.points.length >= 3;
      if (geo.filled === false || !isClosed) {
        return pointToPolygonEdgeDist(worldPt, geo.points, isClosed) <= hitRadiusM;
      }
      const c = geometryCentroid(geo);
      return (
        pointInPolygon(worldPt, geo.points) ||
        pointToPolygonEdgeDist(worldPt, geo.points, true) <= hitRadiusM ||
        Math.hypot(worldPt.x - c.x, worldPt.y - c.y) <= hitRadiusM
      );
    }
    case 'sector': {
      const dx = worldPt.x - geo.origin.x;
      const dy = worldPt.y - geo.origin.y;
      const r = Math.hypot(dx, dy);
      if (r > geo.radiusM + 10) return false;
      const ang = Math.atan2(dy, dx);
      return Math.abs(normalizeAngle(ang - geo.angleRad)) <= geo.spreadRad / 2 + 0.15;
    }
  }
}

/** 几何命中检测：逆序命中最新绘制的图形；启用波次聚焦时非选中波次屏蔽鼠标穿透 */
export function hitTestTacticalGraphic(
  graphics: TacticalGraphic[],
  worldPt: Vec2,
  focusedWaveId: string | 'all',
  hitRadiusM = 20,
): TacticalGraphic | null {
  for (let i = graphics.length - 1; i >= 0; i--) {
    const g = graphics[i]!;
    if (focusedWaveId !== 'all' && g.unitId !== undefined && g.waveId !== focusedWaveId) {
      continue;
    }
    if (hitTestGeometry(g.geometry, worldPt, hitRadiusM)) return g;
  }
  return null;
}

/** 专供 line_angle 模式拾取线段图形 */
export function hitTestLineSegmentGraphic(
  graphics: TacticalGraphic[],
  worldPt: Vec2,
  focusedWaveId: string | 'all',
  hitRadiusM = 20,
  excludeGraphicId?: string,
): TacticalGraphic | null {
  for (let i = graphics.length - 1; i >= 0; i--) {
    const g = graphics[i]!;
    if (g.geometry.kind !== 'line' || g.id === excludeGraphicId) continue;
    if (focusedWaveId !== 'all' && g.unitId !== undefined && g.waveId !== focusedWaveId) {
      continue;
    }
    if (pointToSegmentDist(worldPt, g.geometry.start, g.geometry.end) <= hitRadiusM) return g;
  }
  return null;
}
