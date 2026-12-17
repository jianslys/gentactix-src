// GenTactix V2 frontend · R 族第二页物品栏容器排布引擎
// 单兵：左手(横3×1) + 右手(横3×1) + 腰挂(4个独立1×1小包) + 背包(4×3)；暂不做身着穿戴
// 载具：弹药架(6×2格) + 内部置物架(6×4格) + 油箱容量(L)

import type { BackendInventoryItem, SoldierInventoryItem, UnitDetailView, UnitState } from '../engine/types';

export interface GridPlacedItem {
  key: string;
  itemId: string;
  label: string;
  qtyText?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'weapon' | 'ammo' | 'medical' | 'supply' | 'gear' | 'tool';
  title: string;
}

export interface SoldierContainerLayout {
  leftHand: GridPlacedItem[];
  rightHand: GridPlacedItem[];
  /** 严格 4 个独立腰挂小包，每个只能容纳 1 格 (1×1) */
  beltPouches: Array<GridPlacedItem | null>;
  /** 背包固定 4×3 (4列×3行) */
  backpack: GridPlacedItem[];
}

export interface VehicleContainerLayout {
  /** 弹药架 6×2 格子 */
  ammoRack: GridPlacedItem[];
  /** 内部置物架 6×4 格子 */
  interiorRack: GridPlacedItem[];
  fuelCurrentL: number;
  fuelCapacityL: number;
}

interface ItemMeta {
  label: string;
  kind: GridPlacedItem['kind'];
  w: number;
  h: number;
  preferZone: 'rightHand' | 'leftHand' | 'belt' | 'backpack';
}

const ITEM_META: Record<string, ItemMeta> = {
  wpn_kar98k: { label: 'Kar98k', kind: 'weapon', w: 3, h: 1, preferZone: 'rightHand' },
  wpn_mp40: { label: 'MP40', kind: 'weapon', w: 2, h: 1, preferZone: 'rightHand' },
  wpn_mg42: { label: 'MG42', kind: 'weapon', w: 3, h: 1, preferZone: 'rightHand' },
  wpn_luger_p08: { label: 'P08手枪', kind: 'weapon', w: 2, h: 1, preferZone: 'rightHand' },
  wpn_walther_p38: { label: 'P38手枪', kind: 'weapon', w: 2, h: 1, preferZone: 'rightHand' },
  wpn_g43: { label: 'G43步枪', kind: 'weapon', w: 3, h: 1, preferZone: 'rightHand' },
  ammo_792x57_ss: { label: '7.92弹', kind: 'ammo', w: 1, h: 1, preferZone: 'belt' },
  ammo_9x19_m08_ball: { label: '9mm弹', kind: 'ammo', w: 1, h: 1, preferZone: 'belt' },
  med_verbandpaeckchen: { label: '急救包', kind: 'medical', w: 1, h: 1, preferZone: 'belt' },
  item_erkennungsmarke: { label: '铭牌', kind: 'gear', w: 1, h: 1, preferZone: 'belt' },
  grenade_m24: { label: 'M24手榴弹', kind: 'ammo', w: 1, h: 1, preferZone: 'belt' },
  sup_eiserne_portion: { label: '野战干粮', kind: 'supply', w: 2, h: 1, preferZone: 'backpack' },
  gear_shovel: { label: '工兵铲', kind: 'tool', w: 1, h: 2, preferZone: 'backpack' },
  gear_mess_tin: { label: '铝饭盒', kind: 'supply', w: 2, h: 1, preferZone: 'backpack' },
  gear_gasmask_can: { label: '防毒筒', kind: 'gear', w: 1, h: 2, preferZone: 'backpack' },
};

function resolveItemMeta(itemId: string, fallbackName?: string, category?: string): ItemMeta {
  const exact = ITEM_META[itemId];
  if (exact) return exact;
  if (itemId.startsWith('wpn_') || category === 'weapon') {
    return { label: fallbackName ?? itemId.replace(/^wpn_/, ''), kind: 'weapon', w: 3, h: 1, preferZone: 'rightHand' };
  }
  if (itemId.startsWith('ammo_') || category === 'ammo') {
    return { label: fallbackName ?? itemId.replace(/^ammo_/, ''), kind: 'ammo', w: 1, h: 1, preferZone: 'belt' };
  }
  if (itemId.startsWith('med_') || category === 'medical') {
    return { label: fallbackName ?? '急救包', kind: 'medical', w: 1, h: 1, preferZone: 'belt' };
  }
  if (itemId.startsWith('sup_')) {
    return { label: fallbackName ?? itemId.replace(/^sup_/, ''), kind: 'supply', w: 2, h: 1, preferZone: 'backpack' };
  }
  return { label: fallbackName ?? itemId.slice(0, 8), kind: 'gear', w: 1, h: 1, preferZone: 'backpack' };
}

function packIntoGrid(
  grid: boolean[][],
  cols: number,
  rows: number,
  w: number,
  h: number,
): { x: number; y: number } | null {
  const cw = Math.min(w, cols);
  const ch = Math.min(h, rows);
  for (let y = 0; y <= rows - ch; y++) {
    for (let x = 0; x <= cols - cw; x++) {
      let ok = true;
      for (let dy = 0; dy < ch && ok; dy++) {
        for (let dx = 0; dx < cw; dx++) {
          if (grid[y + dy]![x + dx]) {
            ok = false;
            break;
          }
        }
      }
      if (ok) {
        for (let dy = 0; dy < ch; dy++) {
          for (let dx = 0; dx < cw; dx++) {
            grid[y + dy]![x + dx] = true;
          }
        }
        return { x, y };
      }
    }
  }
  return null;
}

function makeGrid(cols: number, rows: number): boolean[][] {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => false));
}

export function buildSoldierContainerLayout(
  backendInv: BackendInventoryItem[],
  legacyInv: SoldierInventoryItem[],
  fallbackWeaponId?: string,
): SoldierContainerLayout {
  const rightGrid = makeGrid(3, 1);
  const leftGrid = makeGrid(3, 1);
  const packGrid = makeGrid(4, 3);

  const leftHand: GridPlacedItem[] = [];
  const rightHand: GridPlacedItem[] = [];
  const beltPouches: Array<GridPlacedItem | null> = [null, null, null, null];
  const backpack: GridPlacedItem[] = [];

  const normalized: Array<{ id: string; name?: string; qty?: string; category?: string; note?: string }> =
    backendInv.length > 0
      ? backendInv.map((it) => ({
          id: it.item_id,
          qty: it.quantity > 1 ? `×${it.quantity}` : undefined,
          note: it.meta_tag ?? undefined,
        }))
      : legacyInv.map((it) => ({
          id: it.id,
          name: it.name,
          qty: it.count,
          category: it.category,
          note: it.status,
        }));

  if (normalized.length === 0 && fallbackWeaponId) {
    normalized.push({ id: fallbackWeaponId });
  }

  normalized.forEach((raw, idx) => {
    const meta = resolveItemMeta(raw.id, raw.name, raw.category);
    const title = `${meta.label}${raw.qty ? ` ${raw.qty}` : ''}${raw.note ? ` (${raw.note})` : ''}`;

    if (meta.preferZone === 'rightHand') {
      const pos = packIntoGrid(rightGrid, 3, 1, meta.w, 1);
      if (pos) {
        rightHand.push({
          key: `rh-${idx}`,
          itemId: raw.id,
          label: meta.label,
          qtyText: raw.qty,
          x: pos.x,
          y: pos.y,
          w: Math.min(meta.w, 3),
          h: 1,
          kind: meta.kind,
          title,
        });
        return;
      }
      const lPos = packIntoGrid(leftGrid, 3, 1, meta.w, 1);
      if (lPos) {
        leftHand.push({
          key: `lh-${idx}`,
          itemId: raw.id,
          label: meta.label,
          qtyText: raw.qty,
          x: lPos.x,
          y: lPos.y,
          w: Math.min(meta.w, 3),
          h: 1,
          kind: meta.kind,
          title,
        });
        return;
      }
    }

    if (meta.preferZone === 'belt' && meta.w === 1 && meta.h === 1) {
      const freeBeltIdx = beltPouches.findIndex((p) => p === null);
      if (freeBeltIdx !== -1) {
        beltPouches[freeBeltIdx] = {
          key: `belt-${idx}`,
          itemId: raw.id,
          label: meta.label,
          qtyText: raw.qty,
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          kind: meta.kind,
          title,
        };
        return;
      }
    }

    const pPos = packIntoGrid(packGrid, 4, 3, meta.w, meta.h);
    if (pPos) {
      backpack.push({
        key: `bp-${idx}`,
        itemId: raw.id,
        label: meta.label,
        qtyText: raw.qty,
        x: pPos.x,
        y: pPos.y,
        w: Math.min(meta.w, 4),
        h: Math.min(meta.h, 3),
        kind: meta.kind,
        title,
      });
    }
  });

  return { leftHand, rightHand, beltPouches, backpack };
}

export function buildVehicleContainerLayout(
  unit: UnitState,
  detail: UnitDetailView | null,
): VehicleContainerLayout {
  const ammoGrid = makeGrid(6, 2);
  const rackGrid = makeGrid(6, 4);
  const ammoRack: GridPlacedItem[] = [];
  const interiorRack: GridPlacedItem[] = [];

  const totalMainShells = Math.max(0, detail?.ammo_rounds ?? unit.ammo ?? 0);
  const apShells = Math.ceil(totalMainShells * 0.6);
  const heShells = Math.max(0, totalMainShells - apShells);

  const ammoEntries: Array<{ id: string; label: string; qty: string; w: number; h: number }> = [];
  if (apShells > 0) {
    const bundles = Math.min(4, Math.max(1, Math.ceil(apShells / 12)));
    const per = Math.ceil(apShells / bundles);
    let rem = apShells;
    for (let i = 0; i < bundles && rem > 0; i++) {
      const cnt = Math.min(per, rem);
      rem -= cnt;
      ammoEntries.push({ id: `ap-${i}`, label: '75mm 穿甲', qty: `×${cnt}`, w: 2, h: 1 });
    }
  }
  if (heShells > 0) {
    const bundles = Math.min(2, Math.max(1, Math.ceil(heShells / 12)));
    const per = Math.ceil(heShells / bundles);
    let rem = heShells;
    for (let i = 0; i < bundles && rem > 0; i++) {
      const cnt = Math.min(per, rem);
      rem -= cnt;
      ammoEntries.push({ id: `he-${i}`, label: '75mm 高爆', qty: `×${cnt}`, w: 2, h: 1 });
    }
  }
  ammoEntries.push({ id: 'mg-belt-1', label: '7.92 弹箱', qty: '×1500', w: 1, h: 1 });
  ammoEntries.push({ id: 'mg-belt-2', label: '7.92 弹箱', qty: '×1500', w: 1, h: 1 });

  ammoEntries.forEach((entry, idx) => {
    const pos = packIntoGrid(ammoGrid, 6, 2, entry.w, entry.h);
    if (pos) {
      ammoRack.push({
        key: `ar-${idx}`,
        itemId: entry.id,
        label: entry.label,
        qtyText: entry.qty,
        x: pos.x,
        y: pos.y,
        w: entry.w,
        h: entry.h,
        kind: 'ammo',
        title: `${entry.label} ${entry.qty}`,
      });
    }
  });

  const stowageEntries: Array<{ id: string; label: string; qty?: string; w: number; h: number; kind: GridPlacedItem['kind'] }> = [
    { id: 'veh_tool_kit', label: '随车工具箱', w: 2, h: 2, kind: 'tool' },
    { id: 'veh_spare_track', label: '备用履带节', qty: '×4', w: 2, h: 1, kind: 'gear' },
    { id: 'veh_medkit', label: '车组急救箱', w: 2, h: 1, kind: 'medical' },
    { id: 'veh_ration_box', label: '车组口粮箱', qty: '×5', w: 2, h: 1, kind: 'supply' },
    { id: 'veh_flare_kit', label: '信号弹筒', qty: '×6', w: 1, h: 1, kind: 'ammo' },
    { id: 'veh_radio_tube', label: '备用电台管', w: 1, h: 1, kind: 'gear' },
  ];

  stowageEntries.forEach((entry, idx) => {
    const pos = packIntoGrid(rackGrid, 6, 4, entry.w, entry.h);
    if (pos) {
      interiorRack.push({
        key: `ir-${idx}`,
        itemId: entry.id,
        label: entry.label,
        qtyText: entry.qty,
        x: pos.x,
        y: pos.y,
        w: entry.w,
        h: entry.h,
        kind: entry.kind,
        title: `${entry.label}${entry.qty ? ` ${entry.qty}` : ''}`,
      });
    }
  });

  const fuelCapacityL = Math.max(
    1,
    Math.round(detail?.fuel_capacity_liters ?? detail?.powertrain?.fuel_capacity_liters ?? unit.fuelCapacityLiters ?? 470),
  );
  const backendFuel = detail?.fuel_liters ?? detail?.powertrain?.fuel_liters ?? unit.fuelLiters;
  const fuelIntegrity = detail?.vehicle_damage?.subsystems?.[7] ?? 1.0;
  const fuelCurrentL =
    backendFuel !== undefined
      ? Math.max(0, Math.min(fuelCapacityL, Math.round(backendFuel)))
      : Math.max(0, Math.round(fuelCapacityL * fuelIntegrity));

  return { ammoRack, interiorRack, fuelCurrentL, fuelCapacityL };
}
