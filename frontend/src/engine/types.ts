// GenTactix V2 frontend · 全套强类型定义入口（World / Unit / Playback / Terrain + Re-exports）
// 所有坐标单位为米（m），世界原点在左上角，x 向右、y 向下。

import type {
  BackendCadenceSegment,
  BackendInventoryItem,
  CableLink,
  ObservedSoldier,
  SubordinationKind,
  VehiclePowertrainView,
} from './typesBackend';
import type { StepEventKind, WaveDirective } from './typesDirectives';

export * from './typesDirectives';
export * from './typesBackend';

/** 单步长秒数：与后端 `TICK_SECONDS = 16` 永久锁死一致。 */
export const TICK_SECONDS = 16;
/** 单步长毫秒数。 */
export const TICK_MS = TICK_SECONDS * 1000;
/** 后端 8m 二进制战术格（仅作内部坐标/拾取基准，前端严禁渲染网格线）。 */
export const TACTICAL_CELL_SIZE_M = 8.0;
/** 60 天步长缓存跨度：60 * 86400 / 16 = 324_000 步长。 */
export const MAX_STEP_CACHE_HORIZON_TICKS = 324_000;

export type Team = 'red' | 'blue' | 'neutral';

export type VisTier = 'hidden' | 'suspected' | 'spotted' | 'full';

export interface Vec2 {
  x: number;
  y: number;
}

export type UnitRole =
  | 'platoon_hq'
  | 'rifle_squad'
  | 'enemy_squad'
  | 'infantry_squad'
  | 'heavy_weapon_team'
  | 'engineer_squad'
  | 'armored_vehicle'
  | 'recon_team';

export type FireDiscipline = 'hold_fire' | 'return_fire' | 'fire_at_will' | 'suppressive';

export type MoveStance = 'normal' | 'fast' | 'stealth' | 'cautious';

export type EngineerWorkKind = 'minefield' | 'foxhole_line' | 'zigzag_trench' | 'demolition';

/** 单位的当前执行任务（沙盒内部权威态，前端展示用摘要）。 */
export type UnitActivity =
  | { type: 'idle' }
  | { type: 'hold' }
  | { type: 'move'; path: Vec2[] }
  | { type: 'fire'; target: Vec2; targetUnitId?: number }
  | { type: 'build'; work: EngineerWorkKind; points: Vec2[] }
  | { type: 'smoke'; target: Vec2 };

export interface UnitState {
  id: number;
  name: string;
  team: Team;
  role: UnitRole;
  pos: Vec2;
  /** 存活士兵数（按个人记账口径，严禁按整班涂抹）。 */
  soldiers: number;
  maxSoldiers: number;
  ammo: number;
  maxAmmo: number;
  suppression: number;
  /** 施工进度 0..1。 */
  workProgress: number;
  discipline: FireDiscipline;
  alive: boolean;
  activity: UnitActivity;
  visTier?: VisTier;
  facingDeg?: number;
  isVehicle?: boolean;
  hp?: number;
  maxHp?: number;
  posture?: 'active' | 'pinned' | 'prone';
  platoonId?: number;
  platoonName?: string;
  superiorUnitName?: string;
  fuelLiters?: number;
  fuelCapacityLiters?: number;
  powertrain?: VehiclePowertrainView;
}

export type GroundObjectKind = 'item' | 'weapon' | 'corpse' | 'charge' | 'mine';

export interface GroundObject {
  id: string;
  kind: GroundObjectKind;
  pos: Vec2;
  label: string;
  category?: string;
  spec?: string;
  detail?: string;
  status?: string;
  inventory?: BackendInventoryItem[];
  subordination?: SubordinationKind;
  iFieldLevel?: number;
  within5mGate?: boolean;
  facilityChannel?: string;
}

export type DestructionKind = 'crater' | 'foxhole' | 'trench' | 'scorch';

export interface TerrainDestruction {
  id: string;
  kind: DestructionKind;
  pos: Vec2;
  radiusM: number;
  /** 堑壕/散兵坑线的折线点（可选）。 */
  points?: Vec2[];
  createdTick: number;
}

export interface SmokeCloud {
  id: string;
  pos: Vec2;
  radiusM: number;
  createdTick: number;
}

export interface ObjectivePoint {
  id: string;
  name: string;
  center: Vec2;
  radiusM: number;
  owner: Team | null;
  contested: boolean;
  captureProgress: number;
}

export type MissionOutcome = 'ongoing' | 'red_victory' | 'blue_victory' | 'draw';

export interface MissionStatus {
  outcome: MissionOutcome;
  reason: string;
  redObjectives: number;
  blueObjectives: number;
  totalObjectives: number;
  redAliveMen: number;
  blueAliveMen: number;
  redHoldTicks: number;
  blueHoldTicks: number;
  holdTicksRequired: number;
  maxTicks: number;
  legitimacy?: number;
}

export interface ScenarioMeta {
  scenarioTitle: string;
  theaterLabel: string;
  sheetSubtitle: string;
  holdTicksRequired: number;
  maxTicks: number;
}

export interface WorldSnapshot {
  tick: number;
  /** 当前 16s 步长内的走表毫秒（0..16000）。 */
  elapsedMs: number;
  observer: Team;
  units: UnitState[];
  soldiers?: ObservedSoldier[];
  cableLinks?: CableLink[];
  groundObjects: GroundObject[];
  destruction: TerrainDestruction[];
  smoke: SmokeCloud[];
  objectives?: ObjectivePoint[];
  missionStatus?: MissionStatus;
  scenarioMeta?: ScenarioMeta;
  authoritativeSha256?: string;
  night: boolean;
}

// ---------------------------------------------------------------------------
// 走表剧本（回合初账单锁定 + 逐秒渐进兑现）
// ---------------------------------------------------------------------------

export interface UnitKeyframe {
  ms: number;
  pos: Vec2;
  workProgress: number;
  stopExactMs?: number;
}

export type DiscreteChange =
  | { ms: number; type: 'unit'; unitId: number; field: 'soldiers' | 'ammo' | 'suppression'; value: number }
  | { ms: number; type: 'unit_alive'; unitId: number; alive: boolean }
  | { ms: number; type: 'unit_activity'; unitId: number; activity: UnitActivity }
  | { ms: number; type: 'unit_discipline'; unitId: number; discipline: FireDiscipline }
  | { ms: number; type: 'destruction'; item: TerrainDestruction }
  | { ms: number; type: 'smoke'; item: SmokeCloud }
  | { ms: number; type: 'ground_object'; item: GroundObject };

export interface PlaybackLogEntry {
  ms: number;
  text: string;
  kind: StepEventKind | 'fire' | 'casualty';
}

export interface TickPlayback {
  tick: number;
  observer: Team;
  baseline: WorldSnapshot;
  keyframes: Record<number, UnitKeyframe[]>;
  /** v2.2 单兵子实例轨迹（`"S<id>"` -> soldierId），防 NaN 静默丢弃。 */
  soldierKeyframes?: Record<number, UnitKeyframe[]>;
  /** 统一毫秒节奏表（载具动力/换挡/炮塔回转 + 单位动作门）。 */
  unitCadence?: Record<number, BackendCadenceSegment[]>;
  /** 统一毫秒节奏表（单兵姿态过渡/收枪/紧急卧倒/移动门）。 */
  soldierCadence?: Record<number, BackendCadenceSegment[]>;
  /** 本拍权威开火毫秒事件（由 LOS 接触 + 反应门 + 炮塔回转精确算出）。 */
  fireEvents?: Array<{ ms: number; sourceUnitId: number; targetUnitId?: number; category: string }>;
  changes: DiscreteChange[];
  log: PlaybackLogEntry[];
  /** 爆炸毫秒（供 L9 震屏）。 */
  shakeAtMs: number[];
  /** 本拍内执行完毕（停止指令兑现）的无头指令 ID。 */
  completedDirectiveIds: string[];
  /** 本拍内生效的波次 ID。 */
  effectiveWaveIds: string[];
  final: WorldSnapshot;
}

export interface CommandDelayInfo {
  unitId: number;
  distanceM: number;
  remote: boolean;
  delayTicks: number;
  delaySec: number;
}

export interface InitialWorld {
  snapshot: WorldSnapshot;
  waves: WaveDirective[];
  hqUnitId: number;
  directCommandRadiusM: number;
  radioRadiusM: number;
  terrain: TerrainModel;
}

// ---------------------------------------------------------------------------
// 预渲染地形描述（L1/L3 连续底图，严禁网格线）
// ---------------------------------------------------------------------------

export interface TerrainHill {
  center: Vec2;
  radiusM: number;
  heightM: number;
}

export interface TerrainPatch {
  center: Vec2;
  rx: number;
  ry: number;
  rotation: number;
  kind: 'forest' | 'field' | 'marsh';
}

export interface ParsedTerrainBinary {
  version: number;
  rows: number;
  cols: number;
  cellM: number;
  elevationM: Float32Array;
  kind: Uint8Array;
  coverBonus: Float32Array;
  smokeDensity: Float32Array;
}

export interface TerrainModel {
  widthM: number;
  heightM: number;
  hills: TerrainHill[];
  patches: TerrainPatch[];
  river: Vec2[];
  roads: Vec2[][];
  binary?: ParsedTerrainBinary;
}
