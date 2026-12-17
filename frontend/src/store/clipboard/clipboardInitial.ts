// GenTactix V2 frontend · 野战手写板初始文书/钱包实例生成与坐标布局辅助

import { BLANK_SLIP_TEMPLATES } from '../../ui/FieldSlipCatalog';
import type {
  FieldClipboardStoreState,
  FieldSlipInstance,
  SlipStowContainer,
  WalletMiscItem,
} from './clipboardTypes';

export function defaultDeskPos(openCount: number): { x: number; y: number } {
  const baseX = typeof window !== 'undefined' && window.innerWidth > 960 ? Math.max(460, window.innerWidth - 820) : 120;
  const offset = (openCount % 6) * 26;
  return {
    x: Math.max(48, baseX - offset),
    y: 76 + offset,
  };
}

export function scatterStackPos(seed: number, wallet = false): { pos: { x: number; y: number }; rot: number } {
  const presets = wallet
    ? [
        { x: 8, y: 10, rot: -2.2 },
        { x: 42, y: 38, rot: 1.8 },
        { x: 16, y: 72, rot: -1.3 },
        { x: 46, y: 96, rot: 2.4 },
        { x: 12, y: 52, rot: -2.8 },
      ]
    : [
        { x: 6, y: 10, rot: -2.0 },
        { x: 32, y: 52, rot: 1.7 },
        { x: 12, y: 96, rot: -1.4 },
        { x: 38, y: 136, rot: 2.3 },
        { x: 10, y: 74, rot: -2.6 },
        { x: 34, y: 32, rot: 1.1 },
      ];
  const p = presets[seed % presets.length]!;
  return { pos: { x: p.x, y: p.y }, rot: p.rot };
}

export function clampDeskPos(x: number, y: number): { x: number; y: number } {
  const maxX = typeof window !== 'undefined' && window.innerWidth > 220 ? window.innerWidth - 110 : 960;
  const maxY = typeof window !== 'undefined' && window.innerHeight > 180 ? window.innerHeight - 90 : 620;
  return {
    x: Math.max(8, Math.min(maxX, Math.round(x))),
    y: Math.max(46, Math.min(maxY, Math.round(y))),
  };
}

export function clampF1BenchPos(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(8, Math.min(980, Math.round(x))),
    y: Math.max(8, Math.min(720, Math.round(y))),
  };
}

const INITIAL_SLIP_PREFILL: Record<string, { fields: Record<string, string>; bodyText: string }> = {
  RECEIPT: {
    fields: {
      'O1.SLIP.RECEIPT.F1': '№ T-104',
      'O1.SLIP.RECEIPT.F2': '测试哨卡 #2',
      'O1.SLIP.RECEIPT.F3': 'RED-HQ 执勤点',
      'O1.SLIP.RECEIPT.F4': 'T#0 00:00',
    },
    bodyText: '测试单据样本，用于核验单证流转与盘查结算。',
  },
  ORDER: {
    fields: {
      'O1.SLIP.ORDER.F1': 'TEST-ORDER-01',
      'O1.SLIP.ORDER.F2': 'RED-INF-1',
      'O1.SLIP.ORDER.F3': 'OBJ-A',
      'O1.SLIP.ORDER.F4': 'T#0 00:00',
    },
    bodyText: '标准测试交接单样本。',
  },
  SUPPLY: {
    fields: {
      'O1.SLIP.SUPPLY.F1': '7.62mm 步枪弹 / 干粮',
      'O1.SLIP.SUPPLY.F2': '300 发 · 12 份',
      'O1.SLIP.SUPPLY.F3': 'М. 沃尔科夫',
      'O1.SLIP.SUPPLY.F4': '师军需 № 77-Б',
    },
    bodyText: '前线补给连核发，凭本联一次性领用消耗。',
  },
  MAIL_IN: {
    fields: {
      'O1.SLIP.MAIL_IN.F1': 'К. 安德烈耶夫 副连长',
      'O1.SLIP.MAIL_IN.F2': '第 3 步兵连前沿阵地',
      'O1.SLIP.MAIL_IN.F3': '1943-10-13 · 军邮 418',
    },
    bodyText: '连部暂抽调不出一挺备用机枪，东桥警戒请第 1 排务必严防夜袭。',
  },
  TELEGRAPH: {
    fields: {
      'O1.SLIP.TELEGRAPH.F1': 'БЕРЁЗА-2 (营部电台)',
      'O1.SLIP.TELEGRAPH.F2': '10-14 04:45',
      'O1.SLIP.TELEGRAPH.F3': '乙种加急 · 松脂口令有效',
    },
    bodyText: '敌零星侦察组可能于晨雾时段渗透南侧浅滩，非持营部红章车辆一律暂扣盘查。',
  },
};

export function createInitialFieldClipboardState(): FieldClipboardStoreState {
  let pendingIdx = 0;
  let signedIdx = 0;

  // 初始仅实例化 9 种常规模板（单向措施回执 O1.SLIP.MEASURE 在盘查结案时动态生成；mail 族归口至 F1.Z3 整齐叠纸摞）
  const baseSlips: FieldSlipInstance[] = BLANK_SLIP_TEMPLATES.filter((t) => t.group !== 'measure').map((tpl, idx) => {
    const isSigned = tpl.group === 'signed';
    const stowContainer: SlipStowContainer =
      tpl.group === 'signed' ? 'o1a_wallet' : tpl.group === 'mail' ? 'f1_z3' : 'o1_p1';
    const scatter = isSigned ? scatterStackPos(signedIdx++, true) : scatterStackPos(pendingIdx++, false);
    const prefill = INITIAL_SLIP_PREFILL[tpl.code];
    return {
      instanceId: `init-${tpl.code.toLowerCase()}`,
      slipTypeId: tpl.id,
      state: 'stowed',
      stowContainer,
      signed: isSigned,
      requiredStamps: [...tpl.requiredStamps],
      appliedStamps: isSigned ? [...tpl.requiredStamps] : [],
      settlementMode: tpl.settlementMode,
      boundLabel:
        tpl.group === 'pending'
          ? '空白待填'
          : isSigned
            ? '已签硬通货'
            : tpl.code === 'MAIL_IN'
              ? '第3连来信'
              : tpl.code === 'TELEGRAPH'
                ? '营部急电'
                : '待发回函',
      fields: prefill ? { ...prefill.fields } : {},
      bodyText: prefill ? prefill.bodyText : '',
      stackPos: scatter.pos,
      stackRot: scatter.rot,
      stackZ: 1 + idx,
      benchPos: { x: 40 + (idx % 4) * 230, y: 24 + Math.floor(idx / 4) * 140 },
      benchZ: 10 + idx,
      folded: false,
      deskPos: { x: 490 + (idx % 4) * 24, y: 76 + (idx % 4) * 24 },
      zIndex: 41 + idx,
    };
  });

  // F1.Z3 整齐叠纸收发与卷宗摞额外预置 2 份留底卷宗
  const z3ExtraDossiers: FieldSlipInstance[] = [
    {
      instanceId: 'z3-dossier-supply',
      slipTypeId: 'O1.SLIP.SUPPLY',
      state: 'stowed',
      stowContainer: 'f1_z3',
      signed: true,
      requiredStamps: ['supply_purple'],
      appliedStamps: ['supply_purple'],
      settlementMode: 'consume',
      boundLabel: '上月军需留底',
      fields: { 'O1.SLIP.SUPPLY.F1': '7.62mm 弹药箱', 'O1.SLIP.SUPPLY.F2': '240 发' },
      bodyText: '团军需第 2 调拨站核发存档联。',
      stackPos: { x: 16, y: 20 },
      stackRot: 0,
      stackZ: 11,
      benchPos: { x: 260, y: 180 },
      benchZ: 18,
      folded: false,
      deskPos: { x: 520, y: 110 },
      zIndex: 49,
    },
    {
      instanceId: 'z3-dossier-letter',
      slipTypeId: 'O1.SLIP.LETTER',
      state: 'stowed',
      stowContainer: 'f1_z3',
      signed: false,
      requiredStamps: ['hq_red'],
      appliedStamps: ['hq_red'],
      settlementMode: 'return',
      boundLabel: '团部通报归档',
      fields: { 'O1.SLIP.LETTER.F1': '第 1 步兵排', 'O1.SLIP.LETTER.F3': '防区换防通告' },
      bodyText: '已盖上级指挥部红圆章，归入卷宗备查。',
      stackPos: { x: 20, y: 36 },
      stackRot: 0,
      stackZ: 12,
      benchPos: { x: 520, y: 180 },
      benchZ: 19,
      folded: false,
      deskPos: { x: 540, y: 130 },
      zIndex: 50,
    },
  ];
  const slips: FieldSlipInstance[] = [...baseSlips, ...z3ExtraDossiers];

  const walletMiscItems: WalletMiscItem[] = [
    {
      id: 'wallet-cash-1',
      kind: 'currency',
      uiId: 'O1A.MONEY',
      name: '战地军票 / 现金',
      subtitle: '随身零钱（占位）',
      amountText: '120 卢布',
      location: 'o1a_wallet',
      benchPos: { x: 760, y: 40 },
      benchZ: 21,
      folded: false,
    },
    {
      id: 'wallet-item-watch',
      kind: 'personal',
      uiId: 'O1A.PERSONAL.1',
      name: '旧银怀表',
      subtitle: '个人私物（占位）',
      location: 'o1a_wallet',
      benchPos: { x: 760, y: 150 },
      benchZ: 22,
      folded: false,
    },
    {
      id: 'wallet-item-photo',
      kind: 'personal',
      uiId: 'O1A.PERSONAL.2',
      name: '家书与旧照片',
      subtitle: '个人私物（占位）',
      location: 'o1a_wallet',
      benchPos: { x: 760, y: 260 },
      benchZ: 23,
      folded: false,
    },
  ];

  return {
    slips,
    walletMiscItems,
    nextSeq: 1,
    topZIndex: 50,
    topStackZ: 20,
    unseenPendingCount: 0,
  };
}
