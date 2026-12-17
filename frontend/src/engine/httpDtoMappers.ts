// GenTactix V2 frontend · HTTP 适配器 DTO 类型与映射辅助（从 httpEngineAdapter.ts 拆出）

import type {
  BackendInventoryItem, BodyRegionState, CableLink, DestructionKind, GroundObject,
  IssueWaveRequest, MissionOutcome, MissionStatus, ObjectivePoint, ObservedSoldier,
  ObservedSoldierPhysio, ScenarioMeta, ScheduledStepEvent, SmokeCloud, SubordinationKind,
  TacticalCommandJson, Team, TerrainDestruction, UnitActivity, UnitState, Vec2,
  VehiclePowertrainView, VisTier,
} from './types';

export interface RawObservedUnit {
  id: number;
  callsign: string;
  team: Team;
  platoon_id?: number;
  role?: UnitState['role'];
  pos: Vec2;
  facing_deg: number;
  alive: boolean;
  vis_tier: VisTier;
  men?: number;
  hp?: number;
  suppression?: number;
  weapon_id?: string;
  ammo_rounds?: number;
  is_vehicle?: boolean;
  posture?: UnitState['posture'];
  platoon_name?: string;
  powertrain?: VehiclePowertrainView;
  fuel_liters?: number;
  fuel_capacity_liters?: number;
  order?: {
    kind: string;
    waypoints?: Vec2[];
    target?: Vec2 | number;
    work?: UnitState['activity'] extends { work: infer W } ? W : never;
  };
}

export interface RawVisibleInstance {
  instance_id: number;
  kind: 'timed_charge' | 'mine' | 'fortification' | 'dropped_item' | 'dropped_weapon' | 'corpse' | 'camp_facility' | 'supply_box';
  team: Team;
  pos: Vec2;
  vis_tier: VisTier;
  label?: string;
  inventory?: BackendInventoryItem[];
  facility_channel?: string;
  subordination?: SubordinationKind;
  i_field_level?: number;
  within_5m_gate?: boolean;
}

export interface RawObservedSmokeCell {
  id: string;
  pos: Vec2;
  radius_m: number;
  density: number;
}

export interface RawScheduledSummary {
  event_id: number;
  source_tick: number;
  target_tick: number;
  sec_in_tick: number;
  exact_ms: number;
  kind: 'task_command' | 'detonation' | 'g_field_wave' | 'soldier_command' | 'g_directive_activate' | 'g_directive_revoke';
  subject_unit_id?: number;
  target_pos?: Vec2;
  label?: string;
}

export interface RawTerrainDestruction {
  id: string;
  kind: string;
  pos: Vec2;
  radius_m: number;
  created_tick: number;
}

export interface RawObjectiveSpec {
  id: string;
  name: string;
  center: Vec2;
  radius_m: number;
  owner?: Team | null;
}

export interface RawObjectiveCaptureState {
  contested: boolean;
  capture_progress: number;
}

export interface RawMissionStatus {
  outcome: MissionOutcome;
  reason?: string;
  red_objectives: number;
  blue_objectives: number;
  total_objectives: number;
  red_alive_men: number;
  blue_alive_men: number;
  red_hold_ticks: number;
  blue_hold_ticks: number;
  hold_ticks_required: number;
  max_ticks: number;
  legitimacy?: number;
}

export interface RawObservedSoldier {
  id: number; callsign: string; team: Team; squad_id: number; l_field_id: number;
  pos: Vec2; facing_deg: number; posture: 'active' | 'pinned' | 'prone'; alive: boolean; vis_tier: VisTier;
  hp?: number; suppression?: number; physio?: ObservedSoldierPhysio; weapon_id?: string;
  order?: { kind?: string }; pending_action?: { action_kind?: string; activate_tick?: number } | null;
  on_sentry_duty?: boolean; slot_in_squad?: number; duty_role?: string; rank_tier?: number; age_years?: number;
  regions?: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState];
  bleed_rate_per_tick?: number; bleeding_loss?: number; dismounted_from_vehicle?: number;
  inventory?: BackendInventoryItem[]; subordination?: SubordinationKind;
  i_field_level?: number; within_5m_gate?: boolean; snapshot_clock_seconds?: number;
}

export interface RawCableLink {
  link_id: number;
  team: Team;
  endpoint_a: Vec2;
  endpoint_b: Vec2;
  instance_a: string;
  instance_b: string;
  active: boolean;
  created_tick: number;
}

export interface RawScenarioMeta {
  scenario_title?: string;
  theater_label?: string;
  sheet_subtitle?: string;
  hold_ticks_required?: number;
  max_ticks?: number;
}

export interface RawObservedState {
  tick: number;
  clock_seconds: number;
  observer_team: Team;
  fog_enforced: boolean;
  units: RawObservedUnit[];
  soldiers?: RawObservedSoldier[];
  cable_links?: RawCableLink[];
  visible_instances?: RawVisibleInstance[];
  smoke?: RawObservedSmokeCell[];
  terrain_destructions?: RawTerrainDestruction[];
  objectives?: RawObjectiveSpec[];
  objective_states?: Record<string, RawObjectiveCaptureState>;
  mission_status?: RawMissionStatus;
  scenario_meta?: RawScenarioMeta;
  step_cache_queue?: RawScheduledSummary[];
  authoritative_sha256: string;
}

export function mapOrderToActivity(order?: RawObservedUnit['order']): UnitActivity {
  if (!order || order.kind === 'hold') return { type: 'hold' };
  if (order.kind === 'move' && Array.isArray(order.waypoints)) {
    return { type: 'move', path: order.waypoints };
  }
  if (order.kind === 'attack_pos' && order.target && typeof order.target === 'object') {
    return { type: 'fire', target: order.target };
  }
  if (order.kind === 'attack_unit' && typeof order.target === 'number') {
    return { type: 'fire', target: { x: 0, y: 0 }, targetUnitId: order.target };
  }
  if (order.kind === 'pop_smoke' && order.target && typeof order.target === 'object') {
    return { type: 'smoke', target: order.target };
  }
  return { type: 'idle' };
}

export function normalizeCommandForRust(cmd: TacticalCommandJson): Record<string, unknown> {
  if (cmd.kind === 'move_unit') {
    const stance = cmd.stance === 'stealth' ? 'cautious' : (cmd.stance ?? 'normal');
    return { kind: 'move_unit', unit_id: cmd.unit_id, waypoints: cmd.waypoints, stance };
  }
  return { ...cmd };
}

export function mapObservedUnits(rawUnits: RawObservedUnit[] | undefined): UnitState[] {
  return (rawUnits ?? []).map((u) => ({
    id: u.id,
    name: u.callsign,
    team: u.team,
    role: u.role ?? 'infantry_squad',
    pos: u.pos,
    soldiers: u.men ?? 0,
    maxSoldiers: Math.max(u.men ?? 9, 9),
    ammo: u.ammo_rounds ?? 0,
    maxAmmo: Math.max(u.ammo_rounds ?? 360, 360),
    suppression: Math.round((u.suppression ?? 0) * 10),
    workProgress: 0,
    discipline: 'return_fire',
    alive: u.alive,
    activity: mapOrderToActivity(u.order),
    visTier: u.vis_tier,
    facingDeg: u.facing_deg,
    isVehicle: u.is_vehicle,
    hp: u.hp,
    posture: u.posture,
    platoonId: u.platoon_id,
    platoonName: u.platoon_name,
    fuelLiters: u.fuel_liters ?? u.powertrain?.fuel_liters,
    fuelCapacityLiters: u.fuel_capacity_liters ?? u.powertrain?.fuel_capacity_liters,
    powertrain: u.powertrain,
  }));
}

export function mapVisibleInstances(
  instances: RawVisibleInstance[] | undefined,
  currentTick: number,
): { groundObjects: GroundObject[]; destruction: TerrainDestruction[] } {
  const groundObjects: GroundObject[] = [];
  const destruction: TerrainDestruction[] = [];
  for (const inst of instances ?? []) {
    if (inst.kind === 'fortification') {
      destruction.push({
        id: `inst-${inst.instance_id}`,
        kind: 'foxhole',
        pos: inst.pos,
        radiusM: 8,
        createdTick: currentTick,
      });
    } else {
      const mappedKind: GroundObject['kind'] =
        inst.kind === 'corpse'
          ? 'corpse'
          : inst.kind === 'dropped_weapon'
            ? 'weapon'
            : inst.kind === 'timed_charge'
              ? 'charge'
              : inst.kind === 'mine'
                ? 'mine'
                : 'item';
      groundObjects.push({
        id: `inst-${inst.instance_id}`,
        kind: mappedKind,
        pos: inst.pos,
        label: inst.label ?? inst.kind,
        inventory: inst.inventory,
        subordination: inst.subordination,
        iFieldLevel: inst.i_field_level,
        within5mGate: inst.within_5m_gate,
        facilityChannel: inst.facility_channel,
      });
    }
  }
  return { groundObjects, destruction };
}

export function mapObservedSmoke(
  rawSmoke: RawObservedSmokeCell[] | undefined,
  currentTick: number,
): SmokeCloud[] {
  return (rawSmoke ?? []).map((s) => ({
    id: s.id,
    pos: s.pos,
    radiusM: Math.max(4, s.radius_m),
    createdTick: currentTick,
  }));
}

export function mapTerrainDestructions(
  rawDestr: RawTerrainDestruction[] | undefined,
): TerrainDestruction[] {
  return (rawDestr ?? []).map((d) => {
    const kind: DestructionKind =
      d.kind === 'scorch' || d.kind === 'foxhole' || d.kind === 'trench' ? d.kind : 'crater';
    return {
      id: d.id,
      kind,
      pos: d.pos,
      radiusM: Math.max(2, d.radius_m),
      createdTick: d.created_tick,
    };
  });
}

export function mapObjectives(
  objs: RawObjectiveSpec[] | undefined,
  states: Record<string, RawObjectiveCaptureState> | undefined,
): ObjectivePoint[] {
  return (objs ?? []).map((o) => {
    const st = states?.[o.id];
    return {
      id: o.id,
      name: o.name,
      center: o.center,
      radiusM: o.radius_m,
      owner: o.owner ?? null,
      contested: st?.contested ?? false,
      captureProgress: st?.capture_progress ?? (o.owner === 'red' ? 1 : o.owner === 'blue' ? -1 : 0),
    };
  });
}

export function mapMissionStatus(raw: RawMissionStatus | undefined): MissionStatus | undefined {
  if (!raw) return undefined;
  return {
    outcome: raw.outcome,
    reason: raw.reason ?? '',
    redObjectives: raw.red_objectives,
    blueObjectives: raw.blue_objectives,
    totalObjectives: raw.total_objectives,
    redAliveMen: raw.red_alive_men,
    blueAliveMen: raw.blue_alive_men,
    redHoldTicks: raw.red_hold_ticks,
    blueHoldTicks: raw.blue_hold_ticks,
    holdTicksRequired: raw.hold_ticks_required,
    maxTicks: raw.max_ticks,
    legitimacy: raw.legitimacy ?? 1.0,
  };
}

export function mapObservedSoldiers(rawSoldiers: RawObservedSoldier[] | undefined): ObservedSoldier[] {
  return (rawSoldiers ?? []).map((s) => ({
    id: s.id, callsign: s.callsign, team: s.team, squadId: s.squad_id, lFieldId: s.l_field_id,
    pos: s.pos, facingDeg: s.facing_deg, posture: s.posture, alive: s.alive, visTier: s.vis_tier,
    hp: s.hp, suppression: s.suppression, physio: s.physio, weaponId: s.weapon_id,
    orderKind: s.order?.kind, pendingActionKind: s.pending_action?.action_kind,
    pendingActivateTick: s.pending_action?.activate_tick, onSentryDuty: s.on_sentry_duty,
    slotInSquad: s.slot_in_squad, dutyRole: s.duty_role, rankTier: s.rank_tier, ageYears: s.age_years,
    regions: s.regions, bleedRatePerTick: s.bleed_rate_per_tick, bleedingLoss: s.bleeding_loss,
    dismountedFromVehicle: s.dismounted_from_vehicle, inventory: s.inventory,
    subordination: s.subordination, iFieldLevel: s.i_field_level,
    within5mGate: s.within_5m_gate, snapshotClockSeconds: s.snapshot_clock_seconds,
  }));
}

export function mapCableLinks(rawCables: RawCableLink[] | undefined): CableLink[] {
  return (rawCables ?? [])
    .filter((c) => c.active)
    .map((c) => ({
      linkId: c.link_id,
      team: c.team,
      endpointA: c.endpoint_a,
      endpointB: c.endpoint_b,
      instanceA: c.instance_a,
      instanceB: c.instance_b,
      active: c.active,
      createdTick: c.created_tick,
    }));
}

export function mapScenarioMeta(raw: RawScenarioMeta | undefined): ScenarioMeta | undefined {
  if (!raw || (!raw.scenario_title && !raw.theater_label && !raw.sheet_subtitle)) return undefined;
  return {
    scenarioTitle: raw.scenario_title ?? '',
    theaterLabel: raw.theater_label ?? '',
    sheetSubtitle: raw.sheet_subtitle ?? '',
    holdTicksRequired: raw.hold_ticks_required ?? 8,
    maxTicks: raw.max_ticks ?? 0,
  };
}

export function mapScheduledQueue(
  queue: RawScheduledSummary[] | undefined,
  observer: Team,
): ScheduledStepEvent[] {
  return (queue ?? []).map((ev) => ({
    eventId: String(ev.event_id),
    team: observer,
    sourceTick: ev.source_tick,
    targetTick: ev.target_tick,
    secInTick: ev.sec_in_tick,
    exactMs: ev.exact_ms,
    kind: ev.kind,
    subjectUnitId: ev.subject_unit_id,
    targetPos: ev.target_pos,
    payload:
      ev.kind === 'detonation'
        ? { type: 'detonation', radiusM: 24, label: ev.label ?? `炸药#${ev.event_id}` }
        : ev.kind === 'g_field_wave'
          ? { type: 'g_field_wave', waveId: ev.label ?? String(ev.event_id), label: ev.label ?? '指挥波次' }
          : ev.kind === 'soldier_command'
            ? {
                type: 'soldier_command',
                soldierId: ev.subject_unit_id ?? 0,
                label: ev.label ?? `单兵#${ev.subject_unit_id ?? ev.event_id}`,
              }
            : ev.kind === 'g_directive_activate' || ev.kind === 'g_directive_revoke'
              ? {
                  type: 'g_directive',
                  action: ev.kind === 'g_directive_activate' ? 'activate' : 'revoke',
                  commandId: ev.label ?? String(ev.event_id),
                  label: ev.label ?? `指令#${ev.event_id}`,
                }
              : {
                  type: 'task_command',
                  directiveId: String(ev.event_id),
                  command: { kind: 'hold_unit', unit_id: ev.subject_unit_id ?? 0 },
                  label: ev.label ?? `队列#${ev.event_id}`,
                },
  }));
}

export function buildCommanderWaveZones(request: IssueWaveRequest): Array<Record<string, unknown>> {
  const zones: Array<Record<string, unknown>> = [];
  for (const b of request.geometry.barrages) {
    if (b.type === 'circle') {
      zones.push({ kind: 'bombardment', center: b.center, radius_m: b.radiusM, g0_weight: 1.5 });
    } else if (b.points.length > 0) {
      const cx = b.points.reduce((s, p) => s + p.x, 0) / b.points.length;
      const cy = b.points.reduce((s, p) => s + p.y, 0) / b.points.length;
      zones.push({ kind: 'bombardment', center: { x: cx, y: cy }, radius_m: 36, waypoints: b.points, g0_weight: 1.5 });
    }
  }
  for (const arrow of request.geometry.assaultArrows) {
    if (arrow.length > 0) {
      zones.push({
        kind: 'assault',
        center: arrow[arrow.length - 1]!,
        radius_m: 24,
        waypoints: arrow,
        g0_weight: 1.2,
      });
    }
  }
  for (const ao of request.geometry.aos) {
    const center = { x: (ao.min.x + ao.max.x) / 2, y: (ao.min.y + ao.max.y) / 2 };
    const radiusM = Math.max(16, Math.hypot(ao.max.x - ao.min.x, ao.max.y - ao.min.y) / 2);
    zones.push({ kind: 'permitted_ao', center, radius_m: radiusM, g0_weight: 1.0 });
  }
  return zones;
}
