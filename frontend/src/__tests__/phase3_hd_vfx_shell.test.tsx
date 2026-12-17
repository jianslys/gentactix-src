// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getInkBakerCacheStats } from '../ui/inkBaker';
import { computeFirstOrderRecoil, pickSoldierPoseKey } from '../render/pixiHdEntities';
import { computeTankDynamicAttitude, computeTiltBlendPlan, sampleTerrainElevationM } from '../render/pixiTankRig';
import { WorldSpaceVfxPool } from '../render/worldSpaceVfxPool';
import { DemoShellOverlays } from '../ui/DemoShellOverlays';
import type { ObservedSoldier, WorldSnapshot } from '../engine/types';

afterEach(cleanup);

function makeSoldier(overrides: Partial<ObservedSoldier>): ObservedSoldier {
  return {
    id: 101,
    callsign: 'Schütze #1',
    team: 'red',
    squadId: 2,
    lFieldId: 1,
    pos: { x: 100, y: 100 },
    facingDeg: 0,
    posture: 'active',
    alive: true,
    visTier: 'full',
    hp: 100,
    suppression: 0,
    weaponId: 'kar98k',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<WorldSnapshot> = {}): WorldSnapshot {
  return {
    tick: 4,
    elapsedMs: 64_000,
    observer: 'red',
    night: false,
    units: [
      {
        id: 1,
        team: 'red',
        name: '1st Platoon HQ',
        role: 'platoon_hq',
        pos: { x: 120, y: 120 },
        facingDeg: 0,
        alive: true,
        soldiers: 5,
        maxSoldiers: 5,
        ammo: 100,
        maxAmmo: 100,
        suppression: 0,
        discipline: 'fire_at_will',
        activity: { type: 'idle' },
        workProgress: 0,
      },
      {
        id: 2,
        team: 'blue',
        name: 'Enemy Squad',
        role: 'rifle_squad',
        pos: { x: 420, y: 320 },
        facingDeg: 180,
        alive: true,
        soldiers: 3,
        maxSoldiers: 8,
        ammo: 60,
        maxAmmo: 100,
        suppression: 25,
        discipline: 'fire_at_will',
        activity: { type: 'idle' },
        workProgress: 0,
      },
    ],
    groundObjects: [],
    destruction: [],
    smoke: [],
    scenarioMeta: {
      scenarioTitle: '测试沙盘 · Sandbox',
      theaterLabel: '测试沙盘',
      sheetSubtitle: 'SANDBOX · 96×96 @ 8m',
      holdTicksRequired: 4,
      maxTicks: 40,
    },
    missionStatus: {
      outcome: 'ongoing',
      reason: '',
      redObjectives: 2,
      blueObjectives: 1,
      totalObjectives: 3,
      redAliveMen: 24,
      blueAliveMen: 18,
      redHoldTicks: 1,
      blueHoldTicks: 0,
      holdTicksRequired: 4,
      maxTicks: 40,
      legitimacy: 1.05,
    },
    ...overrides,
  };
}

describe('Phase 3 · HD Assets, WorldSpaceVfxPool, inkBaker & D11-A Shell', () => {
  it('inkBaker eliminates secondary WebGL2 context and uses bounded 512-entry LRU cache', () => {
    const stats = getInkBakerCacheStats();
    expect(stats.usesWebGL2).toBe(false);
    expect(stats.max).toBe(512);
    expect(stats.size).toBeGreaterThanOrEqual(0);
  });

  it('computes KwK 40 first-order barrel recoil curve and picks Enlisted soldier poses accurately', () => {
    expect(computeFirstOrderRecoil(-5)).toBe(0);
    expect(computeFirstOrderRecoil(0)).toBeCloseTo(0, 5);
    expect(computeFirstOrderRecoil(45)).toBeCloseTo(1, 3);
    expect(computeFirstOrderRecoil(160)).toBeLessThan(computeFirstOrderRecoil(45));
    expect(computeFirstOrderRecoil(160)).toBeGreaterThan(0);
    expect(computeFirstOrderRecoil(2000)).toBe(0);

    expect(pickSoldierPoseKey(makeSoldier({ alive: false }))).toBe('soldier.supine_down');
    expect(pickSoldierPoseKey(makeSoldier({ posture: 'prone', weaponId: 'mg42' }))).toBe('soldier.prone_mg42');
    expect(pickSoldierPoseKey(makeSoldier({ posture: 'prone', weaponId: 'kar98k' }))).toBe('soldier.prone_aim_k98');
    expect(pickSoldierPoseKey(makeSoldier({ posture: 'pinned' }))).toBe('soldier.crouch_aim_k98');
    expect(pickSoldierPoseKey(makeSoldier({ orderKind: 'move' }))).toBe('soldier.stand_march_k98');
    expect(pickSoldierPoseKey(makeSoldier({ weaponId: 'mp40' }))).toBe('soldier.stand_aim_mp40');
    expect(pickSoldierPoseKey(makeSoldier({ weaponId: 'kar98k' }))).toBe('soldier.stand_aim_k98');
  });

  it('computes motion-compensated 73f tilt blend and terrain-coupled mantlet elevation without ghosting', () => {
    const flat = computeTiltBlendPlan(0, 0.005);
    expect(flat.f0).toBe(0);
    expect(flat.f1).toBe(0);

    const noseDive = computeTiltBlendPlan(0, 1.25);
    expect(noseDive.f0).toBeGreaterThan(0);
    expect(noseDive.f1).toBe(noseDive.f0 + 1);
    expect(noseDive.wMag).toBeCloseTo(0.5, 4);

    const hillTerrain = {
      widthM: 500,
      heightM: 500,
      hills: [{ center: { x: 200, y: 100 }, radiusM: 40, heightM: 25 }],
      patches: [],
      river: [],
      roads: [],
    };
    expect(sampleTerrainElevationM(hillTerrain, 200, 100)).toBeCloseTo(25, 3);

    const tank = makeSnapshot().units[0]!;
    tank.isVehicle = true;
    tank.role = 'armored_vehicle';
    tank.pos = { x: 100, y: 100 };
    const attElevated = computeTankDynamicAttitude(tank, 0, 0, -1, null, 0, hillTerrain, { x: 200, y: 100 });
    // Hull is already pitched nose-up on the hill foot, so gunner elevation < world elevation while worldElev hits ~13.5°
    expect(attElevated.gunElevDeg).toBeGreaterThan(8);
    expect(attElevated.gunElevDeg).toBeLessThan(attElevated.worldElevDeg);
    expect(attElevated.worldElevDeg).toBeGreaterThan(13);

    const attRecoil = computeTankDynamicAttitude(tank, 0, 0, 120, null, 120, undefined, undefined);
    expect(attRecoil.chassisTiltDeg).toBeGreaterThan(0.5);
    expect(attRecoil.shotHullDxM).toBeLessThan(0);
  });

  it('WorldSpaceVfxPool spawns detached world-space blasts & explosions, ticks with wind, and recycles cleanly', () => {
    const pool = new WorldSpaceVfxPool();
    expect(pool.getActiveCount()).toBe(0);

    // KwK 40 cannon blast: 1 muzzle flame + 2 brake jets + 1 over-smoke + 1 wispy smoke + 12 rust flakes = 17
    pool.spawnDetachedMuzzleBlast({ x: 200, y: 200 }, 0, true);
    expect(pool.getActiveCount()).toBe(17);

    // Artillery explosion: 1 dust + 1 fire + 1 soot smoke = 3
    pool.spawnDetachedExplosion({ x: 320, y: 260 }, 12);
    expect(pool.getActiveCount()).toBe(20);

    // Advance 500ms -> still active
    expect(pool.tick(500)).toBe(true);
    expect(pool.getActiveCount()).toBeGreaterThan(0);

    // Advance past longest duration (3200ms + 60ms delay) -> all recycled cleanly
    for (let i = 0; i < 40; i++) {
      pool.tick(100);
    }
    expect(pool.getActiveCount()).toBe(0);
    pool.destroy();
  });

  it('DemoShellOverlays renders mission brief drawer and end-game battle debrief cleanly', () => {
    const onStartPlay = vi.fn();
    const onRestartScenario = vi.fn();
    const onCloseBrief = vi.fn();

    const { rerender } = render(
      <DemoShellOverlays
        snapshot={makeSnapshot()}
        missionBriefOpen={true}
        onCloseMissionBrief={onCloseBrief}
        onStartPlay={onStartPlay}
        onRestartScenario={onRestartScenario}
      />,
    );

    // Non-blocking mission brief modal
    expect(screen.getByTestId('mission-brief-modal')).toBeTruthy();
    fireEvent.click(screen.getByTestId('mission-brief-start'));
    expect(onCloseBrief).toHaveBeenCalledTimes(1);
    expect(onStartPlay).toHaveBeenCalledTimes(1);

    // Ongoing match does not show end-game debrief
    expect(screen.queryByTestId('mission-debrief-modal')).toBeNull();

    // Victory outcome triggers debrief modal automatically
    rerender(
      <DemoShellOverlays
        snapshot={makeSnapshot({
          missionStatus: {
            outcome: 'red_victory',
            reason: '红方夺取全部三处战略要点',
            redObjectives: 3,
            blueObjectives: 0,
            totalObjectives: 3,
            redAliveMen: 22,
            blueAliveMen: 4,
            redHoldTicks: 4,
            blueHoldTicks: 0,
            holdTicksRequired: 4,
            maxTicks: 40,
            legitimacy: 1.15,
          },
        })}
        missionBriefOpen={false}
        onCloseMissionBrief={onCloseBrief}
        onRestartScenario={onRestartScenario}
      />,
    );

    const debrief = screen.getByTestId('mission-debrief-modal');
    expect(debrief.textContent).toContain('红方胜利');
    expect(debrief.textContent).toContain('红方夺取全部三处战略要点');
    expect(debrief.textContent).toContain('甲等');

    fireEvent.click(screen.getByTestId('debrief-restart-btn'));
    expect(onRestartScenario).toHaveBeenCalledTimes(1);
  });
});
