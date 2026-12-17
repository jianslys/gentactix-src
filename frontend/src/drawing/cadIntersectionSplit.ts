// GenTactix V2 frontend · CAD 草稿交点自动识别、局部线段/点/面切分与三类选取硬边界

import type { Vec2 } from '../engine/types';
import { geometryCentroid, pointInPolygon, pointToSegmentDist } from './cadHitTest';
import {
  cropPromotedPartFromGraphics,
  discretizeGraphicEdges,
  extractPlanarFaces,
  restoreCommandToDraftGraphic,
} from './cadPlanarFaces';
import type { TacticalGraphic } from './cadTypes';

export { cropPromotedPartFromGraphics, restoreCommandToDraftGraphic };

export interface LocalSegmentPart {
  kind: 'line_part';
  id: string;
  sourceGraphicId: string;
  start: Vec2;
  end: Vec2;
  /** 完整折点序列（直段为 [start, end]，弧/曲线段为连续采样顶点） */
  points?: Vec2[];
}

export interface LocalPointPart {
  kind: 'point_part';
  id: string;
  sourceGraphicId?: string;
  instanceRefId?: string;
  pos: Vec2;
  isIntersection: boolean;
}

export interface LocalAreaPart {
  kind: 'area_part';
  id: string;
  sourceGraphicId: string;
  points: Vec2[];
}

export type DraftSelectablePart = LocalSegmentPart | LocalPointPart | LocalAreaPart;

export interface DraftSelectionState {
  category: 'none' | 'line' | 'point' | 'area';
  segments: LocalSegmentPart[];
  point: LocalPointPart | null;
  area: LocalAreaPart | null;
}

export const EMPTY_DRAFT_SELECTION: DraftSelectionState = {
  category: 'none',
  segments: [],
  point: null,
  area: null,
};

const MIN_SEGMENT_LEN_M = 4.0;
const SNAP_EPS_M = 2.0;

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function samePoint(a: Vec2, b: Vec2, eps = SNAP_EPS_M): boolean {
  return dist(a, b) <= eps;
}

function segmentIntersectionT(
  a1: Vec2,
  a2: Vec2,
  b1: Vec2,
  b2: Vec2,
): { t: number; u: number; pt: Vec2 } | null {
  const dax = a2.x - a1.x;
  const day = a2.y - a1.y;
  const dbx = b2.x - b1.x;
  const dby = b2.y - b1.y;
  const det = dax * dby - day * dbx;
  if (Math.abs(det) < 1e-6) return null;
  const dx = b1.x - a1.x;
  const dy = b1.y - a1.y;
  const t = (dx * dby - dy * dbx) / det;
  const u = (dx * day - dy * dax) / det;
  if (t < -1e-4 || t > 1 + 1e-4 || u < -1e-4 || u > 1 + 1e-4) return null;
  const ct = Math.max(0, Math.min(1, t));
  return {
    t: ct,
    u: Math.max(0, Math.min(1, u)),
    pt: { x: a1.x + ct * dax, y: a1.y + ct * day },
  };
}

export interface AtomicDraftSegment {
  sourceGraphicId: string;
  start: Vec2;
  end: Vec2;
  isSmoothCurve: boolean;
}

function chainSmoothAtomicSegments(
  sourceId: string,
  atomics: AtomicDraftSegment[],
  blockerPts: Vec2[],
): LocalSegmentPart[] {
  const isBlockedAt = (pt: Vec2) => blockerPts.some((b) => samePoint(b, pt));
  const rawChains: Vec2[][] = [];
  for (const seg of atomics) {
    const prev = rawChains[rawChains.length - 1];
    if (prev && samePoint(prev[prev.length - 1]!, seg.start) && !isBlockedAt(seg.start)) {
      prev.push({ ...seg.end });
    } else {
      rawChains.push([{ ...seg.start }, { ...seg.end }]);
    }
  }
  if (rawChains.length >= 2) {
    const first = rawChains[0]!;
    const last = rawChains[rawChains.length - 1]!;
    if (samePoint(last[last.length - 1]!, first[0]!) && !isBlockedAt(first[0]!)) {
      last.push(...first.slice(1));
      rawChains.shift();
    }
  }
  return rawChains.map((pts, idx) => ({
    kind: 'line_part',
    id: `seg:${sourceId}:c${idx}`,
    sourceGraphicId: sourceId,
    start: { ...pts[0]! },
    end: { ...pts[pts.length - 1]! },
    points: pts,
  }));
}

/** 提取全部草稿的交点切分结果：局部线段（含连续弧段）、草稿点/真交点、局部/封闭平面剖分面 */
export function extractSplittableDraftParts(graphics: TacticalGraphic[]): {
  segments: LocalSegmentPart[];
  atomicSegments: AtomicDraftSegment[];
  points: LocalPointPart[];
  areas: LocalAreaPart[];
} {
  const baseEdges = graphics.flatMap(discretizeGraphicEdges);
  const splitParams = baseEdges.map(() => new Array<number>(0));
  const rawIntersections: Vec2[] = [];

  for (let i = 0; i < baseEdges.length; i++) {
    const e1 = baseEdges[i]!;
    for (let j = i + 1; j < baseEdges.length; j++) {
      const e2 = baseEdges[j]!;
      const hit = segmentIntersectionT(e1.a, e1.b, e2.a, e2.b);
      if (!hit) continue;
      const e1Interior = hit.t > 0.01 && hit.t < 0.99;
      const e2Interior = hit.u > 0.01 && hit.u < 0.99;
      // 同一图形内部的相邻拐点或圆弧相邻采样弦首尾相连，绝不当成交点
      if (e1.sourceId === e2.sourceId && !e1Interior && !e2Interior) continue;
      if (e1Interior) splitParams[i]!.push(hit.t);
      if (e2Interior) splitParams[j]!.push(hit.u);
      if (e1Interior || e2Interior) rawIntersections.push(hit.pt);
    }
  }

  const atomicSegments: AtomicDraftSegment[] = [];
  for (let i = 0; i < baseEdges.length; i++) {
    const e = baseEdges[i]!;
    const ts = [0, ...splitParams[i]!, 1].sort((a, b) => a - b);
    const dedupTs: number[] = [];
    for (const t of ts) {
      if (dedupTs.length === 0 || Math.abs(t - dedupTs[dedupTs.length - 1]!) > 1e-3) {
        dedupTs.push(t);
      }
    }
    for (let k = 0; k < dedupTs.length - 1; k++) {
      const t0 = dedupTs[k]!;
      const t1 = dedupTs[k + 1]!;
      const start = { x: e.a.x + (e.b.x - e.a.x) * t0, y: e.a.y + (e.b.y - e.a.y) * t0 };
      const end = { x: e.a.x + (e.b.x - e.a.x) * t1, y: e.a.y + (e.b.y - e.a.y) * t1 };
      if (dist(start, end) >= MIN_SEGMENT_LEN_M) {
        atomicSegments.push({
          sourceGraphicId: e.sourceId,
          start,
          end,
          isSmoothCurve: e.isSmoothCurve,
        });
      }
    }
  }

  // 三岔或十字以上真汇交顶点也计入真交点；两段折弯角点（度=2）绝不误判为点
  const endpointClusters: Array<{ pos: Vec2; count: number }> = [];
  for (const seg of atomicSegments) {
    for (const ep of [seg.start, seg.end]) {
      const hit = endpointClusters.find((c) => samePoint(c.pos, ep));
      if (hit) hit.count += 1;
      else endpointClusters.push({ pos: ep, count: 1 });
    }
  }
  for (const cl of endpointClusters) {
    if (cl.count >= 3) rawIntersections.push(cl.pos);
  }

  const points: LocalPointPart[] = [];
  for (const g of graphics) {
    if (g.geometry.kind === 'point') {
      points.push({
        kind: 'point_part',
        id: `pt:${g.id}`,
        sourceGraphicId: g.id,
        pos: { ...g.geometry.pos },
        isIntersection: false,
      });
    }
  }
  for (let idx = 0; idx < rawIntersections.length; idx++) {
    const pt = rawIntersections[idx]!;
    if (!points.some((p) => samePoint(p.pos, pt))) {
      points.push({
        kind: 'point_part',
        id: `ix:${idx}`,
        pos: pt,
        isIntersection: true,
      });
    }
  }

  const blockerPts = points.map((p) => p.pos);
  const segments: LocalSegmentPart[] = [];
  const smoothByGraphic = new Map<string, AtomicDraftSegment[]>();
  const flushSmooth = (srcId: string) => {
    const list = smoothByGraphic.get(srcId);
    if (list && list.length > 0) {
      segments.push(...chainSmoothAtomicSegments(srcId, list, blockerPts));
      smoothByGraphic.delete(srcId);
    }
  };
  for (let i = 0; i < atomicSegments.length; i++) {
    const seg = atomicSegments[i]!;
    if (seg.isSmoothCurve) {
      const list = smoothByGraphic.get(seg.sourceGraphicId) ?? [];
      list.push(seg);
      smoothByGraphic.set(seg.sourceGraphicId, list);
    } else {
      segments.push({
        kind: 'line_part',
        id: `seg:${seg.sourceGraphicId}:${i}`,
        sourceGraphicId: seg.sourceGraphicId,
        start: seg.start,
        end: seg.end,
        points: [seg.start, seg.end],
      });
    }
  }
  for (const srcId of Array.from(smoothByGraphic.keys())) {
    flushSmooth(srcId);
  }

  const planarFaces = extractPlanarFaces(atomicSegments, graphics);
  const areas: LocalAreaPart[] = planarFaces.map((f) => ({
    kind: 'area_part',
    id: f.id,
    sourceGraphicId: f.sourceGraphicId,
    points: f.points,
  }));

  return { segments, atomicSegments, points, areas };
}

/** 判定两条局部线段是否通过端点相连（共端点或距离 <= SNAP_EPS_M） */
export function areSegmentsConnected(a: LocalSegmentPart, b: LocalSegmentPart): boolean {
  return (
    samePoint(a.start, b.start) ||
    samePoint(a.start, b.end) ||
    samePoint(a.end, b.start) ||
    samePoint(a.end, b.end)
  );
}

/** 校验一组局部线段是否全部连通为一个连续组件 */
export function isSegmentGroupConnected(segs: LocalSegmentPart[]): boolean {
  if (segs.length <= 1) return true;
  const visited = new Set<number>([0]);
  const queue = [0];
  while (queue.length > 0) {
    const idx = queue.shift()!;
    for (let j = 0; j < segs.length; j++) {
      if (!visited.has(j) && areSegmentsConnected(segs[idx]!, segs[j]!)) {
        visited.add(j);
        queue.push(j);
      }
    }
  }
  return visited.size === segs.length;
}

export interface SelectionToggleOutcome {
  selection: DraftSelectionState;
  rejectedReason?: string;
}

/** 三类几何选取硬边界：线仅许连通多选；点严格单选；面严格单选不合并 */
export function toggleSelectDraftPart(
  current: DraftSelectionState,
  part: DraftSelectablePart,
): SelectionToggleOutcome {
  if (part.kind === 'point_part') {
    const already = current.category === 'point' && current.point?.id === part.id;
    return {
      selection: already
        ? EMPTY_DRAFT_SELECTION
        : { category: 'point', segments: [], point: part, area: null },
    };
  }

  if (part.kind === 'area_part') {
    const already = current.category === 'area' && current.area?.id === part.id;
    return {
      selection: already
        ? EMPTY_DRAFT_SELECTION
        : { category: 'area', segments: [], point: null, area: part },
    };
  }

  if (current.category !== 'line') {
    return {
      selection: { category: 'line', segments: [part], point: null, area: null },
    };
  }

  const existingIdx = current.segments.findIndex((s) => s.id === part.id);
  if (existingIdx >= 0) {
    const nextSegs = current.segments.filter((s) => s.id !== part.id);
    if (nextSegs.length === 0) return { selection: EMPTY_DRAFT_SELECTION };
    if (!isSegmentGroupConnected(nextSegs)) {
      return {
        selection: { category: 'line', segments: [part], point: null, area: null },
      };
    }
    return { selection: { category: 'line', segments: nextSegs, point: null, area: null } };
  }

  const touches = current.segments.some((s) => areSegmentsConnected(s, part));
  if (!touches) {
    return {
      selection: current,
      rejectedReason: '仅允许连通多选存在共同交点的局部线段，禁止隔空拼选',
    };
  }
  return {
    selection: { category: 'line', segments: [...current.segments, part], point: null, area: null },
  };
}

/** 将已连通选中的局部线段/弧段串联烘焙为连续折线顶点列 */
export function buildOrderedPolylinePoints(segs: LocalSegmentPart[]): Vec2[] {
  if (segs.length === 0) return [];
  const ptsOf = (s: LocalSegmentPart): Vec2[] =>
    s.points && s.points.length >= 2 ? s.points.map((p) => ({ ...p })) : [{ ...s.start }, { ...s.end }];
  const unused = segs.slice(1);
  const chain: Vec2[] = ptsOf(segs[0]!);
  while (unused.length > 0) {
    const head = chain[0]!;
    const tail = chain[chain.length - 1]!;
    let matched = false;
    for (let i = 0; i < unused.length; i++) {
      const s = unused[i]!;
      const sp = ptsOf(s);
      if (samePoint(tail, s.start)) {
        chain.push(...sp.slice(1));
        unused.splice(i, 1);
        matched = true;
        break;
      }
      if (samePoint(tail, s.end)) {
        chain.push(...sp.slice(0, -1).reverse());
        unused.splice(i, 1);
        matched = true;
        break;
      }
      if (samePoint(head, s.end)) {
        chain.unshift(...sp.slice(0, -1));
        unused.splice(i, 1);
        matched = true;
        break;
      }
      if (samePoint(head, s.start)) {
        chain.unshift(...sp.slice(1).reverse());
        unused.splice(i, 1);
        matched = true;
        break;
      }
    }
    if (!matched) break;
  }
  return chain;
}

function pointToSegmentPartDist(worldPos: Vec2, seg: LocalSegmentPart): number {
  const pts = seg.points && seg.points.length >= 2 ? seg.points : [seg.start, seg.end];
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pointToSegmentDist(worldPos, pts[i]!, pts[i + 1]!);
    if (d < best) best = d;
  }
  return best;
}

/** 拾取光标下最近的局部几何：按光标实际距离竞逐，禁止点大磁铁抢走线上鼠标选中 */
export function hitTestDraftPart(
  parts: { segments: LocalSegmentPart[]; points: LocalPointPart[]; areas: LocalAreaPart[] },
  worldPos: Vec2,
  toleranceM = 12,
): DraftSelectablePart | null {
  const userPtRadius = Math.min(toleranceM, 9);
  const ixPtRadius = Math.min(toleranceM * 0.45, 4.5);
  let bestPt: LocalPointPart | null = null;
  let bestPtDist = Infinity;
  for (const pt of parts.points) {
    const maxR = pt.isIntersection ? ixPtRadius : userPtRadius;
    const d = dist(worldPos, pt.pos);
    if (d <= maxR && d < bestPtDist) {
      bestPtDist = d;
      bestPt = pt;
    }
  }

  let bestSeg: LocalSegmentPart | null = null;
  let bestSegDist = Math.min(toleranceM, 10);
  for (const seg of parts.segments) {
    const d = pointToSegmentPartDist(worldPos, seg);
    if (d <= bestSegDist) {
      bestSegDist = d;
      bestSeg = seg;
    }
  }

  if (bestPt && bestSeg) {
    if (bestPt.isIntersection) {
      return bestPtDist <= 4.2 ? bestPt : bestSeg;
    }
    return bestPtDist <= bestSegDist + 1.5 ? bestPt : bestSeg;
  }
  if (bestPt) return bestPt;
  if (bestSeg) return bestSeg;

  // areas 已按面积从小到大排序，优先返回最精细的局部面
  for (let i = 0; i < parts.areas.length; i++) {
    const area = parts.areas[i]!;
    if (pointInPolygon(worldPos, area.points)) return area;
    const c = geometryCentroid({ kind: 'polygon', points: area.points, filled: true });
    if (dist(worldPos, c) <= Math.min(6, toleranceM * 0.5)) return area;
  }
  return null;
}
