// GenTactix V2 frontend · 单壳双视图主装配（全屏主地图现场 ↔ 参谋副地图）

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DIRECT_COMMAND_RADIUS_M, HQ_UNIT_ID, RADIO_RADIUS_M, presetTerrain } from './engine/scenario';
import type { DirectiveTarget, GroundObject, ObservedSoldier, UnitState, Vec2, WaveDirective } from './engine/types';
import { useClipboardWorkspace } from './hooks/useClipboardWorkspace';
import { useEngineSession } from './hooks/useEngineSession';
import { useGlobalHotkeys } from './hooks/useGlobalHotkeys';
import { usePhase2BExtensions } from './hooks/usePhase2BExtensions';
import { useTacticalWorkspace } from './hooks/useTacticalWorkspace';
import { NineLayerViewport } from './render/NineLayerViewport';
import { createSignedWaveReceiptSlip } from './store/fieldClipboardStore';
import type { MapViewMode, PlannedRouteOverlay } from './render/canvasLayers';
import { GameContext, useArtRegistry, useWindowManager, type GameContextValue } from './store/gameContext';
import {
  loadLayer6Strokes,
  saveLayer6Strokes,
  type FreehandStroke,
  type FreehandTool,
  type WeatherMode,
} from './store/layerStore';
import { createInitialUioState, updateDraftDirective, type UioState } from './store/uioStore';
import {
  addWaveCircle,
  addWaveMapPoint,
  createEmptyWaveDraft,
  previewWaveGeometry,
  type CommanderWaveDraft,
} from './store/waveStore';
import {
  createInitialWoodShutterState,
  cycleDecreeRuleStatus,
  type WoodShutterState,
} from './store/woodShutterStore';
import { buildBackendDecreesFromF1Doc } from './engine/httpPaperworkApi';
import { ErrorBoundary } from './ui/ErrorBoundary';
import { HudOverlayHost } from './ui/HudOverlayHost';
import { UiIdContext } from './ui/UiTag';

export const App: React.FC = () => {
  const winMgr = useWindowManager();
  const art = useArtRegistry();
  const winMgrRef = useRef(winMgr);
  winMgrRef.current = winMgr;

  const [waves, setWaves] = useState<WaveDirective[]>([]);
  const [activeWaveId] = useState<string | undefined>(undefined);
  const [mapViewMode, setMapViewMode] = useState<MapViewMode>('field');
  const [uio, setUio] = useState<UioState>(() => createInitialUioState());

  const handleInitialWavesLoaded = useCallback((loaded: WaveDirective[]) => {
    setWaves(loaded);
  }, []);

  const handleTickWavesEffective = useCallback((effSet: Set<string>) => {
    setWaves((prev) => prev.map((w) => (effSet.has(w.id) ? { ...w, effective: true } : w)));
  }, []);

  const stagePlaybackPushRef = useRef<
    ((snapshot: import('./engine/types').WorldSnapshot, playback: import('./engine/types').TickPlayback | null, elapsedMs: number) => void) | null
  >(null);

  const session = useEngineSession({
    setUio,
    onInitialWavesLoaded: handleInitialWavesLoaded,
    onTickWavesEffective: handleTickWavesEffective,
    stagePlaybackPushRef,
  });

  const [woodShutter, setWoodShutter] = useState<WoodShutterState>(() => createInitialWoodShutterState());
  const woodShutterRef = useRef(woodShutter);
  woodShutterRef.current = woodShutter;
  const fieldShutterRatioRef = useRef<number>(0);

  const p2b = usePhase2BExtensions({
    adapter: session.adapter,
    backendMode: session.backendMode,
    observer: session.observer,
    tickNumber: session.currentTick,
    hqUnitId: session.initial?.hqUnitId ?? HQ_UNIT_ID,
    onRefreshSnapshot: session.refreshSnapshot,
    setStatusNote: session.setStatusNote,
  });

  const handleCycleDecreeRule = useCallback(
    (ruleId: string) => {
      const next = cycleDecreeRuleStatus(woodShutterRef.current, ruleId);
      setWoodShutter(next);
      void p2b.syncDecreesFromWoodShutter(next);
    },
    [p2b],
  );

  const {
    fieldClipboard,
    setFieldClipboard,
    confrontationMode,
    confrontationModeRef,
    settledReceipt,
    f1RevealToken,
    pendingShredSlipId,
    handleEnsureF1Visible,
    handleRequestShredSlip,
    handleConfirmShred,
    handleCancelShred,
    handleEnterConfrontation,
    handleSignChecklist,
    handleArchiveReceiptAndClose,
    handleClipStowSlip,
  } = useClipboardWorkspace(winMgrRef, mapViewMode, {
    hqUnitId: session.initial?.hqUnitId ?? HQ_UNIT_ID,
    getActiveDecreeCodes: () =>
      buildBackendDecreesFromF1Doc(
        woodShutterRef.current.refs.find((r) => r.kind === 'decree'),
        session.currentTick,
      )
        .filter((d) => d.active)
        .map((d) => d.code),
    onSyncSlip: p2b.syncFieldSlip,
    onSettleConfrontation: p2b.settleConfrontationBackend,
  });

  const stageClientToWorldRef = useRef<((clientX: number, clientY: number) => Vec2 | null) | null>(null);
  const tactical = useTacticalWorkspace({
    mapViewMode,
    confrontationModeRef,
    stageClientToWorldRef,
    units: session.displaySnapshot.units,
    groundObjects: session.displaySnapshot.groundObjects,
    onWaveSignedBackend: (signedPlan, waveIds) => {
      if (session.backendMode !== 'http' || !session.adapter.syncTacticalPlan || !session.adapter.signTacticalWave) {
        return;
      }
      void (async () => {
        try {
          await session.adapter.syncTacticalPlan!(signedPlan);
          for (const wid of waveIds) {
            await session.adapter.signTacticalWave!(wid, '指挥员', session.initial?.hqUnitId ?? HQ_UNIT_ID);
          }
        } catch (err) {
          session.setStatusNote(err instanceof Error ? `波次签发同步失败：${err.message}` : '波次签发同步失败');
        }
      })();
    },
    onActAuxBackend: (cmdId, action, nextPlan) => {
      if (session.backendMode !== 'http' || !session.adapter.actAuxCommand || !nextPlan) return;
      void (async () => {
        try {
          await session.adapter.syncTacticalPlan?.(nextPlan);
          await session.adapter.actAuxCommand!(cmdId, action, session.initial?.hqUnitId ?? HQ_UNIT_ID);
        } catch (err) {
          session.setStatusNote(err instanceof Error ? `附属命令同步失败：${err.message}` : '附属命令同步失败');
        }
      })();
    },
    onWaveSignedReceipt: (receipt) =>
      setFieldClipboard((s) => createSignedWaveReceiptSlip(s, receipt)),
  });

  // 手写板拾取与 L6/L7/L9 本地态
  const [rightTab] = useState<'uio' | 'wave'>('uio');
  const [rightCollapsed] = useState<boolean>(false);
  const [waveDraft, setWaveDraft] = useState<CommanderWaveDraft>(() => createEmptyWaveDraft());
  const [isPickingTarget, setIsPickingTarget] = useState<boolean>(false);
  const [pickingDraftId, setPickingDraftId] = useState<string | undefined>(undefined);
  const [pickingMultiPoint, setPickingMultiPoint] = useState<boolean>(false);
  const [pickingPoints, setPickingPoints] = useState<Vec2[]>([]);
  const [mapPickTarget, setMapPickTarget] = useState<DirectiveTarget | undefined>(undefined);
  const [hoveredDirectiveId] = useState<string | undefined>(undefined);
  const [showPlannedRoutes] = useState<boolean>(true);
  const [cursorWorld, setCursorWorld] = useState<Vec2 | undefined>(undefined);

  const [strokes, setStrokes] = useState<FreehandStroke[]>([]);
  const [freehandTool, setFreehandTool] = useState<FreehandTool>('none');
  const [freehandColor] = useState<string>('#dc2626');
  const [, setStorageBackend] = useState<'indexeddb' | 'localstorage'>('indexeddb');
  const [l7Enabled] = useState<boolean>(true);
  const [l7Weather] = useState<WeatherMode>('fog');
  const [l9Enabled] = useState<boolean>(true);
  const [showUiIds, setShowUiIds] = useState<boolean>(false);

  const [unitCardOpen, setUnitCardOpen] = useState<boolean>(false);
  const [selectedSoldierId, setSelectedSoldierId] = useState<number | undefined>(undefined);
  const [inspectedObject, setInspectedObject] = useState<{ obj: GroundObject; x: number; y: number } | null>(null);
  const [showUnits] = useState<boolean>(true);
  const [showGroundObjects] = useState<boolean>(true);
  const [showDestruction] = useState<boolean>(true);
  const [showAo] = useState<boolean>(true);
  const [showCommandRings] = useState<boolean>(true);
  const [showWavesAndDetonations] = useState<boolean>(true);
  const [showFreehand] = useState<boolean>(true);

  useEffect(() => {
    let alive = true;
    void loadLayer6Strokes().then((saved) => {
      if (alive && saved.length > 0) setStrokes(saved);
    });
    return () => {
      alive = false;
    };
  }, []);

  useGlobalHotkeys({
    activePlayback: session.activePlayback,
    confrontationModeRef,
    winMgrRef,
    handleEnterConfrontation,
    setPlaying: session.setPlaying,
    setIsPickingTarget,
    setPickingDraftId,
    setPickingMultiPoint,
    setPickingPoints,
    setFreehandTool,
    setWaveDraft,
    setShowUiIds,
    setMapViewMode,
  });

  const handleStrokesChange = (next: FreehandStroke[]) => {
    setStrokes(next);
    void saveLayer6Strokes(next).then(setStorageBackend);
  };

  const finishPolylinePick = useCallback(() => {
    if (!pickingDraftId || pickingPoints.length === 0) {
      setPickingDraftId(undefined);
      setPickingMultiPoint(false);
      setPickingPoints([]);
      setIsPickingTarget(false);
      return;
    }
    const target: DirectiveTarget =
      pickingPoints.length === 1
        ? { type: 'point', pos: pickingPoints[0]! }
        : { type: 'polyline', points: pickingPoints };
    setUio((prev) => updateDraftDirective(prev, pickingDraftId, { target }));
    setMapPickTarget(target);
    setPickingDraftId(undefined);
    setPickingMultiPoint(false);
    setPickingPoints([]);
    setIsPickingTarget(false);
  }, [pickingDraftId, pickingPoints]);

  const handleMapClick = (
    worldPos: Vec2,
    hitUnit?: UnitState,
    hitGroundObject?: GroundObject,
    clientPt?: { x: number; y: number },
    hitSoldier?: ObservedSoldier,
  ) => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    if (confrontationModeRef.current !== null) return;
    if (rightTab === 'wave' && waveDraft.tool !== 'none') {
      if (waveDraft.tool !== 'barrage_circle') setWaveDraft((d) => addWaveMapPoint(d, worldPos));
      return;
    }
    if (pickingDraftId) {
      if (pickingMultiPoint) {
        setPickingPoints((pts) => [...pts, worldPos]);
        return;
      }
      const target: DirectiveTarget =
        hitUnit && hitUnit.team !== 'red'
          ? { type: 'unit', unitId: hitUnit.id }
          : { type: 'point', pos: worldPos };
      setUio((prev) => updateDraftDirective(prev, pickingDraftId, { target }));
      setMapPickTarget(target);
      setPickingDraftId(undefined);
      setIsPickingTarget(false);
      return;
    }
    if (isPickingTarget) {
      setMapPickTarget(
        hitUnit && hitUnit.team !== 'red'
          ? { type: 'unit', unitId: hitUnit.id }
          : { type: 'point', pos: worldPos },
      );
      setIsPickingTarget(false);
      return;
    }
    if (hitUnit) {
      session.setSelectedUnitId(hitUnit.id);
      setSelectedSoldierId(hitSoldier?.id);
      setUnitCardOpen(true);
      setInspectedObject(null);
      return;
    }
    if (hitGroundObject) {
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
      setInspectedObject({
        obj: hitGroundObject,
        x: Math.max(12, Math.min(vw - 260, (clientPt?.x ?? 400) + 14)),
        y: Math.max(12, Math.min(vh - 150, (clientPt?.y ?? 300) + 14)),
      });
      return;
    }
    setInspectedObject(null);
  };

  const plannedRoutes: PlannedRouteOverlay[] = useMemo(() => {
    const out: PlannedRouteOverlay[] = [];
    for (const d of uio.queue) {
      if (d.unitId !== undefined && d.target) {
        out.push({ id: d.id, unitId: d.unitId, target: d.target, locked: false, label: `#${d.seq} 待签` });
      }
    }
    for (const { directive: d } of uio.locked) {
      if (d.unitId !== undefined && d.target) {
        out.push({ id: d.id, unitId: d.unitId, target: d.target, locked: true, label: `#${d.seq} 执行中` });
      }
    }
    if (hoveredDirectiveId) {
      const hd = uio.drafts.find((d) => d.id === hoveredDirectiveId);
      if (hd && hd.unitId !== undefined && hd.target) {
        out.push({ id: hd.id, unitId: hd.unitId, target: hd.target, locked: false, label: `#${hd.seq} 草稿` });
      }
    }
    return out;
  }, [uio.queue, uio.locked, uio.drafts, hoveredDirectiveId]);

  const activeWave = waves.find((w) => w.id === activeWaveId);
  const wavePreview = rightTab === 'wave' ? previewWaveGeometry(waveDraft, cursorWorld) : undefined;
  const mapPickHint = pickingDraftId
    ? pickingMultiPoint
      ? `正在副图拾取草稿折线（已点 ${pickingPoints.length} 点，双击/右键完成，Esc 取消）`
      : '请点击副地图为草稿卡片绑定标的物（Esc 取消）'
    : isPickingTarget
      ? '请点击副地图拾取全局标的物（Esc 取消）'
      : rightTab === 'wave' && waveDraft.tool !== 'none'
        ? `独立指挥标绘：${waveDraft.tool}（Esc 退出）`
        : undefined;

  const selectedUnit = session.displaySnapshot.units.find((u) => u.id === session.selectedUnitId) ?? null;

  const gameContextValue: GameContextValue = {
    backendMode: session.backendMode, setBackendMode: session.setBackendMode,
    httpBaseUrl: session.httpBaseUrl, setHttpBaseUrl: session.setHttpBaseUrl,
    adapter: session.adapter, healthInfo: session.healthInfo, checkBackendHealth: session.checkBackendHealth,
    initialWorld: session.initial, snapshot: session.baseSnapshot, displaySnapshot: session.displaySnapshot,
    selectedUnit, selectedUnitId: session.selectedUnitId, setSelectedUnitId: session.setSelectedUnitId,
    selectedUnitDetail: session.selectedUnitDetail, devSampleUnitDetail: session.devSampleUnitDetail,
    setDevSampleUnitDetail: session.setDevSampleUnitDetail, iField: session.iField, refreshIField: session.refreshIField,
    fieldOverlayMode: p2b.fieldOverlayMode, cycleFieldOverlayMode: p2b.cycleFieldOverlayMode,
    gField: p2b.gField, lField: p2b.lField, issueSoldierOrder: p2b.issueSoldierOrder,
    saveLoadOpen: p2b.saveLoadOpen, setSaveLoadOpen: p2b.setSaveLoadOpen,
    missionBriefOpen: p2b.missionBriefOpen, setMissionBriefOpen: p2b.setMissionBriefOpen,
    showThreatOverlay: session.showThreatOverlay, setShowThreatOverlay: session.setShowThreatOverlay,
    observer: session.observer, setObserver: session.setObserver,
    tickNumber: session.currentTick, elapsedMs: session.elapsedMs,
    elapsedMsRef: session.elapsedMsRef, activePlayback: session.activePlayback,
    seekElapsedMs: session.seekElapsedMs, refreshSnapshot: session.refreshSnapshot,
    playing: session.playing, setPlaying: session.setPlaying,
    playbackSpeed: session.playbackSpeed, setPlaybackSpeed: session.setPlaybackSpeed,
    togglePlay: session.handleTogglePlay, clockDomElRef: session.clockDomElRef,
    statusNote: session.statusNote, clearStatusNote: session.clearStatusNote,
    showUiIds, setShowUiIds,
    ...art, ...winMgr,
    stepNext: session.handleStepNext, jumpToTick: session.handleJumpToTick,
    sendQuickCommand: session.sendQuickCommand, triggerSampleShake: session.triggerSampleShake,
    lastCommandOutcome: session.lastCommandOutcome,
  };

  const rightDockExpanded = winMgr.windows.O1.open && !winMgr.windows.O1.floating && !rightCollapsed;
  const rightDockCollapsed = winMgr.windows.O1.open && !winMgr.windows.O1.floating && rightCollapsed;

  return (
    <GameContext.Provider value={gameContextValue}>
      <UiIdContext.Provider value={showUiIds}>
        <div onContextMenu={(e) => e.preventDefault()} style={{ width: '100%', height: '100%' }}>
          <ErrorBoundary fallbackTitle="沙盘视口渲染异常 (VIEWPORT_CRASH)">
            <NineLayerViewport
              terrain={session.initial?.terrain ?? presetTerrain()}
              snapshot={session.displaySnapshot}
              hqUnitId={session.initial?.hqUnitId ?? HQ_UNIT_ID}
              directRadiusM={session.initial?.directCommandRadiusM ?? DIRECT_COMMAND_RADIUS_M}
              radioRadiusM={session.initial?.radioRadiusM ?? RADIO_RADIUS_M}
              selectedUnitId={session.selectedUnitId} activeWave={activeWave} waveDraftGeometry={wavePreview}
              draftTarget={mapPickTarget} plannedRoutes={plannedRoutes} hoveredDirectiveId={hoveredDirectiveId}
              showPlannedRoutes={showPlannedRoutes} pickingPoints={pickingPoints}
              circleDragMode={rightTab === 'wave' && waveDraft.tool === 'barrage_circle'}
              onCircleDraw={(center, radiusM) => setWaveDraft((d) => addWaveCircle(d, center, radiusM))}
              onFinishPolyline={finishPolylinePick}
              onCursorWorldMove={rightTab === 'wave' ? setCursorWorld : undefined}
              activePlayback={session.activePlayback} elapsedMs={session.elapsedMs}
              scheduledDetonations={session.scheduledDetonations}
              strokes={strokes} freehandTool={freehandTool} freehandColor={freehandColor}
              onStrokesChange={handleStrokesChange}
              l7Enabled={l7Enabled} l7Weather={l7Weather} l9Enabled={l9Enabled} shaking={session.shaking}
              leftInsetPx={mapViewMode === 'tactical' ? 188 : 16}
              rightInsetPx={rightDockExpanded ? 340 : rightDockCollapsed ? 140 : 16}
              iField={session.iField} fieldOverlayMode={p2b.fieldOverlayMode} gField={p2b.gField} lField={p2b.lField}
              showThreatOverlay={session.showThreatOverlay}
              showUnits={showUnits} showGroundObjects={showGroundObjects} showDestruction={showDestruction}
              showAo={showAo} showCommandRings={showCommandRings} showWavesAndDetonations={showWavesAndDetonations}
              showFreehand={showFreehand} selectedGroundObjectId={inspectedObject?.obj.id} artVersion={art.artVersion}
              mapViewMode={mapViewMode} onToggleMapView={() => setMapViewMode((m) => (m === 'field' ? 'tactical' : 'field'))}
              tacticalPlan={tactical.tacticalPlan}
              tacticalToolMode={tactical.tacticalToolMode}
              tacticalPenColor={tactical.tacticalPenColor}
              tacticalCadDrawMode={tactical.cadDrawMode}
              tacticalDashGap={tactical.dashGap}
              tacticalCadMenuOpen={tactical.cadMenuOpen}
              onCloseTacticalCadMenu={() => tactical.setCadMenuOpen(false)}
              tacticalSelectedUnitId={tactical.tacticalSelectedUnitId}
              tacticalSectorSpreadDeg={tactical.tacticalSectorSpreadDeg}
              tacticalSelectedGraphicId={tactical.selectedGraphicId}
              tacticalLockedShake={tactical.lockedShake}
              cadDraftControlRef={tactical.cadDraftControlRef}
              lockedShakeTriggerRef={tactical.lockedShakeTriggerRef}
              onStepDashGap={tactical.handleStepDashGap}
              onChangeSectorSpreadDeg={tactical.setTacticalSectorSpreadDeg}
              onCommitTacticalGraphic={tactical.handleCommitTacticalGraphic}
              onUpdateTacticalGraphicGeometry={tactical.handleUpdateTacticalGraphicGeometry}
              onSelectTacticalGraphic={tactical.handleSelectTacticalGraphic}
              onEraseTacticalGraphic={tactical.handleEraseTacticalGraphic}
              directiveCtrl={tactical.promoted.directiveViewportBridge}
              onTacticalAudioTransition={tactical.handleTacticalAudioTransition}
              stageClientToWorldRef={stageClientToWorldRef}
              stagePlaybackPushRef={stagePlaybackPushRef}
              mapPickHint={mapPickHint} onMapClick={handleMapClick}
              hudChildren={
                <HudOverlayHost
                  mapViewMode={mapViewMode} fieldShutterRatioRef={fieldShutterRatioRef}
                  f1RevealToken={f1RevealToken} onEnsureF1Visible={handleEnsureF1Visible}
                  pendingShredSlip={fieldClipboard.slips.find((s) => s.instanceId === pendingShredSlipId) ?? null}
                  onRequestShredSlip={handleRequestShredSlip}
                  onConfirmShred={handleConfirmShred} onCancelShred={handleCancelShred}
                  woodShutter={woodShutter} setWoodShutter={setWoodShutter}
                  onCycleDecreeRule={handleCycleDecreeRule}
                  onSyncSignedSlip={(slip) => void p2b.syncFieldSlip(slip)}
                  fieldClipboard={fieldClipboard} setFieldClipboard={setFieldClipboard}
                  confrontationMode={confrontationMode} settledReceipt={settledReceipt}
                  onSignChecklist={handleSignChecklist} onArchiveReceiptAndClose={handleArchiveReceiptAndClose}
                  onClipStowSlip={handleClipStowSlip}
                  tactical={tactical}
                  displaySnapshot={session.displaySnapshot} winMgr={winMgr}
                  unitCardOpen={unitCardOpen} setUnitCardOpen={setUnitCardOpen}
                  selectedUnit={selectedUnit} selectedSoldierId={selectedSoldierId}
                  hqUnit={session.displaySnapshot.units.find((u) => u.id === (session.initial?.hqUnitId ?? HQ_UNIT_ID))}
                  directRadiusM={session.initial?.directCommandRadiusM ?? DIRECT_COMMAND_RADIUS_M}
                  selectedUnitDetail={session.selectedUnitDetail}
                  inspectedObject={inspectedObject}
                  onCloseInspectedObject={() => setInspectedObject(null)}
                  saveLoadOpen={p2b.saveLoadOpen}
                  onCloseSaveLoad={() => p2b.setSaveLoadOpen(false)}
                  backendMode={session.backendMode}
                  onSaveWorld={p2b.handleSaveWorld}
                  onLoadWorld={p2b.handleLoadWorld}
                  missionBriefOpen={p2b.missionBriefOpen}
                  onCloseMissionBrief={() => p2b.setMissionBriefOpen(false)}
                  onStartPlay={() => session.setPlaying(true)}
                  onRestartScenario={() => {
                    session.setPlaying(false);
                    return p2b.handleRestartScenario();
                  }}
                />
              }
            />
          </ErrorBoundary>
        </div>
      </UiIdContext.Provider>
    </GameContext.Provider>
  );
};
