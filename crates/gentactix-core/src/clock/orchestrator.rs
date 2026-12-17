use crate::cadence::{
    compute_encounter_fire_cadence, plan_vehicle_tick_cadence, CadenceSegment,
    VehicleCadenceInput, VehiclePowertrainState, DEFAULT_VEHICLE_FUEL_CAPACITY_L, TICK_WINDOW_MS,
};
use crate::catalog::ItemCatalog;
use crate::clock::autonomy::propose_autonomous_intents;
use crate::clock::ballistics_field::{
    apply_hit_delta_to_soldier_instance, apply_hit_delta_to_unit, build_direct_cone_field,
    commit_p2m_blast_batch_deterministic, posture_target_height_m,
    resolve_direct_cone_batch_parallel, resolve_radial_blast_micro_only, ConeFireResolution,
    DirectConeField, P2mBlastPayload, RadialBlastField,
};
use crate::clock::ballistics_lagrangian::MicroProfile;
use crate::clock::indirect_ballistics::{
    commit_indirect_salvo_into_p2m, is_indirect_weapon, plan_indirect_salvo, IndirectSalvoPlan,
};
use crate::clock::los_combat::check_los;
use crate::clock::pathfinding::{
    constrain_segment_motion, find_path_world, is_cell_passable, segment_has_obstacle,
};
use crate::clock::phases::TickStage;
use crate::clock::soldier_executors::{
    build_cell_weight_map, collect_preloaded_soldier_fire_jobs,
    propose_and_constrain_soldier_motions, stage0_begin_soldiers_and_locks,
    stage10_commit_universal_executors, stage1_evaluate_superior_mandates,
    stage2_evolve_vehicles_and_soldiers, stage4_arbitrate_life_fields_and_squad_orders,
    stage7_commit_soldier_motions,
};
use crate::math_ops::{
    apply_g_work_consumption, generate_miter_offset_foxholes, generate_quincunx_minefield,
    generate_zigzag_trench, quantize_pos_78125, transition_vis_tier_hysteresis,
    AugmentedArcIntegrator, CellCoord, SchmidtPostureState, WorldPos, ALPHA_BLAST, ALPHA_INTEL,
    ALPHA_SUPP, MACRO_CELL_SIZE_M,
};
use crate::state::{
    evaluate_target_lagrangian_occlusion, take_inventory_item, CombatLogEntry, DerivedState,
    EventRecord, EventTerminalStatus, IntentCandidate, IntentSource, InventoryItem, MotionProposal,
    TickScratch, UnitRecord, UnitStartBaseline, WorldState, CELL_CAPACITY_MAX_WEIGHT,
    CELL_WEIGHT_VEHICLE,
};
use crate::step_cache::WorldInstanceKind;
use crate::types::{
    EngineerWorkKind, FireDiscipline, Team, UnitId, UnitOrder, TICK_SECONDS_F32,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TickReport {
    pub tick: u64,
    pub clock_seconds: u64,
    pub stages_executed: Vec<TickStage>,
    pub moved_units: usize,
    pub fire_events: usize,
    pub engineer_events: usize,
    pub smoke_events: usize,
    pub mine_events: usize,
    pub casualties_total: u16,
    pub prior_positions: BTreeMap<u32, WorldPos>,
    #[serde(default)]
    pub unit_start_baselines: BTreeMap<u32, UnitStartBaseline>,
    #[serde(default)]
    pub motion_waypoints: BTreeMap<u32, Vec<WorldPos>>,
    #[serde(default)]
    pub unit_exact_keyframes: BTreeMap<u32, Vec<(u32, [f32; 2])>>,
    #[serde(default)]
    pub soldier_prior_positions: BTreeMap<u32, WorldPos>,
    #[serde(default)]
    pub soldier_motion_waypoints: BTreeMap<u32, Vec<WorldPos>>,
    #[serde(default)]
    pub soldier_exact_keyframes: BTreeMap<u32, Vec<(u32, [f32; 2])>>,
    #[serde(default)]
    pub unit_cadence: BTreeMap<u32, Vec<CadenceSegment>>,
    #[serde(default)]
    pub soldier_cadence: BTreeMap<u32, Vec<CadenceSegment>>,
    #[serde(default)]
    pub unit_move_start_ms: BTreeMap<u32, u32>,
    #[serde(default)]
    pub soldier_move_start_ms: BTreeMap<u32, u32>,
    #[serde(default)]
    pub fire_exact_ms: BTreeMap<u32, u32>,
    pub tick_logs: Vec<CombatLogEntry>,
    pub authoritative_sha256: String,
}

enum EventDetail {
    Fire {
        aim_pos: WorldPos,
    },
    Smoke {
        target_cell: CellCoord,
    },
    Engineer {
        work: EngineerWorkKind,
        waypoints: Vec<WorldPos>,
    },
    MineTrigger {
        cell: CellCoord,
    },
}

enum PendingMutation {
    FireCone(Box<ConeFireResolution>),
    IndirectSalvo(IndirectSalvoPlan),
    SmokeScreen {
        unit_id: UnitId,
        target_cell: CellCoord,
    },
    EngineerWork {
        unit_id: UnitId,
        work: EngineerWorkKind,
        integrator: AugmentedArcIntegrator,
        new_points: Vec<WorldPos>,
        work_delta: f32,
        completed_total: usize,
    },
    MineDetonation {
        unit_id: UnitId,
        cell: CellCoord,
    },
}

pub const MAX_COMBAT_LOGS: usize = 2048;

pub fn trim_combat_logs(logs: &mut Vec<CombatLogEntry>) {
    if logs.len() > MAX_COMBAT_LOGS {
        let excess = logs.len() - MAX_COMBAT_LOGS;
        logs.drain(0..excess);
    }
}

pub fn validate_world_invariants(world: &WorldState, scratch: &TickScratch) -> Result<(), String> {
    let expected_clock = world.epoch_seconds.saturating_add(world.tick << 4);
    if world.clock_seconds != expected_clock {
        return Err(format!(
            "16s integer clock invariant violated: clock_seconds={} != expected {}",
            world.clock_seconds, expected_clock
        ));
    }
    for unit in world.units.values() {
        if unit.alive {
            if world.terrain.geom.world_to_cell(unit.pos).is_err() {
                return Err(format!(
                    "alive unit '{}' escaped terrain bounds at {:?}",
                    unit.callsign, unit.pos
                ));
            }
            if !unit.hp.is_finite() || !unit.suppression.is_finite() {
                return Err(format!(
                    "alive unit '{}' has non-finite hp/suppression",
                    unit.callsign
                ));
            }
        }
    }
    for soldier in world.soldiers.values() {
        if soldier.alive {
            if world.terrain.geom.world_to_cell(soldier.pos).is_err() {
                return Err(format!(
                    "alive soldier '{}' escaped terrain bounds at {:?}",
                    soldier.callsign, soldier.pos
                ));
            }
            if !soldier.hp.is_finite() || !soldier.suppression.is_finite() {
                return Err(format!(
                    "alive soldier '{}' has non-finite hp/suppression",
                    soldier.callsign
                ));
            }
        }
    }
    if scratch.terminal_statuses.len() != scratch.events.len() {
        return Err(format!(
            "event/status mismatch: {} terminal_statuses vs {} events",
            scratch.terminal_statuses.len(),
            scratch.events.len()
        ));
    }
    Ok(())
}

pub struct TickOrchestrator;

impl TickOrchestrator {
    pub fn step_n_ticks(
        world: &mut WorldState,
        derived: &mut DerivedState,
        scratch: &mut TickScratch,
        catalog: &ItemCatalog,
        n: u32,
    ) -> Vec<TickReport> {
        let mut out = Vec::with_capacity(n as usize);
        for _ in 0..n {
            out.push(Self::step_16s(world, derived, scratch, catalog));
        }
        out
    }

    pub fn step_16s(
        world: &mut WorldState,
        derived: &mut DerivedState,
        scratch: &mut TickScratch,
        catalog: &ItemCatalog,
    ) -> TickReport {
        Self::try_step_16s(world, derived, scratch, catalog)
            .expect("TickOrchestrator::step_16s invariant violation")
    }

    pub fn try_step_16s(
        world: &mut WorldState,
        derived: &mut DerivedState,
        scratch: &mut TickScratch,
        catalog: &ItemCatalog,
    ) -> Result<TickReport, String> {
        let mut stages_executed = Vec::with_capacity(13);

        // Stage 0: BeginTick
        if !scratch.is_completely_empty() {
            scratch.clear_and_assert_empty();
        }
        let soldier_prior_positions = stage0_begin_soldiers_and_locks(world);
        for (&uid, unit) in &world.units {
            if unit.alive {
                scratch.prior_positions.insert(uid, unit.pos);
                scratch.unit_start_baselines.insert(
                    uid,
                    UnitStartBaseline {
                        hp: unit.hp,
                        men: unit.men,
                        ammo_rounds: unit.ammo_rounds,
                        suppression: unit.suppression,
                        eff_speed_scale: unit.effective_speed_scale(),
                    },
                );
            }
        }
        stages_executed.push(TickStage::BeginTick);

        // Stage 1: ClockAndSchedule
        world.advance_clock_one_tick();
        for unit in world.units.values_mut() {
            if unit.alive && unit.cooldown_s > 0.0 {
                unit.cooldown_s = (unit.cooldown_s - TICK_SECONDS_F32).max(0.0);
            }
        }
        let mut tick_logs = Vec::new();
        stage1_evaluate_superior_mandates(world, &mut tick_logs);
        stages_executed.push(TickStage::ClockAndSchedule);

        // Stage 2: PersistentFieldEvolve
        for h in &mut world.cell_h_blast {
            if *h > 0.0 {
                *h *= ALPHA_BLAST;
                if *h < 1e-4 {
                    *h = 0.0;
                }
            }
        }
        for s in &mut world.cell_s_supp {
            if *s > 0.0 {
                *s *= ALPHA_SUPP;
                if *s < 1e-4 {
                    *s = 0.0;
                }
            }
        }
        for team_threat in &mut world.team_s_threat {
            for s in team_threat {
                if *s > 0.0 {
                    *s *= ALPHA_SUPP;
                    if *s < 1e-4 {
                        *s = 0.0;
                    }
                }
            }
        }
        world.terrain.decay_smoke(0.85);
        for t_idx in 0..2 {
            let len = world.team_i_intel[t_idx].len().min(world.team_i_vis_tier[t_idx].len());
            for i in 0..len {
                let next_val = world.team_i_intel[t_idx][i] * ALPHA_INTEL;
                world.team_i_intel[t_idx][i] = if next_val < 1e-5 { 0.0 } else { next_val };
                world.team_i_vis_tier[t_idx][i] = transition_vis_tier_hysteresis(
                    world.team_i_vis_tier[t_idx][i],
                    world.team_i_intel[t_idx][i],
                );
            }
        }
        let stage2_casualties = stage2_evolve_vehicles_and_soldiers(world, &mut tick_logs);
        stages_executed.push(TickStage::PersistentFieldEvolve);

        // Stage 3: DerivedRefresh (stateless Deygout radio recalculation)
        if !derived.rebuild_if_needed(world) {
            derived.sync_transient_fields(world);
        }
        for (&uid, unit) in &mut world.units {
            if unit.alive {
                let t_diff = derived.unit_radio_t_diff.get(&uid).copied().unwrap_or(1.0);
                unit.effective_radio_range_m =
                    unit.base_radio_range_m * t_diff * unit.effective_radio_scale();
            }
        }
        stages_executed.push(TickStage::DerivedRefresh);

        // Stage 4: SenseAndArbitrate (DirectOrder strictly overrides Autonomy)
        for (&uid, unit) in &world.units {
            if unit.alive && unit.order != UnitOrder::Hold {
                scratch.submit_intent(IntentCandidate {
                    unit_id: UnitId(uid),
                    source: IntentSource::DirectOrder,
                    priority: 100,
                    order: unit.order.clone(),
                });
            }
        }
        propose_autonomous_intents(world, derived, scratch, catalog);
        stage4_arbitrate_life_fields_and_squad_orders(world, derived, scratch);
        stages_executed.push(TickStage::SenseAndArbitrate);

        // Stage 5: ProposeMotion (vehicles via 2D non-holonomic Powertrain cadence + non-preloaded macro squads)
        let mut unit_cadence: BTreeMap<u32, Vec<CadenceSegment>> = BTreeMap::new();
        let mut unit_move_start_ms: BTreeMap<u32, u32> = BTreeMap::new();
        let mut unit_exact_keyframes: BTreeMap<u32, Vec<(u32, [f32; 2])>> = BTreeMap::new();
        let mut vehicle_final_facing: BTreeMap<u32, (f32, bool)> = BTreeMap::new();
        let mut updated_powertrains: Vec<(u32, VehiclePowertrainState)> = Vec::new();

        let all_unit_ids_s5: Vec<u32> = world.units.keys().copied().collect();
        for uid in all_unit_ids_s5 {
            let Some(unit) = world.units.get(&uid) else {
                continue;
            };
            if !unit.alive || (!unit.is_vehicle && unit.preloaded_full_sim) {
                continue;
            }
            let active_ord = scratch.intents.get(&uid).map(|c| c.order.clone());
            if unit.is_vehicle {
                let mut pt = unit.powertrain.clone().unwrap_or_else(|| {
                    VehiclePowertrainState::new_with_facing(
                        unit.facing_deg,
                        DEFAULT_VEHICLE_FUEL_CAPACITY_L,
                    )
                });
                let goal_opt = active_ord
                    .as_ref()
                    .and_then(|o| resolve_unit_motion_goal(world, unit, o));
                let (path_waypoints, desired_heading, target_dist, stance_mult) = match goal_opt {
                    Some((g, sm)) => {
                        let d = unit.pos.distance_to(g);
                        let hdg = if d > 0.25 {
                            Some((g.y - unit.pos.y).atan2(g.x - unit.pos.x).to_degrees())
                        } else {
                            None
                        };
                        let wpts = if d <= 0.4 {
                            Vec::new()
                        } else if segment_has_obstacle(&world.terrain, unit.mobility, unit.pos, g) {
                            find_path_world(&world.terrain, unit.mobility, unit.pos, g, 12_000)
                                .unwrap_or_else(|| vec![g])
                        } else {
                            vec![g]
                        };
                        (wpts, hdg, d, sm)
                    }
                    None => (Vec::new(), None, 0.0, 1.0),
                };
                let (terrain_cost, slope_grade) = sample_vehicle_terrain_drag(world, unit, goal_opt.map(|(g, _)| g));
                let plan = plan_vehicle_tick_cadence(
                    &mut pt,
                    &VehicleCadenceInput {
                        alive: unit.alive,
                        start_pos: unit.pos,
                        hull_facing_deg: unit.facing_deg,
                        path_waypoints,
                        desired_heading_deg: desired_heading,
                        target_distance_m: target_dist,
                        max_speed_mps: (unit.base_speed_mps * stance_mult).max(0.5),
                        terrain_cost,
                        slope_grade,
                        vehicle_damage: unit.vehicle_damage.as_ref(),
                    },
                );
                unit_cadence.insert(uid, plan.segments);
                unit_move_start_ms.insert(uid, plan.move_start_ms);
                vehicle_final_facing.insert(uid, (plan.final_hull_facing_deg, plan.reverse_motion));
                updated_powertrains.push((uid, pt));

                if plan.exact_keyframes.len() >= 2 {
                    let end_xy = plan.exact_keyframes.last().map(|k| k.1).unwrap_or([unit.pos.x, unit.pos.y]);
                    let end_pos = WorldPos::new(end_xy[0], end_xy[1]);
                    if plan.distance_travelled_m > 0.05 || unit.pos.distance_to(end_pos) > 0.05 {
                        unit_exact_keyframes.insert(uid, plan.exact_keyframes);
                        scratch.motion_proposals.push(MotionProposal {
                            unit_id: unit.id,
                            from: unit.pos,
                            to: end_pos,
                            speed_mps: plan.distance_travelled_m / TICK_SECONDS_F32,
                        });
                    }
                }
                continue;
            }
            let Some(ord) = active_ord else {
                continue;
            };
            if let Some((prop, mid_pts)) = build_motion_proposal(world, unit, &ord) {
                if !mid_pts.is_empty() {
                    scratch.motion_waypoints.insert(uid, mid_pts);
                }
                scratch.motion_proposals.push(prop);
            }
        }
        for (uid, pt) in updated_powertrains {
            if let Some(u) = world.units.get_mut(&uid) {
                u.powertrain = Some(pt);
            }
        }
        stages_executed.push(TickStage::ProposeMotion);

        // Stage 6: ConstrainMotion (anti-tunneling sweep + weight-based cell capacity <= 12)
        let mut cell_weights = build_cell_weight_map(world);
        for prop in &scratch.motion_proposals {
            let Some(unit) = world.units.get(&prop.unit_id.0) else {
                continue;
            };
            let mut safe_to = if let Some(kfs) = unit_exact_keyframes.get_mut(&prop.unit_id.0) {
                // Constrain each 2D non-holonomic vehicle physics keyframe against obstacles (<= 3.5m anti-tunneling)
                let mut cur = prop.from;
                let mut kept: Vec<(u32, [f32; 2])> = Vec::with_capacity(kfs.len());
                let mut blocked = false;
                for &(t_ms, xy) in kfs.iter() {
                    if blocked {
                        kept.push((t_ms, [cur.x, cur.y]));
                        continue;
                    }
                    let wp = WorldPos::new(xy[0], xy[1]);
                    let s = constrain_segment_motion(&world.terrain, unit.mobility, cur, wp);
                    if s.distance_to(wp) > 0.35 {
                        blocked = true;
                    }
                    cur = s;
                    kept.push((t_ms, [cur.x, cur.y]));
                }
                *kfs = kept;
                cur
            } else if let Some(wpts) = scratch.motion_waypoints.get_mut(&prop.unit_id.0) {
                let mut cur = prop.from;
                let mut kept = Vec::with_capacity(wpts.len());
                let mut truncated = false;
                for &wp in wpts.iter() {
                    let s = constrain_segment_motion(&world.terrain, unit.mobility, cur, wp);
                    let short = s.distance_to(wp) > 0.5;
                    cur = s;
                    if short {
                        truncated = true;
                        break;
                    }
                    kept.push(wp);
                }
                let final_to = if truncated {
                    cur
                } else {
                    constrain_segment_motion(&world.terrain, unit.mobility, cur, prop.to)
                };
                *wpts = kept;
                final_to
            } else {
                constrain_segment_motion(&world.terrain, unit.mobility, prop.from, prop.to)
            };
            if let (Ok(c_from), Ok(c_to)) = (
                world.terrain.geom.world_to_cell(prop.from),
                world.terrain.geom.world_to_cell(safe_to),
            ) {
                if c_to != c_from {
                    let w_to = cell_weights.get(&(c_to.r, c_to.c)).copied().unwrap_or(0);
                    if w_to.saturating_add(CELL_WEIGHT_VEHICLE) > CELL_CAPACITY_MAX_WEIGHT {
                        safe_to = prop.from;
                        scratch.motion_waypoints.remove(&prop.unit_id.0);
                        unit_exact_keyframes.remove(&prop.unit_id.0);
                    } else {
                        if let Some(w_from) = cell_weights.get_mut(&(c_from.r, c_from.c)) {
                            *w_from = w_from.saturating_sub(CELL_WEIGHT_VEHICLE);
                        }
                        *cell_weights.entry((c_to.r, c_to.c)).or_insert(0) += CELL_WEIGHT_VEHICLE;
                    }
                }
            }
            scratch.constrained_motions.push(MotionProposal {
                unit_id: prop.unit_id,
                from: prop.from,
                to: safe_to,
                speed_mps: prop.speed_mps,
            });
        }
        let soldier_commits =
            propose_and_constrain_soldier_motions(world, catalog, &mut cell_weights);
        let mut soldier_motion_waypoints = BTreeMap::new();
        let mut soldier_exact_keyframes: BTreeMap<u32, Vec<(u32, [f32; 2])>> = BTreeMap::new();
        let mut soldier_cadence: BTreeMap<u32, Vec<CadenceSegment>> = BTreeMap::new();
        let mut soldier_move_start_ms: BTreeMap<u32, u32> = BTreeMap::new();
        for sc in &soldier_commits {
            if !sc.waypoints.is_empty() {
                soldier_motion_waypoints.insert(sc.soldier_id, sc.waypoints.clone());
            }
            if !sc.exact_keyframes.is_empty() {
                soldier_exact_keyframes.insert(sc.soldier_id, sc.exact_keyframes.clone());
            }
            if !sc.cadence_segments.is_empty() {
                soldier_cadence.insert(sc.soldier_id, sc.cadence_segments.clone());
            }
            soldier_move_start_ms.insert(sc.soldier_id, sc.move_start_ms);
        }
        stages_executed.push(TickStage::ConstrainMotion);

        // Stage 7: CommitMotion (SINGLE POSITION WRITE POINT)
        let mut moved_units = 0usize;
        let mut pending_mines: Vec<(UnitId, CellCoord)> = Vec::new();
        for m in &scratch.constrained_motions {
            let Some(unit) = world.units.get_mut(&m.unit_id.0) else {
                continue;
            };
            if m.to.distance_to(unit.pos) > 1e-3 {
                let prev_facing = unit.facing_deg;
                if let Some(&(planned_deg, _)) = vehicle_final_facing.get(&unit.id.0) {
                    unit.facing_deg = planned_deg;
                    let delta = crate::cadence::shortest_angle_deg(prev_facing, planned_deg);
                    if delta.abs() > 0.05 {
                        if let Some(vd) = &mut unit.vehicle_damage {
                            vd.turret_facing_deg = crate::cadence::normalize_deg(vd.turret_facing_deg + delta);
                        }
                        if let Some(pt) = &mut unit.powertrain {
                            pt.turret_facing_deg = crate::cadence::normalize_deg(pt.turret_facing_deg + delta);
                        }
                    }
                } else {
                    unit.facing_deg = (m.to.y - unit.pos.y)
                        .atan2(m.to.x - unit.pos.x)
                        .to_degrees();
                }
                if let Some(vd) = &mut unit.vehicle_damage {
                    if vd.casemate_fixed {
                        let _ = vd.step_turret_toward(unit.facing_deg, unit.facing_deg);
                    }
                }
                unit.pos = m.to;
                moved_units += 1;
                if let Ok(c) = world.terrain.geom.world_to_cell(m.to) {
                    if let Ok(idx) = world.terrain.idx(c) {
                        if world.terrain.mine_density.get(idx).copied().unwrap_or(0.0) > 0.05 {
                            pending_mines.push((unit.id, c));
                        }
                    }
                }
            } else if let Some(&(planned_deg, _)) = vehicle_final_facing.get(&unit.id.0) {
                unit.facing_deg = planned_deg;
            }
            if let UnitOrder::Move { waypoints, .. } = &mut unit.order {
                while let Some(&wp) = waypoints.first() {
                    if unit.pos.distance_to(wp) <= 4.0 {
                        waypoints.remove(0);
                    } else {
                        break;
                    }
                }
                if waypoints.is_empty() {
                    unit.order = UnitOrder::Hold;
                }
            }
        }
        // Commit hull yaw & passive turret follow for vehicles that pivoted in place without translating
        for (&vid, &(planned_deg, _)) in &vehicle_final_facing {
            if let Some(unit) = world.units.get_mut(&vid) {
                let delta = crate::cadence::shortest_angle_deg(unit.facing_deg, planned_deg);
                if delta.abs() > 0.25 {
                    unit.facing_deg = planned_deg;
                    if let Some(vd) = &mut unit.vehicle_damage {
                        vd.turret_facing_deg = crate::cadence::normalize_deg(vd.turret_facing_deg + delta);
                    }
                    if let Some(pt) = &mut unit.powertrain {
                        pt.turret_facing_deg = crate::cadence::normalize_deg(pt.turret_facing_deg + delta);
                    }
                }
            }
        }
        let moved_soldiers =
            stage7_commit_soldier_motions(world, &soldier_commits, &mut pending_mines);
        moved_units = moved_units.saturating_add(moved_soldiers);
        if moved_units > 0 {
            world.unit_revision = world.unit_revision.wrapping_add(1);
        }
        stages_executed.push(TickStage::CommitMotion);

        // Stage 8: EmitEvents
        derived.rebuild_if_needed(world);
        let mut details: BTreeMap<u64, EventDetail> = BTreeMap::new();
        let mut fire_exact_ms: BTreeMap<u32, u32> = BTreeMap::new();
        for (uid_mine, cell) in pending_mines {
            let eid = world.alloc_event_id();
            scratch.events.push(EventRecord {
                event_id: eid,
                tick: world.tick,
                source: uid_mine,
                kind: "mine_trigger".into(),
                target_cell: Some(cell),
            });
            details.insert(eid, EventDetail::MineTrigger { cell });
        }

        let unit_ids: Vec<u32> = world.units.keys().copied().collect();
        for uid in unit_ids {
            let Some(unit) = world.units.get(&uid).filter(|u| u.alive).cloned() else {
                continue;
            };
            let active_order = scratch
                .intents
                .get(&uid)
                .map(|c| c.order.clone())
                .unwrap_or_else(|| unit.order.clone());

            match &active_order {
                UnitOrder::PopSmoke { target } => {
                    if let Ok(tcell) = world.terrain.geom.world_to_cell(*target) {
                        let eid = world.alloc_event_id();
                        scratch.events.push(EventRecord {
                            event_id: eid,
                            tick: world.tick,
                            source: unit.id,
                            kind: "smoke".into(),
                            target_cell: Some(tcell),
                        });
                        details.insert(eid, EventDetail::Smoke { target_cell: tcell });
                    }
                    continue;
                }
                UnitOrder::BuildWork { work, waypoints } => {
                    let eid = world.alloc_event_id();
                    let tcell = world.terrain.geom.world_to_cell(unit.pos).ok();
                    scratch.events.push(EventRecord {
                        event_id: eid,
                        tick: world.tick,
                        source: unit.id,
                        kind: "engineer_work".into(),
                        target_cell: tcell,
                    });
                    details.insert(
                        eid,
                        EventDetail::Engineer {
                            work: *work,
                            waypoints: waypoints.clone(),
                        },
                    );
                    continue;
                }
                _ => {}
            }

            if !unit.is_vehicle && unit.preloaded_full_sim {
                // Preloaded infantry squads fire via individual SoldierInstances (`collect_preloaded_soldier_fire_jobs`)
                continue;
            }
            if !unit.can_fire_main_weapon() || unit.fire_discipline == FireDiscipline::HoldFire {
                continue;
            }
            if let Some((aim_pos, aim_cell, target_uid_opt)) =
                select_fire_aim(world, derived, catalog, &unit, &active_order)
            {
                let indirect = is_indirect_weapon(catalog, &unit);
                if unit.is_vehicle && !indirect && unit.pos.distance_to(aim_pos) > 1.0 {
                    let is_casemate = unit
                        .vehicle_damage
                        .as_ref()
                        .is_some_and(|vd| vd.casemate_fixed);
                    if is_casemate {
                        let target_deg = (aim_pos.y - unit.pos.y)
                            .atan2(aim_pos.x - unit.pos.x)
                            .to_degrees();
                        let aligned = world
                            .units
                            .get_mut(&uid)
                            .and_then(|u_mut| {
                                let hull = u_mut.facing_deg;
                                u_mut
                                    .vehicle_damage
                                    .as_mut()
                                    .map(|vd| vd.step_turret_toward(hull, target_deg))
                            })
                            .unwrap_or(true);
                        if !aligned {
                            continue;
                        }
                    } else {
                        let actor_start = scratch.prior_positions.get(&uid).copied().unwrap_or(unit.pos);
                        let actor_ms = unit_move_start_ms.get(&uid).copied().unwrap_or(0).min(TICK_WINDOW_MS);
                        let actor_track = build_simple_track(actor_start, unit.pos, actor_ms);
                        let target_track = if let Some(tuid) = target_uid_opt {
                            let t_start = scratch.prior_positions.get(&tuid.0).copied().unwrap_or(aim_pos);
                            let t_ms = unit_move_start_ms.get(&tuid.0).copied().unwrap_or(0).min(TICK_WINDOW_MS);
                            build_simple_track(t_start, aim_pos, t_ms)
                        } else {
                            vec![(0, aim_pos), (TICK_WINDOW_MS, aim_pos)]
                        };
                        let cur_turret = unit
                            .vehicle_damage
                            .as_ref()
                            .map(|vd| vd.turret_facing_deg)
                            .or_else(|| unit.powertrain.as_ref().map(|pt| pt.turret_facing_deg))
                            .unwrap_or(unit.facing_deg);
                        let slew_rate = unit
                            .vehicle_damage
                            .as_ref()
                            .map(|vd| {
                                let ring = vd.subsystems
                                    [crate::damage_model::VehicleSubsystemKind::TurretRing as usize]
                                    .clamp(0.0, 1.0);
                                if ring <= 0.15 {
                                    0.0
                                } else {
                                    15.0 * ring
                                }
                            })
                            .unwrap_or(15.0);
                        let react_ms = if unit.suppression > 0.45 { 1_350 } else { 750 };
                        let enc = if slew_rate <= 0.01 {
                            let target_deg = (aim_pos.y - unit.pos.y)
                                .atan2(aim_pos.x - unit.pos.x)
                                .to_degrees();
                            let diff = crate::cadence::shortest_angle_deg(cur_turret, target_deg).abs();
                            if diff <= 12.0 {
                                compute_encounter_fire_cadence(
                                    &world.terrain,
                                    world.night,
                                    &actor_track,
                                    &target_track,
                                    unit.effective_vision_m(),
                                    cur_turret,
                                    15.0,
                                    react_ms,
                                    450,
                                    0,
                                )
                            } else {
                                continue;
                            }
                        } else {
                            compute_encounter_fire_cadence(
                                &world.terrain,
                                world.night,
                                &actor_track,
                                &target_track,
                                unit.effective_vision_m(),
                                cur_turret,
                                slew_rate,
                                react_ms,
                                450,
                                0,
                            )
                        };
                        if let Some(u_mut) = world.units.get_mut(&uid) {
                            if let Some(vd) = &mut u_mut.vehicle_damage {
                                vd.turret_facing_deg = enc.end_turret_deg;
                            }
                            if let Some(pt) = &mut u_mut.powertrain {
                                pt.turret_facing_deg = enc.end_turret_deg;
                                pt.turret_target_deg = Some(
                                    (aim_pos.y - u_mut.pos.y)
                                        .atan2(aim_pos.x - u_mut.pos.x)
                                        .to_degrees(),
                                );
                            }
                        }
                        if !enc.segments.is_empty() {
                            unit_cadence.entry(uid).or_default().extend(enc.segments);
                        }
                        if !enc.fired_this_tick {
                            continue;
                        }
                        if let Some(tf) = enc.t_fire_ms {
                            fire_exact_ms.insert(uid, tf);
                        }
                    }
                } else if !indirect && unit.pos.distance_to(aim_pos) > 1.0 {
                    // Direct-fire non-preloaded infantry squad: compute physical LOS contact + reaction fire ms
                    let actor_start = scratch.prior_positions.get(&uid).copied().unwrap_or(unit.pos);
                    let actor_track = build_simple_track(actor_start, unit.pos, 0);
                    let target_track = if let Some(tuid) = target_uid_opt {
                        let t_start = scratch.prior_positions.get(&tuid.0).copied().unwrap_or(aim_pos);
                        build_simple_track(t_start, aim_pos, 0)
                    } else {
                        vec![(0, aim_pos), (TICK_WINDOW_MS, aim_pos)]
                    };
                    let react_ms = if unit.suppression > 0.45 { 1_200 } else { 650 };
                    let enc = compute_encounter_fire_cadence(
                        &world.terrain,
                        world.night,
                        &actor_track,
                        &target_track,
                        unit.effective_vision_m(),
                        unit.facing_deg,
                        120.0,
                        react_ms,
                        350,
                        0,
                    );
                    if let Some(tf) = enc.t_fire_ms {
                        fire_exact_ms.insert(uid, tf);
                    }
                }
                let eid = world.alloc_event_id();
                scratch.events.push(EventRecord {
                    event_id: eid,
                    tick: world.tick,
                    source: unit.id,
                    kind: "fire".into(),
                    target_cell: Some(aim_cell),
                });
                details.insert(eid, EventDetail::Fire { aim_pos });
            }
        }
        stages_executed.push(TickStage::EmitEvents);

        // Stage 9: ResolveEvents
        let events_snapshot = scratch.events.clone();
        let mut mutations: Vec<PendingMutation> = Vec::new();
        let mut fire_jobs: Vec<(DirectConeField, bool, f32, f32)> = Vec::new();
        for ev in &events_snapshot {
            match details.get(&ev.event_id) {
                Some(EventDetail::MineTrigger { cell }) => {
                    let _ = scratch.blast_workspace.splat_explosion(
                        &world.terrain.geom,
                        *cell,
                        16.0,
                        110.0,
                        60,
                        ev.event_id,
                    );
                    mutations.push(PendingMutation::MineDetonation {
                        unit_id: ev.source,
                        cell: *cell,
                    });
                    scratch.terminal_statuses.insert(
                        ev.event_id,
                        EventTerminalStatus::Resolved {
                            code: "MINE_DETONATED".into(),
                            detail: "unit stepped onto minefield".into(),
                        },
                    );
                }
                Some(EventDetail::Smoke { target_cell }) => {
                    let has_grenade = world.units.get(&ev.source.0).is_some_and(|u| u.smoke_grenades > 0);
                    if has_grenade {
                        mutations.push(PendingMutation::SmokeScreen {
                            unit_id: ev.source,
                            target_cell: *target_cell,
                        });
                        scratch.terminal_statuses.insert(
                            ev.event_id,
                            EventTerminalStatus::Resolved {
                                code: "SMOKE_DEPLOYED".into(),
                                detail: "smoke screen deployed".into(),
                            },
                        );
                    } else {
                        scratch.terminal_statuses.insert(
                            ev.event_id,
                            EventTerminalStatus::Rejected {
                                code: "NO_SMOKE_GRENADE".into(),
                                detail: "unit out of smoke grenades".into(),
                            },
                        );
                    }
                }
                Some(EventDetail::Engineer { work, waypoints }) => {
                    if let Some(unit) = world.units.get(&ev.source.0) {
                        let pts = generate_work_points(*work, waypoints);
                        let prior_p = scratch.prior_positions.get(&unit.id.0).copied().unwrap_or(unit.pos);
                        let mut integrator = world
                            .engineer_integrators
                            .get(&unit.id.0)
                            .cloned()
                            .unwrap_or_else(|| {
                                let raw: Vec<[f32; 2]> = pts.iter().map(|p| [p.x, p.y]).collect();
                                let mut init = AugmentedArcIntegrator::new(raw);
                                init.cur_pos = [prior_p.x, prior_p.y];
                                init
                            });
                        let before_done = integrator.completed_instances.len();
                        let semi_before = integrator.semi_finished_progress;
                        let eff_work_men = ((unit.men as f32) * unit.effective_upper_limb_scale())
                            .round()
                            .max(1.0) as u32;
                        integrator.cur_pos = [prior_p.x, prior_p.y];
                        integrator.step_16s(
                            unit.base_speed_mps,
                            eff_work_men,
                            unit.suppression,
                            40.0,
                        );
                        // Keep integrator cursor synchronized with Stage 7 physical constrained position.
                        integrator.cur_pos = [unit.pos.x, unit.pos.y];
                        let after_done = integrator.completed_instances.len();
                        let newly_done: Vec<WorldPos> = integrator.completed_instances[before_done..]
                            .iter()
                            .filter_map(|&idx| integrator.waypoints.get(idx).map(|p| WorldPos::new(p[0], p[1])))
                            .collect();
                        let work_delta = (((after_done - before_done) as f32)
                            + integrator.semi_finished_progress
                            - semi_before)
                            .max(0.0)
                            * 40.0;
                        mutations.push(PendingMutation::EngineerWork {
                            unit_id: unit.id,
                            work: *work,
                            integrator,
                            new_points: newly_done,
                            work_delta,
                            completed_total: pts.len(),
                        });
                        scratch.terminal_statuses.insert(
                            ev.event_id,
                            EventTerminalStatus::Resolved {
                                code: "ENGINEER_STEP".into(),
                                detail: "augmented arc step processed".into(),
                            },
                        );
                    }
                }
                Some(EventDetail::Fire { aim_pos }) => {
                    let Some(attacker) = world.units.get(&ev.source.0) else {
                        scratch.terminal_statuses.insert(
                            ev.event_id,
                            EventTerminalStatus::Rejected {
                                code: "MISSING_ATTACKER".into(),
                                detail: "attacker vanished".into(),
                            },
                        );
                        continue;
                    };
                    if is_indirect_weapon(catalog, attacker) {
                        if let Some(salvo) = plan_indirect_salvo(
                            &world.terrain,
                            catalog,
                            attacker,
                            *aim_pos,
                            world.clock_seconds,
                            ev.event_id,
                            world.ruleset.enforce_ammo_consumption,
                            world.ruleset.enforce_suppression_posture,
                        ) {
                            let rds = salvo.rounds_fired;
                            mutations.push(PendingMutation::IndirectSalvo(salvo));
                            scratch.terminal_statuses.insert(
                                ev.event_id,
                                EventTerminalStatus::Resolved {
                                    code: "INDIRECT_SALVO_RESOLVED".into(),
                                    detail: format!("rounds={rds}"),
                                },
                            );
                        } else {
                            scratch.terminal_statuses.insert(
                                ev.event_id,
                                EventTerminalStatus::Rejected {
                                    code: "INDIRECT_BLOCKED_OR_OUT_OF_AMMO".into(),
                                    detail: "target inside min range or out of ammo/dud".into(),
                                },
                            );
                        }
                    } else if let Some(job) = build_direct_cone_field(
                        &world.terrain,
                        catalog,
                        attacker,
                        *aim_pos,
                        world.clock_seconds,
                        ev.event_id,
                        world.ruleset.enforce_ammo_consumption,
                        world.ruleset.enforce_suppression_posture,
                    ) {
                        fire_jobs.push(job);
                    } else {
                        scratch.terminal_statuses.insert(
                            ev.event_id,
                            EventTerminalStatus::Rejected {
                                code: "OUT_OF_AMMO_OR_DUD".into(),
                                detail: "no rounds fired".into(),
                            },
                        );
                    }
                }
                None => {}
            }
        }

        collect_preloaded_soldier_fire_jobs(world, derived, catalog, &mut fire_jobs);
        if !fire_jobs.is_empty() {
            let resolutions =
                resolve_direct_cone_batch_parallel(&world.terrain, derived, &fire_jobs, true);
            for res in resolutions {
                let tracked_event = scratch.events.iter().any(|e| e.event_id == res.event_id);
                if res.is_dud || res.rounds_fired == 0 {
                    if tracked_event {
                        scratch.terminal_statuses.insert(
                            res.event_id,
                            EventTerminalStatus::Rejected {
                                code: "OUT_OF_AMMO_OR_DUD".into(),
                                detail: "no rounds fired".into(),
                            },
                        );
                    }
                    continue;
                }
                if res.frag_radius_m > 0.0 {
                    let _ = scratch.blast_workspace.splat_explosion(
                        &world.terrain.geom,
                        res.aim_cell,
                        res.frag_radius_m.min(MACRO_CELL_SIZE_M),
                        res.blast_kpa,
                        res.rounds_fired * 20,
                        res.event_id,
                    );
                }
                if tracked_event {
                    scratch.terminal_statuses.insert(
                        res.event_id,
                        EventTerminalStatus::Resolved {
                            code: "FIRE_FIELD_RESOLVED".into(),
                            detail: format!("hits={}", res.hits.len()),
                        },
                    );
                }
                mutations.push(PendingMutation::FireCone(Box::new(res)));
            }
        }
        stages_executed.push(TickStage::ResolveEvents);

        // Stage 10: CommitPersistent (SINGLE COMBAT / TERRAIN / WORK WRITE POINT)
        let mut fire_events = 0usize;
        let mut engineer_events = 0usize;
        let mut smoke_events = 0usize;
        let mut mine_events = 0usize;
        let mut casualties_total = stage2_casualties;
        let mut state_mutated = false;
        let mut next_stage10_blast_id: u32 = 1;
        let mut stage10_p2m_payloads: Vec<P2mBlastPayload> = Vec::new();

        for m in mutations {
            match m {
                PendingMutation::IndirectSalvo(salvo) => {
                    fire_events += 1;
                    state_mutated = true;
                    let cas = commit_indirect_salvo_into_p2m(
                        world,
                        derived,
                        &salvo,
                        &mut tick_logs,
                        &mut next_stage10_blast_id,
                        &mut stage10_p2m_payloads,
                    );
                    casualties_total = casualties_total.saturating_add(cas);
                }
                PendingMutation::FireCone(cone) => {
                    fire_events += 1;
                    state_mutated = true;
                    if world.ruleset.enforce_ammo_consumption {
                        if let Some(att_sid) = cone.attacker_soldier_id {
                            if let Some(s_att) = world.soldiers.get_mut(&att_sid.0) {
                                let ammo_id = s_att.ammo_id.clone();
                                let _ = take_inventory_item(
                                    &mut s_att.inventory,
                                    &ammo_id,
                                    cone.rounds_fired,
                                    None,
                                );
                            }
                        } else if let Some(att) = world.units.get_mut(&cone.attacker_id.0) {
                            att.ammo_rounds = att.ammo_rounds.saturating_sub(cone.rounds_fired);
                        }
                    }

                    // Feedback unblocked fire corridor into opposing team's I_threat (zero in shielded shadows!).
                    let enemy_teams: &[usize] = match cone.source_team {
                        Team::Red => &[1],
                        Team::Blue => &[0],
                        Team::Neutral => &[0, 1],
                    };
                    for &(cidx, dens) in &cone.corridor_threat_cells {
                        for &ti in enemy_teams {
                            if cidx < world.team_s_threat[ti].len() {
                                world.team_s_threat[ti][cidx] += dens;
                            }
                        }
                    }

                    if let Ok(aim_idx) = world.terrain.idx(cone.aim_cell) {
                        let aim_reached = cone
                            .corridor_threat_cells
                            .iter()
                            .any(|&(cidx, _)| cidx == aim_idx);
                        if aim_reached && aim_idx < world.cell_s_supp.len() {
                            world.cell_s_supp[aim_idx] += 0.25;
                        }
                    }

                    let mut total_cas: u16 = 0;
                    let mut total_hp_loss: f32 = 0.0;
                    let mut total_supp: f32 = 0.0;
                    let mut primary_tgt: Option<UnitId> = None;
                    let mut primary_dist: f32 = 0.0;
                    let mut corpses_to_spawn: Vec<(UnitId, Team, WorldPos, String, Vec<InventoryItem>)> =
                        Vec::new();
                    let enforce_posture = world.ruleset.enforce_suppression_posture;

                    for hit in &cone.hits {
                        let hit_pos_opt = if let Some(tsid) = hit.target_soldier_id {
                            world.soldiers.get(&tsid.0).map(|s| s.pos)
                        } else {
                            world.units.get(&hit.target_id.0).map(|u| u.pos)
                        };
                        // Macro environment cover ONLY (e.g. Forest/Urban canopy); detached from legacy 8m `cover_bonus`.
                        let (t_cell, macro_cover) = hit_pos_opt
                            .and_then(|p| world.terrain.geom.world_to_cell(p).ok())
                            .map(|c| {
                                let cov = world
                                    .terrain
                                    .idx(c)
                                    .ok()
                                    .map(|i| world.terrain.kind[i].cover_factor())
                                    .unwrap_or(0.0);
                                (Some(c), cov)
                            })
                            .unwrap_or((None, 0.0));
                        if let Some(c) = t_cell {
                            if let Ok(cidx) = world.terrain.idx(c) {
                                if cidx < world.cell_s_supp.len() {
                                    world.cell_s_supp[cidx] += hit.suppression_add;
                                }
                            }
                        }

                        if let Some(tsid) = hit.target_soldier_id {
                            let micro_occ = world.soldiers.get(&tsid.0).map(|s_tgt| {
                                let h_post = posture_target_height_m(s_tgt.posture, false) as f64;
                                evaluate_target_lagrangian_occlusion(
                                    world,
                                    Some(derived),
                                    cone.origin,
                                    cone.muzzle_z as f64,
                                    s_tgt.pos,
                                    h_post,
                                )
                            });
                            let mut adj_hit = *hit;
                            if let Some(occ) = micro_occ {
                                adj_hit.rounds_absorbed *= (1.0 - occ.s_strip as f32).clamp(0.0, 1.0);
                            }
                            if let Some(s_tgt) = world.soldiers.get_mut(&tsid.0) {
                                let team = s_tgt.team;
                                let tpos = s_tgt.pos;
                                let sq_id = s_tgt.squad_id;
                                let scs = s_tgt.callsign.clone();
                                let (killed, hp_loss, supp, dropped) =
                                    apply_hit_delta_to_soldier_instance(
                                        s_tgt,
                                        macro_cover,
                                        enforce_posture,
                                        cone.base_damage,
                                        cone.ignore_trench_cover,
                                        &adj_hit,
                                    );
                                if killed {
                                    total_cas = total_cas.saturating_add(1);
                                    corpses_to_spawn.push((
                                        sq_id,
                                        team,
                                        tpos,
                                        format!("corpse_fire_{}_{}", world.tick, scs),
                                        dropped,
                                    ));
                                }
                                total_hp_loss += hp_loss;
                                total_supp += supp;
                                if primary_tgt.is_none() {
                                    primary_tgt = Some(sq_id);
                                    primary_dist = hit.dist_m;
                                }
                            }
                        } else {
                            let micro_occ = world
                                .units
                                .get(&hit.target_id.0)
                                .filter(|u| !u.is_vehicle)
                                .map(|tgt| {
                                    let h_post = posture_target_height_m(tgt.posture, false) as f64;
                                    evaluate_target_lagrangian_occlusion(
                                        world,
                                        Some(derived),
                                        cone.origin,
                                        cone.muzzle_z as f64,
                                        tgt.pos,
                                        h_post,
                                    )
                                });
                            let mut adj_hit = *hit;
                            if let Some(occ) = micro_occ {
                                adj_hit.rounds_absorbed *= (1.0 - occ.s_strip as f32).clamp(0.0, 1.0);
                            }
                            if let Some(tgt) = world.units.get_mut(&hit.target_id.0) {
                                let team = tgt.team;
                                let tpos = tgt.pos;
                                let (cas, hp_loss, supp, corpses) = apply_hit_delta_to_unit(
                                    tgt,
                                    macro_cover,
                                    enforce_posture,
                                    cone.incoming_dir,
                                    cone.base_damage,
                                    cone.armor_pen_mm,
                                    cone.ignore_trench_cover,
                                    &adj_hit,
                                );
                                total_cas = total_cas.saturating_add(cas);
                                total_hp_loss += hp_loss;
                                total_supp += supp;
                                if primary_tgt.is_none() {
                                    primary_tgt = Some(hit.target_id);
                                    primary_dist = hit.dist_m;
                                }
                                for idx in 0..corpses {
                                    corpses_to_spawn.push((
                                        hit.target_id,
                                        team,
                                        tpos,
                                        format!(
                                            "corpse_fire_{}_{}_{}",
                                            world.tick, hit.target_id.0, idx
                                        ),
                                        Vec::new(),
                                    ));
                                }
                            }
                        }
                    }
                    for (uid, team, tpos, label, inv) in corpses_to_spawn {
                        let _ = world.create_world_instance_with_inventory(
                            WorldInstanceKind::Corpse,
                            team,
                            Some(uid),
                            tpos,
                            label,
                            inv,
                        );
                    }

                    if cone.frag_radius_m > 0.0 {
                        if let Ok(center) = world.terrain.geom.cell_center_m(cone.aim_cell) {
                            let blast_id = next_stage10_blast_id;
                            next_stage10_blast_id = next_stage10_blast_id.saturating_add(1);
                            let threat_teams = match cone.source_team {
                                Team::Red => [false, true],
                                Team::Blue => [true, false],
                                Team::Neutral => [true, true],
                            };
                            let burst_z = world.terrain.elevation_at(center).unwrap_or(0.0) + 0.4;
                            let (blast_tot, payload_opt) = resolve_radial_blast_micro_only(
                                world,
                                Some(derived),
                                world.tick,
                                blast_id,
                                threat_teams,
                                &RadialBlastField {
                                    source_id: cone.attacker_id,
                                    center,
                                    burst_z,
                                    radius_m: cone.frag_radius_m.min(MACRO_CELL_SIZE_M),
                                    peak_kpa: cone.blast_kpa,
                                    fragments_total: cone.rounds_fired.saturating_mul(20),
                                    frag_armor_pen_mm: 18.0,
                                    frag_damage: 10.0,
                                    crater_depth_m: cone.crater_depth_m,
                                    det_seed: (cone.attacker_id.0 as u64) ^ world.clock_seconds,
                                },
                            );
                            if let Some(payload) = payload_opt {
                                stage10_p2m_payloads.push(payload);
                            }
                            total_cas = total_cas.saturating_add(blast_tot.casualties);
                            total_hp_loss += blast_tot.hp_loss;
                            total_supp += blast_tot.suppression_add;
                            if primary_tgt.is_none() {
                                primary_tgt = blast_tot.primary_target_id;
                                primary_dist = blast_tot.primary_dist_m;
                            }
                        }
                    }

                    casualties_total = casualties_total.saturating_add(total_cas);
                    let att_name = world
                        .units
                        .get(&cone.attacker_id.0)
                        .map(|u| u.callsign.as_str())
                        .unwrap_or("unit");
                    let entry = CombatLogEntry {
                        tick: world.tick,
                        actor_id: cone.attacker_id,
                        target_id: primary_tgt,
                        kind: "fire".into(),
                        dist_m: primary_dist,
                        casualties: total_cas,
                        hp_loss: total_hp_loss,
                        suppression_add: total_supp,
                        ammo_spent: cone.rounds_fired,
                        message: format!(
                            "{att_name} cone_fire rounds={} hits={} cas={total_cas} hp_loss={total_hp_loss:.1} supp+={total_supp:.2}",
                            cone.rounds_fired,
                            cone.hits.len()
                        ),
                    };
                    world.combat_logs.push(entry.clone());
                    tick_logs.push(entry);
                }
                PendingMutation::SmokeScreen {
                    unit_id,
                    target_cell,
                } => {
                    smoke_events += 1;
                    state_mutated = true;
                    if let Some(u) = world.units.get_mut(&unit_id.0) {
                        u.smoke_grenades = u.smoke_grenades.saturating_sub(1);
                        if matches!(u.order, UnitOrder::PopSmoke { .. }) {
                            u.order = UnitOrder::Hold;
                        }
                    }
                    let _ = world
                        .terrain
                        .mutate_cell(target_cell, None, None, None, Some(0.90));
                    for (dr, dc) in [(-1, 0), (1, 0), (0, -1), (0, 1)] {
                        let nc = CellCoord::new(target_cell.r + dr, target_cell.c + dc);
                        let _ = world.terrain.mutate_cell(nc, None, None, None, Some(0.45));
                    }
                }
                PendingMutation::EngineerWork {
                    unit_id,
                    work,
                    integrator,
                    new_points,
                    work_delta,
                    completed_total,
                } => {
                    engineer_events += 1;
                    state_mutated = true;
                    let eng_team = world
                        .units
                        .get(&unit_id.0)
                        .map(|u| u.team)
                        .unwrap_or(Team::Neutral);
                    for pt in &new_points {
                        if let Ok(cell) = world.terrain.geom.world_to_cell(*pt) {
                            match work {
                                EngineerWorkKind::FoxholeLine | EngineerWorkKind::ZigzagTrench => {
                                    let _ = world.terrain.mutate_cell(
                                        cell,
                                        None,
                                        None,
                                        Some(0.35),
                                        None,
                                    );
                                    let _ = world.create_micro_cover_instance(
                                        WorldInstanceKind::Fortification,
                                        eng_team,
                                        Some(unit_id),
                                        *pt,
                                        2.8,
                                        1.15,
                                        MicroProfile::WendlandC2,
                                        "fortification",
                                    );
                                }
                                EngineerWorkKind::Minefield => {
                                    let _ = world.terrain.add_mine_density(cell, 0.80);
                                    let _ = world.create_world_instance(
                                        WorldInstanceKind::Mine,
                                        eng_team,
                                        Some(unit_id),
                                        *pt,
                                        "mine",
                                        8.0,
                                        90.0,
                                        0.5,
                                    );
                                }
                                EngineerWorkKind::Demolition => {
                                    let _ = world.terrain.mutate_cell(
                                        cell,
                                        Some(-2.0),
                                        None,
                                        None,
                                        None,
                                    );
                                    let _ = world.create_world_instance(
                                        WorldInstanceKind::TimedCharge,
                                        eng_team,
                                        Some(unit_id),
                                        *pt,
                                        "demolition_charge",
                                        16.0,
                                        120.0,
                                        2.0,
                                    );
                                }
                            }
                            if let Ok(cidx) = world.terrain.idx(cell) {
                                if let Some(rem) = world.g_work_remaining.get_mut(&cidx) {
                                    apply_g_work_consumption(rem, 40.0);
                                }
                            }
                        }
                    }
                    if work_delta > 0.0 {
                        if let Ok(cur_cell) = world.terrain.geom.world_to_cell(WorldPos::new(
                            integrator.cur_pos[0],
                            integrator.cur_pos[1],
                        )) {
                            if let Ok(cidx) = world.terrain.idx(cur_cell) {
                                if let Some(rem) = world.g_work_remaining.get_mut(&cidx) {
                                    apply_g_work_consumption(rem, work_delta);
                                }
                            }
                        }
                    }
                    let finished = integrator.current_wp_idx >= completed_total.max(1);
                    world.engineer_integrators.insert(unit_id.0, integrator);
                    if finished {
                        if let Some(u) = world.units.get_mut(&unit_id.0) {
                            if matches!(u.order, UnitOrder::BuildWork { .. }) {
                                u.order = UnitOrder::Hold;
                            }
                        }
                    }
                }
                PendingMutation::MineDetonation { unit_id, cell } => {
                    mine_events += 1;
                    state_mutated = true;
                    let _ = world.terrain.add_mine_density(cell, -0.50);
                    let center = world
                        .terrain
                        .geom
                        .cell_center_m(cell)
                        .unwrap_or_else(|_| WorldPos::new(0.0, 0.0));
                    let burst_z = world.terrain.elevation_at(center).unwrap_or(0.0) + 0.2;
                    let blast_id = next_stage10_blast_id;
                    next_stage10_blast_id = next_stage10_blast_id.saturating_add(1);
                    let (tot, payload_opt) = resolve_radial_blast_micro_only(
                        world,
                        Some(derived),
                        world.tick,
                        blast_id,
                        [true, true],
                        &RadialBlastField {
                            source_id: unit_id,
                            center,
                            burst_z,
                            radius_m: 16.0,
                            peak_kpa: 110.0,
                            fragments_total: 60,
                            frag_armor_pen_mm: 20.0,
                            frag_damage: 16.0,
                            crater_depth_m: 0.6,
                            det_seed: world.clock_seconds ^ (unit_id.0 as u64),
                        },
                    );
                    if let Some(payload) = payload_opt {
                        stage10_p2m_payloads.push(payload);
                    }
                    casualties_total = casualties_total.saturating_add(tot.casualties);
                }
            }
        }
        // Unidirectional Stage-10 P2M merge: commit all blast residual energy/threat in canonical BlastId order
        // AFTER all microscopic casualties and Lagrangian crater particles have been resolved.
        commit_p2m_blast_batch_deterministic(world, &mut stage10_p2m_payloads);
        if state_mutated {
            world.sync_all_preloaded_units(false);
            world.sync_non_preloaded_soldiers_from_units();
            world.unit_revision = world.unit_revision.wrapping_add(1);
        }
        let _ = stage10_commit_universal_executors(world, catalog, &mut tick_logs);
        trim_combat_logs(&mut world.combat_logs);
        update_team_i_intel_after_commit(world, &tick_logs);
        world.update_objectives_and_mission_status();
        stages_executed.push(TickStage::CommitPersistent);

        // Stage 11: Validate (recoverable Result — zero server panic)
        if let Err(err) = validate_world_invariants(world, scratch) {
            scratch.clear_and_assert_empty();
            return Err(err);
        }
        stages_executed.push(TickStage::Validate);

        // Stage 12: PublishAndDrop
        stages_executed.push(TickStage::PublishAndDrop);
        let prior_positions = std::mem::take(&mut scratch.prior_positions);
        let unit_start_baselines = std::mem::take(&mut scratch.unit_start_baselines);
        let motion_waypoints = std::mem::take(&mut scratch.motion_waypoints);
        world.terrain.clear_dirty_halo();
        if !derived.rebuild_if_needed(world) {
            derived.sync_transient_fields(world);
        }
        scratch.clear_and_assert_empty();

        Ok(TickReport {
            tick: world.tick,
            clock_seconds: world.clock_seconds,
            stages_executed,
            moved_units,
            fire_events,
            engineer_events,
            smoke_events,
            mine_events,
            casualties_total,
            prior_positions,
            unit_start_baselines,
            motion_waypoints,
            unit_exact_keyframes,
            soldier_prior_positions,
            soldier_motion_waypoints,
            soldier_exact_keyframes,
            unit_cadence,
            soldier_cadence,
            unit_move_start_ms,
            soldier_move_start_ms,
            fire_exact_ms,
            tick_logs,
            authoritative_sha256: world.authoritative_sha256(),
        })
    }
}

fn build_simple_track(start: WorldPos, end: WorldPos, move_start_ms: u32) -> Vec<(u32, WorldPos)> {
    if move_start_ms > 0 && move_start_ms < TICK_WINDOW_MS {
        vec![(0, start), (move_start_ms, start), (TICK_WINDOW_MS, end)]
    } else {
        vec![(0, start), (TICK_WINDOW_MS, end)]
    }
}

fn resolve_unit_motion_goal(
    world: &WorldState,
    unit: &UnitRecord,
    order: &UnitOrder,
) -> Option<(WorldPos, f32)> {
    match order {
        UnitOrder::Move { waypoints, stance } => Some((*waypoints.first()?, stance.speed_mult())),
        UnitOrder::AttackUnit {
            target,
            chase: true,
            ..
        } => {
            let tgt = world.units.get(&target.0).filter(|t| t.alive)?;
            let los = check_los(&world.terrain, unit.pos, tgt.pos, unit.vision_m, world.night);
            if unit.pos.distance_to(tgt.pos) > unit.vision_m * 0.60 || !los.visible {
                Some((tgt.pos, 1.0))
            } else {
                None
            }
        }
        _ => None,
    }
}

fn sample_vehicle_terrain_drag(
    world: &WorldState,
    unit: &UnitRecord,
    goal: Option<WorldPos>,
) -> (f32, f32) {
    let terrain_cost = world
        .terrain
        .geom
        .world_to_cell(unit.pos)
        .ok()
        .and_then(|cell| {
            if is_cell_passable(&world.terrain, unit.mobility, cell) {
                world
                    .terrain
                    .idx(cell)
                    .ok()
                    .and_then(|idx| world.terrain.kind[idx].move_cost(unit.mobility))
            } else {
                None
            }
        })
        .unwrap_or(1.0);
    let slope_grade = if let Some(g) = goal {
        let dist = unit.pos.distance_to(g);
        if dist > 2.0 {
            let step = dist.min(16.0);
            let sample = WorldPos::new(
                unit.pos.x + (g.x - unit.pos.x) * (step / dist),
                unit.pos.y + (g.y - unit.pos.y) * (step / dist),
            );
            let z0 = world.terrain.elevation_at(unit.pos).unwrap_or(0.0);
            let z1 = world.terrain.elevation_at(sample).unwrap_or(z0);
            ((z1 - z0) / step).clamp(-0.35, 0.35)
        } else {
            0.0
        }
    } else {
        0.0
    };
    (terrain_cost, slope_grade)
}

fn build_motion_proposal(
    world: &WorldState,
    unit: &UnitRecord,
    order: &UnitOrder,
) -> Option<(MotionProposal, Vec<WorldPos>)> {
    let (goal, stance_mult) = match order {
        UnitOrder::Move { waypoints, stance } => (*waypoints.first()?, stance.speed_mult()),
        UnitOrder::AttackUnit {
            target,
            chase: true,
            ..
        } => {
            let tgt = world.units.get(&target.0).filter(|t| t.alive)?;
            let los = check_los(&world.terrain, unit.pos, tgt.pos, unit.vision_m, world.night);
            if unit.pos.distance_to(tgt.pos) > unit.vision_m * 0.60 || !los.visible {
                (tgt.pos, 1.0)
            } else {
                return None;
            }
        }
        UnitOrder::BuildWork { work, waypoints } => {
            let pts = generate_work_points(*work, waypoints);
            if pts.is_empty() {
                return None;
            }
            let mut preview = world
                .engineer_integrators
                .get(&unit.id.0)
                .cloned()
                .unwrap_or_else(|| {
                    let raw: Vec<[f32; 2]> = pts.iter().map(|p| [p.x, p.y]).collect();
                    AugmentedArcIntegrator::new(raw)
                });
            preview.cur_pos = [unit.pos.x, unit.pos.y];
            let wp = *pts.get(preview.current_wp_idx)?;
            if segment_has_obstacle(&world.terrain, unit.mobility, unit.pos, wp) {
                (wp, 1.0)
            } else {
                preview.step_16s(unit.base_speed_mps, unit.men as u32, unit.suppression, 40.0);
                let to = WorldPos::new(preview.cur_pos[0], preview.cur_pos[1]);
                if unit.pos.distance_to(to) <= 1e-3 {
                    return None;
                }
                return Some((
                    MotionProposal {
                        unit_id: unit.id,
                        from: unit.pos,
                        to,
                        speed_mps: unit.base_speed_mps,
                    },
                    Vec::new(),
                ));
            }
        }
        _ => return None,
    };

    let cell = world.terrain.geom.world_to_cell(unit.pos).ok()?;
    let idx = world.terrain.idx(cell).ok()?;
    let terrain_cost = if is_cell_passable(&world.terrain, unit.mobility, cell) {
        world.terrain.kind[idx].move_cost(unit.mobility).unwrap_or(1.0)
    } else {
        1.0
    };
    let supp_mult = if world.ruleset.enforce_suppression_posture {
        match unit.posture {
            SchmidtPostureState::Active => (1.0 - 0.5 * unit.suppression.clamp(0.0, 1.0)).max(0.25),
            SchmidtPostureState::Pinned => 0.45,
            SchmidtPostureState::Prone => 0.25,
        }
    } else {
        1.0
    };
    let eff_scale = unit.effective_speed_scale();
    if eff_scale <= 0.0 {
        return None;
    }
    let speed_mps =
        (unit.base_speed_mps * eff_scale * stance_mult * supp_mult) / terrain_cost.max(0.5);
    let step_dist = speed_mps * TICK_SECONDS_F32;

    let mut mid_waypoints: Vec<WorldPos> = Vec::new();
    let to = if segment_has_obstacle(&world.terrain, unit.mobility, unit.pos, goal) {
        let path = find_path_world(&world.terrain, unit.mobility, unit.pos, goal, 12_000)?;
        let mut cursor = unit.pos;
        let mut rem = step_dist;
        let mut end_pos = unit.pos;
        for wp in path {
            if cursor.distance_to(wp) <= 0.5 {
                continue;
            }
            let seg = cursor.distance_to(wp);
            if rem <= seg {
                let f = (rem / seg).clamp(0.0, 1.0);
                end_pos = WorldPos::new(
                    cursor.x + (wp.x - cursor.x) * f,
                    cursor.y + (wp.y - cursor.y) * f,
                );
                rem = 0.0;
                break;
            } else {
                mid_waypoints.push(wp);
                cursor = wp;
                end_pos = wp;
                rem -= seg;
            }
        }
        let _ = rem;
        end_pos
    } else {
        let dist = unit.pos.distance_to(goal);
        if dist <= step_dist || dist <= 1e-4 {
            goal
        } else {
            let f = step_dist / dist;
            WorldPos::new(
                unit.pos.x + (goal.x - unit.pos.x) * f,
                unit.pos.y + (goal.y - unit.pos.y) * f,
            )
        }
    };

    Some((
        MotionProposal {
            unit_id: unit.id,
            from: unit.pos,
            to,
            speed_mps,
        },
        mid_waypoints,
    ))
}

fn select_fire_aim(
    world: &WorldState,
    derived: &DerivedState,
    catalog: &ItemCatalog,
    unit: &UnitRecord,
    active_order: &UnitOrder,
) -> Option<(WorldPos, CellCoord, Option<UnitId>)> {
    let indirect = is_indirect_weapon(catalog, unit);
    if let UnitOrder::AttackPos { target, .. } = active_order {
        if let Ok(cell) = world.terrain.geom.world_to_cell(*target) {
            return Some((*target, cell, None));
        }
        return None;
    }

    if let UnitOrder::AttackUnit { target, .. } = active_order {
        let vis = unit.effective_vision_m();
        if let Some(enemy) = world
            .units
            .get(&target.0)
            .filter(|e| e.alive && e.team.is_hostile_to(unit.team))
        {
            let can_engage = if indirect {
                unit.pos.distance_to(enemy.pos) >= 32.0
                    && crate::visibility::evaluate_unit_visibility(world, enemy, unit.team, &[])
                        != crate::types::VisTier::Hidden
            } else {
                check_los(&world.terrain, unit.pos, enemy.pos, vis, world.night).visible
            };
            if can_engage {
                if let Ok(cell) = world.terrain.geom.world_to_cell(enemy.pos) {
                    return Some((enemy.pos, cell, Some(enemy.id)));
                }
            }
        }
        return None;
    }

    if indirect {
        // Indirect mortar/artillery teams do not waste shells on uncommanded direct-sight potshots
        return None;
    }

    let vis = unit.effective_vision_m();
    let nearby = derived.query_units_in_radius(world, unit.pos, vis);
    let mut best: Option<(f32, u32, WorldPos, CellCoord)> = None;
    for uid in nearby {
        let Some(enemy) = world.units.get(&uid.0) else {
            continue;
        };
        if !enemy.alive || !enemy.team.is_hostile_to(unit.team) {
            continue;
        }
        let los = check_los(&world.terrain, unit.pos, enemy.pos, vis, world.night);
        if !los.visible {
            continue;
        }
        let Ok(cell) = world.terrain.geom.world_to_cell(enemy.pos) else {
            continue;
        };
        let replace = match best {
            None => true,
            Some((bd, bid, ..)) => los.dist_m < bd - 1e-3 || ((los.dist_m - bd).abs() <= 1e-3 && uid.0 < bid),
        };
        if replace {
            best = Some((los.dist_m, uid.0, enemy.pos, cell));
        }
    }
    best.map(|(_, tid, pos, cell)| (pos, cell, Some(UnitId(tid))))
}

pub fn generate_work_points(work: EngineerWorkKind, waypoints: &[WorldPos]) -> Vec<WorldPos> {
    if waypoints.is_empty() {
        return Vec::new();
    }
    let raw: Vec<[f32; 2]> = waypoints.iter().map(|p| [p.x, p.y]).collect();
    let pts = match work {
        EngineerWorkKind::Minefield if raw.len() >= 3 => generate_quincunx_minefield(&raw, 8.0, 2026),
        EngineerWorkKind::FoxholeLine if raw.len() >= 2 => generate_miter_offset_foxholes(&raw, 0.0, 8.0),
        EngineerWorkKind::ZigzagTrench if raw.len() >= 2 => generate_zigzag_trench(&raw, 8.0, 1.2),
        _ => raw.into_iter().map(quantize_pos_78125).collect(),
    };
    pts.into_iter().map(|p| WorldPos::new(p[0], p[1])).collect()
}

pub(crate) fn update_team_i_intel_after_commit(world: &mut WorldState, tick_logs: &[CombatLogEntry]) {
    let mut cell_targets: BTreeMap<usize, WorldPos> = BTreeMap::new();
    for u in world.units.values() {
        if u.alive {
            if let Ok(cell) = world.terrain.geom.world_to_cell(u.pos) {
                if let Ok(cidx) = world.terrain.idx(cell) {
                    cell_targets.entry(cidx).or_insert(u.pos);
                }
            }
        }
    }
    for inst in world.world_instances.values() {
        if inst.active {
            if let Ok(cell) = world.terrain.geom.world_to_cell(inst.pos) {
                if let Ok(cidx) = world.terrain.idx(cell) {
                    cell_targets.entry(cidx).or_insert(inst.pos);
                }
            }
        }
    }

    let mut observers: Vec<(Team, WorldPos, f32)> = world
        .units
        .values()
        .filter(|u| u.alive && u.team.index().is_some() && (u.is_vehicle || !u.preloaded_full_sim))
        .map(|u| (u.team, u.pos, u.effective_vision_m()))
        .collect();
    for s in world.soldiers.values() {
        if s.alive && s.team.index().is_some() {
            let is_preloaded = s.dismounted_from_vehicle.is_some()
                || world
                    .units
                    .get(&s.squad_id.0)
                    .is_some_and(|u| u.alive && !u.is_vehicle && u.preloaded_full_sim);
            if is_preloaded {
                observers.push((s.team, s.pos, s.effective_vision_m()));
            }
        }
    }

    let mut injections: Vec<(Team, usize, f32)> = Vec::new();
    for &(obs_team, obs_pos, obs_vision_m) in &observers {
        if let Ok(obs_cell) = world.terrain.geom.world_to_cell(obs_pos) {
            if let Ok(obs_cidx) = world.terrain.idx(obs_cell) {
                injections.push((obs_team, obs_cidx, 2.5));
            }
        }
        let effective_max = obs_vision_m * if world.night { 0.45 } else { 1.0 };
        for (&cidx, &target_pos) in &cell_targets {
            if obs_pos.distance_to(target_pos) > effective_max {
                continue;
            }
            let los = check_los(&world.terrain, obs_pos, target_pos, obs_vision_m, world.night);
            if los.visible {
                let j_dda = if los.dist_m <= obs_vision_m * 0.55 && los.concealment < 0.35 {
                    1.65
                } else {
                    0.75
                };
                injections.push((obs_team, cidx, j_dda));
            }
        }
    }

    for log in tick_logs {
        if log.kind != "fire" {
            continue;
        }
        let Some(actor) = world.units.get(&log.actor_id.0).filter(|u| u.alive) else {
            continue;
        };
        let Ok(actor_cell) = world.terrain.geom.world_to_cell(actor.pos) else {
            continue;
        };
        let Ok(actor_cidx) = world.terrain.idx(actor_cell) else {
            continue;
        };
        for &(obs_team, obs_pos, obs_vision_m) in &observers {
            if obs_team != actor.team && obs_pos.distance_to(actor.pos) <= obs_vision_m * 1.2 {
                injections.push((obs_team, actor_cidx, 0.28));
            }
        }
    }

    for (team, cidx, j) in injections {
        world.inject_team_intel(team, cidx, j);
    }
}
