use crate::catalog::ItemCatalog;
use crate::clock::ballistics_field::RadialBlastField;
use crate::clock::generate_work_points;
use crate::damage_model::{SoldierRecord, VehicleSubsystemKind};
use crate::math_ops::{
    AugmentedArcIntegrator, CellCoord, DetonatorSwitchEntity, LifeChannel, SchmidtPostureState,
    SoldierPhysio, WorldPos,
};
use crate::ruleset::{SimRuleset, UnitSpawnSpec};
use crate::state::{
    take_inventory_item, try_push_inventory_item, InventoryItem, MandateCriterion, MandateStatus,
    PeerInteractKind, PipelineTaskKind, SoldierId, SoldierInstance, SoldierOrder, SuperiorMandate,
    WorldState, CONTAINER_MAX_GRID_SLOTS, CONTAINER_MAX_LOAD_KG, SOLDIER_MAX_GRID_SLOTS,
    SOLDIER_MAX_LOAD_KG,
};
use crate::step_cache::{
    ScheduledEventKind, ScheduledStepEvent, WaveZoneSpec, WorldInstanceKind,
    MAX_STEP_CACHE_HORIZON_TICKS,
};
use crate::terrain::TerrainKind;
use crate::time_machine::{mix_time_unit_hash, query_time_lut, TimeCategory};
use crate::types::{
    EngineerWorkKind, FireDiscipline, MobilityKind, MoveStance, Team, UnitId, UnitOrder,
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TacticalCommand {
    MoveUnit {
        unit_id: UnitId,
        waypoints: Vec<WorldPos>,
        #[serde(default)]
        stance: MoveStance,
    },
    AttackPos {
        unit_id: UnitId,
        target: WorldPos,
        #[serde(default)]
        fire_mode: FireDiscipline,
    },
    AttackUnit {
        unit_id: UnitId,
        target_id: UnitId,
        #[serde(default)]
        chase: bool,
        #[serde(default)]
        fire_mode: FireDiscipline,
    },
    HoldUnit {
        unit_id: UnitId,
    },
    SetFireDiscipline {
        unit_id: UnitId,
        discipline: FireDiscipline,
    },
    PopSmoke {
        unit_id: UnitId,
        target: WorldPos,
    },
    BuildWork {
        unit_id: UnitId,
        work: EngineerWorkKind,
        waypoints: Vec<WorldPos>,
    },
    ArmDetonator {
        unit_id: UnitId,
        switch_pos: WorldPos,
        charge_positions: Vec<WorldPos>,
        wire_polyline: Vec<WorldPos>,
    },
    TriggerDetonator {
        unit_id: UnitId,
        switch_id: u64,
    },
    SpawnPlatoon {
        name: String,
        team: Team,
    },
    SpawnUnit {
        spec: Box<UnitSpawnSpec>,
    },
    DespawnUnit {
        unit_id: UnitId,
    },
    EditTerrain {
        cell: CellCoord,
        #[serde(default)]
        elev_delta: Option<f32>,
        #[serde(default)]
        terrain_kind: Option<TerrainKind>,
        #[serde(default)]
        cover_add: Option<f32>,
        #[serde(default)]
        smoke_add: Option<f32>,
    },
    SetRuleset {
        ruleset: SimRuleset,
    },
    SetNight {
        night: bool,
    },
    ScheduleTimedCharge {
        unit_id: UnitId,
        pos: WorldPos,
        delay_ticks: u64,
        #[serde(default = "default_charge_radius")]
        blast_radius_m: f32,
        #[serde(default = "default_charge_kpa")]
        blast_kpa: f32,
        #[serde(default = "default_charge_crater")]
        crater_depth_m: f32,
    },
    CancelStepEvent {
        event_id: u64,
    },
    IssueCommanderWave {
        team: Team,
        #[serde(default)]
        hq_unit_id: Option<UnitId>,
        delay_ticks: u64,
        zones: Vec<WaveZoneSpec>,
    },
    AddPreloadZone {
        center: WorldPos,
        radius_m: f32,
    },
    SetPlayerControlled {
        unit_id: UnitId,
        is_player_controlled: bool,
    },
    SetVehicleCasemate {
        unit_id: UnitId,
        casemate_fixed: bool,
    },
    SplitSquad {
        mother_id: UnitId,
        soldier_ids: Vec<SoldierId>,
        #[serde(default)]
        callsign: Option<String>,
    },
    IssueSoldierOrder {
        soldier_id: SoldierId,
        order: SoldierOrder,
    },
    StartCollaborativePipeline {
        soldier_ids: Vec<SoldierId>,
        sub: PipelineTaskKind,
        src_pos: WorldPos,
        dst_pos: WorldPos,
        #[serde(default)]
        src_instance_id: Option<u64>,
        #[serde(default)]
        dst_instance_id: Option<u64>,
    },
    PlaceCampFacility {
        #[serde(default)]
        owner_unit_id: Option<UnitId>,
        team: Team,
        pos: WorldPos,
        channel: LifeChannel,
        #[serde(default = "default_facility_cap")]
        capacity: u16,
        #[serde(default)]
        label: Option<String>,
        #[serde(default)]
        inventory: Vec<InventoryItem>,
    },
    SpawnSupplyBox {
        #[serde(default)]
        owner_unit_id: Option<UnitId>,
        team: Team,
        pos: WorldPos,
        #[serde(default)]
        label: Option<String>,
        inventory: Vec<InventoryItem>,
    },
    TransferInventory {
        #[serde(default)]
        from_soldier_id: Option<SoldierId>,
        #[serde(default)]
        from_instance_id: Option<u64>,
        #[serde(default)]
        to_soldier_id: Option<SoldierId>,
        #[serde(default)]
        to_instance_id: Option<u64>,
        item_id: String,
        quantity: u32,
        #[serde(default)]
        meta_tag: Option<String>,
    },
    DismountCrewForRepair {
        vehicle_id: UnitId,
        subsystem: VehicleSubsystemKind,
        #[serde(default = "default_repair_ticks")]
        remain_ticks: u16,
    },
    IssueSuperiorMandate {
        target_squad_id: UnitId,
        deadline_ticks: u64,
        title: String,
        criterion: MandateCriterion,
    },
}

const fn default_charge_radius() -> f32 {
    24.0
}
const fn default_charge_kpa() -> f32 {
    140.0
}
const fn default_charge_crater() -> f32 {
    2.0
}
const fn default_facility_cap() -> u16 {
    4
}
const fn default_repair_ticks() -> u16 {
    2
}

impl TacticalCommand {
    #[inline]
    pub const fn time_category(&self) -> Option<TimeCategory> {
        match self {
            Self::MoveUnit { .. } => Some(TimeCategory::Movement),
            Self::AttackPos { .. } | Self::AttackUnit { .. } => Some(TimeCategory::Bullet),
            Self::HoldUnit { .. } | Self::SetFireDiscipline { .. } | Self::PopSmoke { .. } => {
                Some(TimeCategory::Command)
            }
            Self::BuildWork { .. } | Self::ArmDetonator { .. } | Self::TriggerDetonator { .. } => {
                Some(TimeCategory::Event)
            }
            Self::SpawnPlatoon { .. }
            | Self::SpawnUnit { .. }
            | Self::DespawnUnit { .. }
            | Self::EditTerrain { .. }
            | Self::SetRuleset { .. }
            | Self::SetNight { .. }
            | Self::ScheduleTimedCharge { .. }
            | Self::CancelStepEvent { .. }
            | Self::IssueCommanderWave { .. }
            | Self::AddPreloadZone { .. }
            | Self::SetPlayerControlled { .. }
            | Self::SetVehicleCasemate { .. }
            | Self::SplitSquad { .. }
            | Self::IssueSoldierOrder { .. }
            | Self::StartCollaborativePipeline { .. }
            | Self::PlaceCampFacility { .. }
            | Self::SpawnSupplyBox { .. }
            | Self::TransferInventory { .. }
            | Self::DismountCrewForRepair { .. }
            | Self::IssueSuperiorMandate { .. } => None,
        }
    }

    #[inline]
    pub const fn subject_unit_id(&self) -> Option<UnitId> {
        match self {
            Self::MoveUnit { unit_id, .. }
            | Self::AttackPos { unit_id, .. }
            | Self::AttackUnit { unit_id, .. }
            | Self::HoldUnit { unit_id }
            | Self::SetFireDiscipline { unit_id, .. }
            | Self::PopSmoke { unit_id, .. }
            | Self::BuildWork { unit_id, .. }
            | Self::ArmDetonator { unit_id, .. }
            | Self::TriggerDetonator { unit_id, .. }
            | Self::ScheduleTimedCharge { unit_id, .. } => Some(*unit_id),
            Self::SplitSquad { mother_id, .. } => Some(*mother_id),
            Self::DismountCrewForRepair { vehicle_id, .. } => Some(*vehicle_id),
            Self::IssueCommanderWave { hq_unit_id, .. } => *hq_unit_id,
            Self::SpawnPlatoon { .. }
            | Self::SpawnUnit { .. }
            | Self::DespawnUnit { .. }
            | Self::EditTerrain { .. }
            | Self::SetRuleset { .. }
            | Self::SetNight { .. }
            | Self::CancelStepEvent { .. }
            | Self::AddPreloadZone { .. }
            | Self::SetPlayerControlled { .. }
            | Self::SetVehicleCasemate { .. }
            | Self::IssueSoldierOrder { .. }
            | Self::StartCollaborativePipeline { .. }
            | Self::PlaceCampFacility { .. }
            | Self::SpawnSupplyBox { .. }
            | Self::TransferInventory { .. }
            | Self::IssueSuperiorMandate { .. } => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct CommandOutcome {
    pub accepted: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub deferred_until_tick: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ticket_id: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exact_ms: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_delay_ticks: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via_runner: Option<bool>,
    pub code: String,
    pub detail: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_id: Option<u32>,
}

impl CommandOutcome {
    pub(crate) fn ok(code: &str, detail: impl Into<String>, created_id: Option<u32>) -> Self {
        Self {
            accepted: true,
            deferred_until_tick: None,
            ticket_id: None,
            exact_ms: None,
            remote_delay_ticks: None,
            via_runner: None,
            code: code.to_string(),
            detail: detail.into(),
            created_id,
        }
    }

    pub fn reject(code: &str, detail: impl Into<String>) -> Self {
        Self {
            accepted: false,
            deferred_until_tick: None,
            ticket_id: None,
            exact_ms: None,
            remote_delay_ticks: None,
            via_runner: None,
            code: code.to_string(),
            detail: detail.into(),
            created_id: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CommandAccessOffset {
    pub delay_ticks: u64,
    pub via_runner: bool,
    pub detail: String,
}

pub fn validate_tactical_command_access(
    world: &WorldState,
    cmd: &TacticalCommand,
) -> Result<CommandAccessOffset, (String, String)> {
    let Some(uid) = cmd.subject_unit_id() else {
        return Ok(CommandAccessOffset {
            delay_ticks: 0,
            via_runner: false,
            detail: String::new(),
        });
    };
    let Some(unit) = world.units.get(&uid.0) else {
        return Err(("UNIT_NOT_FOUND".into(), format!("unknown unit {}", uid.0)));
    };
    if !unit.alive {
        return Err(("UNIT_DESTROYED".into(), format!("unit {} is destroyed", uid.0)));
    }
    if world.ruleset.enforce_command_radius {
        if let Some(pid) = unit.platoon_id {
            if let Some(hq_uid) = world.platoons.get(&pid.0).and_then(|p| p.hq_unit) {
                if hq_uid != uid {
                    if let Some(hq) = world.units.get(&hq_uid.0).filter(|h| h.alive) {
                        let dist = hq.pos.distance_to(unit.pos);
                        let direct_limit = hq.effective_radio_range_m.max(8.0);
                        if dist > direct_limit {
                            let eta = if unit.base_radio_range_m > 1.0 {
                                (unit.effective_radio_range_m / unit.base_radio_range_m).clamp(0.0, 1.0)
                            } else {
                                0.0
                            };
                            let runner_ticks = ((dist / 64.0).ceil() as u64)
                                .clamp(1, MAX_STEP_CACHE_HORIZON_TICKS);
                            if eta <= 0.05 {
                                return Ok(CommandAccessOffset {
                                    delay_ticks: runner_ticks,
                                    via_runner: true,
                                    detail: format!(
                                        "remote runner courier +{runner_ticks} ticks (+{}s), radio blackout (dist={dist:.1}m)",
                                        runner_ticks * 16
                                    ),
                                });
                            }
                            let excess = dist - direct_limit;
                            let radio_ticks = ((excess / (80.0 * eta)).ceil() as u64)
                                .clamp(1, MAX_STEP_CACHE_HORIZON_TICKS);
                            if runner_ticks < radio_ticks {
                                return Ok(CommandAccessOffset {
                                    delay_ticks: runner_ticks,
                                    via_runner: true,
                                    detail: format!(
                                        "remote runner courier +{runner_ticks} ticks (+{}s, dist={dist:.1}m > {direct_limit:.1}m)",
                                        runner_ticks * 16
                                    ),
                                });
                            }
                            return Ok(CommandAccessOffset {
                                delay_ticks: radio_ticks,
                                via_runner: false,
                                detail: format!(
                                    "remote radio relay +{radio_ticks} ticks (+{}s, eta={eta:.2}, dist={dist:.1}m > {direct_limit:.1}m)",
                                    radio_ticks * 16
                                ),
                            });
                        }
                    }
                }
            }
        }
    }
    Ok(CommandAccessOffset {
        delay_ticks: 0,
        via_runner: false,
        detail: String::new(),
    })
}

pub fn execute_command_immediate(
    world: &mut WorldState,
    catalog: &ItemCatalog,
    cmd: &TacticalCommand,
) -> CommandOutcome {
    if let Err((code, detail)) = validate_tactical_command_access(world, cmd) {
        return CommandOutcome::reject(&code, detail);
    }

    match cmd {
        TacticalCommand::MoveUnit {
            unit_id,
            waypoints,
            stance,
        } => {
            if waypoints.is_empty() {
                return CommandOutcome::reject("EMPTY_WAYPOINTS", "move requires >= 1 waypoint");
            }
            for &wp in waypoints {
                if let Err(e) = world.terrain.geom.world_to_cell(wp) {
                    return CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string());
                }
            }
            let u = world.units.get_mut(&unit_id.0).unwrap();
            u.order = UnitOrder::Move {
                waypoints: waypoints.clone(),
                stance: *stance,
            };
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("ORDER_ACCEPTED", "move order set", None)
        }
        TacticalCommand::AttackPos {
            unit_id,
            target,
            fire_mode,
        } => {
            if let Err(e) = world.terrain.geom.world_to_cell(*target) {
                return CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string());
            }
            let u = world.units.get_mut(&unit_id.0).unwrap();
            u.fire_discipline = *fire_mode;
            u.order = UnitOrder::AttackPos {
                target: *target,
                fire_mode: *fire_mode,
            };
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("ORDER_ACCEPTED", "attack_pos order set", None)
        }
        TacticalCommand::AttackUnit {
            unit_id,
            target_id,
            chase,
            fire_mode,
        } => {
            let Some(tgt) = world.units.get(&target_id.0) else {
                return CommandOutcome::reject("TARGET_NOT_FOUND", "target unit missing");
            };
            if !tgt.alive {
                return CommandOutcome::reject("TARGET_DESTROYED", "target already destroyed");
            }
            let u = world.units.get_mut(&unit_id.0).unwrap();
            u.fire_discipline = *fire_mode;
            u.order = UnitOrder::AttackUnit {
                target: *target_id,
                chase: *chase,
                fire_mode: *fire_mode,
            };
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("ORDER_ACCEPTED", "attack_unit order set", None)
        }
        TacticalCommand::HoldUnit { unit_id } => {
            world.units.get_mut(&unit_id.0).unwrap().order = UnitOrder::Hold;
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("ORDER_ACCEPTED", "unit holding", None)
        }
        TacticalCommand::SetFireDiscipline {
            unit_id,
            discipline,
        } => {
            world.units.get_mut(&unit_id.0).unwrap().fire_discipline = *discipline;
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("DISCIPLINE_SET", "fire discipline updated", None)
        }
        TacticalCommand::PopSmoke { unit_id, target } => {
            if let Err(e) = world.terrain.geom.world_to_cell(*target) {
                return CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string());
            }
            let u = world.units.get_mut(&unit_id.0).unwrap();
            if u.smoke_grenades == 0 {
                return CommandOutcome::reject("NO_SMOKE_GRENADE", "no smoke grenades left");
            }
            u.order = UnitOrder::PopSmoke { target: *target };
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("SMOKE_ORDERED", "smoke order queued", None)
        }
        TacticalCommand::BuildWork {
            unit_id,
            work,
            waypoints,
        } => {
            if waypoints.is_empty() {
                return CommandOutcome::reject("EMPTY_WAYPOINTS", "build_work needs waypoints");
            }
            for &wp in waypoints {
                if let Err(e) = world.terrain.geom.world_to_cell(wp) {
                    return CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string());
                }
            }
            world.engineer_integrators.remove(&unit_id.0);
            for pt in generate_work_points(*work, waypoints) {
                if let Ok(cell) = world.terrain.geom.world_to_cell(pt) {
                    if let Ok(cidx) = world.terrain.idx(cell) {
                        world.g_work_remaining.entry(cidx).or_insert(40.0);
                    }
                }
            }
            world.units.get_mut(&unit_id.0).unwrap().order = UnitOrder::BuildWork {
                work: *work,
                waypoints: waypoints.clone(),
            };
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("BUILD_WORK_ORDERED", "engineer work assigned", None)
        }
        TacticalCommand::ArmDetonator {
            unit_id,
            switch_pos,
            charge_positions,
            wire_polyline,
        } => execute_arm_detonator(world, *unit_id, *switch_pos, charge_positions, wire_polyline),
        TacticalCommand::TriggerDetonator { unit_id, switch_id } => {
            execute_trigger_detonator(world, *unit_id, *switch_id)
        }
        TacticalCommand::SpawnPlatoon { name, team } => {
            let pid = world.spawn_platoon(name.clone(), *team);
            CommandOutcome::ok("PLATOON_SPAWNED", format!("platoon {}", pid.0), Some(pid.0))
        }
        TacticalCommand::SpawnUnit { spec } => match world.spawn_unit(spec, catalog) {
            Ok(uid) => CommandOutcome::ok("UNIT_SPAWNED", format!("unit {}", uid.0), Some(uid.0)),
            Err(e) => CommandOutcome::reject("SPAWN_FAILED", e),
        },
        TacticalCommand::DespawnUnit { unit_id } => {
            if world.despawn_unit(*unit_id) {
                CommandOutcome::ok("UNIT_DESPAWNED", format!("unit {} removed", unit_id.0), None)
            } else {
                CommandOutcome::reject("UNIT_NOT_FOUND", "unknown unit")
            }
        }
        TacticalCommand::EditTerrain {
            cell,
            elev_delta,
            terrain_kind,
            cover_add,
            smoke_add,
        } => {
            if !world.ruleset.allow_runtime_map_edit {
                return CommandOutcome::reject(
                    "MAP_EDIT_DISABLED",
                    "ruleset prohibits runtime map editing",
                );
            }
            match world
                .terrain
                .mutate_cell(*cell, *elev_delta, *terrain_kind, *cover_add, *smoke_add)
            {
                Ok(()) => CommandOutcome::ok("TERRAIN_EDITED", "cell mutated", None),
                Err(e) => CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string()),
            }
        }
        TacticalCommand::SetRuleset { ruleset } => {
            world.ruleset = ruleset.clone();
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("RULESET_UPDATED", "ruleset updated", None)
        }
        TacticalCommand::SetNight { night } => {
            world.night = *night;
            CommandOutcome::ok("NIGHT_UPDATED", format!("night={night}"), None)
        }
        TacticalCommand::ScheduleTimedCharge {
            unit_id,
            pos,
            delay_ticks,
            blast_radius_m,
            blast_kpa,
            crater_depth_m,
        } => {
            if *delay_ticks == 0 || *delay_ticks > MAX_STEP_CACHE_HORIZON_TICKS {
                return CommandOutcome::reject(
                    "INVALID_DELAY_TICKS",
                    format!("delay_ticks must be in 1..={MAX_STEP_CACHE_HORIZON_TICKS}"),
                );
            }
            let team = world.units[&unit_id.0].team;
            let unit_name = world.units[&unit_id.0].callsign.clone();
            let target_tick = world.tick.saturating_add(*delay_ticks);
            let inst_id = match world.create_world_instance(
                WorldInstanceKind::TimedCharge,
                team,
                Some(*unit_id),
                *pos,
                format!("timed_charge_{unit_name}"),
                *blast_radius_m,
                *blast_kpa,
                *crater_depth_m,
            ) {
                Ok(id) => id,
                Err(e) => return CommandOutcome::reject("OUT_OF_BOUNDS", e),
            };
            let h = mix_time_unit_hash(world.clock_seconds, &unit_name);
            let exact_ms = query_time_lut(TimeCategory::Event, h).exact_ms;
            match world.schedule_step_event(ScheduledStepEvent {
                event_id: 0,
                source_tick: world.tick,
                target_tick,
                exact_ms,
                team,
                kind: ScheduledEventKind::TimedDetonation {
                    instance_id: inst_id,
                    team,
                    pos: *pos,
                    blast_radius_m: *blast_radius_m,
                    blast_kpa: *blast_kpa,
                    crater_depth_m: *crater_depth_m,
                },
            }) {
                Ok(eid) => CommandOutcome {
                    accepted: true,
                    deferred_until_tick: Some(target_tick),
                    ticket_id: Some(eid),
                    exact_ms: Some(exact_ms),
                    remote_delay_ticks: None,
                    via_runner: None,
                    code: "TIMED_CHARGE_SCHEDULED".into(),
                    detail: format!("instance #{inst_id} created, detonates at tick {target_tick}"),
                    created_id: Some(inst_id as u32),
                },
                Err(e) => CommandOutcome::reject("SCHEDULE_FAILED", e),
            }
        }
        TacticalCommand::CancelStepEvent { event_id } => {
            match world.cancel_step_event(*event_id, None) {
                Some(removed) => {
                    match removed.kind {
                        ScheduledEventKind::TimedDetonation { instance_id, .. } => {
                            if let Some(inst) = world.world_instances.get_mut(&instance_id) {
                                inst.active = false;
                            }
                        }
                        ScheduledEventKind::SoldierCommandTicket { soldier_id, .. } => {
                            if let Some(s) = world.soldiers.get_mut(&soldier_id) {
                                if s.pending_action
                                    .as_ref()
                                    .is_some_and(|p| p.ticket_id == *event_id)
                                {
                                    s.pending_action = None;
                                }
                            }
                        }
                        _ => {}
                    }
                    CommandOutcome::ok(
                        "STEP_EVENT_CANCELLED",
                        format!("cancelled event #{event_id}"),
                        None,
                    )
                }
                None => CommandOutcome::reject(
                    "EVENT_NOT_FOUND",
                    format!("step_cache event #{event_id} not found"),
                ),
            }
        }
        TacticalCommand::IssueCommanderWave {
            team,
            hq_unit_id: _,
            delay_ticks,
            zones,
        } => {
            if zones.is_empty() {
                return CommandOutcome::reject("EMPTY_WAVE", "commander wave requires >= 1 zone");
            }
            if *delay_ticks > MAX_STEP_CACHE_HORIZON_TICKS {
                return CommandOutcome::reject(
                    "INVALID_DELAY_TICKS",
                    format!("delay_ticks must be <= {MAX_STEP_CACHE_HORIZON_TICKS}"),
                );
            }
            for z in zones {
                if let Err(e) = world.terrain.geom.world_to_cell(z.center) {
                    return CommandOutcome::reject("OUT_OF_BOUNDS", e.to_string());
                }
            }
            let target_tick = world.tick.saturating_add((*delay_ticks).max(1));
            let h = mix_time_unit_hash(world.clock_seconds, team.as_str());
            let exact_ms = query_time_lut(TimeCategory::Command, h).exact_ms;
            let wave_id = world.alloc_event_id();
            match world.schedule_step_event(ScheduledStepEvent {
                event_id: wave_id,
                source_tick: world.tick,
                target_tick,
                exact_ms,
                team: *team,
                kind: ScheduledEventKind::CommanderWave {
                    wave_id,
                    team: *team,
                    zones: zones.clone(),
                },
            }) {
                Ok(eid) => CommandOutcome {
                    accepted: true,
                    deferred_until_tick: Some(target_tick),
                    ticket_id: Some(eid),
                    exact_ms: Some(exact_ms),
                    remote_delay_ticks: None,
                    via_runner: None,
                    code: "COMMANDER_WAVE_SCHEDULED".into(),
                    detail: format!("wave #{wave_id} activates at tick {target_tick}"),
                    created_id: Some(wave_id as u32),
                },
                Err(e) => CommandOutcome::reject("SCHEDULE_FAILED", e),
            }
        }
        TacticalCommand::AddPreloadZone { center, radius_m } => {
            if world.terrain.geom.world_to_cell(*center).is_err() {
                return CommandOutcome::reject("OUT_OF_BOUNDS", "preload center out of bounds");
            }
            let latched = world.add_preload_zone(*center, *radius_m);
            CommandOutcome::ok(
                "PRELOAD_ZONE_ADDED",
                format!("latched {latched} unit(s) into full precision"),
                Some(latched as u32),
            )
        }
        TacticalCommand::SetPlayerControlled {
            unit_id,
            is_player_controlled,
        } => {
            let Some(u) = world.units.get_mut(&unit_id.0) else {
                return CommandOutcome::reject("UNIT_NOT_FOUND", "unknown unit");
            };
            u.is_player_controlled = *is_player_controlled;
            CommandOutcome::ok(
                "CONTROL_MODE_UPDATED",
                format!("unit {} is_player_controlled={}", unit_id.0, is_player_controlled),
                None,
            )
        }
        TacticalCommand::SetVehicleCasemate {
            unit_id,
            casemate_fixed,
        } => {
            let Some(u) = world.units.get_mut(&unit_id.0) else {
                return CommandOutcome::reject("UNIT_NOT_FOUND", "unknown unit");
            };
            let hull_deg = u.facing_deg;
            let Some(vd) = &mut u.vehicle_damage else {
                return CommandOutcome::reject("NOT_A_VEHICLE", "unit has no vehicle damage state");
            };
            vd.casemate_fixed = *casemate_fixed;
            if *casemate_fixed {
                let _ = vd.step_turret_toward(hull_deg, hull_deg);
            }
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("CASEMATE_UPDATED", "vehicle turret mode updated", None)
        }
        TacticalCommand::SplitSquad {
            mother_id,
            soldier_ids,
            callsign,
        } => match world.split_squad_into_fireteam(*mother_id, soldier_ids, callsign.clone()) {
            Ok(ft_id) => CommandOutcome::ok(
                "SQUAD_SPLIT",
                format!("detached fireteam {}", ft_id.0),
                Some(ft_id.0),
            ),
            Err(e) => CommandOutcome::reject("SPLIT_FAILED", e),
        },
        TacticalCommand::IssueSoldierOrder { soldier_id, order } => {
            execute_soldier_order_immediate(world, catalog, *soldier_id, order)
        }
        TacticalCommand::StartCollaborativePipeline {
            soldier_ids,
            sub,
            src_pos,
            dst_pos,
            src_instance_id,
            dst_instance_id,
        } => execute_start_pipeline(
            world,
            soldier_ids,
            sub,
            *src_pos,
            *dst_pos,
            *src_instance_id,
            *dst_instance_id,
        ),
        TacticalCommand::PlaceCampFacility {
            owner_unit_id,
            team,
            pos,
            channel,
            capacity,
            label,
            inventory,
        } => {
            for it in inventory {
                if catalog.get(&it.item_id).is_none() {
                    return CommandOutcome::reject(
                        "UNKNOWN_ITEM",
                        format!("unknown catalog item '{}'", it.item_id),
                    );
                }
            }
            let lbl = label
                .clone()
                .unwrap_or_else(|| format!("facility_{:?}", channel).to_lowercase());
            match world.create_camp_facility(
                *team,
                *owner_unit_id,
                *pos,
                *channel,
                *capacity,
                lbl,
                inventory.clone(),
            ) {
                Ok(id) => CommandOutcome::ok(
                    "CAMP_FACILITY_PLACED",
                    format!("facility #{id} registered"),
                    Some(id as u32),
                ),
                Err(e) => CommandOutcome::reject("OUT_OF_BOUNDS", e),
            }
        }
        TacticalCommand::SpawnSupplyBox {
            owner_unit_id,
            team,
            pos,
            label,
            inventory,
        } => {
            let mut validated = Vec::new();
            for it in inventory {
                if let Err(e) = try_push_inventory_item(
                    &mut validated,
                    it.clone(),
                    CONTAINER_MAX_LOAD_KG,
                    CONTAINER_MAX_GRID_SLOTS,
                    Some(catalog),
                ) {
                    return CommandOutcome::reject("INVALID_INVENTORY", e);
                }
            }
            let lbl = label.clone().unwrap_or_else(|| "supply_box".into());
            match world.create_world_instance_with_inventory(
                WorldInstanceKind::SupplyBox,
                *team,
                *owner_unit_id,
                *pos,
                lbl,
                validated,
            ) {
                Ok(id) => CommandOutcome::ok(
                    "SUPPLY_BOX_SPAWNED",
                    format!("supply box #{id}"),
                    Some(id as u32),
                ),
                Err(e) => CommandOutcome::reject("OUT_OF_BOUNDS", e),
            }
        }
        TacticalCommand::TransferInventory {
            from_soldier_id,
            from_instance_id,
            to_soldier_id,
            to_instance_id,
            item_id,
            quantity,
            meta_tag,
        } => execute_transfer_inventory(
            world,
            catalog,
            *from_soldier_id,
            *from_instance_id,
            *to_soldier_id,
            *to_instance_id,
            item_id,
            *quantity,
            meta_tag.as_deref(),
        ),
        TacticalCommand::DismountCrewForRepair {
            vehicle_id,
            subsystem,
            remain_ticks,
        } => execute_dismount_crew_for_repair(world, *vehicle_id, *subsystem, *remain_ticks),
        TacticalCommand::IssueSuperiorMandate {
            target_squad_id,
            deadline_ticks,
            title,
            criterion,
        } => {
            if !world.units.contains_key(&target_squad_id.0) {
                return CommandOutcome::reject("UNIT_NOT_FOUND", "target squad missing");
            }
            let mid = world.alloc_mandate_id();
            let deadline_tick = world.tick.saturating_add((*deadline_ticks).max(1));
            world.mandates.insert(
                mid,
                SuperiorMandate {
                    mandate_id: mid,
                    target_squad_id: *target_squad_id,
                    issued_tick: world.tick,
                    deadline_tick,
                    title: title.clone(),
                    criterion: criterion.clone(),
                    status: MandateStatus::Pending,
                },
            );
            CommandOutcome::ok(
                "MANDATE_ISSUED",
                format!("mandate #{mid} issued (deadline tick {deadline_tick})"),
                Some(mid as u32),
            )
        }
    }
}

fn team_code(t: Team) -> u8 {
    match t {
        Team::Red => 1,
        Team::Blue => 2,
        Team::Neutral => 0,
    }
}

fn execute_arm_detonator(
    world: &mut WorldState,
    unit_id: UnitId,
    switch_pos: WorldPos,
    charge_positions: &[WorldPos],
    wire_polyline: &[WorldPos],
) -> CommandOutcome {
    if charge_positions.is_empty() || wire_polyline.len() < 2 {
        return CommandOutcome::reject(
            "INVALID_DETONATOR",
            "detonator requires >= 1 charge and >= 2 wire points",
        );
    }
    if world.terrain.geom.world_to_cell(switch_pos).is_err()
        || charge_positions
            .iter()
            .any(|&p| world.terrain.geom.world_to_cell(p).is_err())
        || wire_polyline
            .iter()
            .any(|&p| world.terrain.geom.world_to_cell(p).is_err())
    {
        return CommandOutcome::reject("OUT_OF_BOUNDS", "detonator coordinate out of bounds");
    }
    let team_id = team_code(world.units[&unit_id.0].team);
    let switch_id = (world.detonators.len() as u64) + 1;
    let charges: Vec<[f32; 2]> = charge_positions.iter().map(|p| [p.x, p.y]).collect();
    let wire: Vec<[f32; 2]> = wire_polyline.iter().map(|p| [p.x, p.y]).collect();
    let mut sw = DetonatorSwitchEntity::new(
        switch_id,
        team_id,
        [switch_pos.x, switch_pos.y],
        charges,
        wire,
    );
    sw.charges_placed = true;
    sw.wire_laid = true;
    world.detonators.push(sw);
    let team = world.units[&unit_id.0].team;
    for (idx, &p) in charge_positions.iter().enumerate() {
        let _ = world.create_world_instance(
            WorldInstanceKind::TimedCharge,
            team,
            Some(unit_id),
            p,
            format!("detonator_{switch_id}_charge_{idx}"),
            24.0,
            120.0,
            2.0,
        );
    }
    CommandOutcome::ok(
        "DETONATOR_ARMED",
        format!("switch #{switch_id} armed"),
        Some(switch_id as u32),
    )
}

fn execute_trigger_detonator(
    world: &mut WorldState,
    unit_id: UnitId,
    switch_id: u64,
) -> CommandOutcome {
    let unit = &world.units[&unit_id.0];
    let op_pos = [unit.pos.x, unit.pos.y];
    let team_id = team_code(unit.team);
    let Some(sw) = world.detonators.iter_mut().find(|d| d.switch_id == switch_id) else {
        return CommandOutcome::reject("SWITCH_NOT_FOUND", format!("unknown switch {switch_id}"));
    };
    if sw.team_id != team_id {
        return CommandOutcome::reject("TEAM_MISMATCH", "cannot trigger hostile detonator");
    }
    match sw.trigger_detonation(op_pos) {
        Ok(blast_pts) => {
            let prefix = format!("detonator_{switch_id}_charge_");
            for inst in world.world_instances.values_mut() {
                if inst.label.starts_with(&prefix) {
                    inst.active = false;
                }
            }
            let mut payloads = Vec::with_capacity(blast_pts.len());
            for (idx, pt) in blast_pts.into_iter().enumerate() {
                let center = WorldPos::new(pt[0], pt[1]);
                let burst_z = world.terrain.elevation_at(center).unwrap_or(0.0) + 0.4;
                let (_, payload_opt) = crate::clock::resolve_radial_blast_micro_only(
                    world,
                    None,
                    world.tick,
                    (idx as u32) + 1,
                    [true, true],
                    &RadialBlastField {
                        source_id: unit_id,
                        center,
                        burst_z,
                        radius_m: 24.0,
                        peak_kpa: 120.0,
                        fragments_total: 100,
                        frag_armor_pen_mm: 20.0,
                        frag_damage: 12.0,
                        crater_depth_m: 2.0,
                        det_seed: switch_id ^ (idx as u64 + 1),
                    },
                );
                if let Some(p) = payload_opt {
                    payloads.push(p);
                }
            }
            crate::clock::commit_p2m_blast_batch_deterministic(world, &mut payloads);
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok("DETONATED", format!("switch #{switch_id} triggered"), None)
        }
        Err(msg) => CommandOutcome::reject("DETONATION_BLOCKED", msg),
    }
}

pub fn soldier_order_time_category(order: &SoldierOrder) -> TimeCategory {
    match order {
        SoldierOrder::Move { .. } | SoldierOrder::CourierRun { .. } => TimeCategory::Movement,
        SoldierOrder::AttackPos { .. } => TimeCategory::Bullet,
        SoldierOrder::Idle
        | SoldierOrder::DwellLifeSlot { .. }
        | SoldierOrder::PeerInteract { .. }
        | SoldierOrder::CollaborativePipeline { .. }
        | SoldierOrder::MaintainVehicle { .. } => TimeCategory::Event,
    }
}

pub fn validate_soldier_order(
    world: &WorldState,
    soldier_id: SoldierId,
    order: &SoldierOrder,
) -> Result<Option<u32>, (String, String)> {
    let Some(s) = world.soldiers.get(&soldier_id.0) else {
        return Err(("SOLDIER_NOT_FOUND".into(), format!("unknown soldier {}", soldier_id.0)));
    };
    if !s.alive {
        return Err(("SOLDIER_KIA".into(), format!("soldier {} is KIA", soldier_id.0)));
    }
    let mut peer_id: Option<u32> = None;
    match order {
        SoldierOrder::Move { waypoints, .. } => {
            if waypoints.is_empty() {
                return Err(("EMPTY_WAYPOINTS".into(), "move requires >= 1 waypoint".into()));
            }
            for &wp in waypoints {
                if let Err(e) = world.terrain.geom.world_to_cell(wp) {
                    return Err(("OUT_OF_BOUNDS".into(), e.to_string()));
                }
            }
        }
        SoldierOrder::AttackPos { target, .. } => {
            if let Err(e) = world.terrain.geom.world_to_cell(*target) {
                return Err(("OUT_OF_BOUNDS".into(), e.to_string()));
            }
        }
        SoldierOrder::DwellLifeSlot { target_cell, .. } => {
            if !world.terrain.geom.in_bounds(target_cell.r, target_cell.c) {
                return Err(("OUT_OF_BOUNDS".into(), "dwell slot out of bounds".into()));
            }
        }
        SoldierOrder::PeerInteract {
            sub,
            target_soldier_id,
            ..
        } => match sub {
            PeerInteractKind::RecoverCorpse { corpse_instance_id } => {
                let ok = world.world_instances.get(corpse_instance_id).is_some_and(|i| {
                    i.active && i.kind == WorldInstanceKind::Corpse && !i.buried
                });
                if !ok {
                    return Err(("CORPSE_NOT_FOUND".into(), "corpse missing or already buried".into()));
                }
            }
            _ => {
                let Some(tid) = target_soldier_id else {
                    return Err(("MISSING_PEER".into(), "peer interaction requires target_soldier_id".into()));
                };
                if *tid == soldier_id {
                    return Err(("SELF_PEER".into(), "cannot peer-interact with self".into()));
                }
                let Some(peer) = world.soldiers.get(&tid.0) else {
                    return Err(("PEER_NOT_FOUND".into(), format!("unknown peer {}", tid.0)));
                };
                if !peer.alive {
                    return Err(("PEER_KIA".into(), "target peer is KIA".into()));
                }
                peer_id = Some(tid.0);
            }
        },
        SoldierOrder::MaintainVehicle { vehicle_id, .. } => {
            let ok = world
                .units
                .get(&vehicle_id.0)
                .is_some_and(|v| v.alive && v.is_vehicle);
            if !ok {
                return Err(("VEHICLE_NOT_FOUND".into(), "target vehicle missing or destroyed".into()));
            }
        }
        SoldierOrder::CourierRun {
            target_squad_id,
            pickup_corpse_id,
            ..
        } => {
            if !world.units.contains_key(&target_squad_id.0) {
                return Err(("TARGET_NOT_FOUND".into(), "target squad missing".into()));
            }
            if let Some(cid) = pickup_corpse_id {
                let ok = world.world_instances.get(cid).is_some_and(|i| {
                    i.active && i.kind == WorldInstanceKind::Corpse && i.team == s.team
                });
                if !ok {
                    return Err(("FRIENDLY_CORPSE_NOT_FOUND".into(), "friendly courier corpse missing".into()));
                }
            }
        }
        _ => {}
    }
    Ok(peer_id)
}

pub fn execute_soldier_order_immediate(
    world: &mut WorldState,
    catalog: &ItemCatalog,
    soldier_id: SoldierId,
    order: &SoldierOrder,
) -> CommandOutcome {
    if let Err((code, detail)) = validate_soldier_order(world, soldier_id, order) {
        return CommandOutcome::reject(&code, detail);
    }

    // If starting a fresh CourierRun (without corpse relay), ensure courier holds the physical dispatch!
    if let SoldierOrder::CourierRun {
        dispatch_tag,
        pickup_corpse_id: None,
        returning_home: false,
        ..
    } = order
    {
        if let Some(s_mut) = world.soldiers.get_mut(&soldier_id.0) {
            let has_doc = s_mut.inventory.iter().any(|i| {
                (i.item_id == "doc_field_dispatch" || i.item_id == "item_feldpost_letter")
                    && i.meta_tag.as_deref() == Some(dispatch_tag.as_str())
            });
            if !has_doc {
                let _ = try_push_inventory_item(
                    &mut s_mut.inventory,
                    InventoryItem::new("doc_field_dispatch", 1, Some(dispatch_tag.clone())),
                    SOLDIER_MAX_LOAD_KG,
                    SOLDIER_MAX_GRID_SLOTS,
                    Some(catalog),
                );
            }
        }
    }

    if let Some(s_mut) = world.soldiers.get_mut(&soldier_id.0) {
        s_mut.order = order.clone();
        s_mut.direct_player_order = !matches!(order, SoldierOrder::Idle);
        s_mut.pending_action = None;
    }
    world.unit_revision = world.unit_revision.wrapping_add(1);
    CommandOutcome::ok(
        "SOLDIER_ORDER_ACCEPTED",
        format!("soldier {} -> {}", soldier_id.0, order.enum_tag()),
        Some(soldier_id.0),
    )
}

fn execute_start_pipeline(
    world: &mut WorldState,
    soldier_ids: &[SoldierId],
    sub: &PipelineTaskKind,
    src_pos: WorldPos,
    dst_pos: WorldPos,
    src_instance_id: Option<u64>,
    dst_instance_id: Option<u64>,
) -> CommandOutcome {
    if soldier_ids.is_empty() {
        return CommandOutcome::reject("EMPTY_WORKERS", "pipeline requires >= 1 soldier");
    }
    if world.terrain.geom.world_to_cell(src_pos).is_err()
        || world.terrain.geom.world_to_cell(dst_pos).is_err()
    {
        return CommandOutcome::reject("OUT_OF_BOUNDS", "pipeline anchor out of bounds");
    }
    for sid in soldier_ids {
        if !world.soldiers.get(&sid.0).is_some_and(|s| s.alive) {
            return CommandOutcome::reject("SOLDIER_NOT_FOUND", format!("soldier {} missing/KIA", sid.0));
        }
    }

    let pid = world.alloc_pipeline_id();
    if let PipelineTaskKind::CooperativeFortify { work, waypoints } = sub {
        let pts = generate_work_points(*work, waypoints);
        for pt in &pts {
            if let Ok(c) = world.terrain.geom.world_to_cell(*pt) {
                if let Ok(cidx) = world.terrain.idx(c) {
                    world.g_work_remaining.entry(cidx).or_insert(40.0);
                }
            }
        }
        let raw: Vec<[f32; 2]> = pts.iter().map(|p| [p.x, p.y]).collect();
        if !raw.is_empty() {
            world
                .pipeline_integrators
                .insert(pid, AugmentedArcIntegrator::new(raw));
        }
    }

    let use_anchor = matches!(sub, PipelineTaskKind::HaulSupply { .. }) && soldier_ids.len() >= 2;
    let carrier_count = if use_anchor {
        (soldier_ids.len() - 1).max(1)
    } else {
        soldier_ids.len().max(1)
    };

    for (idx, sid) in soldier_ids.iter().enumerate() {
        let is_anchor = use_anchor && idx == 0;
        let phase = if is_anchor {
            0.0
        } else {
            let m = if use_anchor { idx - 1 } else { idx };
            (m as f32) / (carrier_count as f32)
        };
        if let Some(s_mut) = world.soldiers.get_mut(&sid.0) {
            s_mut.order = SoldierOrder::CollaborativePipeline {
                pipeline_id: pid,
                sub: sub.clone(),
                is_source_anchor: is_anchor,
                phase_offset: phase,
                src_pos,
                dst_pos,
                src_instance_id,
                dst_instance_id,
                outbound_loaded: false,
            };
            s_mut.direct_player_order = true;
            s_mut.pending_action = None;
        }
    }
    world.unit_revision = world.unit_revision.wrapping_add(1);
    CommandOutcome::ok(
        "PIPELINE_STARTED",
        format!("pipeline #{pid} started with {} soldier(s)", soldier_ids.len()),
        Some(pid as u32),
    )
}

#[allow(clippy::too_many_arguments)]
fn execute_transfer_inventory(
    world: &mut WorldState,
    catalog: &ItemCatalog,
    from_soldier_id: Option<SoldierId>,
    from_instance_id: Option<u64>,
    to_soldier_id: Option<SoldierId>,
    to_instance_id: Option<u64>,
    item_id: &str,
    quantity: u32,
    meta_tag: Option<&str>,
) -> CommandOutcome {
    if quantity == 0 {
        return CommandOutcome::reject("INVALID_QTY", "quantity must be >= 1");
    }
    if catalog.get(item_id).is_none() {
        return CommandOutcome::reject("UNKNOWN_ITEM", format!("unknown item '{item_id}'"));
    }

    let src_pos = match (from_soldier_id, from_instance_id) {
        (Some(sid), None) => match world.soldiers.get(&sid.0).filter(|s| s.alive) {
            Some(s) => s.pos,
            None => return CommandOutcome::reject("SOURCE_NOT_FOUND", "source soldier missing/KIA"),
        },
        (None, Some(iid)) => match world.world_instances.get(&iid).filter(|i| i.active) {
            Some(i) => i.pos,
            None => return CommandOutcome::reject("SOURCE_NOT_FOUND", "source instance missing"),
        },
        _ => return CommandOutcome::reject("INVALID_SOURCE", "specify exactly one source"),
    };

    let dst_pos = match (to_soldier_id, to_instance_id) {
        (Some(sid), None) => match world.soldiers.get(&sid.0).filter(|s| s.alive) {
            Some(s) => s.pos,
            None => return CommandOutcome::reject("DEST_NOT_FOUND", "dest soldier missing/KIA"),
        },
        (None, Some(iid)) => match world.world_instances.get(&iid).filter(|i| i.active) {
            Some(i) => i.pos,
            None => return CommandOutcome::reject("DEST_NOT_FOUND", "dest instance missing"),
        },
        (None, None) => src_pos, // drop onto ground at src_pos
        _ => return CommandOutcome::reject("INVALID_DEST", "specify at most one destination"),
    };

    if src_pos.distance_to(dst_pos) > 5.0 {
        return CommandOutcome::reject(
            "OUT_OF_REACH",
            format!("transfer distance {:.1}m exceeds 5.0m reach", src_pos.distance_to(dst_pos)),
        );
    }

    let taken_opt = if let Some(sid) = from_soldier_id {
        world
            .soldiers
            .get_mut(&sid.0)
            .and_then(|s| take_inventory_item(&mut s.inventory, item_id, quantity, meta_tag))
    } else if let Some(iid) = from_instance_id {
        world
            .world_instances
            .get_mut(&iid)
            .and_then(|i| take_inventory_item(&mut i.inventory, item_id, quantity, meta_tag))
    } else {
        None
    };

    let Some(taken) = taken_opt else {
        return CommandOutcome::reject("ITEM_NOT_IN_SOURCE", "requested item not available in source");
    };

    let push_res = if let Some(sid) = to_soldier_id {
        let s = world.soldiers.get_mut(&sid.0).unwrap();
        try_push_inventory_item(
            &mut s.inventory,
            taken.clone(),
            SOLDIER_MAX_LOAD_KG,
            SOLDIER_MAX_GRID_SLOTS,
            Some(catalog),
        )
    } else if let Some(iid) = to_instance_id {
        let inst = world.world_instances.get_mut(&iid).unwrap();
        try_push_inventory_item(
            &mut inst.inventory,
            taken.clone(),
            CONTAINER_MAX_LOAD_KG,
            CONTAINER_MAX_GRID_SLOTS,
            Some(catalog),
        )
    } else {
        let team = from_soldier_id
            .and_then(|s| world.soldiers.get(&s.0).map(|x| x.team))
            .unwrap_or(Team::Neutral);
        match world.create_world_instance_with_inventory(
            WorldInstanceKind::DroppedItem,
            team,
            None,
            src_pos,
            format!("dropped_{item_id}"),
            vec![taken.clone()],
        ) {
            Ok(new_id) => {
                world.sync_all_preloaded_units(false);
                return CommandOutcome::ok(
                    "ITEM_DROPPED",
                    format!("dropped {} x{} into instance #{new_id}", item_id, taken.quantity),
                    Some(new_id as u32),
                );
            }
            Err(e) => Err(e),
        }
    };

    if let Err(err) = push_res {
        // Strict conservation rollback!
        if let Some(sid) = from_soldier_id {
            if let Some(s) = world.soldiers.get_mut(&sid.0) {
                let _ = try_push_inventory_item(
                    &mut s.inventory,
                    taken,
                    SOLDIER_MAX_LOAD_KG + 100.0,
                    SOLDIER_MAX_GRID_SLOTS + 100,
                    Some(catalog),
                );
            }
        } else if let Some(iid) = from_instance_id {
            if let Some(inst) = world.world_instances.get_mut(&iid) {
                let _ = try_push_inventory_item(
                    &mut inst.inventory,
                    taken,
                    CONTAINER_MAX_LOAD_KG + 100.0,
                    CONTAINER_MAX_GRID_SLOTS + 100,
                    Some(catalog),
                );
            }
        }
        return CommandOutcome::reject("DEST_CAPACITY_EXCEEDED", err);
    }

    world.sync_all_preloaded_units(false);
    world.unit_revision = world.unit_revision.wrapping_add(1);
    CommandOutcome::ok(
        "INVENTORY_TRANSFERRED",
        format!("transferred {} x{}", item_id, taken.quantity),
        None,
    )
}

fn execute_dismount_crew_for_repair(
    world: &mut WorldState,
    vehicle_id: UnitId,
    subsystem: VehicleSubsystemKind,
    remain_ticks: u16,
) -> CommandOutcome {
    let Some(v_snap) = world.units.get(&vehicle_id.0).cloned() else {
        return CommandOutcome::reject("UNIT_NOT_FOUND", "vehicle missing");
    };
    if !v_snap.alive || !v_snap.is_vehicle {
        return CommandOutcome::reject("INVALID_VEHICLE", "unit is not an alive vehicle");
    }
    let crew_ok = v_snap
        .vehicle_damage
        .as_ref()
        .is_some_and(|vd| vd.crew_alive >= 2 || (vd.burning && vd.crew_alive >= 1));
    if !crew_ok {
        return CommandOutcome::reject("INSUFFICIENT_CREW", "not enough alive crew to dismount");
    }

    if let Some(v_mut) = world.units.get_mut(&vehicle_id.0) {
        if let Some(vd) = &mut v_mut.vehicle_damage {
            vd.crew_alive = vd.crew_alive.saturating_sub(1);
        }
        v_mut.men = v_mut.men.saturating_sub(1);
    }

    let sid = world.alloc_soldier_id();
    let rad = v_snap.facing_deg.to_radians();
    let slot_offset = [-2.2f32, 1.4f32];
    let fwd = [rad.cos(), rad.sin()];
    let right = [-fwd[1], fwd[0]];
    let raw_pos = WorldPos::new(
        v_snap.pos.x + fwd[0] * slot_offset[0] + right[0] * slot_offset[1],
        v_snap.pos.y + fwd[1] * slot_offset[0] + right[1] * slot_offset[1],
    );
    let spawn_pos = crate::clock::constrain_segment_motion(
        &world.terrain,
        MobilityKind::Foot,
        v_snap.pos,
        raw_pos,
    );
    let callsign = format!("{}-Crew{}", v_snap.callsign, sid.0);
    let base_rec = SoldierRecord::new_healthy(1, 25.0);
    world.soldiers.insert(
        sid.0,
        SoldierInstance {
            id: sid,
            slot_in_squad: 1,
            callsign: callsign.clone(),
            team: v_snap.team,
            squad_id: vehicle_id,
            l_field_id: 0,
            dismounted_from_vehicle: Some(vehicle_id),
            pos: spawn_pos,
            facing_deg: v_snap.facing_deg,
            posture: SchmidtPostureState::Active,
            alive: true,
            hp: 25.0,
            max_hp: 25.0,
            regions: base_rec.regions,
            bleeding_loss: 0.0,
            bleed_rate_per_tick: 0.0,
            suppression: v_snap.suppression,
            physio: SoldierPhysio::from_unit_hash(world.epoch_seconds, &callsign),
            weapon_id: "wpn_luger_p08".into(),
            ammo_id: "ammo_9x19_m08_ball".into(),
            base_speed_mps: 1.6,
            vision_m: 250.0,
            inventory: vec![InventoryItem::new(
                "item_erkennungsmarke",
                1,
                Some(callsign),
            )],
            order: SoldierOrder::MaintainVehicle {
                vehicle_id,
                subsystem,
                slot_offset,
                remain_ticks: remain_ticks.max(1),
            },
            direct_player_order: true,
            locked_by_peer: None,
            on_sentry_duty: false,
            pending_action: None,
            cadence: crate::cadence::SoldierCadenceState::default(),
        },
    );
    world.unit_revision = world.unit_revision.wrapping_add(1);
    CommandOutcome::ok(
        "CREW_DISMOUNTED_FOR_REPAIR",
        format!("crewman #{} dismounted to repair {:?}", sid.0, subsystem),
        Some(sid.0),
    )
}
