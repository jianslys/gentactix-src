// GenTactix V2 frontend · 野战手写板 O1 全量空纸条模板、多部门外部签章定义与活页索引目录

export type BlankSlipId =
  | 'O1.SLIP.PASS'
  | 'O1.SLIP.LETTER'
  | 'O1.SLIP.REQ'
  | 'O1.SLIP.RECEIPT'
  | 'O1.SLIP.ORDER'
  | 'O1.SLIP.SUPPLY'
  | 'O1.SLIP.MAIL_IN'
  | 'O1.SLIP.TELEGRAPH'
  | 'O1.SLIP.MAIL_OUT'
  | 'O1.SLIP.MEASURE';

export type SlipZoneGroup = 'pending' | 'signed' | 'mail' | 'measure';

/** 多部门外部印章色差分层：红圆章(上级指挥部) / 暗紫方章(军需后勤) / 冷硬黑章(宪兵督战) */
export type ExternalStampDept = 'hq_red' | 'supply_purple' | 'mp_black';

export interface ExternalStampMeta {
  dept: ExternalStampDept;
  label: string;
  shortLabel: string;
  shape: 'circle' | 'square' | 'rect';
  color: string;
}

export const EXTERNAL_STAMP_META: Record<ExternalStampDept, ExternalStampMeta> = {
  hq_red: {
    dept: 'hq_red',
    label: '上级指挥部核准章（红圆）',
    shortLabel: '指挥红章',
    shape: 'circle',
    color: '#9b2c24',
  },
  supply_purple: {
    dept: 'supply_purple',
    label: '军需后勤验放章（暗紫方）',
    shortLabel: '军需紫章',
    shape: 'square',
    color: '#5a3269',
  },
  mp_black: {
    dept: 'mp_black',
    label: '宪兵 / 督战核验章（冷黑）',
    shortLabel: '宪兵黑章',
    shape: 'rect',
    color: '#1b1d20',
  },
};

export interface BlankSlipField {
  id: string;
  label: string;
}

export interface BlankSlipTemplate {
  id: BlankSlipId;
  code: string;
  title: string;
  subtitle: string;
  formNo: string;
  group: SlipZoneGroup;
  statusTag: string;
  paperStyle: 'order' | 'memo' | 'mail' | 'telegraph' | 'measure';
  /** 需要外部盖章背书的部门列表（为空表示自签类文书，现场可救急） */
  requiredStamps: ExternalStampDept[];
  /** 盘查核验结算去向：归还(return) 或 一次性收缴消耗(consume) */
  settlementMode: 'return' | 'consume';
  fields: BlankSlipField[];
  bodyLines: number;
  stampId: string;
  stampLabel: string;
}

/** 全量空白文书/纸条模板（含 9 种常规空纸条 + 单向措施回执单） */
export const BLANK_SLIP_TEMPLATES: BlankSlipTemplate[] = [
  // 第 1 页待签空纸条（3 种）
  {
    id: 'O1.SLIP.PASS',
    code: 'PASS',
    title: '外出通行条',
    subtitle: 'ПРОПУСК · 自签可救急 / 哨卡核验单据',
    formNo: '表格 № П-01',
    group: 'pending',
    statusTag: '待签空纸条',
    paperStyle: 'order',
    requiredStamps: [],
    settlementMode: 'consume',
    fields: [
      { id: 'O1.SLIP.PASS.F1', label: '持证士兵' },
      { id: 'O1.SLIP.PASS.F2', label: '兵籍编号' },
      { id: 'O1.SLIP.PASS.F3', label: '前往地点' },
      { id: 'O1.SLIP.PASS.F4', label: '有效时窗' },
      { id: 'O1.SLIP.PASS.F5', label: '携行武器' },
      { id: 'O1.SLIP.PASS.F6', label: '通行口令' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.PASS.STAMP',
    stampLabel: '值班排长签字栏',
  },
  {
    id: 'O1.SLIP.LETTER',
    code: 'LETTER',
    title: '正式公函',
    subtitle: '凭上级指挥部红章背书生效',
    formNo: '表格 № С-04',
    group: 'pending',
    statusTag: '待签空纸条',
    paperStyle: 'order',
    requiredStamps: ['hq_red'],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.LETTER.F1', label: '收文机关' },
      { id: 'O1.SLIP.LETTER.F2', label: '公函文号' },
      { id: 'O1.SLIP.LETTER.F3', label: '发文事由' },
      { id: 'O1.SLIP.LETTER.F4', label: '密级标识' },
    ],
    bodyLines: 3,
    stampId: 'O1.SLIP.LETTER.STAMP',
    stampLabel: '拟文人落款',
  },
  {
    id: 'O1.SLIP.REQ',
    code: 'REQ',
    title: '请示 / 调动单',
    subtitle: '须经军需或上级核章准行',
    formNo: '表格 № Р-07',
    group: 'pending',
    statusTag: '待签空纸条',
    paperStyle: 'memo',
    requiredStamps: ['hq_red'],
    settlementMode: 'consume',
    fields: [
      { id: 'O1.SLIP.REQ.F1', label: '请示类别' },
      { id: 'O1.SLIP.REQ.F2', label: '涉及人员' },
      { id: 'O1.SLIP.REQ.F3', label: '申请理由' },
      { id: 'O1.SLIP.REQ.F4', label: '附注事项' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.REQ.STAMP',
    stampLabel: '请示人签押',
  },

  // O1A 已签钱包初始样张（3 种）
  {
    id: 'O1.SLIP.RECEIPT',
    code: 'RECEIPT',
    title: '哨卡核验回执联',
    subtitle: '常备通行凭证（含宪兵黑章）',
    formNo: '表格 № К-11',
    group: 'signed',
    statusTag: '已签归档',
    paperStyle: 'memo',
    requiredStamps: ['mp_black'],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.RECEIPT.F1', label: '原单编号' },
      { id: 'O1.SLIP.RECEIPT.F2', label: '交接点位' },
      { id: 'O1.SLIP.RECEIPT.F3', label: '接收单位' },
      { id: 'O1.SLIP.RECEIPT.F4', label: '核验时间' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.RECEIPT.STAMP',
    stampLabel: '留底签押位',
  },
  {
    id: 'O1.SLIP.ORDER',
    code: 'ORDER',
    title: '任务交接单',
    subtitle: '防区防务移交凭证（含上级红章）',
    formNo: '表格 № А-09',
    group: 'signed',
    statusTag: '已签归档',
    paperStyle: 'order',
    requiredStamps: ['hq_red'],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.ORDER.F1', label: '任务代号' },
      { id: 'O1.SLIP.ORDER.F2', label: '移交班组' },
      { id: 'O1.SLIP.ORDER.F3', label: '接防地域' },
      { id: 'O1.SLIP.ORDER.F4', label: '生效时间' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.ORDER.STAMP',
    stampLabel: '接防指挥官签押',
  },
  {
    id: 'O1.SLIP.SUPPLY',
    code: 'SUPPLY',
    title: '物资调拨 / 领用单',
    subtitle: '军需核准凭证（含军需紫章）',
    formNo: '表格 № Н-15',
    group: 'signed',
    statusTag: '已签归档',
    paperStyle: 'memo',
    requiredStamps: ['supply_purple'],
    settlementMode: 'consume',
    fields: [
      { id: 'O1.SLIP.SUPPLY.F1', label: '物资品名' },
      { id: 'O1.SLIP.SUPPLY.F2', label: '核准数量' },
      { id: 'O1.SLIP.SUPPLY.F3', label: '领用人员' },
      { id: 'O1.SLIP.SUPPLY.F4', label: '库房批号' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.SUPPLY.STAMP',
    stampLabel: '领用经手签字',
  },

  // 第 2 页邮件箱空纸条（3 种）
  {
    id: 'O1.SLIP.MAIL_IN',
    code: 'MAIL_IN',
    title: '战地来信 / 三角军邮',
    subtitle: 'ПОЛЕВАЯ ПОЧТА · 前线来信登记单',
    formNo: '军邮 № ПЧ-19',
    group: 'mail',
    statusTag: '来信空纸条',
    paperStyle: 'mail',
    requiredStamps: [],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.MAIL_IN.F1', label: '寄信人' },
      { id: 'O1.SLIP.MAIL_IN.F2', label: '发信地址' },
      { id: 'O1.SLIP.MAIL_IN.F3', label: '战地邮戳' },
    ],
    bodyLines: 4,
    stampId: 'O1.SLIP.MAIL_IN.STAMP',
    stampLabel: '军邮审查戳位',
  },
  {
    id: 'O1.SLIP.TELEGRAPH',
    code: 'TELEGRAPH',
    title: '战地电报纸',
    subtitle: 'ТЕЛЕГРАММА · 加密译电抄件',
    formNo: '电报 № ТЛ-08',
    group: 'mail',
    statusTag: '电报空纸条',
    paperStyle: 'telegraph',
    requiredStamps: [],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.TELEGRAPH.F1', label: '电台呼号' },
      { id: 'O1.SLIP.TELEGRAPH.F2', label: '发报时间' },
      { id: 'O1.SLIP.TELEGRAPH.F3', label: '密级电码' },
    ],
    bodyLines: 4,
    stampId: 'O1.SLIP.TELEGRAPH.STAMP',
    stampLabel: '译电员核对签位',
  },
  {
    id: 'O1.SLIP.MAIL_OUT',
    code: 'MAIL_OUT',
    title: '回信 / 拟写信纸',
    subtitle: 'ИСХОДЯЩЕЕ · 军邮回执与战地家书',
    formNo: '发函 № ИС-12',
    group: 'mail',
    statusTag: '写信空纸条',
    paperStyle: 'mail',
    requiredStamps: [],
    settlementMode: 'consume',
    fields: [
      { id: 'O1.SLIP.MAIL_OUT.F1', label: '收信方' },
      { id: 'O1.SLIP.MAIL_OUT.F2', label: '关联来信' },
      { id: 'O1.SLIP.MAIL_OUT.F3', label: '信件标题' },
    ],
    bodyLines: 4,
    stampId: 'O1.SLIP.MAIL_OUT.STAMP',
    stampLabel: '发信人落款',
  },

  {
    id: 'O1.SLIP.MEASURE',
    code: 'MEASURE',
    title: '处理措施通知回执',
    subtitle: '单向签发 · 即时生效',
    formNo: '回执 № М-00',
    group: 'measure',
    statusTag: '单向已生效回执',
    paperStyle: 'measure',
    requiredStamps: ['mp_black'],
    settlementMode: 'return',
    fields: [
      { id: 'O1.SLIP.MEASURE.F1', label: '签发机关' },
      { id: 'O1.SLIP.MEASURE.F2', label: '关联清单' },
      { id: 'O1.SLIP.MEASURE.F3', label: '核验结论' },
      { id: 'O1.SLIP.MEASURE.F4', label: '执行措施' },
    ],
    bodyLines: 2,
    stampId: 'O1.SLIP.MEASURE.STAMP',
    stampLabel: '签发机关公章栏',
  },
];

export const SLIP_BY_ID: Record<BlankSlipId, BlankSlipTemplate> = Object.fromEntries(
  BLANK_SLIP_TEMPLATES.map((s) => [s.id, s]),
) as Record<BlankSlipId, BlankSlipTemplate>;

export interface SquadRosterEntry {
  slotIndex: number;
  rowId: string;
  pageId: string;
  serial: string;
  name: string;
  rank: string;
  role: string;
  status: string;
  origin: string;
  bioNote: string;
  weaponNote: string;
}

export const SQUAD_ROSTER_SLOTS: SquadRosterEntry[] = [
  {
    slotIndex: 1,
    rowId: 'O1.P2.ROW.1',
    pageId: 'O1.P4.1',
    serial: '№ 01',
    name: 'А. 伊万诺夫',
    rank: '中士',
    role: '班长',
    status: '在位',
    origin: '梁赞州 · 1941 年入伍',
    bioNote: '1943 年渡河战斗荣立战功一次，无慢性伤病',
    weaponNote: 'PPSh-41 冲锋枪 #3814 · 战备通行证在身',
  },
  {
    slotIndex: 2,
    rowId: 'O1.P2.ROW.2',
    pageId: 'O1.P4.2',
    serial: '№ 02',
    name: 'П. 索科洛夫',
    rank: '上等兵',
    role: '机枪手',
    status: '在位',
    origin: '图拉州 · 1942 年入伍',
    bioNote: '左肩旧擦伤已愈，射击考核甲等',
    weaponNote: 'DP-27 轻机枪 #1192 · 配 4 弹盘',
  },
  {
    slotIndex: 3,
    rowId: 'O1.P2.ROW.3',
    pageId: 'O1.P4.3',
    serial: '№ 03',
    name: 'С. 莫罗佐夫',
    rank: '列兵',
    role: '步枪手',
    status: '在位',
    origin: '斯摩棱斯克 · 1942 年入伍',
    bioNote: '熟悉丛林侦察与工兵掩体掘进',
    weaponNote: '莫辛-纳甘步枪 #7405 · 工兵锹全',
  },
  {
    slotIndex: 4,
    rowId: 'O1.P2.ROW.4',
    pageId: 'O1.P4.4',
    serial: '№ 04',
    name: 'М. 沃尔科夫',
    rank: '列兵',
    role: '卫生/通信员',
    status: '在位',
    origin: '雅罗斯拉夫尔 · 1943 年入伍',
    bioNote: '完成野战包扎复训，随队负责无线电中继',
    weaponNote: '纳甘转轮手枪 #2091 · 卫生包及密码本',
  },
];

export interface EquipmentRosterEntry {
  slotIndex: number;
  rowId: string;
  pageId: string;
  code: string;
  name: string;
  category: string;
  qtyPlaceholder: string;
  caliberSpec: string;
  rangeSpec: string;
  allocationSpec: string;
  maintenanceNote: string;
}

export const EQUIPMENT_ROSTER_SLOTS: EquipmentRosterEntry[] = [
  {
    slotIndex: 1,
    rowId: 'O1.P3.ROW.1',
    pageId: 'O1.P5.1',
    code: 'EQ-01',
    name: '制式步枪',
    category: '轻武器',
    qtyPlaceholder: '7 支',
    caliberSpec: '7.62×54mmR 凸缘弹',
    rangeSpec: '有效 400 m · 表尺 2000 m',
    allocationSpec: '每名步枪手 1 支 · 配 120 发基数弹药',
    maintenanceNote: '渡河湿气较重，每日操课后清拭枪机并薄涂防锈油。',
  },
  {
    slotIndex: 2,
    rowId: 'O1.P3.ROW.2',
    pageId: 'O1.P5.2',
    code: 'EQ-02',
    name: '班用冲锋枪',
    category: '自动火器',
    qtyPlaceholder: '2 支',
    caliberSpec: '7.62×25mm 托卡列夫手枪弹',
    rangeSpec: '近战 150 m · 71 发弹鼓 / 35 发弹匣',
    allocationSpec: '正副班长配发 · 优先保障渡口近距警戒',
    maintenanceNote: '弹鼓弹簧忌长时间满压，休整时核验复进簧张力。',
  },
  {
    slotIndex: 3,
    rowId: 'O1.P3.ROW.3',
    pageId: 'O1.P5.3',
    code: 'EQ-03',
    name: '破片手榴弹',
    category: '弹药',
    qtyPlaceholder: '18 枚',
    caliberSpec: 'F-1 铸铁破片型（3.5 秒延时引信）',
    rangeSpec: '投掷 30 m · 破片杀伤半径 15 m',
    allocationSpec: '每班定额 18 枚 · 引信单独防潮密封携行',
    maintenanceNote: '交战前再行装入引信，防潮蜡纸破损件不得领用。',
  },
  {
    slotIndex: 4,
    rowId: 'O1.P3.ROW.4',
    pageId: 'O1.P5.4',
    code: 'EQ-04',
    name: '空白通行条 / 军需包',
    category: '行政与补给',
    qtyPlaceholder: '12 份',
    caliberSpec: 'П-01 / С-04 制式油印纸本',
    rangeSpec: '第 114 营作训科统一领用签发',
    allocationSpec: '排部常备 12 份 · 损毁及作废须投入销毁归档',
    maintenanceNote: '印泥盒随钱包保存，重要公函仍须营部红章核准方生效。',
  },
];

// O1 删除邮件箱页后共 11 页：P1 存单签单堆 / P2 班组名册 / P3 物资装备名册 / P4-7 单兵档案 / P8-11 军械手册
export const TOTAL_CLIPBOARD_PAGES = 3 + SQUAD_ROSTER_SLOTS.length + EQUIPMENT_ROSTER_SLOTS.length;
