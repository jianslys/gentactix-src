// GenTactix V2 frontend · 双层架构战场视口
// 底层：单 PixiJS v8 WebGL2 画布（L1..L7 + L9 全收容，z-index: 1）
// 顶层：React + GSAP 功能 HUD（L8，z-index: 10，绝无任何 DOM 夹在两个特效层之间）
// 跨层高频坐标（相机平移缩放、光标世界坐标、手绘、CAD 标绘预览）全走 mutable ref -> PixiBattlefieldStage，零 React useState 重渲染。

import React, { useEffect, useRef, useState } from 'react';
import { THEME_TOKENS } from '../art/themeTokens';
import type { MapViewMode } from './canvasLayers';
import { PixiBattlefieldStage } from './PixiBattlefieldStage';
import { TacticalMapChrome } from './TacticalMapChrome';
import { useViewportPointer } from './useViewportPointer';
import { DEFAULT_H, DEFAULT_W, type NineLayerViewportProps } from './viewportTypes';

export type { NineLayerViewportProps } from './viewportTypes';

export const NineLayerViewport: React.FC<NineLayerViewportProps> = ({
  widthPx,
  heightPx,
  terrain,
  snapshot,
  hqUnitId,
  directRadiusM,
  radioRadiusM,
  selectedUnitId,
  activeWave,
  waveDraftGeometry,
  draftTarget,
  plannedRoutes,
  hoveredDirectiveId,
  showPlannedRoutes = true,
  pickingPoints,
  circleDragMode = false,
  onCircleDraw,
  onFinishPolyline,
  onCursorWorldMove,
  activePlayback = null,
  elapsedMs = 0,
  scheduledDetonations,
  strokes,
  freehandTool,
  freehandColor,
  onStrokesChange,
  l7Enabled,
  l7Weather,
  l9Enabled,
  shaking = false,
  mapPickHint,
  leftInsetPx = 298,
  rightInsetPx: _rightInsetPx = 20,
  iField = null,
  fieldOverlayMode = 'off',
  gField = null,
  lField = null,
  showThreatOverlay = false,
  showUnits = true,
  showGroundObjects = true,
  showDestruction = true,
  showAo = true,
  showCommandRings = true,
  showWavesAndDetonations = true,
  showFreehand = true,
  selectedGroundObjectId,
  artVersion = 0,
  mapViewMode = 'field',
  tacticalPlan,
  tacticalToolMode = 'none',
  tacticalPenColor = 'red',
  tacticalCadDrawMode = 'line_segment',
  tacticalDashGap = 0,
  tacticalCadMenuOpen = false,
  onCloseTacticalCadMenu,
  tacticalSelectedUnitId = null,
  tacticalSectorSpreadDeg = 60,
  tacticalSelectedGraphicId = null,
  tacticalLockedShake = null,
  cadDraftControlRef,
  lockedShakeTriggerRef,
  onStepDashGap,
  onChangeSectorSpreadDeg,
  onCommitTacticalGraphic,
  onUpdateTacticalGraphicGeometry,
  onSelectTacticalGraphic,
  onEraseTacticalGraphic,
  directiveCtrl,
  onZoomChange,
  zoomSubscribeRef,
  onTacticalAudioTransition,
  stageClientToWorldRef,
  stagePlaybackPushRef,
  onMapClick,
  hudChildren,
}) => {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pixiHostRef = useRef<HTMLDivElement | null>(null);
  const pixiEngineRef = useRef<PixiBattlefieldStage | null>(null);

  const [measured, setMeasured] = useState<{ w: number; h: number }>({
    w: widthPx ?? (typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : DEFAULT_W),
    h: heightPx ?? (typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : DEFAULT_H),
  });

  const stageW = widthPx ?? measured.w;
  const stageH = heightPx ?? measured.h;

  const [titleCompact, setTitleCompact] = useState<boolean>(false);
  const [mapTransition, setMapTransition] = useState<'idle' | 'unfolding' | 'folding'>('idle');
  const prevMapViewRef = useRef<MapViewMode>(mapViewMode);

  useEffect(() => {
    if (widthPx !== undefined && heightPx !== undefined) return;
    const el = outerRef.current;
    if (!el) return;
    const updateSize = () => {
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        setMeasured({ w: el.clientWidth, h: el.clientHeight });
      }
    };
    updateSize();
    if (typeof ResizeObserver === 'undefined') return;
    const obs = new ResizeObserver(updateSize);
    obs.observe(el);
    return () => obs.disconnect();
  }, [widthPx, heightPx]);

  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;

  useEffect(() => {
    const host = pixiHostRef.current;
    if (!host) return;
    const engine = new PixiBattlefieldStage(host);
    pixiEngineRef.current = engine;

    const unsubZoom = engine.subscribeZoom((z) => {
      onZoomChangeRef.current?.(z);
    });
    if (zoomSubscribeRef) {
      zoomSubscribeRef.current = (listener) => engine.subscribeZoom(listener);
    }
    if (lockedShakeTriggerRef) {
      lockedShakeTriggerRef.current = (graphicId, durationMs) => {
        engine.triggerLockedGraphicShake(graphicId, durationMs);
      };
    }
    if (stagePlaybackPushRef) {
      stagePlaybackPushRef.current = (snap, pb, ms) => {
        engine.pushLivePlaybackFrame(snap, pb, ms);
      };
    }

    return () => {
      unsubZoom();
      if (zoomSubscribeRef) zoomSubscribeRef.current = null;
      if (lockedShakeTriggerRef) lockedShakeTriggerRef.current = null;
      if (stagePlaybackPushRef) stagePlaybackPushRef.current = null;
      engine.destroy();
      pixiEngineRef.current = null;
    };
  }, [lockedShakeTriggerRef, stagePlaybackPushRef, zoomSubscribeRef]);

  const ptr = useViewportPointer({
    stageW,
    stageH,
    terrain,
    snapshot,
    strokes,
    freehandTool,
    freehandColor,
    onStrokesChange,
    circleDragMode,
    onCircleDraw,
    onFinishPolyline,
    onCursorWorldMove,
    pickingPoints,
    mapPickHint,
    showUnits,
    showGroundObjects,
    mapViewMode,
    tacticalPlan,
    tacticalToolMode,
    tacticalPenColor,
    tacticalCadDrawMode,
    tacticalDashGap,
    tacticalCadMenuOpen,
    onCloseTacticalCadMenu,
    tacticalSelectedUnitId,
    tacticalSelectedGraphicId,
    tacticalSectorSpreadDeg,
    cadDraftControlRef,
    onStepDashGap,
    onChangeSectorSpreadDeg,
    onCommitTacticalGraphic,
    onUpdateTacticalGraphicGeometry,
    onSelectTacticalGraphic,
    onEraseTacticalGraphic,
    directiveCtrl,
    onMapClick,
    stageClientToWorldRef,
    stageRef,
    pixiEngineRef,
  });

  const { syncPreviewToPixi, resetTacticalDrafts } = ptr;

  useEffect(() => {
    const engine = pixiEngineRef.current;
    if (!engine) return;
    engine.updateScene({
      widthPx: stageW,
      heightPx: stageH,
      terrain,
      snapshot,
      hqUnitId,
      directRadiusM,
      radioRadiusM,
      selectedUnitId,
      selectedGroundObjectId,
      activeWave,
      waveDraftGeometry,
      draftTarget,
      plannedRoutes,
      hoveredDirectiveId,
      showPlannedRoutes,
      pickingPoints,
      scheduledDetonations,
      strokes,
      l7Enabled,
      l7Weather,
      l9Enabled,
      iField,
      fieldOverlayMode,
      gField,
      lField,
      showThreatOverlay,
      showUnits,
      showGroundObjects,
      showDestruction,
      showAo,
      showCommandRings,
      showWavesAndDetonations,
      showFreehand,
      artVersion,
      mapViewMode,
      activePlayback,
      elapsedMs,
      tacticalPlan,
      tacticalSelectedGraphicId,
      highlightedCommandId: directiveCtrl?.highlightedCommandId ?? null,
      lockedShake: tacticalLockedShake,
      freehandToolActive: freehandTool !== 'none',
    });
    syncPreviewToPixi();
  }, [
    stageW,
    stageH,
    terrain,
    snapshot,
    hqUnitId,
    directRadiusM,
    radioRadiusM,
    selectedUnitId,
    selectedGroundObjectId,
    activeWave,
    waveDraftGeometry,
    draftTarget,
    plannedRoutes,
    hoveredDirectiveId,
    showPlannedRoutes,
    pickingPoints,
    scheduledDetonations,
    strokes,
    l7Enabled,
    l7Weather,
    l9Enabled,
    iField,
    fieldOverlayMode,
    gField,
    lField,
    showThreatOverlay,
    showUnits,
    showGroundObjects,
    showDestruction,
    showAo,
    showCommandRings,
    showWavesAndDetonations,
    showFreehand,
    artVersion,
    mapViewMode,
    activePlayback,
    elapsedMs,
    tacticalPlan,
    tacticalSelectedGraphicId,
    tacticalLockedShake,
    directiveCtrl?.highlightedCommandId,
    freehandTool,
    syncPreviewToPixi,
  ]);

  useEffect(() => {
    const prev = prevMapViewRef.current;
    if (prev === mapViewMode) return;
    prevMapViewRef.current = mapViewMode;
    resetTacticalDrafts();
    onTacticalAudioTransition?.(mapViewMode);
    const nextState: 'unfolding' | 'folding' = mapViewMode === 'tactical' ? 'unfolding' : 'folding';
    setMapTransition(nextState);
    const ms = nextState === 'unfolding' ? 380 : 280;
    const timer = window.setTimeout(() => setMapTransition('idle'), ms);
    return () => window.clearTimeout(timer);
  }, [mapViewMode, onTacticalAudioTransition, resetTacticalDrafts]);

  return (
    <div
      ref={outerRef}
      data-testid="nine-layer-viewport"
      data-map-view={mapViewMode}
      data-map-transition={mapTransition}
      className={shaking && l9Enabled ? 'viewport-shake' : undefined}
      style={{
        position: 'relative',
        width: '100%',
        height: '100%',
        minHeight: '540px',
        overflow: 'hidden',
        background: mapViewMode === 'tactical' ? THEME_TOKENS.terrainPaper : THEME_TOKENS.bgApp,
        userSelect: 'none',
      }}
    >
      {/* 底层：唯一 PixiJS v8 WebGL2 画布（承载 L1..L7 + L9，z-index: 1，严格位于顶层 HUD 下方） */}
      <div
        ref={stageRef}
        data-testid="map-stage"
        data-locked-shake-id={tacticalLockedShake?.graphicId ?? ''}
        data-selected-graphic-id={tacticalSelectedGraphicId ?? ''}
        className={mapTransition === 'unfolding' ? 'map-stage-unfolding' : undefined}
        onClick={ptr.handleMapClick}
        onDoubleClick={ptr.handleDoubleClick}
        onContextMenu={ptr.handleContextMenu}
        onPointerDown={ptr.handleStagePointerDown}
        onPointerMove={ptr.handleStagePointerMove}
        onPointerUp={ptr.handleStagePointerUp}
        onPointerCancel={ptr.handleStagePointerCancel}
        onLostPointerCapture={ptr.handleStagePointerCancel}
        onPointerLeave={ptr.handlePointerLeave}
        style={{
          position: 'relative',
          width: widthPx ? `${widthPx}px` : '100%',
          height: heightPx ? `${heightPx}px` : '100%',
          margin: '0 auto',
          zIndex: 1,
          cursor: ptr.computeDefaultCursor(),
        }}
      >
        <div
          ref={pixiHostRef}
          data-testid="pixi-stage-host"
          data-layer-host="pixi-webgl2"
          data-l7-enabled={String(l7Enabled)}
          data-l9-enabled={String(l9Enabled)}
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 1,
            pointerEvents: 'none',
          }}
        />
      </div>

      {/* 顶层：React + GSAP 功能 HUD（L8，z-index: 10，绝不被任何特效层覆盖或夹层） */}
      <div
        data-layer="8"
        data-layer-name="functional-hud"
        style={{
          position: 'absolute',
          inset: 0,
          zIndex: 10,
          pointerEvents: 'none',
        }}
      >
        {hudChildren}
        <TacticalMapChrome
          mapTransition={mapTransition}
          isTactical={mapViewMode === 'tactical'}
          titleCompact={titleCompact}
          onToggleTitleCompact={() => setTitleCompact((v) => !v)}
          leftInsetPx={leftInsetPx}
          rightInsetPx={_rightInsetPx}
          theaterLabel={snapshot.scenarioMeta?.theaterLabel}
          sheetSubtitle={snapshot.scenarioMeta?.sheetSubtitle}
        />
      </div>
    </div>
  );
};
