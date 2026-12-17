// GenTactix V2 frontend · A1 Premiere Pro 多轨波次时间线视图（支持第 1 页多波次总合成轨 & 单波次子序列轨）

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { TacticalPlanState, TacticalWave } from '../drawing/cadTypes';
import {
  DEFAULT_DAY_START_SEC,
  DEFAULT_WAVE_SPAN_SEC,
  directiveLabel,
  formatClockSec,
  parseClockSec,
  type CombatDoctrine,
} from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';
import { WaveTimelineInspector } from './WaveTimelineInspector';
import { buildUnitTrackRowGroups, type ClipRenderItem } from './waveTimelineLayout';

export interface WaveTimelineTrackViewProps {
  mode: 'master' | 'single_wave';
  plan: TacticalPlanState;
  activeWave?: TacticalWave | null;
  units: UnitState[];
  currentClockSec?: number;
  highlightedCommandId: string | null;
  onHighlightCommand: (cmdId: string | null) => void;
  onFocusWave?: (waveId: string | 'all') => void;
  onUpdateWaveTimes: (waveId: string, start: string, end: string) => void;
  onUpdateMasterTimes: (start: string, end: string) => void;
  onFlipFrontSide: (cmdId: string) => void;
  onToggleUnit: (cmdId: string, unitId: number) => void;
  onAttachUnitAtStart: (cmdId: string, unitId: number) => void;
  onUpdateDoctrine: (cmdId: string, patch: Partial<CombatDoctrine>) => void;
  onUpdateSchedule: (
    cmdId: string,
    patch: { startTimeText?: string; endTimeText?: string; heavyFireRounds?: number; unitId?: number },
  ) => void;
  onMoveUnitClip: (
    cmdId: string,
    unitId: number,
    nextStartSec: number,
    nextEndSec: number | undefined,
    soloAltMode: boolean,
  ) => void;
  onMoveToWave: (cmdId: string, waveId: string) => void;
  onRevertToDraft?: (cmdId: string) => void;
  onDragClipToTabStart?: (cmdId: string) => void;
  onDragClipToTabEnd?: () => void;
}

export const WaveTimelineTrackView: React.FC<WaveTimelineTrackViewProps> = ({
  mode,
  plan,
  activeWave = null,
  units,
  currentClockSec = DEFAULT_DAY_START_SEC,
  highlightedCommandId,
  onHighlightCommand,
  onFocusWave,
  onUpdateWaveTimes,
  onUpdateMasterTimes,
  onFlipFrontSide,
  onToggleUnit,
  onAttachUnitAtStart,
  onUpdateDoctrine,
  onUpdateSchedule,
  onMoveUnitClip,
  onMoveToWave,
  onRevertToDraft,
  onDragClipToTabStart,
  onDragClipToTabEnd,
}) => {
  const friendlyUnits = useMemo(() => units.filter((u) => u.team === 'red'), [units]);
  const waveMap = useMemo(() => new Map(plan.waves.map((w) => [w.id, w])), [plan.waves]);
  const [selectedClip, setSelectedClip] = useState<{ cmdId: string; unitId: number | null } | null>(null);
  const trackAreaRef = useRef<HTMLDivElement | null>(null);

  const rangeStartText =
    mode === 'single_wave' && activeWave
      ? activeWave.startTimeText
      : (plan.masterStartTimeText ?? formatClockSec(DEFAULT_DAY_START_SEC));
  const rangeEndText =
    mode === 'single_wave' && activeWave
      ? activeWave.endTimeText
      : (plan.masterEndTimeText ?? formatClockSec(DEFAULT_DAY_START_SEC + DEFAULT_WAVE_SPAN_SEC));

  const rangeStartSec = parseClockSec(rangeStartText, DEFAULT_DAY_START_SEC);
  const rawEndSec = parseClockSec(rangeEndText, rangeStartSec + DEFAULT_WAVE_SPAN_SEC);
  const rangeEndSec = Math.max(rangeStartSec + 60, rawEndSec);
  const spanSec = rangeEndSec - rangeStartSec;

  const dragRef = useRef<{
    cmdId: string;
    unitId: number;
    kind: 'move' | 'resize_end';
    startClientX: number;
    trackWidthPx: number;
    origStartSec: number;
    origEndSec?: number;
    moved: boolean;
  } | null>(null);

  const latestPropsRef = useRef({ rangeStartSec, rangeEndSec, spanSec, onMoveUnitClip, onHighlightCommand });
  latestPropsRef.current = { rangeStartSec, rangeEndSec, spanSec, onMoveUnitClip, onHighlightCommand };

  useEffect(() => {
    const onPointerMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.startClientX;
      if (!drag.moved && Math.abs(dx) < 3) return;
      drag.moved = true;
      const { rangeStartSec: rStart, rangeEndSec: rEnd, spanSec: span, onMoveUnitClip: moveFn } =
        latestPropsRef.current;
      const deltaSec = Math.round((dx / Math.max(120, drag.trackWidthPx)) * span);

      if (drag.kind === 'move') {
        const nextStart = Math.max(rStart, Math.min(rEnd - 16, drag.origStartSec + deltaSec));
        const shift = nextStart - drag.origStartSec;
        const nextEnd = drag.origEndSec !== undefined ? Math.min(rEnd, drag.origEndSec + shift) : undefined;
        moveFn(drag.cmdId, drag.unitId, nextStart, nextEnd, ev.altKey);
      } else {
        const nextEnd = Math.max(drag.origStartSec + 16, Math.min(rEnd, (drag.origEndSec ?? drag.origStartSec + 64) + deltaSec));
        moveFn(drag.cmdId, drag.unitId, drag.origStartSec, nextEnd, ev.altKey);
      }
    };

    const onPointerUp = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (!drag.moved) {
        setSelectedClip({ cmdId: drag.cmdId, unitId: drag.unitId });
        latestPropsRef.current.onHighlightCommand(drag.cmdId);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, []);

  const scopedCommands = useMemo(() => {
    const list = (plan.promotedCommands ?? []).filter((c) => c.targetTable === 'wave_ledger');
    if (mode === 'single_wave' && activeWave) {
      return list.filter((c) => c.waveId === activeWave.id);
    }
    return list;
  }, [activeWave, mode, plan.promotedCommands]);

  const unassignedCommands = useMemo(
    () => scopedCommands.filter((c) => c.unitIds.length === 0),
    [scopedCommands],
  );

  const rulerTicks = useMemo(
    () => [0, 0.25, 0.5, 0.75, 1].map((f) => ({ frac: f, label: formatClockSec(rangeStartSec + spanSec * f) })),
    [rangeStartSec, spanSec],
  );

  const playheadPct =
    currentClockSec >= rangeStartSec && currentClockSec <= rangeEndSec
      ? ((currentClockSec - rangeStartSec) / spanSec) * 100
      : null;

  const trackRows = useMemo(
    () =>
      buildUnitTrackRowGroups({
        mode,
        friendlyUnits,
        scopedCommands,
        waves: plan.waves,
        waveMap,
        activeWave,
        rangeStartSec,
        rangeEndSec,
        spanSec,
      }),
    [activeWave, friendlyUnits, mode, plan.waves, rangeEndSec, rangeStartSec, scopedCommands, spanSec, waveMap],
  );

  const inspectedCmd = useMemo(() => {
    const id = selectedClip?.cmdId ?? highlightedCommandId;
    return id ? scopedCommands.find((c) => c.id === id) ?? null : null;
  }, [highlightedCommandId, scopedCommands, selectedClip]);

  const singleLocked = mode === 'single_wave' && Boolean(activeWave?.locked);
  void onFocusWave;

  const renderClipBlock = (item: ClipRenderItem, unitId: number) => {
    const isSelected = highlightedCommandId === item.cmd.id || selectedClip?.cmdId === item.cmd.id;
    const lbl = directiveLabel(
      item.cmd.directiveKind,
      item.cmd.buildInstanceTemplate,
      item.cmd.weaponClass,
    );
    const timeSuffix =
      item.endSec !== undefined
        ? `${formatClockSec(item.startSec)}–${formatClockSec(item.endSec)}`
        : item.cmd.directiveKind === 'fire' && item.cmd.weaponClass === 'heavy'
          ? `${formatClockSec(item.startSec)} ×${item.cmd.heavyFireRounds ?? 3}轮`
          : formatClockSec(item.startSec);
    return (
      <div
        key={`${item.cmd.id}-${unitId}`}
        className={`pr-clip-block wave-idx-${((item.waveIndex - 1) % 3) + 1} ${item.locked ? 'locked' : ''} ${isSelected ? 'selected' : ''}`}
        data-testid={`pr-clip-${item.cmd.id}-${unitId}`}
        data-card-locked={String(item.locked)}
        data-wave-id={item.cmd.waveId}
        style={{
          left: `${item.leftPct}%`,
          width: `${item.widthPct}%`,
          top: `${4 + item.lane * 28}px`,
        }}
        onPointerDown={(ev) => {
          if (ev.button !== 0) return;
          ev.stopPropagation();
          if (item.locked) {
            setSelectedClip({ cmdId: item.cmd.id, unitId });
            onHighlightCommand(item.cmd.id);
            return;
          }
          const trackW = trackAreaRef.current?.getBoundingClientRect().width ?? 640;
          dragRef.current = {
            cmdId: item.cmd.id,
            unitId,
            kind: 'move',
            startClientX: ev.clientX,
            trackWidthPx: trackW,
            origStartSec: item.startSec,
            origEndSec: item.endSec,
            moved: false,
          };
        }}
      >
        <span
          className="pr-clip-wave-tag"
          data-testid={`pr-clip-wave-grip-${item.cmd.id}-${unitId}`}
          draggable={!item.locked}
          onPointerDown={(e) => e.stopPropagation()}
          onDragStart={(e) => {
            if (item.locked) {
              e.preventDefault();
              return;
            }
            e.dataTransfer?.setData('text/plain', item.cmd.id);
            onDragClipToTabStart?.(item.cmd.id);
          }}
          onDragEnd={() => onDragClipToTabEnd?.()}
          title={item.locked ? '已签锁死' : '拖拽此标签到顶部波次页签可跨波次移动'}
        >
          W{item.waveIndex}
        </span>
        <span className="pr-clip-title">{lbl}</span>
        <span className="pr-clip-time">{timeSuffix}</span>
        {item.locked && (
          <span className="pr-clip-lock" data-testid={`a1-locked-stamp-${item.cmd.id}`}>
            🔒
          </span>
        )}
        {!item.locked && item.endSec !== undefined && (
          <span
            className="pr-clip-resize-handle"
            data-testid={`pr-clip-end-handle-${item.cmd.id}-${unitId}`}
            onPointerDown={(ev) => {
              if (ev.button !== 0) return;
              ev.stopPropagation();
              const trackW = trackAreaRef.current?.getBoundingClientRect().width ?? 640;
              dragRef.current = {
                cmdId: item.cmd.id,
                unitId,
                kind: 'resize_end',
                startClientX: ev.clientX,
                trackWidthPx: trackW,
                origStartSec: item.startSec,
                origEndSec: item.endSec,
                moved: false,
              };
            }}
          />
        )}
      </div>
    );
  };

  return (
    <div
      className="pr-timeline-root"
      data-testid={mode === 'master' ? 'pr-master-timeline' : `pr-wave-timeline-${activeWave?.index ?? 1}`}
    >
      {/* 顶部边界时间约束条 */}
      <div className="pr-bounds-bar">
        <div className="pr-bounds-title">
          <strong>
            {mode === 'master' ? '总合成时间线（单位内按 W1 / W2 上下分轨）' : `第 ${activeWave?.index ?? 1} 波次时间轨`}
          </strong>
        </div>

        <div className="pr-bounds-inputs">
          <span>表起：</span>
          <input
            type="text"
            className="a1-time-input"
            data-testid={
              mode === 'master' ? 'a1-master-start' : `a1-page-wave-start-${activeWave?.id ?? 'wave-1'}`
            }
            value={rangeStartText}
            disabled={singleLocked}
            onChange={(e) => {
              if (mode === 'single_wave' && activeWave) {
                onUpdateWaveTimes(activeWave.id, e.target.value, rangeEndText);
              } else {
                onUpdateMasterTimes(e.target.value, rangeEndText);
              }
            }}
          />
          <span>～ 表止：</span>
          <input
            type="text"
            className="a1-time-input"
            data-testid={
              mode === 'master' ? 'a1-master-end' : `a1-page-wave-end-${activeWave?.id ?? 'wave-1'}`
            }
            value={rangeEndText}
            disabled={singleLocked}
            onChange={(e) => {
              if (mode === 'single_wave' && activeWave) {
                onUpdateWaveTimes(activeWave.id, rangeStartText, e.target.value);
              } else {
                onUpdateMasterTimes(rangeStartText, e.target.value);
              }
            }}
          />
        </div>
      </div>

      {/* 未指派部队的图例暂存条（可一键挂接并落到开头） */}
      {unassignedCommands.length > 0 && (
        <div className="pr-unassigned-bar" data-testid="pr-unassigned-bar">
          <span className="aux-sub-lbl">待指派部队图例：</span>
          {unassignedCommands.map((cmd) => (
            <div key={cmd.id} className="pr-unassigned-chip">
              <span>{directiveLabel(cmd.directiveKind, cmd.buildInstanceTemplate, cmd.weaponClass)}</span>
              {friendlyUnits.map((u) => (
                <button
                  key={u.id}
                  type="button"
                  className="doc-pill"
                  data-testid={`pr-attach-${cmd.id}-${u.id}`}
                  disabled={cmd.status === 'signed_locked'}
                  onClick={() => onAttachUnitAtStart(cmd.id, u.id)}
                >
                  +{u.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* PR 单位大行 × 波次子轨 × 横向时间标尺 */}
      <div className="pr-tracks-scroll" data-testid="a1-scroll-matrix">
        <div className="pr-ruler-row">
          <div className="pr-unit-header">下属单位</div>
          <div className="pr-wave-col-header">波次</div>
          <div ref={trackAreaRef} className="pr-ruler-scale">
            {rulerTicks.map((t) => (
              <span key={t.label} className="pr-ruler-tick" style={{ left: `${t.frac * 100}%` }}>
                {t.label}
              </span>
            ))}
            {playheadPct !== null && (
              <div className="pr-playhead-pin" style={{ left: `${playheadPct}%` }} />
            )}
          </div>
        </div>

        <div className="pr-tracks-body">
          {trackRows.map(({ unit, subTracks }) => (
            <div
              key={unit.id}
              className="pr-track-row"
              data-testid={`pr-track-${unit.id}`}
              data-ui-id={`A1.ROW.U.${unit.id}`}
            >
              <div className="pr-unit-cell">{unit.name}</div>
              <div className="pr-unit-subtracks">
                {subTracks.length === 0 ? (
                  <div className="pr-wave-subtrack empty">
                    <div className="pr-subtrack-hdr">—</div>
                    <div className="pr-lane-canvas">
                      {playheadPct !== null && (
                        <div className="pr-playhead-line" style={{ left: `${playheadPct}%` }} />
                      )}
                      <span className="pr-lane-empty">暂无指令（地图 [F] 选部队或拖左侧 P1 名牌贴上图例即可入轨）</span>
                    </div>
                  </div>
                ) : (
                  subTracks.map((st) => (
                    <div
                      key={st.waveId}
                      className={`pr-wave-subtrack wave-idx-${((st.waveIndex - 1) % 3) + 1} ${st.waveLocked ? 'locked' : ''}`}
                      data-testid={`pr-subtrack-${unit.id}-${st.waveIndex}`}
                      style={{ minHeight: `${Math.max(32, st.laneCount * 28 + 6)}px` }}
                    >
                      <div className="pr-subtrack-hdr">
                        W{st.waveIndex}
                        {st.waveLocked ? ' 🔒' : ''}
                      </div>
                      <div className="pr-lane-canvas">
                        {playheadPct !== null && (
                          <div className="pr-playhead-line" style={{ left: `${playheadPct}%` }} />
                        )}
                        {st.items.map((item) => renderClipBlock(item, unit.id))}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {inspectedCmd && (
        <WaveTimelineInspector
          command={inspectedCmd}
          unitId={selectedClip?.cmdId === inspectedCmd.id ? selectedClip.unitId : null}
          waves={plan.waves}
          units={units}
          onFlipFrontSide={onFlipFrontSide}
          onToggleUnit={onToggleUnit}
          onUpdateDoctrine={onUpdateDoctrine}
          onUpdateSchedule={onUpdateSchedule}
          onMoveToWave={onMoveToWave}
          onRevertToDraft={onRevertToDraft}
        />
      )}
    </div>
  );
};
