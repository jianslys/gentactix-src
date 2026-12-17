// GenTactix V2 frontend · 野战手写板 O1 / 钱包 O1A / Q 盘查文书类型定义

import type { BlankSlipId, ExternalStampDept } from '../../ui/FieldSlipCatalog';

export type SlipFlowState = 'stowed' | 'open' | 'slotted';

/** 文书收纳归属容器：O1 手写板首页（存单签单）/ O1A 私人随身钱包（不限类型）/ F1.Z2 工作台 / F1.Z3 整齐叠纸收发卷宗摞 */
export type SlipStowContainer = 'o1_p1' | 'o1a_wallet' | 'f1_z2' | 'f1_z3';

/** O1A 随身钱包可存放的非文书个人物品：钱（现金/军票）与个人私物 */
export type WalletMiscKind = 'currency' | 'personal';

export interface WalletMiscItem {
  id: string;
  kind: WalletMiscKind;
  uiId: string;
  name: string;
  subtitle: string;
  amountText?: string;
  /** 停靠位置：O1A 私人随身钱包 或 F1.Z2 万能工作台 */
  location: 'o1a_wallet' | 'f1_z2';
  benchPos: { x: number; y: number };
  benchZ: number;
  folded: boolean;
}

export interface FieldSlipInstance {
  instanceId: string;
  slipTypeId: BlankSlipId;
  state: SlipFlowState;
  /** 收纳态停靠容器（不再由 signed 硬性绑死，O1A 钱包可存任意已签/未签单据） */
  stowContainer: SlipStowContainer;
  /** 玩家本人是否已落笔自签 */
  signed: boolean;
  /** 所需外部核准部门列表（为空表示自签类现场可救急） */
  requiredStamps: ExternalStampDept[];
  /** 已盖印的外部部门印章列表 */
  appliedStamps: ExternalStampDept[];
  /** 盘查结算去向：归还(return) 或 一次性收缴消耗(consume) */
  settlementMode: 'return' | 'consume';
  /** 是否为对面签发的单向即时生效措施回执（无玩家签字线，点回形针放回手写板第 1 页且不触发待签角标） */
  oneWayMeasure?: boolean;
  archivedOnP1?: boolean;
  /** 当前吸附的 Q1/Q2 槽位 ID（state === 'slotted' 时有效） */
  slottedId?: string;
  boundLabel?: string;
  fields: Record<string, string>;
  bodyText: string;
  /** 在第 1 页待签/回执堆 (O1.P1.PENDING) 或随身钱包 (O1A.BODY) 内的自由堆叠位置 */
  stackPos: { x: number; y: number };
  stackRot: number;
  stackZ: number;
  /** 在 F1.Z2 万能工作台内的自由摆放坐标、层级与折叠态 */
  benchPos: { x: number; y: number };
  benchZ: number;
  folded: boolean;
  /** 独立桌面滞留层 (O1.DESK_LAYER) 内的全局坐标与层级 */
  deskPos: { x: number; y: number };
  zIndex: number;
  returning?: boolean;
}

export interface FieldClipboardStoreState {
  slips: FieldSlipInstance[];
  /** O1A 私人随身钱包内的钱与个人私物（纯 UI 占位，Phase 2/3 将打通拖上 F1.Z2 工作台） */
  walletMiscItems: WalletMiscItem[];
  nextSeq: number;
  topZIndex: number;
  topStackZ: number;
  unseenPendingCount: number;
}
