// GenTactix V2 frontend · 已转正指挥图例的 PR 时间线调时、跨波次调度与附属命令生命周期动作

import type { TacticalPlanState } from '../drawing/cadTypes';
import {
  DEFAULT_DAY_START_SEC,
  formatClockSec,
  parseClockSec,
  type AnyDirectiveKind,
  type UnitClipSchedule,
} from '../drawing/commandDirectiveTypes';

export function waveStartSecForCommand(state: TacticalPlanState, waveId?: string): number {
  const wave = waveId ? state.waves.find((w) => w.id === waveId) : undefined;
  return parseClockSec(wave?.startTimeText, DEFAULT_DAY_START_SEC);
}

export function makeDefaultClip(
  startSec: number,
  directiveKind: AnyDirectiveKind,
  weaponClass?: 'light' | 'heavy',
): UnitClipSchedule {
  if (directiveKind === 'fire' && weaponClass !== 'heavy') {
    return { startSec, endSec: Math.min(86399, startSec + 64) };
  }
  return { startSec };
}

export function updateCommandSchedule(
  state: TacticalPlanState,
  cmdId: string,
  patch: { startTimeText?: string; endTimeText?: string; heavyFireRounds?: number; unitId?: number },
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId || c.status === 'signed_locked') return c;
      const nextSchedules: Record<number, UnitClipSchedule> = { ...(c.unitSchedules ?? {}) };
      const targetUnits = patch.unitId !== undefined ? [patch.unitId] : c.unitIds;
      const fallbackStart = waveStartSecForCommand(state, c.waveId);
      for (const uid of targetUnits) {
        const cur = nextSchedules[uid] ?? makeDefaultClip(fallbackStart, c.directiveKind, c.weaponClass);
        const startSec =
          patch.startTimeText !== undefined ? parseClockSec(patch.startTimeText, cur.startSec) : cur.startSec;
        const endSec =
          patch.endTimeText !== undefined
            ? Math.max(startSec + 16, parseClockSec(patch.endTimeText, cur.endSec ?? startSec + 64))
            : cur.endSec;
        nextSchedules[uid] = endSec !== undefined ? { startSec, endSec } : { startSec };
      }
      return {
        ...c,
        ...(patch.startTimeText !== undefined ? { startTimeText: patch.startTimeText } : {}),
        ...(patch.endTimeText !== undefined ? { endTimeText: patch.endTimeText } : {}),
        ...(patch.heavyFireRounds !== undefined ? { heavyFireRounds: patch.heavyFireRounds } : {}),
        unitSchedules: nextSchedules,
      };
    }),
  };
}

/** PR 时间线水平拖拽：默认全编组部队同步位移；按住 Alt 时仅调整单支部队时间块 */
export function moveUnitClipSchedule(
  state: TacticalPlanState,
  cmdId: string,
  unitId: number,
  nextStartSec: number,
  nextEndSec: number | undefined,
  soloAltMode: boolean,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId || c.status === 'signed_locked') return c;
      const fallbackStart = waveStartSecForCommand(state, c.waveId);
      const curTarget = c.unitSchedules?.[unitId] ?? makeDefaultClip(fallbackStart, c.directiveKind, c.weaponClass);
      const clampedStart = Math.max(0, Math.min(86399, Math.round(nextStartSec)));
      const deltaSec = clampedStart - curTarget.startSec;

      const nextSchedules: Record<number, UnitClipSchedule> = { ...(c.unitSchedules ?? {}) };
      if (soloAltMode) {
        const resolvedEnd =
          nextEndSec !== undefined
            ? Math.max(clampedStart + 16, Math.round(nextEndSec))
            : curTarget.endSec !== undefined
              ? Math.max(clampedStart + 16, curTarget.endSec + deltaSec)
              : undefined;
        nextSchedules[unitId] =
          resolvedEnd !== undefined ? { startSec: clampedStart, endSec: resolvedEnd } : { startSec: clampedStart };
      } else {
        for (const uid of c.unitIds) {
          const cur = nextSchedules[uid] ?? makeDefaultClip(fallbackStart, c.directiveKind, c.weaponClass);
          const uStart = Math.max(0, Math.min(86399, cur.startSec + deltaSec));
          const uEnd =
            uid === unitId && nextEndSec !== undefined
              ? Math.max(uStart + 16, Math.round(nextEndSec))
              : cur.endSec !== undefined
                ? Math.max(uStart + 16, cur.endSec + deltaSec)
                : undefined;
          nextSchedules[uid] = uEnd !== undefined ? { startSec: uStart, endSec: uEnd } : { startSec: uStart };
        }
      }

      const earliest = c.unitIds
        .map((id) => nextSchedules[id]?.startSec)
        .filter((v): v is number => v !== undefined)
        .sort((a, b) => a - b)[0];
      const firstEnd = nextSchedules[unitId]?.endSec;

      return {
        ...c,
        unitSchedules: nextSchedules,
        startTimeText: earliest !== undefined ? formatClockSec(earliest) : c.startTimeText,
        endTimeText: firstEnd !== undefined ? formatClockSec(firstEnd) : c.endTimeText,
      };
    }),
  };
}

export function movePromotedCommandToWave(
  state: TacticalPlanState,
  cmdId: string,
  targetWaveId: string,
): TacticalPlanState {
  const wave = state.waves.find((w) => w.id === targetWaveId);
  if (!wave || wave.locked) return state;
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.targetTable === 'wave_ledger' && c.status !== 'signed_locked'
        ? { ...c, waveId: targetWaveId }
        : c,
    ),
  };
}

export function removeDraftPromotedCommand(
  state: TacticalPlanState,
  cmdId: string,
): { state: TacticalPlanState; outcome: 'removed' | 'locked' | 'miss' } {
  const list = state.promotedCommands ?? [];
  const target = list.find((c) => c.id === cmdId);
  if (!target) return { state, outcome: 'miss' };
  if (target.targetTable === 'wave_ledger' && target.status === 'signed_locked') {
    return { state, outcome: 'locked' };
  }
  return {
    outcome: 'removed',
    state: {
      ...state,
      promotedCommands: list.filter((c) => c.id !== cmdId),
    },
  };
}

/** 附属指挥命令表：直达激活（保留纯状态单测语义） */
export function dispatchAuxCommand(
  state: TacticalPlanState,
  cmdId: string,
  commDelayMs = 800,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.targetTable === 'aux_command_ledger' && c.status === 'draft_promoted'
        ? { ...c, status: 'active', commDelayMs }
        : c,
    ),
  };
}

/** 附属指挥命令表：下达进入通信传达中，到达后自动转 active */
export function requestDispatchAuxCommand(
  state: TacticalPlanState,
  cmdId: string,
  commDelayMs = 450,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.targetTable === 'aux_command_ledger' && c.status === 'draft_promoted'
        ? { ...c, status: 'in_transit', commDelayMs }
        : c,
    ),
  };
}

export function finalizeAuxDispatchCommand(state: TacticalPlanState, cmdId: string): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.targetTable === 'aux_command_ledger' && c.status === 'in_transit'
        ? { ...c, status: 'active' }
        : c,
    ),
  };
}

/** 附属指挥命令表：随时撤销（立即标为撤除传达中 revoking；完结后转 revoked） */
export function requestRevokeAuxCommand(state: TacticalPlanState, cmdId: string): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId || c.targetTable !== 'aux_command_ledger') return c;
      if (c.status === 'draft_promoted') return { ...c, status: 'revoked' };
      if (c.status === 'in_transit' || c.status === 'active') return { ...c, status: 'revoking' };
      return c;
    }),
  };
}

export function finalizeRevokeAuxCommand(state: TacticalPlanState, cmdId: string): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.targetTable === 'aux_command_ledger' && c.status === 'revoking'
        ? { ...c, status: 'revoked' }
        : c,
    ),
  };
}
