// GenTactix V2 frontend · 60 FPS RAF 直驱 Pixi 插值 + D9 12s 异步预取下一 16s 步长驱动器
// 从 useEngineSession.ts 拆出，确保连续走表零 React 根级高频 setState 风暴。

import { useEffect } from 'react';
import type { BackendAdapter } from '../engine/backendAdapter';
import { progressiveSnapshot } from '../engine/playback';
import { TICK_MS, type Team, type TickPlayback, type WorldSnapshot } from '../engine/types';

export type StagePlaybackPushFn = (
  snapshot: WorldSnapshot,
  playback: TickPlayback | null,
  elapsedMs: number,
) => void;

export interface PrefetchSlot {
  forTick: number;
  promise: Promise<TickPlayback> | null;
  result: TickPlayback | null;
}

export const PREFETCH_TRIGGER_MS = 12_000;

export function formatClockLabel(tick: number, ms: number): string {
  return `T#${tick} · ${(ms / 1000).toFixed(1)}s`;
}

export type PlaybackSpeed = 0.25 | 0.5 | 1 | 2 | 4;

export interface UseRafPlaybackDriverParams {
  playing: boolean;
  activePlayback: TickPlayback | null;
  adapter: BackendAdapter;
  elapsedMsRef: React.MutableRefObject<number>;
  continuousPlayRef: React.MutableRefObject<boolean>;
  speedRef: React.MutableRefObject<PlaybackSpeed>;
  observerRef: React.MutableRefObject<Team>;
  prefetchRef: React.MutableRefObject<PrefetchSlot>;
  stagePlaybackPushRef?: React.MutableRefObject<StagePlaybackPushFn | null>;
  syncClockDom: (tick: number, ms: number) => void;
  commitPlaybackEnd: (pb: TickPlayback) => void;
  beginPlayback: (pb: TickPlayback, autoContinue: boolean) => void;
  setPlaying: (v: boolean) => void;
  setStatusNote: (msg: string) => void;
}

export function useRafPlaybackDriver({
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
}: UseRafPlaybackDriverParams): void {
  useEffect(() => {
    if (!playing || !activePlayback) return;
    let rafId: number | null = null;
    let cancelled = false;
    let lastTs = performance.now();

    const maybePrefetchNext = (curPb: TickPlayback) => {
      if (!continuousPlayRef.current) return;
      if (prefetchRef.current.forTick === curPb.tick) return;
      const obs = observerRef.current;
      const promise = adapter.advanceTick(obs);
      prefetchRef.current = { forTick: curPb.tick, promise, result: null };
      void promise.then(
        (nextPb) => {
          if (prefetchRef.current.forTick === curPb.tick) {
            prefetchRef.current.result = nextPb;
          }
        },
        (err) => {
          if (!cancelled) {
            continuousPlayRef.current = false;
            setStatusNote(err instanceof Error ? `异步预取下一拍失败：${err.message}` : '异步预取下一拍失败');
          }
        },
      );
    };

    const tickFrame = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(100, Math.max(0, now - lastTs));
      lastTs = now;
      const nextMs = Math.min(TICK_MS, elapsedMsRef.current + dt * speedRef.current);
      elapsedMsRef.current = nextMs;

      const frameSnap = progressiveSnapshot(activePlayback, nextMs);
      stagePlaybackPushRef?.current?.(frameSnap, activePlayback, nextMs);
      syncClockDom(activePlayback.tick, nextMs);

      if (nextMs >= PREFETCH_TRIGGER_MS && continuousPlayRef.current) {
        maybePrefetchNext(activePlayback);
      }

      if (nextMs >= TICK_MS) {
        commitPlaybackEnd(activePlayback);
        if (continuousPlayRef.current) {
          const pref = prefetchRef.current;
          if (pref.forTick === activePlayback.tick && pref.result) {
            beginPlayback(pref.result, true);
            return;
          }
          if (pref.forTick === activePlayback.tick && pref.promise) {
            void pref.promise.then((ready) => {
              if (!cancelled && continuousPlayRef.current) {
                beginPlayback(ready, true);
              }
            });
            return;
          }
          void adapter.advanceTick(observerRef.current).then(
            (ready) => {
              if (!cancelled && continuousPlayRef.current) {
                beginPlayback(ready, true);
              }
            },
            (err) => {
              if (!cancelled) {
                continuousPlayRef.current = false;
                setPlaying(false);
                setStatusNote(err instanceof Error ? `连续推演异常：${err.message}` : '连续推演异常');
              }
            },
          );
          return;
        }
        setPlaying(false);
        return;
      }

      rafId = window.requestAnimationFrame(tickFrame);
    };

    rafId = window.requestAnimationFrame(tickFrame);
    return () => {
      cancelled = true;
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [
    activePlayback,
    adapter,
    beginPlayback,
    commitPlaybackEnd,
    continuousPlayRef,
    elapsedMsRef,
    observerRef,
    playing,
    prefetchRef,
    setPlaying,
    setStatusNote,
    speedRef,
    stagePlaybackPushRef,
    syncClockDom,
  ]);
}
