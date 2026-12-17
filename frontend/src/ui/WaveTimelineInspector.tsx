// GenTactix V2 frontend · A1 PR 时间线选中指令块的内联检视与精确微调条（零 <select>）

import React from 'react';
import type { TacticalWave } from '../drawing/cadTypes';
import {
  DEFAULT_DAY_START_SEC,
  directiveLabel,
  formatClockSec,
  parseClockSec,
  type CombatDoctrine,
  type PromotedCommandGraphic,
} from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';
import { CommandDoctrinePills } from './CommandDoctrinePills';

export interface WaveTimelineInspectorProps {
  command: PromotedCommandGraphic;
  unitId: number | null;
  waves: TacticalWave[];
  units: UnitState[];
  onFlipFrontSide: (cmdId: string) => void;
  onToggleUnit: (cmdId: string, unitId: number) => void;
  onUpdateDoctrine: (cmdId: string, patch: Partial<CombatDoctrine>) => void;
  onUpdateSchedule: (
    cmdId: string,
    patch: { startTimeText?: string; endTimeText?: string; heavyFireRounds?: number; unitId?: number },
  ) => void;
  onMoveToWave: (cmdId: string, waveId: string) => void;
  onRevertToDraft?: (cmdId: string) => void;
}

export const WaveTimelineInspector: React.FC<WaveTimelineInspectorProps> = ({
  command,
  unitId,
  waves,
  units,
  onFlipFrontSide,
  onToggleUnit,
  onUpdateDoctrine,
  onUpdateSchedule,
  onMoveToWave,
  onRevertToDraft,
}) => {
  const friendlyUnits = units.filter((u) => u.team === 'red');
  const wave = waves.find((w) => w.id === command.waveId);
  const locked = command.status === 'signed_locked' || Boolean(wave?.locked);
  const activeUid = unitId !== null && command.unitIds.includes(unitId) ? unitId : command.unitIds[0];
  const waveBaseSec = parseClockSec(wave?.startTimeText, DEFAULT_DAY_START_SEC);
  const sched =
    activeUid !== undefined
      ? (command.unitSchedules?.[activeUid] ?? {
          startSec: parseClockSec(command.startTimeText, waveBaseSec),
          endSec: command.endTimeText ? parseClockSec(command.endTimeText, waveBaseSec + 64) : undefined,
        })
      : null;

  const startText = sched ? formatClockSec(sched.startSec) : (command.startTimeText || formatClockSec(waveBaseSec));
  const endText =
    sched?.endSec !== undefined
      ? formatClockSec(sched.endSec)
      : (command.endTimeText || formatClockSec((sched?.startSec ?? waveBaseSec) + 64));
  const targetUnitName = activeUid !== undefined ? units.find((u) => u.id === activeUid)?.name : undefined;

  return (
    <div
      className="pr-inspector-strip"
      data-testid={`pr-inspector-${command.id}`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="pwc-top-row">
        <strong>
          {wave ? `[W${wave.index}] ` : ''}
          {directiveLabel(command.directiveKind, command.buildInstanceTemplate, command.weaponClass)}
          {targetUnitName ? ` · ${targetUnitName}` : ''}
        </strong>

        {command.geometryKind === 'polyline' && (
          <button
            type="button"
            className="paper-inline-btn mini"
            data-testid={`flip-front-${command.id}`}
            disabled={locked}
            onClick={() => onFlipFrontSide(command.id)}
          >
            翻转朝向 ({command.frontSide === -1 ? '反侧' : '正侧'})
          </button>
        )}

        <div className="pwc-wave-pills">
          {waves.map((w) => (
            <button
              key={w.id}
              type="button"
              className={`doc-pill ${command.waveId === w.id ? 'active' : ''}`}
              data-testid={`move-wave-${command.id}-${w.id}`}
              disabled={locked || w.locked}
              onClick={() => onMoveToWave(command.id, w.id)}
            >
              W{w.index}
            </button>
          ))}
        </div>

        <span className="pr-inspector-tip">提示：拖时间块全班联动，按住 Alt 可单拖本班</span>

        {!locked && onRevertToDraft && (
          <button
            type="button"
            className="paper-inline-btn mini danger-ink"
            data-testid={`inspector-revert-${command.id}`}
            onClick={() => onRevertToDraft(command.id)}
          >
            退回草稿
          </button>
        )}
        {locked && <span className="a1-lock-stamp">已签锁死</span>}
      </div>

      <div className="pwc-sched-row">
        <span>起时：</span>
        <input
          type="text"
          className="a1-time-input"
          data-testid={`cmd-start-${command.id}`}
          value={startText}
          disabled={locked}
          onChange={(e) =>
            onUpdateSchedule(command.id, { startTimeText: e.target.value, unitId: activeUid })
          }
        />
        {command.directiveKind === 'fire' && command.weaponClass === 'heavy' ? (
          <>
            <span>轮数：</span>
            <input
              type="number"
              min={1}
              max={99}
              className="a1-time-input narrow"
              data-testid={`cmd-rounds-${command.id}`}
              value={command.heavyFireRounds ?? 3}
              disabled={locked}
              onChange={(e) =>
                onUpdateSchedule(command.id, { heavyFireRounds: Number(e.target.value) || 1 })
              }
            />
          </>
        ) : command.directiveKind === 'fire' ? (
          <>
            <span>– 止时：</span>
            <input
              type="text"
              className="a1-time-input"
              data-testid={`cmd-end-${command.id}`}
              value={endText}
              disabled={locked}
              onChange={(e) =>
                onUpdateSchedule(command.id, { endTimeText: e.target.value, unitId: activeUid })
              }
            />
          </>
        ) : null}

        <div className="aux-unit-pills">
          <span className="aux-sub-lbl">执行部队：</span>
          {friendlyUnits.map((u) => {
            const active = command.unitIds.includes(u.id);
            return (
              <button
                key={u.id}
                type="button"
                className={`doc-pill ${active ? 'active' : ''}`}
                data-testid={`wave-unit-${command.id}-${u.id}`}
                disabled={locked}
                onClick={() => onToggleUnit(command.id, u.id)}
              >
                {u.name}
              </button>
            );
          })}
        </div>
      </div>

      <CommandDoctrinePills
        cmdId={command.id}
        kind={command.directiveKind}
        doctrine={command.doctrine}
        locked={locked}
        onChange={onUpdateDoctrine}
      />
    </div>
  );
};
