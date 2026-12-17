import { describe, expect, it } from 'vitest';
import { convertBackendPlayback } from '../engine/playback';
import type { BackendTimeMachinePayload, ObservedSoldier, UnitState, WorldSnapshot } from '../engine/types';
import {
  computeTrackRollFromBodyMotion,
  resolveSoldierPoseFromCadence,
  sampleHullDegAt,
  sampleLastFireAgeMs,
  sampleTurretDegAt,
  sampleVehicleTelemetryAt,
} from '../render/cadenceSampler';
import { buildVehicleContainerLayout } from '../ui/rCardInventory';

describe('Unified Cadence Playback & R-Vehicle Fuel Binding', () => {
  it('interpolates turret slew smoothly across shortest angle and preserves post-slew hold', () => {
    const segs = [
      { start_ms: 0, end_ms: 1200, phase: 'ignition' as const, gear: 0 },
      {
        start_ms: 1600,
        end_ms: 4600,
        phase: 'turret_slew' as const,
        turret_deg_start: 170,
        turret_deg_end: -150, // +40 deg across +-180 wrap
      },
      {
        start_ms: 5050,
        end_ms: 5370,
        phase: 'firing' as const,
        turret_deg_start: -150,
        turret_deg_end: -150,
      },
    ];

    expect(sampleTurretDegAt(segs, 500, 0)).toBe(170);
    // Halfway through 1600..4600ms -> 170 + 20 = 190 deg (equivalent to -170)
    expect(sampleTurretDegAt(segs, 3100, 0)).toBeCloseTo(190, 2);
    // After slew completes -> holds target angle -150
    expect(sampleTurretDegAt(segs, 9000, 0)).toBeCloseTo(-150, 2);
  });

  it('resolves soldier prone -> crouch -> stand -> move cadence poses without snapping', () => {
    const soldier: ObservedSoldier = {
      id: 11,
      callsign: 'R1-S1',
      team: 'red',
      squadId: 2,
      lFieldId: 1,
      pos: { x: 40, y: 40 },
      facingDeg: 0,
      posture: 'active',
      alive: true,
      visTier: 'full',
      weaponId: 'wpn_kar98k',
      orderKind: 'move',
    };
    const segs = [
      { start_ms: 0, end_ms: 650, phase: 'stow_weapon' as const, pose_from: 'prone', pose_to: 'prone' },
      { start_ms: 650, end_ms: 1600, phase: 'transition_pose' as const, pose_from: 'prone', pose_to: 'crouch' },
      { start_ms: 1600, end_ms: 2300, phase: 'transition_pose' as const, pose_from: 'crouch', pose_to: 'stand' },
      { start_ms: 2300, end_ms: 16000, phase: 'move' as const, pose_from: 'stand', pose_to: 'stand', speed_mps: 3.2 },
    ];

    expect(resolveSoldierPoseFromCadence(soldier, segs, 300)).toEqual({
      poseKey: 'soldier.prone_aim_k98',
      moving: false,
    });
    expect(resolveSoldierPoseFromCadence(soldier, segs, 1300)).toEqual({
      poseKey: 'soldier.crouch_aim_k98',
      moving: false,
    });
    expect(resolveSoldierPoseFromCadence(soldier, segs, 2100)).toEqual({
      poseKey: 'soldier.stand_aim_k98',
      moving: false,
    });
    expect(resolveSoldierPoseFromCadence(soldier, segs, 4500)).toEqual({
      poseKey: 'soldier.stand_march_k98',
      moving: true,
    });
  });

  it('extracts cadence segments and exact fireEvents from BackendTimeMachinePayload', () => {
    const baseUnit: UnitState = {
      id: 2,
      name: 'PzIV-1',
      team: 'red',
      role: 'armored_vehicle',
      pos: { x: 80, y: 80 },
      soldiers: 5,
      maxSoldiers: 5,
      ammo: 40,
      maxAmmo: 40,
      suppression: 0,
      workProgress: 0,
      discipline: 'fire_at_will',
      alive: true,
      activity: { type: 'hold' },
      isVehicle: true,
      facingDeg: 0,
    };
    const snap: WorldSnapshot = {
      tick: 1,
      elapsedMs: 0,
      observer: 'red',
      units: [baseUnit],
      groundObjects: [],
      destruction: [],
      smoke: [],
      night: false,
    };
    const payload: BackendTimeMachinePayload = {
      tick: 1,
      window_ms: [0, 16000],
      unit_baselines: [{ piece_id: '2', team: 'red', hp_start: 100, men_start: 5, ammo_start: 40, suppression_start: 0 }],
      particle_tracks: [
        {
          piece_id: '2',
          team: 'red',
          pos_start: [80, 80],
          pos_end: [120, 80],
          initial_visibility: 1,
          is_prerender_skirt: false,
          keyframes: [[0, [80, 80]], [1900, [80, 80]], [16000, [120, 80]]],
          cadence_segments: [
            { start_ms: 0, end_ms: 1200, phase: 'ignition', gear: 0 },
            { start_ms: 1200, end_ms: 1900, phase: 'shifting_gear', gear: 1 },
            { start_ms: 2400, end_ms: 4800, phase: 'turret_slew', turret_deg_start: 0, turret_deg_end: 45 },
          ],
        },
      ],
      playback_events: [
        {
          exact_ms: 5250,
          category: 'Bullet',
          event_kind: 'fire',
          source_piece_id: '2',
          target_piece_id: '9',
          ammo_spent: 1,
        },
      ],
    };

    const pb = convertBackendPlayback(snap, snap, payload, 'red');
    expect(pb.unitCadence?.[2]?.length).toBe(3);
    expect(pb.fireEvents).toEqual([{ ms: 5250, sourceUnitId: 2, targetUnitId: 9, category: 'Bullet' }]);
    expect(sampleLastFireAgeMs(pb, 2, 5000)).toBe(-1);
    expect(sampleLastFireAgeMs(pb, 2, 5300)).toBe(50);
  });

  it('binds real backend fuel_liters to R-Vehicle container layout', () => {
    const unit: UnitState = {
      id: 2,
      name: 'PzIV-1',
      team: 'red',
      role: 'armored_vehicle',
      pos: { x: 80, y: 80 },
      soldiers: 5,
      maxSoldiers: 5,
      ammo: 36,
      maxAmmo: 40,
      suppression: 0,
      workProgress: 0,
      discipline: 'fire_at_will',
      alive: true,
      activity: { type: 'hold' },
      isVehicle: true,
      fuelLiters: 412.6,
      fuelCapacityLiters: 470,
    };
    const layout = buildVehicleContainerLayout(unit, {
      id: 2,
      callsign: 'PzIV-1',
      team: 'red',
      pos: { x: 80, y: 80 },
      facing_deg: 0,
      alive: true,
      vis_tier: 'full',
      ammo_rounds: 36,
      fuel_liters: 389.4,
      fuel_capacity_liters: 470,
    });
    expect(layout.fuelCapacityL).toBe(470);
    expect(layout.fuelCurrentL).toBe(389);
  });

  it('interpolates Plan-B RPM and gear telemetry along cadence segments', () => {
    const segs = [
      { start_ms: 0, end_ms: 1200, phase: 'ignition' as const, gear: 0, rpm_start: 0, rpm_end: 750, throttle: 0.12 },
      { start_ms: 1900, end_ms: 5900, phase: 'accelerating' as const, gear: 2, speed_mps: 3.1, rpm_start: 1400, rpm_end: 2600, throttle: 0.92 },
    ];
    const mid = sampleVehicleTelemetryAt(segs, 3900);
    expect(mid.phase).toBe('accelerating');
    expect(mid.gear).toBe(2);
    expect(mid.rpm).toBe(2000);
    expect(mid.throttle).toBe(0.92);
  });

  it('projects passive track roll strictly from hull motion (stationary=0, ClutchBrake arc inner>=0)', () => {
    // 1. Stationary hull -> treads NEVER roll
    const staticRoll = computeTrackRollFromBodyMotion(
      [{ ms: 0, pos: { x: 10, y: 10 }, workProgress: 0 }, { ms: 4000, pos: { x: 10, y: 10 }, workProgress: 1 }],
      [{ start_ms: 0, end_ms: 4000, phase: 'idle', gear: 0, hull_deg_start: 0, hull_deg_end: 0 }],
      2000,
      0,
    );
    expect(staticRoll.leftM).toBe(0);
    expect(staticRoll.rightM).toBe(0);

    // 2. ClutchBrake 90 deg right arc turn (R = 1.8m -> arc length = 2.827m > W/2 * pi/2 = 1.885m)
    const r = 1.8;
    const arcKfs = Array.from({ length: 10 }, (_, idx) => {
      const a = (idx / 9) * (Math.PI / 2);
      return {
        ms: Math.round((idx / 9) * 2000),
        pos: { x: r * Math.sin(a), y: r * (1 - Math.cos(a)) },
        workProgress: idx / 9,
      };
    });
    const segs = [
      { start_ms: 0, end_ms: 2000, phase: 'turning' as const, gear: 1, hull_deg_start: 0, hull_deg_end: 90 },
    ];
    expect(sampleHullDegAt(segs, 1000, 0)).toBeCloseTo(45, 2);
    const arcRoll = computeTrackRollFromBodyMotion(arcKfs, segs, 2000, 0);
    // Outer (left) track travels ~4.7m, inner (right) track travels ~0.9m >= 0 (NEVER counter-rotates on Pz.IV G!)
    expect(arcRoll.leftM).toBeGreaterThan(arcRoll.rightM * 3);
    expect(arcRoll.rightM).toBeGreaterThanOrEqual(0);
  });
});
