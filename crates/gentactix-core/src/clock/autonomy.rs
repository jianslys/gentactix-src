use crate::catalog::ItemCatalog;
use crate::clock::g_directive_exec::evaluate_active_g_directives;
use crate::clock::indirect_ballistics::is_indirect_weapon;
use crate::clock::los_combat::check_los;
use crate::clock::pathfinding::is_cell_passable;
use crate::directives::{
    has_wired_cable_connection, ActiveGDirective, CombatDoctrine, CommandDirectiveKind,
    CommandTableKind, PromotedGeometryKind,
};
use crate::math_ops::{
    project_orthogonal_cover, run_deterministic_multi_capacity_auction, AuctionBid, CellCoord,
    GFieldKind, WorldPos,
};
use crate::state::{DerivedState, IntentCandidate, IntentSource, TickScratch, WorldState};
use crate::step_cache::WorldInstanceKind;
use crate::types::{
    EngineerWorkKind, FireDiscipline, MoveStance, UnitId, UnitOrder, UnitRole, VisTier,
    TICK_SECONDS_F32,
};
use crate::visibility::evaluate_unit_visibility;
use rustc_hash::FxHashMap;

/// Runs G-field directives, multi-capacity auction, I-field cover seek, and D5-B lightweight
/// G/I-field tactical FSM AI for autonomous (non-player-controlled) units without DirectOrders.
pub fn propose_autonomous_intents(
    world: &mut WorldState,
    derived: &mut DerivedState,
    scratch: &mut TickScratch,
    catalog: &ItemCatalog,
) {
    if world.ruleset.enable_g_field_autonomy {
        run_autonomous_engineer_cable_lay(world, scratch);
    }
    evaluate_active_g_directives(world, derived, scratch);
    if !world.ruleset.enable_g_field_autonomy {
        return;
    }

    run_g_field_auction(world, derived, scratch);
    run_i_field_cover_seek(world, derived, scratch);
    run_tactical_fsm_ai(world, derived, scratch, catalog);
}

fn run_autonomous_engineer_cable_lay(world: &mut WorldState, scratch: &TickScratch) {
    let direct_r = crate::math_ops::LIFE_FIELD_RADIUS_M;
    let mut new_directives: Vec<ActiveGDirective> = Vec::new();
    let mut claimed_targets: Vec<String> = world
        .active_g_directives
        .iter()
        .filter(|d| d.directive_kind == CommandDirectiveKind::LayCable)
        .filter_map(|d| d.cable_instance_ids.as_ref().map(|pair| pair[1].clone()))
        .collect();

    for (&uid, unit) in &world.units {
        if !unit.alive
            || unit.is_player_controlled
            || unit.role != UnitRole::EngineerSquad
            || !matches!(unit.order, UnitOrder::Hold)
            || scratch.intents.contains_key(&uid)
            || world.active_g_directives.iter().any(|d| d.unit_id == uid)
        {
            continue;
        }
        let Some(hq) = world
            .units
            .values()
            .filter(|u| u.alive && u.team == unit.team && u.role == UnitRole::PlatoonHq)
            .min_by(|a, b| {
                unit.pos
                    .distance_to(a.pos)
                    .total_cmp(&unit.pos.distance_to(b.pos))
            })
        else {
            continue;
        };

        let mut best: Option<(f32, WorldPos, String)> = None;
        for inst in world.world_instances.values() {
            if !inst.active
                || inst.team != unit.team
                || inst.kind != WorldInstanceKind::CampFacility
                || inst.label != "radio_post"
            {
                continue;
            }
            let d_hq = hq.pos.distance_to(inst.pos);
            let key = format!("inst:{}", inst.instance_id);
            if d_hq > 28.0
                && d_hq <= 280.0
                && !claimed_targets.contains(&key)
                && !has_wired_cable_connection(world, hq.pos, inst.pos)
            {
                let score = unit.pos.distance_to(inst.pos);
                if best.as_ref().is_none_or(|(bs, _, _)| score < *bs) {
                    best = Some((score, inst.pos, key));
                }
            }
        }
        if best.is_none() {
            for (&other_id, other) in &world.units {
                if !other.alive
                    || other.team != unit.team
                    || other_id == uid
                    || other.role == UnitRole::PlatoonHq
                {
                    continue;
                }
                let d_hq = hq.pos.distance_to(other.pos);
                let key = format!("unit:{other_id}");
                if d_hq > direct_r
                    && d_hq <= 280.0
                    && !claimed_targets.contains(&key)
                    && !has_wired_cable_connection(world, hq.pos, other.pos)
                {
                    let score = unit.pos.distance_to(other.pos);
                    if best.as_ref().is_none_or(|(bs, _, _)| score < *bs) {
                        best = Some((score, other.pos, key));
                    }
                }
            }
        }

        if let Some((_, tgt_pos, tgt_key)) = best {
            claimed_targets.push(tgt_key.clone());
            new_directives.push(ActiveGDirective {
                command_id: format!("auto-cable-{}-{}", hq.id.0, tgt_key),
                source_table: CommandTableKind::AuxCommandLedger,
                team: unit.team,
                unit_id: uid,
                slot_index: 0,
                slot_count: 1,
                geometry_kind: PromotedGeometryKind::CableLink,
                points: vec![hq.pos, tgt_pos],
                cable_instance_ids: Some([format!("unit:{}", hq.id.0), tgt_key]),
                front_side: 1,
                directive_kind: CommandDirectiveKind::LayCable,
                build_instance_template: None,
                weapon_class: None,
                heavy_rounds_remaining: None,
                doctrine: CombatDoctrine::default(),
                activated_tick: world.tick,
                end_tick: None,
                cable_stage: 0,
                work_progress_sec: 0.0,
            });
        }
    }

    if !new_directives.is_empty() {
        world.active_g_directives.extend(new_directives);
    }
}

fn team_cell_threat(world: &WorldState, derived: &DerivedState, team: crate::types::Team, cidx: usize) -> f32 {
    let _ = world;
    team.index()
        .and_then(|ti| derived.team_i_field_threat[ti].get(cidx).copied())
        .unwrap_or_else(|| derived.i_field_threat.get(cidx).copied().unwrap_or(0.0))
}

fn run_g_field_auction(
    world: &mut WorldState,
    derived: &mut DerivedState,
    scratch: &mut TickScratch,
) {
    let cols = world.terrain.cols.max(1);
    let mut bids = Vec::new();
    let mut capacities: FxHashMap<usize, usize> = FxHashMap::default();
    let mut candidate_cells: Vec<(usize, WorldPos, GFieldKind, f32)> = Vec::new();

    for (&cidx, g_cell) in &derived.g_field_cells {
        let alloc = g_cell.residual_alloc();
        if alloc <= 0.01 {
            continue;
        }
        let r = (cidx / cols) as i32;
        let c = (cidx % cols) as i32;
        if let Ok(center) = world.terrain.geom.cell_center_m(CellCoord::new(r, c)) {
            candidate_cells.push((cidx, center, g_cell.kind, g_cell.g0));
            capacities.insert(cidx, (alloc.ceil() as usize).max(1));
        }
    }

    if candidate_cells.is_empty() {
        return;
    }

    for (&uid, unit) in &world.units {
        if !unit.alive || unit.is_player_controlled || scratch.intents.contains_key(&uid) {
            continue;
        }
        for &(cidx, center, kind, _) in &candidate_cells {
            if kind == GFieldKind::Work && unit.role != UnitRole::EngineerSquad {
                continue;
            }
            if kind == GFieldKind::State && unit.role == UnitRole::PlatoonHq {
                continue;
            }
            let r = (cidx / cols) as i32;
            let c = (cidx % cols) as i32;
            if !is_cell_passable(&world.terrain, unit.mobility, CellCoord::new(r, c)) {
                continue;
            }
            let dist_m = unit.pos.distance_to(center);
            let threat = team_cell_threat(world, derived, unit.team, cidx);
            let work_bonus = if kind == GFieldKind::Work && unit.role == UnitRole::EngineerSquad {
                -500
            } else {
                0
            };
            let cost_fixed = ((dist_m * 10.0) as i64 + (threat * 500.0) as i64 + work_bonus).max(1);
            bids.push(AuctionBid {
                cost_fixed,
                unit_id: uid,
                cell_idx: cidx,
            });
        }
    }

    if bids.is_empty() {
        return;
    }

    let winners = run_deterministic_multi_capacity_auction(bids, &capacities);
    for (uid, cidx) in winners {
        let Some(unit) = world.units.get(&uid) else {
            continue;
        };
        let r = (cidx / cols) as i32;
        let c = (cidx % cols) as i32;
        let Ok(center) = world.terrain.geom.cell_center_m(CellCoord::new(r, c)) else {
            continue;
        };

        let mut is_work_on_site = false;
        let mut target_g0 = 1.0f32;
        if let Some(g_cell) = derived.g_field_cells.get_mut(&cidx) {
            target_g0 = g_cell.g0;
            g_cell.committed_en_route += 1.0;
            if g_cell.kind == GFieldKind::Work
                && unit.role == UnitRole::EngineerSquad
                && unit.pos.distance_to(center) <= 4.0
            {
                is_work_on_site = true;
            }
        }

        let eta = derived.unit_radio_t_diff.get(&uid).copied().unwrap_or(1.0);
        world
            .radio_zoh_filters
            .entry(uid)
            .or_default()
            .step_zoh(&[(cidx as u32, target_g0)], eta, TICK_SECONDS_F32);

        let order = if is_work_on_site {
            UnitOrder::BuildWork {
                work: EngineerWorkKind::FoxholeLine,
                waypoints: vec![center],
            }
        } else if unit.pos.distance_to(center) > 4.0 {
            UnitOrder::Move {
                waypoints: vec![center],
                stance: MoveStance::Normal,
            }
        } else {
            continue;
        };

        scratch.submit_intent(IntentCandidate {
            unit_id: UnitId(uid),
            source: IntentSource::Autonomy,
            priority: 10,
            order,
        });
    }
}

fn run_i_field_cover_seek(
    world: &WorldState,
    derived: &DerivedState,
    scratch: &mut TickScratch,
) {
    for (&uid, unit) in &world.units {
        if !unit.alive || unit.is_player_controlled || scratch.intents.contains_key(&uid) {
            continue;
        }
        let Ok(cur_cell) = world.terrain.geom.world_to_cell(unit.pos) else {
            continue;
        };
        let Ok(cur_idx) = world.terrain.idx(cur_cell) else {
            continue;
        };
        let cur_threat = team_cell_threat(world, derived, unit.team, cur_idx);
        if cur_threat <= 1.0 {
            continue;
        }

        let cur_cover = world.terrain.kind[cur_idx].cover_factor() + world.terrain.cover_bonus[cur_idx];
        let mut grad_safe = [0.0f32; 2];
        for dr in -1i32..=1 {
            for dc in -1i32..=1 {
                if dr == 0 && dc == 0 {
                    continue;
                }
                let n = CellCoord::new(cur_cell.r + dr, cur_cell.c + dc);
                if let Ok(nidx) = world.terrain.idx(n) {
                    let t = team_cell_threat(world, derived, unit.team, nidx);
                    let delta = cur_threat - t;
                    grad_safe[0] += (dc as f32) * delta;
                    grad_safe[1] += (dr as f32) * delta;
                }
            }
        }

        let rad = unit.facing_deg.to_radians();
        let ortho = project_orthogonal_cover(grad_safe, [rad.cos(), rad.sin()]);
        let mut best_score = cur_cover * 10.0 - cur_threat * 5.0;
        let mut best_target: Option<WorldPos> = None;

        for dr in -1i32..=1 {
            for dc in -1i32..=1 {
                if dr == 0 && dc == 0 {
                    continue;
                }
                let n = CellCoord::new(cur_cell.r + dr, cur_cell.c + dc);
                if !is_cell_passable(&world.terrain, unit.mobility, n) {
                    continue;
                }
                let Ok(nidx) = world.terrain.idx(n) else {
                    continue;
                };
                let n_threat = team_cell_threat(world, derived, unit.team, nidx);
                let n_cover = world.terrain.kind[nidx].cover_factor() + world.terrain.cover_bonus[nidx];
                let align = (dc as f32) * ortho[0] + (dr as f32) * ortho[1];
                let score = n_cover * 10.0 - n_threat * 5.0 + align * 0.25;
                if score > best_score {
                    if let Ok(center) = world.terrain.geom.cell_center_m(n) {
                        best_score = score;
                        best_target = Some(center);
                    }
                }
            }
        }

        if let Some(target_pos) = best_target {
            scratch.submit_intent(IntentCandidate {
                unit_id: UnitId(uid),
                source: IntentSource::Autonomy,
                priority: 5,
                order: UnitOrder::Move {
                    waypoints: vec![target_pos],
                    stance: MoveStance::Cautious,
                },
            });
        }
    }
}

/// D5-B Lightweight G/I-field Tactical FSM AI:
/// 1. Retreat/Smoke under low ammo, heavy casualties, or extreme suppression;
/// 2. Indirect Fire Support against team-spotted targets or contested objectives;
/// 3. Engage or Flank spotted hostiles (strictly respecting fog-of-war — zero cheating);
/// 4. Contest and hold strategic `ObjectiveSpec` zones biased by cover and low `I_threat`.
fn run_tactical_fsm_ai(
    world: &WorldState,
    derived: &DerivedState,
    scratch: &mut TickScratch,
    catalog: &ItemCatalog,
) {
    let max_x = (world.terrain.cols as f32) * world.terrain.geom.cell_size_m() - 8.0;
    let max_y = (world.terrain.rows as f32) * world.terrain.geom.cell_size_m() - 8.0;

    for (&uid, unit) in &world.units {
        if !unit.alive
            || unit.is_player_controlled
            || scratch.intents.contains_key(&uid)
            || unit.order != UnitOrder::Hold
        {
            continue;
        }
        let Ok(cur_cell) = world.terrain.geom.world_to_cell(unit.pos) else {
            continue;
        };
        let Ok(cur_idx) = world.terrain.idx(cur_cell) else {
            continue;
        };
        let cur_threat = team_cell_threat(world, derived, unit.team, cur_idx);

        // Gather fog-filtered known hostiles (zero omniscience cheating)
        let mut nearest_enemy: Option<(f32, u32, WorldPos)> = None;
        for (&eid, enemy) in &world.units {
            if !enemy.alive || !enemy.team.is_hostile_to(unit.team) {
                continue;
            }
            if evaluate_unit_visibility(world, enemy, unit.team, &[]) == VisTier::Hidden {
                continue;
            }
            let d = unit.pos.distance_to(enemy.pos);
            let better = nearest_enemy.is_none_or(|(bd, bid, _)| {
                d < bd - 1e-3 || ((d - bd).abs() <= 1e-3 && eid < bid)
            });
            if better {
                nearest_enemy = Some((d, eid, enemy.pos));
            }
        }

        // State 1: Tactical Withdrawal (low ammo / heavy casualties / severe suppression)
        let low_ammo = unit.max_ammo_rounds > 0 && unit.ammo_rounds * 7 < unit.max_ammo_rounds;
        let heavy_loss = (unit.max_men > 1 && unit.men * 3 <= unit.max_men)
            || (unit.max_hp > 0.0 && unit.hp < unit.max_hp * 0.32);
        let pinned_hard = unit.suppression >= 7.5;

        if low_ammo || heavy_loss || pinned_hard {
            if unit.smoke_grenades > 0 && (cur_threat > 0.45 || nearest_enemy.is_some()) {
                scratch.submit_intent(IntentCandidate {
                    unit_id: UnitId(uid),
                    source: IntentSource::Autonomy,
                    priority: 6,
                    order: UnitOrder::PopSmoke { target: unit.pos },
                });
                continue;
            }
            if let Some((_, _, epos)) = nearest_enemy {
                let dx = unit.pos.x - epos.x;
                let dy = unit.pos.y - epos.y;
                let norm = (dx * dx + dy * dy).sqrt().max(1.0);
                let retreat_pos = WorldPos::new(
                    (unit.pos.x + (dx / norm) * 48.0).clamp(8.0, max_x.max(8.0)),
                    (unit.pos.y + (dy / norm) * 48.0).clamp(8.0, max_y.max(8.0)),
                );
                if let Ok(rcell) = world.terrain.geom.world_to_cell(retreat_pos) {
                    if is_cell_passable(&world.terrain, unit.mobility, rcell) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 6,
                            order: UnitOrder::Move {
                                waypoints: vec![retreat_pos],
                                stance: MoveStance::Cautious,
                            },
                        });
                        continue;
                    }
                }
            }
        }

        // State 2: Indirect Artillery / Mortar Support
        if is_indirect_weapon(catalog, unit) && unit.ammo_rounds > 0 {
            if let Some((edist, _, epos)) = nearest_enemy {
                if edist >= 40.0 {
                    scratch.submit_intent(IntentCandidate {
                        unit_id: UnitId(uid),
                        source: IntentSource::Autonomy,
                        priority: 5,
                        order: UnitOrder::AttackPos {
                            target: epos,
                            fire_mode: FireDiscipline::FireAtWill,
                        },
                    });
                    continue;
                }
            }
            // If no direct spot yet, fire harassing barrage on contested objective
            if let Some(obj) = world
                .objectives
                .iter()
                .find(|o| {
                    world
                        .objective_states
                        .get(&o.id)
                        .is_some_and(|st| st.contested)
                        && unit.pos.distance_to(o.center) >= 48.0
                })
            {
                scratch.submit_intent(IntentCandidate {
                    unit_id: UnitId(uid),
                    source: IntentSource::Autonomy,
                    priority: 4,
                    order: UnitOrder::AttackPos {
                        target: obj.center,
                        fire_mode: FireDiscipline::Suppressive,
                    },
                });
                continue;
            }
            continue;
        }

        // State 3: Engage or Flank Spotted Hostile
        if let Some((edist, eid, epos)) = nearest_enemy {
            let vis = unit.effective_vision_m();
            let los = check_los(&world.terrain, unit.pos, epos, vis, world.night);
            if los.visible && edist <= vis * 0.85 {
                scratch.submit_intent(IntentCandidate {
                    unit_id: UnitId(uid),
                    source: IntentSource::Autonomy,
                    priority: 5,
                    order: UnitOrder::AttackUnit {
                        target: UnitId(eid),
                        chase: false,
                        fire_mode: FireDiscipline::FireAtWill,
                    },
                });
                continue;
            }
            if unit.role != UnitRole::PlatoonHq {
                // Compute deterministic left/right ±35° flanking step, choosing higher cover & lower I_threat
                let base_ang = (epos.y - unit.pos.y).atan2(epos.x - unit.pos.x);
                let step_m = 40.0f32.min(edist * 0.65);
                let mut best_flank: Option<(f32, WorldPos)> = None;
                for &offset_deg in &[-35.0f32, 35.0f32, 0.0f32] {
                    let ang = base_ang + offset_deg.to_radians();
                    let cand = WorldPos::new(
                        (unit.pos.x + ang.cos() * step_m).clamp(8.0, max_x.max(8.0)),
                        (unit.pos.y + ang.sin() * step_m).clamp(8.0, max_y.max(8.0)),
                    );
                    let Ok(ccell) = world.terrain.geom.world_to_cell(cand) else {
                        continue;
                    };
                    if !is_cell_passable(&world.terrain, unit.mobility, ccell) {
                        continue;
                    }
                    let Ok(cidx) = world.terrain.idx(ccell) else {
                        continue;
                    };
                    let cov = world.terrain.kind[cidx].cover_factor() + world.terrain.cover_bonus[cidx];
                    let thr = team_cell_threat(world, derived, unit.team, cidx);
                    let score = cov * 4.0 - thr * 3.0;
                    if best_flank.is_none_or(|(bs, _)| score > bs) {
                        best_flank = Some((score, cand));
                    }
                }
                if let Some((_, flank_pt)) = best_flank {
                    scratch.submit_intent(IntentCandidate {
                        unit_id: UnitId(uid),
                        source: IntentSource::Autonomy,
                        priority: 4,
                        order: UnitOrder::Move {
                            waypoints: vec![flank_pt],
                            stance: if cur_threat > 0.4 {
                                MoveStance::Cautious
                            } else {
                                MoveStance::Normal
                            },
                        },
                    });
                    continue;
                }
            }
        }

        // State 4: Objective Contest & Hold (combat units push unowned/contested objectives)
        if unit.role == UnitRole::PlatoonHq || world.objectives.is_empty() {
            continue;
        }
        let mut best_obj: Option<(f32, WorldPos, f32)> = None;
        for obj in &world.objectives {
            let owned_by_us = obj.owner == Some(unit.team);
            let contested = world
                .objective_states
                .get(&obj.id)
                .is_some_and(|st| st.contested);
            if owned_by_us && !contested {
                continue;
            }
            let d = unit.pos.distance_to(obj.center);
            let obj_threat = world
                .terrain
                .geom
                .world_to_cell(obj.center)
                .ok()
                .and_then(|c| world.terrain.idx(c).ok())
                .map_or(0.0, |idx| team_cell_threat(world, derived, unit.team, idx));
            let priority_bias = if contested { -60.0 } else { 0.0 };
            let score = d + obj_threat * 45.0 + priority_bias;
            if best_obj.is_none_or(|(bs, _, _)| score < bs) {
                best_obj = Some((score, obj.center, obj.radius_m));
            }
        }
        if let Some((_, center, radius_m)) = best_obj {
            if unit.pos.distance_to(center) > radius_m * 0.72 {
                scratch.submit_intent(IntentCandidate {
                    unit_id: UnitId(uid),
                    source: IntentSource::Autonomy,
                    priority: 3,
                    order: UnitOrder::Move {
                        waypoints: vec![center],
                        stance: if cur_threat > 0.35 {
                            MoveStance::Cautious
                        } else {
                            MoveStance::Normal
                        },
                    },
                });
            }
        }
    }
}
