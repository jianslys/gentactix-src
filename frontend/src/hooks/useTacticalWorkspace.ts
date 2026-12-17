// GenTactix V2 frontend · 战术地图 M / P / A 族 CAD 工作区状态与快捷键 Hook

import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { GroundObject, UnitState, Vec2 } from '../engine/types';
import type { MapViewMode } from '../render/canvasLayers';
import { directiveLabel } from '../drawing/commandDirectiveTypes';
import { usePromotedDirectives } from './usePromotedDirectives';
import {
  addNewWave,
  addTacticalGraphic,
  assignUnitToDraftGraphic,
  createInitialTacticalPlanState,
  hitTestTacticalGraphic,
  moveGraphicToWaveCell,
  nudgeGraphicOrder,
  signAndLockDraftWaves,
  stepDashGap,
  tryEraseGraphicById,
  updateGraphicGeometry,
  updateGraphicTimes,
  updateWaveTimes,
  type CadDrawMode,
  type DashGapStep,
  type LockedShakeFeedback,
  type PenColor,
  type TacticalGeometry,
  type TacticalPlanState,
  type TacticalToolMode,
} from '../store/tacticalPlanStore';
import type { ConfrontationMode } from '../ui/InspectionConfrontationOverlay';

export interface CadDraftControlHandle {
  hasActiveDraft: () => boolean;
  cancelDraft: () => void;
}

export interface UseTacticalWorkspaceParams {
  mapViewMode: MapViewMode;
  confrontationModeRef: React.MutableRefObject<ConfrontationMode | null>;
  stageClientToWorldRef: React.MutableRefObject<((clientX: number, clientY: number) => Vec2 | null) | null>;
  units?: UnitState[];
  groundObjects?: GroundObject[];
  onWaveSignedBackend?: (signedPlan: TacticalPlanState, signedWaveIds: string[]) => void;
  onActAuxBackend?: (cmdId: string, action: 'dispatch' | 'revoke', nextPlan?: TacticalPlanState) => void;
  onWaveSignedReceipt?: (receipt: {
    waveTitle: string;
    commandCount: number;
    unitLabels: string[];
    timeLabel: string;
    summaryText: string;
  }) => void;
}

const DIGIT_PEN_MAP: Record<string, PenColor> = {
  Digit1: 'red',
  Digit2: 'blue',
  Digit3: 'yellow',
  Digit4: 'black',
  Digit5: 'white',
  '1': 'red',
  '2': 'blue',
  '3': 'yellow',
  '4': 'black',
  '5': 'white',
};

export function useTacticalWorkspace(params: UseTacticalWorkspaceParams) {
  const {
    mapViewMode,
    confrontationModeRef,
    stageClientToWorldRef,
    units = [],
    groundObjects = [],
    onWaveSignedBackend,
    onActAuxBackend,
    onWaveSignedReceipt,
  } = params;
  const unitsRef = useRef(units);
  unitsRef.current = units;
  const groundObjectsRef = useRef(groundObjects);
  groundObjectsRef.current = groundObjects;
  const onWaveSignedBackendRef = useRef(onWaveSignedBackend);
  onWaveSignedBackendRef.current = onWaveSignedBackend;
  const onWaveSignedReceiptRef = useRef(onWaveSignedReceipt);
  onWaveSignedReceiptRef.current = onWaveSignedReceipt;

  const [tacticalPlan, setTacticalPlan] = useState<TacticalPlanState>(() => createInitialTacticalPlanState());
  const [tacticalToolMode, setTacticalToolMode] = useState<TacticalToolMode>('none');
  const [tacticalPenColor, setTacticalPenColor] = useState<PenColor>('red');
  const [cadDrawMode, setCadDrawMode] = useState<CadDrawMode>('line_segment');
  const [dashGap, setDashGap] = useState<DashGapStep>(0);
  const [cadMenuOpen, setCadMenuOpen] = useState<boolean>(false);
  const [cadMenuPos, setCadMenuPos] = useState<{ x: number; y: number }>({ x: 240, y: 120 });
  const [tacticalSelectedUnitId, setTacticalSelectedUnitId] = useState<number | null>(null);
  const [tacticalSectorSpreadDeg, setTacticalSectorSpreadDeg] = useState<number>(60);
  const [selectedGraphicId, setSelectedGraphicId] = useState<string | null>(null);
  const [timeCardGraphicId, setTimeCardGraphicId] = useState<string | null>(null);
  const [lockedShake, setLockedShake] = useState<LockedShakeFeedback | null>(null);
  const a1ShutterRatioRef = useRef<number>(0);

  const tacticalPlanRef = useRef(tacticalPlan);
  tacticalPlanRef.current = tacticalPlan;
  const toolModeRef = useRef(tacticalToolMode);
  toolModeRef.current = tacticalToolMode;
  const dashGapRef = useRef(dashGap);
  dashGapRef.current = dashGap;
  const cadMenuOpenRef = useRef(cadMenuOpen);
  cadMenuOpenRef.current = cadMenuOpen;
  const selectedGraphicIdRef = useRef(selectedGraphicId);
  selectedGraphicIdRef.current = selectedGraphicId;
  const timeCardGraphicIdRef = useRef(timeCardGraphicId);
  timeCardGraphicIdRef.current = timeCardGraphicId;

  const lastMouseClientRef = useRef<{ x: number; y: number }>({ x: 240, y: 120 });
  const cadDraftControlRef = useRef<CadDraftControlHandle | null>(null);
  const lockedShakeTriggerRef = useRef<((graphicId: string, durationMs?: number) => void) | null>(null);
  const shakeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      lastMouseClientRef.current = { x: ev.clientX, y: ev.clientY };
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (shakeTimerRef.current !== null) {
        window.clearTimeout(shakeTimerRef.current);
      }
    };
  }, []);

  const triggerLockedShake = useCallback((graphicId: string, durationMs = 360) => {
    const feedback: LockedShakeFeedback = {
      graphicId,
      startedAtMs: Date.now(),
      durationMs,
    };
    setLockedShake(feedback);
    lockedShakeTriggerRef.current?.(graphicId, durationMs);
    if (shakeTimerRef.current !== null) {
      window.clearTimeout(shakeTimerRef.current);
    }
    shakeTimerRef.current = window.setTimeout(() => {
      setLockedShake((cur) => (cur?.startedAtMs === feedback.startedAtMs ? null : cur));
      shakeTimerRef.current = null;
    }, durationMs + 40);
  }, []);

  const promoted = usePromotedDirectives({
    mapViewMode,
    tacticalPlan,
    setTacticalPlan,
    tacticalPlanRef,
    unitsRef,
    groundObjectsRef,
    selectedUnitId: tacticalSelectedUnitId,
    lastMouseClientRef,
    triggerLockedShake,
    onActAuxBackend,
  });
  const promotedRef = useRef(promoted);
  promotedRef.current = promoted;

  const handleSelectPenColor = useCallback((color: PenColor) => {
    promotedRef.current.clearSelectionAndMenu();
    setTacticalPenColor(color);
    setTacticalToolMode('draw');
  }, []);

  const handleSelectCadMode = useCallback((mode: CadDrawMode) => {
    promotedRef.current.clearSelectionAndMenu();
    setCadDrawMode(mode);
    setTacticalToolMode('draw');
    setCadMenuOpen(false);
    cadDraftControlRef.current?.cancelDraft();
  }, []);

  const handleToggleEraser = useCallback(() => {
    promotedRef.current.clearSelectionAndMenu();
    setCadMenuOpen(false);
    cadDraftControlRef.current?.cancelDraft();
    setTacticalToolMode((m) => (m === 'eraser' ? 'none' : 'eraser'));
  }, []);

  const handleReturnToPan = useCallback(() => {
    setCadMenuOpen(false);
    cadDraftControlRef.current?.cancelDraft();
    setTacticalToolMode('none');
  }, []);

  const handleStepDashGap = useCallback((direction: -1 | 1) => {
    setDashGap((cur) => stepDashGap(cur, direction));
  }, []);

  const handleTacticalAudioTransition = useCallback((nextMode: MapViewMode) => {
    if (nextMode !== 'tactical') {
      setCadMenuOpen(false);
      setSelectedGraphicId(null);
      setTimeCardGraphicId(null);
      setLockedShake(null);
      cadDraftControlRef.current?.cancelDraft();
    }
  }, []);

  const handleCommitTacticalGraphic = useCallback(
    (payload: {
      color: PenColor;
      geometry: TacticalGeometry;
      dashGap?: number;
      unitId?: number;
      parentGraphicId?: string;
    }) => {
      const gap = payload.dashGap ?? dashGapRef.current;
      setTacticalPlan((prev) => addTacticalGraphic(prev, { ...payload, dashGap: gap }).state);
    },
    [],
  );

  const handleUpdateTacticalGraphicGeometry = useCallback(
    (graphicId: string, geometry: TacticalGeometry) => {
      setTacticalPlan((prev) => updateGraphicGeometry(prev, graphicId, geometry));
    },
    [],
  );

  const handleSelectTacticalGraphic = useCallback((graphicId: string | null) => {
    setSelectedGraphicId(graphicId);
    if (!graphicId) {
      setTimeCardGraphicId(null);
      return;
    }
    const target = tacticalPlanRef.current.graphics.find((g) => g.id === graphicId);
    if (target && target.unitId !== undefined) {
      setTimeCardGraphicId(graphicId);
    } else {
      setTimeCardGraphicId(null);
    }
  }, []);

  const handleEraseTacticalGraphic = useCallback(
    (graphicId: string) => {
      const res = tryEraseGraphicById(tacticalPlanRef.current, graphicId);
      if (res.outcome === 'locked') {
        triggerLockedShake(res.targetId);
        return;
      }
      if (res.outcome === 'erased') {
        setTacticalPlan(res.state);
        setSelectedGraphicId((cur) => (cur === graphicId ? null : cur));
        setTimeCardGraphicId((cur) => (cur === graphicId ? null : cur));
        return;
      }
      promotedRef.current.tryErasePromotedCommand(graphicId);
    },
    [triggerLockedShake],
  );

  const handleDropUnitPlaque = useCallback(
    (unitId: number, clientX: number, clientY: number) => {
      const worldPt = stageClientToWorldRef.current?.(clientX, clientY);
      if (!worldPt) return;
      if (promotedRef.current.tryDropUnitOnDraftOrCommand(unitId, worldPt, { x: clientX, y: clientY })) {
        return;
      }
      const cur = tacticalPlanRef.current;
      const hit = hitTestTacticalGraphic(cur.graphics, worldPt, cur.focusedWaveId, 30);
      if (hit && !hit.locked) {
        setTacticalPlan((prev) => assignUnitToDraftGraphic(prev, hit.id, unitId));
      }
    },
    [stageClientToWorldRef],
  );

  useEffect(() => {
    if (mapViewMode !== 'tactical') return;
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (confrontationModeRef.current !== null) return;

      const noMod = !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey;

      if (ev.code === 'Escape' || ev.key === 'Escape') {
        if (cadMenuOpenRef.current) {
          setCadMenuOpen(false);
          return;
        }
        if (promotedRef.current.tryHandlePromotedEscape()) return;
        if (cadDraftControlRef.current?.hasActiveDraft()) {
          cadDraftControlRef.current.cancelDraft();
          return;
        }
        if (selectedGraphicIdRef.current !== null || timeCardGraphicIdRef.current !== null) {
          setSelectedGraphicId(null);
          setTimeCardGraphicId(null);
          return;
        }
        if (toolModeRef.current !== 'none') {
          setTacticalToolMode('none');
        }
        return;
      }

      if (
        ev.shiftKey &&
        !ev.ctrlKey &&
        !ev.altKey &&
        !ev.metaKey &&
        (ev.code === 'KeyA' || ev.key === 'A' || ev.key === 'a')
      ) {
        if (toolModeRef.current === 'draw') {
          ev.preventDefault();
          setCadMenuPos({ ...lastMouseClientRef.current });
          setCadMenuOpen((open) => !open);
        }
        return;
      }

      if (!noMod) return;
      if (toolModeRef.current === 'none' && promotedRef.current.tryHandlePromoteHotkey(ev)) return;

      const penByDigit = DIGIT_PEN_MAP[ev.code] ?? DIGIT_PEN_MAP[ev.key];
      if (penByDigit) {
        ev.preventDefault();
        promotedRef.current.clearSelectionAndMenu();
        setTacticalPenColor(penByDigit);
        setTacticalToolMode('draw');
        return;
      }

      if (ev.code === 'KeyV' || ev.key === 'v' || ev.key === 'V') {
        ev.preventDefault();
        handleReturnToPan();
      } else if (ev.code === 'KeyE' || ev.key === 'e' || ev.key === 'E') {
        ev.preventDefault();
        handleToggleEraser();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confrontationModeRef, handleReturnToPan, handleToggleEraser, mapViewMode]);

  return {
    tacticalPlan,
    setTacticalPlan,
    tacticalToolMode,
    setTacticalToolMode,
    tacticalPenColor,
    cadDrawMode,
    dashGap,
    cadMenuOpen,
    setCadMenuOpen,
    cadMenuPos,
    tacticalSelectedUnitId,
    setTacticalSelectedUnitId,
    tacticalSectorSpreadDeg,
    setTacticalSectorSpreadDeg,
    selectedGraphicId,
    timeCardGraphicId,
    setTimeCardGraphicId,
    lockedShake,
    a1ShutterRatioRef,
    cadDraftControlRef,
    lockedShakeTriggerRef,
    handleSelectPenColor,
    handleSelectCadMode,
    handleToggleEraser,
    handleReturnToPan,
    handleStepDashGap,
    handleTacticalAudioTransition,
    handleCommitTacticalGraphic,
    handleUpdateTacticalGraphicGeometry,
    handleSelectTacticalGraphic,
    handleEraseTacticalGraphic,
    handleDropUnitPlaque,
    onAddWave: () => setTacticalPlan((prev) => addNewWave(prev)),
    onUpdateWaveTimes: (wId: string, st: string, en: string) =>
      setTacticalPlan((prev) => updateWaveTimes(prev, wId, st, en)),
    onUpdateGraphicTimes: (id: string, st: string, en: string) =>
      setTacticalPlan((prev) => updateGraphicTimes(prev, id, st, en)),
    onFocusWave: (wId: string | 'all') => setTacticalPlan((prev) => ({ ...prev, focusedWaveId: wId })),
    onMoveCardToWave: (gId: string, wId: string, ord?: number) =>
      setTacticalPlan((prev) => moveGraphicToWaveCell(prev, gId, wId, ord)),
    onNudgeCardOrder: (gId: string, delta: -1 | 1) =>
      setTacticalPlan((prev) => nudgeGraphicOrder(prev, gId, delta)),
    onSignDraftWaves: () => {
      const cur = tacticalPlanRef.current;
      const signingWaves = cur.waves.filter((w) => !w.locked);
      const signingWaveIds = new Set(signingWaves.map((w) => w.id));
      const cmds = (cur.promotedCommands ?? []).filter(
        (c) => c.targetTable === 'wave_ledger' && c.status !== 'signed_locked' && (!c.waveId || signingWaveIds.has(c.waveId)),
      );
      const cards = cur.graphics.filter(
        (g) => !g.locked && g.unitId !== undefined && g.waveId && signingWaveIds.has(g.waveId),
      );
      const nextLockedPlan = signAndLockDraftWaves(cur);
      setTacticalPlan(nextLockedPlan);
      if (signingWaves.length > 0 && onWaveSignedBackendRef.current) {
        onWaveSignedBackendRef.current(
          nextLockedPlan,
          signingWaves.map((w) => w.id),
        );
      }
      if (signingWaves.length > 0 && onWaveSignedReceiptRef.current) {
        const uMap = new Map(unitsRef.current.map((u) => [u.id, u.name]));
        const uIds = new Set<number>();
        cmds.forEach((c) => c.unitIds.forEach((id) => uIds.add(id)));
        cards.forEach((g) => { if (g.unitId !== undefined) uIds.add(g.unitId); });
        const lines = cmds.map((c) => {
          const uText = c.unitIds.map((id) => uMap.get(id) ?? `U#${id}`).join('/');
          return `· ${directiveLabel(c.directiveKind, c.buildInstanceTemplate, c.weaponClass)}${uText ? `（${uText}）` : ''} [${c.doctrine.roe}]`;
        });
        const firstTime = signingWaves.map((w) => [w.startTimeText, w.endTimeText].filter(Boolean).join('–')).filter(Boolean)[0] ?? '即时生效';
        onWaveSignedReceiptRef.current({
          waveTitle: signingWaves.map((w) => `第${w.index}波次`).join(' / '),
          commandCount: cmds.length + cards.length,
          unitLabels: Array.from(uIds).map((id) => uMap.get(id) ?? `U#${id}`),
          timeLabel: firstTime,
          summaryText: lines.length > 0 ? lines.join('\n') : '已对草稿图元签发锁死，进入执行阶段。',
        });
      }
    },
    promoted,
  };
}

export type TacticalWorkspaceController = ReturnType<typeof useTacticalWorkspace>;
