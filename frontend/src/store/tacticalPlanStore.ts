// GenTactix V2 frontend · 战术地图标绘与 A 族多页波次协同状态引擎
// 硬规则：
// 1. 五色(红/蓝/黄/黑/白)仅作视觉样式属性，严禁任何逻辑绑定；
// 2. 严格零时间校验：不校验先后、不标红、不阻断签字、绝不按时间重排波次列顺序；
// 3. 正式命令签发后永久锁死(locked = true)：不可撤销、不可拖拽、不可改时间、不可擦除。

import {
  geometryBoundaryRadius,
  geometryCentroid,
} from '../drawing/cadGeometry';
import type {
  EraserSmudge,
  PenColor,
  TacticalGeometry,
  TacticalGraphic,
  TacticalPlanState,
  TacticalWave,
} from '../drawing/cadTypes';

export * from './promotedCommandActions';
export * from '../drawing/cadIntersectionSplit';
export * from '../drawing/commandDirectiveTypes';
export {
  CAD_DRAW_MODE_META,
  CAD_MODE_MENU_GROUPS,
  DASH_GAP_STEPS,
  GEOMETRY_KIND_META,
  PEN_COLOR_META,
  TEMPLATE_SHAPE_META,
  type AngleArcKind,
  type CadDrawCategory,
  type CadDrawMode,
  type CadDrawModeMeta,
  type DashGapStep,
  type EllipseHandleAxis,
  type EllipseHandlePoint,
  type EraserSmudge,
  type LockedShakeFeedback,
  type PenColor,
  type TacticalGeometry,
  type TacticalGeometryKind,
  type TacticalGraphic,
  type TacticalPlanState,
  type TacticalToolMode,
  type TacticalWave,
  type TemplateShape,
} from '../drawing/cadTypes';

export {
  angleArcLabelPosition,
  buildAreaCircleGeometry,
  buildAreaQuadGeometry,
  buildAreaSectorGeometry,
  buildDefaultTemplateAt,
  buildHollowCircleGeometry,
  buildLineSegmentGeometry,
  buildPointGeometry,
  buildPolygonGeometry,
  computeInfiniteLineIntersection,
  computeLineAngleArc,
  computeLockedShakeOffset,
  geometryBoundaryRadius,
  geometryCentroid,
  getEllipseHandlePoints,
  hitTestEllipseHandle,
  hitTestGeometry,
  hitTestLineSegmentGraphic,
  hitTestTacticalGraphic,
  normalizeAngle,
  normalizeAnglePositive,
  pointInPolygon,
  pointToArcDist,
  pointToPolygonEdgeDist,
  pointToSegmentDist,
  resizeEllipseByHandle,
  stepDashGap,
} from '../drawing/cadGeometry';

export type EraseGraphicOutcome =
  | { state: TacticalPlanState; outcome: 'erased'; targetId: string }
  | { state: TacticalPlanState; outcome: 'locked'; targetId: string }
  | { state: TacticalPlanState; outcome: 'miss' };

export function createInitialTacticalPlanState(): TacticalPlanState {
  return {
    waves: [
      {
        id: 'wave-1',
        index: 1,
        startTimeText: '06:30:00',
        endTimeText: '06:40:00',
        locked: false,
      },
    ],
    graphics: [],
    promotedCommands: [],
    smudges: [],
    focusedWaveId: 'all',
    masterStartTimeText: '06:30:00',
    masterEndTimeText: '06:40:00',
    nextGraphicSeq: 1,
    nextWaveSeq: 2,
    nextSmudgeSeq: 1,
    nextCommandSeq: 1,
  };
}

/** 获取当前最新一个未锁死波次；若全部已锁死则自动创建下一个新波次 */
function ensureEditableWave(state: TacticalPlanState): { state: TacticalPlanState; waveId: string } {
  const openWaves = state.waves.filter((w) => !w.locked);
  const focusedOpen =
    state.focusedWaveId !== 'all' ? openWaves.find((w) => w.id === state.focusedWaveId) : undefined;
  if (focusedOpen) return { state, waveId: focusedOpen.id };
  if (openWaves.length > 0) {
    return { state, waveId: openWaves[openWaves.length - 1]!.id };
  }
  const created = addNewWave(state);
  const latest = created.waves[created.waves.length - 1]!;
  return { state: created, waveId: latest.id };
}

function nextOrderInCell(graphics: TacticalGraphic[], unitId: number, waveId: string): number {
  const existing = graphics.filter((g) => g.unitId === unitId && g.waveId === waveId);
  return existing.length === 0 ? 0 : Math.max(...existing.map((g) => g.orderInCell)) + 1;
}

/** 绘制静态草稿（方案一前半步）或带单位指令（方案二 / 方案三 / 串联） */
export function addTacticalGraphic(
  state: TacticalPlanState,
  params: {
    color: PenColor;
    geometry: TacticalGeometry;
    dashGap?: number;
    unitId?: number;
    parentGraphicId?: string;
  },
): { state: TacticalPlanState; created: TacticalGraphic } {
  let working = state;
  let waveId: string | undefined;
  let orderInCell = 0;

  if (params.unitId !== undefined) {
    const ensured = ensureEditableWave(working);
    working = ensured.state;
    waveId = ensured.waveId;
    orderInCell = nextOrderInCell(working.graphics, params.unitId, waveId);
  }

  const dashGap =
    typeof params.dashGap === 'number' && Number.isFinite(params.dashGap)
      ? Math.max(0, params.dashGap)
      : 0;

  const created: TacticalGraphic = {
    id: `cmd-${working.nextGraphicSeq}`,
    color: params.color,
    geometry: params.geometry,
    dashGap,
    unitId: params.unitId,
    parentGraphicId: params.parentGraphicId,
    waveId,
    orderInCell,
    startTimeText: '',
    endTimeText: '',
    locked: false,
  };

  return {
    created,
    state: {
      ...working,
      nextGraphicSeq: working.nextGraphicSeq + 1,
      graphics: [...working.graphics, created],
    },
  };
}

/** 方案一后半步：将图边单位名牌拖压到已有草稿图形上，盖出番号、自动生成箭头并推送至波次表 */
export function assignUnitToDraftGraphic(
  state: TacticalPlanState,
  graphicId: string,
  unitId: number,
): TacticalPlanState {
  const target = state.graphics.find((g) => g.id === graphicId);
  if (!target || target.locked) return state;
  const ensured = ensureEditableWave(state);
  const working = ensured.state;
  const waveId =
    target.waveId && !working.waves.find((w) => w.id === target.waveId)?.locked
      ? target.waveId
      : ensured.waveId;
  const orderInCell = nextOrderInCell(working.graphics, unitId, waveId);
  return {
    ...working,
    graphics: working.graphics.map((g) =>
      g.id === graphicId ? { ...g, unitId, waveId, orderInCell } : g,
    ),
  };
}

/** 二次点击设定单条指令起止时间（严格零时间校验，已锁死指令不可改） */
export function updateGraphicTimes(
  state: TacticalPlanState,
  graphicId: string,
  startTimeText: string,
  endTimeText: string,
): TacticalPlanState {
  return {
    ...state,
    graphics: state.graphics.map((g) =>
      g.id === graphicId && !g.locked ? { ...g, startTimeText, endTimeText } : g,
    ),
  };
}

/** 调整未锁死图形几何（椭圆 rx/ry 手柄微调、扇区张角等） */
export function updateGraphicGeometry(
  state: TacticalPlanState,
  graphicId: string,
  geometry: TacticalGeometry,
): TacticalPlanState {
  return {
    ...state,
    graphics: state.graphics.map((g) => (g.id === graphicId && !g.locked ? { ...g, geometry } : g)),
  };
}

/** 调整未锁死图形虚线间隙（0 为实线） */
export function updateGraphicDashGap(
  state: TacticalPlanState,
  graphicId: string,
  dashGap: number,
): TacticalPlanState {
  const safeGap = Number.isFinite(dashGap) ? Math.max(0, dashGap) : 0;
  return {
    ...state,
    graphics: state.graphics.map((g) =>
      g.id === graphicId && !g.locked ? { ...g, dashGap: safeGap } : g,
    ),
  };
}

/** 尝试擦除图形：区分成功擦除、已锁死拒绝（供触发抖动反馈）与未命中 */
export function tryEraseGraphicById(
  state: TacticalPlanState,
  graphicId: string,
): EraseGraphicOutcome {
  const target = state.graphics.find((g) => g.id === graphicId);
  if (!target) return { state, outcome: 'miss' };
  if (target.locked) return { state, outcome: 'locked', targetId: target.id };

  const center = geometryCentroid(target.geometry);
  const smudge: EraserSmudge = {
    id: `smudge-${state.nextSmudgeSeq}`,
    pos: center,
    radiusM: Math.min(44, Math.max(18, geometryBoundaryRadius(target.geometry) * 0.9)),
  };
  return {
    outcome: 'erased',
    targetId: target.id,
    state: {
      ...state,
      nextSmudgeSeq: state.nextSmudgeSeq + 1,
      smudges: [...state.smudges, smudge],
      graphics: state.graphics
        .filter((g) => g.id !== graphicId)
        .map((g) => (g.parentGraphicId === graphicId ? { ...g, parentGraphicId: undefined } : g)),
    },
  };
}

/** 橡皮擦除未锁死图形并留下极淡历史铅笔擦痕（已签发锁死图形严禁擦除） */
export function eraseGraphicById(state: TacticalPlanState, graphicId: string): TacticalPlanState {
  return tryEraseGraphicById(state, graphicId).state;
}

/** 新建波次：严格按建立顺序向右/向后扩展，绝不按时间重排 */
export function addNewWave(state: TacticalPlanState): TacticalPlanState {
  const idx = state.nextWaveSeq;
  const nextWave: TacticalWave = {
    id: `wave-${idx}`,
    index: idx,
    startTimeText: '06:30:00',
    endTimeText: '06:40:00',
    locked: false,
  };
  return {
    ...state,
    nextWaveSeq: idx + 1,
    waves: [...state.waves, nextWave],
  };
}

/** 更新第 1 页签字总表时间范围约束 */
export function updateMasterTimes(
  state: TacticalPlanState,
  startTimeText: string,
  endTimeText: string,
): TacticalPlanState {
  return {
    ...state,
    masterStartTimeText: startTimeText,
    masterEndTimeText: endTimeText,
  };
}

/** 修改波次起止时间（严格零时间校验，已锁死波次不可改） */
export function updateWaveTimes(
  state: TacticalPlanState,
  waveId: string,
  startTimeText: string,
  endTimeText: string,
): TacticalPlanState {
  return {
    ...state,
    waves: state.waves.map((w) =>
      w.id === waveId && !w.locked ? { ...w, startTimeText, endTimeText } : w,
    ),
  };
}

/** 在波次协同表内移动未锁死指令纸条（同单位行内跨波次列拖放或调整同格先后顺位；严禁跨锁死边界） */
export function moveGraphicToWaveCell(
  state: TacticalPlanState,
  graphicId: string,
  targetWaveId: string,
  targetOrderIndex?: number,
): TacticalPlanState {
  const item = state.graphics.find((g) => g.id === graphicId);
  const targetWave = state.waves.find((w) => w.id === targetWaveId);
  if (!item || item.locked || item.unitId === undefined || !targetWave || targetWave.locked) {
    return state;
  }

  const sameRowSameWave = state.graphics
    .filter((g) => g.id !== graphicId && g.unitId === item.unitId && g.waveId === targetWaveId)
    .sort((a, b) => a.orderInCell - b.orderInCell);

  const insertAt =
    targetOrderIndex === undefined
      ? sameRowSameWave.length
      : Math.max(0, Math.min(sameRowSameWave.length, targetOrderIndex));
  sameRowSameWave.splice(insertAt, 0, { ...item, waveId: targetWaveId });

  const orderLookup = new Map<string, number>();
  sameRowSameWave.forEach((g, idx) => orderLookup.set(g.id, idx));

  return {
    ...state,
    graphics: state.graphics.map((g) => {
      if (g.id === graphicId) {
        return { ...g, waveId: targetWaveId, orderInCell: orderLookup.get(g.id) ?? 0 };
      }
      if (orderLookup.has(g.id)) {
        return { ...g, orderInCell: orderLookup.get(g.id)! };
      }
      return g;
    }),
  };
}

/** 同单位行内前后调换顺位 */
export function nudgeGraphicOrder(
  state: TacticalPlanState,
  graphicId: string,
  delta: -1 | 1,
): TacticalPlanState {
  const item = state.graphics.find((g) => g.id === graphicId);
  if (!item || item.locked || item.unitId === undefined || !item.waveId) return state;
  const siblings = state.graphics
    .filter((g) => g.unitId === item.unitId && g.waveId === item.waveId)
    .sort((a, b) => a.orderInCell - b.orderInCell);
  const curIdx = siblings.findIndex((g) => g.id === graphicId);
  const nextIdx = curIdx + delta;
  if (curIdx < 0 || nextIdx < 0 || nextIdx >= siblings.length) return state;
  return moveGraphicToWaveCell(state, graphicId, item.waveId, nextIdx);
}

/** 正式命令签发：永久锁死全部未锁死波次及名下指令（不可撤销），进入 4-6 FPS 定格执行态 */
export function signAndLockDraftWaves(state: TacticalPlanState): TacticalPlanState {
  const unlockedWaveIds = new Set(state.waves.filter((w) => !w.locked).map((w) => w.id));
  if (unlockedWaveIds.size === 0) return state;

  return {
    ...state,
    waves: state.waves.map((w) => (unlockedWaveIds.has(w.id) ? { ...w, locked: true } : w)),
    graphics: state.graphics.map((g) =>
      g.unitId !== undefined && g.waveId && unlockedWaveIds.has(g.waveId) ? { ...g, locked: true } : g,
    ),
    promotedCommands: (state.promotedCommands ?? []).map((c) =>
      c.targetTable === 'wave_ledger' && c.waveId && unlockedWaveIds.has(c.waveId)
        ? { ...c, status: 'signed_locked' }
        : c,
    ),
  };
}
