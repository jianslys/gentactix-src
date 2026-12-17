// GenTactix V2 frontend · 时间机预约、无头指令队列与波次契约类型

import type {
  EngineerWorkKind,
  FireDiscipline,
  MoveStance,
  Team,
  Vec2,
} from './types';

// ---------------------------------------------------------------------------
// 时间机 / 步长缓存
// ---------------------------------------------------------------------------

export type TimeCategory = 'bullet' | 'shell' | 'command' | 'event' | 'movement';

export interface TimeLutEntry {
  /** 额外拖延回合数（0 = 下一步长 #k+1，1 = 下下步长 #k+2）。 */
  turnOffset: number;
  /** 生效秒拍 1..=16。 */
  secInTick: number;
  /** 生效毫秒戳 1..=16000。 */
  exactMs: number;
}

export type StepEventKind =
  | 'detonation'
  | 'task_command'
  | 'g_field_wave'
  | 'macro_stop'
  | 'soldier_command'
  | 'g_directive_activate'
  | 'g_directive_revoke';

export interface DetonationPayload {
  type: 'detonation';
  radiusM: number;
  label: string;
}

export interface TaskCommandPayload {
  type: 'task_command';
  directiveId: string;
  command: TacticalCommandJson;
  label: string;
}

export interface MacroStopPayload {
  type: 'macro_stop';
  directiveId: string;
  command: TacticalCommandJson;
  label: string;
}

export interface WavePayload {
  type: 'g_field_wave';
  waveId: string;
  label: string;
}

export interface SoldierCommandPayload {
  type: 'soldier_command';
  soldierId: number;
  label: string;
}

export interface GDirectivePayload {
  type: 'g_directive';
  action: 'activate' | 'revoke';
  commandId: string;
  label: string;
}

export type StepEventPayload =
  | DetonationPayload
  | TaskCommandPayload
  | MacroStopPayload
  | WavePayload
  | SoldierCommandPayload
  | GDirectivePayload;

export interface ScheduledStepEvent {
  eventId: string;
  /** 事件归属阵营：前向预警严格按阵营迷雾过滤。 */
  team: Team;
  /** 产生该预约事件的回合号（如 #0）。 */
  sourceTick: number;
  /** 预定生效的目标回合号（最大允许 sourceTick + 324000，即 60 天）。 */
  targetTick: number;
  /** 1..=16 秒拍。 */
  secInTick: number;
  /** 1..=16000 毫秒戳。 */
  exactMs: number;
  kind: StepEventKind;
  subjectUnitId?: number;
  targetPos?: Vec2;
  payload: StepEventPayload;
}

// ---------------------------------------------------------------------------
// 无头指令（对齐后端 TacticalCommand 的 snake_case JSON）
// ---------------------------------------------------------------------------

export type TacticalCommandJson =
  | { kind: 'move_unit'; unit_id: number; waypoints: Vec2[]; stance?: MoveStance }
  | { kind: 'attack_pos'; unit_id: number; target: Vec2 }
  | { kind: 'attack_unit'; unit_id: number; target_id: number; chase?: boolean }
  | { kind: 'hold_unit'; unit_id: number }
  | { kind: 'set_fire_discipline'; unit_id: number; discipline: FireDiscipline }
  | { kind: 'pop_smoke'; unit_id: number; target: Vec2 }
  | { kind: 'build_work'; unit_id: number; work: EngineerWorkKind; waypoints: Vec2[] };

export type DirectiveTaskKind = TacticalCommandJson['kind'];

/** 事件宏：前出占领 -> 构筑散兵坑 -> 按纪律警戒。 */
export type MacroKind = 'advance_dig_watch';

export type DirectiveTarget =
  | { type: 'point'; pos: Vec2 }
  | { type: 'polyline'; points: Vec2[] }
  | { type: 'unit'; unitId: number };

export type DirectiveMode = 'task' | 'macro';

export interface HeadlessDirective {
  id: string;
  seq: number;
  mode: DirectiveMode;
  taskKind?: DirectiveTaskKind;
  macroKind?: MacroKind;
  unitId?: number;
  target?: DirectiveTarget;
  /** 相对签发锚点的起始秒。 */
  startSec: number;
  /** 相对签发锚点的结束秒。 */
  endSec: number;
  /** 延迟偏移（秒），作用于起止时间。 */
  delayOffsetSec: number;
  /** 延迟乘数，作用于起止时间。 */
  delayMultiplier: number;
  stance: MoveStance;
  discipline: FireDiscipline;
  work: EngineerWorkKind;
  /** 来源说明（新建 / 复制副本 / 归档回炉）。 */
  origin: 'new' | 'copy' | 'archive';
  note?: string;
}

/** 宏展开后的原子指令计划。 */
export interface AtomicCommandPlan {
  directiveId: string;
  /** 相对签发锚点的偏移秒（已施加延迟乘数与偏移）。 */
  offsetSec: number;
  command: TacticalCommandJson;
  /** 是否为结束时刻自动补发的停止指令（hold_unit）。 */
  isStop: boolean;
  label: string;
}

export interface IssueDirectiveRequest {
  directiveId: string;
  unitId: number;
  atoms: AtomicCommandPlan[];
}

export interface IssueQueueRequest {
  directives: IssueDirectiveRequest[];
}

export interface DirectiveIssueReceipt {
  directiveId: string;
  unitId: number;
  category: TimeCategory;
  lutSlot: number;
  /** 双哈希混淆后的锚点回合与毫秒（未含远程偏移）。 */
  anchorTick: number;
  anchorExactMs: number;
  remote: boolean;
  delayTicks: number;
  /** 首条原子指令真实生效回合 / 毫秒。 */
  firstTick: number;
  firstExactMs: number;
  /** 结束停止指令生效回合 / 毫秒。 */
  endTick: number;
  endExactMs: number;
  eventIds: string[];
}

export interface IssueQueueReceipt {
  issueTick: number;
  receipts: DirectiveIssueReceipt[];
}

// ---------------------------------------------------------------------------
// 波次（指挥纸条）
// ---------------------------------------------------------------------------

export type BarrageShape =
  | { type: 'circle'; center: Vec2; radiusM: number }
  | { type: 'polygon'; points: Vec2[] };

export interface AoBox {
  min: Vec2;
  max: Vec2;
}

export interface WaveGeometry {
  barrages: BarrageShape[];
  assaultArrows: Vec2[][];
  aos: AoBox[];
}

export interface WaveDirective {
  id: string;
  title: string;
  issuer: string;
  createdTick: number;
  effectiveTick: number;
  effectiveExactMs: number;
  remote: boolean;
  delayTicks: number;
  geometry: WaveGeometry;
  /** 是否已在世界上真实生效（G 场落地）。 */
  effective: boolean;
}

export interface IssueWaveRequest {
  title: string;
  geometry: WaveGeometry;
}
