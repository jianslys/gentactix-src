// GenTactix V2 frontend · 载具实景检视卡（两页：正交俯视线框图+5项信息[无车况] / 弹药架+内部置物架6×4+油箱容量）

import React from 'react';
import { computeCommandDelay } from '../engine/directives';
import type { SubordinationKind, UnitDetailView, UnitState } from '../engine/types';
import { VehicleWireframeSvg, type IFieldVisualTier } from './RDiagrams';
import { buildVehicleContainerLayout, type GridPlacedItem } from './rCardInventory';
import type { RCardPage } from './RSoldierCard';

export interface RVehicleCardProps {
  unit: UnitState;
  hqUnit?: UnitState;
  directRadiusM?: number;
  detail: UnitDetailView | null;
  subordination: SubordinationKind;
  iFieldLevel: number;
  within5mGate: boolean;
  snapshotClockSeconds?: number;
  activePage?: RCardPage;
}

function formatClockHhMm(sec?: number): string {
  if (sec === undefined) return '--:--';
  const totalMin = Math.floor(sec / 60) % (24 * 60);
  return `${String(Math.floor(totalMin / 60)).padStart(2, '0')}:${String(totalMin % 60).padStart(2, '0')}`;
}

function resolveVehicleModel(detail: UnitDetailView | null, isHostile: boolean, tier: IFieldVisualTier): string {
  if (isHostile && tier === 'low') return '疑似中型装甲目标';
  if (detail?.weapon_id === 'wpn_kwk40_l48') return '中型坦克 · Pz.Kpfw. IV Ausf. G';
  return '装甲载具 · Pz.Kpfw. IV Ausf. G';
}

const VehicleGridSlots: React.FC<{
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
        gridTemplateRows: `repeat(${rows}, 28px)`,
      }}
    >
      {empties.map((c) => (
        <div
          key={`e-${c.x}-${c.y}`}
          className="r-grid-cell"
          style={{ gridColumn: `${c.x + 1} / span 1`, gridRow: `${c.y + 1} / span 1`, height: '28px' }}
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

export const RVehicleCard: React.FC<RVehicleCardProps> = ({
  unit,
  hqUnit,
  directRadiusM = 120,
  detail,
  subordination,
  iFieldLevel,
  within5mGate,
  snapshotClockSeconds,
  activePage = 'overview',
}) => {
  const isHostile = subordination === 'active_hostile';
  const isLockedNonSub = (subordination === 'non_subordinate_ally' || subordination === 'empty_entity') && !within5mGate;
  const redacted = isHostile || isLockedNonSub;
  const iTier: IFieldVisualTier =
    within5mGate || iFieldLevel >= 0.7 ? 'high' : iFieldLevel >= 0.35 ? 'medium' : 'low';

  const vd = !redacted ? detail?.vehicle_damage : undefined;
  const extHints = detail?.external_damage_hints ?? [];
  const callsignText = isHostile && iTier === 'low' ? `未明载具 #${unit.id}` : unit.name;
  const branchText = resolveVehicleModel(detail, isHostile, iTier);
  const unitText = redacted
    ? '未知'
    : (unit.platoonName ?? (unit.platoonId ? `第 ${unit.platoonId} 排` : unit.name));
  const superiorText = redacted
    ? '未知'
    : (unit.superiorUnitName ?? (hqUnit && hqUnit.id !== unit.id ? hqUnit.name : '上级指挥部'));

  const radioIntegrity = vd?.subsystems?.[5] ?? 1.0;
  const delay = hqUnit ? computeCommandDelay(hqUnit, unit, directRadiusM) : undefined;
  const commText = redacted
    ? '未知'
    : radioIntegrity < 0.25
      ? '车载电台损毁 · 失联'
      : iTier === 'low'
        ? `失联 · 截至 ${formatClockHhMm(snapshotClockSeconds)}`
        : delay?.remote
          ? `车载电台 · 延迟 +${delay.delayTicks} 拍 (${delay.delaySec}s)`
          : '车载电台 · 直通 0s';

  const containers = buildVehicleContainerLayout(unit, detail);
  const fuelPct = Math.max(0, Math.min(100, Math.round((containers.fuelCurrentL / containers.fuelCapacityL) * 100)));

  return (
    <div
      className={`r-card-body${iTier === 'low' && !redacted ? ' low-ifield' : ''}`}
      data-testid="r-vehicle-card"
      data-r-card="R-Vehicle"
      data-r-page={activePage}
      data-subordination={subordination}
      data-ifield-tier={iTier}
      data-within-5m={String(within5mGate)}
    >
      {activePage === 'overview' ? (
        <div className="r-page1-grid vehicle" data-testid="r-vehicle-page-overview">
          <VehicleWireframeSvg
            damage={vd}
            tier={iTier}
            redacted={redacted}
            externalHints={extHints}
          />
          {/* 严格 5 项，不写车况 */}
          <div className="r-info-list" data-testid="r-vehicle-info-list">
            <div className="r-info-row">
              <span className="r-info-label">名字呼号</span>
              <span className="r-info-value" data-testid="r-vehicle-callsign">{callsignText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">兵种 / 车型</span>
              <span className="r-info-value" data-testid="r-vehicle-branch">{branchText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">所属单位</span>
              <span className="r-info-value" data-testid="r-vehicle-unit">{unitText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">直属上级单位</span>
              <span className="r-info-value" data-testid="r-vehicle-superior">{superiorText}</span>
            </div>
            <div className="r-info-row">
              <span className="r-info-label">通讯情况</span>
              <span className="r-info-value" data-testid="r-vehicle-comm">{commText}</span>
            </div>
          </div>
        </div>
      ) : redacted ? (
        <div className="r-locked-notice" data-testid="r-vehicle-inventory-locked">
          {isHostile
            ? '活动敌军载具不提供内部弹药架、置物架与油箱透视。'
            : '距离超过 5.0m，靠近至 5.0m 内解锁内部载物检视。'}
        </div>
      ) : (
        <div className="r-inv-stack" data-testid="r-vehicle-page-inventory">
          {/* 弹药架：格子布局 (6×2) */}
          <div className="r-inv-section">
            <div className="r-inv-section-hdr">
              <span>弹药架</span>
              <small>6×2 格</small>
            </div>
            <VehicleGridSlots
              cols={6}
              rows={2}
              items={containers.ammoRack}
              testId="r-vehicle-ammo-rack"
            />
          </div>

          {/* 内部置物架：6×4 */}
          <div className="r-inv-section">
            <div className="r-inv-section-hdr">
              <span>内部置物架</span>
              <small>6×4 格</small>
            </div>
            <VehicleGridSlots
              cols={6}
              rows={4}
              items={containers.interiorRack}
              testId="r-vehicle-interior-rack"
            />
          </div>

          {/* 油箱容量：液位条 + 升数 */}
          <div className="r-inv-section" data-testid="r-vehicle-fuel">
            <div className="r-fuel-box">
              <div className="r-fuel-head">
                <span>油箱容量</span>
                <span data-testid="r-vehicle-fuel-text">
                  {containers.fuelCurrentL} / {containers.fuelCapacityL} L ({fuelPct}%)
                </span>
              </div>
              <div className="r-fuel-track">
                <div
                  className={`r-fuel-fill${fuelPct < 25 ? ' low' : ''}`}
                  style={{ width: `${fuelPct}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
