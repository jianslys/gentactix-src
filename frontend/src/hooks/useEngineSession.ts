// GenTactix V2 frontend · 引擎会话、D1-A 真后端直连、D9 16s 伪实时异步预取与 D10 裁判视角 Hook

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BackendAdapter } from '../engine/backendAdapter';
import { HttpEngineAdapter } from '../engine/httpEngineAdapter';
import { LocalMockSandboxAdapter } from '../engine/localMockSandbox';
import { progressiveSnapshot } from '../engine/playback';
import { HQ_UNIT_ID } from '../engine/scenario';
import {
  TICK_MS,
  type CommandOutcomeJson,
  type IFieldTriplet,
  type InitialWorld,
  type ScheduledStepEvent,
  type TacticalCommandJson,
  type Team,
  type TickPlayback,
  type UnitDetailView,
  type WorldSnapshot,
} from '../engine/types';
import type { BackendHealthInfo, BackendMode } from '../store/gameContext';
import { applyCompletedDirectives, type UioState } from '../store/uioStore';
import {
  formatClockLabel,
  useRafPlaybackDriver,
  type PlaybackSpeed,
  type PrefetchSlot,
  type StagePlaybackPushFn,
} from './useRafPlaybackDriver';

export type { StagePlaybackPushFn } from './useRafPlaybackDriver';

export interface UseEngineSessionParams {
  setUio: React.Dispatch<React.SetStateAction<UioState>>;
  onTickWavesEffective: (effectiveIds: Set<string>) => void;
  onInitialWavesLoaded: (waves: InitialWorld['waves']) => void;
  stagePlaybackPushRef?: React.MutableRefObject<StagePlaybackPushFn | null>;
}

const DEFAULT_BACKEND_MODE: BackendMode = import.meta.env.MODE === 'test' ? 'mock' : 'http';

export function useEngineSession({
  setUio,
  onTickWavesEffective,
  onInitialWavesLoaded,
  stagePlaybackPushRef,
}: UseEngineSessionParams) {
  const [backendMode, setBackendModeState] = useState<BackendMode>(DEFAULT_BACKEND_MODE);
  const [httpBaseUrl, setHttpBaseUrl] = useState<string>('');
  const [observer, setObserverState] = useState<Team>('red');
  const adapter = useMemo<BackendAdapter>(
    () =>
      backendMode === 'http' ? new HttpEngineAdapter({ baseUrl: httpBaseUrl }) : new LocalMockSandboxAdapter(),
    [backendMode, httpBaseUrl],
  );

  const [healthInfo, setHealthInfo] = useState<BackendHealthInfo | null>(null);
  const [selectedUnitDetail, setSelectedUnitDetail] = useState<UnitDetailView | null>(null);
  const [devSampleUnitDetail, setDevSampleUnitDetail] = useState<UnitDetailView | null>(null);
  const [iField, setIField] = useState<IFieldTriplet | null>(null);
  const [showThreatOverlay, setShowThreatOverlay] = useState<boolean>(false);
  const [sampleShake, setSampleShake] = useState<boolean>(false);
  const [lastCommandOutcome, setLastCommandOutcome] = useState<CommandOutcomeJson | null>(null);

  const [initial, setInitial] = useState<InitialWorld | null>(null);
  const [baseSnapshot, setBaseSnapshot] = useState<WorldSnapshot | null>(null);
  const [selectedUnitId, setSelectedUnitId] = useState<number | undefined>(HQ_UNIT_ID);

  const [currentTick, setCurrentTick] = useState<number>(0);
  const [activePlayback, setActivePlayback] = useState<TickPlayback | null>(null);
  const [elapsedMs, setElapsedMs] = useState<number>(0);
  const [playing, setPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [lookaheadEvents, setLookaheadEvents] = useState<ScheduledStepEvent[]>([]);
  const [, setScheduledEvents] = useState<ScheduledStepEvent[]>([]);
  const [statusNote, setStatusNote] = useState<string>('');

  const settledTicksRef = useRef<Set<number>>(new Set());
  const elapsedMsRef = useRef<number>(0);
  const continuousPlayRef = useRef<boolean>(false);
  const speedRef = useRef<PlaybackSpeed>(playbackSpeed);
  speedRef.current = playbackSpeed;
  const observerRef = useRef<Team>(observer);
  observerRef.current = observer;
  const clockDomElRef = useRef<HTMLElement | null>(null);
  const prefetchRef = useRef<PrefetchSlot>({ forTick: -1, promise: null, result: null });

  const syncClockDom = useCallback((tick: number, ms: number) => {
    if (clockDomElRef.current) {
      clockDomElRef.current.textContent = formatClockLabel(tick, ms);
    }
  }, []);

  const clearPrefetch = useCallback(() => {
    prefetchRef.current = { forTick: -1, promise: null, result: null };
  }, []);

  const setBackendMode = useCallback(
    (mode: BackendMode) => {
      continuousPlayRef.current = false;
      clearPrefetch();
      setPlaying(false);
      setActivePlayback(null);
      elapsedMsRef.current = 0;
      setElapsedMs(0);
      settledTicksRef.current.clear();
      setBackendModeState(mode);
      setStatusNote(mode === 'http' ? '正在连接真后端 (:8767)...' : '已切换至离线 Mock 沙盒');
    },
    [clearPrefetch],
  );

  const setObserver = useCallback(
    (next: Team) => {
      clearPrefetch();
      setObserverState(next);
      setStatusNote(next === 'neutral' ? '已切换至裁判全图视角（关闭迷雾）' : '已切换至红方视角（严格 I 场迷雾）');
    },
    [clearPrefetch],
  );

  const refreshScheduleState = useCallback(
    async (tick: number, obs: Team) => {
      const [evs, all] = await Promise.all([adapter.lookahead(tick + 1, obs), adapter.listScheduled(obs)]);
      setLookaheadEvents(evs);
      setScheduledEvents(all);
    },
    [adapter],
  );

  const refreshIField = useCallback(
    async (obsOverride?: Team) => {
      const obs = obsOverride ?? observerRef.current;
      if (obs === 'neutral' || !adapter.getIField) {
        setIField(null);
        return;
      }
      const f = await adapter.getIField(obs);
      setIField(f ?? null);
    },
    [adapter],
  );

  const checkBackendHealth = useCallback(async () => {
    if (!adapter.checkHealth) {
      setHealthInfo({ ok: true, statusText: 'Mock 沙盒', tick: currentTick });
      return;
    }
    try {
      const res = await adapter.checkHealth();
      setHealthInfo({
        ok: res.ok,
        statusText: res.ok
          ? `真后端 v${res.version ?? '2.3'} (${res.cell_m ?? 8}m/${res.tick_s ?? 16}s)`
          : '真后端离线 (:8767)',
        tick: currentTick,
      });
    } catch {
      setHealthInfo({ ok: false, statusText: '真后端连接异常', tick: currentTick });
    }
  }, [adapter, currentTick]);

  useEffect(() => {
    let alive = true;
    clearPrefetch();
    void (async () => {
      try {
        if (adapter.checkHealth) {
          const h = await adapter.checkHealth();
          if (!alive) return;
          setHealthInfo({
            ok: h.ok,
            statusText: h.ok
              ? `真后端 v${h.version ?? '2.3'} (${h.cell_m ?? 8}m/${h.tick_s ?? 16}s)`
              : '真后端离线 (:8767)',
          });
        } else {
          setHealthInfo({ ok: true, statusText: 'Mock 沙盒' });
        }
        const w = await adapter.loadInitial(observer);
        if (!alive) return;
        setInitial(w);
        setBaseSnapshot(w.snapshot);
        onInitialWavesLoaded(w.waves);
        setCurrentTick(w.snapshot.tick);
        elapsedMsRef.current = 0;
        setElapsedMs(0);
        syncClockDom(w.snapshot.tick, 0);
        if (w.snapshot.units.length > 0) {
          setSelectedUnitId((prev) =>
            w.snapshot.units.some((u) => u.id === prev) ? prev : w.snapshot.units[0]!.id,
          );
        }
        await Promise.all([refreshScheduleState(w.snapshot.tick, observer), refreshIField(observer)]);
        if (alive && backendMode === 'http') {
          setStatusNote('');
        }
      } catch (err) {
        if (!alive) return;
        setHealthInfo({ ok: false, statusText: '真后端离线 (:8767)' });
        const msg = err instanceof Error ? err.message : String(err);
        setStatusNote(`后端连接失败：${msg}（请运行 gentactix-server 或点击顶部徽章切换 Mock）`);
      }
    })();
    return () => {
      alive = false;
    };
  }, [adapter, backendMode, clearPrefetch, observer, onInitialWavesLoaded, refreshIField, refreshScheduleState, syncClockDom]);

  useEffect(() => {
    if (!selectedUnitId || !adapter.getUnitDetail) {
      setSelectedUnitDetail(null);
      return;
    }
    let alive = true;
    void adapter.getUnitDetail(selectedUnitId, observer).then((d) => {
      if (alive) setSelectedUnitDetail(d ?? null);
    });
    return () => {
      alive = false;
    };
  }, [adapter, observer, selectedUnitId, currentTick]);

  const triggerSampleShake = useCallback(() => {
    setSampleShake(true);
    window.setTimeout(() => setSampleShake(false), 420);
  }, []);

  const settlePlayback = useCallback(
    (pb: TickPlayback) => {
      if (settledTicksRef.current.has(pb.tick)) return;
      settledTicksRef.current.add(pb.tick);
      if (pb.completedDirectiveIds.length > 0) {
        setUio((prev) => applyCompletedDirectives(prev, pb.completedDirectiveIds));
      }
      if (pb.effectiveWaveIds.length > 0) {
        onTickWavesEffective(new Set(pb.effectiveWaveIds));
      }
    },
    [onTickWavesEffective, setUio],
  );

  const commitPlaybackEnd = useCallback(
    (pb: TickPlayback) => {
      settlePlayback(pb);
      setBaseSnapshot(pb.final);
      setCurrentTick(pb.tick);
      elapsedMsRef.current = TICK_MS;
      setElapsedMs(TICK_MS);
      syncClockDom(pb.tick, TICK_MS);
      void refreshScheduleState(pb.tick, observerRef.current);
      void refreshIField(observerRef.current);
    },
    [refreshIField, refreshScheduleState, settlePlayback, syncClockDom],
  );

  const beginPlayback = useCallback(
    (pb: TickPlayback, autoContinue: boolean) => {
      continuousPlayRef.current = autoContinue;
      clearPrefetch();
      elapsedMsRef.current = 0;
      setActivePlayback(pb);
      setCurrentTick(pb.tick);
      setElapsedMs(0);
      syncClockDom(pb.tick, 0);
      stagePlaybackPushRef?.current?.(progressiveSnapshot(pb, 0), pb, 0);
      setPlaying(true);
    },
    [clearPrefetch, stagePlaybackPushRef, syncClockDom],
  );

  useRafPlaybackDriver({
    playing,
    activePlayback,
    adapter,
    elapsedMsRef,
    continuousPlayRef,
    speedRef,
    observerRef,
    prefetchRef,
    stagePlaybackPushRef,
    syncClockDom,
    commitPlaybackEnd,
    beginPlayback,
    setPlaying,
    setStatusNote,
  });

  const handleStepNext = useCallback(async () => {
    try {
      continuousPlayRef.current = false;
      clearPrefetch();
      if (activePlayback) settlePlayback(activePlayback);
      const pb = await adapter.advanceTick(observerRef.current);
      beginPlayback(pb, false);
    } catch (err) {
      console.error('[Advance Tick Error]', err);
      setStatusNote(err instanceof Error ? `推进时钟异常：${err.message}` : '推进时钟异常');
    }
  }, [activePlayback, adapter, beginPlayback, clearPrefetch, settlePlayback]);

  const handleTogglePlay = useCallback(() => {
    if (playing) {
      continuousPlayRef.current = false;
      setPlaying(false);
      setElapsedMs(elapsedMsRef.current);
      return;
    }
    if (activePlayback && elapsedMsRef.current < TICK_MS) {
      continuousPlayRef.current = true;
      setPlaying(true);
      return;
    }
    void (async () => {
      try {
        if (activePlayback) settlePlayback(activePlayback);
        const pb = await adapter.advanceTick(observerRef.current);
        beginPlayback(pb, true);
      } catch (err) {
        console.error('[Toggle Play Error]', err);
        setStatusNote(err instanceof Error ? `启动推演失败：${err.message}` : '启动推演失败');
      }
    })();
  }, [activePlayback, adapter, beginPlayback, playing, settlePlayback]);

  const handleJumpToTick = useCallback(
    async (targetTick: number) => {
      try {
        continuousPlayRef.current = false;
        clearPrefetch();
        if (activePlayback) settlePlayback(activePlayback);
        setPlaying(false);
        const obs = observerRef.current;
        const list = await adapter.fastForwardTo(targetTick, obs);
        if (list.length > 0) {
          for (const pb of list) settlePlayback(pb);
          const last = list[list.length - 1]!;
          setActivePlayback(last);
          setBaseSnapshot(last.final);
          setCurrentTick(last.tick);
          elapsedMsRef.current = TICK_MS;
          setElapsedMs(TICK_MS);
          syncClockDom(last.tick, TICK_MS);
        } else {
          const snap = await adapter.getSnapshot(obs);
          setBaseSnapshot(snap);
          setCurrentTick(snap.tick);
        }
        await Promise.all([refreshScheduleState(targetTick, obs), refreshIField(obs)]);
      } catch (err) {
        console.error('[Jump Tick Error]', err);
        setStatusNote(err instanceof Error ? `跳转回合异常：${err.message}` : '跳转回合异常');
      }
    },
    [activePlayback, adapter, clearPrefetch, refreshIField, refreshScheduleState, settlePlayback, syncClockDom],
  );

  const sendQuickCommand = useCallback(
    async (cmd: TacticalCommandJson, cmdSecInTick?: number) => {
      if (!adapter.submitRawCommand) return null;
      try {
        const obs = observerRef.current;
        const out = await adapter.submitRawCommand(cmd as Record<string, unknown>, cmdSecInTick);
        setLastCommandOutcome(out);
        if (!out.accepted) {
          setStatusNote(`指令被拒 [${out.code}]：${out.detail}`);
        }
        const updated = await adapter.getSnapshot(obs);
        setBaseSnapshot(updated);
        setCurrentTick(updated.tick);
        await refreshScheduleState(updated.tick, obs);
        return out;
      } catch (err) {
        setStatusNote(err instanceof Error ? `指令发送失败：${err.message}` : '指令发送失败');
        return null;
      }
    },
    [adapter, refreshScheduleState],
  );

  const displaySnapshot: WorldSnapshot = useMemo(() => {
    if (activePlayback && elapsedMs < TICK_MS) {
      return progressiveSnapshot(activePlayback, elapsedMs);
    }
    return (
      baseSnapshot ?? {
        tick: 0,
        elapsedMs: 0,
        observer,
        units: [],
        groundObjects: [],
        destruction: [],
        smoke: [],
        night: false,
      }
    );
  }, [activePlayback, elapsedMs, baseSnapshot, observer]);

  const scheduledDetonations = lookaheadEvents
    .filter((ev) => ev.kind === 'detonation' && ev.targetPos)
    .map((ev) => ev.targetPos!);

  const refreshSnapshot = useCallback(async () => {
    const snap = await adapter.getSnapshot(observerRef.current);
    setBaseSnapshot(snap);
    setCurrentTick(snap.tick);
  }, [adapter]);

  const seekElapsedMs = useCallback(
    (ms: number) => {
      const clamped = Math.max(0, Math.min(TICK_MS, Math.round(ms)));
      continuousPlayRef.current = false;
      setPlaying(false);
      elapsedMsRef.current = clamped;
      setElapsedMs(clamped);
      if (activePlayback) {
        syncClockDom(activePlayback.tick, clamped);
        stagePlaybackPushRef?.current?.(progressiveSnapshot(activePlayback, clamped), activePlayback, clamped);
      }
    },
    [activePlayback, stagePlaybackPushRef, syncClockDom],
  );

  const shaking =
    sampleShake ||
    (activePlayback !== null &&
      activePlayback.shakeAtMs.some((ms) => Math.abs(elapsedMs - ms) < 400));

  return {
    backendMode,
    setBackendMode,
    httpBaseUrl,
    setHttpBaseUrl,
    observer,
    setObserver,
    adapter,
    healthInfo,
    checkBackendHealth,
    initial,
    baseSnapshot,
    displaySnapshot,
    refreshSnapshot,
    selectedUnitId,
    setSelectedUnitId,
    selectedUnitDetail,
    devSampleUnitDetail,
    setDevSampleUnitDetail,
    iField,
    refreshIField,
    showThreatOverlay,
    setShowThreatOverlay,
    currentTick,
    activePlayback,
    elapsedMs,
    elapsedMsRef,
    seekElapsedMs,
    playing,
    setPlaying,
    playbackSpeed,
    setPlaybackSpeed,
    clockDomElRef,
    statusNote,
    clearStatusNote: () => setStatusNote(''),
    setStatusNote,
    handleTogglePlay,
    handleStepNext,
    handleJumpToTick,
    sendQuickCommand,
    triggerSampleShake,
    lastCommandOutcome,
    scheduledDetonations,
    shaking,
  };
}
