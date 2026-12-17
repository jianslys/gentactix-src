// GenTactix V2 frontend · Mock 单位详表与 I 场构建辅助

import { distance } from './directives';
import { VISION_RADIUS_M } from './scenario';
import type {
  IFieldTriplet,
  Team,
  TerrainDestruction,
  TerrainModel,
  UnitDetailView,
  UnitState,
  VisTier,
} from './types';

const SOLDIER_NAMES_RED = [
  '林致远', '陈默', '周启明', '张铁柱', '李卫国', '王振华', '赵子龙', '孙立人', '刘伯承', '吴佩孚',
];
const SOLDIER_NAMES_BLUE = [
  '汉斯·穆勒', '卡尔·施密特', '弗里茨·韦伯', '奥托·克鲁格', '海因茨·迈尔', '鲁道夫·贝克', '保罗·霍夫曼', '库尔特·瓦格纳', '马克斯·费舍尔',
];

export function buildMockUnitDetail(u: UnitState): UnitDetailView {
  const isVeh = Boolean(u.isVehicle || u.role === 'armored_vehicle');
  if (isVeh) {
    return {
      id: u.id,
      callsign: u.name,
      team: u.team,
      role: u.role,
      pos: { ...u.pos },
      facing_deg: u.facingDeg ?? 0,
      alive: u.alive,
      vis_tier: 'full',
      men: u.soldiers,
      hp: u.hp ?? 300,
      suppression: u.suppression / 10,
      posture: u.posture ?? 'active',
      is_vehicle: true,
      vehicle_damage: {
        armor_rha: { front_mm: 50, side_mm: 30, rear_mm: 17.5, top_mm: 12.5 },
        subsystems: [1, 1, 1, 1, 1, 1, 1, 1],
        crew_alive: u.soldiers,
        crew_max: u.maxSoldiers,
        ammo_cooked_off: false,
        burning: false,
      },
    };
  }

  const rolePool =
    u.role === 'platoon_hq'
      ? ['排长', '副排长/通信', '卫生员', '传令兵']
      : ['班长', '轻机枪手', '副机枪手', '突击手', '精准射手', '掷弹兵', '步枪兵', '步枪兵', '弹药手'];
  const namePool = u.team === 'blue' ? SOLDIER_NAMES_BLUE : SOLDIER_NAMES_RED;

  const soldiers = Array.from({ length: u.maxSoldiers }, (_, idx) => {
    const alive = idx < u.soldiers;
    const wounded = alive && idx === 0 && u.suppression > 15;
    const roleLabel = rolePool[idx] ?? '步枪兵';
    const sName = namePool[(u.id * 7 + idx) % namePool.length] ?? `士兵 #${idx + 1}`;
    const isLeader = idx === 0;
    const isMg = roleLabel.includes('轻机枪手');
    const isMedic = roleLabel.includes('卫生员');
    const isRadio = roleLabel.includes('通信');

    const inventory = [
      {
        id: `inv-${u.id}-${idx}-w`,
        name: isLeader ? 'MP40 冲锋枪' : isMg ? 'MG42 通用机枪' : 'Kar98k 步枪',
        count: '1 支',
        category: 'weapon' as const,
        status: alive ? '完好待发' : '遗落地面',
      },
      {
        id: `inv-${u.id}-${idx}-a`,
        name: isLeader ? '9mm 弹匣 (32发)' : isMg ? '7.92mm 弹链盒 (50发)' : '7.92mm 桥夹弹袋 (5发/夹)',
        count: isLeader ? '4 匣' : isMg ? '3 盒' : '8 夹',
        category: 'ammo' as const,
        status: u.ammo > 40 ? '充足' : '偏紧',
      },
      {
        id: `inv-${u.id}-${idx}-g`,
        name: 'M24 长柄手榴弹',
        count: isLeader ? '2 枚' : '1 枚',
        category: 'weapon' as const,
        status: '可投掷',
      },
      {
        id: `inv-${u.id}-${idx}-m`,
        name: isMedic ? '野战急救包（大）' : '单兵止血急救包',
        count: isMedic ? '4 组' : '1 组',
        category: 'medical' as const,
        status: '未开封',
      },
      {
        id: `inv-${u.id}-${idx}-t`,
        name: isLeader ? '6×30 炮队望远镜' : isRadio ? 'Torn.Fu.d2 野战电台' : '工兵折叠铁锹',
        count: '1 具',
        category: 'gear' as const,
        status: '在位',
      },
    ];

    return {
      soldier_id: idx + 1,
      name: sName,
      roleLabel,
      alive,
      hp: alive ? (wounded ? 6.5 : 11.1) : 0,
      max_hp: 11.1,
      regions: [
        { integrity: alive ? 1.0 : 0.0, cumulative_damage: 0 },
        { integrity: alive ? (wounded ? 0.55 : 1.0) : 0.0, cumulative_damage: wounded ? 4.5 : 0 },
        { integrity: alive ? 1.0 : 0.0, cumulative_damage: 0 },
        { integrity: alive ? 1.0 : 0.0, cumulative_damage: 0 },
      ] as UnitDetailView['soldiers'] extends Array<infer S> ? S extends { regions: infer R } ? R : never : never,
      bleeding_loss: wounded ? 12 : 0,
      bleed_rate_per_tick: wounded ? 1.4 : 0,
      suppression: u.suppression / 10,
      inventory,
    };
  });

  return {
    id: u.id,
    callsign: u.name,
    team: u.team,
    role: u.role,
    pos: { ...u.pos },
    facing_deg: u.facingDeg ?? 0,
    alive: u.alive,
    vis_tier: 'full',
    men: u.soldiers,
    hp: u.hp ?? u.soldiers * 11.1,
    suppression: u.suppression / 10,
    posture: u.posture ?? 'active',
    ammo_rounds: u.ammo,
    is_vehicle: false,
    soldiers,
  };
}

export function buildMockIField(
  observer: Team,
  terrain: TerrainModel,
  units: UnitState[],
  destruction: TerrainDestruction[],
): IFieldTriplet {
  const rows = Math.round(terrain.heightM / 8);
  const cols = Math.round(terrain.widthM / 8);
  const n = rows * cols;
  const i_intel = new Array<number>(n).fill(0);
  const i_vis_tier = new Array<VisTier>(n).fill('hidden');
  const h_blast = new Array<number>(n).fill(0);
  const i_threat = new Array<number>(n).fill(0);
  const friendlies = units.filter((u) => u.alive && u.team === observer);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * 8 + 4;
      const y = r * 8 + 4;
      const idx = r * cols + c;
      let maxIntel = 0;
      for (const f of friendlies) {
        const d = distance(f.pos, { x, y });
        if (d <= VISION_RADIUS_M) {
          maxIntel = Math.max(maxIntel, Math.max(0.18, 1 - (d / VISION_RADIUS_M) * 0.75));
        }
      }
      i_intel[idx] = maxIntel;
      i_vis_tier[idx] = maxIntel >= 0.75 ? 'full' : maxIntel >= 0.45 ? 'spotted' : maxIntel >= 0.2 ? 'suspected' : 'hidden';
    }
  }
  for (const dest of destruction) {
    const c = Math.max(0, Math.min(cols - 1, Math.floor(dest.pos.x / 8)));
    const r = Math.max(0, Math.min(rows - 1, Math.floor(dest.pos.y / 8)));
    h_blast[r * cols + c] = 0.85;
    i_threat[r * cols + c] = 0.85;
  }
  return {
    kind: 'i',
    observer_team: observer,
    rows,
    cols,
    cell_m: 8.0,
    values: i_threat,
    i_intel,
    i_vis_tier,
    h_blast,
    i_threat,
  };
}
