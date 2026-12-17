// GenTactix V2 frontend · M 族 CAD 绘图状态机与指针控制器
// 纯函数/可测控制器：承接全部 9 种点/线/面模式、未锁定椭圆 rx/ry 手柄拖拽与橡皮单击/拖擦。

import type { Vec2 } from '../engine/types';
import {
  buildAreaCircleGeometry,
  buildAreaQuadGeometry,
  buildAreaSectorGeometry,
  buildHollowCircleGeometry,
  buildLineSegmentGeometry,
  buildPointGeometry,
  buildPolygonGeometry,
  computeLineAngleArc,
  hitTestEllipseHandle,
  hitTestLineSegmentGraphic,
  hitTestTacticalGraphic,
  resizeEllipseByHandle,
} from './cadGeometry';
import type {
  CadDrawMode,
  PenColor,
  TacticalGeometry,
  TacticalGraphic,
  TacticalPlanState,
} from './cadTypes';

export { buildCadDraftPreview, getCadHighlightedGraphicIds } from './cadDraftPreview';

export type CadDraftState =
  | { kind: 'idle' }
  | { kind: 'line_segment'; anchor: Vec2; cursor: Vec2; pressedAt?: Vec2; dragged: boolean }
  | { kind: 'line_circle'; center: Vec2; cursor: Vec2; pressedAt?: Vec2; dragged: boolean }
  | { kind: 'area_circle'; center: Vec2; cursor: Vec2; pressedAt?: Vec2; dragged: boolean }
  | { kind: 'line_angle'; firstGraphicId: string; secondGraphicId?: string; cursor: Vec2 }
  | { kind: 'line_polygon'; points: Vec2[]; cursor: Vec2 }
  | { kind: 'area_polygon'; points: Vec2[]; cursor: Vec2 }
  | { kind: 'area_quad'; start: Vec2; cursor: Vec2; pressedAt?: Vec2; dragged: boolean }
  | { kind: 'area_sector'; origin: Vec2; cursor: Vec2; pressedAt?: Vec2; dragged: boolean }
  | { kind: 'ellipse_handle'; graphicId: string; handleKind: 'rx' | 'ry' };

export interface CadCommitPayload {
  color: PenColor;
  geometry: TacticalGeometry;
  dashGap: number;
  unitId?: number;
}

export interface CadPointerContext {
  plan: TacticalPlanState;
  mode: CadDrawMode;
  penColor: PenColor;
  dashGap: number;
  sectorSpreadDeg: number;
  selectedUnitId: number | null;
  selectedGraphicId: string | null;
  handleHitRadiusM?: number;
  onCommit: (payload: CadCommitPayload) => void;
  onUpdateGeometry: (graphicId: string, geometry: TacticalGeometry) => void;
}

export const INITIAL_CAD_DRAFT: CadDraftState = { kind: 'idle' };

const DRAG_COMMIT_THRESHOLD_M = 8;

function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function findLineById(
  graphics: TacticalGraphic[],
  id: string,
): { start: Vec2; end: Vec2 } | null {
  const g = graphics.find((x) => x.id === id);
  if (!g || g.geometry.kind !== 'line') return null;
  return g.geometry;
}

export function isCadDraftActive(draft: CadDraftState): boolean {
  return draft.kind !== 'idle';
}

/** 检测是否命中当前已选未锁定椭圆的 rx / ry 手柄，若命中则返回手柄拖拽态 */
export function tryBeginEllipseHandleDrag(
  plan: TacticalPlanState,
  selectedGraphicId: string | null,
  worldPos: Vec2,
  hitRadiusM = 14,
): CadDraftState | null {
  if (!selectedGraphicId) return null;
  const g = plan.graphics.find((x) => x.id === selectedGraphicId);
  if (!g || g.locked || g.geometry.kind !== 'ellipse') return null;
  const hit = hitTestEllipseHandle(g, worldPos, hitRadiusM);
  if (!hit) return null;
  return { kind: 'ellipse_handle', graphicId: g.id, handleKind: hit.kind };
}

/** 绘图态左键按下推进 CAD 状态机 */
export function cadPointerDown(
  draft: CadDraftState,
  worldPos: Vec2,
  ctx: CadPointerContext,
): CadDraftState {
  const { plan, mode, penColor, dashGap, sectorSpreadDeg, selectedUnitId, onCommit } = ctx;
  const unitId = selectedUnitId ?? undefined;

  // 若空闲且点中已选未锁定椭圆的 rx/ry 手柄，优先拖手柄变形
  if (draft.kind === 'idle') {
    const handleDrag = tryBeginEllipseHandleDrag(
      plan,
      ctx.selectedGraphicId,
      worldPos,
      ctx.handleHitRadiusM ?? 14,
    );
    if (handleDrag) return handleDrag;
  }

  switch (mode) {
    case 'point':
      onCommit({ color: penColor, geometry: buildPointGeometry(worldPos), dashGap, unitId });
      return INITIAL_CAD_DRAFT;

    case 'line_segment': {
      if (draft.kind === 'line_segment') {
        if (dist(draft.anchor, worldPos) >= 2) {
          onCommit({
            color: penColor,
            geometry: buildLineSegmentGeometry(draft.anchor, worldPos),
            dashGap,
            unitId,
          });
          return {
            kind: 'line_segment',
            anchor: { ...worldPos },
            cursor: { ...worldPos },
            pressedAt: { ...worldPos },
            dragged: false,
          };
        }
        return draft;
      }
      return {
        kind: 'line_segment',
        anchor: { ...worldPos },
        cursor: { ...worldPos },
        pressedAt: { ...worldPos },
        dragged: false,
      };
    }

    case 'line_circle':
    case 'area_circle': {
      const isArea = mode === 'area_circle';
      if (draft.kind === mode) {
        if (dist(draft.center, worldPos) >= 3) {
          const geometry = isArea
            ? buildAreaCircleGeometry(draft.center, worldPos)
            : buildHollowCircleGeometry(draft.center, worldPos);
          onCommit({ color: penColor, geometry, dashGap, unitId });
          return {
            kind: mode,
            center: { ...worldPos },
            cursor: { ...worldPos },
            pressedAt: { ...worldPos },
            dragged: false,
          };
        }
        return draft;
      }
      return {
        kind: mode,
        center: { ...worldPos },
        cursor: { ...worldPos },
        pressedAt: { ...worldPos },
        dragged: false,
      };
    }

    case 'line_angle': {
      if (draft.kind === 'line_angle' && draft.secondGraphicId) {
        const s1 = findLineById(plan.graphics, draft.firstGraphicId);
        const s2 = findLineById(plan.graphics, draft.secondGraphicId);
        if (s1 && s2) {
          const arc = computeLineAngleArc(s1, s2, worldPos);
          if (arc) {
            onCommit({ color: penColor, geometry: arc, dashGap, unitId });
          }
        }
        return INITIAL_CAD_DRAFT;
      }

      if (draft.kind === 'line_angle') {
        const hit2 = hitTestLineSegmentGraphic(
          plan.graphics,
          worldPos,
          plan.focusedWaveId,
          22,
          draft.firstGraphicId,
        );
        if (!hit2) return draft;
        const s1 = findLineById(plan.graphics, draft.firstGraphicId);
        const s2 = hit2.geometry.kind === 'line' ? hit2.geometry : null;
        if (!s1 || !s2 || !computeLineAngleArc(s1, s2, worldPos)) return draft;
        return {
          kind: 'line_angle',
          firstGraphicId: draft.firstGraphicId,
          secondGraphicId: hit2.id,
          cursor: { ...worldPos },
        };
      }

      const hit1 = hitTestLineSegmentGraphic(plan.graphics, worldPos, plan.focusedWaveId, 22);
      if (!hit1) return INITIAL_CAD_DRAFT;
      return { kind: 'line_angle', firstGraphicId: hit1.id, cursor: { ...worldPos } };
    }

    case 'line_polygon':
    case 'area_polygon': {
      if (draft.kind === mode) {
        return {
          kind: mode,
          points: [...draft.points, { ...worldPos }],
          cursor: { ...worldPos },
        };
      }
      return { kind: mode, points: [{ ...worldPos }], cursor: { ...worldPos } };
    }

    case 'area_quad': {
      if (draft.kind === 'area_quad') {
        if (Math.abs(worldPos.x - draft.start.x) >= 3 || Math.abs(worldPos.y - draft.start.y) >= 3) {
          onCommit({
            color: penColor,
            geometry: buildAreaQuadGeometry(draft.start, worldPos),
            dashGap,
            unitId,
          });
          return INITIAL_CAD_DRAFT;
        }
        return draft;
      }
      return {
        kind: 'area_quad',
        start: { ...worldPos },
        cursor: { ...worldPos },
        pressedAt: { ...worldPos },
        dragged: false,
      };
    }

    case 'area_sector': {
      if (draft.kind === 'area_sector') {
        if (dist(draft.origin, worldPos) >= 4) {
          onCommit({
            color: penColor,
            geometry: buildAreaSectorGeometry(draft.origin, worldPos, sectorSpreadDeg),
            dashGap,
            unitId,
          });
          return INITIAL_CAD_DRAFT;
        }
        return draft;
      }
      return {
        kind: 'area_sector',
        origin: { ...worldPos },
        cursor: { ...worldPos },
        pressedAt: { ...worldPos },
        dragged: false,
      };
    }
  }
}

/** 光标移动更新实时预览或驱动椭圆手柄拉伸 */
export function cadPointerMove(
  draft: CadDraftState,
  worldPos: Vec2,
  ctx: Pick<CadPointerContext, 'plan' | 'onUpdateGeometry'>,
): CadDraftState {
  if (draft.kind === 'idle') return draft;

  if (draft.kind === 'ellipse_handle') {
    const target = ctx.plan.graphics.find((g) => g.id === draft.graphicId);
    if (target && !target.locked && target.geometry.kind === 'ellipse') {
      const nextGeo = resizeEllipseByHandle(target.geometry, draft.handleKind, worldPos);
      ctx.onUpdateGeometry(target.id, nextGeo);
    }
    return draft;
  }

  if (
    draft.kind === 'line_segment' ||
    draft.kind === 'line_circle' ||
    draft.kind === 'area_circle' ||
    draft.kind === 'area_quad' ||
    draft.kind === 'area_sector'
  ) {
    const dragged =
      draft.dragged ||
      (draft.pressedAt !== undefined && dist(draft.pressedAt, worldPos) >= DRAG_COMMIT_THRESHOLD_M);
    return { ...draft, cursor: { ...worldPos }, dragged };
  }

  return { ...draft, cursor: { ...worldPos } };
}

/** 左键抬起：支持拖拽落笔同时不破坏点击-移动-点击的连画步进 */
export function cadPointerUp(
  draft: CadDraftState,
  worldPos: Vec2,
  ctx: CadPointerContext,
): CadDraftState {
  const { penColor, dashGap, sectorSpreadDeg, selectedUnitId, onCommit } = ctx;
  const unitId = selectedUnitId ?? undefined;

  if (draft.kind === 'ellipse_handle') {
    return INITIAL_CAD_DRAFT;
  }

  if (draft.kind === 'line_segment') {
    if (draft.dragged && dist(draft.anchor, worldPos) >= 3) {
      onCommit({
        color: penColor,
        geometry: buildLineSegmentGeometry(draft.anchor, worldPos),
        dashGap,
        unitId,
      });
      return { kind: 'line_segment', anchor: { ...worldPos }, cursor: { ...worldPos }, dragged: false };
    }
    return { kind: 'line_segment', anchor: draft.anchor, cursor: { ...worldPos }, dragged: false };
  }

  if (draft.kind === 'line_circle' || draft.kind === 'area_circle') {
    if (draft.dragged && dist(draft.center, worldPos) >= 4) {
      const geometry =
        draft.kind === 'area_circle'
          ? buildAreaCircleGeometry(draft.center, worldPos)
          : buildHollowCircleGeometry(draft.center, worldPos);
      onCommit({ color: penColor, geometry, dashGap, unitId });
      return { kind: draft.kind, center: { ...worldPos }, cursor: { ...worldPos }, dragged: false };
    }
    return { kind: draft.kind, center: draft.center, cursor: { ...worldPos }, dragged: false };
  }

  if (draft.kind === 'area_quad') {
    if (draft.dragged && (Math.abs(worldPos.x - draft.start.x) >= 3 || Math.abs(worldPos.y - draft.start.y) >= 3)) {
      onCommit({
        color: penColor,
        geometry: buildAreaQuadGeometry(draft.start, worldPos),
        dashGap,
        unitId,
      });
      return INITIAL_CAD_DRAFT;
    }
    return { kind: 'area_quad', start: draft.start, cursor: { ...worldPos }, dragged: false };
  }

  if (draft.kind === 'area_sector') {
    if (draft.dragged && dist(draft.origin, worldPos) >= 4) {
      onCommit({
        color: penColor,
        geometry: buildAreaSectorGeometry(draft.origin, worldPos, sectorSpreadDeg),
        dashGap,
        unitId,
      });
      return INITIAL_CAD_DRAFT;
    }
    return { kind: 'area_sector', origin: draft.origin, cursor: { ...worldPos }, dragged: false };
  }

  return draft;
}

/** 右键处理：Shift+右键闭合提交多边形；普通右键一律取消/断笔 */
export function cadRightClick(
  draft: CadDraftState,
  shiftKey: boolean,
  ctx: CadPointerContext,
): CadDraftState {
  if (draft.kind === 'idle') return draft;
  if ((draft.kind === 'line_polygon' || draft.kind === 'area_polygon') && shiftKey) {
    if (draft.points.length >= 3) {
      ctx.onCommit({
        color: ctx.penColor,
        geometry: buildPolygonGeometry(draft.points, draft.kind === 'area_polygon'),
        dashGap: ctx.dashGap,
        unitId: ctx.selectedUnitId ?? undefined,
      });
    }
    return INITIAL_CAD_DRAFT;
  }
  return INITIAL_CAD_DRAFT;
}

/** 橡皮擦除命中检查（支持单击与按住拖擦，已锁死图形回调给上层触发抖动） */
export function runEraserHit(
  plan: TacticalPlanState,
  worldPos: Vec2,
  lastTouchedId: string | null,
  onEraseOrReject: (graphicId: string) => void,
): string | null {
  const hit = hitTestTacticalGraphic(plan.graphics, worldPos, plan.focusedWaveId, 20);
  if (!hit) return null;
  if (hit.id !== lastTouchedId) {
    onEraseOrReject(hit.id);
  }
  return hit.id;
}
