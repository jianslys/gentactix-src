// GenTactix V2 frontend · M 族 CAD 草稿态转 Pixi L6 实时预览数据

import type { Vec2 } from '../engine/types';
import type { TacticalDragPreview } from '../render/tacticalPlanRenderer';
import type { DraftSelectablePart, DraftSelectionState } from './cadIntersectionSplit';
import {
  buildAreaCircleGeometry,
  buildAreaQuadGeometry,
  buildAreaSectorGeometry,
  buildHollowCircleGeometry,
  buildLineSegmentGeometry,
  computeLineAngleArc,
} from './cadGeometry';
import type { CadDraftState } from './cadPointerController';
import type {
  CadDrawMode,
  PenColor,
  TacticalGeometry,
  TacticalGraphic,
  TacticalPlanState,
  TacticalToolMode,
} from './cadTypes';

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function findLine(graphics: TacticalGraphic[], id: string): { start: Vec2; end: Vec2 } | null {
  const g = graphics.find((x) => x.id === id);
  if (!g || g.geometry.kind !== 'line') return null;
  return g.geometry;
}

export function getCadHighlightedGraphicIds(draft: CadDraftState): string[] {
  if (draft.kind !== 'line_angle') return [];
  return draft.secondGraphicId
    ? [draft.firstGraphicId, draft.secondGraphicId]
    : [draft.firstGraphicId];
}

/** 将当前 CAD 草稿态转为 Pixi L6 实时预览数据 */
export function buildCadDraftPreview(
  draft: CadDraftState,
  params: {
    plan: TacticalPlanState;
    penColor: PenColor;
    dashGap: number;
    sectorSpreadDeg: number;
    cursorWorld?: Vec2;
    toolMode?: TacticalToolMode;
    drawMode?: CadDrawMode;
    selectedGraphicId?: string | null;
    hoveredPart?: DraftSelectablePart | null;
    draftSelection?: DraftSelectionState;
    cableOrigin?: Vec2 | null;
  },
): TacticalDragPreview | null {
  const {
    plan,
    penColor,
    dashGap,
    sectorSpreadDeg,
    cursorWorld,
    toolMode,
    drawMode,
    selectedGraphicId,
    hoveredPart,
    draftSelection,
    cableOrigin,
  } = params;
  const selObj = selectedGraphicId ? plan.graphics.find((x) => x.id === selectedGraphicId) : undefined;
  const selectedEllipse = selObj && !selObj.locked && selObj.geometry.kind === 'ellipse' ? selObj.geometry : null;
  const baseHud = {
    color: penColor,
    dashGap,
    toolMode,
    drawMode,
    selectedGraphicId,
    selectedEllipse,
    hoveredPart: hoveredPart ?? null,
    draftSelection,
    cableOrigin: cableOrigin ?? null,
  };

  switch (draft.kind) {
    case 'idle': {
      const hasDirectiveOverlay =
        Boolean(hoveredPart) ||
        Boolean(draftSelection && draftSelection.category !== 'none') ||
        Boolean(cableOrigin);
      if (cursorWorld && (toolMode === 'draw' || toolMode === 'eraser')) {
        return {
          ...baseHud,
          cursorWorld,
          eraserRadiusM: toolMode === 'eraser' ? 22 : undefined,
        };
      }
      if (selectedEllipse || hasDirectiveOverlay) {
        return { ...baseHud, cursorWorld };
      }
      return null;
    }

    case 'ellipse_handle': {
      const target = plan.graphics.find((x) => x.id === draft.graphicId);
      const ellipse = target && target.geometry.kind === 'ellipse' ? target.geometry : selectedEllipse;
      return ellipse ? { ...baseHud, cursorWorld, selectedEllipse: ellipse } : null;
    }

    case 'line_segment':
      return {
        ...baseHud,
        anchorPoint: draft.anchor,
        cursorWorld: draft.cursor,
        geometry:
          dist(draft.anchor, draft.cursor) >= 2
            ? buildLineSegmentGeometry(draft.anchor, draft.cursor)
            : undefined,
      };

    case 'line_circle':
      return {
        ...baseHud,
        anchorPoint: draft.center,
        cursorWorld: draft.cursor,
        geometry:
          dist(draft.center, draft.cursor) >= 2
            ? buildHollowCircleGeometry(draft.center, draft.cursor)
            : undefined,
      };

    case 'area_circle':
      return {
        ...baseHud,
        anchorPoint: draft.center,
        cursorWorld: draft.cursor,
        geometry:
          dist(draft.center, draft.cursor) >= 2
            ? buildAreaCircleGeometry(draft.center, draft.cursor)
            : undefined,
      };

    case 'line_angle': {
      const highlightedGraphicIds = getCadHighlightedGraphicIds(draft);
      const s1 = findLine(plan.graphics, draft.firstGraphicId);
      const s2 = draft.secondGraphicId ? findLine(plan.graphics, draft.secondGraphicId) : null;
      const highlightGeometries: TacticalGeometry[] = [];
      if (s1) highlightGeometries.push({ kind: 'line', start: s1.start, end: s1.end });
      if (s2) highlightGeometries.push({ kind: 'line', start: s2.start, end: s2.end });
      if (!s1 || !s2) {
        return { ...baseHud, cursorWorld: draft.cursor, highlightedGraphicIds, highlightGeometries };
      }
      const arc = computeLineAngleArc(s1, s2, draft.cursor);
      return {
        ...baseHud,
        cursorWorld: draft.cursor,
        highlightedGraphicIds,
        highlightGeometries,
        geometry: arc ?? undefined,
      };
    }

    case 'line_polygon':
    case 'area_polygon':
      return {
        ...baseHud,
        polygonPoints: draft.points,
        polygonFilled: draft.kind === 'area_polygon',
        polygonClosed: draft.points.length >= 2,
        cursorWorld: draft.cursor,
      };

    case 'area_quad':
      return {
        ...baseHud,
        anchorPoint: draft.start,
        cursorWorld: draft.cursor,
        geometry: buildAreaQuadGeometry(draft.start, draft.cursor),
      };

    case 'area_sector':
      return {
        ...baseHud,
        anchorPoint: draft.origin,
        cursorWorld: draft.cursor,
        geometry: buildAreaSectorGeometry(draft.origin, draft.cursor, sectorSpreadDeg),
      };
  }
}
