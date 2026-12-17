// GenTactix V2 frontend · F9 统一节奏表演出 Debug 浮窗
// 慢放(0.25×~2×) / 暂停 / ±100ms 步进 / 0..16000ms Scrub / 双轨甘特图 / 一键 4 导演剧本 / 实体头顶可选叠字

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CADENCE_DEMOS,
  triggerCadenceDemoHttp,
  type CadenceDemoSpec,
} from '../engine/cadenceDebugScenarios';
import { TICK_MS, type BackendCadenceSegment, type CadencePhase } from '../engine/types';
import type { PlaybackSpeed } from '../hooks/useRafPlaybackDriver';
import {
  formatGearLabel,
  formatInterruptZh,
  formatPhaseZh,
  isDebugEntityLabelsEnabled,
  samplePrimaryCadenceAt,
  sampleVehicleTelemetryAt,
  setDebugEntityLabelsEnabled,
} from '../render/cadenceSampler';
import { useGameOptional } from '../store/gameContext';

const SPEEDS: PlaybackSpeed[] = [0.25, 0.5, 1, 2];

function phaseColor(phase: CadencePhase): string {
  switch (phase) {
    case 'ignition': return '#f59e0b';
    case 'shifting_gear': return '#94a3b8';
    case 'accelerating': return '#4ade80';
    case 'cruising': return '#38bdf8';
    case 'braking': return '#f87171';
    case 'turning': return '#facc15';
    case 'turret_slew': return '#c084fc';
    case 'firing': return '#ef4444';
    case 'stow_weapon':
    case 'deploy_weapon': return '#fbbf24';
    case 'transition_pose': return '#60a5fa';
    case 'emergency_drop': return '#fb7185';
    case 'move': return '#34d399';
    case 'operate': return '#a78bfa';
    default: return '#64748b';
  }
}

export const CadenceDebugDrawer: React.FC = () => {
  const game = useGameOptional();
  const [open, setOpen] = useState<boolean>(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [liveMs, setLiveMs] = useState<number>(0);
  const [showLabels, setShowLabels] = useState<boolean>(() => isDebugEntityLabelsEnabled());
  const [focusSoldierId, setFocusSoldierId] = useState<number | undefined>(undefined);
  const [demoNote, setDemoNote] = useState<string>('按 F9 开关 · 点击上方剧本或推进 1 拍即可查看 0..16000ms 节奏表演出');
  const [busy, setBusy] = useState<boolean>(false);
  const cleanSaveRef = useRef<string | null>(null);

  // Hotkey F9 + top-bar pill event toggle
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.code === 'F9') {
        ev.preventDefault();
        setOpen((v) => !v);
      }
    };
    const onToggle = () => setOpen((v) => !v);
    window.addEventListener('keydown', onKey);
    window.addEventListener('gt:toggle-cadence-debug', onToggle);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('gt:toggle-cadence-debug', onToggle);
    };
  }, []);

  // Turn off entity overhead labels whenever drawer is closed so battlefield stays 100% pure
  useEffect(() => {
    if (!open && isDebugEntityLabelsEnabled()) {
      setDebugEntityLabelsEnabled(false);
      setShowLabels(false);
    }
  }, [open]);

  // Lightweight RAF playhead mirror reading elapsedMsRef without triggering root App re-renders
  useEffect(() => {
    if (!open || !game) return;
    let rafId = 0;
    const loop = () => {
      const ms = game.elapsedMsRef ? game.elapsedMsRef.current : game.elapsedMs;
      setLiveMs((prev) => (Math.abs(prev - ms) >= 16 ? Math.round(ms) : prev));
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(rafId);
  }, [open, game]);

  const handleDragStart = useCallback(
    (ev: React.MouseEvent) => {
      if ((ev.target as HTMLElement).closest('button')) return;
      ev.preventDefault();
      const rect = (ev.currentTarget.parentElement as HTMLElement).getBoundingClientRect();
      const startX = ev.clientX;
      const startY = ev.clientY;
      const origX = rect.left;
      const origY = rect.top;
      const onMove = (m: MouseEvent) => {
        setPos({
          x: Math.max(8, Math.min(window.innerWidth - 260, origX + (m.clientX - startX))),
          y: Math.max(8, Math.min(window.innerHeight - 120, origY + (m.clientY - startY))),
        });
      };
      const onUp = () => {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [],
  );

  const ensureCleanSave = useCallback(async () => {
    if (!game || cleanSaveRef.current || !game.adapter.saveWorldJson) return;
    try {
      cleanSaveRef.current = await game.adapter.saveWorldJson();
    } catch {
      // ignore offline
    }
  }, [game]);

  const handleRunDemo = useCallback(
    async (spec: CadenceDemoSpec) => {
      if (!game || busy) return;
      if (game.backendMode !== 'http') {
        setDemoNote('当前处于 Mock 模式，请先连接真后端 (:8767) 再运行导演剧本。');
        return;
      }
      setBusy(true);
      try {
        await ensureCleanSave();
        if (cleanSaveRef.current && game.adapter.loadWorldJson) {
          await game.adapter.loadWorldJson(cleanSaveRef.current);
        }
        const res = await triggerCadenceDemoHttp(game.httpBaseUrl, spec.id);
        if (res.focus_unit_id !== undefined) game.setSelectedUnitId(res.focus_unit_id);
        setFocusSoldierId(res.focus_soldier_id);
        setDemoNote(res.summary ?? `已载入 ${spec.label}`);
        await game.refreshSnapshot?.();
        game.setPlaybackSpeed?.(0.5);
        await game.stepNext();
      } catch (err) {
        setDemoNote(`演练启动失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    },
    [busy, ensureCleanSave, game],
  );

  const handleRestoreTick0 = useCallback(async () => {
    if (!game || busy) return;
    if (!cleanSaveRef.current || !game.adapter.loadWorldJson) {
      setDemoNote('暂无 Tick 0 备份（运行任意导演剧本时会自动备份初始态）。');
      return;
    }
    setBusy(true);
    try {
      game.setPlaying(false);
      await game.adapter.loadWorldJson(cleanSaveRef.current);
      await game.refreshSnapshot?.();
      setFocusSoldierId(undefined);
      setDemoNote('已无损复原回 Tick 0 初始沙盘。');
    } catch (err) {
      setDemoNote(`复原失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [busy, game]);

  const playback = game?.activePlayback ?? null;
  const displaySnap = game?.displaySnapshot ?? game?.snapshot ?? null;

  const selectedUnit = useMemo(() => {
    if (!displaySnap) return null;
    return (
      displaySnap.units.find((u) => u.id === game?.selectedUnitId) ??
      displaySnap.units.find((u) => u.isVehicle && u.team === 'red') ??
      displaySnap.units[0] ??
      null
    );
  }, [displaySnap, game?.selectedUnitId]);

  const activeSoldier = useMemo(() => {
    if (!displaySnap?.soldiers || displaySnap.soldiers.length === 0) return null;
    if (focusSoldierId !== undefined) {
      const exact = displaySnap.soldiers.find((s) => s.id === focusSoldierId);
      if (exact) return exact;
    }
    if (selectedUnit && !selectedUnit.isVehicle) {
      return displaySnap.soldiers.find((s) => s.squadId === selectedUnit.id) ?? null;
    }
    return null;
  }, [displaySnap?.soldiers, focusSoldierId, selectedUnit]);

  const isVehicleFocus = Boolean(selectedUnit?.isVehicle && !activeSoldier);
  const unitSegs: BackendCadenceSegment[] = selectedUnit ? (playback?.unitCadence?.[selectedUnit.id] ?? []) : [];
  const soldierSegs: BackendCadenceSegment[] = activeSoldier ? (playback?.soldierCadence?.[activeSoldier.id] ?? []) : [];

  const driveSegs = useMemo(
    () => unitSegs.filter((s) => s.phase !== 'turret_slew' && s.phase !== 'firing'),
    [unitSegs],
  );
  const turretSegs = useMemo(
    () => unitSegs.filter((s) => s.phase === 'turret_slew' || s.phase === 'firing'),
    [unitSegs],
  );

  if (!open || !game) return null;

  const playheadPct = Math.max(0, Math.min(100, (liveMs / TICK_MS) * 100));
  const vehTel = selectedUnit
    ? sampleVehicleTelemetryAt(
        unitSegs,
        liveMs,
        selectedUnit.powertrain,
        selectedUnit.facingDeg ?? 0,
        playback?.keyframes?.[selectedUnit.id],
      )
    : null;
  const solSeg = samplePrimaryCadenceAt(soldierSegs, liveMs);

  const renderBar = (segs: BackendCadenceSegment[], emptyText: string) => (
    <div className="cadence-gantt-bar">
      {segs.length === 0 ? (
        <div style={{ lineHeight: '22px', textAlign: 'center', color: '#7a776d', fontSize: '10px' }}>
          {emptyText}
        </div>
      ) : (
        segs.map((seg, i) => {
          const left = (seg.start_ms / TICK_MS) * 100;
          const width = Math.max(0.8, ((seg.end_ms - seg.start_ms) / TICK_MS) * 100);
          const tag =
            seg.phase === 'turret_slew'
              ? `转塔 ${Math.round(seg.turret_deg_start ?? 0)}°→${Math.round(seg.turret_deg_end ?? 0)}°`
              : seg.phase === 'turning' && seg.hull_deg_start !== undefined && seg.hull_deg_end !== undefined
                ? `转向 ${Math.round(seg.hull_deg_start)}°→${Math.round(seg.hull_deg_end)}°`
                : seg.phase === 'transition_pose'
                  ? `${seg.pose_from ?? ''}→${seg.pose_to ?? ''}`
                  : seg.gear !== undefined
                    ? `${formatPhaseZh(seg.phase)} ${formatGearLabel(seg.gear)}`
                    : formatPhaseZh(seg.phase);
          return (
            <div
              key={`${seg.phase}-${seg.start_ms}-${i}`}
              className="cadence-gantt-seg"
              style={{ left: `${left}%`, width: `${width}%`, background: phaseColor(seg.phase) }}
              title={`${tag} [${seg.start_ms}..${seg.end_ms}ms] · ${formatInterruptZh(seg.interrupt_tier)}${
                seg.rpm_start !== undefined ? ` · ${seg.rpm_start}→${seg.rpm_end} RPM` : ''
              }`}
            >
              {width >= 5 ? tag : ''}
            </div>
          );
        })
      )}
      <div className="cadence-gantt-playhead" style={{ left: `${playheadPct}%` }} />
    </div>
  );

  return (
    <div
      className="cadence-dbg-win"
      data-testid="cadence-debug-drawer"
      style={pos ? { left: `${pos.x}px`, top: `${pos.y}px`, right: 'auto', bottom: 'auto' } : undefined}
    >
      <div className="cadence-dbg-hdr" onMouseDown={handleDragStart}>
        <span className="cadence-dbg-title">
          CADENCE DEBUG · 统一节奏表演出检视器 (T#{playback?.tick ?? game.tickNumber})
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', cursor: 'pointer', fontSize: '10px' }}>
            <input
              type="checkbox"
              checked={showLabels}
              onChange={(e) => {
                setShowLabels(e.target.checked);
                setDebugEntityLabelsEnabled(e.target.checked);
                if (game.activePlayback) game.seekElapsedMs?.(liveMs);
              }}
            />
            头顶叠字
          </label>
          <button type="button" className="cadence-dbg-btn" onClick={() => setOpen(false)}>
            收起 [F9]
          </button>
        </div>
      </div>

      <div className="cadence-dbg-body">
        {/* 1. 一键导演剧本 */}
        <div className="cadence-dbg-row">
          {CADENCE_DEMOS.map((d) => (
            <button
              key={d.id}
              type="button"
              disabled={busy}
              className="cadence-dbg-btn demo"
              data-testid={`dbg-demo-${d.id}`}
              title={d.shortDesc}
              onClick={() => void handleRunDemo(d)}
            >
              {d.label}
            </button>
          ))}
          <button
            type="button"
            disabled={busy}
            className="cadence-dbg-btn danger"
            data-testid="dbg-restore-t0"
            onClick={() => void handleRestoreTick0()}
          >
            复原 T#0
          </button>
        </div>

        {/* 2. 电影级慢放 & 时间轴控制 */}
        <div className="cadence-dbg-row">
          <button
            type="button"
            className={`cadence-dbg-btn${game.playing ? ' active' : ''}`}
            data-testid="dbg-play-toggle"
            onClick={() => game.togglePlay?.()}
          >
            {game.playing ? '暂停' : '播放'}
          </button>
          <button
            type="button"
            className="cadence-dbg-btn"
            data-testid="dbg-step-next"
            onClick={() => void game.stepNext()}
          >
            推进 +1 拍
          </button>
          {SPEEDS.map((sp) => (
            <button
              key={sp}
              type="button"
              className={`cadence-dbg-btn${(game.playbackSpeed ?? 1) === sp ? ' active' : ''}`}
              onClick={() => game.setPlaybackSpeed?.(sp)}
            >
              {sp}×
            </button>
          ))}
          <button
            type="button"
            className="cadence-dbg-btn"
            onClick={() => game.seekElapsedMs?.(liveMs - 100)}
          >
            -100ms
          </button>
          <button
            type="button"
            className="cadence-dbg-btn"
            onClick={() => game.seekElapsedMs?.(liveMs + 100)}
          >
            +100ms
          </button>
        </div>

        <div className="cadence-dbg-scrub">
          <span style={{ minWidth: '58px', color: '#dfc487', fontWeight: 700 }}>
            {(liveMs / 1000).toFixed(2)}s
          </span>
          <input
            type="range"
            className="cadence-dbg-slider"
            data-testid="dbg-scrub-slider"
            min={0}
            max={TICK_MS}
            step={50}
            value={liveMs}
            onChange={(e) => {
              const ms = Number(e.target.value);
              setLiveMs(ms);
              game.seekElapsedMs?.(ms);
            }}
          />
          <span style={{ color: '#8f897a' }}>16.00s</span>
        </div>

        {/* 3. 实时遥测与甘特节奏轨 */}
        {isVehicleFocus && selectedUnit && vehTel ? (
          <>
            <div className="cadence-dbg-telemetry" data-testid="dbg-vehicle-telemetry">
              <div className="cadence-dbg-kv">
                <span>目标载具 / 阶段</span>
                <span>{selectedUnit.name} · {formatPhaseZh(vehTel.phase)}</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>档位 / 转速</span>
                <span>{formatGearLabel(vehTel.gear)} · {vehTel.rpm} RPM</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>车速 / 油门</span>
                <span>{vehTel.speedMps.toFixed(2)} m/s · {Math.round(vehTel.throttle * 100)}%</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>车体角 / 炮塔角</span>
                <span>
                  {Math.round(vehTel.hullDeg)}° / {Math.round(vehTel.turretDeg)}°
                </span>
              </div>
              <div className="cadence-dbg-kv">
                <span>左·右履带 / 油箱</span>
                <span>
                  {vehTel.trackLMps.toFixed(1)}/{vehTel.trackRMps.toFixed(1)}m/s · {(selectedUnit.fuelLiters ?? 470).toFixed(1)}L
                </span>
              </div>
            </div>
            <div className="cadence-gantt-box">
              <div className="cadence-gantt-track-hdr">
                <span>动力传动轨 (Maybach HL120 二阶转速 + 23.5t 惯性)</span>
                <span>打断门：{formatInterruptZh(vehTel.interruptTier)}</span>
              </div>
              {renderBar(driveSegs, '本拍无动力节奏段（点击「推进 +1 拍」或上方剧本）')}
              <div className="cadence-gantt-track-hdr" style={{ marginTop: '3px' }}>
                <span>火控炮塔轨 (LOS 接触 → 反应 → 回转 → 击发)</span>
                <span>
                  开火戳：{playback?.fireEvents?.filter((f) => f.sourceUnitId === selectedUnit.id).map((f) => `${f.ms}ms`).join(', ') || '无'}
                </span>
              </div>
              {renderBar(turretSegs, '本拍未触发炮塔回转或开火')}
            </div>
          </>
        ) : activeSoldier ? (
          <>
            <div className="cadence-dbg-telemetry" data-testid="dbg-soldier-telemetry">
              <div className="cadence-dbg-kv">
                <span>目标单兵</span>
                <span>{activeSoldier.callsign}</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>当前阶段</span>
                <span>{solSeg ? formatPhaseZh(solSeg.phase) : activeSoldier.posture}</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>姿态过渡</span>
                <span>{solSeg ? `${solSeg.pose_from ?? '-'} → ${solSeg.pose_to ?? '-'}` : activeSoldier.posture}</span>
              </div>
              <div className="cadence-dbg-kv">
                <span>速率 / 打断锁</span>
                <span>
                  {(solSeg?.speed_mps ?? 0).toFixed(2)} m/s · {formatInterruptZh(solSeg?.interrupt_tier)}
                </span>
              </div>
            </div>
            <div className="cadence-gantt-box">
              <div className="cadence-gantt-track-hdr">
                <span>单兵行动门节奏轨 (0..16000ms)</span>
                <span>压制：{Math.round((activeSoldier.suppression ?? 0) * 100)}%</span>
              </div>
              {renderBar(soldierSegs, '本拍无单兵节奏段（点击剧本③/④或推进 +1 拍）')}
            </div>
          </>
        ) : (
          <div className="cadence-dbg-note">请点击实景中任意坦克/单兵，或直接点上方导演剧本。</div>
        )}

        <div className="cadence-dbg-note" data-testid="dbg-status-note">
          {demoNote}
        </div>
      </div>
    </div>
  );
};
