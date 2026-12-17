// GenTactix V2 frontend · 单兵实景检视卡（两页：骨骼透视+6项信息 / 手持3×1+4腰包1×1+背包4×3）

import React from 'react';
import { computeCommandDelay } from '../engine/directives';
import type {
  BackendInventoryItem,
  BodyRegionState,
  ObservedSoldier,
  SoldierDetailRecord,
  SubordinationKind,
  UnitState,
} from '../engine/types';
import { SoldierAnatomySvg, type IFieldVisualTier } from './RDiagrams';
import { buildSoldierContainerLayout, type GridPlacedItem } from './rCardInventory';

export type RCardPage = 'overview' | 'inventory';

export interface RSoldierCardProps {
  soldier: SoldierDetailRecord;
  observed?: ObservedSoldier;
  unit?: UnitState;
  hqUnit?: UnitState;
  directRadiusM?: number;
  subordination: SubordinationKind;
  iFieldLevel: number;
  within5mGate: boolean;
  snapshotClockSeconds?: number;
  activePage?: RCardPage;
}

const DUTY_BRANCH_LABEL: Record<string, string> = {
  squad_leader: '步兵 · 班长',
  radioman: '步兵 · 通讯兵',
  crew: '装甲 · 车组乘员',
  rifleman: '步兵 · 步枪兵',
};

const UNIT_BRANCH_FALLBACK: Record<string, string> = {
  platoon_hq: '步兵 · 排部指挥',
  rifle_squad: '步兵 · 步枪兵',
  infantry_squad: '步兵 · 步枪兵',
  enemy_squad: '步兵 · 步枪兵',
  heavy_weapon_team: '步兵 · 重武器手',
  engineer_squad: '工兵',
  recon_team: '侦察兵',
  armored_vehicle: '装甲兵',
};

function formatClockHhMm(sec?: number): string {
  if (sec === undefined) return '--:--';
  const totalMin = Math.floor(sec / 60) % (24 * 60);
  const hh = String(Math.floor(totalMin / 60)).padStart(2, '0');
  const mm = String(totalMin % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export type BasicBodyStatus = '健康' | '受伤' | '重伤' | '死亡';

export function deriveBasicBodyStatus(
  soldier: SoldierDetailRecord,
  regions: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState],
  bleedRate: number,
): { label: BasicBodyStatus; cls: 'healthy' | 'wounded' | 'severe' | 'dead' } {
  if (!soldier.alive || soldier.hp <= 0) {
    return { label: '死亡', cls: 'dead' };
  }
  const minRegion = Math.min(...regions.map((r) => r.integrity));
  const hpRatio = soldier.hp / Math.max(1, soldier.max_hp);
  if (minRegion < 0.45 || hpRatio < 0.45 || (bleedRate > 0 && minRegion < 0.65)) {
    return { label: '重伤', cls: 'severe' };
  }
  if (minRegion < 0.92 || hpRatio < 0.92 || bleedRate > 0) {
    return { label: '受伤', cls: 'wounded' };
  }
  return { label: '健康', cls: 'healthy' };
}

const GridSlots: React.FC<{
  cols: number;
  rows: number;
  items: GridPlacedItem[];
  testId: string;
}> = ({ cols, rows, items, testId }) => {
  const occupied = new Set<string>();
  for (const it of items) {
    for (let dy = 0; dy < it.h; dy++) {
      for (let dx = 0; dx < it.w; dx++) {
        occupied.add(`${it.x + dx},${it.y + dy}`);
      }
    }
  }
  const empties: Array<{ x: number; y: number }> = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!occupied.has(`${x},${y}`)) empties.push({ x, y });
    }
  }

  return (
    <div
      className="r-grid-board"
      data-testid={testId}
      data-grid-cols={cols}
      data-grid-rows={rows}
      style={{
        gridTemplateColumns: `repeat(${cols}, 1fr)`,
        gridTemplateRows: `repeat(${rows}, 30px)`,
      }}
    >
      {empties.map((c) => (
        <div
          key={`e-${c.x}-${c.y}`}
          className="r-grid-cell"
          style={{ gridColumn: `${c.x + 1} / span 1`, gridRow: `${c.y + 1} / span 1` }}
        />
      ))}
      {items.map((it) => (
        <div
          key={it.key}
          className={`r-grid-item kind-${it.kind}`}
          title={it.title}
          style={{ gridColumn: `${it.x + 1} / span ${it.w}`, gridRow: `${it.y + 1} / span ${it.h}` }}
        >
          <span>{it.label}</span>
          {it.qtyText && <span className="r-grid-item-qty">{it.qtyText}</span>}
        </div>
      ))}
    </div>
  );
};

export const RSoldierCard: React.FC<RSoldierCardProps> = ({
  soldier,
  observed,
  unit,
  hqUnit,
  directRadiusM = 120,
  subordination,
  iFieldLevel,
  within5mGate,
  snapshotClockSeconds,
  activePage = 'overview',
}) => {
  const isHostile = subordination === 'active_hostile';
  const isLockedNonSub = subordination === 'non_subordinate_ally' && !within5mGate;
  const redacted = isHostile || isLockedNonSub;
  const iTier: IFieldVisualTier =
    within5mGate || iFieldLevel >= 0.7 ? 'high' : iFieldLevel >= 0.35 ? 'medium' : 'low';

  const regions: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState] =
    observed?.regions ?? soldier.regions;
  const bleedRate = observed?.bleedRatePerTick ?? soldier.bleed_rate_per_tick;
  const bodyStatus = deriveBasicBodyStatus(soldier, regions, bleedRate);

  const callsignText = redacted
    ? `未明单兵 #${soldier.soldier_id}`
    : (observed?.callsign ?? soldier.name ?? `${unit?.name ?? '单兵'}-S${soldier.soldier_id}`);

  const branchText = observed?.dutyRole
    ? (DUTY_BRANCH_LABEL[observed.dutyRole] ?? observed.dutyRole)
    : (soldier.roleLabel ?? (unit ? (UNIT_BRANCH_FALLBACK[unit.role] ?? '步兵') : '步兵'));

  const unitText = redacted ? '未知' : (unit?.name ?? `编制 #${observed?.squadId ?? 1}`);
  const superiorText = redacted
    ? '未知'
    : (unit?.superiorUnitName ??
      (hqUnit && unit && hqUnit.id !== unit.id
        ? hqUnit.name
        : unit?.platoonName ?? (unit?.platoonId ? `第 ${unit.platoonId} 排` : '上级指挥部')));

  const delay = unit && hqUnit ? computeCommandDelay(hqUnit, unit, directRadiusM) : undefined;
  const commText = redacted
    ? '未知'
    : iTier === 'low'
      ? `失联 · 截至 ${formatClockHhMm(snapshotClockSeconds)}`
      : delay?.remote
        ? `无线电 · 延迟 +${delay.delayTicks} 拍 (${delay.delaySec}s)`
        : '直通 · 0s';

  const backendInv: BackendInventoryItem[] = observed?.inventory ?? [];
  const legacyInv = soldier.inventory ?? [];
  const containers = buildSoldierContainerLayout(backendInv, legacyInv, observed?.weaponId);

  return (
    <div
      className={`r-card-body${iTier === 'low' && !redacted ? ' low-ifield' : ''}`}
      data-testid={`soldier-detail-${soldier.soldier_id}`}
      data-r-card="R-Soldier"
      data-r-page={activePage}
      data-subordination={subordination}
      data-ifield-tier={iTier}
      data-within-5m={String(within5mGate)}
    >
      {activePage === 'overview' ? (
        <div className="r-page1-grid" data-testid="r-soldier-page-overview">
          <SoldierAnatomySvg
            regions={regions}
            tier={iTier}
            redacted={redacted}
            alive={soldier.alive}
          />
          <div className="r-info-list" data-testid="r-soldier-info-list">
            <div className="r-info-row">
              <span className="r-info-label">名字呼号</span>
              <span className="r-info-value" data-testid="r-soldier-callsign">{callsignText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">兵种</span>
              <span className="r-info-value" data-testid="r-soldier-branch">{branchText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">所属单位</span>
              <span className="r-info-value" data-testid="r-soldier-unit">{unitText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">直属上级单位</span>
              <span className="r-info-value" data-testid="r-soldier-superior">{superiorText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">通讯情况</span>
              <span className="r-info-value" data-testid="r-soldier-comm">{commText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">基本身体状态</span>
              <span
                className={`r-health-badge ${bodyStatus.cls}`}
                data-testid="r-soldier-health-status"
              >
                {bodyStatus.label}
              </span>
            </div>
          </div>
        </div>
      ) : redacted ? (
        <div
          className="r-locked-notice"
          data-testid={`soldier-inventory-locked-${soldier.soldier_id}`}
        >
          {isHostile
            ? '活动敌军单兵不提供物品栏透视。'
            : '非直属友军距离超过 5.0m，靠近至 5.0m 内解锁物品栏查看。'}
        </div>
      ) : (
        <div className="r-inv-stack" data-testid={`soldier-inventory-${soldier.soldier_id}`}>
          {/* 手持：每只手横排 3×1 */}
          <div className="r-inv-section" data-testid="r-soldier-hands">
            <div className="r-inv-section-hdr">
              <span>手持</span>
              <small>左手 3×1 · 右手 3×1</small>
            </div>
            <div className="r-hands-row">
              <div>
                <div className="r-subslot-label">左手</div>
                <GridSlots
                  cols={3}
                  rows={1}
                  items={containers.leftHand}
                  testId="r-soldier-left-hand"
                />
              </div>
              <div>
                <div className="r-subslot-label">右手</div>
                <GridSlots
                  cols={3}
                  rows={1}
                  items={containers.rightHand}
                  testId="r-soldier-right-hand"
                />
              </div>
            </div>
          </div>

          {/* 腰挂：4 个独立 1×1 小包 */}
          <div className="r-inv-section" data-testid="r-soldier-belt">
            <div className="r-inv-section-hdr">
              <span>腰挂</span>
              <small>4 个独立小包 · 每包 1×1</small>
            </div>
            <div className="r-belt-row">
              {containers.beltPouches.map((pouchItem, idx) => (
                <div key={idx} className="r-belt-pouch" data-testid={`r-soldier-belt-pouch-${idx}`}>
                  <span className="r-belt-pouch-title">小包 {idx + 1}</span>
                  <GridSlots
                    cols={1}
                    rows={1}
                    items={pouchItem ? [pouchItem] : []}
                    testId={`r-soldier-belt-grid-${idx}`}
                  />
                </div>
              ))}
            </div>
          </div>

          {/* 背包：4×3 */}
          <div className="r-inv-section" data-testid="r-soldier-backpack-section">
            <div className="r-inv-section-hdr">
              <span>背包</span>
              <small>4×3</small>
            </div>
            <GridSlots
              cols={4}
              rows={3}
              items={containers.backpack}
              testId="r-soldier-backpack"
            />
          </div>
        </div>
      )}
    </div>
  );
};
