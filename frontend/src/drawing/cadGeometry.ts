// GenTactix V2 frontend · M 族 CAD 几何内核（构造器/包围半径/夹角象限/椭圆变形/锁定抖动）

import type { Vec2 } from '../engine/types';
import {
  geometryCentroid,
  normalizeAnglePositive,
} from './cadHitTest';
import {
  DASH_GAP_STEPS,
  type AngleArcKind,
  type DashGapStep,
  type LockedShakeFeedback,
  type TacticalGeometry,
  type TemplateShape,
} from './cadTypes';

export {
  geometryCentroid,
  getEllipseHandlePoints,
  hitTestEllipseHandle,
  hitTestGeometry,
  hitTestLineSegmentGraphic,
  hitTestTacticalGraphic,
  normalizeAngle,
  normalizeAnglePositive,
  pointInPolygon,
  pointToArcDist,
  pointToPolygonEdgeDist,
  pointToSegmentDist,
} from './cadHitTest';

const TWO_PI = Math.PI * 2;
const EPS = 1e-6;

/** 跨模式虚线间隙档位步进（0 为实线） */
export function stepDashGap(current: number, direction: -1 | 1): DashGapStep {
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < DASH_GAP_STEPS.length; i++) {
    const d = Math.abs(DASH_GAP_STEPS[i]! - current);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = i;
    }
  }
  const nextIdx = Math.max(0, Math.min(DASH_GAP_STEPS.length - 1, bestIdx + direction));
  return DASH_GAP_STEPS[nextIdx]!;
}

/** 粗略包围半径（用于自动箭头外缘止步，避免穿透图形） */
export function geometryBoundaryRadius(g: TacticalGeometry): number {
  switch (g.kind) {
    case 'point':
      return Math.max(10, g.radiusM ?? 10);
    case 'line':
      return 12;
    case 'circle':
      return Math.max(14, g.radiusM);
    case 'angle_arc':
      return Math.max(14, Math.min(44, g.radiusM * 0.45));
    case 'ellipse':
      return Math.max(14, (g.rx + g.ry) * 0.5);
    case 'polygon': {
      const c = geometryCentroid(g);
      if (g.points.length === 0) return 16;
      const avg =
        g.points.reduce((acc, p) => acc + Math.hypot(p.x - c.x, p.y - c.y), 0) / g.points.length;
      return Math.max(14, avg * 0.85);
    }
    case 'sector':
      return Math.max(16, g.radiusM * 0.42);
  }
}

/** 方案三 / 指令串联拖出松手时的默认几何成型 */
export function buildDefaultTemplateAt(
  shape: TemplateShape,
  target: Vec2,
  fromOrigin: Vec2,
): TacticalGeometry {
  const dirAngle = Math.atan2(target.y - fromOrigin.y, target.x - fromOrigin.x);
  switch (shape) {
    case 'line': {
      const perp = dirAngle + Math.PI / 2;
      const half = 34;
      return {
        kind: 'line',
        start: { x: target.x - Math.cos(perp) * half, y: target.y - Math.sin(perp) * half },
        end: { x: target.x + Math.cos(perp) * half, y: target.y + Math.sin(perp) * half },
      };
    }
    case 'ellipse':
      return { kind: 'ellipse', center: { ...target }, rx: 32, ry: 22, rotationRad: dirAngle };
    case 'polygon': {
      const r = 28;
      return {
        kind: 'polygon',
        filled: true,
        points: [
          { x: target.x - r, y: target.y - r * 0.7 },
          { x: target.x + r, y: target.y - r * 0.85 },
          { x: target.x + r * 0.9, y: target.y + r * 0.75 },
          { x: target.x - r * 0.85, y: target.y + r * 0.8 },
        ],
      };
    }
    case 'sector':
      return {
        kind: 'sector',
        origin: { ...target },
        radiusM: 56,
        angleRad: dirAngle,
        spreadRad: (60 * Math.PI) / 180,
      };
  }
}

export function buildPointGeometry(pos: Vec2): Extract<TacticalGeometry, { kind: 'point' }> {
  return { kind: 'point', pos: { ...pos } };
}

export function buildLineSegmentGeometry(
  start: Vec2,
  end: Vec2,
): Extract<TacticalGeometry, { kind: 'line' }> {
  return { kind: 'line', start: { ...start }, end: { ...end } };
}

export function buildHollowCircleGeometry(
  center: Vec2,
  edgePt: Vec2,
  minRadiusM = 6,
): Extract<TacticalGeometry, { kind: 'circle' }> {
  const r = Math.max(minRadiusM, Math.hypot(edgePt.x - center.x, edgePt.y - center.y));
  return { kind: 'circle', center: { ...center }, radiusM: r };
}

/** 实心圆存储为 ellipse（rx = ry = r），便于后续选中未锁定图形后拖拽手柄调整为椭圆 */
export function buildAreaCircleGeometry(
  center: Vec2,
  edgePt: Vec2,
  minRadiusM = 8,
): Extract<TacticalGeometry, { kind: 'ellipse' }> {
  const r = Math.max(minRadiusM, Math.hypot(edgePt.x - center.x, edgePt.y - center.y));
  return { kind: 'ellipse', center: { ...center }, rx: r, ry: r, rotationRad: 0 };
}

/** 两点框选生成实心四边形 */
export function buildAreaQuadGeometry(
  cornerA: Vec2,
  cornerB: Vec2,
): Extract<TacticalGeometry, { kind: 'polygon' }> {
  const minX = Math.min(cornerA.x, cornerB.x);
  const maxX = Math.max(cornerA.x, cornerB.x);
  const minY = Math.min(cornerA.y, cornerB.y);
  const maxY = Math.max(cornerA.y, cornerB.y);
  return {
    kind: 'polygon',
    filled: true,
    points: [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ],
  };
}

export function buildPolygonGeometry(
  points: Vec2[],
  filled: boolean,
): Extract<TacticalGeometry, { kind: 'polygon' }> {
  return { kind: 'polygon', points: points.map((p) => ({ ...p })), filled };
}

export function buildAreaSectorGeometry(
  origin: Vec2,
  cursor: Vec2,
  spreadDeg: number,
  minRadiusM = 14,
): Extract<TacticalGeometry, { kind: 'sector' }> {
  const dx = cursor.x - origin.x;
  const dy = cursor.y - origin.y;
  const clampedDeg = Math.max(10, Math.min(350, spreadDeg));
  return {
    kind: 'sector',
    origin: { ...origin },
    radiusM: Math.max(minRadiusM, Math.hypot(dx, dy)),
    angleRad: Math.atan2(dy, dx),
    spreadRad: (clampedDeg * Math.PI) / 180,
  };
}

/** 两直线（无限延长线）交点；平行返回 null */
export function computeInfiniteLineIntersection(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): Vec2 | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const det = dax * dby - day * dbx;
  if (Math.abs(det) < EPS) return null;
  const t = ((b1.x - a1.x) * dby - (b1.y - a1.y) * dbx) / det;
  return { x: a1.x + t * dax, y: a1.y + t * day };
}

function segmentRayFromVertex(vertex: Vec2, start: Vec2, end: Vec2): { angle: number; tip: Vec2 } {
  const mid = { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 };
  const mdx = mid.x - vertex.x;
  const mdy = mid.y - vertex.y;
  const useMid = Math.hypot(mdx, mdy) > 1e-3;
  const ux = useMid ? mdx : end.x - start.x;
  const uy = useMid ? mdy : end.y - start.y;
  const angle = normalizeAnglePositive(Math.atan2(uy, ux));
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const projS = (start.x - vertex.x) * cos + (start.y - vertex.y) * sin;
  const projE = (end.x - vertex.x) * cos + (end.y - vertex.y) * sin;
  return { angle, tip: projE >= projS ? { ...end } : { ...start } };
}

/**
 * 计算两条线段在鼠标位置对应的夹角弧：
 * - 光标位于两主射线夹缝（象限 1）-> 内角 (φ)
 * - 光标位于两侧邻域（象限 2 / 4）-> 邻角 (π - φ)
 * - 光标位于对顶外侧（象限 3）-> 外角 (2π - φ)
 * - 弧线半径随光标到交点距离实时变化
 */
export function computeLineAngleArc(
  seg1: { start: Vec2; end: Vec2 },
  seg2: { start: Vec2; end: Vec2 },
  cursor: Vec2,
  minRadiusM = 14,
): Extract<TacticalGeometry, { kind: 'angle_arc' }> | null {
  const vertex = computeInfiniteLineIntersection(seg1.start, seg1.end, seg2.start, seg2.end);
  if (!vertex) return null;

  const r1 = segmentRayFromVertex(vertex, seg1.start, seg1.end);
  const r2 = segmentRayFromVertex(vertex, seg2.start, seg2.end);
  const d12 = normalizeAnglePositive(r2.angle - r1.angle);
  if (d12 < 1e-4 || Math.abs(d12 - Math.PI) < 1e-4 || Math.abs(d12 - TWO_PI) < 1e-4) {
    return null;
  }

  let ra: number;
  let rb: number;
  let phi: number;
  let ray1Tip: Vec2;
  let ray2Tip: Vec2;
  if (d12 < Math.PI) {
    ra = r1.angle;
    rb = r2.angle;
    phi = d12;
    ray1Tip = r1.tip;
    ray2Tip = r2.tip;
  } else {
    ra = r2.angle;
    rb = r1.angle;
    phi = TWO_PI - d12;
    ray1Tip = r2.tip;
    ray2Tip = r1.tip;
  }

  const dx = cursor.x - vertex.x;
  const dy = cursor.y - vertex.y;
  const dist = Math.hypot(dx, dy);
  const radiusM = Math.max(minRadiusM, dist);
  const cursorAng = dist > 1e-3 ? normalizeAnglePositive(Math.atan2(dy, dx)) : normalizeAnglePositive(ra + phi * 0.5);
  const rel = normalizeAnglePositive(cursorAng - ra);

  let startAngleRad: number;
  let sweepRad: number;
  let angleKind: AngleArcKind;

  if (rel <= phi) {
    startAngleRad = ra;
    sweepRad = phi;
    angleKind = 'interior';
  } else if (rel <= Math.PI) {
    startAngleRad = rb;
    sweepRad = Math.PI - phi;
    angleKind = 'adjacent';
  } else if (rel <= Math.PI + phi) {
    startAngleRad = rb;
    sweepRad = TWO_PI - phi;
    angleKind = 'exterior';
  } else {
    startAngleRad = normalizeAnglePositive(rb + Math.PI);
    sweepRad = Math.PI - phi;
    angleKind = 'adjacent';
  }

  const angleDeg = Math.round(((sweepRad * 180) / Math.PI) * 10) / 10;
  return {
    kind: 'angle_arc',
    vertex,
    startAngleRad,
    sweepRad,
    radiusM,
    angleDeg,
    angleKind,
    ray1Tip,
    ray2Tip,
  };
}

/** 夹角弧度数文字标签锚点（沿角平分线略外偏） */
export function angleArcLabelPosition(
  geo: Extract<TacticalGeometry, { kind: 'angle_arc' }>,
  offsetM: number,
): Vec2 {
  const midAng = geo.startAngleRad + geo.sweepRad * 0.5;
  const r = geo.radiusM + offsetM;
  return {
    x: geo.vertex.x + Math.cos(midAng) * r,
    y: geo.vertex.y + Math.sin(midAng) * r,
  };
}

/** 拖拽 rx / ry 手柄将实心圆或椭圆沿对应轴无损拉伸为椭圆 */
export function resizeEllipseByHandle(
  geo: Extract<TacticalGeometry, { kind: 'ellipse' }>,
  handleKind: 'rx' | 'ry',
  worldPt: Vec2,
  minRadiusM = 8,
): Extract<TacticalGeometry, { kind: 'ellipse' }> {
  const dx = worldPt.x - geo.center.x;
  const dy = worldPt.y - geo.center.y;
  const cos = Math.cos(-geo.rotationRad);
  const sin = Math.sin(-geo.rotationRad);
  const lx = dx * cos - dy * sin;
  const ly = dx * sin + dy * cos;
  if (handleKind === 'rx') {
    return { ...geo, rx: Math.max(minRadiusM, Math.abs(lx)) };
  }
  return { ...geo, ry: Math.max(minRadiusM, Math.abs(ly)) };
}

/** 已锁定图形被橡皮碰触拒绝时的短暂阻尼抖动位移（米） */
export function computeLockedShakeOffset(
  feedback: LockedShakeFeedback | null | undefined,
  graphicId: string,
  nowMs: number,
  invScale: number,
): Vec2 {
  if (!feedback || feedback.graphicId !== graphicId || feedback.durationMs <= 0) {
    return { x: 0, y: 0 };
  }
  const elapsed = nowMs - feedback.startedAtMs;
  if (elapsed < 0 || elapsed >= feedback.durationMs) {
    return { x: 0, y: 0 };
  }
  const progress = elapsed / feedback.durationMs;
  const decay = 1 - progress;
  const amp = 5.5 * invScale * decay;
  return {
    x: Math.sin(progress * Math.PI * 6) * amp,
    y: Math.cos(progress * Math.PI * 6) * amp * 0.25,
  };
}
