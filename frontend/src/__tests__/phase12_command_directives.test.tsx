// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  EMPTY_DRAFT_SELECTION,
  buildOrderedPolylinePoints,
  extractSplittableDraftParts,
  hitTestDraftPart,
  toggleSelectDraftPart,
} from '../drawing/cadIntersectionSplit';
import {
  AREA_DIRECTIVE_OPTIONS,
  LINE_DIRECTIVE_OPTIONS,
  POINT_DIRECTIVE_OPTIONS,
} from '../drawing/commandDirectiveTypes';
import {
  addNewWave,
  addTacticalGraphic,
  attachUnitToPromotedCommand,
  createInitialTacticalPlanState,
  dispatchAuxCommand,
  finalizeRevokeAuxCommand,
  flipCommandFrontSide,
  moveUnitClipSchedule,
  promoteDraftSelectionToCommand,
  removeDraftPromotedCommand,
  requestRevokeAuxCommand,
  revertPromotedCommandToDraft,
  signAndLockDraftWaves,
  toggleCommandUnitId,
  tryEraseGraphicById,
  updateCommandDoctrine,
  updateCommandSchedule,
  updateExistingPromotedCommand,
} from '../store/tacticalPlanStore';
import { createInitialFieldClipboardState, createSignedWaveReceiptSlip } from '../store/fieldClipboardStore';
import { AuxCommandLedger } from '../ui/AuxCommandLedger';
import { CommandDirectiveMenu } from '../ui/CommandDirectiveMenu';
import { CommandDoctrinePills } from '../ui/CommandDoctrinePills';
import type { UnitState } from '../engine/types';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

const SAMPLE_UNITS: UnitState[] = [
  {
    id: 1,
    name: '红军尖兵1班',
    team: 'red',
    role: 'infantry_squad',
    pos: { x: 100, y: 100 },
    soldiers: 10,
    maxSoldiers: 10,
    ammo: 100,
    maxAmmo: 100,
    suppression: 0,
    workProgress: 0,
    discipline: 'return_fire',
    alive: true,
    activity: { type: 'idle' },
  },
  {
    id: 2,
    name: '红军火力2班',
    team: 'red',
    role: 'heavy_weapon_team',
    pos: { x: 180, y: 120 },
    soldiers: 6,
    maxSoldiers: 6,
    ammo: 100,
    maxAmmo: 100,
    suppression: 0,
    workProgress: 0,
    discipline: 'return_fire',
    alive: true,
    activity: { type: 'idle' },
  },
];

describe('Phase 12 · 指令产生规范、CAD 交点切分、双表分流与作战条令端到端', () => {
  it('1) CAD 十字交叉草稿自动切分为 4 截局部线段与 1 个交点，且严格执行线连通多选 / 隔空拒选 / 点面禁止融合', () => {
    let plan = createInitialTacticalPlanState();
    plan = addTacticalGraphic(plan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 100, y: 200 }, end: { x: 300, y: 200 } },
    }).state;
    plan = addTacticalGraphic(plan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 200, y: 100 }, end: { x: 200, y: 300 } },
    }).state;
    plan = addTacticalGraphic(plan, {
      color: 'blue',
      geometry: { kind: 'line', start: { x: 500, y: 500 }, end: { x: 600, y: 500 } },
    }).state;
    plan = addTacticalGraphic(plan, {
      color: 'yellow',
      geometry: {
        kind: 'polygon',
        filled: true,
        points: [
          { x: 20, y: 20 },
          { x: 80, y: 20 },
          { x: 80, y: 80 },
          { x: 20, y: 80 },
        ],
      },
    }).state;
    plan = addTacticalGraphic(plan, {
      color: 'yellow',
      geometry: {
        kind: 'polygon',
        filled: true,
        points: [
          { x: 320, y: 20 },
          { x: 380, y: 20 },
          { x: 380, y: 80 },
          { x: 320, y: 80 },
        ],
      },
    }).state;

    const parts = extractSplittableDraftParts(plan.graphics);
    const interPt = parts.points.find((p) => p.isIntersection);
    expect(interPt).toBeTruthy();
    expect(interPt!.pos.x).toBeCloseTo(200, 1);
    expect(interPt!.pos.y).toBeCloseTo(200, 1);

    // 十字交叉每条线切成 2 截，共 4 截 + 1 孤立线段 = 至少 5 截（含方框周长则更多）
    const crossSeg1Left = parts.segments.find(
      (s) => Math.abs(s.start.x - 100) < 2 && Math.abs(s.end.x - 200) < 2 && Math.abs(s.start.y - 200) < 2,
    )!;
    const crossSeg2Up = parts.segments.find(
      (s) => Math.abs(s.start.x - 200) < 2 && Math.abs(s.start.y - 100) < 2 && Math.abs(s.end.y - 200) < 2,
    )!;
    const isolatedSeg = parts.segments.find((s) => Math.abs(s.start.x - 500) < 2)!;
    expect(crossSeg1Left).toBeTruthy();
    expect(crossSeg2Up).toBeTruthy();
    expect(isolatedSeg).toBeTruthy();

    // 连通线段允许连续点选串联成折线
    let sel = toggleSelectDraftPart(EMPTY_DRAFT_SELECTION, crossSeg1Left).selection;
    const addConnected = toggleSelectDraftPart(sel, crossSeg2Up);
    expect(addConnected.rejectedReason).toBeUndefined();
    expect(addConnected.selection.segments).toHaveLength(2);
    const baked = buildOrderedPolylinePoints(addConnected.selection.segments);
    expect(baked).toHaveLength(3);

    // 隔空线段强行加选被硬边界拒选
    const rejected = toggleSelectDraftPart(addConnected.selection, isolatedSeg);
    expect(rejected.rejectedReason).toBeTruthy();
    expect(rejected.selection.segments).toHaveLength(2);

    // 点和面严格单选替换、禁止融合（且方框四角绝不产生假交点）
    expect(parts.points).toHaveLength(1);
    const withStandalonePt = addTacticalGraphic(plan, {
      color: 'black',
      geometry: { kind: 'point', pos: { x: 440, y: 120 } },
    }).state;
    const parts2 = extractSplittableDraftParts(withStandalonePt.graphics);
    expect(parts2.points).toHaveLength(2);
    const ptA = parts2.points[0]!;
    const ptB = parts2.points[1]!;
    sel = toggleSelectDraftPart(EMPTY_DRAFT_SELECTION, ptA).selection;
    sel = toggleSelectDraftPart(sel, ptB).selection;
    expect(sel.category).toBe('point');
    expect(sel.point?.id).toBe(ptB.id);

    expect(parts.areas.length).toBeGreaterThanOrEqual(2);
    sel = toggleSelectDraftPart(sel, parts.areas[0]!).selection;
    sel = toggleSelectDraftPart(sel, parts.areas[1]!).selection;
    expect(sel.category).toBe('area');
    expect(sel.area?.id).toBe(parts.areas[1]!.id);
  });

  it('2) 转正即解耦原草稿（M3 擦除草稿不破坏已转正图例）、波次签字锁死与 O1 只读回执生成、附属表可下达与撤销', () => {
    let plan = createInitialTacticalPlanState();
    const gRes = addTacticalGraphic(plan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 100, y: 100 }, end: { x: 240, y: 100 } },
    });
    plan = gRes.state;
    const draftId = gRes.created.id;

    // 1. 转正移动线指令入波次表
    const pMove = promoteDraftSelectionToCommand(plan, {
      geometryKind: 'polyline',
      points: [{ x: 100, y: 100 }, { x: 240, y: 100 }],
      sourceDraftIds: [`${draftId}:0`],
      directiveKind: 'move',
      targetTable: 'wave_ledger',
    });
    plan = pMove.state;
    const moveId = pMove.created.id;

    // 2. 用 M3 擦除原草稿，已转正命令依然完整独立存在
    const eraseDraft = tryEraseGraphicById(plan, draftId);
    expect(eraseDraft.outcome).toBe('erased');
    plan = eraseDraft.state;
    expect(plan.graphics).toHaveLength(0);
    expect(plan.promotedCommands).toHaveLength(1);
    expect(plan.promotedCommands![0]!.points).toEqual([{ x: 100, y: 100 }, { x: 240, y: 100 }]);

    // 3. 翻转朝向、勾连两支单位、调作战条令
    plan = flipCommandFrontSide(plan, moveId);
    expect(plan.promotedCommands![0]!.frontSide).toBe(-1);
    plan = toggleCommandUnitId(plan, moveId, 1);
    plan = toggleCommandUnitId(plan, moveId, 2);
    expect(plan.promotedCommands![0]!.unitIds).toEqual([1, 2]);
    plan = updateCommandDoctrine(plan, moveId, {
      roe: 'hold_fire',
      moveStance: 'stealth',
      conserveAmmo: true,
    });
    expect(plan.promotedCommands![0]!.doctrine.roe).toBe('hold_fire');

    // 4. 签发波次锁死：签字后不可翻转/删改/M3 擦除
    plan = signAndLockDraftWaves(plan);
    expect(plan.promotedCommands![0]!.status).toBe('signed_locked');
    expect(flipCommandFrontSide(plan, moveId).promotedCommands![0]!.frontSide).toBe(-1);
    expect(removeDraftPromotedCommand(plan, moveId).outcome).toBe('locked');

    // 5. 向 O1 第一页投递只读波次回执，不触发未处理红点计数
    let clip = createInitialFieldClipboardState();
    const beforeUnseen = clip.unseenPendingCount;
    clip = createSignedWaveReceiptSlip(clip, {
      waveTitle: '第1波次',
      commandCount: 1,
      unitLabels: ['红军尖兵1班', '红军火力2班'],
      timeLabel: '06:00–06:30',
      summaryText: '· 移动到哪里 [hold_fire]',
    });
    expect(clip.unseenPendingCount).toBe(beforeUnseen);
    expect(clip.slips[0]!.stowContainer).toBe('o1_p1');
    expect(clip.slips[0]!.signed).toBe(true);
    expect(clip.slips[0]!.oneWayMeasure).toBe(true);

    // 6. 附属表命令：重武器设置轮数、拉电缆两实例、下达 -> 撤除传达中 -> 已撤除
    const pCable = promoteDraftSelectionToCommand(plan, {
      geometryKind: 'cable_link',
      points: [{ x: 100, y: 100 }, { x: 260, y: 260 }],
      cableInstanceIds: ['pt-a', 'pt-b'],
      directiveKind: 'lay_cable',
      targetTable: 'aux_command_ledger',
    });
    plan = pCable.state;
    const cableId = pCable.created.id;

    plan = dispatchAuxCommand(plan, cableId);
    expect(plan.promotedCommands!.find((c) => c.id === cableId)?.status).toBe('active');
    plan = requestRevokeAuxCommand(plan, cableId);
    expect(plan.promotedCommands!.find((c) => c.id === cableId)?.status).toBe('revoking');
    plan = finalizeRevokeAuxCommand(plan, cableId);
    expect(plan.promotedCommands!.find((c) => c.id === cableId)?.status).toBe('revoked');

    const pHeavy = promoteDraftSelectionToCommand(plan, {
      geometryKind: 'point',
      points: [{ x: 140, y: 140 }],
      directiveKind: 'fire',
      weaponClass: 'heavy',
      targetTable: 'wave_ledger',
    });
    plan = updateCommandSchedule(pHeavy.state, pHeavy.created.id, {
      heavyFireRounds: 5,
      startTimeText: '06:15',
    });
    expect(plan.promotedCommands!.find((c) => c.id === pHeavy.created.id)?.heavyFireRounds).toBe(5);
  });

  it('3) 维数严格隔离菜单 + 零 <select> 条令拨片 + 附属指挥命令表组件状态切换', () => {
    const onSelect = vi.fn();
    const { rerender, container } = render(
      <CommandDirectiveMenu
        open
        anchorPx={{ x: 200, y: 200 }}
        selection={{
          category: 'line',
          segments: [
            { kind: 'line_part', id: 's1', sourceGraphicId: 'g1', start: { x: 0, y: 0 }, end: { x: 50, y: 0 } },
          ],
          point: null,
          area: null,
        }}
        cablePickActive={false}
        onSelectDirective={onSelect}
        onClearSelection={() => {}}
        onClose={() => {}}
      />,
    );

    // 线选区严格只展示 3 种线指令，绝无巡逻/建筑建造等跨维选项
    expect(container.querySelectorAll('.cad-dir-item')).toHaveLength(LINE_DIRECTIVE_OPTIONS.length);
    expect(screen.queryByTestId('dir-opt-patrol')).toBeNull();
    expect(screen.getByTestId('dir-opt-move')).toBeTruthy();

    rerender(
      <CommandDirectiveMenu
        open
        anchorPx={{ x: 200, y: 200 }}
        selection={{
          category: 'area',
          segments: [],
          point: null,
          area: {
            kind: 'area_part',
            id: 'a1',
            sourceGraphicId: 'g2',
            points: [
              { x: 0, y: 0 },
              { x: 50, y: 0 },
              { x: 25, y: 50 },
            ],
          },
        }}
        cablePickActive={false}
        onSelectDirective={onSelect}
        onClearSelection={() => {}}
        onClose={() => {}}
      />,
    );
    expect(container.querySelectorAll('.cad-dir-item')).toHaveLength(AREA_DIRECTIVE_OPTIONS.length);
    expect(screen.getByTestId('dir-opt-lay_mines')).toBeTruthy();

    rerender(
      <CommandDirectiveMenu
        open
        anchorPx={{ x: 200, y: 200 }}
        selection={{
          category: 'point',
          segments: [],
          point: { kind: 'point_part', id: 'p1', pos: { x: 30, y: 30 }, isIntersection: true },
          area: null,
        }}
        cablePickActive={false}
        onSelectDirective={onSelect}
        onClearSelection={() => {}}
        onClose={() => {}}
      />,
    );
    expect(container.querySelectorAll('.cad-dir-item')).toHaveLength(POINT_DIRECTIVE_OPTIONS.length);

    // 条令拨片 + 附属表：全组件严格零 <select>
    const onDoctrine = vi.fn();
    const { container: pillsDom } = render(
      <CommandDoctrinePills
        cmdId="pcmd-99"
        kind="retreat"
        doctrine={{ roe: 'return_fire', moveStance: 'normal', conserveAmmo: false, retreatMode: 'orderly', dropPolicy: 'none' }}
        locked={false}
        onChange={onDoctrine}
      />,
    );
    expect(pillsDom.querySelectorAll('select')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('doc-roe-pcmd-99'));
    expect(onDoctrine).toHaveBeenCalledWith('pcmd-99', { roe: 'hold_fire' });
    fireEvent.click(screen.getByTestId('doc-retreat-pcmd-99'));
    expect(onDoctrine).toHaveBeenCalledWith('pcmd-99', { retreatMode: 'flee' });

    const onDispatch = vi.fn();
    const onRevoke = vi.fn();
    const auxState = promoteDraftSelectionToCommand(createInitialTacticalPlanState(), {
      geometryKind: 'polygon',
      points: [
        { x: 10, y: 10 },
        { x: 80, y: 10 },
        { x: 40, y: 80 },
      ],
      directiveKind: 'demine',
      targetTable: 'aux_command_ledger',
    }).state;
    const { container: auxDom } = render(
      <AuxCommandLedger
        commands={auxState.promotedCommands!}
        units={SAMPLE_UNITS}
        highlightedCommandId={null}
        onHighlightCommand={() => {}}
        onToggleUnit={() => {}}
        onUpdateDoctrine={() => {}}
        onDispatchCommand={onDispatch}
        onRevokeCommand={onRevoke}
      />,
    );
    expect(auxDom.querySelectorAll('select')).toHaveLength(0);
    fireEvent.click(screen.getByTestId('aux-dispatch-pcmd-1'));
    expect(onDispatch).toHaveBeenCalledWith('pcmd-1');
  });

  it('4) App 端到端集成：切入 M 战术图画线段 -> 点选切分 -> [F] 呼出转正菜单 -> 签发波次入 O1 只读回执 -> 切换并行「附属指挥命令表」且整屏零 <select>', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);

    // 1. 按 1 切入红笔绘图态画一段直线并右键断笔，按 V 回平移选择态
    fireEvent.keyDown(window, { code: 'Digit1', key: '1' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 520, clientY: 320 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 520, clientY: 320 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 660, clientY: 320 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 660, clientY: 320 });
    fireEvent.contextMenu(stage);
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });

    // 2. 平移态点击线段中点命中局部线段切分 -> 按 [F] 呼出转正菜单 -> 转正为「移动到哪里」
    fireEvent.pointerDown(stage, { button: 0, clientX: 590, clientY: 320 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 590, clientY: 320 });
    expect(screen.getByTestId('cmd-selection-banner')).toBeTruthy();

    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    expect(screen.getByTestId('cad-directive-menu')).toBeTruthy();
    fireEvent.click(screen.getByTestId('dir-menu-unit-2'));
    fireEvent.click(screen.getByTestId('dir-opt-move'));
    expect(screen.getByTestId('pr-master-timeline')).toBeTruthy();
    expect(screen.getByTestId('pr-clip-pcmd-1-2')).toBeTruthy();

    // 3. 签发波次锁死并在 O1 第一页确认已投递只读回执单
    fireEvent.click(screen.getByTestId('a1-sign-btn'));
    const auxTab = screen.getByTestId('a1-page-aux');
    expect(auxTab.textContent).toContain('附属指挥命令表');
    fireEvent.click(auxTab);
    expect(screen.getByTestId('aux-command-ledger')).toBeTruthy();

    fireEvent.click(screen.getByTestId('a1-page-sign'));
    expect(screen.getByTestId('a1-sign-page-body')).toBeTruthy();

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('right-drawer').textContent).toContain('签发回执');
    expect(container.querySelectorAll('select')).toHaveLength(0);
  });

  it('5) 真裁剪替换 + 原地改属性不重复生成 + 退回草稿 + 平面图局部半块面切分', () => {
    // 5a. 一条直线被交叉线切成 2 截：转正左半截后，原草稿左半截真移除、右半截继续保留在草稿层
    let plan = createInitialTacticalPlanState();
    plan = addTacticalGraphic(plan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 100, y: 200 }, end: { x: 300, y: 200 } },
    }).state;
    plan = addTacticalGraphic(plan, {
      color: 'blue',
      geometry: { kind: 'line', start: { x: 200, y: 120 }, end: { x: 200, y: 280 } },
    }).state;
    const parts = extractSplittableDraftParts(plan.graphics);
    const leftSeg = parts.segments.find(
      (s) => Math.abs(s.start.x - 100) < 2 && Math.abs(s.end.x - 200) < 2 && Math.abs(s.start.y - 200) < 2,
    )!;
    expect(leftSeg).toBeTruthy();

    const selLeft = toggleSelectDraftPart(EMPTY_DRAFT_SELECTION, leftSeg).selection;
    const p1 = promoteDraftSelectionToCommand(plan, {
      geometryKind: 'polyline',
      points: [leftSeg.start, leftSeg.end],
      directiveKind: 'move',
      targetTable: 'wave_ledger',
      defaultUnitIds: [1],
      selectionToCrop: selLeft,
      allSplitSegments: parts.segments,
      allAreas: parts.areas,
    });
    plan = p1.state;
    expect(plan.promotedCommands).toHaveLength(1);
    // 原水平直线已移除左半截，只剩右半截 (200..300) 与交叉竖线
    expect(
      plan.graphics.some(
        (g) =>
          g.geometry.kind === 'line' &&
          Math.abs(g.geometry.start.x - 100) < 2 &&
          Math.abs(g.geometry.end.x - 200) < 2,
      ),
    ).toBe(false);
    expect(
      plan.graphics.some(
        (g) =>
          g.geometry.kind === 'line' &&
          Math.abs(g.geometry.start.x - 200) < 2 &&
          Math.abs(g.geometry.end.x - 300) < 2,
      ),
    ).toBe(true);

    // 原地编辑同一条 pcmd-1：改类型与部队，长度依然为 1，绝不重复！
    plan = updateExistingPromotedCommand(plan, p1.created.id, {
      directiveKind: 'overwatch',
      targetTable: 'wave_ledger',
      unitIds: [1, 2],
    });
    expect(plan.promotedCommands).toHaveLength(1);
    expect(plan.promotedCommands![0]!.directiveKind).toBe('overwatch');
    expect(plan.promotedCommands![0]!.unitIds).toEqual([1, 2]);

    // 退回草稿还原
    const revRes = revertPromotedCommandToDraft(plan, p1.created.id);
    expect(revRes.outcome).toBe('reverted');
    expect(revRes.state.promotedCommands).toHaveLength(0);

    // 5b. 平面图最小闭合环切面：用一条竖线劈开一个正方形，提取出左右两半局部面
    let facePlan = createInitialTacticalPlanState();
    facePlan = addTacticalGraphic(facePlan, {
      color: 'black',
      geometry: {
        kind: 'polygon',
        filled: false,
        points: [
          { x: 100, y: 100 },
          { x: 220, y: 100 },
          { x: 220, y: 220 },
          { x: 100, y: 220 },
        ],
      },
    }).state;
    facePlan = addTacticalGraphic(facePlan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 160, y: 80 }, end: { x: 160, y: 240 } },
    }).state;
    const faceParts = extractSplittableDraftParts(facePlan.graphics);
    const leftHalf = faceParts.areas.find((a) => {
      const avgX = a.points.reduce((s, p) => s + p.x, 0) / a.points.length;
      return avgX > 115 && avgX < 145;
    });
    const rightHalf = faceParts.areas.find((a) => {
      const avgX = a.points.reduce((s, p) => s + p.x, 0) / a.points.length;
      return avgX > 175 && avgX < 205;
    });
    expect(leftHalf).toBeTruthy();
    expect(rightHalf).toBeTruthy();
  });

  it('6) PR 多轨联动与 Alt 单拆拖拽 + P1 贴名牌落入开头 + 附属表异步定时器撤除闭环', async () => {
    let plan = createInitialTacticalPlanState();
    plan = promoteDraftSelectionToCommand(plan, {
      geometryKind: 'polyline',
      points: [{ x: 100, y: 100 }, { x: 200, y: 100 }],
      directiveKind: 'move',
      targetTable: 'wave_ledger',
      defaultUnitIds: [1],
    }).state;
    // 挂入第 2 支部队 -> 默认落在时间线开头 06:30:00 (23400)
    plan = attachUnitToPromotedCommand(plan, 'pcmd-1', 2);
    expect(plan.promotedCommands![0]!.unitSchedules![1]!.startSec).toBe(23400);
    expect(plan.promotedCommands![0]!.unitSchedules![2]!.startSec).toBe(23400);

    // 默认编组联动向右拖 +120s -> 1 班与 2 班同步到达 06:32:00 (23520)
    plan = moveUnitClipSchedule(plan, 'pcmd-1', 1, 23520, undefined, false);
    expect(plan.promotedCommands![0]!.unitSchedules![1]!.startSec).toBe(23520);
    expect(plan.promotedCommands![0]!.unitSchedules![2]!.startSec).toBe(23520);

    // 按住 Alt 仅拖 2 班到 06:34:00 (23640) -> 1 班不动
    plan = moveUnitClipSchedule(plan, 'pcmd-1', 2, 23640, undefined, true);
    expect(plan.promotedCommands![0]!.unitSchedules![1]!.startSec).toBe(23520);
    expect(plan.promotedCommands![0]!.unitSchedules![2]!.startSec).toBe(23640);

    // 加 W2 并验证 App 内附属命令表点击下达 -> 自动转 active、撤销 -> 自动转 revoked
    plan = addNewWave(plan);
    expect(plan.waves).toHaveLength(2);

    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);

    // 画个实心方形转正为「巡逻」入附属表 -> 下达 -> 自动 active -> 撤销 -> 自动 revoked
    fireEvent.keyDown(window, { code: 'Digit2', key: '2' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-area_quad'));
    fireEvent.pointerDown(stage, { button: 0, clientX: 500, clientY: 260 });
    fireEvent.pointerMove(stage, { button: 0, clientX: 600, clientY: 360 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 600, clientY: 360 });
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 550, clientY: 310 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 550, clientY: 310 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-patrol'));

    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    fireEvent.click(screen.getByTestId('a1-page-aux'));
    fireEvent.click(screen.getByTestId('aux-dispatch-pcmd-1'));
    await waitFor(() =>
      expect(screen.getByTestId('aux-card-pcmd-1').getAttribute('data-status')).toBe('active'),
    );
    fireEvent.click(screen.getByTestId('aux-revoke-pcmd-1'));
    await waitFor(() =>
      expect(screen.getByTestId('aux-card-pcmd-1').getAttribute('data-status')).toBe('revoked'),
    );
  });

  it('7) 线拾取抗磁铁抢点 + 第1页单位内 W1/W2 上下分轨 + 点击单位不生草稿点与 F 键开关即时保存', async () => {
    // 7a. 两段折弯与四边形均产生 0 个假交点；十字交点附近指线命中 line_part 而非误吸点
    let geoPlan = createInitialTacticalPlanState();
    geoPlan = addTacticalGraphic(geoPlan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 100, y: 200 }, end: { x: 200, y: 200 } },
    }).state;
    geoPlan = addTacticalGraphic(geoPlan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 200, y: 200 }, end: { x: 200, y: 300 } },
    }).state;
    geoPlan = addTacticalGraphic(geoPlan, {
      color: 'blue',
      geometry: {
        kind: 'polygon',
        filled: true,
        points: [
          { x: 300, y: 100 },
          { x: 380, y: 100 },
          { x: 380, y: 180 },
          { x: 300, y: 180 },
        ],
      },
    }).state;
    const elbowParts = extractSplittableDraftParts(geoPlan.graphics);
    expect(elbowParts.points).toHaveLength(0);

    // 加一条真十字交叉线，在距离交点 7m 的线上指认 -> 必须命中 line_part 而不是点
    geoPlan = addTacticalGraphic(geoPlan, {
      color: 'red',
      geometry: { kind: 'line', start: { x: 100, y: 200 }, end: { x: 300, y: 200 } },
    }).state;
    const crossParts = extractSplittableDraftParts(geoPlan.graphics);
    const lineHit = hitTestDraftPart(crossParts, { x: 193, y: 200 }, 12);
    expect(lineHit?.kind).toBe('line_part');
    const centerHit = hitTestDraftPart(crossParts, { x: 200, y: 200 }, 12);
    expect(centerHit?.kind).toBe('point_part');

    // 7b. App 端到端：点单位不产生草稿选区、F 开关可开可关、编辑态勾部队即时生效、第1页 W1 在上 W2 在下
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0, toJSON: () => ({}),
    } as DOMRect);

    // 空白/单位位置单击后按 F -> 绝不生点也不弹菜单
    fireEvent.pointerDown(stage, { button: 0, clientX: 390, clientY: 160 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 390, clientY: 160 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    expect(screen.queryByTestId('cad-directive-menu')).toBeNull();

    // 画两条线分别转进 W1 和 W2 给同一支部队，验证 F 开关及编辑态即时勾选
    fireEvent.keyDown(window, { code: 'Digit1', key: '1' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 500, clientY: 240 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 500, clientY: 240 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 640, clientY: 240 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 640, clientY: 240 });
    fireEvent.contextMenu(stage);
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });

    fireEvent.pointerDown(stage, { button: 0, clientX: 570, clientY: 240 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 570, clientY: 240 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    expect(screen.getByTestId('cad-directive-menu')).toBeTruthy();
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    expect(screen.queryByTestId('cad-directive-menu')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-menu-unit-1'));
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    // 新建 W2 并画第二条线转进 W2 给同一支部队 1
    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    fireEvent.click(screen.getByTestId('a1-add-wave'));
    fireEvent.click(screen.getByTestId('a1-bottom-handle'));

    fireEvent.keyDown(window, { code: 'Digit2', key: '2' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 500, clientY: 360 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 500, clientY: 360 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 640, clientY: 360 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 640, clientY: 360 });
    fireEvent.contextMenu(stage);
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });

    fireEvent.pointerDown(stage, { button: 0, clientX: 570, clientY: 360 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 570, clientY: 360 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-menu-unit-1'));
    fireEvent.click(screen.getByTestId('dir-menu-wave-wave-2'));
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    // 编辑模式下再次点第1条线 -> 按 F -> 直接点单位2药丸（不点指令行），立即挂载到轨道
    fireEvent.pointerDown(stage, { button: 0, clientX: 570, clientY: 240 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 570, clientY: 240 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-menu-unit-2'));

    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    const sub1 = screen.getByTestId('pr-subtrack-1-1');
    const sub2 = screen.getByTestId('pr-subtrack-1-2');
    expect(sub1.compareDocumentPosition(sub2) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId('pr-subtrack-2-1')).toBeTruthy();
    expect(screen.queryByTestId('pr-subtrack-2-2')).toBeNull();
  });
});
