// GenTactix V2 frontend · CAD 指挥图例附属表定时流转 & 选区/转正纯动作归约辅助函数

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  EMPTY_DRAFT_SELECTION,
  buildOrderedPolylinePoints,
  hitTestDraftPart,
  toggleSelectDraftPart,
  type DraftSelectionState,
  type extractSplittableDraftParts,
} from '../drawing/cadIntersectionSplit';
import type { CombatDoctrine, DirectiveOptionMeta, PromotedCommandGraphic } from '../drawing/commandDirectiveTypes';
import { resolveSnapInstanceAt } from '../drawing/instanceSnap';
import type { GroundObject, UnitState, Vec2 } from '../engine/types';
import { hitTestPromotedCommand } from '../render/commandLegendRenderer';
import {
  attachUnitToPromotedCommand,
  finalizeAuxDispatchCommand,
  finalizeRevokeAuxCommand,
  flipCommandFrontSide,
  movePromotedCommandToWave,
  moveUnitClipSchedule,
  promoteDraftSelectionToCommand,
  requestDispatchAuxCommand,
  requestRevokeAuxCommand,
  toggleCommandUnitId,
  updateCommandDoctrine,
  updateCommandSchedule,
  updateMasterTimes,
  type TacticalPlanState,
} from '../store/tacticalPlanStore';

/** 附属指挥命令表自动流转定时器 Hook：in_transit -> active，revoking -> revoked */
export function useAuxCommDelayTimers(
  promotedCommands: TacticalPlanState['promotedCommands'],
  setTacticalPlan: React.Dispatch<React.SetStateAction<TacticalPlanState>>,
): void {
  const auxTimersRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    return () => {
      for (const timer of auxTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      auxTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    const list = promotedCommands ?? [];
    const pendingKeys = new Set<string>();
    for (const cmd of list) {
      if (cmd.targetTable !== 'aux_command_ledger') continue;
      if (cmd.status !== 'in_transit' && cmd.status !== 'revoking') continue;
      const key = `${cmd.id}:${cmd.status}`;
      pendingKeys.add(key);
      if (!auxTimersRef.current.has(key)) {
        const delayMs = Math.max(120, Math.min(2000, cmd.commDelayMs ?? 450));
        const expectedStatus = cmd.status;
        const timer = window.setTimeout(() => {
          auxTimersRef.current.delete(key);
          setTacticalPlan((prev) =>
            expectedStatus === 'in_transit'
              ? finalizeAuxDispatchCommand(prev, cmd.id)
              : finalizeRevokeAuxCommand(prev, cmd.id),
          );
        }, delayMs);
        auxTimersRef.current.set(key, timer);
      }
    }
    for (const [key, timer] of auxTimersRef.current.entries()) {
      if (!pendingKeys.has(key)) {
        window.clearTimeout(timer);
        auxTimersRef.current.delete(key);
      }
    }
  }, [promotedCommands, setTacticalPlan]);
}

/** 根据草稿选区执行转正并裁离原草稿局部 */
export function applyPromoteSelectionToState(
  prev: TacticalPlanState,
  sel: DraftSelectionState,
  parts: ReturnType<typeof extractSplittableDraftParts>,
  opt: DirectiveOptionMeta,
  resolvedUnits: number[],
  waveIdPatch?: string,
): { state: TacticalPlanState; createdId: string | null } {
  if (sel.category === 'line' && sel.segments.length > 0) {
    const pts = buildOrderedPolylinePoints(sel.segments);
    const res = promoteDraftSelectionToCommand(prev, {
      geometryKind: 'polyline',
      points: pts,
      sourceDraftIds: sel.segments.map((s) => s.id),
      directiveKind: opt.kind,
      targetTable: opt.targetTable,
      defaultUnitIds: resolvedUnits,
      preferredWaveId: waveIdPatch,
      selectionToCrop: sel,
      allSplitSegments: parts.atomicSegments,
      allAreas: parts.areas,
    });
    return { state: res.state, createdId: res.created.id };
  }
  if (sel.category === 'point' && sel.point) {
    const res = promoteDraftSelectionToCommand(prev, {
      geometryKind: 'point',
      points: [{ ...sel.point.pos }],
      sourceDraftIds: [sel.point.id],
      directiveKind: opt.kind,
      targetTable: opt.targetTable,
      buildInstanceTemplate: opt.buildTemplate,
      weaponClass: opt.weaponClass,
      defaultUnitIds: resolvedUnits,
      preferredWaveId: waveIdPatch,
      selectionToCrop: sel,
      allSplitSegments: parts.atomicSegments,
      allAreas: parts.areas,
    });
    return { state: res.state, createdId: res.created.id };
  }
  if (sel.category === 'area' && sel.area) {
    const res = promoteDraftSelectionToCommand(prev, {
      geometryKind: 'polygon',
      points: sel.area.points.map((p) => ({ ...p })),
      sourceDraftIds: [sel.area.id],
      directiveKind: opt.kind,
      targetTable: opt.targetTable,
      defaultUnitIds: resolvedUnits,
      preferredWaveId: waveIdPatch,
      selectionToCrop: sel,
      allSplitSegments: parts.atomicSegments,
      allAreas: parts.areas,
    });
    return { state: res.state, createdId: res.created.id };
  }
  return { state: prev, createdId: null };
}

export type PickResolution =
  | { kind: 'cable_linked'; originLabel: string; targetLabel: string; originPos: Vec2; targetPos: Vec2; originId: string; targetId: string }
  | { kind: 'cable_rejected' }
  | { kind: 'cmd_locked'; cmdId: string }
  | { kind: 'cmd_edit'; cmdId: string }
  | { kind: 'draft_rejected'; reason: string }
  | { kind: 'draft_selected'; selection: DraftSelectionState }
  | { kind: 'miss' };

/** 屏幕容差换算：保证无论缩放倍率如何，拾取容差始终落在 5m..13m 精确鼠标区 */
export function computePickToleranceM(worldPerPx?: number, basePx = 11): number {
  const mPerPx = worldPerPx && Number.isFinite(worldPerPx) ? worldPerPx : 0.8;
  return Math.max(5, Math.min(13, mPerPx * basePx));
}

/** 校验草稿选区中的所有局部 ID 在最新草稿切分中依然有效（擦除或切笔后自动淘汰失效选区） */
export function isDraftSelectionStillValid(
  sel: DraftSelectionState,
  parts: ReturnType<typeof extractSplittableDraftParts>,
): boolean {
  if (sel.category === 'none') return true;
  if (sel.category === 'line') {
    if (sel.segments.length === 0) return false;
    const validIds = new Set(parts.segments.map((s) => s.id));
    return sel.segments.every((s) => validIds.has(s.id));
  }
  if (sel.category === 'point') {
    if (!sel.point) return false;
    return parts.points.some((p) => p.id === sel.point!.id);
  }
  if (sel.category === 'area') {
    if (!sel.area) return false;
    return parts.areas.some((a) => a.id === sel.area!.id);
  }
  return false;
}

/** 纯几何拾取仲裁：电缆目标实例 > 已转正图例 > 真正手绘草稿局部（绝不捏造单位点草稿） */
export function resolveMapPickResult(params: {
  worldPos: Vec2;
  plan: TacticalPlanState;
  parts: ReturnType<typeof extractSplittableDraftParts>;
  currentSelection: DraftSelectionState;
  cableOrigin: { instanceId: string; label: string; pos: Vec2 } | null;
  units: UnitState[];
  groundObjects: GroundObject[];
  pickToleranceM?: number;
}): PickResolution {
  const { worldPos, plan, parts, currentSelection, cableOrigin, units, groundObjects, pickToleranceM = 11 } = params;

  if (cableOrigin) {
    const snapB = resolveSnapInstanceAt(worldPos, units, groundObjects, plan.promotedCommands ?? [], 24);
    if (!snapB || snapB.id === cableOrigin.instanceId) {
      return { kind: 'cable_rejected' };
    }
    return {
      kind: 'cable_linked',
      originLabel: cableOrigin.label,
      targetLabel: snapB.label,
      originPos: { ...cableOrigin.pos },
      targetPos: { ...snapB.pos },
      originId: cableOrigin.instanceId,
      targetId: snapB.id,
    };
  }

  const cmdHit: PromotedCommandGraphic | null = hitTestPromotedCommand(
    plan.promotedCommands ?? [],
    worldPos,
    Math.max(12, pickToleranceM * 1.25),
  );
  if (cmdHit) {
    if (cmdHit.status === 'signed_locked' || cmdHit.status === 'revoked') {
      return { kind: 'cmd_locked', cmdId: cmdHit.id };
    }
    return { kind: 'cmd_edit', cmdId: cmdHit.id };
  }

  const hitPart = hitTestDraftPart(parts, worldPos, pickToleranceM);
  if (hitPart) {
    const nextRes = toggleSelectDraftPart(currentSelection, hitPart);
    if (nextRes.rejectedReason) {
      return { kind: 'draft_rejected', reason: nextRes.rejectedReason };
    }
    return { kind: 'draft_selected', selection: nextRes.selection };
  }

  void EMPTY_DRAFT_SELECTION;
  return { kind: 'miss' };
}

export type DropUnitResolution =
  | { kind: 'cmd_locked'; cmdId: string }
  | { kind: 'cmd_attach'; cmdId: string }
  | { kind: 'draft_open_menu'; selection: DraftSelectionState }
  | { kind: 'miss' };

/** 拖放 P1 单位名牌到地图：命中已转正图例则挂入轨开头；命中草稿则选中并开转正菜单 */
export function resolveDropUnitTarget(
  worldPt: Vec2,
  plan: TacticalPlanState,
  parts: ReturnType<typeof extractSplittableDraftParts>,
): DropUnitResolution {
  const cmdHit = hitTestPromotedCommand(plan.promotedCommands ?? [], worldPt, 24);
  if (cmdHit) {
    if (cmdHit.status === 'signed_locked' || cmdHit.status === 'revoked') {
      return { kind: 'cmd_locked', cmdId: cmdHit.id };
    }
    return { kind: 'cmd_attach', cmdId: cmdHit.id };
  }

  const partHit = hitTestDraftPart(parts, worldPt, 24);
  if (partHit) {
    const selection: DraftSelectionState =
      partHit.kind === 'point_part'
        ? { category: 'point', segments: [], point: partHit, area: null }
        : partHit.kind === 'area_part'
          ? { category: 'area', segments: [], point: null, area: partHit }
          : { category: 'line', segments: [partHit], point: null, area: null };
    return { kind: 'draft_open_menu', selection };
  }
  return { kind: 'miss' };
}

/** 构造已转正指挥图例与波次/附属表的标准状态变更回调组 */
export function buildPromotedCommandMutators(
  setTacticalPlan: React.Dispatch<React.SetStateAction<TacticalPlanState>>,
  tacticalPlanRef: React.MutableRefObject<TacticalPlanState>,
  onActAuxBackend?: (cmdId: string, action: 'dispatch' | 'revoke', nextPlan?: TacticalPlanState) => void,
) {
  return {
    onFlipFrontSide: (id: string) => setTacticalPlan((p) => flipCommandFrontSide(p, id)),
    onToggleUnit: (id: string, uid: number) => setTacticalPlan((p) => toggleCommandUnitId(p, id, uid)),
    onAttachUnitAtStart: (id: string, uid: number) =>
      setTacticalPlan((p) => attachUnitToPromotedCommand(p, id, uid)),
    onUpdateDoctrine: (id: string, patch: Partial<CombatDoctrine>) =>
      setTacticalPlan((p) => updateCommandDoctrine(p, id, patch)),
    onUpdateSchedule: (
      id: string,
      patch: { startTimeText?: string; endTimeText?: string; heavyFireRounds?: number; unitId?: number },
    ) => setTacticalPlan((p) => updateCommandSchedule(p, id, patch)),
    onMoveUnitClip: (
      cmdId: string,
      unitId: number,
      nextStartSec: number,
      nextEndSec: number | undefined,
      soloAltMode: boolean,
    ) => setTacticalPlan((p) => moveUnitClipSchedule(p, cmdId, unitId, nextStartSec, nextEndSec, soloAltMode)),
    onMoveToWave: (id: string, waveId: string) =>
      setTacticalPlan((p) => movePromotedCommandToWave(p, id, waveId)),
    onUpdateMasterTimes: (startTimeText: string, endTimeText: string) =>
      setTacticalPlan((p) => updateMasterTimes(p, startTimeText, endTimeText)),
    onDispatchAux: (id: string) => {
      const next = requestDispatchAuxCommand(tacticalPlanRef.current, id);
      setTacticalPlan(next);
      onActAuxBackend?.(id, 'dispatch', next);
    },
    onRevokeAux: (id: string) => {
      const next = requestRevokeAuxCommand(tacticalPlanRef.current, id);
      setTacticalPlan(next);
      onActAuxBackend?.(id, 'revoke', next);
    },
    onFinalizeRevokeAux: (id: string) => setTacticalPlan((p) => finalizeRevokeAuxCommand(p, id)),
  };
}

/** 顶部临时提示条 Hook（带自动消隐定时器清理） */
export function useTimedSelectionNotice() {
  const [selectionNotice, setSelectionNotice] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setSelectionNotice(msg);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setSelectionNotice(null);
    }, 2600);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return { selectionNotice, setSelectionNotice, flashNotice };
}

/** 从电缆起点+终点实例构建新图例入附属表 */
export function buildCableLinkCommandState(
  prev: TacticalPlanState,
  originPos: Vec2,
  targetPos: Vec2,
  originId: string,
  targetId: string,
  defaultUnitIds: number[],
): { state: TacticalPlanState; createdId: string } {
  const p = promoteDraftSelectionToCommand(prev, {
    geometryKind: 'cable_link',
    points: [originPos, targetPos],
    cableInstanceIds: [originId, targetId],
    directiveKind: 'lay_cable',
    targetTable: 'aux_command_ledger',
    defaultUnitIds,
  });
  return { state: p.state, createdId: p.created.id };
}
