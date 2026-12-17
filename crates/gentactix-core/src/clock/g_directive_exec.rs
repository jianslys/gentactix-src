//! Stage 4 active G-field directive evaluator (`ActiveGDirective`) running on each unit's own step phase.

use crate::clock::pathfinding::find_path_world;
use crate::directives::{
    BuildInstanceTemplate, CableLinkRecord, CommandDirectiveKind, PromotedGeometryKind,
    RetreatDoctrine,
};
use crate::math_ops::{CellCoord, LifeChannel, WorldPos};
use crate::state::{DerivedState, IntentCandidate, IntentSource, TickScratch, WorldState};
use crate::step_cache::WorldInstanceKind;
use crate::time_machine::mix_time_unit_hash;
use crate::types::{EngineerWorkKind, MoveStance, Team, UnitId, UnitOrder, TICK_SECONDS_F32};

fn point_in_poly_2d(p: WorldPos, poly: &[WorldPos]) -> bool {
    if poly.len() < 3 {
        return false;
    }
    let mut inside = false;
    let mut j = poly.len() - 1;
    for i in 0..poly.len() {
        let a = poly[i];
        let b = poly[j];
        if (a.y > p.y) != (b.y > p.y) {
            let x_int = (b.x - a.x) * (p.y - a.y) / (b.y - a.y + 1e-6) + a.x;
            if p.x < x_int {
                inside = !inside;
            }
        }
        j = i;
    }
    inside
}

fn poly_centroid(pts: &[WorldPos]) -> WorldPos {
    if pts.is_empty() {
        return WorldPos::new(0.0, 0.0);
    }
    let mut sx = 0.0f32;
    let mut sy = 0.0f32;
    for p in pts {
        sx += p.x;
        sy += p.y;
    }
    let n = pts.len() as f32;
    WorldPos::new(sx / n, sy / n)
}

fn sample_polyline_slot(pts: &[WorldPos], slot_idx: usize, slot_count: usize) -> (WorldPos, f32) {
    if pts.is_empty() {
        return (WorldPos::new(0.0, 0.0), 0.0);
    }
    if pts.len() == 1 {
        return (pts[0], 0.0);
    }
    let mut total_len = 0.0f32;
    for w in pts.windows(2) {
        total_len += w[0].distance_to(w[1]);
    }
    let frac = if slot_count <= 1 {
        0.5
    } else {
        (slot_idx as f32 + 0.5) / (slot_count as f32)
    };
    let target_d = total_len * frac;
    let mut acc = 0.0f32;
    for w in pts.windows(2) {
        let seg = w[0].distance_to(w[1]).max(1e-4);
        if acc + seg >= target_d {
            let t = ((target_d - acc) / seg).clamp(0.0, 1.0);
            let pos = WorldPos::new(w[0].x + (w[1].x - w[0].x) * t, w[0].y + (w[1].y - w[0].y) * t);
            let tangent_rad = (w[1].y - w[0].y).atan2(w[1].x - w[0].x);
            return (pos, tangent_rad);
        }
        acc += seg;
    }
    let last = pts[pts.len() - 1];
    let prev = pts[pts.len() - 2];
    (last, (last.y - prev.y).atan2(last.x - prev.x))
}

fn clamp_to_world(pos: WorldPos, world: &WorldState) -> WorldPos {
    let ext = world.terrain.geom.world_extent_m();
    let ox = world.terrain.geom.origin_m[0];
    let oy = world.terrain.geom.origin_m[1];
    WorldPos::new(
        pos.x.clamp(ox + 2.0, ox + ext[0] - 2.0),
        pos.y.clamp(oy + 2.0, oy + ext[1] - 2.0),
    )
}

fn resolve_instance_pos(world: &WorldState, inst_id: &str, fallback: WorldPos) -> WorldPos {
    if let Some(raw) = inst_id.strip_prefix("unit:") {
        if let Ok(uid) = raw.parse::<u32>() {
            if let Some(u) = world.units.get(&uid).filter(|u| u.alive) {
                return u.pos;
            }
        }
    } else if let Some(raw) = inst_id.strip_prefix("inst:") {
        if let Ok(iid) = raw.parse::<u64>() {
            if let Some(inst) = world.world_instances.get(&iid).filter(|i| i.active) {
                return inst.pos;
            }
        }
    } else if let Some(cmd_id) = inst_id.strip_prefix("build:") {
        if let Some(cmd) = world
            .tactical_plan
            .promoted_commands
            .iter()
            .find(|c| c.id == cmd_id && !c.points.is_empty())
        {
            return cmd.points[0];
        }
    }
    fallback
}

fn move_toward_order(world: &WorldState, uid: u32, goal: WorldPos, stance: MoveStance) -> Option<UnitOrder> {
    let unit = world.units.get(&uid)?;
    let clamped = clamp_to_world(goal, world);
    let waypoints = find_path_world(&world.terrain, unit.mobility, unit.pos, clamped, 512)
        .unwrap_or_else(|| vec![clamped]);
    let mut target = waypoints.first().copied().unwrap_or(clamped);
    for &wp in &waypoints {
        if !crate::clock::pathfinding::segment_has_obstacle(&world.terrain, unit.mobility, unit.pos, wp) {
            target = wp;
        } else {
            break;
        }
    }
    Some(UnitOrder::Move {
        waypoints: vec![target],
        stance,
    })
}

pub fn evaluate_active_g_directives(
    world: &mut WorldState,
    _derived: &DerivedState,
    scratch: &mut TickScratch,
) {
    if world.active_g_directives.is_empty() {
        return;
    }

    let mut completed_keys: Vec<(String, u32)> = Vec::new();
    let mut new_buildings: Vec<(String, u32, Team, WorldPos, BuildInstanceTemplate)> = Vec::new();
    let mut new_cables: Vec<(String, u32, Team, WorldPos, WorldPos, String, String)> = Vec::new();
    let mut unit_facing_updates: Vec<(u32, f32)> = Vec::new();
    let mut unit_doctrine_updates: Vec<(u32, crate::types::FireDiscipline)> = Vec::new();
    let mut unit_suppression_relief: Vec<u32> = Vec::new();
    let mut unit_medical_aid: Vec<u32> = Vec::new();
    let mut unit_resupply_aid: Vec<u32> = Vec::new();
    let mut mine_clear_polys: Vec<Vec<WorldPos>> = Vec::new();

    let mut active_directives = std::mem::take(&mut world.active_g_directives);
    for dir in &mut active_directives {
        let uid = dir.unit_id;
        let Some(unit) = world.units.get(&uid) else {
            continue;
        };
        if !unit.alive || dir.points.is_empty() {
            continue;
        }
        let unit_pos = unit.pos;
        let unit_ammo = unit.ammo_rounds;
        let unit_max_ammo = unit.max_ammo_rounds;
        let unit_limb_scale = unit.effective_upper_limb_scale();
        let unit_callsign = unit.callsign.clone();

        // Unit self-step phase (zero double-delay on command arrival!)
        let is_step_phase = dir.activated_tick == world.tick
            || ((mix_time_unit_hash(world.tick.wrapping_mul(16), &unit_callsign) ^ (uid as u64)) & 0x1) == 0;

        let mut eff_roe = dir.doctrine.to_fire_discipline();
        if dir.doctrine.conserve_ammo == Some(true)
            && unit_max_ammo > 0
            && unit_ammo * 4 < unit_max_ammo
            && eff_roe == crate::types::FireDiscipline::FireAtWill
        {
            eff_roe = crate::types::FireDiscipline::ReturnFire;
        }
        unit_doctrine_updates.push((uid, eff_roe));

        if scratch.intents.contains_key(&uid) {
            continue;
        }

        let stance = dir.doctrine.to_move_stance();

        match dir.directive_kind {
            CommandDirectiveKind::Move | CommandDirectiveKind::Retreat | CommandDirectiveKind::Overwatch => {
                let is_flee = dir.directive_kind == CommandDirectiveKind::Retreat
                    && dir.doctrine.retreat_mode == Some(RetreatDoctrine::Flee);
                let eff_stance = if is_flee { MoveStance::Fast } else { stance };
                let (slot_pos, tangent_rad) = if dir.geometry_kind == PromotedGeometryKind::Polyline {
                    sample_polyline_slot(&dir.points, dir.slot_index, dir.slot_count)
                } else {
                    (dir.points[0], 0.0)
                };
                if unit_pos.distance_to(slot_pos) <= 6.0 {
                    if dir.geometry_kind == PromotedGeometryKind::Polyline {
                        let normal_rad = tangent_rad + (dir.front_side as f32) * std::f32::consts::FRAC_PI_2;
                        unit_facing_updates.push((uid, normal_rad.to_degrees()));
                    }
                    if !is_flee {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 30,
                            order: UnitOrder::Hold,
                        });
                    }
                } else if is_step_phase || !unit.is_player_controlled || !dir.points.is_empty() {
                    if let Some(order) = move_toward_order(world, uid, slot_pos, eff_stance) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 35,
                            order,
                        });
                    }
                }
            }
            CommandDirectiveKind::Fire => {
                if dir.end_tick.is_some_and(|et| world.tick >= et)
                    || dir.heavy_rounds_remaining == Some(0)
                {
                    completed_keys.push((dir.command_id.clone(), uid));
                    continue;
                }
                if is_step_phase || dir.end_tick.is_some() || dir.heavy_rounds_remaining.is_some() {
                    let tgt = clamp_to_world(dir.points[0], world);
                    scratch.submit_intent(IntentCandidate {
                        unit_id: UnitId(uid),
                        source: IntentSource::Autonomy,
                        priority: 45,
                        order: UnitOrder::AttackPos {
                            target: tgt,
                            fire_mode: eff_roe,
                        },
                    });
                    if let Some(rem) = &mut dir.heavy_rounds_remaining {
                        *rem = rem.saturating_sub(1);
                    }
                }
            }
            CommandDirectiveKind::BuildInstance => {
                let target = clamp_to_world(dir.points[0], world);
                if unit_pos.distance_to(target) > 8.0 {
                    if let Some(order) = move_toward_order(world, uid, target, stance) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 40,
                            order,
                        });
                    }
                } else {
                    dir.work_progress_sec += TICK_SECONDS_F32 * (0.6 + 0.4 * unit_limb_scale);
                    if dir.work_progress_sec >= 16.0 {
                        let tpl = dir.build_instance_template.unwrap_or(BuildInstanceTemplate::Foxhole);
                        new_buildings.push((dir.command_id.clone(), uid, dir.team, target, tpl));
                        completed_keys.push((dir.command_id.clone(), uid));
                    }
                }
            }
            CommandDirectiveKind::LayCable => {
                let fallback_a = dir.points.first().copied().unwrap_or(unit_pos);
                let fallback_b = dir.points.get(1).copied().unwrap_or(fallback_a);
                let [id_a, id_b] = dir
                    .cable_instance_ids
                    .clone()
                    .unwrap_or_else(|| ["pt:a".into(), "pt:b".into()]);
                let pos_a = resolve_instance_pos(world, &id_a, fallback_a);
                let pos_b = resolve_instance_pos(world, &id_b, fallback_b);
                if dir.cable_stage == 0 {
                    if unit_pos.distance_to(pos_a) <= 12.0 {
                        dir.cable_stage = 1;
                    } else if let Some(order) = move_toward_order(world, uid, pos_a, stance) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 42,
                            order,
                        });
                    }
                }
                if dir.cable_stage == 1 {
                    if unit_pos.distance_to(pos_b) <= 12.0 {
                        new_cables.push((dir.command_id.clone(), uid, dir.team, pos_a, pos_b, id_a, id_b));
                        completed_keys.push((dir.command_id.clone(), uid));
                    } else if let Some(order) = move_toward_order(world, uid, pos_b, stance) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 42,
                            order,
                        });
                    }
                }
            }
            CommandDirectiveKind::Patrol
            | CommandDirectiveKind::Rest
            | CommandDirectiveKind::Demine
            | CommandDirectiveKind::LayMines
            | CommandDirectiveKind::Construct
            | CommandDirectiveKind::Medical
            | CommandDirectiveKind::Resupply => {
                let center = clamp_to_world(poly_centroid(&dir.points), world);
                let inside = point_in_poly_2d(unit_pos, &dir.points) || unit_pos.distance_to(center) <= 12.0;
                if !inside {
                    if let Some(order) = move_toward_order(world, uid, center, stance) {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 32,
                            order,
                        });
                    }
                    continue;
                }

                match dir.directive_kind {
                    CommandDirectiveKind::Patrol => {
                        let wp_idx = ((world.tick as usize) + dir.slot_index) % dir.points.len().max(1);
                        let wp = clamp_to_world(dir.points[wp_idx], world);
                        if let Some(order) = move_toward_order(world, uid, wp, stance) {
                            scratch.submit_intent(IntentCandidate {
                                unit_id: UnitId(uid),
                                source: IntentSource::Autonomy,
                                priority: 28,
                                order,
                            });
                        }
                    }
                    CommandDirectiveKind::Rest => {
                        unit_suppression_relief.push(uid);
                    }
                    CommandDirectiveKind::Demine => {
                        mine_clear_polys.push(dir.points.clone());
                    }
                    CommandDirectiveKind::LayMines => {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 30,
                            order: UnitOrder::BuildWork {
                                work: EngineerWorkKind::Minefield,
                                waypoints: vec![center],
                            },
                        });
                    }
                    CommandDirectiveKind::Construct => {
                        scratch.submit_intent(IntentCandidate {
                            unit_id: UnitId(uid),
                            source: IntentSource::Autonomy,
                            priority: 30,
                            order: UnitOrder::BuildWork {
                                work: EngineerWorkKind::FoxholeLine,
                                waypoints: dir.points.iter().take(2).copied().collect(),
                            },
                        });
                    }
                    CommandDirectiveKind::Medical => {
                        unit_medical_aid.push(uid);
                    }
                    CommandDirectiveKind::Resupply => {
                        unit_resupply_aid.push(uid);
                    }
                    _ => {}
                }
            }
        }
    }
    world.active_g_directives = active_directives;

    for (uid, disc) in unit_doctrine_updates {
        if let Some(u) = world.units.get_mut(&uid) {
            u.fire_discipline = disc;
        }
    }
    for (uid, facing_deg) in unit_facing_updates {
        if let Some(u) = world.units.get_mut(&uid) {
            u.facing_deg = facing_deg;
        }
    }
    for uid in unit_suppression_relief {
        if let Some(u) = world.units.get_mut(&uid) {
            u.suppression = (u.suppression - 0.15).max(0.0);
            u.morale = (u.morale + 0.03).min(1.0);
        }
    }
    for uid in unit_medical_aid {
        if let Some(u) = world.units.get_mut(&uid) {
            u.hp = (u.hp + 2.0).min(u.max_hp);
            for s in &mut u.soldiers {
                if s.alive {
                    s.hp = (s.hp + 3.0).min(100.0);
                }
            }
        }
    }
    for uid in unit_resupply_aid {
        if let Some(u) = world.units.get_mut(&uid) {
            u.ammo_rounds = (u.ammo_rounds + 30).min(u.max_ammo_rounds);
        }
    }
    for poly in mine_clear_polys {
        let mut min_x = f32::MAX;
        let mut max_x = f32::MIN;
        let mut min_y = f32::MAX;
        let mut max_y = f32::MIN;
        for p in &poly {
            min_x = min_x.min(p.x);
            max_x = max_x.max(p.x);
            min_y = min_y.min(p.y);
            max_y = max_y.max(p.y);
        }
        if let (Ok(c0), Ok(c1)) = (
            world.terrain.geom.world_to_cell(WorldPos::new(min_x, min_y)),
            world.terrain.geom.world_to_cell(WorldPos::new(max_x, max_y)),
        ) {
            for r in c0.r.min(c1.r)..=c0.r.max(c1.r) {
                for c in c0.c.min(c1.c)..=c0.c.max(c1.c) {
                    if let Ok(idx) = world.terrain.idx(CellCoord::new(r, c)) {
                        if let Some(md) = world.terrain.mine_density.get_mut(idx) {
                            *md = (*md - 0.5).max(0.0);
                        }
                    }
                }
            }
        }
    }

    for (_cmd_id, uid, team, pos, tpl) in new_buildings {
        let (kind, label, cover_add, channel) = match tpl {
            BuildInstanceTemplate::HeavyWeapon => (WorldInstanceKind::Fortification, "heavy_weapon", 0.35, None),
            BuildInstanceTemplate::Bunker => (WorldInstanceKind::Fortification, "bunker", 0.5, None),
            BuildInstanceTemplate::Foxhole => (WorldInstanceKind::Fortification, "foxhole", 0.25, None),
            BuildInstanceTemplate::RadioPost => {
                (WorldInstanceKind::CampFacility, "radio_post", 0.15, Some(LifeChannel::Sentry))
            }
        };
        if let Ok(inst_id) = world.create_world_instance(kind, team, Some(UnitId(uid)), pos, label, 0.0, 0.0, 0.0) {
            if let Some(inst) = world.world_instances.get_mut(&inst_id) {
                inst.facility_channel = channel;
            }
        }
        if let Ok(cell) = world.terrain.geom.world_to_cell(pos) {
            if let Ok(cidx) = world.terrain.idx(cell) {
                if let Some(cb) = world.terrain.cover_bonus.get_mut(cidx) {
                    *cb = (*cb + cover_add).clamp(0.0, 1.0);
                }
            }
        }
    }

    for (_cmd_id, _uid, team, pos_a, pos_b, inst_a, inst_b) in new_cables {
        let link_id = world.alloc_instance_id();
        world.cable_links.push(CableLinkRecord {
            link_id,
            team,
            endpoint_a: pos_a,
            endpoint_b: pos_b,
            instance_a: inst_a,
            instance_b: inst_b,
            active: true,
            created_tick: world.tick,
        });
        world.unit_revision = world.unit_revision.wrapping_add(1);
    }

    if !completed_keys.is_empty() {
        world
            .active_g_directives
            .retain(|d| !completed_keys.iter().any(|(cid, uid)| d.command_id == *cid && d.unit_id == *uid));
        world.unit_revision = world.unit_revision.wrapping_add(1);
    }
}
