// GenTactix V2 frontend · CAD 交点切分选区、原位转正/原地编辑图例、严格两实例拉电缆与附属表延迟闭环 Hook

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EMPTY_DRAFT_SELECTION,
  extractSplittableDraftParts,
  hitTestDraftPart,
  type DraftSelectablePart,
  type DraftSelectionState,
} from '../drawing/cadIntersectionSplit';
import {
  directiveLabel,
  type DirectiveOptionMeta,
} from '../drawing/commandDirectiveTypes';
import { resolveSnapInstanceAt } from '../drawing/instanceSnap';
import type { GroundObject, UnitState, Vec2 } from '../engine/types';
import type { MapViewMode } from '../render/canvasLayers';
import type { TacticalDirectiveViewportBridge } from '../render/viewportTypes';
import {
  attachUnitToPromotedCommand,
  removeDraftPromotedCommand,
  revertPromotedCommandToDraft,
  updateExistingPromotedCommand,
  type TacticalGraphic,
  type TacticalPlanState,
} from '../store/tacticalPlanStore';
import {
  applyPromoteSelectionToState,
  buildCableLinkCommandState,
  buildPromotedCommandMutators,
  computePickToleranceM,
  isDraftSelectionStillValid,
  resolveDropUnitTarget,
  resolveMapPickResult,
  useAuxCommDelayTimers,
  useTimedSelectionNotice,
} from './promotedDirectiveHelpers';

export interface UsePromotedDirectivesParams {
  mapViewMode: MapViewMode;
  tacticalPlan: TacticalPlanState;
  setTacticalPlan: React.Dispatch<React.SetStateAction<TacticalPlanState>>;
  tacticalPlanRef: React.MutableRefObject<TacticalPlanState>;
  unitsRef: React.MutableRefObject<UnitState[]>;
  groundObjectsRef: React.MutableRefObject<GroundObject[]>;
  selectedUnitId: number | null;
  lastMouseClientRef: React.MutableRefObject<{ x: number; y: number }>;
  triggerLockedShake: (id: string) => void;
  onActAuxBackend?: (cmdId: string, action: 'dispatch' | 'revoke', nextPlan?: TacticalPlanState) => void;
}

export function usePromotedDirectives({
  mapViewMode,
  tacticalPlan,
  setTacticalPlan,
  tacticalPlanRef,
  unitsRef,
  groundObjectsRef,
  selectedUnitId,
  lastMouseClientRef,
  triggerLockedShake,
  onActAuxBackend,
}: UsePromotedDirectivesParams) {
  const [draftSelection, setDraftSelection] = useState<DraftSelectionState>(EMPTY_DRAFT_SELECTION);
  const draftSelectionRef = useRef<DraftSelectionState>(EMPTY_DRAFT_SELECTION);
  draftSelectionRef.current = draftSelection;

  const [editingCommandId, setEditingCommandId] = useState<string | null>(null);
  const editingCommandIdRef = useRef<string | null>(null);
  editingCommandIdRef.current = editingCommandId;

  const [menuDefaultUnitIds, setMenuDefaultUnitIds] = useState<number[]>([]);
  const [directiveMenuOpen, setDirectiveMenuOpen] = useState(false);
  const directiveMenuOpenRef = useRef(false);
  directiveMenuOpenRef.current = directiveMenuOpen;
  const [directiveMenuPos, setDirectiveMenuPos] = useState<{ x: number; y: number }>({ x: 320, y: 240 });

  const [cablePickOrigin, setCablePickOrigin] = useState<{
    instanceId: string;
    label: string;
    pos: Vec2;
  } | null>(null);
  const cablePickOriginRef = useRef(cablePickOrigin);
  cablePickOriginRef.current = cablePickOrigin;

  const [highlightedCommandId, setHighlightedCommandId] = useState<string | null>(null);
  const { selectionNotice, setSelectionNotice, flashNotice } = useTimedSelectionNotice();

  const hoveredPartRef = useRef<DraftSelectablePart | null>(null);
  const partsCacheRef = useRef<{
    graphics: TacticalGraphic[];
    parts: ReturnType<typeof extractSplittableDraftParts>;
  } | null>(null);

  useAuxCommDelayTimers(tacticalPlan.promotedCommands, setTacticalPlan);

  const getCachedParts = useCallback((graphics: TacticalGraphic[]) => {
    if (partsCacheRef.current && partsCacheRef.current.graphics === graphics) {
      return partsCacheRef.current.parts;
    }
    const parts = extractSplittableDraftParts(graphics);
    partsCacheRef.current = { graphics, parts };
    return parts;
  }, []);

  const clearSelectionAndMenu = useCallback(() => {
    setDraftSelection(EMPTY_DRAFT_SELECTION);
    draftSelectionRef.current = EMPTY_DRAFT_SELECTION;
    setEditingCommandId(null);
    editingCommandIdRef.current = null;
    setDirectiveMenuOpen(false);
    directiveMenuOpenRef.current = false;
    setCablePickOrigin(null);
    cablePickOriginRef.current = null;
  }, []);

  useEffect(() => {
    if (mapViewMode !== 'tactical') {
      clearSelectionAndMenu();
      setHighlightedCommandId(null);
    }
  }, [clearSelectionAndMenu, mapViewMode]);

  useEffect(() => {
    const sel = draftSelectionRef.current;
    if (sel.category !== 'none') {
      const parts = getCachedParts(tacticalPlan.graphics);
      if (!isDraftSelectionStillValid(sel, parts)) {
        clearSelectionAndMenu();
      }
    }
    const editId = editingCommandIdRef.current;
    if (editId) {
      const cur = (tacticalPlan.promotedCommands ?? []).find((c) => c.id === editId);
      if (!cur || cur.status === 'signed_locked' || cur.status === 'revoked') {
        setEditingCommandId(null);
        editingCommandIdRef.current = null;
        setDirectiveMenuOpen(false);
        directiveMenuOpenRef.current = false;
      }
    }
  }, [clearSelectionAndMenu, getCachedParts, tacticalPlan.graphics, tacticalPlan.promotedCommands]);

  const onHoverWorld = useCallback(
    (worldPos: Vec2 | undefined, worldPerPx?: number): DraftSelectablePart | null => {
      if (!worldPos) {
        hoveredPartRef.current = null;
        return null;
      }
      const parts = getCachedParts(tacticalPlanRef.current.graphics);
      const hit = hitTestDraftPart(parts, worldPos, computePickToleranceM(worldPerPx));
      hoveredPartRef.current = hit;
      return hit;
    },
    [getCachedParts, tacticalPlanRef],
  );

  const onPickDraftOrCommand = useCallback(
    (worldPos: Vec2, _clientPt: { x: number; y: number }, worldPerPx?: number): boolean => {
      if (directiveMenuOpenRef.current) {
        setDirectiveMenuOpen(false);
        directiveMenuOpenRef.current = false;
      }
      const plan = tacticalPlanRef.current;
      const parts = getCachedParts(plan.graphics);
      const res = resolveMapPickResult({
        worldPos,
        plan,
        parts,
        currentSelection: draftSelectionRef.current,
        cableOrigin: cablePickOriginRef.current,
        units: unitsRef.current,
        groundObjects: groundObjectsRef.current,
        pickToleranceM: computePickToleranceM(worldPerPx),
      });

      switch (res.kind) {
        case 'cable_rejected':
          flashNotice('目标点无合法实例：请点击另一处己方单位、阵地设施或待建工程实例（Esc 取消）');
          return true;
        case 'cable_linked': {
          let createdId: string | null = null;
          setTacticalPlan((prev) => {
            const p = buildCableLinkCommandState(
              prev,
              res.originPos,
              res.targetPos,
              res.originId,
              res.targetId,
              selectedUnitId ? [selectedUnitId] : [],
            );
            createdId = p.createdId;
            return p.state;
          });
          clearSelectionAndMenu();
          if (createdId) setHighlightedCommandId(createdId);
          flashNotice(`已生成「${res.originLabel} ↔ ${res.targetLabel}」拉电缆命令并入附属指挥命令表`);
          return true;
        }
        case 'cmd_locked':
        case 'cmd_edit':
          setDraftSelection(EMPTY_DRAFT_SELECTION);
          draftSelectionRef.current = EMPTY_DRAFT_SELECTION;
          setHighlightedCommandId(res.cmdId);
          if (res.kind === 'cmd_locked') {
            setEditingCommandId(null);
            editingCommandIdRef.current = null;
            flashNotice('该指挥图例已锁死或已撤除，仅高亮查看');
          } else {
            setEditingCommandId(res.cmdId);
            editingCommandIdRef.current = res.cmdId;
            setSelectionNotice(null);
          }
          return true;
        case 'draft_rejected':
          flashNotice(res.reason);
          return true;
        case 'draft_selected':
          setEditingCommandId(null);
          editingCommandIdRef.current = null;
          setDraftSelection(res.selection);
          draftSelectionRef.current = res.selection;
          setMenuDefaultUnitIds(selectedUnitId ? [selectedUnitId] : []);
          setSelectionNotice(null);
          return true;
        case 'miss':
          setEditingCommandId(null);
          editingCommandIdRef.current = null;
          if (draftSelectionRef.current.category !== 'none') {
            setDraftSelection(EMPTY_DRAFT_SELECTION);
            draftSelectionRef.current = EMPTY_DRAFT_SELECTION;
          }
          setHighlightedCommandId(null);
          return false;
      }
    },
    [clearSelectionAndMenu, flashNotice, getCachedParts, groundObjectsRef, selectedUnitId, setTacticalPlan, tacticalPlanRef, unitsRef],
  );

  const openDirectiveMenuAt = useCallback((clientPt: { x: number; y: number }): boolean => {
    if (draftSelectionRef.current.category === 'none' && editingCommandIdRef.current === null) {
      return false;
    }
    setDirectiveMenuPos({ ...clientPt });
    setDirectiveMenuOpen(true);
    directiveMenuOpenRef.current = true;
    return true;
  }, []);

  const openDirectiveMenuNearCursor = useCallback((): boolean => {
    return openDirectiveMenuAt(lastMouseClientRef.current);
  }, [lastMouseClientRef, openDirectiveMenuAt]);

  const handleSelectDirectiveOption = useCallback(
    (opt: DirectiveOptionMeta, unitIdsPatch?: number[], waveIdPatch?: string) => {
      const plan = tacticalPlanRef.current;
      const editId = editingCommandIdRef.current;
      const sel = draftSelectionRef.current;
      const resolvedUnits = unitIdsPatch ?? menuDefaultUnitIds;

      if (opt.kind === 'lay_cable') {
        const editCmd = editId ? (plan.promotedCommands ?? []).find((c) => c.id === editId) : undefined;
        const originPt = editCmd?.points[0] ?? sel.point?.pos;
        if (!originPt) return;
        const snapA = resolveSnapInstanceAt(
          originPt,
          unitsRef.current,
          groundObjectsRef.current,
          plan.promotedCommands ?? [],
          24,
        );
        if (!snapA) {
          flashNotice('拉电缆起点必须位于己方单位、阵地设施或待建工程实例上');
          return;
        }
        setCablePickOrigin({ instanceId: snapA.id, label: snapA.label, pos: { ...snapA.pos } });
        cablePickOriginRef.current = { instanceId: snapA.id, label: snapA.label, pos: { ...snapA.pos } };
        setDirectiveMenuOpen(false);
        directiveMenuOpenRef.current = false;
        flashNotice(`已锁定电缆起点「${snapA.label}」，请再点击目标实例 B`);
        return;
      }

      if (editId) {
        setTacticalPlan((prev) =>
          updateExistingPromotedCommand(prev, editId, {
            directiveKind: opt.kind,
            targetTable: opt.targetTable,
            buildInstanceTemplate: opt.buildTemplate,
            weaponClass: opt.weaponClass,
            unitIds: resolvedUnits,
            waveId: waveIdPatch,
          }),
        );
        setDirectiveMenuOpen(false);
        directiveMenuOpenRef.current = false;
        setEditingCommandId(null);
        editingCommandIdRef.current = null;
        setHighlightedCommandId(editId);
        flashNotice(`已原地更新「${directiveLabel(opt.kind, opt.buildTemplate, opt.weaponClass)}」`);
        return;
      }

      if (sel.category === 'none') return;
      const parts = getCachedParts(plan.graphics);
      let createdId: string | null = null;

      setTacticalPlan((prev) => {
        const res = applyPromoteSelectionToState(prev, sel, parts, opt, resolvedUnits, waveIdPatch);
        createdId = res.createdId;
        return res.state;
      });

      clearSelectionAndMenu();
      if (createdId) setHighlightedCommandId(createdId);
      flashNotice(
        `已转正为「${directiveLabel(opt.kind, opt.buildTemplate, opt.weaponClass)}」并裁离草稿，记入${
          opt.targetTable === 'wave_ledger' ? '波次协调表' : '附属指挥命令表'
        }`,
      );
    },
    [
      clearSelectionAndMenu,
      flashNotice,
      getCachedParts,
      groundObjectsRef,
      menuDefaultUnitIds,
      setTacticalPlan,
      tacticalPlanRef,
      unitsRef,
    ],
  );

  const handleRevertCommandToDraft = useCallback(
    (cmdId: string) => {
      const res = revertPromotedCommandToDraft(tacticalPlanRef.current, cmdId);
      if (res.outcome === 'locked') {
        triggerLockedShake(cmdId);
        return;
      }
      if (res.outcome === 'reverted') {
        setTacticalPlan(res.state);
        clearSelectionAndMenu();
        setHighlightedCommandId(null);
        flashNotice('已将该指令退回普通草稿层');
      }
    },
    [clearSelectionAndMenu, flashNotice, setTacticalPlan, tacticalPlanRef, triggerLockedShake],
  );

  const tryDropUnitOnDraftOrCommand = useCallback(
    (unitId: number, worldPt: Vec2, clientPt: { x: number; y: number }): boolean => {
      const plan = tacticalPlanRef.current;
      const res = resolveDropUnitTarget(worldPt, plan, getCachedParts(plan.graphics));
      if (res.kind === 'cmd_locked') {
        triggerLockedShake(res.cmdId);
        flashNotice('该波次已签发锁死，禁止挂接部队');
        return true;
      }
      if (res.kind === 'cmd_attach') {
        setTacticalPlan((prev) => attachUnitToPromotedCommand(prev, res.cmdId, unitId));
        setHighlightedCommandId(res.cmdId);
        flashNotice('已挂入单位轨道（默认放在时间线开头）');
        return true;
      }
      if (res.kind === 'draft_open_menu') {
        setDraftSelection(res.selection);
        draftSelectionRef.current = res.selection;
        setEditingCommandId(null);
        editingCommandIdRef.current = null;
        setMenuDefaultUnitIds([unitId]);
        openDirectiveMenuAt(clientPt);
        return true;
      }
      return false;
    },
    [flashNotice, getCachedParts, openDirectiveMenuAt, setTacticalPlan, tacticalPlanRef, triggerLockedShake],
  );

  const tryHandlePromotedEscape = useCallback((): boolean => {
    if (directiveMenuOpenRef.current) {
      setDirectiveMenuOpen(false);
      directiveMenuOpenRef.current = false;
      return true;
    }
    if (cablePickOriginRef.current) {
      setCablePickOrigin(null);
      cablePickOriginRef.current = null;
      return true;
    }
    if (editingCommandIdRef.current !== null || draftSelectionRef.current.category !== 'none') {
      setEditingCommandId(null);
      editingCommandIdRef.current = null;
      setDraftSelection(EMPTY_DRAFT_SELECTION);
      draftSelectionRef.current = EMPTY_DRAFT_SELECTION;
      return true;
    }
    return false;
  }, []);

  const tryHandlePromoteHotkey = useCallback(
    (ev: KeyboardEvent): boolean => {
      const noMod = !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
      if (!noMod) return false;
      if (ev.code === 'KeyF' || ev.key === 'f' || ev.key === 'F') {
        if (directiveMenuOpenRef.current) {
          ev.preventDefault();
          setDirectiveMenuOpen(false);
          directiveMenuOpenRef.current = false;
          return true;
        }
        if (draftSelectionRef.current.category !== 'none' || editingCommandIdRef.current !== null) {
          ev.preventDefault();
          return openDirectiveMenuAt(lastMouseClientRef.current);
        }
      }
      return false;
    },
    [lastMouseClientRef, openDirectiveMenuAt],
  );

  const tryErasePromotedCommand = useCallback(
    (cmdId: string): boolean => {
      const res = removeDraftPromotedCommand(tacticalPlanRef.current, cmdId);
      if (res.outcome === 'locked') {
        triggerLockedShake(cmdId);
        return true;
      }
      if (res.outcome === 'removed') {
        setTacticalPlan(res.state);
        setHighlightedCommandId((cur) => (cur === cmdId ? null : cur));
        return true;
      }
      return false;
    },
    [setTacticalPlan, tacticalPlanRef, triggerLockedShake],
  );

  const directiveViewportBridge: TacticalDirectiveViewportBridge = useMemo(
    () => ({
      highlightedCommandId,
      getSelectionSnapshot: () => draftSelectionRef.current,
      getCableOriginPos: () => cablePickOriginRef.current?.pos ?? null,
      onHoverWorld,
      onPickDraftOrCommand,
      onOpenDirectiveMenu: openDirectiveMenuAt,
    }),
    [highlightedCommandId, onHoverWorld, onPickDraftOrCommand, openDirectiveMenuAt],
  );

  const editingCommand = useMemo(
    () => (editingCommandId ? (tacticalPlan.promotedCommands ?? []).find((c) => c.id === editingCommandId) ?? null : null),
    [editingCommandId, tacticalPlan.promotedCommands],
  );
  const auxActiveCount = useMemo(
    () => (tacticalPlan.promotedCommands ?? []).filter((c) => c.targetTable === 'aux_command_ledger' && c.status !== 'revoked').length,
    [tacticalPlan.promotedCommands],
  );
  const commandMutators = useMemo(
    () => buildPromotedCommandMutators(setTacticalPlan, tacticalPlanRef, onActAuxBackend),
    [onActAuxBackend, setTacticalPlan, tacticalPlanRef],
  );
  return {
    draftSelection, editingCommand, menuDefaultUnitIds, directiveMenuOpen, setDirectiveMenuOpen,
    directiveMenuPos, cablePickOrigin, highlightedCommandId, setHighlightedCommandId, selectionNotice,
    auxActiveCount, directiveViewportBridge, clearSelectionAndMenu, openDirectiveMenuAt,
    openDirectiveMenuNearCursor, handleSelectDirectiveOption, handleRevertCommandToDraft,
    tryDropUnitOnDraftOrCommand, tryHandlePromotedEscape, tryHandlePromoteHotkey, tryErasePromotedCommand,
    ...commandMutators,
  };
}
