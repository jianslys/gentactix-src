// GenTactix V2 frontend · 真后端详细遥测契约类型（迷雾裁剪单兵4部位 / 坦克8部件 / I场三元组 / 演出载荷）

import type { Team, UnitRole, Vec2, VisTier } from './types';

export interface BodyRegionState {
  integrity: number;
  cumulative_damage: number;
}

export interface SoldierInventoryItem {
  id: string;
  name: string;
  count: string;
  category: 'weapon' | 'ammo' | 'gear' | 'medical';
  status: string;
}

export interface SoldierDetailRecord {
  soldier_id: number;
  name?: string;
  roleLabel?: string;
  alive: boolean;
  hp: number;
  max_hp: number;
  regions: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState];
  bleeding_loss: number;
  bleed_rate_per_tick: number;
  suppression: number;
  inventory?: SoldierInventoryItem[];
}

export interface ArmorProfileRha {
  front_mm: number;
  side_mm: number;
  rear_mm: number;
  top_mm: number;
}

export interface VehicleDamageDetail {
  armor_rha: ArmorProfileRha;
  /** [0]=Engine, [1]=Tracks, [2]=MainGun, [3]=TurretRing, [4]=Optics, [5]=Radio, [6]=AmmoRack, [7]=FuelTank */
  subsystems: [number, number, number, number, number, number, number, number];
  crew_alive: number;
  crew_max: number;
  ammo_cooked_off: boolean;
  burning: boolean;
  turret_facing_deg?: number;
  casemate_fixed?: boolean;
}

export type CadencePhase =
  | 'stand'
  | 'crouch'
  | 'prone'
  | 'supine'
  | 'transition_pose'
  | 'stow_weapon'
  | 'deploy_weapon'
  | 'move'
  | 'emergency_drop'
  | 'operate'
  | 'engine_off'
  | 'ignition'
  | 'idle'
  | 'shifting_gear'
  | 'accelerating'
  | 'cruising'
  | 'braking'
  | 'turning'
  | 'turret_slew'
  | 'firing';

export type CadenceInterruptTier =
  | { tier: 'hard_locked' }
  | { tier: 'cleanup_cost'; abort_ms: number }
  | { tier: 'free' };

export interface BackendCadenceSegment {
  start_ms: number;
  end_ms: number;
  phase: CadencePhase;
  pose_from?: string;
  pose_to?: string;
  speed_mps?: number;
  gear?: number;
  turret_deg_start?: number;
  turret_deg_end?: number;
  hull_deg_start?: number;
  hull_deg_end?: number;
  rpm_start?: number;
  rpm_end?: number;
  throttle?: number;
  interrupt_tier?: CadenceInterruptTier;
}

export interface VehiclePowertrainView {
  engine_running: boolean;
  gear: number;
  shift_cooldown_ms: number;
  speed_mps: number;
  yaw_rate_deg_s: number;
  rpm: number;
  rpm_dot?: number;
  throttle?: number;
  fuel_liters: number;
  fuel_capacity_liters: number;
  turret_facing_deg: number;
  turret_target_deg?: number;
}

export type SubordinationKind =
  | 'direct_subordinate'
  | 'non_subordinate_ally'
  | 'empty_entity'
  | 'active_hostile';

export interface BackendInventoryItem {
  item_id: string;
  quantity: number;
  meta_tag?: string | null;
}

export interface WorldLoadReceipt {
  ok: boolean;
  tick: number;
  authoritative_sha256: string;
}

export interface UnitDetailView {
  id: number;
  callsign: string;
  team: Team;
  role?: UnitRole;
  pos: Vec2;
  facing_deg: number;
  alive: boolean;
  vis_tier: VisTier;
  men?: number;
  hp?: number;
  suppression?: number;
  posture?: 'active' | 'pinned' | 'prone';
  weapon_id?: string;
  ammo_rounds?: number;
  is_vehicle?: boolean;
  parent_squad_id?: number;
  l_field_id?: number;
  preloaded_full_sim?: boolean;
  soldiers?: SoldierDetailRecord[];
  vehicle_damage?: VehicleDamageDetail;
  subordination?: SubordinationKind;
  i_field_level?: number;
  within_5m_gate?: boolean;
  snapshot_clock_seconds?: number;
  external_damage_hints?: string[];
  platoon_name?: string;
  powertrain?: VehiclePowertrainView;
  fuel_liters?: number;
  fuel_capacity_liters?: number;
}

export interface IFieldTriplet {
  kind: 'i';
  observer_team: Team;
  rows: number;
  cols: number;
  cell_m: number;
  values: number[];
  i_intel: number[];
  i_vis_tier: VisTier[];
  h_blast: number[];
  i_threat: number[];
}

export interface BackendUnitTickBaseline {
  piece_id: string;
  team: Team;
  hp_start?: number;
  men_start?: number;
  ammo_start?: number;
  suppression_start?: number;
}

export interface BackendParticleTrackNode {
  piece_id: string;
  team: Team;
  pos_start: [number, number];
  pos_end: [number, number];
  initial_visibility: 0 | 1;
  is_prerender_skirt: boolean;
  keyframes: Array<[number, [number, number]]>;
  stop_exact_ms?: number;
  action_enum?: string;
  pending_action_enum?: string;
  cadence_segments?: BackendCadenceSegment[];
}

export interface BackendPlaybackEvent {
  exact_ms: number;
  category: string;
  event_kind: string;
  source_piece_id?: string;
  target_piece_id?: string;
  exact_hp_loss?: number;
  exact_supp_add?: number;
  hp_delta?: number;
  casualties?: number;
  ammo_spent?: number;
  terrain_cell?: [number, number];
  entity_id?: string;
  directive_id?: string;
}

export interface BackendTimeMachinePayload {
  tick: number;
  window_ms: [number, number];
  unit_baselines: BackendUnitTickBaseline[];
  particle_tracks: BackendParticleTrackNode[];
  playback_events: BackendPlaybackEvent[];
}

export interface CommandOutcomeJson {
  accepted: boolean;
  deferred_until_tick?: number;
  ticket_id?: number;
  exact_ms?: number;
  remote_delay_ticks?: number;
  via_runner?: boolean;
  code: string;
  detail: string;
  created_id?: number;
}

export interface ObservedSoldierPhysio {
  bowel: number;
  hunger: number;
  fatigue: number;
  morale: number;
  latched_urgent?: [boolean, boolean, boolean];
}

export interface ObservedSoldier {
  id: number;
  callsign: string;
  team: Team;
  squadId: number;
  lFieldId: number;
  pos: Vec2;
  facingDeg: number;
  posture: 'active' | 'pinned' | 'prone';
  alive: boolean;
  visTier: VisTier;
  hp?: number;
  suppression?: number;
  physio?: ObservedSoldierPhysio;
  weaponId?: string;
  orderKind?: string;
  pendingActionKind?: string;
  pendingActivateTick?: number;
  onSentryDuty?: boolean;
  slotInSquad?: number;
  dutyRole?: string;
  rankTier?: number;
  ageYears?: number;
  regions?: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState];
  bleedRatePerTick?: number;
  bleedingLoss?: number;
  dismountedFromVehicle?: number;
  inventory?: BackendInventoryItem[];
  subordination?: SubordinationKind;
  iFieldLevel?: number;
  within5mGate?: boolean;
  snapshotClockSeconds?: number;
}

export interface CableLink {
  linkId: number;
  team: Team;
  endpointA: Vec2;
  endpointB: Vec2;
  instanceA: string;
  instanceB: string;
  active: boolean;
  createdTick: number;
}

export interface GFieldCellJson {
  kind: 'State' | 'Work';
  g0: number;
  committed_en_route: number;
  actual_on_site: number;
}

export interface GFieldSnapshot {
  kind: 'g';
  rows: number;
  cols: number;
  cell_m: number;
  cells: Record<string, GFieldCellJson>;
}

export type LifeChannelKind = 'latrine' | 'food' | 'sleep' | 'medic' | 'work' | 'sentry';

export interface LifeSlotCellJson {
  channel: LifeChannelKind;
  cell: { r: number; c: number };
  potential: number;
  capacity: number;
  committed_en_route: number;
  actual_on_site: number;
  filth: number;
}

export interface LifeFieldPatchJson {
  l_field_id: number;
  owner_squad_id: number;
  center_pos: Vec2;
  center_cell: { r: number; c: number };
  slots: Record<string, LifeSlotCellJson>;
}

export interface LFieldSnapshot {
  kind: 'l';
  observer_team: Team;
  cell_m: number;
  life_fields: Record<string, LifeFieldPatchJson>;
}

export type BackendSlipFamily = 'O1' | 'O1A' | 'F1';
export type BackendSlipStatus = 'draft' | 'pending_stamp' | 'stamped' | 'dispatched' | 'voided';

export interface BackendFieldSlip {
  slip_id: string;
  family: BackendSlipFamily;
  title: string;
  status: BackendSlipStatus;
  issuer_unit_id: number;
  recipient_unit_id?: number | null;
  created_tick: number;
  stamped_tick?: number | null;
  stamp_seal?: string | null;
  fields: Record<string, unknown>;
  ticket_id?: number | null;
}

export type BackendConfrontationAction = 'pass' | 'detain' | 'confiscate' | 'escalate_force' | 'turn_back';
export type BackendConfrontationVerdict = 'cleared' | 'detained' | 'confiscated' | 'resisted' | 'turned_back';

export interface BackendConfrontationRequest {
  confrontation_id: string;
  stage: 'Q1' | 'Q2';
  inspector_unit_id: number;
  subject_id: string;
  declared_action: BackendConfrontationAction;
  evidence_slip_ids: string[];
  decree_refs: string[];
  disciplinary_record_ids: number[];
}

export interface BackendConfrontationSettlement {
  confrontation_id: string;
  resolved_tick: number;
  verdict: BackendConfrontationVerdict;
  unilateral_measure: string;
  receipt_code: string;
  legitimacy_delta: number;
  state_effects: string[];
}

export interface BackendDecreeDocument {
  decree_id: string;
  code: string;
  title: string;
  effective_tick: number;
  expires_tick?: number | null;
  active: boolean;
  clauses: string[];
  enforcement_rules: Record<string, unknown>;
}

export interface BackendDecreesPayload {
  version: number;
  decrees: BackendDecreeDocument[];
}
