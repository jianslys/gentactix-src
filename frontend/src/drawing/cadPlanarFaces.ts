// GenTactix V2 frontend · 平面交线剖分（半边图最小闭合环提取）与转正后草稿局部裁剪/退回辅助模块

import type { Vec2 } from '../engine/types';
import { hitTestGeometry } from './cadHitTest';
import type { TacticalGeometry, TacticalGraphic } from './cadTypes';

export {
  cropPromotedPartFromGraphics,
  restoreCommandToDraftGraphic,
  type PlanarAreaLike,
} from './cadDraftCrop';

export interface PlanarBaseEdge {
  sourceId: string;
  edgeIdx: number;
  isSmoothCurve: boolean;
  a: Vec2;
  b: Vec2;
}

export interface PlanarSegment {
  sourceGraphicId: string;
  start: Vec2;
  end: Vec2;
}

export interface PlanarExtractedFace {
  id: string;
  sourceGraphicId: string;
  points: Vec2[];
  area: number;
  perimeter: number;
  centroid: Vec2;
}

const SNAP_EPS_M = 2.0;
const MIN_FACE_AREA_M2 = 32.0;
const MIN_FACE_PERIMETER_M = 20.0;

function dist2d(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export function polygonAreaSigned(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!;
    const q = pts[(i + 1) % pts.length]!;
    sum += p.x * q.y - q.x * p.y;
  }
  return sum * 0.5;
}

export function polygonPerimeter(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    sum += dist2d(pts[i]!, pts[(i + 1) % pts.length]!);
  }
  return sum;
}

export function polygonCentroid(pts: Vec2[]): Vec2 {
  if (pts.length === 0) return { x: 0, y: 0 };
  const s = pts.reduce((acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }), { x: 0, y: 0 });
  return { x: s.x / pts.length, y: s.y / pts.length };
}

export function discretizeCircle(center: Vec2, radiusM: number, steps = 24): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    pts.push({ x: center.x + Math.cos(t) * radiusM, y: center.y + Math.sin(t) * radiusM });
  }
  return pts;
}

export function discretizeEllipse(
  geo: Extract<TacticalGeometry, { kind: 'ellipse' }>,
  steps = 24,
): Vec2[] {
  const pts: Vec2[] = [];
  const cosR = Math.cos(geo.rotationRad);
  const sinR = Math.sin(geo.rotationRad);
  for (let i = 0; i < steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const lx = Math.cos(t) * geo.rx;
    const ly = Math.sin(t) * geo.ry;
    pts.push({
      x: geo.center.x + lx * cosR - ly * sinR,
      y: geo.center.y + lx * sinR + ly * cosR,
    });
  }
  return pts;
}

export function discretizeSector(geo: Extract<TacticalGeometry, { kind: 'sector' }>): Vec2[] {
  const pts: Vec2[] = [{ ...geo.origin }];
  const steps = 16;
  const start = geo.angleRad - geo.spreadRad / 2;
  for (let i = 0; i <= steps; i++) {
    const a = start + (geo.spreadRad * i) / steps;
    pts.push({ x: geo.origin.x + Math.cos(a) * geo.radiusM, y: geo.origin.y + Math.sin(a) * geo.radiusM });
  }
  return pts;
}

export function graphicToClosedPolygon(g: TacticalGraphic): Vec2[] | null {
  const geo = g.geometry;
  if (geo.kind === 'polygon' && geo.points.length >= 3) return geo.points.map((p) => ({ ...p }));
  if (geo.kind === 'ellipse') return discretizeEllipse(geo, 24);
  if (geo.kind === 'circle') return discretizeCircle(geo.center, geo.radiusM, 24);
  if (geo.kind === 'sector') return discretizeSector(geo);
  return null;
}

export function discretizeGraphicEdges(g: TacticalGraphic): PlanarBaseEdge[] {
  const geo = g.geometry;
  if (geo.kind === 'line') {
    return [{ sourceId: g.id, edgeIdx: 0, isSmoothCurve: false, a: geo.start, b: geo.end }];
  }
  if (geo.kind === 'polygon' && geo.points.length >= 2) {
    const edges: PlanarBaseEdge[] = [];
    const isOpenPolyline = geo.filled === false && geo.closed === false;
    for (let i = 0; i < geo.points.length - 1; i++) {
      edges.push({ sourceId: g.id, edgeIdx: i, isSmoothCurve: isOpenPolyline, a: geo.points[i]!, b: geo.points[i + 1]! });
    }
    if (geo.points.length >= 3 && geo.closed !== false) {
      edges.push({
        sourceId: g.id,
        edgeIdx: geo.points.length - 1,
        isSmoothCurve: false,
        a: geo.points[geo.points.length - 1]!,
        b: geo.points[0]!,
      });
    }
    return edges;
  }
  if (geo.kind === 'circle') {
    const pts = discretizeCircle(geo.center, geo.radiusM, 24);
    return pts.map((p, i) => ({ sourceId: g.id, edgeIdx: i, isSmoothCurve: true, a: p, b: pts[(i + 1) % pts.length]! }));
  }
  if (geo.kind === 'ellipse') {
    const pts = discretizeEllipse(geo, 24);
    return pts.map((p, i) => ({ sourceId: g.id, edgeIdx: i, isSmoothCurve: true, a: p, b: pts[(i + 1) % pts.length]! }));
  }
  if (geo.kind === 'sector') {
    const pts = discretizeSector(geo);
    return pts.map((p, i) => ({ sourceId: g.id, edgeIdx: i, isSmoothCurve: true, a: p, b: pts[(i + 1) % pts.length]! }));
  }
  if (geo.kind === 'angle_arc') {
    const edges: PlanarBaseEdge[] = [];
    const steps = 12;
    let prev: Vec2 | null = null;
    for (let i = 0; i <= steps; i++) {
      const a = geo.startAngleRad + (geo.sweepRad * i) / steps;
      const cur = { x: geo.vertex.x + Math.cos(a) * geo.radiusM, y: geo.vertex.y + Math.sin(a) * geo.radiusM };
      if (prev) edges.push({ sourceId: g.id, edgeIdx: i - 1, isSmoothCurve: true, a: prev, b: cur });
      prev = cur;
    }
    return edges;
  }
  return [];
}

/** 半边平面图最小闭合环剖分：自动切出交叉线围合空腔与线劈开的局部半块面 */
export function extractPlanarFaces(
  segments: PlanarSegment[],
  graphics: TacticalGraphic[],
): PlanarExtractedFace[] {
  const vertices: Vec2[] = [];
  const getOrAddVertex = (pt: Vec2): number => {
    for (let i = 0; i < vertices.length; i++) {
      if (dist2d(vertices[i]!, pt) <= SNAP_EPS_M) return i;
    }
    vertices.push({ ...pt });
    return vertices.length - 1;
  };

  interface UndirEdge {
    u: number;
    v: number;
    sourceId: string;
    alive: boolean;
  }
  const edgeMap = new Map<string, UndirEdge>();
  for (const seg of segments) {
    const u = getOrAddVertex(seg.start);
    const v = getOrAddVertex(seg.end);
    if (u === v) continue;
    const key = u < v ? `${u}-${v}` : `${v}-${u}`;
    if (!edgeMap.has(key)) {
      edgeMap.set(key, { u: Math.min(u, v), v: Math.max(u, v), sourceId: seg.sourceGraphicId, alive: true });
    }
  }

  const edges = Array.from(edgeMap.values());
  const deg = new Array<number>(vertices.length).fill(0);
  for (const e of edges) {
    deg[e.u]! += 1;
    deg[e.v]! += 1;
  }

  // 剥离度 < 2 的悬空毛刺边
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (!e.alive) continue;
      if (deg[e.u]! < 2 || deg[e.v]! < 2) {
        e.alive = false;
        deg[e.u]! -= 1;
        deg[e.v]! -= 1;
        changed = true;
      }
    }
  }

  interface HalfEdge {
    from: number;
    to: number;
    revIdx: number;
    sourceId: string;
    angle: number;
    visited: boolean;
  }
  const halfEdges: HalfEdge[] = [];
  const outgoing: number[][] = Array.from({ length: vertices.length }, () => []);

  for (const e of edges) {
    if (!e.alive) continue;
    const pu = vertices[e.u]!;
    const pv = vertices[e.v]!;
    const idxFwd = halfEdges.length;
    const idxRev = idxFwd + 1;
    halfEdges.push({
      from: e.u,
      to: e.v,
      revIdx: idxRev,
      sourceId: e.sourceId,
      angle: Math.atan2(pv.y - pu.y, pv.x - pu.x),
      visited: false,
    });
    halfEdges.push({
      from: e.v,
      to: e.u,
      revIdx: idxFwd,
      sourceId: e.sourceId,
      angle: Math.atan2(pu.y - pv.y, pu.x - pv.x),
      visited: false,
    });
    outgoing[e.u]!.push(idxFwd);
    outgoing[e.v]!.push(idxRev);
  }

  for (const list of outgoing) {
    list.sort((a, b) => halfEdges[a]!.angle - halfEdges[b]!.angle);
  }

  const nextHalfEdgeMap = new Map<number, number>();
  for (let i = 0; i < halfEdges.length; i++) {
    const he = halfEdges[i]!;
    const vOut = outgoing[he.to]!;
    if (vOut.length === 0) continue;
    const revPos = vOut.indexOf(he.revIdx);
    if (revPos >= 0) {
      const nextPos = (revPos - 1 + vOut.length) % vOut.length;
      nextHalfEdgeMap.set(i, vOut[nextPos]!);
    }
  }

  const faces: PlanarExtractedFace[] = [];
  const closedGraphics = graphics.filter((g) => graphicToClosedPolygon(g) !== null);
  const maxSteps = halfEdges.length + 8;

  for (let i = 0; i < halfEdges.length; i++) {
    if (halfEdges[i]!.visited) continue;
    const cyclePts: Vec2[] = [];
    const sourceVotes = new Map<string, number>();
    let cur: number | undefined = i;
    let steps = 0;
    let closedOk = false;

    while (cur !== undefined && steps < maxSteps) {
      const he = halfEdges[cur]!;
      if (he.visited) {
        closedOk = cur === i && cyclePts.length >= 3;
        break;
      }
      he.visited = true;
      cyclePts.push({ ...vertices[he.from]! });
      sourceVotes.set(he.sourceId, (sourceVotes.get(he.sourceId) ?? 0) + 1);
      cur = nextHalfEdgeMap.get(cur);
      steps += 1;
    }

    if (!closedOk || cyclePts.length < 3) continue;
    const signed = polygonAreaSigned(cyclePts);
    if (signed <= MIN_FACE_AREA_M2) continue;
    const perim = polygonPerimeter(cyclePts);
    if (perim < MIN_FACE_PERIMETER_M) continue;

    const centroid = polygonCentroid(cyclePts);
    const enclosingClosed = closedGraphics.find((cg) => hitTestGeometry(cg.geometry, centroid, 0));
    let bestSrc = enclosingClosed?.id ?? halfEdges[i]!.sourceId;
    if (!enclosingClosed) {
      let bestCount = -1;
      for (const [sid, cnt] of sourceVotes) {
        if (cnt > bestCount) {
          bestCount = cnt;
          bestSrc = sid;
        }
      }
    }

    const dup = faces.some(
      (f) => dist2d(f.centroid, centroid) <= 3.0 && Math.abs(f.area - signed) <= Math.max(20, signed * 0.12),
    );
    if (!dup) {
      faces.push({
        id: `face:${bestSrc}:${faces.length}`,
        sourceGraphicId: bestSrc,
        points: cyclePts,
        area: signed,
        perimeter: perim,
        centroid,
      });
    }
  }

  // 兜底补充独立未交叉闭合图元
  for (const g of closedGraphics) {
    const poly = graphicToClosedPolygon(g);
    if (!poly) continue;
    const area = Math.abs(polygonAreaSigned(poly));
    const perim = polygonPerimeter(poly);
    if (area < MIN_FACE_AREA_M2 || perim < MIN_FACE_PERIMETER_M) continue;
    const centroid = polygonCentroid(poly);
    const hasSubOrSame = faces.some(
      (f) =>
        f.sourceGraphicId === g.id ||
        (dist2d(f.centroid, centroid) <= 3.0 && Math.abs(f.area - area) <= Math.max(20, area * 0.12)),
    );
    if (!hasSubOrSame) {
      faces.push({
        id: `area:${g.id}`,
        sourceGraphicId: g.id,
        points: poly,
        area,
        perimeter: perim,
        centroid,
      });
    }
  }

  // 面积由小到大排序：命中测试时优先拾取更精细的局部子面
  faces.sort((a, b) => a.area - b.area);
  return faces;
}
