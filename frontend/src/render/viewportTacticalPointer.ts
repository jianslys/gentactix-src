// GenTactix V2 frontend · 参谋副地图 CAD 标绘指针/滚轮调度适配器

import type React from 'react';
import {
  INITIAL_CAD_DRAFT,
  buildCadDraftPreview,
  cadPointerDown,
  cadPointerMove,
  cadPointerUp,
  cadRightClick,
  isCadDraftActive,
  runEraserHit,
  tryBeginEllipseHandleDrag,
  type CadDraftState,
  type CadPointerContext,
} from '../drawing/cadPointerController';
import type { Vec2 } from '../engine/types';
import {
  hitTestTacticalGraphic,
  type CadDrawMode,
  type PenColor,
  type TacticalGeometry,
  type TacticalPlanState,
  type TacticalToolMode,
} from '../store/tacticalPlanStore';
import { type MapViewMode } from './canvasLayers';
import { getCameraMetrics, type CameraView } from './layers/transform';
import { hitTestPromotedCommand } from './commandLegendRenderer';
import type { NineLayerViewportProps, TacticalDirectiveViewportBridge } from './viewportTypes';

export {
  INITIAL_CAD_DRAFT,
  buildCadDraftPreview,
  cadPointerDown,
  cadPointerMove,
  cadPointerUp,
  cadRightClick,
  isCadDraftActive,
  runEraserHit,
  tryBeginEllipseHandleDrag,
  type CadDraftState,
  type CadPointerContext,
};

export interface TacticalPointerRefs {
  cadDraftRef: React.MutableRefObject<CadDraftState>;
  eraserDraggingRef: React.MutableRefObject<boolean>;
  eraserLastHitRef: React.MutableRefObject<string | null>;
  cursorWorldRef: React.MutableRefObject<Vec2 | undefined>;
  suppressClickRef: React.MutableRefObject<boolean>;
}

export interface TacticalPointerProps {
  tacticalPlan: TacticalPlanState;
  tacticalToolMode: TacticalToolMode;
  tacticalPenColor: PenColor;
  tacticalCadDrawMode: CadDrawMode;
  tacticalDashGap: number;
  tacticalCadMenuOpen: boolean;
  onCloseTacticalCadMenu?: () => void;
  tacticalSelectedUnitId: number | null;
  tacticalSelectedGraphicId: string | null;
  tacticalSectorSpreadDeg: number;
  worldPerPx?: number;
  onCommitTacticalGraphic?: NineLayerViewportProps['onCommitTacticalGraphic'];
  onUpdateTacticalGraphicGeometry?: (graphicId: string, geometry: TacticalGeometry) => void;
  onEraseTacticalGraphic?: (graphicId: string) => void;
  directiveCtrl?: TacticalDirectiveViewportBridge;
  syncPreviewToPixi: (overrideOpts?: { dashGap?: number; sectorSpreadDeg?: number }) => void;
}

function runTacticalEraserAt(
  plan: TacticalPlanState,
  worldPos: Vec2,
  lastHitId: string | null,
  onErase?: (graphicId: string) => void,
): string | null {
  const draftHit = runEraserHit(plan, worldPos, lastHitId, (id) => onErase?.(id));
  if (draftHit) return draftHit;
  const cmdHit = hitTestPromotedCommand(plan.promotedCommands ?? [], worldPos, 20);
  if (!cmdHit) return null;
  if (cmdHit.id !== lastHitId) {
    onErase?.(cmdHit.id);
  }
  return cmdHit.id;
}

export function computeWorldPerPx(
  stageW: number,
  stageH: number,
  worldWidthM: number,
  worldHeightM: number,
  camera?: CameraView,
): number {
  const m = getCameraMetrics({
    widthPx: stageW,
    heightPx: stageH,
    worldWidthM,
    worldHeightM,
    camera,
  });
  return 1 / Math.max(0.05, m.scale);
}

export function buildCadPointerContext(p: TacticalPointerProps): CadPointerContext {
  return {
    plan: p.tacticalPlan,
    mode: p.tacticalCadDrawMode,
    penColor: p.tacticalPenColor,
    dashGap: p.tacticalDashGap,
    sectorSpreadDeg: p.tacticalSectorSpreadDeg,
    selectedUnitId: null,
    selectedGraphicId: p.tacticalSelectedGraphicId,
    handleHitRadiusM: 20,
    onCommit: (payload) => p.onCommitTacticalGraphic?.(payload),
    onUpdateGeometry: (id, geo) => p.onUpdateTacticalGraphicGeometry?.(id, geo),
  };
}

/** 处理战术副地图指针按下；返回 true 表示事件已被 CAD/橡皮/椭圆手柄消费 */
export function dispatchTacticalPointerDown(
  ev: React.PointerEvent<HTMLDivElement>,
  worldPos: Vec2,
  refs: TacticalPointerRefs,
  p: TacticalPointerProps,
): boolean {
  if (p.tacticalCadMenuOpen) {
    p.onCloseTacticalCadMenu?.();
  }
  if (ev.button === 2 && (p.tacticalCadMenuOpen || isCadDraftActive(refs.cadDraftRef.current))) {
    ev.preventDefault();
    return true;
  }

  refs.cursorWorldRef.current = worldPos;

  if (ev.button === 0 && p.tacticalToolMode === 'eraser') {
    refs.eraserDraggingRef.current = true;
    refs.eraserLastHitRef.current = runTacticalEraserAt(
      p.tacticalPlan,
      worldPos,
      null,
      p.onEraseTacticalGraphic,
    );
    refs.suppressClickRef.current = true;
    return true;
  }

  if (ev.button === 0 && p.tacticalToolMode === 'draw') {
    refs.cadDraftRef.current = cadPointerDown(refs.cadDraftRef.current, worldPos, buildCadPointerContext(p));
    p.syncPreviewToPixi();
    refs.suppressClickRef.current = true;
    return true;
  }

  if (ev.button === 0 && p.tacticalToolMode === 'none') {
    const handleDrag = tryBeginEllipseHandleDrag(
      p.tacticalPlan,
      p.tacticalSelectedGraphicId,
      worldPos,
      20,
    );
    if (handleDrag) {
      refs.cadDraftRef.current = handleDrag;
      refs.suppressClickRef.current = true;
      return true;
    }
  }

  return false;
}

/** 处理战术副地图指针移动；返回 true 表示已由橡皮拖擦或 CAD 草稿/手柄消费 */
export function dispatchTacticalPointerMove(
  ev: React.PointerEvent<HTMLDivElement>,
  worldPos: Vec2,
  refs: TacticalPointerRefs,
  p: TacticalPointerProps,
): boolean {
  if (p.tacticalToolMode === 'eraser' && (refs.eraserDraggingRef.current || ev.buttons === 1)) {
    refs.cursorWorldRef.current = worldPos;
    refs.eraserLastHitRef.current = runTacticalEraserAt(
      p.tacticalPlan,
      worldPos,
      refs.eraserLastHitRef.current,
      p.onEraseTacticalGraphic,
    );
    return true;
  }

  if (isCadDraftActive(refs.cadDraftRef.current)) {
    refs.cursorWorldRef.current = worldPos;
    refs.cadDraftRef.current = cadPointerMove(refs.cadDraftRef.current, worldPos, {
      plan: p.tacticalPlan,
      onUpdateGeometry: (id, geo) => p.onUpdateTacticalGraphicGeometry?.(id, geo),
    });
    p.syncPreviewToPixi();
    return true;
  }

  if (p.tacticalToolMode === 'none' && p.directiveCtrl) {
    refs.cursorWorldRef.current = worldPos;
    p.directiveCtrl.onHoverWorld(worldPos, p.worldPerPx);
    p.syncPreviewToPixi();
  } else if (p.tacticalToolMode === 'draw' || p.tacticalToolMode === 'eraser' || Boolean(p.tacticalSelectedGraphicId)) {
    refs.cursorWorldRef.current = worldPos;
    p.syncPreviewToPixi();
  }

  return false;
}

/** 处理原生 passive:false 滚轮：Ctrl+滚轮跨模式调虚线，扇形模式普通滚轮调张角 */
export function dispatchTacticalWheel(
  ev: WheelEvent,
  cadDraft: CadDraftState,
  cur: {
    mapViewMode: MapViewMode;
    tacticalToolMode: TacticalToolMode;
    tacticalCadDrawMode: CadDrawMode;
    tacticalSectorSpreadDeg: number;
    onStepDashGap?: (direction: -1 | 1) => void;
    onChangeSectorSpreadDeg?: (deg: number) => void;
  },
  syncPreview: (overrideOpts?: { dashGap?: number; sectorSpreadDeg?: number }) => void,
): boolean {
  if (cur.mapViewMode !== 'tactical') return false;

  if (ev.ctrlKey) {
    ev.preventDefault();
    ev.stopPropagation();
    cur.onStepDashGap?.(ev.deltaY < 0 ? 1 : -1);
    syncPreview();
    return true;
  }

  const inSectorMode =
    cadDraft.kind === 'area_sector' ||
    (cur.tacticalToolMode === 'draw' && cur.tacticalCadDrawMode === 'area_sector');
  if (inSectorMode && cur.onChangeSectorSpreadDeg) {
    ev.preventDefault();
    ev.stopPropagation();
    const nextDeg = Math.max(15, Math.min(300, cur.tacticalSectorSpreadDeg + (ev.deltaY < 0 ? 10 : -10)));
    cur.onChangeSectorSpreadDeg(nextDeg);
    syncPreview({ sectorSpreadDeg: nextDeg });
    return true;
  }

  return false;
}

/** 战术副地图 [V] 平移态左键单击拾取：优先走转正/草稿命中，未命中时不抑制点击 */
export function resolveTacticalPanClickSelection(params: {
  worldPos: Vec2;
  clientPt: { x: number; y: number };
  worldPerPx: number;
  plan: TacticalPlanState;
  directiveCtrl?: TacticalDirectiveViewportBridge;
  onSelectTacticalGraphic?: (id: string | null) => void;
}): boolean {
  const { worldPos, clientPt, worldPerPx, plan, directiveCtrl, onSelectTacticalGraphic } = params;
  const picked = directiveCtrl?.onPickDraftOrCommand(worldPos, clientPt, worldPerPx) ?? false;
  const hit = !picked ? hitTestTacticalGraphic(plan.graphics, worldPos, plan.focusedWaveId) : null;
  if (hit && !hit.locked && (hit.geometry.kind === 'ellipse' || hit.unitId !== undefined)) {
    onSelectTacticalGraphic?.(hit.id);
  } else {
    onSelectTacticalGraphic?.(null);
  }
  return picked || Boolean(hit);
}
