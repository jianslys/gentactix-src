// GenTactix V2 frontend · 转正后草稿局部裁剪与指挥图例退回草稿操作

import type { Vec2 } from '../engine/types';
import { hitTestGeometry, pointInPolygon } from './cadHitTest';
import {
  graphicToClosedPolygon,
  polygonAreaSigned,
  polygonCentroid,
  type PlanarSegment,
} from './cadPlanarFaces';
import type { TacticalGeometry, TacticalGraphic } from './cadTypes';
import type { PromotedCommandGraphic } from './commandDirectiveTypes';

export interface PlanarAreaLike {
  sourceGraphicId: string;
  points: Vec2[];
}

function dist2d(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** 将转正选中的草稿局部从 plan.graphics 中真正裁掉，未选中的其余截段/局部半面原样保留 */
export function cropPromotedPartFromGraphics(
  graphics: TacticalGraphic[],
  nextGraphicSeq: number,
  allSplitSegments: PlanarSegment[],
  allAreas: PlanarAreaLike[],
  selection: {
    category: 'none' | 'line' | 'point' | 'area';
    segments: Array<{ sourceGraphicId: string; start: Vec2; end: Vec2; points?: Vec2[] }>;
    point: { sourceGraphicId?: string } | null;
    area: { sourceGraphicId: string; points: Vec2[] } | null;
  },
): { graphics: TacticalGraphic[]; nextGraphicSeq: number } {
  let seq = nextGraphicSeq;

  if (selection.category === 'point') {
    const srcId = selection.point?.sourceGraphicId;
    if (!srcId) return { graphics, nextGraphicSeq: seq };
    return {
      graphics: graphics.filter((g) => !(g.id === srcId && !g.locked && g.geometry.kind === 'point')),
      nextGraphicSeq: seq,
    };
  }

  if (selection.category === 'line' && selection.segments.length > 0) {
    const touchedIds = new Set(selection.segments.map((s) => s.sourceGraphicId));
    const selectedMids: Array<{ src: string; mid: Vec2 }> = [];
    for (const s of selection.segments) {
      const pts = s.points && s.points.length >= 2 ? s.points : [s.start, s.end];
      for (let i = 0; i < pts.length - 1; i++) {
        selectedMids.push({
          src: s.sourceGraphicId,
          mid: { x: (pts[i]!.x + pts[i + 1]!.x) * 0.5, y: (pts[i]!.y + pts[i + 1]!.y) * 0.5 },
        });
      }
    }

    const out: TacticalGraphic[] = [];
    for (const g of graphics) {
      if (!touchedIds.has(g.id) || g.locked) {
        out.push(g);
        continue;
      }
      const sibSegs = allSplitSegments.filter((seg) => seg.sourceGraphicId === g.id);
      if (sibSegs.length === 0) {
        continue;
      }
      const survivors = sibSegs.filter((seg) => {
        const mid = { x: (seg.start.x + seg.end.x) * 0.5, y: (seg.start.y + seg.end.y) * 0.5 };
        return !selectedMids.some((sel) => sel.src === g.id && dist2d(sel.mid, mid) <= 2.5);
      });
      const chains: Vec2[][] = [];
      for (const seg of survivors) {
        const prev = chains[chains.length - 1];
        if (prev && dist2d(prev[prev.length - 1]!, seg.start) <= 2.5) {
          prev.push({ ...seg.end });
        } else {
          chains.push([{ ...seg.start }, { ...seg.end }]);
        }
      }
      if (chains.length >= 2) {
        const first = chains[0]!;
        const last = chains[chains.length - 1]!;
        if (dist2d(last[last.length - 1]!, first[0]!) <= 2.5) {
          last.push(...first.slice(1));
          chains.shift();
        }
      }
      for (const pts of chains) {
        const geo: TacticalGeometry =
          pts.length === 2
            ? { kind: 'line', start: { ...pts[0]! }, end: { ...pts[1]! } }
            : { kind: 'polygon', points: pts, filled: false, closed: false };
        out.push({
          id: `cmd-${seq++}`,
          color: g.color,
          geometry: geo,
          dashGap: g.dashGap,
          unitId: undefined,
          waveId: undefined,
          orderInCell: 0,
          startTimeText: '',
          endTimeText: '',
          locked: false,
        });
      }
    }
    return { graphics: out, nextGraphicSeq: seq };
  }

  if (selection.category === 'area' && selection.area) {
    const targetSrc = graphics.find((g) => g.id === selection.area!.sourceGraphicId && !g.locked);
    if (!targetSrc || graphicToClosedPolygon(targetSrc) === null) {
      return { graphics, nextGraphicSeq: seq };
    }
    const selCentroid = polygonCentroid(selection.area.points);
    const selArea = Math.abs(polygonAreaSigned(selection.area.points));
    const closedPoly = graphicToClosedPolygon(targetSrc)!;
    const siblingsInsideSrc = allAreas.filter((f) => {
      const fCentroid = polygonCentroid(f.points);
      const fArea = Math.abs(polygonAreaSigned(f.points));
      if (dist2d(fCentroid, selCentroid) <= 3.0 && Math.abs(fArea - selArea) <= Math.max(20, selArea * 0.12)) {
        return false;
      }
      return hitTestGeometry(targetSrc.geometry, fCentroid, 0) && pointInPolygon(fCentroid, closedPoly);
    });

    const out: TacticalGraphic[] = [];
    for (const g of graphics) {
      if (g.id !== targetSrc.id) {
        out.push(g);
        continue;
      }
      for (const sib of siblingsInsideSrc) {
        out.push({
          id: `cmd-${seq++}`,
          color: g.color,
          geometry: { kind: 'polygon', points: sib.points.map((p) => ({ ...p })), filled: true },
          dashGap: g.dashGap,
          unitId: undefined,
          waveId: undefined,
          orderInCell: 0,
          startTimeText: '',
          endTimeText: '',
          locked: false,
        });
      }
    }
    return { graphics: out, nextGraphicSeq: seq };
  }

  return { graphics, nextGraphicSeq: seq };
}

/** 将未签发的转正指挥图例退回普通草稿层 */
export function restoreCommandToDraftGraphic(
  cmd: PromotedCommandGraphic,
  nextSeq: number,
): TacticalGraphic | null {
  if (cmd.points.length === 0) return null;
  let geometry: TacticalGeometry;
  if (cmd.geometryKind === 'point') {
    geometry = { kind: 'point', pos: { ...cmd.points[0]! } };
  } else if (cmd.geometryKind === 'polyline') {
    if (cmd.points.length === 2) {
      geometry = { kind: 'line', start: { ...cmd.points[0]! }, end: { ...cmd.points[1]! } };
    } else {
      geometry = { kind: 'polygon', points: cmd.points.map((p) => ({ ...p })), filled: false, closed: false };
    }
  } else if (cmd.geometryKind === 'polygon' && cmd.points.length >= 3) {
    geometry = { kind: 'polygon', points: cmd.points.map((p) => ({ ...p })), filled: true };
  } else {
    return null;
  }

  return {
    id: `cmd-${nextSeq}`,
    color: 'blue',
    geometry,
    dashGap: 0,
    unitId: undefined,
    waveId: undefined,
    orderInCell: 0,
    startTimeText: '',
    endTimeText: '',
    locked: false,
  };
}
