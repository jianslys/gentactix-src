// GenTactix V2 frontend · Mock 沙盒演进与指令执行辅助函数

import { distance } from './directives';
import { WORLD_HEIGHT_M, WORLD_WIDTH_M } from './scenario';
import type {
  DiscreteChange,
  GroundObject,
  PlaybackLogEntry,
  SmokeCloud,
  TacticalCommandJson,
  TerrainDestruction,
  UnitKeyframe,
  UnitState,
  Vec2,
  WaveDirective,
} from './types';

export const WALK_SPEED_MPS = 2.5;

export function speedForStance(stance?: string): number {
  if (stance === 'fast') return 3.6;
  if (stance === 'stealth') return 1.6;
  return WALK_SPEED_MPS;
}

export function clampPos(p: Vec2): Vec2 {
  return {
    x: Math.max(8, Math.min(WORLD_WIDTH_M - 8, p.x)),
    y: Math.max(8, Math.min(WORLD_HEIGHT_M - 8, p.y)),
  };
}

export function cloneUnit(u: UnitState): UnitState {
  const activity =
    u.activity.type === 'move'
      ? { type: 'move' as const, path: u.activity.path.map((p) => ({ ...p })) }
      : u.activity.type === 'build'
        ? { type: 'build' as const, work: u.activity.work, points: u.activity.points.map((p) => ({ ...p })) }
        : u.activity.type === 'fire'
          ? { type: 'fire' as const, target: { ...u.activity.target }, targetUnitId: u.activity.targetUnitId }
          : u.activity.type === 'smoke'
            ? { type: 'smoke' as const, target: { ...u.activity.target } }
            : { ...u.activity };
  return { ...u, pos: { ...u.pos }, activity };
}

export function cloneWave(w: WaveDirective): WaveDirective {
  return {
    ...w,
    geometry: {
      barrages: w.geometry.barrages.map((b) =>
        b.type === 'circle'
          ? { type: 'circle', center: { ...b.center }, radiusM: b.radiusM }
          : { type: 'polygon', points: b.points.map((p) => ({ ...p })) },
      ),
      assaultArrows: w.geometry.assaultArrows.map((arr) => arr.map((p) => ({ ...p }))),
      aos: w.geometry.aos.map((a) => ({ min: { ...a.min }, max: { ...a.max } })),
    },
  };
}

export function advanceUnitStep(
  u: UnitState,
  targetMs: number,
  simPos: Map<number, Vec2>,
  lastMs: Map<number, number>,
  moveSpeed: Map<number, number>,
  keyframes: Record<number, UnitKeyframe[]>,
  changes: DiscreteChange[],
): void {
  const prevMs = lastMs.get(u.id) ?? 0;
  if (targetMs <= prevMs || !u.alive) return;
  const dt = (targetMs - prevMs) / 1000;
  const cur = simPos.get(u.id)!;

  if (u.activity.type === 'move' && u.activity.path.length > 0) {
    let remain = dt * (moveSpeed.get(u.id) ?? WALK_SPEED_MPS);
    let pos = { ...cur };
    const path = u.activity.path;
    while (remain > 0 && path.length > 0) {
      const wp = path[0]!;
      const dx = wp.x - pos.x;
      const dy = wp.y - pos.y;
      const d = Math.hypot(dx, dy);
      if (d <= remain || d < 0.2) {
        pos = clampPos(wp);
        path.shift();
        remain -= d;
      } else {
        pos = clampPos({ x: pos.x + (dx / d) * remain, y: pos.y + (dy / d) * remain });
        remain = 0;
      }
    }
    simPos.set(u.id, pos);
    u.pos = { ...pos };
    if (path.length === 0) {
      u.activity = { type: 'idle' };
      changes.push({ ms: targetMs, type: 'unit_activity', unitId: u.id, activity: { type: 'idle' } });
    }
  } else if (u.activity.type === 'build') {
    u.workProgress = Math.min(1, u.workProgress + dt / 8);
  } else if (u.activity.type === 'fire' && u.ammo > 0) {
    const spent = Math.min(u.ammo, Math.max(1, Math.round(dt * 3)));
    if (spent > 0) {
      u.ammo -= spent;
      changes.push({ ms: targetMs, type: 'unit', unitId: u.id, field: 'ammo', value: u.ammo });
    }
  }

  keyframes[u.id]!.push({ ms: targetMs, pos: { ...u.pos }, workProgress: u.workProgress });
  lastMs.set(u.id, targetMs);
}

export function applyDetonationEvent(ctx: {
  nextTick: number;
  exactMs: number;
  pos: Vec2;
  radiusM: number;
  label: string;
  allocSeq: () => number;
  units: UnitState[];
  destruction: TerrainDestruction[];
  groundObjects: GroundObject[];
  changes: DiscreteChange[];
  shakeAtMs: number[];
  log: PlaybackLogEntry[];
}): void {
  const { nextTick, exactMs, pos, radiusM, label, allocSeq, units, destruction, groundObjects, changes, shakeAtMs, log } = ctx;
  const crater: TerrainDestruction = {
    id: `crater-${nextTick}-${allocSeq()}`,
    kind: 'crater',
    pos: { ...pos },
    radiusM,
    createdTick: nextTick,
  };
  destruction.push(crater);
  changes.push({ ms: exactMs, type: 'destruction', item: crater });
  shakeAtMs.push(exactMs);
  log.push({ ms: exactMs, text: `[${(exactMs / 1000).toFixed(1)}s] ${label} @ (${pos.x}, ${pos.y})`, kind: 'detonation' });

  for (const u of units) {
    if (!u.alive) continue;
    const d = distance(u.pos, pos);
    if (d <= radiusM * 1.6) {
      const lost = Math.min(u.soldiers, d <= radiusM ? 2 : 1);
      if (lost > 0) {
        u.soldiers -= lost;
        u.suppression = Math.min(100, u.suppression + 35);
        changes.push({ ms: exactMs, type: 'unit', unitId: u.id, field: 'soldiers', value: u.soldiers });
        changes.push({ ms: exactMs, type: 'unit', unitId: u.id, field: 'suppression', value: u.suppression });
        const corpse: GroundObject = {
          id: `corpse-${nextTick}-${allocSeq()}`,
          kind: 'corpse',
          pos: { x: u.pos.x + 6, y: u.pos.y + 4 },
          label: `${u.name} 阵亡`,
          category: '阵亡遗体',
          spec: `${u.name} 阵亡士兵遗体`,
          detail: `于第 #${nextTick} 回合爆破冲击中阵亡，随身携具留于原地。`,
          status: '已确认阵亡 · 携具可搜检',
        };
        groundObjects.push(corpse);
        changes.push({ ms: exactMs, type: 'ground_object', item: corpse });
        if (u.soldiers === 0) {
          u.alive = false;
          changes.push({ ms: exactMs, type: 'unit_alive', unitId: u.id, alive: false });
        }
      }
    }
  }
}

export function applyUnitCommandAtMs(ctx: {
  u: UnitState;
  cmd: TacticalCommandJson;
  ms: number;
  tick: number;
  allocSeq: () => number;
  units: UnitState[];
  smoke: SmokeCloud[];
  destruction: TerrainDestruction[];
  moveSpeed: Map<number, number>;
  changes: DiscreteChange[];
}): void {
  const { u, cmd, ms, tick, allocSeq, units, smoke, destruction, moveSpeed, changes } = ctx;
  switch (cmd.kind) {
    case 'move_unit':
      moveSpeed.set(u.id, speedForStance(cmd.stance));
      u.activity = { type: 'move', path: cmd.waypoints.map((p) => ({ ...p })) };
      changes.push({ ms, type: 'unit_activity', unitId: u.id, activity: u.activity });
      break;
    case 'attack_pos':
      u.activity = { type: 'fire', target: { ...cmd.target } };
      changes.push({ ms, type: 'unit_activity', unitId: u.id, activity: u.activity });
      break;
    case 'attack_unit': {
      const tgt = units.find((x) => x.id === cmd.target_id);
      u.activity = { type: 'fire', target: tgt ? { ...tgt.pos } : { ...u.pos }, targetUnitId: cmd.target_id };
      changes.push({ ms, type: 'unit_activity', unitId: u.id, activity: u.activity });
      break;
    }
    case 'hold_unit':
      u.activity = { type: 'hold' };
      changes.push({ ms, type: 'unit_activity', unitId: u.id, activity: { type: 'hold' } });
      break;
    case 'set_fire_discipline':
      u.discipline = cmd.discipline;
      changes.push({ ms, type: 'unit_discipline', unitId: u.id, discipline: cmd.discipline });
      break;
    case 'pop_smoke': {
      const cloud: SmokeCloud = { id: `smoke-${tick}-${allocSeq()}`, pos: { ...cmd.target }, radiusM: 28, createdTick: tick };
      smoke.push(cloud);
      changes.push({ ms, type: 'smoke', item: cloud });
      break;
    }
    case 'build_work': {
      u.workProgress = 0;
      u.activity = { type: 'build', work: cmd.work, points: cmd.waypoints.map((p) => ({ ...p })) };
      changes.push({ ms, type: 'unit_activity', unitId: u.id, activity: u.activity });
      const pts = cmd.waypoints;
      const d: TerrainDestruction = {
        id: `work-${tick}-${allocSeq()}`,
        kind: cmd.work === 'zigzag_trench' ? 'trench' : 'foxhole',
        pos: { ...(pts[0] ?? u.pos) },
        radiusM: 12,
        points: pts.map((p) => ({ ...p })),
        createdTick: tick,
      };
      destruction.push(d);
      changes.push({ ms, type: 'destruction', item: d });
      break;
    }
  }
}
