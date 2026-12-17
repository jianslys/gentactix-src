// GenTactix V2 frontend · 指挥指令产生、作战条令与双表分流权威类型定义 (SPEC_COMMAND_DIRECTIVES_UX)

import type { Vec2 } from '../engine/types';

export type LineDirectiveKind = 'move' | 'retreat' | 'overwatch';
export type PointTaskKind = 'move' | 'retreat' | 'overwatch' | 'fire';
export type PointCommandKind = 'build_instance' | 'lay_cable';
export type AreaEventKind =
  | 'patrol'
  | 'rest'
  | 'demine'
  | 'lay_mines'
  | 'construct'
  | 'medical'
  | 'resupply';

export type AnyDirectiveKind = LineDirectiveKind | PointTaskKind | PointCommandKind | AreaEventKind;
export type BuildInstanceTemplate = 'heavy_weapon' | 'bunker' | 'foxhole' | 'radio_post';

export type FireRoe = 'fire_at_will' | 'return_fire' | 'hold_fire';
export type MoveDoctrine = 'fast' | 'normal' | 'stealth';
export type RetreatDoctrine = 'orderly' | 'flee';
export type DropPolicy = 'none' | 'heavy_weapons' | 'supplies';

export interface CombatDoctrine {
  roe: FireRoe;
  moveStance: MoveDoctrine;
  conserveAmmo?: boolean;
  retreatMode?: RetreatDoctrine;
  dropPolicy?: DropPolicy;
}

export type CommandTableKind = 'wave_ledger' | 'aux_command_ledger';
export type PromotedGeometryKind = 'polyline' | 'point' | 'cable_link' | 'polygon';
export type CommandStatus =
  | 'draft_promoted'
  | 'signed_locked'
  | 'in_transit'
  | 'active'
  | 'revoking'
  | 'revoked';

export interface UnitClipSchedule {
  startSec: number;
  endSec?: number;
}

export const DEFAULT_DAY_START_SEC = 23400; // 06:30:00
export const DEFAULT_WAVE_SPAN_SEC = 600; // 10 min

export function parseClockSec(text: string | undefined, fallbackSec: number): number {
  if (!text) return fallbackSec;
  const trimmed = text.trim();
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (!m) return fallbackSec;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] ? Number(m[3]) : 0;
  if (hh > 23 || mm > 59 || ss > 59) return fallbackSec;
  return hh * 3600 + mm * 60 + ss;
}

export function formatClockSec(sec: number): string {
  const clamped = Math.max(0, Math.min(86399, Math.round(sec)));
  const hh = Math.floor(clamped / 3600);
  const mm = Math.floor((clamped % 3600) / 60);
  const ss = clamped % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export interface PromotedCommandGraphic {
  id: string;
  targetTable: CommandTableKind;
  geometryKind: PromotedGeometryKind;
  /** 线为连通局部线段烘焙后的连续点列；面为闭合顶点列；点为单点；拉电缆存起止点 */
  points: Vec2[];
  /** 原草稿局部标识快照（纯追溯用途，M3 擦除草稿绝不影响已转正 points） */
  sourceDraftIds?: string[];
  cableInstanceIds?: [string, string];
  /** 仅线图例使用：+1 / -1 标识折线法向的正面朝向，可在波次表翻面 */
  frontSide?: 1 | -1;
  directiveKind: AnyDirectiveKind;
  buildInstanceTemplate?: BuildInstanceTemplate;
  /** 射击类区分轻武器(起止时间) vs 重武器(轮数 + 起时间) */
  weaponClass?: 'light' | 'heavy';
  heavyFireRounds?: number;
  unitIds: number[];
  /** PR 时间线每支部队的独立起止时间（默认落在该波次表起时间，Alt 拖可单改） */
  unitSchedules?: Record<number, UnitClipSchedule>;
  doctrine: CombatDoctrine;
  /** 仅波次表项使用 */
  waveId?: string;
  startTimeText?: string;
  endTimeText?: string;
  /** 波次签发后锁死不可撤；附属表允许设为 'revoking' -> 'revoked' */
  status: CommandStatus;
  /** 预计通信抵达毫秒延迟（仅用于 UI 传达标签展示） */
  commDelayMs?: number;
}

export interface DirectiveOptionMeta {
  kind: AnyDirectiveKind;
  label: string;
  short: string;
  targetTable: CommandTableKind;
  buildTemplate?: BuildInstanceTemplate;
  weaponClass?: 'light' | 'heavy';
  badgeSymbol: string;
  category: 'line' | 'point_task' | 'point_eng' | 'area';
}

export const LINE_DIRECTIVE_OPTIONS: ReadonlyArray<DirectiveOptionMeta> = [
  {
    kind: 'move',
    label: '移动到哪里',
    short: '移动',
    targetTable: 'wave_ledger',
    badgeSymbol: '▸',
    category: 'line',
  },
  {
    kind: 'retreat',
    label: '往哪里撤退',
    short: '撤退',
    targetTable: 'wave_ledger',
    badgeSymbol: '↶',
    category: 'line',
  },
  {
    kind: 'overwatch',
    label: '警戒哪',
    short: '警戒',
    targetTable: 'wave_ledger',
    badgeSymbol: '⌓',
    category: 'line',
  },
];

export const POINT_DIRECTIVE_OPTIONS: ReadonlyArray<DirectiveOptionMeta> = [
  {
    kind: 'move',
    label: '移动到哪里（单点）',
    short: '定点移动',
    targetTable: 'wave_ledger',
    badgeSymbol: '◎',
    category: 'point_task',
  },
  {
    kind: 'retreat',
    label: '往哪里撤退（单点）',
    short: '撤退点',
    targetTable: 'wave_ledger',
    badgeSymbol: '↶',
    category: 'point_task',
  },
  {
    kind: 'overwatch',
    label: '警戒（哨点）',
    short: '哨点警戒',
    targetTable: 'wave_ledger',
    badgeSymbol: '△',
    category: 'point_task',
  },
  {
    kind: 'fire',
    label: '射击 · 轻武器（起止时间）',
    short: '轻武器射击',
    targetTable: 'wave_ledger',
    weaponClass: 'light',
    badgeSymbol: '⌖',
    category: 'point_task',
  },
  {
    kind: 'fire',
    label: '射击 · 重武器（轮数+起时间）',
    short: '重武器射击',
    targetTable: 'wave_ledger',
    weaponClass: 'heavy',
    badgeSymbol: '✦',
    category: 'point_task',
  },
  {
    kind: 'build_instance',
    label: '放置/建造 · 重武器阵位',
    short: '架重武器',
    targetTable: 'aux_command_ledger',
    buildTemplate: 'heavy_weapon',
    badgeSymbol: '⛨',
    category: 'point_eng',
  },
  {
    kind: 'build_instance',
    label: '放置/建造 · 掩体碉堡',
    short: '建碉堡',
    targetTable: 'aux_command_ledger',
    buildTemplate: 'bunker',
    badgeSymbol: '⬠',
    category: 'point_eng',
  },
  {
    kind: 'build_instance',
    label: '放置/建造 · 散兵坑',
    short: '挖散兵坑',
    targetTable: 'aux_command_ledger',
    buildTemplate: 'foxhole',
    badgeSymbol: '⊔',
    category: 'point_eng',
  },
  {
    kind: 'build_instance',
    label: '放置/建造 · 电台/观察哨',
    short: '设电台',
    targetTable: 'aux_command_ledger',
    buildTemplate: 'radio_post',
    badgeSymbol: '☍',
    category: 'point_eng',
  },
  {
    kind: 'lay_cable',
    label: '两实例拉电缆（选A再点B）',
    short: '拉电缆',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '⚡',
    category: 'point_eng',
  },
];

export const AREA_DIRECTIVE_OPTIONS: ReadonlyArray<DirectiveOptionMeta> = [
  {
    kind: 'patrol',
    label: '巡逻边界',
    short: '巡逻',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '⟳',
    category: 'area',
  },
  {
    kind: 'rest',
    label: '休整边界',
    short: '休整',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '⌂',
    category: 'area',
  },
  {
    kind: 'demine',
    label: '扫雷 / 拆除边界',
    short: '扫雷拆除',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '✕',
    category: 'area',
  },
  {
    kind: 'lay_mines',
    label: '布雷区域',
    short: '布雷',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '✶',
    category: 'area',
  },
  {
    kind: 'construct',
    label: '挖掘 / 修建区域',
    short: '挖掘修建',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '⚒',
    category: 'area',
  },
  {
    kind: 'medical',
    label: '战地救护 / 医疗区',
    short: '战地救护',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '✚',
    category: 'area',
  },
  {
    kind: 'resupply',
    label: '补给与搜刮区',
    short: '补给搜刮',
    targetTable: 'aux_command_ledger',
    badgeSymbol: '◫',
    category: 'area',
  },
];

export const ROE_META: Record<FireRoe, string> = {
  fire_at_will: '自由开火',
  return_fire: '仅还击',
  hold_fire: '严禁开火',
};

export const MOVE_STANCE_META: Record<MoveDoctrine, string> = {
  fast: '快速',
  normal: '正常',
  stealth: '隐蔽',
};

export const RETREAT_MODE_META: Record<RetreatDoctrine, string> = {
  orderly: '有序撤退',
  flee: '直接跑路',
};

export const DROP_POLICY_META: Record<DropPolicy, string> = {
  none: '不抛弃',
  heavy_weapons: '弃重武器',
  supplies: '弃补给',
};

export const BUILD_TEMPLATE_LABEL: Record<BuildInstanceTemplate, string> = {
  heavy_weapon: '重武器阵位',
  bunker: '掩体碉堡',
  foxhole: '散兵坑',
  radio_post: '野战电台',
};

export function directiveLabel(
  kind: AnyDirectiveKind,
  tpl?: BuildInstanceTemplate,
  weaponClass?: 'light' | 'heavy',
): string {
  if (kind === 'build_instance' && tpl) return `建造${BUILD_TEMPLATE_LABEL[tpl]}`;
  if (kind === 'fire') return weaponClass === 'heavy' ? '重武器射击' : '轻武器射击';
  const all = [...LINE_DIRECTIVE_OPTIONS, ...POINT_DIRECTIVE_OPTIONS, ...AREA_DIRECTIVE_OPTIONS];
  return all.find((o) => o.kind === kind)?.short ?? kind;
}

export function defaultDoctrineForKind(kind: AnyDirectiveKind): CombatDoctrine {
  if (kind === 'overwatch' || kind === 'fire') {
    return { roe: 'fire_at_will', moveStance: 'normal', conserveAmmo: false };
  }
  if (kind === 'retreat') {
    return {
      roe: 'return_fire',
      moveStance: 'fast',
      conserveAmmo: false,
      retreatMode: 'orderly',
      dropPolicy: 'none',
    };
  }
  if (kind === 'rest' || kind === 'medical') {
    return { roe: 'return_fire', moveStance: 'stealth', conserveAmmo: true };
  }
  return { roe: 'return_fire', moveStance: 'normal', conserveAmmo: false };
}
