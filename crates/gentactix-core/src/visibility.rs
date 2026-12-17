use crate::clock::TickReport;
use crate::damage_model::{BodyRegionState, SoldierRecord, VehicleDamageState, VehicleSubsystemKind};
use crate::directives::CableLinkRecord;
use crate::math_ops::{LifeChannel, SchmidtPostureState, SoldierPhysio, WorldPos};
use crate::ruleset::{ObjectiveSpec, ScenarioMeta};
use crate::state::{
    CombatLogEntry, DisciplinaryRecord, InventoryItem, MissionStatus, ObjectiveCaptureState,
    PendingSoldierAction, SoldierId, SoldierOrder, SuperiorMandate, TerrainDestructionRecord,
    UnitRecord, WorldState,
};
use crate::step_cache::{ScheduledEventKind, WorldInstanceKind};
use crate::time_machine::{
    mix_time_unit_hash, query_time_lut, ParticleTrackNode, PlaybackEvent, TimeCategory,
    TimeMachineFramePayload, UnitTickBaseline,
};
pub use crate::types::VisTier;
use crate::types::{PlatoonId, Team, UnitId, UnitOrder, UnitRole};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Maximum 16s tactical movement skirt outside friendly vision (64.0m = 8 cells).
pub const PRERENDER_SKIRT_MARGIN_M: f32 = 64.0;
/// `5m I 场门` close-proximity inspection radius (`SPEC_SOLDIER_SUBINSTANCE_ART.md §5.1`).
pub const INSPECTION_GATE_RADIUS_M: f32 = 5.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubordinationKind {
    DirectSubordinate,
    NonSubordinateAlly,
    EmptyEntity,
    ActiveHostile,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisibleUnitView {
    pub id: UnitId,
    pub callsign: String,
    pub team: Team,
    pub platoon_id: Option<PlatoonId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<UnitRole>,
    pub pos: WorldPos,
    pub facing_deg: f32,
    pub alive: bool,
    pub vis_tier: VisTier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub men: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hp: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suppression: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub posture: Option<SchmidtPostureState>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ammo_rounds: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order: Option<UnitOrder>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_vehicle: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_squad_id: Option<UnitId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub l_field_id: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preloaded_full_sim: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub soldiers: Option<Vec<SoldierRecord>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vehicle_damage: Option<VehicleDamageState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subordination: Option<SubordinationKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub i_field_level: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub within_5m_gate: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_clock_seconds: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_damage_hints: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub platoon_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub powertrain: Option<crate::cadence::VehiclePowertrainState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fuel_liters: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fuel_capacity_liters: Option<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisibleSoldierView {
    pub id: SoldierId,
    pub callsign: String,
    pub team: Team,
    pub squad_id: UnitId,
    pub l_field_id: u32,
    pub pos: WorldPos,
    pub facing_deg: f32,
    pub posture: SchmidtPostureState,
    pub alive: bool,
    pub vis_tier: VisTier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hp: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub suppression: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub physio: Option<SoldierPhysio>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub weapon_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub inventory: Option<Vec<InventoryItem>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub order: Option<SoldierOrder>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_action: Option<PendingSoldierAction>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locked_by_peer: Option<SoldierId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub on_sentry_duty: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_in_squad: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duty_role: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rank_tier: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub age_years: Option<u8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regions: Option<[BodyRegionState; 4]>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bleed_rate_per_tick: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bleeding_loss: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dismounted_from_vehicle: Option<UnitId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subordination: Option<SubordinationKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub i_field_level: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub within_5m_gate: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshot_clock_seconds: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VisibleInstanceView {
    pub instance_id: u64,
    pub kind: WorldInstanceKind,
    pub team: Team,
    pub pos: WorldPos,
    pub vis_tier: VisTier,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner_unit_id: Option<UnitId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inventory: Option<Vec<InventoryItem>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub facility_channel: Option<LifeChannel>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub buried: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subordination: Option<SubordinationKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub i_field_level: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub within_5m_gate: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScheduledEventSummary {
    pub event_id: u64,
    pub source_tick: u64,
    pub target_tick: u64,
    pub sec_in_tick: u32,
    pub exact_ms: u32,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subject_unit_id: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_pos: Option<WorldPos>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObservedSmokeCell {
    pub id: String,
    pub pos: WorldPos,
    pub radius_m: f32,
    pub density: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObservedStateView {
    pub tick: u64,
    pub clock_seconds: u64,
    pub observer_team: Team,
    pub fog_enforced: bool,
    pub units: Vec<VisibleUnitView>,
    #[serde(default)]
    pub soldiers: Vec<VisibleSoldierView>,
    #[serde(default)]
    pub visible_instances: Vec<VisibleInstanceView>,
    #[serde(default)]
    pub smoke: Vec<ObservedSmokeCell>,
    #[serde(default)]
    pub terrain_destructions: Vec<TerrainDestructionRecord>,
    #[serde(default)]
    pub cable_links: Vec<CableLinkRecord>,
    #[serde(default)]
    pub step_cache_queue: Vec<ScheduledEventSummary>,
    #[serde(default)]
    pub mandates: Vec<SuperiorMandate>,
    #[serde(default)]
    pub disciplinary_records: Vec<DisciplinaryRecord>,
    pub objectives: Vec<ObjectiveSpec>,
    #[serde(default)]
    pub objective_states: BTreeMap<String, ObjectiveCaptureState>,
    #[serde(default)]
    pub mission_status: MissionStatus,
    #[serde(default)]
    pub scenario_meta: ScenarioMeta,
    pub authoritative_sha256: String,
}

/// Evaluates cell visibility purely from the cognitive I-field (`team_i_vis_tier` backed by `I_intel`).
pub fn evaluate_cell_visibility(
    world: &WorldState,
    pos: WorldPos,
    observer_team: Team,
) -> VisTier {
    if !world.ruleset.enforce_fog_of_war {
        return VisTier::Full;
    }
    let Some(t_idx) = observer_team.index() else {
        return VisTier::Full;
    };
    let Ok(cell) = world.terrain.geom.world_to_cell(pos) else {
        return VisTier::Hidden;
    };
    let Ok(cidx) = world.terrain.idx(cell) else {
        return VisTier::Hidden;
    };
    world
        .team_i_vis_tier
        .get(t_idx)
        .and_then(|grid| grid.get(cidx).copied())
        .unwrap_or(VisTier::Hidden)
}

pub fn evaluate_unit_visibility(
    world: &WorldState,
    unit: &UnitRecord,
    observer_team: Team,
    _recent_logs: &[CombatLogEntry],
) -> VisTier {
    if !world.ruleset.enforce_fog_of_war
        || observer_team == Team::Neutral
        || unit.team == observer_team
        || unit.team == Team::Neutral
    {
        return VisTier::Full;
    }
    if !unit.alive {
        return VisTier::Hidden;
    }
    evaluate_cell_visibility(world, unit.pos, observer_team)
}

pub fn sample_i_field_level(world: &WorldState, pos: WorldPos, observer_team: Team) -> f32 {
    if !world.ruleset.enforce_fog_of_war || observer_team == Team::Neutral {
        return 1.0;
    }
    let Some(t_idx) = observer_team.index() else {
        return 1.0;
    };
    let Ok(cell) = world.terrain.geom.world_to_cell(pos) else {
        return 0.0;
    };
    let Ok(cidx) = world.terrain.idx(cell) else {
        return 0.0;
    };
    world
        .team_i_intel
        .get(t_idx)
        .and_then(|grid| grid.get(cidx).copied())
        .unwrap_or(0.0)
        .clamp(0.0, 1.0)
}

pub fn classify_unit_subordination(
    world: &WorldState,
    unit: &UnitRecord,
    observer_team: Team,
) -> SubordinationKind {
    if !unit.alive || unit.team == Team::Neutral {
        return SubordinationKind::EmptyEntity;
    }
    if observer_team == Team::Neutral {
        return SubordinationKind::DirectSubordinate;
    }
    if unit.team != observer_team {
        return SubordinationKind::ActiveHostile;
    }
    let primary_hq_platoon = world
        .units
        .values()
        .find(|u| u.alive && u.team == observer_team && u.role == UnitRole::PlatoonHq)
        .and_then(|u| u.platoon_id);
    if unit.is_player_controlled
        || primary_hq_platoon.is_none()
        || unit.platoon_id.is_none()
        || unit.platoon_id == primary_hq_platoon
    {
        SubordinationKind::DirectSubordinate
    } else {
        SubordinationKind::NonSubordinateAlly
    }
}

/// Evaluates the `5m I 场门` (`SPEC_SOLDIER_SUBINSTANCE_ART.md §5.1`).
/// Iron rule: `ActiveHostile` NEVER has a 5m gate (always returns `false` under fog),
/// and only friendly `DirectSubordinate` units/soldiers unlock the 5m gate!
pub fn is_within_5m_gate(
    world: &WorldState,
    observer_team: Team,
    target_pos: WorldPos,
    subordination: SubordinationKind,
) -> bool {
    let fog_enforced = world.ruleset.enforce_fog_of_war && observer_team != Team::Neutral;
    if subordination == SubordinationKind::ActiveHostile {
        return false;
    }
    if !fog_enforced {
        return true;
    }
    let thr = INSPECTION_GATE_RADIUS_M + 1e-3;
    if world.units.values().any(|u| {
        u.alive
            && u.team == observer_team
            && classify_unit_subordination(world, u, observer_team)
                == SubordinationKind::DirectSubordinate
            && u.pos.distance_to(target_pos) <= thr
    }) {
        return true;
    }
    world.soldiers.values().any(|s| {
        s.alive
            && s.team == observer_team
            && world.units.get(&s.squad_id.0).is_some_and(|u| {
                classify_unit_subordination(world, u, observer_team)
                    == SubordinationKind::DirectSubordinate
            })
            && s.pos.distance_to(target_pos) <= thr
    })
}

fn compute_external_vehicle_hints(unit: &UnitRecord) -> Vec<String> {
    let mut hints = Vec::new();
    if let Some(vd) = &unit.vehicle_damage {
        if vd.ammo_cooked_off {
            hints.push("弹药架殉爆焦黑".into());
        }
        if vd.burning {
            hints.push("车体起火浓烟".into());
        }
        if vd.subsystems[VehicleSubsystemKind::Tracks as usize] <= 0.35 {
            hints.push("履带断裂/瘫痪".into());
        }
        if vd.subsystems[VehicleSubsystemKind::MainGun as usize] <= 0.35 {
            hints.push("主炮身管受损".into());
        }
        if vd.subsystems[VehicleSubsystemKind::TurretRing as usize] <= 0.35 {
            hints.push("炮塔座圈卡滞".into());
        }
    }
    hints
}

fn soldier_duty_rank_age(epoch_seconds: u64, callsign: &str, slot: u16, dismounted: bool) -> (String, u8, u8) {
    let h = mix_time_unit_hash(epoch_seconds, callsign);
    let age = 19 + ((h & 0xF) as u8 % 15);
    if dismounted {
        return ("crew".into(), 3, age);
    }
    match slot {
        1 => ("squad_leader".into(), 4, age.max(24)),
        2 => ("radioman".into(), 2, age),
        _ => ("rifleman".into(), 1 + (((h >> 8) & 0x1) as u8), age),
    }
}

fn build_visible_unit_view(
    world: &WorldState,
    observer_team: Team,
    unit: &UnitRecord,
    tier: VisTier,
    include_detailed_damage: bool,
) -> VisibleUnitView {
    let fog_enforced = world.ruleset.enforce_fog_of_war && observer_team != Team::Neutral;
    let subordination = classify_unit_subordination(world, unit, observer_team);
    let within_5m = is_within_5m_gate(world, observer_team, unit.pos, subordination);
    let i_level = sample_i_field_level(world, unit.pos, observer_team);
    let snapshot_clock = (fog_enforced
        && subordination == SubordinationKind::DirectSubordinate
        && !within_5m
        && i_level < 0.35)
        .then(|| world.clock_seconds.saturating_sub(16));

    // Iron rule: ActiveHostile NEVER reveals internal inventory / crew / 8 vehicle subsystems.
    let allow_internal = if !fog_enforced {
        true
    } else {
        match subordination {
            SubordinationKind::DirectSubordinate => true,
            SubordinationKind::NonSubordinateAlly | SubordinationKind::EmptyEntity => within_5m,
            SubordinationKind::ActiveHostile => false,
        }
    };

    let pos = if tier == VisTier::Suspected {
        WorldPos::new(
            (unit.pos.x / 16.0).floor() * 16.0 + 8.0,
            (unit.pos.y / 16.0).floor() * 16.0 + 8.0,
        )
    } else {
        unit.pos
    };

    let (soldiers, vehicle_damage) = if include_detailed_damage && allow_internal && (tier == VisTier::Full || within_5m) {
        if unit.is_vehicle {
            (None, unit.vehicle_damage.clone())
        } else {
            (Some(unit.soldiers.clone()), None)
        }
    } else {
        (None, None)
    };
    let external_damage_hints = if unit.is_vehicle && tier >= VisTier::Spotted {
        Some(compute_external_vehicle_hints(unit))
    } else {
        None
    };
    let platoon_name = unit
        .platoon_id
        .and_then(|pid| world.platoons.get(&pid.0).map(|p| p.name.clone()));
    let (powertrain, fuel_liters, fuel_capacity_liters) =
        if unit.is_vehicle && allow_internal && (tier == VisTier::Full || within_5m) {
            if let Some(pt) = &unit.powertrain {
                (Some(pt.clone()), Some(pt.fuel_liters), Some(pt.fuel_capacity_liters))
            } else {
                (None, None, None)
            }
        } else {
            (None, None, None)
        };

    match tier {
        VisTier::Full if allow_internal => VisibleUnitView {
            id: unit.id,
            callsign: unit.callsign.clone(),
            team: unit.team,
            platoon_id: unit.platoon_id,
            role: Some(unit.role),
            pos,
            facing_deg: unit.facing_deg,
            alive: unit.alive,
            vis_tier: VisTier::Full,
            men: Some(unit.men),
            hp: Some(unit.hp),
            suppression: Some(unit.suppression),
            posture: Some(unit.posture),
            weapon_id: Some(unit.weapon_id.clone()),
            ammo_rounds: Some(unit.ammo_rounds),
            order: Some(unit.order.clone()),
            is_vehicle: Some(unit.is_vehicle),
            parent_squad_id: unit.parent_squad_id,
            l_field_id: unit.l_field_id,
            preloaded_full_sim: Some(unit.preloaded_full_sim),
            soldiers,
            vehicle_damage,
            subordination: Some(subordination),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
            snapshot_clock_seconds: snapshot_clock,
            external_damage_hints,
            platoon_name,
            powertrain,
            fuel_liters,
            fuel_capacity_liters,
        },
        VisTier::Full => VisibleUnitView {
            id: unit.id,
            callsign: unit.callsign.clone(),
            team: unit.team,
            platoon_id: None,
            role: Some(unit.role),
            pos,
            facing_deg: unit.facing_deg,
            alive: unit.alive,
            vis_tier: VisTier::Full,
            men: Some(unit.men),
            hp: Some(unit.hp),
            suppression: Some(unit.suppression),
            posture: Some(unit.posture),
            weapon_id: Some(unit.weapon_id.clone()),
            ammo_rounds: None,
            order: None,
            is_vehicle: Some(unit.is_vehicle),
            parent_squad_id: None,
            l_field_id: None,
            preloaded_full_sim: None,
            soldiers: None,
            vehicle_damage: None,
            subordination: Some(subordination),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
            snapshot_clock_seconds: snapshot_clock,
            external_damage_hints,
            platoon_name: None,
            powertrain: None,
            fuel_liters: None,
            fuel_capacity_liters: None,
        },
        VisTier::Spotted => VisibleUnitView {
            id: unit.id,
            callsign: unit.callsign.clone(),
            team: unit.team,
            platoon_id: None,
            role: Some(unit.role),
            pos,
            facing_deg: unit.facing_deg,
            alive: unit.alive,
            vis_tier: VisTier::Spotted,
            men: None,
            hp: None,
            suppression: None,
            posture: None,
            weapon_id: None,
            ammo_rounds: None,
            order: None,
            is_vehicle: Some(unit.is_vehicle),
            parent_squad_id: None,
            l_field_id: None,
            preloaded_full_sim: None,
            soldiers: None,
            vehicle_damage: None,
            subordination: Some(subordination),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
            snapshot_clock_seconds: snapshot_clock,
            external_damage_hints,
            platoon_name: None,
            powertrain: None,
            fuel_liters: None,
            fuel_capacity_liters: None,
        },
        VisTier::Suspected | VisTier::Hidden => VisibleUnitView {
            id: unit.id,
            callsign: format!("Unknown-{}", unit.id.0),
            team: unit.team,
            platoon_id: None,
            role: None,
            pos,
            facing_deg: 0.0,
            alive: unit.alive,
            vis_tier: VisTier::Suspected,
            men: None,
            hp: None,
            suppression: None,
            posture: None,
            weapon_id: None,
            ammo_rounds: None,
            order: None,
            is_vehicle: None,
            parent_squad_id: None,
            l_field_id: None,
            preloaded_full_sim: None,
            soldiers: None,
            vehicle_damage: None,
            subordination: Some(subordination),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
            snapshot_clock_seconds: snapshot_clock,
            external_damage_hints: None,
            platoon_name: None,
            powertrain: None,
            fuel_liters: None,
            fuel_capacity_liters: None,
        },
    }
}

pub fn build_observed_unit_detail(
    world: &WorldState,
    observer_team: Team,
    unit_id: UnitId,
    recent_logs: &[CombatLogEntry],
) -> Option<VisibleUnitView> {
    let unit = world.units.get(&unit_id.0)?;
    if unit.team == observer_team && !unit.alive && !unit.is_vehicle {
        return None;
    }
    let tier = if !unit.alive && unit.is_vehicle {
        let cell_tier = evaluate_cell_visibility(world, unit.pos, observer_team);
        if is_within_5m_gate(world, observer_team, unit.pos, SubordinationKind::EmptyEntity) {
            VisTier::Full
        } else {
            cell_tier
        }
    } else {
        evaluate_unit_visibility(world, unit, observer_team, recent_logs)
    };
    if tier == VisTier::Hidden {
        return None;
    }
    Some(build_visible_unit_view(world, observer_team, unit, tier, true))
}

pub fn build_observed_view(
    world: &WorldState,
    observer_team: Team,
    recent_logs: &[CombatLogEntry],
) -> ObservedStateView {
    build_observed_view_with_hash(world, observer_team, recent_logs, None)
}

pub fn build_observed_view_with_hash(
    world: &WorldState,
    observer_team: Team,
    recent_logs: &[CombatLogEntry],
    cached_sha256: Option<&str>,
) -> ObservedStateView {
    let fog_enforced = world.ruleset.enforce_fog_of_war && observer_team != Team::Neutral;
    let mut units = Vec::new();

    for unit in world.units.values() {
        if unit.team == observer_team && !unit.alive {
            continue;
        }
        let tier = evaluate_unit_visibility(world, unit, observer_team, recent_logs);
        if tier == VisTier::Hidden {
            continue;
        }
        units.push(build_visible_unit_view(world, observer_team, unit, tier, false));
    }

    let mut soldiers = Vec::new();
    for s in world.soldiers.values() {
        if !s.alive {
            continue;
        }
        let tier = if !fog_enforced || s.team == observer_team || s.team == Team::Neutral {
            VisTier::Full
        } else {
            evaluate_cell_visibility(world, s.pos, observer_team)
        };
        if tier == VisTier::Hidden {
            continue;
        }
        let subordination = world
            .units
            .get(&s.squad_id.0)
            .map(|u| classify_unit_subordination(world, u, observer_team))
            .unwrap_or_else(|| {
                if !fog_enforced || s.team == observer_team {
                    SubordinationKind::DirectSubordinate
                } else {
                    SubordinationKind::ActiveHostile
                }
            });
        let within_5m = is_within_5m_gate(world, observer_team, s.pos, subordination);
        let i_level = sample_i_field_level(world, s.pos, observer_team);
        let snapshot_clock = (fog_enforced
            && subordination == SubordinationKind::DirectSubordinate
            && !within_5m
            && i_level < 0.35)
            .then(|| world.clock_seconds.saturating_sub(16));
        let allow_internal = if !fog_enforced {
            true
        } else {
            match subordination {
                SubordinationKind::DirectSubordinate => true,
                SubordinationKind::NonSubordinateAlly | SubordinationKind::EmptyEntity => within_5m,
                SubordinationKind::ActiveHostile => false,
            }
        };
        let (duty_role, rank_tier, age_years) = soldier_duty_rank_age(
            world.epoch_seconds,
            &s.callsign,
            s.slot_in_squad,
            s.dismounted_from_vehicle.is_some(),
        );
        let pos = if tier == VisTier::Suspected {
            WorldPos::new(
                (s.pos.x / 16.0).floor() * 16.0 + 8.0,
                (s.pos.y / 16.0).floor() * 16.0 + 8.0,
            )
        } else {
            s.pos
        };
        soldiers.push(VisibleSoldierView {
            id: s.id,
            callsign: if allow_internal {
                s.callsign.clone()
            } else if tier >= VisTier::Spotted {
                format!("目标单兵-S{}", s.id.0)
            } else {
                format!("Unknown-S{}", s.id.0)
            },
            team: s.team,
            squad_id: s.squad_id,
            l_field_id: if allow_internal { s.l_field_id } else { 0 },
            pos,
            facing_deg: if tier >= VisTier::Spotted { s.facing_deg } else { 0.0 },
            posture: s.posture,
            alive: s.alive,
            vis_tier: tier,
            hp: (allow_internal && tier == VisTier::Full).then_some(s.hp),
            suppression: (allow_internal && tier == VisTier::Full).then_some(s.suppression),
            physio: allow_internal.then_some(s.physio),
            weapon_id: (tier >= VisTier::Full).then(|| s.weapon_id.clone()),
            inventory: allow_internal.then(|| s.inventory.clone()),
            order: allow_internal.then(|| s.order.clone()),
            pending_action: allow_internal.then(|| s.pending_action.clone()).flatten(),
            locked_by_peer: allow_internal.then_some(s.locked_by_peer).flatten(),
            on_sentry_duty: allow_internal.then_some(s.on_sentry_duty),
            slot_in_squad: allow_internal.then_some(s.slot_in_squad),
            duty_role: allow_internal.then_some(duty_role),
            rank_tier: allow_internal.then_some(rank_tier),
            age_years: allow_internal.then_some(age_years),
            regions: allow_internal.then_some(s.regions.clone()),
            bleed_rate_per_tick: allow_internal.then_some(s.bleed_rate_per_tick),
            bleeding_loss: allow_internal.then_some(s.bleeding_loss),
            dismounted_from_vehicle: allow_internal.then_some(s.dismounted_from_vehicle).flatten(),
            subordination: Some(subordination),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
            snapshot_clock_seconds: snapshot_clock,
        });
    }

    let mut visible_instances = Vec::new();
    for inst in world.world_instances.values() {
        if !inst.active {
            continue;
        }
        let within_5m =
            is_within_5m_gate(world, observer_team, inst.pos, SubordinationKind::EmptyEntity);
        let i_level = sample_i_field_level(world, inst.pos, observer_team);
        let tier = if !fog_enforced || inst.team == observer_team || within_5m {
            VisTier::Full
        } else {
            evaluate_cell_visibility(world, inst.pos, observer_team)
        };
        if tier == VisTier::Hidden {
            continue;
        }
        let pos = if tier == VisTier::Suspected {
            WorldPos::new(
                (inst.pos.x / 16.0).floor() * 16.0 + 8.0,
                (inst.pos.y / 16.0).floor() * 16.0 + 8.0,
            )
        } else {
            inst.pos
        };
        // Strict `5m I 场门` for EmptyEntity containers/corpses/facilities (`SPEC §5.1 (3)`):
        // Under fog of war, container inventory & identity tags unlock ONLY when within <= 5.0m!
        let reveal_inst_detail = !fog_enforced || within_5m;
        visible_instances.push(VisibleInstanceView {
            instance_id: inst.instance_id,
            kind: inst.kind,
            team: inst.team,
            pos,
            vis_tier: tier,
            label: if tier >= VisTier::Spotted {
                Some(inst.label.clone())
            } else {
                None
            },
            owner_unit_id: if reveal_inst_detail {
                inst.owner_unit_id
            } else {
                None
            },
            inventory: (reveal_inst_detail && !inst.inventory.is_empty())
                .then(|| inst.inventory.clone()),
            facility_channel: reveal_inst_detail.then_some(inst.facility_channel).flatten(),
            buried: reveal_inst_detail.then_some(inst.buried),
            subordination: Some(SubordinationKind::EmptyEntity),
            i_field_level: Some(i_level),
            within_5m_gate: Some(within_5m),
        });
    }

    let mut step_cache_queue = Vec::new();
    for bucket in world.step_cache.values() {
        for ev in bucket {
            if fog_enforced && ev.team != observer_team && ev.team != Team::Neutral {
                continue;
            }
            let (kind, subject_unit_id, target_pos, label) = match &ev.kind {
                ScheduledEventKind::CommandTicket {
                    unit_name,
                    command,
                    ..
                } => (
                    "task_command".to_string(),
                    command.subject_unit_id().map(|u| u.0),
                    None,
                    Some(unit_name.clone()),
                ),
                ScheduledEventKind::TimedDetonation {
                    instance_id,
                    pos,
                    ..
                } => (
                    "detonation".to_string(),
                    None,
                    Some(*pos),
                    Some(format!("charge_{instance_id}")),
                ),
                ScheduledEventKind::CommanderWave { wave_id, zones, .. } => (
                    "g_field_wave".to_string(),
                    None,
                    zones.first().map(|z| z.center),
                    Some(format!("wave_{wave_id}")),
                ),
                ScheduledEventKind::SoldierCommandTicket {
                    soldier_id, order, ..
                } => (
                    "soldier_command".to_string(),
                    Some(*soldier_id),
                    None,
                    Some(format!("S{}:{}", soldier_id, order.enum_tag())),
                ),
                ScheduledEventKind::GDirectiveTransition { transition } => match transition {
                    crate::directives::GDirectiveTransition::Activate { directive } => (
                        "g_directive_activate".to_string(),
                        Some(directive.unit_id),
                        directive.points.first().copied(),
                        Some(directive.command_id.clone()),
                    ),
                    crate::directives::GDirectiveTransition::Revoke {
                        command_id,
                        unit_id,
                    } => (
                        "g_directive_revoke".to_string(),
                        *unit_id,
                        None,
                        Some(command_id.clone()),
                    ),
                },
            };
            step_cache_queue.push(ScheduledEventSummary {
                event_id: ev.event_id,
                source_tick: ev.source_tick,
                target_tick: ev.target_tick,
                sec_in_tick: ((ev.exact_ms.saturating_sub(1)) / 1000) + 1,
                exact_ms: ev.exact_ms,
                kind,
                subject_unit_id,
                target_pos,
                label,
            });
        }
    }

    let mandates: Vec<SuperiorMandate> = world
        .mandates
        .values()
        .filter(|m| {
            !fog_enforced
                || world
                    .units
                    .get(&m.target_squad_id.0)
                    .is_some_and(|u| u.team == observer_team)
        })
        .cloned()
        .collect();
    let disciplinary_records: Vec<DisciplinaryRecord> = world
        .disciplinary_records
        .iter()
        .filter(|d| {
            !fog_enforced
                || world
                    .units
                    .get(&d.squad_id.0)
                    .is_some_and(|u| u.team == observer_team)
        })
        .cloned()
        .collect();

    let mut smoke = Vec::new();
    for r in 0..world.terrain.rows {
        for c in 0..world.terrain.cols {
            let idx = r * world.terrain.cols + c;
            let density = world.terrain.smoke_density.get(idx).copied().unwrap_or(0.0);
            if density <= 0.05 {
                continue;
            }
            let cell_m = world.terrain.geom.cell_size_m();
            let pos = WorldPos::new((c as f32 + 0.5) * cell_m, (r as f32 + 0.5) * cell_m);
            if fog_enforced && evaluate_cell_visibility(world, pos, observer_team) == VisTier::Hidden
            {
                continue;
            }
            smoke.push(ObservedSmokeCell {
                id: format!("smoke-{r}-{c}"),
                pos,
                radius_m: cell_m * (0.65 + 0.6 * density.clamp(0.0, 1.0)),
                density,
            });
        }
    }

    let terrain_destructions: Vec<TerrainDestructionRecord> = world
        .terrain_destructions
        .iter()
        .filter(|td| {
            !fog_enforced || evaluate_cell_visibility(world, td.pos, observer_team) != VisTier::Hidden
        })
        .cloned()
        .collect();

    let cable_links: Vec<CableLinkRecord> = world
        .cable_links
        .iter()
        .filter(|c| c.active && (!fog_enforced || c.team == observer_team || c.team == Team::Neutral))
        .cloned()
        .collect();

    let authoritative_sha256 = cached_sha256
        .map(str::to_string)
        .unwrap_or_else(|| world.authoritative_sha256());

    ObservedStateView {
        tick: world.tick,
        clock_seconds: world.clock_seconds,
        observer_team,
        fog_enforced,
        units,
        soldiers,
        visible_instances,
        smoke,
        terrain_destructions,
        cable_links,
        step_cache_queue,
        mandates,
        disciplinary_records,
        objectives: world.objectives.clone(),
        objective_states: world.objective_states.clone(),
        mission_status: world.mission_status.clone(),
        scenario_meta: world.scenario_meta.clone(),
        authoritative_sha256,
    }
}

/// Builds Time Machine Egress playback timeline with t=0s baselines, segmented keyframes,
/// mid-tick casualty stop_exact_ms clamping, and prerender skirt (visibility=0 ring).
pub fn build_egress_playback_frame(
    world: &WorldState,
    report: &TickReport,
    observer_team: Team,
) -> TimeMachineFramePayload {
    let fog_enforced = world.ruleset.enforce_fog_of_war;
    let mut tiers: BTreeMap<u32, VisTier> = BTreeMap::new();
    for (&uid, unit) in &world.units {
        let tier = if unit.alive {
            evaluate_unit_visibility(world, unit, observer_team, &report.tick_logs)
        } else if report.unit_start_baselines.contains_key(&uid) {
            if !fog_enforced || unit.team == observer_team || unit.team == Team::Neutral {
                VisTier::Full
            } else {
                let start = report.prior_positions.get(&uid).copied().unwrap_or(unit.pos);
                evaluate_cell_visibility(world, unit.pos, observer_team)
                    .max(evaluate_cell_visibility(world, start, observer_team))
            }
        } else {
            VisTier::Hidden
        };
        tiers.insert(uid, tier);
    }

    let mut playback_events = Vec::new();
    let mut causal_stop_ms: BTreeMap<u32, u32> = BTreeMap::new();
    for log in &report.tick_logs {
        let actor_name = world
            .units
            .get(&log.actor_id.0)
            .map(|u| u.callsign.as_str())
            .unwrap_or("unknown");
        let cat = match log.kind.as_str() {
            "fire" => TimeCategory::Bullet,
            "bleed_out" | "smoke" | "engineer_work" | "mine_trigger" => TimeCategory::Event,
            _ => TimeCategory::Shell,
        };
        let h = mix_time_unit_hash(report.clock_seconds, actor_name);
        let lut = query_time_lut(cat, h);
        let event_exact_ms = if log.kind == "fire" {
            report
                .fire_exact_ms
                .get(&log.actor_id.0)
                .copied()
                .unwrap_or(lut.exact_ms)
                .clamp(1, 16_000)
        } else {
            lut.exact_ms
        };

        if log.casualties > 0 || log.hp_loss > 0.0 {
            if let Some(tid) = log.target_id {
                causal_stop_ms
                    .entry(tid.0)
                    .and_modify(|m| *m = (*m).min(event_exact_ms))
                    .or_insert(event_exact_ms);
            } else {
                causal_stop_ms
                    .entry(log.actor_id.0)
                    .and_modify(|m| *m = (*m).min(event_exact_ms))
                    .or_insert(event_exact_ms);
            }
        }

        let actor_vis = tiers.get(&log.actor_id.0).copied().unwrap_or(VisTier::Hidden);
        let target_vis = log
            .target_id
            .and_then(|t| tiers.get(&t.0).copied())
            .unwrap_or(VisTier::Hidden);
        let actor_friendly = world
            .units
            .get(&log.actor_id.0)
            .is_some_and(|u| u.team == observer_team);
        let target_friendly = log
            .target_id
            .and_then(|t| world.units.get(&t.0))
            .is_some_and(|u| u.team == observer_team);
        if !actor_friendly
            && !target_friendly
            && actor_vis < VisTier::Suspected
            && target_vis < VisTier::Suspected
        {
            continue;
        }

        let terrain_cell = log
            .target_id
            .and_then(|t| world.units.get(&t.0))
            .and_then(|u| world.terrain.geom.world_to_cell(u.pos).ok())
            .map(|c| [c.r, c.c]);

        playback_events.push(PlaybackEvent {
            exact_ms: event_exact_ms,
            category: cat,
            event_kind: log.kind.clone(),
            source_piece_id: Some(log.actor_id.0.to_string()),
            target_piece_id: log.target_id.map(|t| t.0.to_string()),
            exact_hp_loss: Some(log.hp_loss.round() as u32),
            exact_supp_add: Some(log.suppression_add),
            hp_delta: Some(log.hp_loss),
            casualties: Some(log.casualties),
            ammo_spent: (!fog_enforced || actor_friendly).then_some(log.ammo_spent),
            terrain_cell,
            entity_id: None,
            directive_id: None,
        });
    }
    playback_events.sort_by_key(|ev| ev.exact_ms);

    let mut all_ids: BTreeSet<u32> = world.units.keys().copied().collect();
    all_ids.extend(report.unit_start_baselines.keys().copied());

    let mut unit_baselines = Vec::new();
    let mut particle_tracks = Vec::new();
    for uid in all_ids {
        let Some(unit) = world.units.get(&uid) else {
            continue;
        };
        let start_base = report.unit_start_baselines.get(&uid).copied();
        if !unit.alive && start_base.is_none() {
            continue;
        }
        let tier = tiers.get(&uid).copied().unwrap_or(VisTier::Hidden);
        let is_friendly_or_open = !fog_enforced || unit.team == observer_team;
        let is_visible = is_friendly_or_open || tier >= VisTier::Spotted;

        if is_visible {
            if let Some(sb) = start_base {
                let reveal_stats = is_friendly_or_open || tier == VisTier::Full;
                unit_baselines.push(UnitTickBaseline {
                    piece_id: unit.id.0.to_string(),
                    team: unit.team.as_str().to_string(),
                    hp_start: reveal_stats.then_some(sb.hp),
                    men_start: reveal_stats.then_some(sb.men),
                    ammo_start: is_friendly_or_open.then_some(sb.ammo_rounds),
                    suppression_start: reveal_stats.then_some(sb.suppression),
                });
            }
        }

        let start = report.prior_positions.get(&uid).copied().unwrap_or(unit.pos);
        let pos_start = [start.x, start.y];
        let pos_end = [unit.pos.x, unit.pos.y];
        let immobilized_mid_tick = !unit.alive
            || start_base.is_some_and(|sb| sb.eff_speed_scale > 0.0 && unit.effective_speed_scale() <= 0.0);
        let stop_exact_ms = if immobilized_mid_tick {
            Some(causal_stop_ms.get(&uid).copied().unwrap_or(16_000).clamp(1, 16_000))
        } else {
            None
        };
        let end_ms = stop_exact_ms.unwrap_or(16_000).max(1);
        let move_start_ms = report.unit_move_start_ms.get(&uid).copied().unwrap_or(0);
        let cadence_segments = report.unit_cadence.get(&uid).cloned().unwrap_or_default();
        let keyframes = if let Some(exact) = report.unit_exact_keyframes.get(&uid) {
            if exact.len() >= 2 {
                let mut trimmed: Vec<(u32, [f32; 2])> = exact
                    .iter()
                    .copied()
                    .filter(|&(ms, _)| ms <= end_ms)
                    .collect();
                if trimmed.is_empty() {
                    trimmed.push((0, pos_start));
                }
                if trimmed.last().is_none_or(|&(ms, _)| ms < end_ms) {
                    let last_xy = trimmed.last().map(|k| k.1).unwrap_or(pos_end);
                    trimmed.push((end_ms, last_xy));
                }
                trimmed
            } else {
                vec![(0, pos_start), (end_ms, pos_end)]
            }
        } else {
            build_track_keyframes(
                start,
                report.motion_waypoints.get(&uid).map(Vec::as_slice).unwrap_or(&[]),
                unit.pos,
                move_start_ms,
                end_ms,
                &cadence_segments,
            )
        };

        if is_visible {
            particle_tracks.push(ParticleTrackNode {
                piece_id: unit.id.0.to_string(),
                team: unit.team.as_str().to_string(),
                pos_start,
                pos_end,
                initial_visibility: 1,
                is_prerender_skirt: false,
                keyframes,
                stop_exact_ms,
                action_enum: None,
                pending_action_enum: None,
                cadence_segments,
            });
        } else if unit.alive {
            let in_skirt = world.units.values().any(|obs| {
                obs.alive
                    && obs.team == observer_team
                    && obs.pos.distance_to(unit.pos)
                        <= obs.effective_vision_m() + PRERENDER_SKIRT_MARGIN_M
            });
            if in_skirt {
                particle_tracks.push(ParticleTrackNode {
                    piece_id: unit.id.0.to_string(),
                    team: unit.team.as_str().to_string(),
                    pos_start,
                    pos_end,
                    initial_visibility: 0,
                    is_prerender_skirt: true,
                    keyframes,
                    stop_exact_ms: None,
                    action_enum: None,
                    pending_action_enum: None,
                    cadence_segments: Vec::new(),
                });
            }
        }
    }

    // Emit individual soldier Lagrangian particle tracks (with 0ms action enums) for preloaded/dismounted soldiers
    for (&sid, s) in &world.soldiers {
        let was_alive = report.soldier_prior_positions.contains_key(&sid);
        if !s.alive && !was_alive {
            continue;
        }
        let is_preloaded = s.dismounted_from_vehicle.is_some()
            || world
                .units
                .get(&s.squad_id.0)
                .is_some_and(|u| u.preloaded_full_sim);
        if !is_preloaded {
            continue;
        }
        let is_friendly_or_open = !fog_enforced || s.team == observer_team;
        let vis_tier = if is_friendly_or_open {
            VisTier::Full
        } else {
            evaluate_cell_visibility(world, s.pos, observer_team)
        };
        if !is_friendly_or_open && vis_tier < VisTier::Spotted {
            continue;
        }
        let start = report
            .soldier_prior_positions
            .get(&sid)
            .copied()
            .unwrap_or(s.pos);
        let stop_ms = (!s.alive).then_some(8_000);
        let end_ms = stop_ms.unwrap_or(16_000);
        let s_move_start_ms = report.soldier_move_start_ms.get(&sid).copied().unwrap_or(0);
        let s_cadence = report.soldier_cadence.get(&sid).cloned().unwrap_or_default();
        let keyframes = if let Some(exact) = report.soldier_exact_keyframes.get(&sid) {
            if !exact.is_empty() {
                if let Some(stop) = stop_ms {
                    let mut trimmed: Vec<(u32, [f32; 2])> =
                        exact.iter().copied().filter(|&(ms, _)| ms <= stop).collect();
                    if trimmed.last().map(|&(m, _)| m) != Some(stop) {
                        let p = trimmed.last().map(|&(_, xy)| xy).unwrap_or([s.pos.x, s.pos.y]);
                        trimmed.push((stop, p));
                    }
                    trimmed
                } else {
                    exact.clone()
                }
            } else {
                build_track_keyframes(
                    start,
                    report
                        .soldier_motion_waypoints
                        .get(&sid)
                        .map(Vec::as_slice)
                        .unwrap_or(&[]),
                    s.pos,
                    s_move_start_ms,
                    end_ms,
                    &s_cadence,
                )
            }
        } else {
            build_track_keyframes(
                start,
                report
                    .soldier_motion_waypoints
                    .get(&sid)
                    .map(Vec::as_slice)
                    .unwrap_or(&[]),
                s.pos,
                s_move_start_ms,
                end_ms,
                &s_cadence,
            )
        };
        particle_tracks.push(ParticleTrackNode {
            piece_id: format!("S{}", sid),
            team: s.team.as_str().to_string(),
            pos_start: [start.x, start.y],
            pos_end: [s.pos.x, s.pos.y],
            initial_visibility: 1,
            is_prerender_skirt: false,
            keyframes,
            stop_exact_ms: stop_ms,
            action_enum: Some(s.order.enum_tag().to_string()),
            pending_action_enum: is_friendly_or_open
                .then(|| s.pending_action.as_ref().map(|p| p.action_kind.clone()))
                .flatten(),
            cadence_segments: s_cadence,
        });
    }

    TimeMachineFramePayload {
        tick: report.tick,
        window_ms: [0, 16000],
        unit_baselines,
        particle_tracks,
        playback_events,
    }
}

fn build_track_keyframes(
    start: WorldPos,
    mid_waypoints: &[WorldPos],
    end: WorldPos,
    move_start_ms: u32,
    end_ms: u32,
    cadence_segments: &[crate::cadence::CadenceSegment],
) -> Vec<(u32, [f32; 2])> {
    let mut pts = Vec::with_capacity(mid_waypoints.len() + 2);
    pts.push(start);
    for &wp in mid_waypoints {
        if pts.last().is_some_and(|p| p.distance_to(wp) > 0.25) && wp.distance_to(end) > 0.25 {
            pts.push(wp);
        }
    }
    if pts.last().is_some_and(|p| p.distance_to(end) > 0.25) {
        pts.push(end);
    }

    if pts.len() <= 1 {
        let p0 = [start.x, start.y];
        return vec![(0, p0), (end_ms, p0)];
    }

    let eff_start = move_start_ms.min(end_ms.saturating_sub(1));
    let span_ms = end_ms.saturating_sub(eff_start).max(1);
    let mut total_len = 0.0f32;
    let mut cum_lens = Vec::with_capacity(pts.len());
    cum_lens.push(0.0f32);
    for w in pts.windows(2) {
        total_len += w[0].distance_to(w[1]);
        cum_lens.push(total_len);
    }
    let denom = total_len.max(1e-4);

    // Build cadence-speed cumulative distance profile S(t) so keyframe timestamps track real
    // braking/shifting/turning/accelerating speeds instead of constant-velocity arc-length!
    let mut cad_profile: Vec<(u32, u32, f32, f32)> = Vec::new(); // (t0, t1, s0, s1)
    let mut total_cad_dist = 0.0f32;
    for seg in cadence_segments {
        let t0 = seg.start_ms.max(eff_start).min(end_ms);
        let t1 = seg.end_ms.min(end_ms);
        if t1 <= t0 {
            continue;
        }
        let ds = seg.speed_mps.max(0.0) * ((t1 - t0) as f32 / 1000.0);
        if ds > 1e-4 {
            let s0 = total_cad_dist;
            total_cad_dist += ds;
            cad_profile.push((t0, t1, s0, total_cad_dist));
        }
    }

    let mut out = Vec::with_capacity(pts.len() + usize::from(eff_start > 0));
    if eff_start > 0 {
        out.push((0, [start.x, start.y]));
    }
    let mut prev_t = eff_start;
    for (i, (p, &cum)) in pts.iter().zip(cum_lens.iter()).enumerate() {
        let t = if i == 0 {
            eff_start
        } else if i + 1 == pts.len() {
            end_ms
        } else {
            let frac = (cum / denom).clamp(0.0, 1.0);
            let raw_t = if total_cad_dist > 0.05 {
                let target_s = frac * total_cad_dist;
                let mut found = eff_start + ((frac * (span_ms as f32)).round() as u32);
                for &(t0, t1, s0, s1) in &cad_profile {
                    if target_s <= s1 + 1e-4 {
                        let local = ((target_s - s0) / (s1 - s0).max(1e-4)).clamp(0.0, 1.0);
                        found = t0 + ((local * ((t1 - t0) as f32)).round() as u32);
                        break;
                    }
                }
                found
            } else {
                eff_start + ((frac * (span_ms as f32)).round() as u32)
            };
            let min_t = prev_t.saturating_add(1).min(end_ms.saturating_sub(1).max(eff_start + 1));
            let max_t = end_ms.saturating_sub(1).max(min_t);
            raw_t.clamp(min_t, max_t)
        };
        prev_t = t;
        out.push((t, [p.x, p.y]));
    }
    out
}
