// GenTactix V2 frontend · 真实视图底部木板卷帘大表 F1 状态库
// 管理 F1.Z1（动态法令 / 友军编制 / 军纪条例 / 业务手册）的“真搬走”架位流转与 F1.Z2 工作台自由摆放/折叠态

export type RefDocKind = 'decree' | 'orbat' | 'regulation' | 'manual';

export interface DecreeRuleItem {
  id: string;
  status: 'allowed' | 'restricted' | 'forbidden';
  label: string;
  detail: string;
}

export interface OrbatUnitEntry {
  id: string;
  unitName: string;
  parentOrg: string;
  callsign: string;
  strengthText: string;
  note: string;
}

export interface F1ReferenceDoc {
  id: string;
  uiId: string;
  kind: RefDocKind;
  title: string;
  shortTag: string;
  subtitle: string;
  /** 真搬走语义：'z1_rack' 在左栏架位；'z2_bench' 已搬上中栏工作台（左栏仅留空架位，不产生副本） */
  location: 'z1_rack' | 'z2_bench';
  benchPos: { x: number; y: number };
  benchZ: number;
  folded: boolean;
  /** 仅法令使用：动态修订号与当前允许/限制/禁止行为清单 */
  decreeRevision?: number;
  decreeRules?: DecreeRuleItem[];
  /** 仅编制名录使用：友军建制与隶属关系核查表 */
  orbatEntries?: OrbatUnitEntry[];
  /** 条例与手册条款列表 */
  clauses?: string[];
}

export interface WoodShutterState {
  refs: F1ReferenceDoc[];
  topBenchZ: number;
}

export function createInitialWoodShutterState(): WoodShutterState {
  const refs: F1ReferenceDoc[] = [
    {
      id: 'ref-decree',
      uiId: 'F1.Z1.DECREE',
      kind: 'decree',
      title: '现行战时法令通告',
      shortTag: '动态法令',
      subtitle: '随战局实时修订 · 核查当前允许与禁止行为',
      location: 'z1_rack',
      benchPos: { x: 24, y: 20 },
      benchZ: 11,
      folded: false,
      decreeRevision: 4,
      decreeRules: [
        {
          id: 'dec-1',
          status: 'allowed',
          label: '允许 · 本排自签外出通行',
          detail: '直属班组白天往返前站，持指挥官自签《外出通行条》可放行',
        },
        {
          id: 'dec-2',
          status: 'allowed',
          label: '允许 · 紫章标准弹药领用',
          detail: '凭军需紫章《物资调拨单》按定额领取步枪弹与野战口粮',
        },
        {
          id: 'dec-3',
          status: 'restricted',
          label: '限制 · 跨建制人员与重械调拨',
          detail: '涉及非本排编制或跨连调动，须同时加盖【上级红章】',
        },
        {
          id: 'dec-4',
          status: 'forbidden',
          label: '禁止 · 无黑章宵禁通行与私藏登记外现金',
          detail: '夜间哨卡无宪兵黑章即扣留；未报备大额现金与违禁私物严禁带过哨',
        },
      ],
    },
    {
      id: 'ref-orbat',
      uiId: 'F1.Z1.ORBAT',
      kind: 'orbat',
      title: '友军编制与隶属名录',
      shortTag: '编制核查',
      subtitle: '核查友军单位所属、番号呼号与签章机关真伪',
      location: 'z1_rack',
      benchPos: { x: 370, y: 24 },
      benchZ: 12,
      folded: false,
      orbatEntries: [
        {
          id: 'orb-1',
          unitName: '第 1 步兵排（本排排部）',
          parentOrg: '第 3 步兵连 · 第 1 营',
          callsign: '桦树-0',
          strengthText: '直属 4 人',
          note: '本级自签权限范围',
        },
        {
          id: 'orb-2',
          unitName: '第 1 / 第 2 步兵班',
          parentOrg: '第 1 步兵排直辖',
          callsign: '桦树-1 / 桦树-2',
          strengthText: '17 人',
          note: '本排下辖步兵建制',
        },
        {
          id: 'orb-3',
          unitName: '第 2 侦察配属小组',
          parentOrg: '营直属侦察排（配属）',
          callsign: '雪鸮-2',
          strengthText: '4 人',
          note: '跨建制配属 · 调动须红章',
        },
        {
          id: 'orb-4',
          unitName: '装甲支援车组（BA-64）',
          parentOrg: '团机动支援连',
          callsign: '铁砧-1',
          strengthText: '1 车 3 人',
          note: '非本排直辖 · 借调须红章',
        },
        {
          id: 'orb-5',
          unitName: '前线第 4 哨卡宪兵组',
          parentOrg: '师直属督战处',
          callsign: '黑盾-4',
          strengthText: '核验机关',
          note: '签发【宪兵黑章】',
        },
        {
          id: 'orb-6',
          unitName: '战区军需第 2 调拨站',
          parentOrg: '团后勤军需处',
          callsign: '粮仓-2',
          strengthText: '补给机关',
          note: '签发【军需紫章】',
        },
      ],
    },
    {
      id: 'ref-regulations',
      uiId: 'F1.Z1.REG',
      kind: 'regulation',
      title: '战地军纪与文书条例',
      shortTag: '军纪条例',
      subtitle: '印章权限口径、单据留存与盘查纪律条款',
      location: 'z1_rack',
      benchPos: { x: 64, y: 120 },
      benchZ: 13,
      folded: true,
      clauses: [
        '第一条：三色外部印章分工——红圆章（上级指挥部）、暗紫方章（军需后勤）、冷黑章（宪兵督战）。',
        '第二条：自签类《外出通行条》可现场应急签发，但跨防区或宵禁通行须补齐宪兵黑章。',
        '第三条：常备凭证（return）核验后归还留底；一次性单据（consume）结案即当场收缴。',
        '第四条：单向处理措施回执无需受检方签字，签发即刻生效并归档留底。',
      ],
    },
    {
      id: 'ref-manual',
      uiId: 'F1.Z1.MANUAL',
      kind: 'manual',
      title: '参谋文书与核验手册',
      shortTag: '业务手册',
      subtitle: '来文处置、盘查四步核对与案台整理流程',
      location: 'z1_rack',
      benchPos: { x: 410, y: 140 },
      benchZ: 14,
      folded: true,
      clauses: [
        '步骤一：先看《现行法令》确认当日允许/禁止行为边界，避免按旧惯例签错单。',
        '步骤二：对照《友军编制名录》核实来文单位番号与隶属关系，识别跨建制或伪造抬头。',
        '步骤三：将需交叉核对的文书、手册与单据摊在 Z2 工作台，用“折叠/展开”按需排阵。',
        '步骤四：重要急件夹入 O1 手写板，随身钱物与常备硬通货收入 O1A 钱包，旧件归回 Z3 纸摞。',
      ],
    },
  ];

  return { refs, topBenchZ: 30 };
}

export function clampBenchPos(x: number, y: number): { x: number; y: number } {
  return {
    x: Math.max(8, Math.min(980, Math.round(x))),
    y: Math.max(8, Math.min(720, Math.round(y))),
  };
}

const DECREE_STATUS_CYCLE: Array<DecreeRuleItem['status']> = ['allowed', 'restricted', 'forbidden'];

/** 切换 F1.Z1 战地法令某一条款的执行档位（允许 -> 限制 -> 禁止）并递增修订号 */
export function cycleDecreeRuleStatus(state: WoodShutterState, ruleId: string): WoodShutterState {
  return {
    ...state,
    refs: state.refs.map((r) => {
      if (r.kind !== 'decree' || !r.decreeRules) return r;
      let changed = false;
      const nextRules = r.decreeRules.map((item) => {
        if (item.id !== ruleId) return item;
        changed = true;
        const idx = DECREE_STATUS_CYCLE.indexOf(item.status);
        const nextStatus = DECREE_STATUS_CYCLE[(idx + 1) % DECREE_STATUS_CYCLE.length]!;
        return { ...item, status: nextStatus };
      });
      if (!changed) return r;
      return { ...r, decreeRevision: (r.decreeRevision ?? 1) + 1, decreeRules: nextRules };
    }),
  };
}

/** 真搬走：将 Z1 架位参照物移至 Z2 工作台（不生成副本） */
export function moveRefToBench(
  state: WoodShutterState,
  refId: string,
  pos?: { x: number; y: number },
): WoodShutterState {
  const nextZ = state.topBenchZ + 1;
  return {
    ...state,
    topBenchZ: nextZ,
    refs: state.refs.map((r) =>
      r.id === refId
        ? {
            ...r,
            location: 'z2_bench',
            folded: false,
            benchPos: pos ? clampBenchPos(pos.x, pos.y) : r.benchPos,
            benchZ: nextZ,
          }
        : r,
    ),
  };
}

/** 归架：将 Z2 工作台上的参照物放回 Z1 原架位 */
export function returnRefToRack(state: WoodShutterState, refId: string): WoodShutterState {
  return {
    ...state,
    refs: state.refs.map((r) => (r.id === refId ? { ...r, location: 'z1_rack' } : r)),
  };
}

export function moveBenchRefPos(
  state: WoodShutterState,
  refId: string,
  x: number,
  y: number,
): WoodShutterState {
  const nextZ = state.topBenchZ + 1;
  return {
    ...state,
    topBenchZ: nextZ,
    refs: state.refs.map((r) =>
      r.id === refId ? { ...r, benchPos: clampBenchPos(x, y), benchZ: nextZ } : r,
    ),
  };
}

export function toggleBenchRefFolded(state: WoodShutterState, refId: string): WoodShutterState {
  const nextZ = state.topBenchZ + 1;
  return {
    ...state,
    topBenchZ: nextZ,
    refs: state.refs.map((r) =>
      r.id === refId ? { ...r, folded: !r.folded, benchZ: nextZ } : r,
    ),
  };
}

/** 动态更新现行法令（修订号 +1 并替换当前允许/限制/禁止条款） */
export function updateActiveDecree(
  state: WoodShutterState,
  nextRules: DecreeRuleItem[],
): WoodShutterState {
  return {
    ...state,
    refs: state.refs.map((r) =>
      r.id === 'ref-decree'
        ? { ...r, decreeRevision: (r.decreeRevision ?? 1) + 1, decreeRules: nextRules }
        : r,
    ),
  };
}
