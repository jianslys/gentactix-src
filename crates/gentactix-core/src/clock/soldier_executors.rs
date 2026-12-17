//! `soldier_executors`: Stage-aligned execution of objective `SoldierInstance`s,
//! `LifeFieldPatch` (`33x33` / `130.0m`) auctions, Stage 6 body-weight cell occupancy,
//! the 4 Universal Kernel Executors, vehicle fire/cook-off, and `SuperiorMandate` auditing.

use crate::cadence::{
    integrate_soldier_motion_keyframes, plan_soldier_tick_cadence, CadenceSegment,
    SoldierCadenceInput, SoldierCadenceState, TICK_WINDOW_MS,
};
use crate::catalog::ItemCatalog;
use crate::clock::ballistics_field::{
    build_direct_cone_field_for_soldier, resolve_and_commit_radial_blast, DirectConeField,
    RadialBlastField,
};
use crate::clock::los_combat::check_los;
use crate::clock::orchestrator::generate_work_points;
use crate::clock::pathfinding::{
    constrain_segment_motion, find_path_world, is_cell_passable, segment_has_obstacle,
};
use crate::math_ops::{
    apply_g_work_consumption, run_deterministic_multi_capacity_auction, AuctionBid,
    AugmentedArcIntegrator, CellCoord, LifeChannel, SchmidtPostureState, WorldPos, ALPHA_SUPP,
    LIFE_FIELD_RADIUS_M,
};
use crate::state::{
    take_inventory_item, try_push_inventory_item, CombatLogEntry, DerivedState, DisciplinaryRecord,
    InventoryItem, MandateCriterion, MandateStatus, PeerInteractKind, PipelineTaskKind, SoldierId,
    SoldierOrder, TickScratch, WorldState, CELL_CAPACITY_MAX_WEIGHT, CELL_WEIGHT_SOLDIER,
    CELL_WEIGHT_VEHICLE, CONTAINER_MAX_GRID_SLOTS, CONTAINER_MAX_LOAD_KG, SOLDIER_MAX_GRID_SLOTS,
    SOLDIER_MAX_LOAD_KG,
};
use crate::step_cache::WorldInstanceKind;
use crate::types::{
    EngineerWorkKind, FireDiscipline, MobilityKind, MoveStance, Team, UnitId, UnitOrder,
    TICK_SECONDS_F32,
};
use rustc_hash::FxHashMap;
use std::collections::BTreeMap;

/// Stage 0: Latches preload zones, releases orphan `locked_by_peer` locks,
/// and captures `t = 0s` soldier prior positions for Time Machine playback.
pub fn stage0_begin_soldiers_and_locks(world: &mut WorldState) -> BTreeMap<u32, WorldPos> {
    world.latch_units_in_preload_zones();

    // Verify every `locked_by_peer` still points to an alive actor actively targeting this peer.
    let valid_locks: BTreeMap<u32, SoldierId> = world
        .soldiers
        .values()
        .filter(|a| a.alive)
        .filter_map(|a| match &a.order {
            SoldierOrder::PeerInteract {
                target_soldier_id: Some(tid),
                ..
            } => Some((tid.0, a.id)),
            _ => None,
        })
        .collect();

    for s in world.soldiers.values_mut() {
        if let Some(actor_sid) = s.locked_by_peer {
            if valid_locks.get(&s.id.0).copied() != Some(actor_sid) {
                s.locked_by_peer = None;
            }
        }
    }

    world
        .soldiers
        .iter()
        .filter(|(_, s)| s.alive)
        .map(|(&sid, s)| (sid, s.pos))
        .collect()
}

/// Stage 1: Audits `SuperiorMandate` criteria objectively without EVER overriding player units.
pub fn stage1_evaluate_superior_mandates(
    world: &mut WorldState,
    tick_logs: &mut Vec<CombatLogEntry>,
) {
    if world.mandates.is_empty() {
        return;
    }
    let mandate_ids: Vec<u64> = world.mandates.keys().copied().collect();
    let mut violations: Vec<(u64, UnitId, String, String)> = Vec::new();

    for mid in mandate_ids {
        let Some(m_snap) = world.mandates.get(&mid).cloned() else {
            continue;
        };
        if m_snap.status != MandateStatus::Pending {
            continue;
        }
        let sq_opt = world.units.get(&m_snap.target_squad_id.0);
        let mut next_status = MandateStatus::Pending;
        let mut breach: Option<(&'static str, String)> = None;

        match &m_snap.criterion {
            MandateCriterion::ReachArea { center, radius_m } => {
                if sq_opt.is_some_and(|u| u.alive && u.pos.distance_to(*center) <= *radius_m) {
                    next_status = MandateStatus::Fulfilled;
                } else if world.tick >= m_snap.deadline_tick {
                    next_status = MandateStatus::Violated;
                    breach = Some((
                        "FAILURE_TO_REACH_OBJECTIVE_ON_TIME",
                        format!(
                            "mandate #{} '{}' missed deadline tick {}",
                            mid, m_snap.title, m_snap.deadline_tick
                        ),
                    ));
                }
            }
            MandateCriterion::HoldAreaNoRetreat { center, radius_m } => {
                if sq_opt.is_some_and(|u| u.alive && u.pos.distance_to(*center) > *radius_m) {
                    next_status = MandateStatus::Violated;
                    breach = Some((
                        "UNAUTHORIZED_RETREAT",
                        format!(
                            "mandate #{} '{}' breached hold perimeter ({:.1}m)",
                            mid, m_snap.title, radius_m
                        ),
                    ));
                } else if world.tick >= m_snap.deadline_tick {
                    next_status = MandateStatus::Fulfilled;
                }
            }
            MandateCriterion::NeutralizeUnit { target_unit_id } => {
                if world
                    .units
                    .get(&target_unit_id.0)
                    .is_none_or(|t| !t.alive)
                {
                    next_status = MandateStatus::Fulfilled;
                } else if world.tick >= m_snap.deadline_tick {
                    next_status = MandateStatus::Violated;
                    breach = Some((
                        "FAILURE_TO_NEUTRALIZE_TARGET",
                        format!(
                            "mandate #{} '{}' failed to neutralize unit {} by tick {}",
                            mid, m_snap.title, target_unit_id.0, m_snap.deadline_tick
                        ),
                    ));
                }
            }
        }

        if next_status != MandateStatus::Pending {
            if let Some(m_mut) = world.mandates.get_mut(&mid) {
                m_mut.status = next_status;
            }
            if let Some((code, summary)) = breach {
                violations.push((mid, m_snap.target_squad_id, code.to_string(), summary));
            }
        }
    }

    for (mid, sq_id, charge_code, summary) in violations {
        let rid = world.alloc_disciplinary_id();
        world.disciplinary_records.push(DisciplinaryRecord {
            record_id: rid,
            mandate_id: mid,
            squad_id: sq_id,
            tick: world.tick,
            charge_code: charge_code.clone(),
            summary: summary.clone(),
        });
        let entry = CombatLogEntry {
            tick: world.tick,
            actor_id: sq_id,
            target_id: None,
            kind: "disciplinary_violation".into(),
            dist_m: 0.0,
            casualties: 0,
            hp_loss: 0.0,
            suppression_add: 0.0,
            ammo_spent: 0,
            message: format!("[{}] {}", charge_code, summary),
        };
        world.combat_logs.push(entry.clone());
        tick_logs.push(entry);
    }
}

/// Stage 2: Advances vehicle hull fires (`burning` -> `ammo_cooked_off` secondary explosion),
/// individual soldier physiology (`SoldierPhysio`), suppression decay, and bleeding (`Corpse` with inventory).
pub fn stage2_evolve_vehicles_and_soldiers(
    world: &mut WorldState,
    tick_logs: &mut Vec<CombatLogEntry>,
) -> u16 {
    let mut total_casualties = 0u16;
    let mut mutated = false;

    // Mirror any external test mutations on non-preloaded `UnitRecord.soldiers` into `world.soldiers`
    for u in world.units.values() {
        if !u.alive || u.is_vehicle || u.preloaded_full_sim {
            continue;
        }
        for rec in &u.soldiers {
            if let Some(s) = world.soldiers.values_mut().find(|s| {
                s.squad_id == u.id
                    && s.dismounted_from_vehicle.is_none()
                    && s.slot_in_squad == rec.soldier_id
            }) {
                s.alive = rec.alive;
                s.hp = rec.hp;
                s.max_hp = rec.max_hp;
                s.regions = rec.regions.clone();
                s.bleeding_loss = rec.bleeding_loss;
                s.bleed_rate_per_tick = rec.bleed_rate_per_tick;
                s.suppression = rec.suppression;
            }
        }
    }

    // 1. Tick vehicle burning & collect secondary cook-off blasts
    let mut cookoffs: Vec<(UnitId, WorldPos, String)> = Vec::new();
    for u in world.units.values_mut() {
        if !u.alive || !u.is_vehicle {
            continue;
        }
        let mut hp = u.hp;
        let max_hp = u.max_hp;
        let seed = world.clock_seconds ^ ((u.id.0 as u64) << 17);
        let cooked = u
            .vehicle_damage
            .as_mut()
            .is_some_and(|vd| vd.tick_burning_16s(&mut hp, max_hp, seed));
        if (hp - u.hp).abs() > 1e-4 || cooked {
            u.hp = hp;
            u.recompute_damage_aggregates();
            mutated = true;
        }
        if cooked {
            cookoffs.push((u.id, u.pos, u.callsign.clone()));
        }
    }

    for (vid, vpos, vname) in cookoffs {
        let burst_z = world.terrain.elevation_at(vpos).unwrap_or(0.0) + 1.2;
        let blast_tot = resolve_and_commit_radial_blast(
            world,
            world.tick,
            &RadialBlastField {
                source_id: vid,
                center: vpos,
                burst_z,
                radius_m: 24.0, // shock_r = 54.0m
                peak_kpa: 165.0,
                fragments_total: 140,
                frag_armor_pen_mm: 24.0,
                frag_damage: 14.0,
                crater_depth_m: 1.6,
                det_seed: world.clock_seconds ^ (vid.0 as u64),
            },
        );
        total_casualties = total_casualties.saturating_add(blast_tot.casualties);
        let entry = CombatLogEntry {
            tick: world.tick,
            actor_id: vid,
            target_id: blast_tot.primary_target_id,
            kind: "ammo_cook_off".into(),
            dist_m: blast_tot.primary_dist_m,
            casualties: blast_tot.casualties,
            hp_loss: blast_tot.hp_loss,
            suppression_add: blast_tot.suppression_add,
            ammo_spent: 0,
            message: format!("{vname} suffered catastrophic ammunition cook-off!"),
        };
        world.combat_logs.push(entry.clone());
        tick_logs.push(entry);
        mutated = true;
    }

    // 2. Tick unit-level suppression/posture for vehicles & non-preloaded squads
    let enforce_posture = world.ruleset.enforce_suppression_posture;
    let enable_life = world.ruleset.enable_life_field;
    for unit in world.units.values_mut() {
        if !unit.alive {
            continue;
        }
        if unit.suppression > 0.0 {
            unit.suppression *= ALPHA_SUPP;
            if unit.suppression < 1e-4 {
                unit.suppression = 0.0;
            }
        }
        let prev_posture = unit.posture;
        unit.posture = if enforce_posture {
            unit.posture.transition(unit.suppression)
        } else {
            SchmidtPostureState::Active
        };
        if unit.posture != prev_posture {
            mutated = true;
        }
    }

    // 3. Tick individual soldiers (physiology + bleeding + corpse inventory transfer)
    let preloaded_map: BTreeMap<u32, bool> = world
        .units
        .iter()
        .map(|(&uid, u)| (uid, u.preloaded_full_sim))
        .collect();
    let mut bleed_corpses: Vec<(UnitId, Team, WorldPos, String, Vec<InventoryItem>)> = Vec::new();
    let mut squad_bleed_counts: BTreeMap<UnitId, u16> = BTreeMap::new();

    for s in world.soldiers.values_mut() {
        if !s.alive {
            continue;
        }
        let is_preloaded = s.dismounted_from_vehicle.is_some()
            || preloaded_map.get(&s.squad_id.0).copied().unwrap_or(false);

        if is_preloaded {
            if enable_life {
                let busy = matches!(
                    s.order,
                    SoldierOrder::Move { .. }
                        | SoldierOrder::CollaborativePipeline { .. }
                        | SoldierOrder::MaintainVehicle { .. }
                        | SoldierOrder::CourierRun { .. }
                );
                s.physio.tick_16s(busy);
            }
            if s.suppression > 0.0 {
                s.suppression *= ALPHA_SUPP;
                if s.suppression < 1e-4 {
                    s.suppression = 0.0;
                }
            }
            s.posture = if enforce_posture {
                s.posture.transition(s.suppression)
            } else {
                SchmidtPostureState::Active
            };
        }

        if s.bleed_rate_per_tick > 0.0 {
            let mut rec = s.to_soldier_record();
            let died = rec.tick_bleeding_16s();
            s.alive = rec.alive;
            s.hp = rec.hp;
            s.bleeding_loss = rec.bleeding_loss;
            s.bleed_rate_per_tick = rec.bleed_rate_per_tick;
            mutated = true;
            if died {
                s.pending_action = None;
                s.locked_by_peer = None;
                s.on_sentry_duty = false;
                let inv = std::mem::take(&mut s.inventory);
                bleed_corpses.push((
                    s.squad_id,
                    s.team,
                    s.pos,
                    format!("corpse_bleed_{}_{}", world.tick, s.callsign),
                    inv,
                ));
                *squad_bleed_counts.entry(s.squad_id).or_insert(0) += 1;
                total_casualties = total_casualties.saturating_add(1);
            }
        }
    }

    for (uid, team, pos, label, inv) in bleed_corpses {
        let _ = world.create_world_instance_with_inventory(
            WorldInstanceKind::Corpse,
            team,
            Some(uid),
            pos,
            label,
            inv,
        );
    }

    // Sync aggregates onto all squads
    let all_inf_uids: Vec<(UnitId, bool)> = world
        .units
        .values()
        .filter(|u| !u.is_vehicle)
        .map(|u| (u.id, u.preloaded_full_sim))
        .collect();
    for (uid, _preloaded) in all_inf_uids {
        world.sync_unit_from_soldiers(uid, false);
    }

    for (uid, deaths) in squad_bleed_counts {
        let cname = world
            .units
            .get(&uid.0)
            .map(|u| u.callsign.clone())
            .unwrap_or_else(|| format!("Unit-{}", uid.0));
        let entry = CombatLogEntry {
            tick: world.tick,
            actor_id: uid,
            target_id: Some(uid),
            kind: "bleed_out".into(),
            dist_m: 0.0,
            casualties: deaths,
            hp_loss: 0.0,
            suppression_add: 0.0,
            ammo_spent: 0,
            message: format!("{cname} lost {deaths} soldier(s) to exsanguination"),
        };
        world.combat_logs.push(entry.clone());
        tick_logs.push(entry);
        mutated = true;
    }

    if mutated {
        world.unit_revision = world.unit_revision.wrapping_add(1);
    }
    total_casualties
}

/// Stage 4: Propagates tactical squad orders onto subordinate preloaded soldiers,
/// enforces `130.0m` `l_field_id` boundary pullback (exempting `CourierRun`),
/// preempts non-critical camp dwells under combat alert, and runs deterministic `LifeFieldPatch` auctions.
pub fn stage4_arbitrate_life_fields_and_squad_orders(
    world: &mut WorldState,
    derived: &DerivedState,
    scratch: &TickScratch,
) {
    for patch in world.life_fields.values_mut() {
        patch.reset_transient_occupancy();
    }

    // Precompute active squad orders & combat alerts for preloaded squads
    let mut squad_orders: BTreeMap<u32, (UnitOrder, MobilityKind, WorldPos, f32, u16, bool)> =
        BTreeMap::new();
    for (&uid, u) in &world.units {
        if !u.alive || u.is_vehicle || !u.preloaded_full_sim {
            continue;
        }
        let ord = scratch
            .intents
            .get(&uid)
            .map(|c| c.order.clone())
            .unwrap_or_else(|| u.order.clone());
        let cell_threat = world
            .terrain
            .geom
            .world_to_cell(u.pos)
            .ok()
            .and_then(|c| world.terrain.idx(c).ok())
            .and_then(|idx| {
                u.team
                    .index()
                    .and_then(|ti| derived.team_i_field_threat[ti].get(idx).copied())
            })
            .unwrap_or(0.0);
        let combat_order = matches!(ord, UnitOrder::AttackPos { .. } | UnitOrder::AttackUnit { .. });
        let alert = combat_order || u.suppression > 0.45 || cell_threat > 0.35;
        squad_orders.insert(uid, (ord, u.mobility, u.pos, u.facing_deg, u.max_men, alert));
    }

    // First pass over preloaded soldiers: combat preemption, squad order propagation, and existing dwell accounting
    let sids: Vec<u32> = world.soldiers.keys().copied().collect();
    for sid in &sids {
        let Some(s_snap) = world.soldiers.get(sid).cloned() else {
            continue;
        };
        if !s_snap.alive {
            continue;
        }
        let Some((sq_ord, mobility, sq_pos, sq_facing, sq_max_men, sq_alert)) =
            squad_orders.get(&s_snap.squad_id.0).cloned()
        else {
            continue;
        };

        let s_cell_threat = world
            .terrain
            .geom
            .world_to_cell(s_snap.pos)
            .ok()
            .and_then(|c| world.terrain.idx(c).ok())
            .and_then(|idx| {
                s_snap
                    .team
                    .index()
                    .and_then(|ti| derived.team_i_field_threat[ti].get(idx).copied())
            })
            .unwrap_or(0.0);
        let under_alert = sq_alert || s_snap.suppression > 0.45 || s_cell_threat > 0.35;

        // 1. Preempt non-critical Life dwells under combat alert!
        if under_alert {
            if let SoldierOrder::DwellLifeSlot { channel, .. } = s_snap.order {
                let keep = channel == LifeChannel::Medic
                    || (channel == LifeChannel::Latrine && s_snap.physio.bowel >= 0.92);
                if !keep {
                    if let Some(s_mut) = world.soldiers.get_mut(sid) {
                        s_mut.order = SoldierOrder::Idle;
                        s_mut.on_sentry_duty = false;
                        s_mut.direct_player_order = false;
                    }
                }
            }
        }

        // Re-read current order after potential preemption
        let cur = world.soldiers.get(sid).cloned().unwrap();
        if cur.locked_by_peer.is_some() {
            continue;
        }

        // Record existing DwellLifeSlot occupancy in LifeFieldPatch
        if let SoldierOrder::DwellLifeSlot {
            channel,
            target_cell,
            ..
        } = cur.order
        {
            if let Some(patch) = world.life_fields.get_mut(&cur.l_field_id) {
                let dr = target_cell.r - patch.center_cell.r;
                let dc = target_cell.c - patch.center_cell.c;
                if let Some(skey) = crate::math_ops::LifeFieldPatch::slot_key(dr, dc, channel) {
                    if let Some(slot) = patch.slots.get_mut(&skey) {
                        let on_site = world
                            .terrain
                            .geom
                            .cell_center_m(target_cell)
                            .is_ok_and(|c| cur.pos.distance_to(c) <= 4.5);
                        if on_site {
                            slot.actual_on_site = slot.actual_on_site.saturating_add(1);
                        } else {
                            slot.committed_en_route = slot.committed_en_route.saturating_add(1);
                        }
                    }
                }
            }
            continue;
        }

        // Exempt explicit direct player single-soldier orders & special executors from squad overwrite
        if cur.direct_player_order
            || matches!(
                cur.order,
                SoldierOrder::PeerInteract { .. }
                    | SoldierOrder::CollaborativePipeline { .. }
                    | SoldierOrder::MaintainVehicle { .. }
                    | SoldierOrder::CourierRun { .. }
            )
        {
            continue;
        }

        // 2. Propagate tactical squad order onto subordinate soldier
        match &sq_ord {
            UnitOrder::Move { waypoints, stance } => {
                if let Some(&wp0) = waypoints.first() {
                    let hdg = if sq_pos.distance_to(wp0) > 1.0 {
                        (wp0.y - sq_pos.y).atan2(wp0.x - sq_pos.x).to_degrees()
                    } else {
                        sq_facing
                    };
                    let form_tgt = crate::state::world::formation_offset_pos(
                        &world.terrain,
                        mobility,
                        wp0,
                        hdg,
                        cur.slot_in_squad,
                        sq_max_men,
                    );
                    if let Some(s_mut) = world.soldiers.get_mut(sid) {
                        s_mut.order = SoldierOrder::Move {
                            waypoints: vec![form_tgt],
                            stance: *stance,
                        };
                    }
                    continue;
                }
            }
            UnitOrder::AttackPos { target, fire_mode } => {
                if let Some(s_mut) = world.soldiers.get_mut(sid) {
                    s_mut.order = SoldierOrder::AttackPos {
                        target: *target,
                        fire_mode: *fire_mode,
                    };
                }
                continue;
            }
            UnitOrder::AttackUnit {
                target,
                chase,
                fire_mode,
            } => {
                if let Some(enemy) = world.units.get(&target.0).filter(|e| e.alive) {
                    let epos = enemy.pos;
                    let los = check_los(
                        &world.terrain,
                        cur.pos,
                        epos,
                        cur.effective_vision_m(),
                        world.night,
                    );
                    if *chase && (cur.pos.distance_to(epos) > cur.vision_m * 0.60 || !los.visible) {
                        let form_tgt = crate::state::world::formation_offset_pos(
                            &world.terrain,
                            mobility,
                            epos,
                            sq_facing,
                            cur.slot_in_squad,
                            sq_max_men,
                        );
                        if let Some(s_mut) = world.soldiers.get_mut(sid) {
                            s_mut.order = SoldierOrder::Move {
                                waypoints: vec![form_tgt],
                                stance: MoveStance::Normal,
                            };
                        }
                    } else if let Some(s_mut) = world.soldiers.get_mut(sid) {
                        s_mut.order = SoldierOrder::AttackPos {
                            target: epos,
                            fire_mode: *fire_mode,
                        };
                    }
                    continue;
                }
            }
            UnitOrder::Hold => {
                // Clear stale squad-propagated AttackPos if squad returned to Hold
                if matches!(cur.order, SoldierOrder::AttackPos { .. }) {
                    if let Some(s_mut) = world.soldiers.get_mut(sid) {
                        s_mut.order = SoldierOrder::Idle;
                    }
                }
            }
            _ => {}
        }

        // 3. Enforce 130.0m Life-field boundary pullback for idle drifted soldiers
        let cur2 = world.soldiers.get(sid).cloned().unwrap();
        if matches!(cur2.order, SoldierOrder::Idle) {
            if let Some(patch) = world.life_fields.get(&cur2.l_field_id) {
                if let Some(pull_tgt) = patch.boundary_pullback_target(cur2.pos) {
                    if let Some(s_mut) = world.soldiers.get_mut(sid) {
                        s_mut.order = SoldierOrder::Move {
                            waypoints: vec![pull_tgt],
                            stance: MoveStance::Normal,
                        };
                    }
                }
            }
        }
    }

    // 4. Deterministic Multi-Capacity LifeFieldPatch Auction (when enable_life_field == true)
    if !world.ruleset.enable_life_field {
        return;
    }

    let mut bids: Vec<AuctionBid> = Vec::new();
    let mut capacities: FxHashMap<usize, usize> = FxHashMap::default();
    let mut slot_lookup: BTreeMap<usize, (u32, u32, LifeChannel)> = BTreeMap::new();

    for sid in &sids {
        let Some(s) = world.soldiers.get(sid) else {
            continue;
        };
        if !s.alive || s.locked_by_peer.is_some() || !matches!(s.order, SoldierOrder::Idle) {
            continue;
        }
        let Some((_, _, _, _, _, sq_alert)) = squad_orders.get(&s.squad_id.0) else {
            continue;
        };
        let under_alert = *sq_alert || s.suppression > 0.45;
        let wounded = s.bleed_rate_per_tick > 0.01
            || s.hp < s.max_hp * 0.75
            || s.regions.iter().any(|r| r.integrity < 0.70);
        if let Some(patch) = world.life_fields.get(&s.l_field_id) {
            patch.append_auction_bids_for_soldier(
                s.id.0,
                s.pos,
                &s.physio,
                wounded,
                under_alert,
                &world.terrain.geom,
                &mut bids,
                &mut capacities,
                &mut slot_lookup,
            );
        }
    }

    if bids.is_empty() {
        return;
    }

    let winners = run_deterministic_multi_capacity_auction(bids, &capacities);
    for (winner_sid, synth_key) in winners {
        let Some(&(lid, skey, ch)) = slot_lookup.get(&synth_key) else {
            continue;
        };
        let mut target_cell = None;
        if let Some(patch) = world.life_fields.get_mut(&lid) {
            if let Some(slot) = patch.slots.get_mut(&skey) {
                slot.committed_en_route = slot.committed_en_route.saturating_add(1);
                target_cell = Some(slot.cell);
            }
        }
        if let (Some(cell), Some(s_mut)) = (target_cell, world.soldiers.get_mut(&winner_sid)) {
            s_mut.order = SoldierOrder::DwellLifeSlot {
                channel: ch,
                target_cell: cell,
                remain_ticks: ch.default_dwell_ticks(),
            };
        }
    }
}

#[derive(Debug, Clone)]
pub struct SoldierMotionCommit {
    pub soldier_id: u32,
    pub from: WorldPos,
    pub to: WorldPos,
    pub waypoints: Vec<WorldPos>,
    pub exact_keyframes: Vec<(u32, [f32; 2])>,
    pub dragged_peer: Option<u32>,
    pub cadence_state: SoldierCadenceState,
    pub cadence_segments: Vec<CadenceSegment>,
    pub move_start_ms: u32,
}

/// Computes initial Stage 6 cell weight map across the entire world:
/// - Vehicle = `6` (`CELL_WEIGHT_VEHICLE`),
/// - Non-preloaded macro squad = `6` (preserves legacy `2 squads/cell` = `12` cap!),
/// - Preloaded `SoldierInstance` (or dismounted crewman) = `1` (`CELL_WEIGHT_SOLDIER`),
/// - Max capacity per `8.0m` cell = `12` (`CELL_CAPACITY_MAX_WEIGHT`).
pub fn build_cell_weight_map(world: &WorldState) -> BTreeMap<(i32, i32), u16> {
    let mut map: BTreeMap<(i32, i32), u16> = BTreeMap::new();
    for u in world.units.values() {
        if !u.alive {
            continue;
        }
        if u.is_vehicle || !u.preloaded_full_sim {
            if let Ok(c) = world.terrain.geom.world_to_cell(u.pos) {
                let entry = map.entry((c.r, c.c)).or_insert(0);
                *entry = entry.saturating_add(CELL_WEIGHT_VEHICLE);
            }
        }
    }
    for s in world.soldiers.values() {
        if !s.alive {
            continue;
        }
        let active_body = s.dismounted_from_vehicle.is_some()
            || world
                .units
                .get(&s.squad_id.0)
                .is_some_and(|u| u.alive && !u.is_vehicle && u.preloaded_full_sim);
        if active_body {
            if let Ok(c) = world.terrain.geom.world_to_cell(s.pos) {
                let entry = map.entry((c.r, c.c)).or_insert(0);
                *entry = entry.saturating_add(CELL_WEIGHT_SOLDIER);
            }
        }
    }
    map
}

/// Stage 5 & 6 for preloaded `SoldierInstance`s: proposes A* trajectories and constrains them
/// against terrain passability and `CELL_CAPACITY_MAX_WEIGHT` (`12` weight units per 8m cell).
pub fn propose_and_constrain_soldier_motions(
    world: &WorldState,
    catalog: &ItemCatalog,
    cell_weights: &mut BTreeMap<(i32, i32), u16>,
) -> Vec<SoldierMotionCommit> {
    let mut out = Vec::new();
    let sids: Vec<u32> = world.soldiers.keys().copied().collect();

    for sid in sids {
        let Some(s) = world.soldiers.get(&sid) else {
            continue;
        };
        if !s.alive || s.locked_by_peer.is_some() {
            continue;
        }
        let active_body = s.dismounted_from_vehicle.is_some()
            || world
                .units
                .get(&s.squad_id.0)
                .is_some_and(|u| u.alive && !u.is_vehicle && u.preloaded_full_sim);
        if !active_body {
            continue;
        }

        let mut dragged_peer: Option<u32> = None;
        let mut speed_scale = 1.0f32;
        let goal_opt: Option<(WorldPos, f32)> = match &s.order {
            SoldierOrder::Move { waypoints, stance } => {
                waypoints.first().copied().map(|wp| (wp, stance.speed_mult()))
            }
            SoldierOrder::DwellLifeSlot { target_cell, .. } => world
                .terrain
                .geom
                .cell_center_m(*target_cell)
                .ok()
                .filter(|&c| s.pos.distance_to(c) > 1.2)
                .map(|c| (c, 1.0)),
            SoldierOrder::PeerInteract {
                sub,
                target_soldier_id,
                ..
            } => match sub {
                PeerInteractKind::DragCasualty { shelter_pos } => {
                    if let Some(tid) = target_soldier_id {
                        if let Some(peer) = world.soldiers.get(&tid.0).filter(|p| p.alive) {
                            if s.pos.distance_to(peer.pos) > 1.4 {
                                Some((peer.pos, 1.0))
                            } else if s.pos.distance_to(*shelter_pos) > 1.5 {
                                dragged_peer = Some(tid.0);
                                speed_scale = 0.40;
                                Some((*shelter_pos, 1.0))
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    }
                }
                PeerInteractKind::RecoverCorpse { corpse_instance_id } => world
                    .world_instances
                    .get(corpse_instance_id)
                    .filter(|inst| inst.active)
                    .map(|inst| inst.pos)
                    .filter(|&p| s.pos.distance_to(p) > 1.2)
                    .map(|p| (p, 1.0)),
                _ => target_soldier_id
                    .and_then(|tid| world.soldiers.get(&tid.0))
                    .filter(|p| p.alive && s.pos.distance_to(p.pos) > 0.9)
                    .map(|p| {
                        let dx = s.pos.x - p.pos.x;
                        let dy = s.pos.y - p.pos.y;
                        let d = (dx * dx + dy * dy).sqrt().max(0.01);
                        (
                            WorldPos::new(p.pos.x + (dx / d) * 0.75, p.pos.y + (dy / d) * 0.75),
                            1.0,
                        )
                    }),
            },
            SoldierOrder::CollaborativePipeline {
                sub,
                is_source_anchor,
                outbound_loaded,
                src_pos,
                dst_pos,
                ..
            } => match sub {
                PipelineTaskKind::CooperativeFortify { work, waypoints } => {
                    let pts = generate_work_points(*work, waypoints);
                    pts.first()
                        .copied()
                        .filter(|&p| s.pos.distance_to(p) > 2.0)
                        .map(|p| (p, 1.0))
                }
                _ => {
                    let tgt = if *is_source_anchor || !*outbound_loaded {
                        *src_pos
                    } else {
                        *dst_pos
                    };
                    (s.pos.distance_to(tgt) > 1.5).then_some((tgt, 1.0))
                }
            },
            SoldierOrder::MaintainVehicle {
                vehicle_id,
                slot_offset,
                ..
            } => world
                .units
                .get(&vehicle_id.0)
                .filter(|v| v.alive)
                .and_then(|v| {
                    let rad = v.facing_deg.to_radians();
                    let fwd = [rad.cos(), rad.sin()];
                    let right = [-fwd[1], fwd[0]];
                    let hull_pt = WorldPos::new(
                        v.pos.x + fwd[0] * slot_offset[0] + right[0] * slot_offset[1],
                        v.pos.y + fwd[1] * slot_offset[0] + right[1] * slot_offset[1],
                    );
                    (s.pos.distance_to(hull_pt) > 1.4).then_some((hull_pt, 1.0))
                }),
            SoldierOrder::CourierRun {
                target_squad_id,
                pickup_corpse_id,
                returning_home,
                ..
            } => {
                if let Some(cid) = pickup_corpse_id {
                    world
                        .world_instances
                        .get(cid)
                        .filter(|i| i.active)
                        .map(|i| (i.pos, MoveStance::Fast.speed_mult()))
                } else if !*returning_home {
                    world
                        .units
                        .get(&target_squad_id.0)
                        .filter(|u| u.alive)
                        .map(|u| (u.pos, MoveStance::Fast.speed_mult()))
                } else {
                    world
                        .units
                        .get(&s.squad_id.0)
                        .filter(|u| u.alive)
                        .map(|u| (u.pos, 1.0))
                }
            }
            _ => None,
        };

        let move_stance = match &s.order {
            SoldierOrder::Move { stance, .. } => *stance,
            SoldierOrder::CourierRun { returning_home, .. } => {
                if *returning_home {
                    MoveStance::Normal
                } else {
                    MoveStance::Fast
                }
            }
            _ => MoveStance::Normal,
        };
        let (load_kg, _) = crate::state::compute_inventory_load(&s.inventory, Some(catalog));
        let mut next_cadence = s.cadence.clone();
        let wants_move_intent = goal_opt.is_some();
        let cadence_plan = plan_soldier_tick_cadence(
            &mut next_cadence,
            &SoldierCadenceInput {
                alive: s.alive,
                posture: s.posture,
                suppression: s.suppression,
                regions: &s.regions,
                load_kg,
                weapon_id: &s.weapon_id,
                order: &s.order,
                wants_move: wants_move_intent,
                move_stance,
                base_move_speed_mps: s.effective_speed_mps(Some(catalog)),
            },
        );

        let Some((goal, stance_mult)) = goal_opt else {
            out.push(SoldierMotionCommit {
                soldier_id: sid,
                from: s.pos,
                to: s.pos,
                waypoints: Vec::new(),
                exact_keyframes: vec![(0, [s.pos.x, s.pos.y]), (TICK_WINDOW_MS, [s.pos.x, s.pos.y])],
                dragged_peer: None,
                cadence_state: next_cadence,
                cadence_segments: cadence_plan.segments,
                move_start_ms: TICK_WINDOW_MS,
            });
            continue;
        };
        if cadence_plan.move_duration_ms == 0 {
            out.push(SoldierMotionCommit {
                soldier_id: sid,
                from: s.pos,
                to: s.pos,
                waypoints: Vec::new(),
                exact_keyframes: vec![(0, [s.pos.x, s.pos.y]), (TICK_WINDOW_MS, [s.pos.x, s.pos.y])],
                dragged_peer: None,
                cadence_state: next_cadence,
                cadence_segments: cadence_plan.segments,
                move_start_ms: TICK_WINDOW_MS,
            });
            continue;
        }
        let Ok(cur_cell) = world.terrain.geom.world_to_cell(s.pos) else {
            continue;
        };
        let Ok(cidx) = world.terrain.idx(cur_cell) else {
            continue;
        };
        let terrain_cost = if is_cell_passable(&world.terrain, MobilityKind::Foot, cur_cell) {
            world.terrain.kind[cidx]
                .move_cost(MobilityKind::Foot)
                .unwrap_or(1.0)
        } else {
            1.0
        };
        let supp_mult = if world.ruleset.enforce_suppression_posture {
            match s.posture {
                SchmidtPostureState::Active => (1.0 - 0.5 * s.suppression.clamp(0.0, 1.0)).max(0.25),
                SchmidtPostureState::Pinned => 0.45,
                SchmidtPostureState::Prone => 0.25,
            }
        } else {
            1.0
        };
        let eff_stance_mult = if cadence_plan.sprint_locked && move_stance == MoveStance::Fast {
            stance_mult.min(1.0)
        } else {
            stance_mult
        };
        let eff_speed = (s.effective_speed_mps(Some(catalog))
            * eff_stance_mult
            * supp_mult
            * speed_scale)
            / terrain_cost.max(0.5);
        if eff_speed <= 0.01 {
            out.push(SoldierMotionCommit {
                soldier_id: sid,
                from: s.pos,
                to: s.pos,
                waypoints: Vec::new(),
                exact_keyframes: vec![(0, [s.pos.x, s.pos.y]), (TICK_WINDOW_MS, [s.pos.x, s.pos.y])],
                dragged_peer: None,
                cadence_state: next_cadence,
                cadence_segments: cadence_plan.segments,
                move_start_ms: TICK_WINDOW_MS,
            });
            continue;
        }
        let active_move_sec = (cadence_plan.move_duration_ms as f32 / 1000.0).min(TICK_SECONDS_F32);
        let step_dist = eff_speed * active_move_sec;

        let mut mid_wpts = Vec::new();
        let raw_to = if segment_has_obstacle(&world.terrain, MobilityKind::Foot, s.pos, goal) {
            if let Some(path) = find_path_world(&world.terrain, MobilityKind::Foot, s.pos, goal, 6_000)
            {
                let mut cursor = s.pos;
                let mut rem = step_dist;
                let mut end_pos = s.pos;
                for wp in path {
                    if cursor.distance_to(wp) <= 0.4 {
                        continue;
                    }
                    let seg = cursor.distance_to(wp);
                    if rem <= seg {
                        let f = (rem / seg).clamp(0.0, 1.0);
                        end_pos = WorldPos::new(
                            cursor.x + (wp.x - cursor.x) * f,
                            cursor.y + (wp.y - cursor.y) * f,
                        );
                        break;
                    } else {
                        mid_wpts.push(wp);
                        cursor = wp;
                        end_pos = wp;
                        rem -= seg;
                    }
                }
                end_pos
            } else {
                continue;
            }
        } else {
            let d = s.pos.distance_to(goal);
            if d <= step_dist || d <= 1e-4 {
                goal
            } else {
                let f = step_dist / d;
                WorldPos::new(s.pos.x + (goal.x - s.pos.x) * f, s.pos.y + (goal.y - s.pos.y) * f)
            }
        };

        let mut safe_to = constrain_segment_motion(&world.terrain, MobilityKind::Foot, s.pos, raw_to);
        let move_weight = if dragged_peer.is_some() {
            CELL_WEIGHT_SOLDIER * 2
        } else {
            CELL_WEIGHT_SOLDIER
        };
        if let (Ok(c_from), Ok(c_to)) = (
            world.terrain.geom.world_to_cell(s.pos),
            world.terrain.geom.world_to_cell(safe_to),
        ) {
            if c_to != c_from {
                let cur_w = cell_weights.get(&(c_to.r, c_to.c)).copied().unwrap_or(0);
                if cur_w.saturating_add(move_weight) > CELL_CAPACITY_MAX_WEIGHT {
                    safe_to = s.pos;
                    mid_wpts.clear();
                } else {
                    if let Some(w_from) = cell_weights.get_mut(&(c_from.r, c_from.c)) {
                        *w_from = w_from.saturating_sub(move_weight);
                    }
                    *cell_weights.entry((c_to.r, c_to.c)).or_insert(0) += move_weight;
                }
            }
        }

        let exact_keyframes = integrate_soldier_motion_keyframes(
            s.pos,
            &mid_wpts,
            safe_to,
            eff_speed,
            cadence_plan.move_start_ms,
            TICK_WINDOW_MS,
            7.2,
            11.5,
        );

        out.push(SoldierMotionCommit {
            soldier_id: sid,
            from: s.pos,
            to: safe_to,
            waypoints: mid_wpts,
            exact_keyframes,
            dragged_peer,
            cadence_state: next_cadence,
            cadence_segments: cadence_plan.segments,
            move_start_ms: cadence_plan.move_start_ms,
        });
    }
    out
}

/// Stage 7: Commits constrained soldier positions (SOLE POSITION WRITE POINT for `SoldierInstance`s).
pub fn stage7_commit_soldier_motions(
    world: &mut WorldState,
    commits: &[SoldierMotionCommit],
    pending_mines: &mut Vec<(UnitId, CellCoord)>,
) -> usize {
    let mut moved = 0usize;
    for m in commits {
        if let Some(s) = world.soldiers.get_mut(&m.soldier_id) {
            let sq_id = s.squad_id;
            s.cadence = m.cadence_state.clone();
            if m.to.distance_to(s.pos) > 1e-3 {
                s.facing_deg = (m.to.y - s.pos.y).atan2(m.to.x - s.pos.x).to_degrees();
                s.pos = m.to;
                moved += 1;
                if let Ok(c) = world.terrain.geom.world_to_cell(m.to) {
                    if let Ok(idx) = world.terrain.idx(c) {
                        if world.terrain.mine_density.get(idx).copied().unwrap_or(0.0) > 0.05 {
                            pending_mines.push((sq_id, c));
                        }
                    }
                }
            }
            if let SoldierOrder::Move { waypoints, .. } = &mut s.order {
                while let Some(&wp) = waypoints.first() {
                    if s.pos.distance_to(wp) <= 2.2 {
                        waypoints.remove(0);
                    } else {
                        break;
                    }
                }
                if waypoints.is_empty() {
                    s.order = SoldierOrder::Idle;
                    s.direct_player_order = false;
                }
            }
        }
        if let Some(peer_sid) = m.dragged_peer {
            if let Some(peer) = world.soldiers.get_mut(&peer_sid) {
                peer.locked_by_peer = Some(SoldierId(m.soldier_id));
                peer.pos = WorldPos::new(m.to.x - 0.55, m.to.y);
            }
        }
    }

    // Advance squad-level waypoints for preloaded squads once their centroid arrives,
    // and sync non-preloaded soldier formation offsets around moved macro squads.
    world.sync_all_preloaded_units(true);
    for u in world.units.values_mut() {
        if u.alive && !u.is_vehicle && u.preloaded_full_sim {
            if let UnitOrder::Move { waypoints, .. } = &mut u.order {
                while let Some(&wp) = waypoints.first() {
                    if u.pos.distance_to(wp) <= 6.5 {
                        waypoints.remove(0);
                    } else {
                        break;
                    }
                }
                if waypoints.is_empty() {
                    u.order = UnitOrder::Hold;
                }
            }
        }
    }
    world.sync_non_preloaded_soldiers_from_units();
    if moved > 0 {
        world.unit_revision = world.unit_revision.wrapping_add(1);
    }
    moved
}

/// Stage 8 & 9 helper: builds personal `DirectConeField` fire jobs for combat-ready preloaded soldiers.
pub fn collect_preloaded_soldier_fire_jobs(
    world: &mut WorldState,
    derived: &DerivedState,
    catalog: &ItemCatalog,
    fire_jobs: &mut Vec<(DirectConeField, bool, f32, f32)>,
) {
    let sids: Vec<u32> = world.soldiers.keys().copied().collect();
    for sid in sids {
        let Some(s) = world.soldiers.get(&sid).cloned() else {
            continue;
        };
        if !s.alive || s.locked_by_peer.is_some() {
            continue;
        }
        let Some(sq) = world
            .units
            .get(&s.squad_id.0)
            .filter(|u| u.alive && !u.is_vehicle && u.preloaded_full_sim)
            .cloned()
        else {
            continue;
        };

        // Soldiers busy in non-sentry dwell, peer interact, pipeline carrying, or vehicle maintenance hold fire
        let can_shoot = match &s.order {
            SoldierOrder::Idle
            | SoldierOrder::Move { .. }
            | SoldierOrder::AttackPos { .. }
            | SoldierOrder::CourierRun { .. } => true,
            SoldierOrder::DwellLifeSlot { channel, .. } => *channel == LifeChannel::Sentry,
            SoldierOrder::PeerInteract { .. }
            | SoldierOrder::CollaborativePipeline { .. }
            | SoldierOrder::MaintainVehicle { .. } => false,
        };
        if !can_shoot || sq.fire_discipline == FireDiscipline::HoldFire {
            continue;
        }

        let (aim_opt, disc) = match &s.order {
            SoldierOrder::AttackPos { target, fire_mode } => (Some(*target), *fire_mode),
            _ => (
                select_soldier_fire_aim(world, derived, &s),
                sq.fire_discipline,
            ),
        };
        let Some(aim_pos) = aim_opt else {
            continue;
        };
        let eid = world.alloc_event_id();
        if let Some(job) = build_direct_cone_field_for_soldier(
            &world.terrain,
            catalog,
            &s,
            disc,
            aim_pos,
            world.clock_seconds,
            eid,
            world.ruleset.enforce_ammo_consumption,
            world.ruleset.enforce_suppression_posture,
        ) {
            fire_jobs.push(job);
        }
    }
}

fn select_soldier_fire_aim(
    world: &WorldState,
    derived: &DerivedState,
    s: & crate::state::SoldierInstance,
) -> Option<WorldPos> {
    let vis = s.effective_vision_m();
    let mut best: Option<(f32, u32, WorldPos)> = None;

    for tid in derived.query_soldiers_in_radius(world, s.pos, vis) {
        let Some(es) = world.soldiers.get(&tid.0) else {
            continue;
        };
        if !es.alive || !es.team.is_hostile_to(s.team) {
            continue;
        }
        let los = check_los(&world.terrain, s.pos, es.pos, vis, world.night);
        if !los.visible {
            continue;
        }
        if best.is_none_or(|(bd, bid, _)| {
            los.dist_m < bd - 1e-3 || ((los.dist_m - bd).abs() <= 1e-3 && tid.0 < bid)
        }) {
            best = Some((los.dist_m, tid.0, es.pos));
        }
    }

    for uid in derived.query_units_in_radius(world, s.pos, vis) {
        let Some(eu) = world.units.get(&uid.0) else {
            continue;
        };
        if !eu.alive
            || (!eu.is_vehicle && eu.preloaded_full_sim)
            || !eu.team.is_hostile_to(s.team)
        {
            continue;
        }
        let los = check_los(&world.terrain, s.pos, eu.pos, vis, world.night);
        if !los.visible {
            continue;
        }
        if best.is_none_or(|(bd, _, _)| los.dist_m < bd - 1e-3) {
            best = Some((los.dist_m, uid.0, eu.pos));
        }
    }

    best.map(|(_, _, p)| p)
}

/// Stage 10: Executes all 4 Universal Kernel Executors (`DwellLifeSlot`, `PeerInteract`,
/// `CollaborativePipeline`, `MaintainVehicle` & `CourierRun`) with strict inventory conservation.
pub fn stage10_commit_universal_executors(
    world: &mut WorldState,
    catalog: &ItemCatalog,
    tick_logs: &mut Vec<CombatLogEntry>,
) -> bool {
    let mut mutated = false;
    let sids: Vec<u32> = world.soldiers.keys().copied().collect();
    let mut reboarded_soldiers: Vec<u32> = Vec::new();
    type PipelineEffortEntry = (f32, f32, EngineerWorkKind, Vec<WorldPos>, Team, UnitId);
    let mut pipeline_worker_effort: BTreeMap<u64, PipelineEffortEntry> = BTreeMap::new();

    for sid in sids {
        let Some(s_snap) = world.soldiers.get(&sid).cloned() else {
            continue;
        };
        if !s_snap.alive {
            continue;
        }
        let s_upper_scale = s_snap.upper_limb_scale();

        match s_snap.order {
            // =================================================================================
            // Executor 1: DwellLifeSlot (Latrine, Food, Sleep, Medic, Work, Sentry)
            // =================================================================================
            SoldierOrder::DwellLifeSlot {
                channel,
                target_cell,
                remain_ticks,
            } => {
                let Ok(slot_center) = world.terrain.geom.cell_center_m(target_cell) else {
                    if let Some(sm) = world.soldiers.get_mut(&sid) {
                        sm.order = SoldierOrder::Idle;
                    }
                    continue;
                };
                if s_snap.pos.distance_to(slot_center) > 4.5 {
                    continue;
                }
                mutated = true;
                // Apply channel physiological recovery
                let mut ate_hot_meal = false;
                if channel == LifeChannel::Food {
                    // Try camp facility hot meal first, else personal ration
                    for inst in world.world_instances.values_mut() {
                        if inst.active
                            && inst.kind == WorldInstanceKind::CampFacility
                            && inst.pos.distance_to(slot_center) <= 12.0
                            && take_inventory_item(&mut inst.inventory, "sup_hot_meal", 1, None)
                                .is_some()
                        {
                            ate_hot_meal = true;
                            break;
                        }
                    }
                }
                if channel == LifeChannel::Latrine {
                    if let Some(patch) = world.life_fields.get_mut(&s_snap.l_field_id) {
                        let dr = target_cell.r - patch.center_cell.r;
                        let dc = target_cell.c - patch.center_cell.c;
                        if let Some(skey) =
                            crate::math_ops::LifeFieldPatch::slot_key(dr, dc, channel)
                        {
                            if let Some(slot) = patch.slots.get_mut(&skey) {
                                slot.filth += 0.12;
                            }
                        }
                    }
                }

                if let Some(sm) = world.soldiers.get_mut(&sid) {
                    match channel {
                        LifeChannel::Latrine => {
                            sm.physio.bowel = (sm.physio.bowel - 0.32).max(0.0);
                            if sm.physio.bowel <= 0.18 {
                                sm.physio.latched_urgent[0] = false;
                            }
                        }
                        LifeChannel::Food => {
                            if !ate_hot_meal {
                                let _ = take_inventory_item(
                                    &mut sm.inventory,
                                    "sup_eiserne_portion",
                                    1,
                                    None,
                                );
                            }
                            sm.physio.hunger = (sm.physio.hunger - 0.28).max(0.0);
                            if ate_hot_meal {
                                sm.physio.morale = (sm.physio.morale + 0.05).min(1.0);
                            }
                            if sm.physio.hunger <= 0.20 {
                                sm.physio.latched_urgent[1] = false;
                            }
                        }
                        LifeChannel::Sleep => {
                            sm.physio.fatigue = (sm.physio.fatigue - 0.20).max(0.0);
                            if sm.physio.fatigue <= 0.22 {
                                sm.physio.latched_urgent[2] = false;
                            }
                        }
                        LifeChannel::Medic => {
                            sm.apply_first_aid();
                        }
                        LifeChannel::Work => {
                            sm.physio.morale = (sm.physio.morale + 0.01).min(1.0);
                        }
                        LifeChannel::Sentry => {
                            sm.on_sentry_duty = true;
                        }
                    }

                    let next_rem = remain_ticks.saturating_sub(1);
                    if next_rem == 0 {
                        if channel != LifeChannel::Sentry {
                            sm.on_sentry_duty = false;
                        }
                        sm.order = SoldierOrder::Idle;
                        sm.direct_player_order = false;
                    } else {
                        sm.order = SoldierOrder::DwellLifeSlot {
                            channel,
                            target_cell,
                            remain_ticks: next_rem,
                        };
                    }
                }
            }

            // =================================================================================
            // Executor 2: PeerInteract (Bandage, Drag, SentryHandover, Console, RecoverCorpse)
            // =================================================================================
            SoldierOrder::PeerInteract {
                sub,
                target_soldier_id,
                remain_ticks,
            } => match sub {
                PeerInteractKind::DragCasualty { shelter_pos } => {
                    let Some(tid) = target_soldier_id else {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                        }
                        continue;
                    };
                    let peer_alive = world.soldiers.get(&tid.0).is_some_and(|p| p.alive);
                    if !peer_alive || s_snap.pos.distance_to(shelter_pos) <= 2.2 {
                        if let Some(p_mut) = world.soldiers.get_mut(&tid.0) {
                            p_mut.locked_by_peer = None;
                        }
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        mutated = true;
                    } else if s_snap.pos.distance_to(world.soldiers[&tid.0].pos) <= 1.6 {
                        if let Some(p_mut) = world.soldiers.get_mut(&tid.0) {
                            p_mut.locked_by_peer = Some(SoldierId(sid));
                        }
                    }
                }
                PeerInteractKind::RecoverCorpse { corpse_instance_id } => {
                    let Some(c_pos) = world
                        .world_instances
                        .get(&corpse_instance_id)
                        .filter(|i| i.active && i.kind == WorldInstanceKind::Corpse)
                        .map(|i| i.pos)
                    else {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        continue;
                    };
                    if s_snap.pos.distance_to(c_pos) > 2.2 {
                        continue;
                    }
                    mutated = true;
                    let next_rem = remain_ticks.saturating_sub(1);
                    if next_rem > 0 {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.facing_deg =
                                (c_pos.y - sm.pos.y).atan2(c_pos.x - sm.pos.x).to_degrees();
                            sm.order = SoldierOrder::PeerInteract {
                                sub: PeerInteractKind::RecoverCorpse { corpse_instance_id },
                                target_soldier_id: None,
                                remain_ticks: next_rem,
                            };
                        }
                    } else {
                        let corpse_items = world
                            .world_instances
                            .get_mut(&corpse_instance_id)
                            .map(|inst| {
                                inst.buried = true;
                                inst.active = false;
                                std::mem::take(&mut inst.inventory)
                            })
                            .unwrap_or_default();
                        let mut leftover = Vec::new();
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            // Prioritize dogtag & dispatches first, then ammo/meds
                            let mut sorted = corpse_items;
                            sorted.sort_by_key(|it| {
                                if it.item_id == "item_erkennungsmarke"
                                    || it.item_id == "doc_field_dispatch"
                                {
                                    0
                                } else {
                                    1
                                }
                            });
                            for it in sorted {
                                if try_push_inventory_item(
                                    &mut sm.inventory,
                                    it.clone(),
                                    SOLDIER_MAX_LOAD_KG,
                                    SOLDIER_MAX_GRID_SLOTS,
                                    Some(catalog),
                                )
                                .is_err()
                                {
                                    leftover.push(it);
                                }
                            }
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        if !leftover.is_empty() {
                            let _ = world.create_world_instance_with_inventory(
                                WorldInstanceKind::DroppedItem,
                                s_snap.team,
                                Some(s_snap.squad_id),
                                c_pos,
                                format!("salvage_pile_{corpse_instance_id}"),
                                leftover,
                            );
                        }
                    }
                }
                other_sub => {
                    let Some(tid) = target_soldier_id else {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        continue;
                    };
                    let Some(peer_pos) = world
                        .soldiers
                        .get(&tid.0)
                        .filter(|p| p.alive)
                        .map(|p| p.pos)
                    else {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        continue;
                    };
                    if s_snap.pos.distance_to(peer_pos) > 1.8 {
                        continue;
                    }
                    mutated = true;
                    if let Some(p_mut) = world.soldiers.get_mut(&tid.0) {
                        p_mut.locked_by_peer = Some(SoldierId(sid));
                    }
                    let next_rem = remain_ticks.saturating_sub(1);
                    if next_rem > 0 {
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.facing_deg = (peer_pos.y - sm.pos.y)
                                .atan2(peer_pos.x - sm.pos.x)
                                .to_degrees();
                            sm.order = SoldierOrder::PeerInteract {
                                sub: other_sub,
                                target_soldier_id: Some(tid),
                                remain_ticks: next_rem,
                            };
                        }
                    } else {
                        match other_sub {
                            PeerInteractKind::BandageWound => {
                                let mut used_bandage = false;
                                if let Some(sm) = world.soldiers.get_mut(&sid) {
                                    used_bandage = take_inventory_item(
                                        &mut sm.inventory,
                                        "med_verbandpaeckchen",
                                        1,
                                        None,
                                    )
                                    .is_some();
                                    sm.order = SoldierOrder::Idle;
                                    sm.direct_player_order = false;
                                }
                                if let Some(pm) = world.soldiers.get_mut(&tid.0) {
                                    if !used_bandage {
                                        let _ = take_inventory_item(
                                            &mut pm.inventory,
                                            "med_verbandpaeckchen",
                                            1,
                                            None,
                                        );
                                    }
                                    pm.apply_first_aid();
                                    pm.locked_by_peer = None;
                                }
                            }
                            PeerInteractKind::SentryHandover => {
                                let sentry_cell = world
                                    .terrain
                                    .geom
                                    .world_to_cell(peer_pos)
                                    .unwrap_or(CellCoord::new(0, 0));
                                if let Some(pm) = world.soldiers.get_mut(&tid.0) {
                                    pm.on_sentry_duty = false;
                                    pm.locked_by_peer = None;
                                    if matches!(
                                        pm.order,
                                        SoldierOrder::DwellLifeSlot {
                                            channel: LifeChannel::Sentry,
                                            ..
                                        }
                                    ) {
                                        pm.order = SoldierOrder::Idle;
                                    }
                                }
                                if let Some(sm) = world.soldiers.get_mut(&sid) {
                                    sm.on_sentry_duty = true;
                                    sm.order = SoldierOrder::DwellLifeSlot {
                                        channel: LifeChannel::Sentry,
                                        target_cell: sentry_cell,
                                        remain_ticks: LifeChannel::Sentry.default_dwell_ticks(),
                                    };
                                }
                            }
                            PeerInteractKind::ConsoleMorale => {
                                if let Some(pm) = world.soldiers.get_mut(&tid.0) {
                                    pm.suppression *= 0.45;
                                    pm.physio.morale = (pm.physio.morale + 0.15).min(1.0);
                                    pm.locked_by_peer = None;
                                }
                                if let Some(sm) = world.soldiers.get_mut(&sid) {
                                    sm.order = SoldierOrder::Idle;
                                    sm.direct_player_order = false;
                                }
                            }
                            _ => {}
                        }
                    }
                }
            },

            // =================================================================================
            // Executor 3: CollaborativePipeline (HaulSupply, FieldKitchen, HeavyWeapon, Fortify)
            // =================================================================================
            SoldierOrder::CollaborativePipeline {
                pipeline_id,
                sub,
                is_source_anchor,
                phase_offset,
                src_pos,
                dst_pos,
                src_instance_id,
                dst_instance_id,
                outbound_loaded,
            } => match sub {
                PipelineTaskKind::HaulSupply { item_id, batch_qty } => {
                    if is_source_anchor {
                        // Source anchor hands items ready at src_pos; stops once source crate empty
                        let src_empty = src_instance_id
                            .and_then(|id| world.world_instances.get(&id))
                            .is_none_or(|inst| {
                                !inst.active
                                    || !inst
                                        .inventory
                                        .iter()
                                        .any(|x| x.item_id == item_id && x.quantity > 0)
                            });
                        if src_empty {
                            if let Some(sm) = world.soldiers.get_mut(&sid) {
                                sm.order = SoldierOrder::Idle;
                                sm.direct_player_order = false;
                            }
                        }
                        continue;
                    }

                    if !outbound_loaded && s_snap.pos.distance_to(src_pos) <= 3.0 {
                        let mut picked: Option<InventoryItem> = None;
                        if let Some(src_id) = src_instance_id {
                            if let Some(inst) = world.world_instances.get_mut(&src_id) {
                                picked = take_inventory_item(
                                    &mut inst.inventory,
                                    &item_id,
                                    batch_qty.max(1),
                                    None,
                                );
                            }
                        }
                        if let Some(taken) = picked {
                            let mut rest = None;
                            if let Some(sm) = world.soldiers.get_mut(&sid) {
                                if try_push_inventory_item(
                                    &mut sm.inventory,
                                    taken.clone(),
                                    SOLDIER_MAX_LOAD_KG,
                                    SOLDIER_MAX_GRID_SLOTS,
                                    Some(catalog),
                                )
                                .is_ok()
                                {
                                    sm.order = SoldierOrder::CollaborativePipeline {
                                        pipeline_id,
                                        sub: PipelineTaskKind::HaulSupply { item_id, batch_qty },
                                        is_source_anchor,
                                        phase_offset,
                                        src_pos,
                                        dst_pos,
                                        src_instance_id,
                                        dst_instance_id,
                                        outbound_loaded: true,
                                    };
                                    mutated = true;
                                } else {
                                    rest = Some(taken);
                                }
                            }
                            if let (Some(ret), Some(src_id)) = (rest, src_instance_id) {
                                if let Some(inst) = world.world_instances.get_mut(&src_id) {
                                    let _ = try_push_inventory_item(
                                        &mut inst.inventory,
                                        ret,
                                        CONTAINER_MAX_LOAD_KG,
                                        CONTAINER_MAX_GRID_SLOTS,
                                        Some(catalog),
                                    );
                                }
                            }
                        } else if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                    } else if outbound_loaded && s_snap.pos.distance_to(dst_pos) <= 3.0 {
                        let mut carried: Option<InventoryItem> = None;
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            carried = take_inventory_item(
                                &mut sm.inventory,
                                &item_id,
                                batch_qty.max(1),
                                None,
                            );
                        }
                        let mut final_dst_id = dst_instance_id;
                        if let Some(dep) = carried {
                            if let Some(did) = final_dst_id {
                                if let Some(inst) = world.world_instances.get_mut(&did) {
                                    let _ = try_push_inventory_item(
                                        &mut inst.inventory,
                                        dep,
                                        CONTAINER_MAX_LOAD_KG,
                                        CONTAINER_MAX_GRID_SLOTS,
                                        Some(catalog),
                                    );
                                }
                            } else if let Ok(new_box) = world.create_world_instance_with_inventory(
                                WorldInstanceKind::SupplyBox,
                                s_snap.team,
                                Some(s_snap.squad_id),
                                dst_pos,
                                format!("supply_dump_{pipeline_id}"),
                                vec![dep],
                            ) {
                                final_dst_id = Some(new_box);
                            }
                            mutated = true;
                        }
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.order = SoldierOrder::CollaborativePipeline {
                                pipeline_id,
                                sub: PipelineTaskKind::HaulSupply { item_id, batch_qty },
                                is_source_anchor,
                                phase_offset,
                                src_pos,
                                dst_pos,
                                src_instance_id,
                                dst_instance_id: final_dst_id,
                                outbound_loaded: false,
                            };
                        }
                    }
                }
                PipelineTaskKind::FieldKitchenCook => {
                    if s_snap.pos.distance_to(dst_pos) <= 4.0
                        || s_snap.pos.distance_to(src_pos) <= 4.0
                    {
                        if let Some(fid) = dst_instance_id.or(src_instance_id) {
                            if let Some(fac) = world.world_instances.get_mut(&fid) {
                                let has_raw = fac
                                    .inventory
                                    .iter()
                                    .any(|i| i.item_id == "sup_raw_ingredients" && i.quantity >= 1);
                                let has_water = fac
                                    .inventory
                                    .iter()
                                    .any(|i| i.item_id == "mat_water_bucket_10l" && i.quantity >= 1);
                                let has_wood = fac
                                    .inventory
                                    .iter()
                                    .any(|i| i.item_id == "mat_firewood_bundle" && i.quantity >= 1);
                                if has_raw && has_water && has_wood {
                                    let _ = take_inventory_item(
                                        &mut fac.inventory,
                                        "sup_raw_ingredients",
                                        1,
                                        None,
                                    );
                                    let _ = take_inventory_item(
                                        &mut fac.inventory,
                                        "mat_water_bucket_10l",
                                        1,
                                        None,
                                    );
                                    let _ = take_inventory_item(
                                        &mut fac.inventory,
                                        "mat_firewood_bundle",
                                        1,
                                        None,
                                    );
                                    let _ = try_push_inventory_item(
                                        &mut fac.inventory,
                                        InventoryItem::new("sup_hot_meal", 4, None),
                                        CONTAINER_MAX_LOAD_KG,
                                        CONTAINER_MAX_GRID_SLOTS,
                                        Some(catalog),
                                    );
                                    mutated = true;
                                }
                            }
                        }
                    }
                }
                PipelineTaskKind::HeavyWeaponSetup { weapon_id } => {
                    if s_snap.pos.distance_to(dst_pos) <= 3.5 {
                        if let Ok(cell) = world.terrain.geom.world_to_cell(dst_pos) {
                            let _ =
                                world
                                    .terrain
                                    .mutate_cell(cell, None, None, Some(0.18), None);
                        }
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            sm.weapon_id = weapon_id;
                            sm.order = SoldierOrder::Idle;
                            sm.direct_player_order = false;
                        }
                        mutated = true;
                    }
                }
                PipelineTaskKind::CooperativeFortify { work, waypoints } => {
                    let entry = pipeline_worker_effort.entry(pipeline_id).or_insert((
                        0.0,
                        0.0,
                        work,
                        waypoints,
                        s_snap.team,
                        s_snap.squad_id,
                    ));
                    entry.0 += s_upper_scale;
                    entry.1 = entry.1.max(s_snap.suppression);
                }
            },

            // =================================================================================
            // Executor 4a: MaintainVehicle (exterior repair / firefighting / ammo feed)
            // =================================================================================
            SoldierOrder::MaintainVehicle {
                vehicle_id,
                subsystem,
                slot_offset,
                remain_ticks,
            } => {
                let Some(v_pos) = world
                    .units
                    .get(&vehicle_id.0)
                    .filter(|v| v.alive)
                    .map(|v| v.pos)
                else {
                    if let Some(sm) = world.soldiers.get_mut(&sid) {
                        sm.order = SoldierOrder::Idle;
                        sm.direct_player_order = false;
                    }
                    continue;
                };
                if s_snap.pos.distance_to(v_pos) > 5.0 {
                    continue;
                }
                mutated = true;
                let arm_scale = s_snap.upper_limb_scale();
                let v_ammo_id = world
                    .units
                    .get(&vehicle_id.0)
                    .map(|v| v.ammo_id.clone())
                    .unwrap_or_default();
                let mut fed_rounds = 0u32;
                if !v_ammo_id.is_empty() {
                    if let Some(sm) = world.soldiers.get_mut(&sid) {
                        if let Some(taken) =
                            take_inventory_item(&mut sm.inventory, &v_ammo_id, 10, None)
                        {
                            fed_rounds = taken.quantity;
                        }
                    }
                }
                if let Some(veh) = world.units.get_mut(&vehicle_id.0) {
                    if fed_rounds > 0 {
                        veh.ammo_rounds = (veh.ammo_rounds + fed_rounds).min(veh.max_ammo_rounds.max(veh.ammo_rounds + fed_rounds));
                    }
                    if let Some(vd) = &mut veh.vehicle_damage {
                        vd.burning = false;
                        let idx = subsystem as usize;
                        vd.subsystems[idx] = (vd.subsystems[idx] + 0.35 * arm_scale).min(1.0);
                    }
                }

                let next_rem = remain_ticks.saturating_sub(1);
                if next_rem == 0 {
                    if s_snap.dismounted_from_vehicle == Some(vehicle_id) {
                        if let Some(veh) = world.units.get_mut(&vehicle_id.0) {
                            if let Some(vd) = &mut veh.vehicle_damage {
                                vd.crew_alive = (vd.crew_alive + 1).min(vd.crew_max);
                            }
                            veh.recompute_damage_aggregates();
                        }
                        reboarded_soldiers.push(sid);
                    } else if let Some(sm) = world.soldiers.get_mut(&sid) {
                        sm.order = SoldierOrder::Idle;
                        sm.direct_player_order = false;
                    }
                } else if let Some(sm) = world.soldiers.get_mut(&sid) {
                    sm.order = SoldierOrder::MaintainVehicle {
                        vehicle_id,
                        subsystem,
                        slot_offset,
                        remain_ticks: next_rem,
                    };
                }
            }

            // =================================================================================
            // Executor 4b: CourierRun (corpse relay pickup + cross-boundary 130m delivery)
            // =================================================================================
            SoldierOrder::CourierRun {
                target_squad_id,
                dispatch_tag,
                mut pickup_corpse_id,
                mut returning_home,
            } => {
                // Step 1: Friendly corpse relay pickup if assigned
                if let Some(cid) = pickup_corpse_id {
                    let can_loot = world.world_instances.get(&cid).is_some_and(|inst| {
                        inst.active
                            && inst.kind == WorldInstanceKind::Corpse
                            && inst.team == s_snap.team
                            && s_snap.pos.distance_to(inst.pos) <= 2.8
                    });
                    if can_loot {
                        let mut picked_doc = None;
                        if let Some(inst) = world.world_instances.get_mut(&cid) {
                            picked_doc = take_inventory_item(
                                &mut inst.inventory,
                                "doc_field_dispatch",
                                1,
                                Some(&dispatch_tag),
                            )
                            .or_else(|| {
                                take_inventory_item(
                                    &mut inst.inventory,
                                    "item_feldpost_letter",
                                    1,
                                    Some(&dispatch_tag),
                                )
                            });
                        }
                        if let (Some(doc), Some(sm)) = (picked_doc, world.soldiers.get_mut(&sid)) {
                            let _ = try_push_inventory_item(
                                &mut sm.inventory,
                                doc,
                                SOLDIER_MAX_LOAD_KG,
                                SOLDIER_MAX_GRID_SLOTS,
                                Some(catalog),
                            );
                        }
                        pickup_corpse_id = None;
                        mutated = true;
                    }
                }

                // Step 2: Delivery inside target squad's 130.0m LifeField boundary
                if !returning_home && pickup_corpse_id.is_none() {
                    let arrived = world
                        .units
                        .get(&target_squad_id.0)
                        .filter(|u| u.alive)
                        .is_some_and(|u| s_snap.pos.distance_to(u.pos) <= LIFE_FIELD_RADIUS_M);
                    if arrived {
                        let mut delivered = false;
                        if let Some(sm) = world.soldiers.get_mut(&sid) {
                            delivered = take_inventory_item(
                                &mut sm.inventory,
                                "doc_field_dispatch",
                                1,
                                Some(&dispatch_tag),
                            )
                            .or_else(|| {
                                take_inventory_item(
                                    &mut sm.inventory,
                                    "item_feldpost_letter",
                                    1,
                                    Some(&dispatch_tag),
                                )
                            })
                            .is_some();
                        }
                        if delivered {
                            if let Some(tgt_u) = world.units.get_mut(&target_squad_id.0) {
                                tgt_u.morale = (tgt_u.morale + 0.10).min(1.0);
                            }
                            let entry = CombatLogEntry {
                                tick: world.tick,
                                actor_id: s_snap.squad_id,
                                target_id: Some(target_squad_id),
                                kind: "courier_delivered".into(),
                                dist_m: 0.0,
                                casualties: 0,
                                hp_loss: 0.0,
                                suppression_add: 0.0,
                                ammo_spent: 0,
                                message: format!(
                                    "courier {} delivered dispatch '{}' to squad {}",
                                    s_snap.callsign, dispatch_tag, target_squad_id.0
                                ),
                            };
                            world.combat_logs.push(entry.clone());
                            tick_logs.push(entry);
                            returning_home = true;
                            mutated = true;
                        }
                    }
                }

                // Step 3: Return home check
                let back_home = returning_home
                    && world
                        .units
                        .get(&s_snap.squad_id.0)
                        .is_some_and(|u| s_snap.pos.distance_to(u.pos) <= 16.0);
                if let Some(sm) = world.soldiers.get_mut(&sid) {
                    if back_home {
                        sm.order = SoldierOrder::Idle;
                        sm.direct_player_order = false;
                    } else {
                        sm.order = SoldierOrder::CourierRun {
                            target_squad_id,
                            dispatch_tag,
                            pickup_corpse_id,
                            returning_home,
                        };
                    }
                }
            }

            _ => {}
        }
    }

    // Step cooperative fortify shared integrators
    for (pid, (eff_men, max_supp, work, waypoints, team, sq_id)) in pipeline_worker_effort {
        let pts = generate_work_points(work, &waypoints);
        if pts.is_empty() {
            continue;
        }
        let mut integ = world
            .pipeline_integrators
            .remove(&pid)
            .unwrap_or_else(|| {
                let raw: Vec<[f32; 2]> = pts.iter().map(|p| [p.x, p.y]).collect();
                AugmentedArcIntegrator::new(raw)
            });
        let before = integ.completed_instances.len();
        integ.step_16s(1.6, (eff_men.round() as u32).max(1), max_supp, 40.0);
        let after = integ.completed_instances.len();
        for &idx in &integ.completed_instances[before..after] {
            if let Some(&p) = integ.waypoints.get(idx) {
                let wp = WorldPos::new(p[0], p[1]);
                if let Ok(cell) = world.terrain.geom.world_to_cell(wp) {
                    let _ = world
                        .terrain
                        .mutate_cell(cell, None, None, Some(0.35), None);
                    let _ = world.create_world_instance(
                        WorldInstanceKind::Fortification,
                        team,
                        Some(sq_id),
                        wp,
                        "coop_fortification",
                        0.0,
                        0.0,
                        0.0,
                    );
                    if let Ok(cidx) = world.terrain.idx(cell) {
                        if let Some(rem) = world.g_work_remaining.get_mut(&cidx) {
                            apply_g_work_consumption(rem, 40.0);
                        }
                    }
                }
            }
        }
        let finished = integ.current_wp_idx >= pts.len();
        if !finished {
            world.pipeline_integrators.insert(pid, integ);
        } else {
            for s in world.soldiers.values_mut() {
                if matches!(
                    s.order,
                    SoldierOrder::CollaborativePipeline { pipeline_id, .. } if pipeline_id == pid
                ) {
                    s.order = SoldierOrder::Idle;
                    s.direct_player_order = false;
                }
            }
        }
        mutated = true;
    }

    for rsid in reboarded_soldiers {
        world.soldiers.remove(&rsid);
    }

    if mutated {
        world.sync_all_preloaded_units(false);
        world.unit_revision = world.unit_revision.wrapping_add(1);
    }
    mutated
}
