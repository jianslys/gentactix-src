// GenTactix V2 frontend · 战场视口高频鼠标/指针与滚轮交互 Hook（原生 passive:false 滚轮 + CAD 调度）

import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import { distance } from '../engine/directives';
import type { TerrainModel, Vec2, WorldSnapshot } from '../engine/types';
import type { CadDraftControlHandle } from '../hooks/useTacticalWorkspace';
import type { FreehandStroke, FreehandTool } from '../store/layerStore';
import {
  type CadDrawMode,
  type PenColor,
  type TacticalGeometry,
  type TacticalPlanState,
  type TacticalToolMode,
} from '../store/tacticalPlanStore';
import { pxToWorld, type MapViewMode, type RenderTransform } from './canvasLayers';
import type { PixiBattlefieldStage } from './PixiBattlefieldStage';
import {
  INITIAL_CAD_DRAFT,
  buildCadDraftPreview,
  buildCadPointerContext,
  cadPointerUp,
  cadRightClick,
  computeWorldPerPx,
  dispatchTacticalPointerDown,
  dispatchTacticalPointerMove,
  dispatchTacticalWheel,
  isCadDraftActive,
  resolveTacticalPanClickSelection,
  type CadDraftState,
  type TacticalPointerProps,
} from './viewportTacticalPointer';
import type { NineLayerViewportProps, TacticalDirectiveViewportBridge } from './viewportTypes';

export interface UseViewportPointerParams {
  stageW: number;
  stageH: number;
  terrain: TerrainModel;
  snapshot: WorldSnapshot;
  strokes: FreehandStroke[];
  freehandTool: FreehandTool;
  freehandColor: string;
  onStrokesChange: (next: FreehandStroke[]) => void;
  circleDragMode: boolean;
  onCircleDraw?: (center: Vec2, radiusM: number) => void;
  onFinishPolyline?: () => void;
  onCursorWorldMove?: (pos: Vec2 | undefined) => void;
  pickingPoints?: Vec2[];
  mapPickHint?: string;
  showUnits: boolean;
  showGroundObjects: boolean;
  mapViewMode: MapViewMode;
  tacticalPlan?: TacticalPlanState;
  tacticalToolMode: TacticalToolMode;
  tacticalPenColor: PenColor;
  tacticalCadDrawMode: CadDrawMode;
  tacticalDashGap: number;
  tacticalCadMenuOpen: boolean;
  onCloseTacticalCadMenu?: () => void;
  tacticalSelectedUnitId: number | null;
  tacticalSelectedGraphicId: string | null;
  tacticalSectorSpreadDeg: number;
  cadDraftControlRef?: React.MutableRefObject<CadDraftControlHandle | null>;
  onStepDashGap?: (direction: -1 | 1) => void;
  onChangeSectorSpreadDeg?: (deg: number) => void;
  onCommitTacticalGraphic?: NineLayerViewportProps['onCommitTacticalGraphic'];
  onUpdateTacticalGraphicGeometry?: (graphicId: string, geometry: TacticalGeometry) => void;
  onSelectTacticalGraphic?: (graphicId: string | null) => void;
  onEraseTacticalGraphic?: (graphicId: string) => void;
  directiveCtrl?: TacticalDirectiveViewportBridge;
  onMapClick?: NineLayerViewportProps['onMapClick'];
  stageClientToWorldRef?: React.MutableRefObject<((clientX: number, clientY: number) => Vec2 | null) | null>;
  stageRef: React.RefObject<HTMLDivElement | null>;
  pixiEngineRef: React.MutableRefObject<PixiBattlefieldStage | null>;
}

export function useViewportPointer(p: UseViewportPointerParams) {
  const {
    stageW, stageH, terrain, snapshot, strokes, freehandTool, freehandColor, onStrokesChange,
    circleDragMode, onCircleDraw, onFinishPolyline, onCursorWorldMove, pickingPoints, mapPickHint,
    showUnits, showGroundObjects, mapViewMode, tacticalPlan, tacticalToolMode, tacticalPenColor,
    tacticalCadDrawMode, tacticalDashGap, tacticalCadMenuOpen, onCloseTacticalCadMenu,
    tacticalSelectedUnitId, tacticalSelectedGraphicId, tacticalSectorSpreadDeg, cadDraftControlRef,
    onStepDashGap, onChangeSectorSpreadDeg, onCommitTacticalGraphic, onUpdateTacticalGraphicGeometry,
    onSelectTacticalGraphic, onEraseTacticalGraphic, directiveCtrl, onMapClick, stageClientToWorldRef, stageRef,
    pixiEngineRef,
  } = p;

  const cursorWorldRef = useRef<Vec2 | undefined>(undefined);
  const circleDragRef = useRef<{ center: Vec2; radiusM: number } | null>(null);
  const activeStrokeRef = useRef<FreehandStroke | null>(null);
  const cadDraftRef = useRef<CadDraftState>(INITIAL_CAD_DRAFT);
  const eraserDraggingRef = useRef<boolean>(false);
  const eraserLastHitRef = useRef<string | null>(null);
  const panDragRef = useRef<{
    startX: number; startY: number; origPanX: number; origPanY: number; hasMoved: boolean; button: number;
  } | null>(null);
  const suppressClickRef = useRef<boolean>(false);

  const wheelStateRef = useRef({
    stageW, stageH, mapViewMode, tacticalToolMode, tacticalCadDrawMode,
    tacticalSectorSpreadDeg, onStepDashGap, onChangeSectorSpreadDeg,
  });
  wheelStateRef.current = {
    stageW, stageH, mapViewMode, tacticalToolMode, tacticalCadDrawMode,
    tacticalSectorSpreadDeg, onStepDashGap, onChangeSectorSpreadDeg,
  };

  const syncPreviewToPixi = useCallback(
    (overrideOpts?: { dashGap?: number; sectorSpreadDeg?: number }) => {
      const engine = pixiEngineRef.current;
      if (!engine) return;
      const tacticalPreview =
        mapViewMode === 'tactical' && tacticalPlan
          ? buildCadDraftPreview(cadDraftRef.current, {
              plan: tacticalPlan,
              penColor: tacticalPenColor,
              dashGap: overrideOpts?.dashGap ?? tacticalDashGap,
              sectorSpreadDeg: overrideOpts?.sectorSpreadDeg ?? tacticalSectorSpreadDeg,
              cursorWorld: cursorWorldRef.current,
              toolMode: tacticalToolMode,
              drawMode: tacticalCadDrawMode,
              selectedGraphicId: tacticalSelectedGraphicId,
              hoveredPart:
                tacticalToolMode === 'none'
                  ? directiveCtrl?.onHoverWorld(cursorWorldRef.current, getWorldPerPx())
                  : null,
              draftSelection: directiveCtrl?.getSelectionSnapshot(),
              cableOrigin: directiveCtrl?.getCableOriginPos(),
            })
          : null;
      engine.setInteractivePreview({
        cursorWorld: cursorWorldRef.current,
        circleDrag: circleDragRef.current,
        activeStroke: activeStrokeRef.current,
        tacticalPreview,
      });
    },
    [
      mapViewMode,
      pixiEngineRef,
      tacticalCadDrawMode,
      tacticalDashGap,
      tacticalPenColor,
      tacticalPlan,
      tacticalSectorSpreadDeg,
      tacticalSelectedGraphicId,
      tacticalToolMode,
      directiveCtrl,
    ],
  );

  const syncPreviewRef = useRef(syncPreviewToPixi);
  syncPreviewRef.current = syncPreviewToPixi;

  const resetTacticalDrafts = useCallback(() => {
    cadDraftRef.current = INITIAL_CAD_DRAFT;
    eraserDraggingRef.current = false;
    eraserLastHitRef.current = null;
    syncPreviewToPixi();
  }, [syncPreviewToPixi]);

  if (cadDraftControlRef) {
    cadDraftControlRef.current = {
      hasActiveDraft: () => isCadDraftActive(cadDraftRef.current),
      cancelDraft: resetTacticalDrafts,
    };
  }

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onNativeWheel = (ev: WheelEvent) => {
      const cur = wheelStateRef.current;
      if (dispatchTacticalWheel(ev, cadDraftRef.current, cur, (o) => syncPreviewRef.current(o))) {
        return;
      }
      const rect = el.getBoundingClientRect();
      const anchor = {
        x: ((ev.clientX - rect.left) / Math.max(1, rect.width)) * cur.stageW,
        y: ((ev.clientY - rect.top) / Math.max(1, rect.height)) * cur.stageH,
      };
      const curZoom = pixiEngineRef.current?.getCamera().zoom ?? 1;
      const factor = ev.deltaY < 0 ? 1.18 : 1 / 1.18;
      pixiEngineRef.current?.zoomAt(curZoom * factor, anchor);
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => el.removeEventListener('wheel', onNativeWheel);
  }, [pixiEngineRef, stageRef]);

  const getWorldPerPx = useCallback(
    () => computeWorldPerPx(stageW, stageH, terrain.widthM, terrain.heightM, pixiEngineRef.current?.getCamera()),
    [pixiEngineRef, stageW, stageH, terrain.widthM, terrain.heightM],
  );

  const toWorldFromClient = useCallback(
    (clientX: number, clientY: number, el: HTMLElement): Vec2 => {
      const cam = pixiEngineRef.current?.getCamera() ?? { zoom: 1, panX: 0, panY: 0 };
      const tf: RenderTransform = {
        widthPx: stageW, heightPx: stageH,
        worldWidthM: terrain.widthM, worldHeightM: terrain.heightM,
        camera: cam,
      };
      const rect = el.getBoundingClientRect();
      return pxToWorld(
        {
          x: ((clientX - rect.left) / Math.max(1, rect.width)) * stageW,
          y: ((clientY - rect.top) / Math.max(1, rect.height)) * stageH,
        },
        tf,
      );
    },
    [pixiEngineRef, stageW, stageH, terrain.widthM, terrain.heightM],
  );

  if (stageClientToWorldRef) {
    stageClientToWorldRef.current = (clientX: number, clientY: number): Vec2 | null =>
      stageRef.current ? toWorldFromClient(clientX, clientY, stageRef.current) : null;
  }

  const getTacticalProps = (): TacticalPointerProps => ({
    tacticalPlan: tacticalPlan!,
    tacticalToolMode,
    tacticalPenColor,
    tacticalCadDrawMode,
    tacticalDashGap,
    tacticalCadMenuOpen,
    onCloseTacticalCadMenu,
    tacticalSelectedUnitId,
    tacticalSelectedGraphicId,
    tacticalSectorSpreadDeg,
    worldPerPx: getWorldPerPx(),
    onCommitTacticalGraphic,
    onUpdateTacticalGraphicGeometry,
    onEraseTacticalGraphic,
    directiveCtrl,
    syncPreviewToPixi,
  });

  const tacticalRefs = { cadDraftRef, eraserDraggingRef, eraserLastHitRef, cursorWorldRef, suppressClickRef };

  const eraseStrokeAt = (wPos: Vec2) => {
    const filtered = strokes.filter((s) => !s.points.some((pt) => distance(pt, wPos) <= 18));
    if (filtered.length !== strokes.length) onStrokesChange(filtered);
  };

  const computeDefaultCursor = (): string => {
    if (freehandTool !== 'none') return 'crosshair';
    if (mapViewMode === 'tactical') {
      if (tacticalToolMode === 'eraser') return 'cell';
      if (tacticalToolMode === 'draw' || tacticalToolMode === 'template') return 'crosshair';
      return 'grab';
    }
    return mapPickHint ? 'cell' : 'grab';
  };

  const handleStagePointerDown = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (freehandTool !== 'none') {
      ev.stopPropagation();
      const pos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      if (freehandTool === 'eraser') {
        eraseStrokeAt(pos);
        return;
      }
      const id = `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      activeStrokeRef.current = { id, color: freehandColor, width: 3, points: [pos] };
      syncPreviewToPixi();
      return;
    }

    if (mapViewMode === 'tactical' && tacticalPlan) {
      const worldPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      if (dispatchTacticalPointerDown(ev, worldPos, tacticalRefs, getTacticalProps())) {
        return;
      }
    }

    if (circleDragMode && ev.button === 0) {
      const center = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      circleDragRef.current = { center, radiusM: 42 };
      syncPreviewToPixi();
      return;
    }

    if (ev.button === 0 || ev.button === 1 || ev.button === 2) {
      if (ev.button === 2) ev.preventDefault();
      const cam = pixiEngineRef.current?.getCamera() ?? { zoom: 1, panX: 0, panY: 0 };
      panDragRef.current = {
        startX: ev.clientX, startY: ev.clientY,
        origPanX: cam.panX, origPanY: cam.panY,
        hasMoved: false, button: ev.button,
      };
      try { ev.currentTarget.setPointerCapture?.(ev.pointerId); } catch { /* ignore */ }
    }
  };

  const handleStagePointerMove = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (freehandTool !== 'none') {
      ev.stopPropagation();
      const pos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      if (freehandTool === 'eraser' && ev.buttons > 0) {
        eraseStrokeAt(pos);
        return;
      }
      if (activeStrokeRef.current) {
        activeStrokeRef.current = { ...activeStrokeRef.current, points: [...activeStrokeRef.current.points, pos] };
        syncPreviewToPixi();
      }
      return;
    }

    if (mapViewMode === 'tactical' && tacticalPlan) {
      const wPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      if (dispatchTacticalPointerMove(ev, wPos, tacticalRefs, getTacticalProps())) {
        return;
      }
    }

    if (panDragRef.current) {
      const dx = ev.clientX - panDragRef.current.startX;
      const dy = ev.clientY - panDragRef.current.startY;
      if (!panDragRef.current.hasMoved && Math.hypot(dx, dy) >= 3) {
        panDragRef.current.hasMoved = true;
        if (stageRef.current) stageRef.current.style.cursor = 'grabbing';
        suppressClickRef.current = true;
      }
      if (panDragRef.current.hasMoved) {
        const curZoom = pixiEngineRef.current?.getCamera().zoom ?? 1;
        const panMult = Math.max(1.5, curZoom * 1.25);
        const rx = panDragRef.current.origPanX + dx;
        const ry = panDragRef.current.origPanY + dy;
        pixiEngineRef.current?.setCamera({
          zoom: curZoom,
          panX: Number.isFinite(rx) ? Math.max(-stageW * panMult, Math.min(stageW * panMult, rx)) : 0,
          panY: Number.isFinite(ry) ? Math.max(-stageH * panMult, Math.min(stageH * panMult, ry)) : 0,
        });
        suppressClickRef.current = true;
      }
      return;
    }

    const wPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
    cursorWorldRef.current = wPos;
    onCursorWorldMove?.(wPos);

    if (circleDragRef.current) {
      const r = distance(circleDragRef.current.center, wPos);
      circleDragRef.current = { center: circleDragRef.current.center, radiusM: r >= 8 ? Math.min(140, r) : 42 };
      syncPreviewToPixi();
      return;
    }

    if (pickingPoints && pickingPoints.length > 0) syncPreviewToPixi();
  };

  const handleStagePointerUp = (ev: React.PointerEvent<HTMLDivElement>) => {
    if (activeStrokeRef.current) {
      ev.stopPropagation();
      const committed = [...strokes, activeStrokeRef.current];
      activeStrokeRef.current = null;
      syncPreviewToPixi();
      onStrokesChange(committed);
      return;
    }

    if (eraserDraggingRef.current) {
      eraserDraggingRef.current = false;
      eraserLastHitRef.current = null;
      return;
    }

    if (mapViewMode === 'tactical' && tacticalPlan && isCadDraftActive(cadDraftRef.current) && ev.button === 0) {
      const wPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
      cadDraftRef.current = cadPointerUp(cadDraftRef.current, wPos, buildCadPointerContext(getTacticalProps()));
      syncPreviewToPixi();
      return;
    }

    if (panDragRef.current) {
      const { hasMoved, button } = panDragRef.current;
      try { ev.currentTarget.releasePointerCapture?.(ev.pointerId); } catch { /* ignore */ }
      panDragRef.current = null;
      if (stageRef.current) stageRef.current.style.cursor = computeDefaultCursor();
      if (hasMoved) {
        suppressClickRef.current = true;
      } else if (button === 0 && mapViewMode === 'tactical' && tacticalPlan && tacticalToolMode === 'none') {
        const wPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
        suppressClickRef.current = resolveTacticalPanClickSelection({
          worldPos: wPos,
          clientPt: { x: ev.clientX, y: ev.clientY },
          worldPerPx: getWorldPerPx(),
          plan: tacticalPlan,
          directiveCtrl,
          onSelectTacticalGraphic,
        });
        syncPreviewToPixi();
      }
      return;
    }

    if (circleDragRef.current) {
      const done = circleDragRef.current;
      circleDragRef.current = null;
      syncPreviewToPixi();
      suppressClickRef.current = true;
      onCircleDraw?.(done.center, done.radiusM);
    }
  };

  const handleStagePointerCancel = (ev: React.PointerEvent<HTMLDivElement>) => {
    activeStrokeRef.current = null;
    eraserDraggingRef.current = false;
    eraserLastHitRef.current = null;
    if (cadDraftRef.current.kind === 'ellipse_handle') cadDraftRef.current = INITIAL_CAD_DRAFT;
    circleDragRef.current = null;
    if (panDragRef.current) {
      try { ev.currentTarget.releasePointerCapture?.(ev.pointerId); } catch { /* ignore */ }
      panDragRef.current = null;
    }
    if (stageRef.current) stageRef.current.style.cursor = computeDefaultCursor();
    syncPreviewToPixi();
  };

  const handleMapClick = (ev: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (freehandTool !== 'none' || !onMapClick) return;
    if (mapViewMode === 'tactical' && tacticalToolMode !== 'none') return;
    const worldPos = toWorldFromClient(ev.clientX, ev.clientY, ev.currentTarget);
    const hitRadiusM = Math.max(5, Math.min(22, 18 * getWorldPerPx()));
    const hitSoldier = showUnits && mapViewMode === 'field' && snapshot.soldiers
      ? snapshot.soldiers.find((s) => distance(s.pos, worldPos) <= Math.max(3.5, hitRadiusM * 0.7)) : undefined;
    const hitUnit = hitSoldier
      ? snapshot.units.find((u) => u.id === hitSoldier.squadId)
      : (showUnits ? snapshot.units.find((u) => distance(u.pos, worldPos) <= hitRadiusM) : undefined);
    if (mapViewMode === 'tactical') { if (hitUnit) onMapClick(worldPos, hitUnit, undefined, { x: ev.clientX, y: ev.clientY }); return; }
    const hitGroundObject = !hitUnit && showGroundObjects ? snapshot.groundObjects.find((g) => distance(g.pos, worldPos) <= 18) : undefined;
    onMapClick(worldPos, hitUnit, hitGroundObject, { x: ev.clientX, y: ev.clientY }, hitSoldier);
  };

  const handleDoubleClick = () => {
    onFinishPolyline?.();
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (mapViewMode === 'tactical' && tacticalPlan) {
      if (tacticalCadMenuOpen) {
        onCloseTacticalCadMenu?.();
        return;
      }
      if (isCadDraftActive(cadDraftRef.current)) {
        cadDraftRef.current = cadRightClick(cadDraftRef.current, e.shiftKey, buildCadPointerContext(getTacticalProps()));
        syncPreviewToPixi();
        return;
      }
      if (directiveCtrl?.onOpenDirectiveMenu({ x: e.clientX, y: e.clientY })) {
        return;
      }
    }
    if (pickingPoints && pickingPoints.length > 0) onFinishPolyline?.();
  };

  const handlePointerLeave = () => {
    cursorWorldRef.current = undefined;
    onCursorWorldMove?.(undefined);
    syncPreviewToPixi();
  };

  return {
    syncPreviewToPixi, resetTacticalDrafts, computeDefaultCursor,
    handleStagePointerDown, handleStagePointerMove, handleStagePointerUp,
    handleStagePointerCancel, handleMapClick, handleDoubleClick, handleContextMenu, handlePointerLeave,
  };
}
