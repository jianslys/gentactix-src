// GenTactix V2 frontend · 已转正指挥图例与双表（PR 多轨波次表 + 附属指挥命令表）纯状态归约器

import {
  cropPromotedPartFromGraphics,
  restoreCommandToDraftGraphic,
  type DraftSelectionState,
} from '../drawing/cadIntersectionSplit';
import type { PlanarAreaLike, PlanarSegment } from '../drawing/cadPlanarFaces';
import type { TacticalPlanState } from '../drawing/cadTypes';
import {
  DEFAULT_DAY_START_SEC,
  defaultDoctrineForKind,
  formatClockSec,
  parseClockSec,
  type AnyDirectiveKind,
  type BuildInstanceTemplate,
  type CombatDoctrine,
  type PromotedCommandGraphic,
  type PromotedGeometryKind,
  type UnitClipSchedule,
} from '../drawing/commandDirectiveTypes';
import type { Vec2 } from '../engine/types';
import { makeDefaultClip, waveStartSecForCommand } from './promotedScheduleAndAux';

export * from './promotedScheduleAndAux';

function resolveEditableWave(
  state: TacticalPlanState,
  preferredWaveId?: string,
): { state: TacticalPlanState; waveId: string; waveStartSec: number } {
  const preferred = preferredWaveId
    ? state.waves.find((w) => w.id === preferredWaveId && !w.locked)
    : undefined;
  if (preferred) {
    return {
      state,
      waveId: preferred.id,
      waveStartSec: parseClockSec(preferred.startTimeText, DEFAULT_DAY_START_SEC),
    };
  }
  const openWaves = state.waves.filter((w) => !w.locked);
  const focusedOpen =
    state.focusedWaveId !== 'all' ? openWaves.find((w) => w.id === state.focusedWaveId) : undefined;
  if (focusedOpen) {
    return {
      state,
      waveId: focusedOpen.id,
      waveStartSec: parseClockSec(focusedOpen.startTimeText, DEFAULT_DAY_START_SEC),
    };
  }
  if (openWaves.length > 0) {
    const last = openWaves[openWaves.length - 1]!;
    return {
      state,
      waveId: last.id,
      waveStartSec: parseClockSec(last.startTimeText, DEFAULT_DAY_START_SEC),
    };
  }

  const idx = state.nextWaveSeq;
  const nextWave = {
    id: `wave-${idx}`,
    index: idx,
    startTimeText: '06:30:00',
    endTimeText: '06:40:00',
    locked: false,
  };
  return {
    waveId: nextWave.id,
    waveStartSec: DEFAULT_DAY_START_SEC,
    state: {
      ...state,
      nextWaveSeq: idx + 1,
      waves: [...state.waves, nextWave],
    },
  };
}

/** 将选中局部几何原地转正为制式指挥图例：真正裁掉原草稿选中部分，未选其余截段原样保留 */
export function promoteDraftSelectionToCommand(
  state: TacticalPlanState,
  params: {
    geometryKind: PromotedGeometryKind;
    points: Vec2[];
    sourceDraftIds?: string[];
    cableInstanceIds?: [string, string];
    directiveKind: AnyDirectiveKind;
    targetTable: 'wave_ledger' | 'aux_command_ledger';
    buildInstanceTemplate?: BuildInstanceTemplate;
    weaponClass?: 'light' | 'heavy';
    defaultUnitIds?: number[];
    preferredWaveId?: string;
    selectionToCrop?: DraftSelectionState;
    allSplitSegments?: PlanarSegment[];
    allAreas?: PlanarAreaLike[];
  },
): { state: TacticalPlanState; created: PromotedCommandGraphic } {
  let working = state;
  let waveId: string | undefined;
  let waveStartSec = DEFAULT_DAY_START_SEC;

  if (params.targetTable === 'wave_ledger') {
    const ensured = resolveEditableWave(working, params.preferredWaveId);
    working = ensured.state;
    waveId = ensured.waveId;
    waveStartSec = ensured.waveStartSec;
  }

  if (params.selectionToCrop && params.selectionToCrop.category !== 'none') {
    const cropped = cropPromotedPartFromGraphics(
      working.graphics,
      working.nextGraphicSeq,
      params.allSplitSegments ?? [],
      params.allAreas ?? [],
      params.selectionToCrop,
    );
    working = {
      ...working,
      graphics: cropped.graphics,
      nextGraphicSeq: cropped.nextGraphicSeq,
    };
  }

  const unitIds = Array.from(new Set(params.defaultUnitIds ?? []));
  const unitSchedules: Record<number, UnitClipSchedule> = {};
  for (const uid of unitIds) {
    unitSchedules[uid] = makeDefaultClip(waveStartSec, params.directiveKind, params.weaponClass);
  }
  const isLightFire = params.directiveKind === 'fire' && params.weaponClass !== 'heavy';

  const nextSeq = working.nextCommandSeq ?? 1;
  const created: PromotedCommandGraphic = {
    id: `pcmd-${nextSeq}`,
    targetTable: params.targetTable,
    geometryKind: params.geometryKind,
    points: params.points.map((p) => ({ ...p })),
    sourceDraftIds: params.sourceDraftIds ? [...params.sourceDraftIds] : undefined,
    cableInstanceIds: params.cableInstanceIds ? [...params.cableInstanceIds] : undefined,
    frontSide: params.geometryKind === 'polyline' ? 1 : undefined,
    directiveKind: params.directiveKind,
    buildInstanceTemplate: params.buildInstanceTemplate,
    weaponClass: params.weaponClass,
    heavyFireRounds: params.weaponClass === 'heavy' ? 3 : undefined,
    unitIds,
    unitSchedules,
    doctrine: defaultDoctrineForKind(params.directiveKind),
    waveId,
    startTimeText: params.targetTable === 'wave_ledger' ? formatClockSec(waveStartSec) : '',
    endTimeText: isLightFire ? formatClockSec(Math.min(86399, waveStartSec + 64)) : '',
    status: 'draft_promoted',
  };

  return {
    created,
    state: {
      ...working,
      nextCommandSeq: nextSeq + 1,
      promotedCommands: [...(working.promotedCommands ?? []), created],
    },
  };
}

/** 原地编辑已有未签发图例属性（绝不重复新增记录） */
export function updateExistingPromotedCommand(
  state: TacticalPlanState,
  cmdId: string,
  patch: {
    directiveKind: AnyDirectiveKind;
    targetTable: 'wave_ledger' | 'aux_command_ledger';
    buildInstanceTemplate?: BuildInstanceTemplate;
    weaponClass?: 'light' | 'heavy';
    unitIds: number[];
    waveId?: string;
  },
): TacticalPlanState {
  const existing = (state.promotedCommands ?? []).find((c) => c.id === cmdId);
  if (!existing || existing.status === 'signed_locked' || existing.status === 'revoked') {
    return state;
  }

  let working = state;
  let nextWaveId: string | undefined;
  let waveStartSec = DEFAULT_DAY_START_SEC;

  if (patch.targetTable === 'wave_ledger') {
    const preferred = patch.waveId ?? existing.waveId;
    const ensured = resolveEditableWave(working, preferred);
    working = ensured.state;
    nextWaveId = ensured.waveId;
    waveStartSec = ensured.waveStartSec;
  }

  const nextUnits = Array.from(new Set(patch.unitIds));
  const nextSchedules: Record<number, UnitClipSchedule> = {};
  for (const uid of nextUnits) {
    const prevSched = existing.unitSchedules?.[uid];
    if (prevSched) {
      nextSchedules[uid] =
        patch.directiveKind === 'fire' && patch.weaponClass !== 'heavy'
          ? {
              startSec: prevSched.startSec,
              endSec: prevSched.endSec ?? Math.min(86399, prevSched.startSec + 64),
            }
          : { startSec: prevSched.startSec, endSec: undefined };
    } else {
      nextSchedules[uid] = makeDefaultClip(waveStartSec, patch.directiveKind, patch.weaponClass);
    }
  }

  const kindChanged =
    patch.directiveKind !== existing.directiveKind ||
    patch.weaponClass !== existing.weaponClass ||
    patch.buildInstanceTemplate !== existing.buildInstanceTemplate;

  return {
    ...working,
    promotedCommands: (working.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId) return c;
      return {
        ...c,
        targetTable: patch.targetTable,
        directiveKind: patch.directiveKind,
        buildInstanceTemplate: patch.buildInstanceTemplate,
        weaponClass: patch.weaponClass,
        heavyFireRounds:
          patch.directiveKind === 'fire' && patch.weaponClass === 'heavy'
            ? (c.heavyFireRounds ?? 3)
            : undefined,
        unitIds: nextUnits,
        unitSchedules: nextSchedules,
        waveId: nextWaveId,
        doctrine: kindChanged ? defaultDoctrineForKind(patch.directiveKind) : c.doctrine,
      };
    }),
  };
}

/** 将未签发图例退回普通草稿层 */
export function revertPromotedCommandToDraft(
  state: TacticalPlanState,
  cmdId: string,
): { state: TacticalPlanState; outcome: 'reverted' | 'locked' | 'miss' } {
  const list = state.promotedCommands ?? [];
  const target = list.find((c) => c.id === cmdId);
  if (!target) return { state, outcome: 'miss' };
  if (target.status === 'signed_locked' || target.status === 'revoked') {
    return { state, outcome: 'locked' };
  }
  const restored = restoreCommandToDraftGraphic(target, state.nextGraphicSeq);
  return {
    outcome: 'reverted',
    state: {
      ...state,
      nextGraphicSeq: restored ? state.nextGraphicSeq + 1 : state.nextGraphicSeq,
      graphics: restored ? [...state.graphics, restored] : state.graphics,
      promotedCommands: list.filter((c) => c.id !== cmdId),
    },
  };
}

/** 拖 P1 单位名牌挂入未签发指令：挂上该部队并将时间块默认置于该波次时间线开头 */
export function attachUnitToPromotedCommand(
  state: TacticalPlanState,
  cmdId: string,
  unitId: number,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId || c.status === 'signed_locked' || c.status === 'revoked') return c;
      const baseSec = waveStartSecForCommand(state, c.waveId);
      const nextUnits = c.unitIds.includes(unitId) ? c.unitIds : [...c.unitIds, unitId];
      const existingSched = c.unitSchedules?.[unitId];
      const nextSchedules: Record<number, UnitClipSchedule> = {
        ...(c.unitSchedules ?? {}),
        [unitId]: existingSched ?? makeDefaultClip(baseSec, c.directiveKind, c.weaponClass),
      };
      return {
        ...c,
        unitIds: nextUnits,
        unitSchedules: nextSchedules,
      };
    }),
  };
}

export function flipCommandFrontSide(state: TacticalPlanState, cmdId: string): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.status !== 'signed_locked' && c.geometryKind === 'polyline'
        ? { ...c, frontSide: c.frontSide === -1 ? 1 : -1 }
        : c,
    ),
  };
}

export function toggleCommandUnitId(
  state: TacticalPlanState,
  cmdId: string,
  unitId: number,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) => {
      if (c.id !== cmdId || c.status === 'signed_locked' || c.status === 'revoked') return c;
      const has = c.unitIds.includes(unitId);
      const next = has ? c.unitIds.filter((id) => id !== unitId) : [...c.unitIds, unitId];
      const nextSchedules: Record<number, UnitClipSchedule> = { ...(c.unitSchedules ?? {}) };
      if (has) {
        delete nextSchedules[unitId];
      } else if (!nextSchedules[unitId]) {
        const baseSec = waveStartSecForCommand(state, c.waveId);
        nextSchedules[unitId] = makeDefaultClip(baseSec, c.directiveKind, c.weaponClass);
      }
      return { ...c, unitIds: next, unitSchedules: nextSchedules };
    }),
  };
}

export function updateCommandDoctrine(
  state: TacticalPlanState,
  cmdId: string,
  patch: Partial<CombatDoctrine>,
): TacticalPlanState {
  return {
    ...state,
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.id === cmdId && c.status !== 'signed_locked' && c.status !== 'revoked'
        ? { ...c, doctrine: { ...c.doctrine, ...patch } }
        : c,
    ),
  };
}
