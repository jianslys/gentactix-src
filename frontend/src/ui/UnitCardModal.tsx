// GenTactix V2 frontend · R 族单兵 / 载具双页检视浮窗外壳（软墨纸面/制图双皮，无旧白表壳）

import React, { useEffect, useState } from 'react';
import type {
  SoldierDetailRecord,
  SubordinationKind,
  UnitDetailView,
  UnitState,
} from '../engine/types';
import { useGameOptional } from '../store/gameContext';
import { RSoldierCard, type RCardPage } from './RSoldierCard';
import { RVehicleCard } from './RVehicleCard';

export const UNIT_ROLE_LABELS: Record<string, string> = {
  platoon_hq: '排部指挥组',
  rifle_squad: '步兵班',
  enemy_squad: '敌步兵班',
  infantry_squad: '步兵班',
  heavy_weapon_team: '重火力组',
  engineer_squad: '工兵班',
  armored_vehicle: '装甲车组',
  recon_team: '侦察组',
};

export interface UnitCardModalProps {
  unit: UnitState;
  selectedSoldierId?: number;
  hq?: UnitState;
  directRadiusM: number;
  detail: UnitDetailView | null;
  onClose: () => void;
}

function buildFallbackSoldier(unit: UnitState): SoldierDetailRecord {
  return {
    soldier_id: 1,
    name: `${unit.name}-S1`,
    roleLabel: unit.role === 'platoon_hq' ? '步兵 · 指挥员' : '步兵 · 步枪兵',
    alive: unit.alive && unit.soldiers > 0,
    hp: unit.alive ? (unit.hp ?? 100) : 0,
    max_hp: unit.maxHp ?? 100,
    regions: [
      { integrity: unit.alive ? 1 : 0, cumulative_damage: 0 },
      { integrity: unit.alive ? 1 : 0, cumulative_damage: 0 },
      { integrity: unit.alive ? 1 : 0, cumulative_damage: 0 },
      { integrity: unit.alive ? 1 : 0, cumulative_damage: 0 },
    ],
    bleeding_loss: 0,
    bleed_rate_per_tick: 0,
    suppression: unit.suppression / 10,
    inventory: [],
  };
}

/** 实景点击单兵或载具直接弹出的双页 R 族检视浮窗 */
export const UnitCardModal: React.FC<UnitCardModalProps> = ({
  unit,
  selectedSoldierId,
  hq,
  directRadiusM,
  detail,
  onClose,
}) => {
  const game = useGameOptional();
  const [activePage, setActivePage] = useState<RCardPage>('overview');
  const [dragPos, setDragPos] = useState<{ x: number; y: number }>({ x: 24, y: 56 });
  const [dragging, setDragging] = useState<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    setActivePage('overview');
  }, [unit.id, selectedSoldierId]);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (ev: PointerEvent) => {
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
      const nx = Math.max(8, Math.min(vw - 420, dragging.ox + (ev.clientX - dragging.sx)));
      const ny = Math.max(8, Math.min(vh - 120, dragging.oy + (ev.clientY - dragging.sy)));
      setDragPos({ x: nx, y: ny });
    };
    const onUp = () => setDragging(null);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragging]);

  const isVehicle = Boolean(unit.isVehicle || unit.role === 'armored_vehicle');
  const squadObservedSoldiers = (game?.displaySnapshot?.soldiers ?? []).filter((s) => s.squadId === unit.id);
  const detailSoldiers = detail?.soldiers ?? [];

  const targetObserved =
    (selectedSoldierId !== undefined
      ? squadObservedSoldiers.find((s) => s.id === selectedSoldierId || s.slotInSquad === selectedSoldierId)
      : undefined) ??
    squadObservedSoldiers.find((s) => s.alive) ??
    squadObservedSoldiers[0];

  const targetSoldier: SoldierDetailRecord =
    (selectedSoldierId !== undefined
      ? detailSoldiers.find((s) => s.soldier_id === selectedSoldierId)
      : undefined) ??
    (targetObserved
      ? detailSoldiers.find(
          (s) => s.soldier_id === targetObserved.slotInSquad || s.soldier_id === targetObserved.id,
        )
      : undefined) ??
    detailSoldiers[0] ??
    buildFallbackSoldier(unit);

  const subordination: SubordinationKind =
    (isVehicle ? detail?.subordination : (targetObserved?.subordination ?? detail?.subordination)) ??
    (unit.team === 'red' ? 'direct_subordinate' : 'active_hostile');
  const iFieldLevel =
    (isVehicle ? detail?.i_field_level : (targetObserved?.iFieldLevel ?? detail?.i_field_level)) ??
    (unit.team === 'red' ? 1.0 : 0.6);
  const within5mGate =
    (isVehicle ? detail?.within_5m_gate : (targetObserved?.within5mGate ?? detail?.within_5m_gate)) ?? false;
  const snapshotClockSeconds = isVehicle
    ? detail?.snapshot_clock_seconds
    : (targetObserved?.snapshotClockSeconds ?? detail?.snapshot_clock_seconds);

  const headerTitle = isVehicle
    ? unit.name
    : (targetObserved?.callsign ?? targetSoldier.name ?? unit.name);

  return (
    <section
      className="r-card-win"
      data-testid="unit-card-modal"
      data-r-kind={isVehicle ? 'vehicle' : 'soldier'}
      style={{ left: `${dragPos.x}px`, top: `${dragPos.y}px` }}
    >
      <header
        className="r-card-header"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          setDragging({ sx: e.clientX, sy: e.clientY, ox: dragPos.x, oy: dragPos.y });
        }}
      >
        <div className="r-card-title">{headerTitle}</div>
        <div className="r-card-hdr-right">
          <div className="r-card-tabs" role="tablist" aria-label="信息分页">
            <button
              type="button"
              role="tab"
              aria-selected={activePage === 'overview'}
              data-testid="r-card-tab-overview"
              className={`r-card-tab${activePage === 'overview' ? ' active' : ''}`}
              onClick={() => setActivePage('overview')}
            >
              {isVehicle ? '结构' : '状态'}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activePage === 'inventory'}
              data-testid="r-card-tab-inventory"
              className={`r-card-tab${activePage === 'inventory' ? ' active' : ''}`}
              onClick={() => setActivePage('inventory')}
            >
              物品栏
            </button>
          </div>
          <button
            type="button"
            className="r-card-close"
            data-testid="unit-card-close"
            aria-label="关闭"
            onClick={onClose}
          >
            ×
          </button>
        </div>
      </header>

      {isVehicle ? (
        <RVehicleCard
          unit={unit}
          hqUnit={hq}
          directRadiusM={directRadiusM}
          detail={detail}
          subordination={subordination}
          iFieldLevel={iFieldLevel}
          within5mGate={within5mGate}
          snapshotClockSeconds={snapshotClockSeconds}
          activePage={activePage}
        />
      ) : (
        <RSoldierCard
          soldier={targetSoldier}
          observed={targetObserved}
          unit={unit}
          hqUnit={hq}
          directRadiusM={directRadiusM}
          subordination={subordination}
          iFieldLevel={iFieldLevel}
          within5mGate={within5mGate}
          snapshotClockSeconds={snapshotClockSeconds}
          activePage={activePage}
        />
      )}
    </section>
  );
};
