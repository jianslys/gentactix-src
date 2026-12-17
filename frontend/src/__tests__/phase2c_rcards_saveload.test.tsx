// @vitest-environment jsdom
// GenTactix V2 frontend · Phase 2C 单元测试（R 族双页单兵/载具检视卡 + 5m I 场门 + 存读档 SHA-256 校验）

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(cleanup);
import type { GroundObject, ObservedSoldier, SoldierDetailRecord, UnitDetailView, UnitState } from '../engine/types';
import { REntityCard } from '../ui/REntityCard';
import { RSoldierCard } from '../ui/RSoldierCard';
import { RVehicleCard } from '../ui/RVehicleCard';
import { SaveLoadModal } from '../ui/SaveLoadModal';
import { UnitCardModal } from '../ui/UnitCardModal';

const sampleUnit: UnitState = {
  id: 1,
  name: 'RED-SOLDIER-1',
  team: 'red',
  role: 'platoon_hq',
  platoonId: 1,
  pos: { x: 352, y: 384 },
  soldiers: 1,
  maxSoldiers: 1,
  ammo: 120,
  maxAmmo: 120,
  suppression: 0,
  workProgress: 0,
  discipline: 'return_fire',
  alive: true,
  activity: { type: 'hold' },
};

const sampleSoldier: SoldierDetailRecord = {
  soldier_id: 1,
  name: 'RED-SOLDIER-1-S1',
  roleLabel: '步兵 · 班长',
  alive: true,
  hp: 100,
  max_hp: 100,
  regions: [
    { integrity: 1, cumulative_damage: 0 },
    { integrity: 1, cumulative_damage: 0 },
    { integrity: 1, cumulative_damage: 0 },
    { integrity: 1, cumulative_damage: 0 },
  ],
  bleeding_loss: 0,
  bleed_rate_per_tick: 0,
  suppression: 0,
  inventory: [],
};

const sampleObserved: ObservedSoldier = {
  id: 1,
  callsign: 'RED-SOLDIER-1-S1',
  team: 'red',
  squadId: 1,
  lFieldId: 1,
  pos: { x: 352, y: 384 },
  facingDeg: 0,
  posture: 'active',
  alive: true,
  visTier: 'full',
  slotInSquad: 1,
  dutyRole: 'squad_leader',
  rankTier: 4,
  ageYears: 24,
  inventory: [
    { item_id: 'wpn_kar98k', quantity: 1 },
    { item_id: 'ammo_792x57_ss', quantity: 120 },
    { item_id: 'med_verbandpaeckchen', quantity: 1 },
    { item_id: 'sup_eiserne_portion', quantity: 1 },
    { item_id: 'item_erkennungsmarke', quantity: 1, meta_tag: 'RED-SOLDIER-1-S1' },
  ],
  subordination: 'direct_subordinate',
  iFieldLevel: 0.95,
  within5mGate: true,
};

describe('Phase 2C · R-Family Two-Page Inspector Cards & 5m I-Field Gate', () => {
  it('R-Soldier Page 1 renders anatomical skeleton SVG + exact 6 fields (with 4-level body status)', () => {
    const { rerender } = render(
      <RSoldierCard
        soldier={sampleSoldier}
        observed={sampleObserved}
        unit={sampleUnit}
        subordination="direct_subordinate"
        iFieldLevel={0.95}
        within5mGate={true}
        activePage="overview"
      />,
    );
    expect(screen.getByTestId('r-soldier-anatomy-svg')).toBeTruthy();
    expect(screen.getByTestId('r-soldier-callsign').textContent).toBe('RED-SOLDIER-1-S1');
    expect(screen.getByTestId('r-soldier-branch').textContent).toContain('班长');
    expect(screen.getByTestId('r-soldier-unit').textContent).toBe('RED-SOLDIER-1');
    expect(screen.getByTestId('r-soldier-superior').textContent).toBe('第 1 排');
    expect(screen.getByTestId('r-soldier-comm').textContent).toContain('直通');
    expect(screen.getByTestId('r-soldier-health-status').textContent).toBe('健康');

    rerender(
      <RSoldierCard
        soldier={{
          ...sampleSoldier,
          hp: 65,
          regions: [
            { integrity: 1, cumulative_damage: 0 },
            { integrity: 0.72, cumulative_damage: 12 },
            { integrity: 1, cumulative_damage: 0 },
            { integrity: 1, cumulative_damage: 0 },
          ],
        }}
        observed={undefined}
        unit={sampleUnit}
        subordination="direct_subordinate"
        iFieldLevel={0.95}
        within5mGate={true}
        activePage="overview"
      />,
    );
    expect(screen.getByTestId('r-soldier-health-status').textContent).toBe('受伤');

    rerender(
      <RSoldierCard
        soldier={{ ...sampleSoldier, alive: false, hp: 0 }}
        observed={undefined}
        unit={sampleUnit}
        subordination="direct_subordinate"
        iFieldLevel={0.2}
        within5mGate={false}
        snapshotClockSeconds={24120}
        activePage="overview"
      />,
    );
    expect(screen.getByTestId('r-soldier-health-status').textContent).toBe('死亡');
    expect(screen.getByTestId('r-soldier-comm').textContent).toContain('失联 · 截至');
  });

  it('R-Soldier Page 2 renders hands (3x1 each), 4 belt pouches (1x1 each), 4x3 backpack, and hard-locks ActiveHostile', () => {
    const { rerender } = render(
      <RSoldierCard
        soldier={sampleSoldier}
        observed={sampleObserved}
        unit={sampleUnit}
        subordination="direct_subordinate"
        iFieldLevel={0.95}
        within5mGate={true}
        activePage="inventory"
      />,
    );
    expect(screen.getByTestId('r-soldier-left-hand').getAttribute('data-grid-cols')).toBe('3');
    expect(screen.getByTestId('r-soldier-left-hand').getAttribute('data-grid-rows')).toBe('1');
    expect(screen.getByTestId('r-soldier-right-hand').getAttribute('data-grid-cols')).toBe('3');
    expect(screen.getByTestId('r-soldier-right-hand').getAttribute('data-grid-rows')).toBe('1');
    for (let i = 0; i < 4; i++) {
      expect(screen.getByTestId(`r-soldier-belt-grid-${i}`).getAttribute('data-grid-cols')).toBe('1');
      expect(screen.getByTestId(`r-soldier-belt-grid-${i}`).getAttribute('data-grid-rows')).toBe('1');
    }
    expect(screen.getByTestId('r-soldier-backpack').getAttribute('data-grid-cols')).toBe('4');
    expect(screen.getByTestId('r-soldier-backpack').getAttribute('data-grid-rows')).toBe('3');

    rerender(
      <RSoldierCard
        soldier={sampleSoldier}
        observed={undefined}
        unit={sampleUnit}
        subordination="active_hostile"
        iFieldLevel={1.0}
        within5mGate={false}
        activePage="inventory"
      />,
    );
    expect(screen.getByTestId('soldier-inventory-locked-1')).toBeTruthy();
    expect(screen.queryByTestId('r-soldier-backpack')).toBeNull();
  });

  it('R-Vehicle Page 1 renders wireframe + 5 fields (no vehicle status text) & Page 2 renders ammo rack, 6x4 interior rack, 470L fuel', () => {
    const tankUnit: UnitState = {
      id: 2,
      name: 'RED-TANK-1',
      team: 'red',
      role: 'armored_vehicle',
      platoonId: 1,
      pos: { x: 384, y: 384 },
      soldiers: 5,
      maxSoldiers: 5,
      ammo: 60,
      maxAmmo: 60,
      suppression: 0,
      workProgress: 0,
      discipline: 'fire_at_will',
      alive: true,
      activity: { type: 'hold' },
      isVehicle: true,
    };
    const tankDetail: UnitDetailView = {
      id: 2,
      callsign: 'RED-TANK-1',
      team: 'red',
      pos: { x: 384, y: 384 },
      facing_deg: 0,
      alive: true,
      vis_tier: 'full',
      weapon_id: 'wpn_kwk40_l48',
      ammo_rounds: 60,
      is_vehicle: true,
      vehicle_damage: {
        armor_rha: { front_mm: 80, side_mm: 48, rear_mm: 28, top_mm: 20 },
        subsystems: [1, 0.9, 1, 1, 1, 1, 1, 0.5],
        crew_alive: 5,
        crew_max: 5,
        ammo_cooked_off: false,
        burning: false,
      },
      external_damage_hints: [],
    };

    render(
      <UnitCardModal
        unit={tankUnit}
        hq={sampleUnit}
        directRadiusM={120}
        detail={tankDetail}
        onClose={() => {}}
      />,
    );
    expect(screen.getByTestId('r-vehicle-wireframe-svg')).toBeTruthy();
    expect(screen.getByTestId('r-vehicle-info-list').children.length).toBe(5);
    expect(screen.getByTestId('r-vehicle-superior').textContent).toBe('RED-SOLDIER-1');

    fireEvent.click(screen.getByTestId('r-card-tab-inventory'));
    expect(screen.getByTestId('r-vehicle-ammo-rack').getAttribute('data-grid-cols')).toBe('6');
    expect(screen.getByTestId('r-vehicle-interior-rack').getAttribute('data-grid-cols')).toBe('6');
    expect(screen.getByTestId('r-vehicle-interior-rack').getAttribute('data-grid-rows')).toBe('4');
    expect(screen.getByTestId('r-vehicle-fuel-text').textContent).toContain('235 / 470 L');

    cleanup();
    render(
      <RVehicleCard
        unit={{ ...tankUnit, team: 'blue' }}
        detail={{ ...tankDetail, team: 'blue', vehicle_damage: undefined }}
        subordination="active_hostile"
        iFieldLevel={0.85}
        within5mGate={false}
        activePage="inventory"
      />,
    );
    expect(screen.getByTestId('r-vehicle-inventory-locked')).toBeTruthy();
  });

  it('R-Entity enforces 5m I-field gate for corpses/crates', () => {
    const farCorpse: GroundObject = {
      id: 'inst-1',
      kind: 'corpse',
      pos: { x: 300, y: 300 },
      label: 'fallen_enemy',
      within5mGate: false,
    };
    const { rerender } = render(<REntityCard obj={farCorpse} x={100} y={100} onClose={() => {}} />);
    expect(screen.getByTestId('r-entity-locked')).toBeTruthy();

    const nearCorpse: GroundObject = {
      ...farCorpse,
      within5mGate: true,
      inventory: [{ item_id: 'item_erkennungsmarke', quantity: 1, meta_tag: 'RED-1' }],
    };
    rerender(<REntityCard obj={nearCorpse} x={100} y={100} onClose={() => {}} />);
    expect(screen.getByTestId('r-entity-inventory')).toBeTruthy();
    expect(screen.getByText('item_erkennungsmarke')).toBeTruthy();
  });

  it('SaveLoadModal saves snapshot and verifies authoritative SHA-256 on load', async () => {
    localStorage.clear();
    const sha = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const onSaveWorld = vi.fn().mockResolvedValue({ json: '{"tick":2}', sha256: sha, tick: 2 });
    const onLoadWorld = vi.fn().mockResolvedValue({ ok: true, tick: 2, authoritative_sha256: sha });

    render(
      <SaveLoadModal
        open={true}
        backendMode="http"
        currentTick={2}
        currentSha256={sha}
        onSaveWorld={onSaveWorld}
        onLoadWorld={onLoadWorld}
        onClose={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId('btn-world-save'));
    await waitFor(() => {
      expect(screen.getByTestId('save-load-verify-banner').textContent).toContain('存档成功 T#2');
    });

    const loadBtn = screen.getByRole('button', { name: '读档验真' });
    fireEvent.click(loadBtn);
    await waitFor(() => {
      const banner = screen.getByTestId('save-load-verify-banner');
      expect(banner.getAttribute('data-hash-verified')).toBe('true');
      expect(banner.textContent).toContain('SHA-256 比特一致');
    });
  });
});
