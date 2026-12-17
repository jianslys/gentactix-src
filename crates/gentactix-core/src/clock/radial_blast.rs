//! `radial_blast`: Asymmetric Eulerian-Lagrangian radial explosion solver up to `256.0m`
//! (`MACRO_CELL_SIZE_M`).
//!
//! Two-stage unidirectional coupling:
//! 1. **Microscopic Lagrangian resolution first**: analytical point-to-point `S_strip` fragment
//!    occlusion + `blast_diffraction_shielding` air-blast coupling against local target entities
//!    (plus mountain-ridge reverse-slope & vehicle sector shielding), followed by crater realization
//!    as continuous `WorldInstanceKind::Crater` particles.
//! 2. **Unidirectional deterministic P2M projection second**: after casualties settle, residual
//!    blast energy and threat are mapped via `3x3` quadratic B-spline (`N_2`) stencils with 1-cell
//!    ghost halo & Barth-Jespersen positivity limiting, merged strictly in ascending canonical
//!    `BlastId` order via `scatter_p2m_deterministic`, and committed with open absorbing boundaries.

use crate::clock::ballistics_field::{
    apply_hit_delta_to_soldier_instance, apply_hit_delta_to_unit, posture_target_height_m,
    splitmix_step, terrain_blocking_floor_slope_grid, UnitHitDelta,
};
use crate::clock::ballistics_lagrangian::{
    build_p2m_deposit_with_origin, BlastEvent, MicroProfile, P2mDeposit3x3, P2mHaloGrid,
};
use crate::math_ops::{CellCoord, WorldPos, MACRO_CELL_SIZE_M, TACTICAL_CELL_SIZE_M};
use crate::state::{
    evaluate_target_lagrangian_occlusion, DerivedState, InventoryItem, SoldierId, WorldState,
};
use crate::step_cache::WorldInstanceKind;
use crate::types::{Team, UnitId};
use rayon::prelude::*;

const BLAST_AZ_BINS: usize = 16;
const TAN_22_5_F32: f32 = 0.41421356;
const TAN_67_5_F32: f32 = 2.414_213_7;

/// Dual-ring radial explosion & overpressure shockwave kernel (`R_kill` + `R_shock <= 256.0m`).
#[derive(Debug, Clone, Copy)]
pub struct RadialBlastField {
    pub source_id: UnitId,
    pub center: WorldPos,
    pub burst_z: f32,
    pub radius_m: f32,
    pub peak_kpa: f32,
    pub fragments_total: u32,
    pub frag_armor_pen_mm: f32,
    pub frag_damage: f32,
    pub crater_depth_m: f32,
    pub det_seed: u64,
}

#[derive(Debug, Default, Clone)]
pub struct AppliedCombatTotals {
    pub casualties: u16,
    pub hp_loss: f32,
    pub suppression_add: f32,
    pub primary_target_id: Option<UnitId>,
    pub primary_dist_m: f32,
}

/// Deferred unidirectional P2M payload produced after microscopic damage resolution,
/// merged strictly in ascending `blast_id` order at the end of Stage 10.
#[derive(Debug, Clone, Copy)]
pub struct P2mBlastPayload {
    pub blast_id: u32,
    pub center: WorldPos,
    pub burst_z: f32,
    pub kill_r: f32,
    pub shock_r: f32,
    pub blast_h: BlastEvent,
    pub blast_supp: BlastEvent,
    pub blast_threat: BlastEvent,
    /// Target teams receiving threat deposit `[Red, Blue]`.
    pub threat_teams: [bool; 2],
}

#[derive(Clone, Copy)]
enum BlastTargetRef {
    Unit(u32),
    Soldier(u32),
}

/// Pure algebraic 16-sector azimuth bin classifier (`0..16`), zero `libm::atan2`.
#[inline]
fn algebraic_az_bin_16(dx: f32, dy: f32) -> usize {
    let ax = dx.abs();
    let ay = dy.abs();
    let sub = if ay < ax * TAN_22_5_F32 {
        0usize
    } else if ay < ax {
        1usize
    } else if ay < ax * TAN_67_5_F32 {
        2usize
    } else {
        3usize
    };
    match (dx >= 0.0, dy >= 0.0) {
        (true, true) => sub,
        (false, true) => 7 - sub,
        (false, false) => 8 + sub,
        (true, false) => 15 - sub,
    }
}

/// Backward-compatible wrapper resolving a single `RadialBlastField` without a prebuilt `DerivedState`
/// and immediately flushing its unidirectional P2M deposit.
pub fn resolve_and_commit_radial_blast(
    world: &mut WorldState,
    tick: u64,
    blast: &RadialBlastField,
) -> AppliedCombatTotals {
    resolve_and_commit_radial_blast_with_derived(world, None, tick, blast)
}

/// Resolves a single `RadialBlastField` (microscopic Lagrangian damage first, then unidirectional
/// `3x3` `N_2` P2M projection into Eulerian registers).
pub fn resolve_and_commit_radial_blast_with_derived(
    world: &mut WorldState,
    derived_opt: Option<&DerivedState>,
    tick: u64,
    blast: &RadialBlastField,
) -> AppliedCombatTotals {
    let (totals, payload_opt) = resolve_radial_blast_micro_only(
        world,
        derived_opt,
        tick,
        1,
        [true, true],
        blast,
    );
    if let Some(payload) = payload_opt {
        let mut batch = [payload];
        commit_p2m_blast_batch_deterministic(world, &mut batch);
    }
    totals
}

/// Stage-10 Step 1: Performs purely microscopic analytical-geometry damage resolution against local
/// target entities (bypassing Eulerian `cell_h_blast`), realizes the blast crater as a continuous
/// Lagrangian `WorldInstanceKind::Crater` particle, and returns a deferred `P2mBlastPayload` for
/// canonical `BlastId`-ordered unidirectional P2M deposition.
pub fn resolve_radial_blast_micro_only(
    world: &mut WorldState,
    derived_opt: Option<&DerivedState>,
    tick: u64,
    blast_id: u32,
    threat_teams: [bool; 2],
    blast: &RadialBlastField,
) -> (AppliedCombatTotals, Option<P2mBlastPayload>) {
    let mut totals = AppliedCombatTotals::default();
    let Ok(center_cell) = world.terrain.geom.world_to_cell(blast.center) else {
        return (totals, None);
    };

    let kill_r = blast.radius_m.clamp(0.0, MACRO_CELL_SIZE_M);
    if kill_r <= 0.0 {
        return (totals, None);
    }
    let shock_r = (kill_r * 2.25).min(MACRO_CELL_SIZE_M);

    // Step 1: Collect front-to-back targets via 64m spatial buckets when `DerivedState` is up to date.
    let mut blast_targets: Vec<(f32, u8, u32, BlastTargetRef, WorldPos, bool)> = Vec::new();
    let use_derived = derived_opt.is_some_and(|d| !d.needs_rebuild(world));
    if let Some(derived) = derived_opt.filter(|_| use_derived) {
        for uid in derived.query_units_in_radius(world, blast.center, shock_r) {
            if let Some(u) = world.units.get(&uid.0) {
                if !u.alive || (!u.is_vehicle && u.preloaded_full_sim) {
                    continue;
                }
                let d = u.pos.distance_to(blast.center);
                if d <= shock_r {
                    blast_targets.push((
                        d,
                        0,
                        u.id.0,
                        BlastTargetRef::Unit(u.id.0),
                        u.pos,
                        u.is_vehicle,
                    ));
                }
            }
        }
        for sid in derived.query_soldiers_in_radius(world, blast.center, shock_r) {
            if let Some(s) = world.soldiers.get(&sid.0) {
                if !s.alive {
                    continue;
                }
                let d = s.pos.distance_to(blast.center);
                if d <= shock_r {
                    blast_targets.push((
                        d,
                        1,
                        s.id.0,
                        BlastTargetRef::Soldier(s.id.0),
                        s.pos,
                        false,
                    ));
                }
            }
        }
    } else {
        for u in world.units.values() {
            if !u.alive || (!u.is_vehicle && u.preloaded_full_sim) {
                continue;
            }
            let d = u.pos.distance_to(blast.center);
            if d <= shock_r {
                blast_targets.push((
                    d,
                    0,
                    u.id.0,
                    BlastTargetRef::Unit(u.id.0),
                    u.pos,
                    u.is_vehicle,
                ));
            }
        }
        for s in world.soldiers.values() {
            if !s.alive {
                continue;
            }
            let is_active_body = s.dismounted_from_vehicle.is_some()
                || world
                    .units
                    .get(&s.squad_id.0)
                    .is_some_and(|u| u.alive && !u.is_vehicle && u.preloaded_full_sim);
            if !is_active_body {
                continue;
            }
            let d = s.pos.distance_to(blast.center);
            if d <= shock_r {
                blast_targets.push((
                    d,
                    1,
                    s.id.0,
                    BlastTargetRef::Soldier(s.id.0),
                    s.pos,
                    false,
                ));
            }
        }
    }

    blast_targets.sort_by(|a, b| {
        a.0.total_cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.cmp(&b.2))
    });

    let mut az_solid_blocked = [false; BLAST_AZ_BINS];
    let mut spawn_corpses: Vec<(UnitId, Team, WorldPos, String, Vec<InventoryItem>)> = Vec::new();
    let enforce_posture = world.ruleset.enforce_suppression_posture;
    let mut touched_preloaded = false;
    let mut touched_non_preloaded = false;

    for (d, _, raw_id, tgt_ref, pos, is_veh) in blast_targets {
        let ridge_slope = terrain_blocking_floor_slope_grid(
            &world.terrain,
            blast.center,
            blast.burst_z,
            pos,
            d,
        );
        let z_t = world.terrain.elevation_at(pos).unwrap_or(0.0);
        let h_t = match tgt_ref {
            BlastTargetRef::Unit(uid) => world
                .units
                .get(&uid)
                .map(|u| posture_target_height_m(u.posture, u.is_vehicle))
                .unwrap_or(if is_veh { 2.5 } else { 1.4 }),
            BlastTargetRef::Soldier(sid) => world
                .soldiers
                .get(&sid)
                .map(|s| posture_target_height_m(s.posture, false))
                .unwrap_or(1.4),
        };
        let top_slope = (z_t + h_t - blast.burst_z) / d.max(2.0);
        if ridge_slope > top_slope && d > TACTICAL_CELL_SIZE_M {
            continue;
        }

        let dx = pos.x - blast.center.x;
        let dy = pos.y - blast.center.y;
        let az_bin = if d > 0.5 {
            algebraic_az_bin_16(dx, dy)
        } else {
            0
        };
        if d > 2.0 && az_solid_blocked[az_bin] {
            continue;
        }
        if is_veh && d > 1.0 {
            az_solid_blocked[az_bin] = true;
        }

        // Macro terrain canopy/building cover ONLY (detached from legacy 8m `cover_bonus`);
        // micro cover is solved continuously via Lagrangian `S_strip` (fragments) & `S_blast` (diffraction).
        let target_cell = world.terrain.geom.world_to_cell(pos).ok();
        let macro_cover = target_cell
            .and_then(|c| world.terrain.idx(c).ok())
            .map(|i| world.terrain.kind[i].cover_factor())
            .unwrap_or(0.0);
        let micro_occ = if !is_veh {
            evaluate_target_lagrangian_occlusion(
                world,
                derived_opt,
                blast.center,
                blast.burst_z as f64,
                pos,
                h_t as f64,
            )
        } else {
            Default::default()
        };
        let frag_occ = micro_occ.s_strip as f32;
        let blast_occ = micro_occ.s_blast as f32;

        if d > kill_r {
            // Outer shockwave band: ZERO fragment damage / casualties; pure overpressure shock suppression.
            let outer_t = (1.0 - (d - kill_r) / (shock_r - kill_r).max(1.0)).clamp(0.0, 1.0);
            let eff_cover = (1.0 - (1.0 - macro_cover) * (1.0 - blast_occ)).clamp(0.0, 0.85);
            let shock_supp = ((blast.peak_kpa / 95.0).clamp(0.35, 2.2)
                * outer_t
                * (1.0 - eff_cover * 0.6))
                .clamp(0.0, 2.0);
            if shock_supp <= 1e-4 {
                continue;
            }
            match tgt_ref {
                BlastTargetRef::Unit(uid) => {
                    if let Some(u) = world.units.get_mut(&uid) {
                        let mult = if u.is_vehicle { 0.45 } else { 1.0 };
                        let add = shock_supp * mult;
                        u.suppression += add;
                        if enforce_posture {
                            u.posture = u.posture.transition(u.suppression);
                        }
                        totals.suppression_add += add;
                        if !u.is_vehicle {
                            touched_non_preloaded = true;
                        }
                    }
                }
                BlastTargetRef::Soldier(sid) => {
                    if let Some(s) = world.soldiers.get_mut(&sid) {
                        s.suppression += shock_supp;
                        if enforce_posture {
                            s.posture = s.posture.transition(s.suppression);
                        }
                        totals.suppression_add += shock_supp;
                        touched_preloaded = true;
                    }
                }
            }
            continue;
        }

        // Inner lethal fragment + core overpressure ring (d <= kill_r)
        let atten = (1.0 - d / kill_r.max(1.0)).clamp(0.05, 1.0);
        let seed = splitmix_step(blast.det_seed ^ (raw_id as u64));
        let incoming_dir = if d > 1e-3 {
            [dx / d, dy / d]
        } else {
            [1.0, 0.0]
        };
        let frag_exposure = (1.0 - frag_occ).clamp(0.0, 1.0);
        let blast_exposure = (1.0 - blast_occ).clamp(0.0, 1.0);
        let frag_energy = (blast.fragments_total as f32 * 0.08 * atten).max(2.0) * blast.frag_damage;
        let blast_dmg = [
            blast.frag_damage * atten,
            1.8 * atten,
            blast.frag_damage * 0.5 * atten,
            blast.frag_damage * 0.8 * atten,
            blast.peak_kpa * atten * blast_exposure,
            0.0,
        ];

        match tgt_ref {
            BlastTargetRef::Unit(uid) => {
                let unit_hit = UnitHitDelta {
                    target_id: UnitId(uid),
                    target_soldier_id: None,
                    dist_m: d,
                    is_overhead: d <= 4.0,
                    absorbed_fraction: atten * frag_exposure,
                    rounds_absorbed: (frag_energy / 3.0).max(1.0) * frag_exposure,
                    dmg_mult: 1.0,
                    suppression_add: 1.4 * atten * (0.5 + 0.5 * blast_exposure),
                    det_seed: seed,
                };
                if let Some(u) = world.units.get_mut(&uid) {
                    let team = u.team;
                    let is_u_veh = u.is_vehicle;
                    let (cas, hp_loss, supp, corpses) = apply_hit_delta_to_unit(
                        u,
                        macro_cover,
                        enforce_posture,
                        incoming_dir,
                        blast_dmg,
                        blast.frag_armor_pen_mm,
                        0.75,
                        &unit_hit,
                    );
                    totals.casualties = totals.casualties.saturating_add(cas);
                    totals.hp_loss += hp_loss;
                    totals.suppression_add += supp;
                    if totals.primary_target_id.is_none() {
                        totals.primary_target_id = Some(UnitId(uid));
                        totals.primary_dist_m = d;
                    }
                    if !is_u_veh {
                        touched_non_preloaded = true;
                    }
                    for i in 0..corpses {
                        spawn_corpses.push((
                            UnitId(uid),
                            team,
                            pos,
                            format!("corpse_blast_{tick}_{}_{}", uid, i),
                            Vec::new(),
                        ));
                    }
                }
            }
            BlastTargetRef::Soldier(sid) => {
                let s_hit = UnitHitDelta {
                    target_id: UnitId(0),
                    target_soldier_id: Some(SoldierId(sid)),
                    dist_m: d,
                    is_overhead: d <= 4.0,
                    absorbed_fraction: atten * frag_exposure,
                    rounds_absorbed: (frag_energy / 4.5).max(1.0) * frag_exposure,
                    dmg_mult: 1.0,
                    suppression_add: 1.4 * atten * (0.5 + 0.5 * blast_exposure),
                    det_seed: seed,
                };
                if let Some(s) = world.soldiers.get_mut(&sid) {
                    let sq_id = s.squad_id;
                    let team = s.team;
                    let callsign = s.callsign.clone();
                    let (killed, hp_loss, supp, dropped) = apply_hit_delta_to_soldier_instance(
                        s,
                        macro_cover,
                        enforce_posture,
                        blast_dmg,
                        0.75,
                        &s_hit,
                    );
                    touched_preloaded = true;
                    if killed {
                        totals.casualties = totals.casualties.saturating_add(1);
                        spawn_corpses.push((
                            sq_id,
                            team,
                            pos,
                            format!("corpse_{callsign}_{tick}"),
                            dropped,
                        ));
                    }
                    totals.hp_loss += hp_loss;
                    totals.suppression_add += supp;
                    if totals.primary_target_id.is_none() {
                        totals.primary_target_id = Some(sq_id);
                        totals.primary_dist_m = d;
                    }
                }
            }
        }
    }

    for (uid, team, pos, label, inv) in spawn_corpses {
        let _ = world.create_world_instance_with_inventory(
            WorldInstanceKind::Corpse,
            team,
            Some(uid),
            pos,
            label,
            inv,
        );
    }
    if touched_preloaded {
        world.sync_all_preloaded_units(false);
    }
    if touched_non_preloaded {
        world.sync_non_preloaded_soldiers_from_units();
    }

    // Step 2: Crater realization (after damage settlement so the shell does not shield against itself).
    // Spawns a continuous Lagrangian `WorldInstanceKind::Crater` particle + updates macro visual/elevation record.
    let ground_z = world.terrain.elevation_at(blast.center).unwrap_or(0.0);
    if blast.crater_depth_m >= 1.5 {
        let r_c = (blast.crater_depth_m / 1.5).floor().clamp(1.0, 3.0) as i32;
        for dr in -r_c..=r_c {
            for dc in -r_c..=r_c {
                let d_cells = ((dr * dr + dc * dc) as f32).sqrt();
                if d_cells > (r_c as f32) + 0.15 {
                    continue;
                }
                // Pure algebraic bowl profile (zero libm::cos)
                let bowl_w = if dr == 0 && dc == 0 {
                    1.0
                } else {
                    let q = (d_cells / (r_c as f32 + 0.6)).clamp(0.0, 1.0);
                    (1.0 - q * q).clamp(0.18, 1.0)
                };
                let nc = CellCoord::new(center_cell.r + dr, center_cell.c + dc);
                let _ = world.terrain.mutate_cell(
                    nc,
                    Some(-blast.crater_depth_m.abs() * bowl_w),
                    None,
                    None,
                    Some(0.60 * bowl_w),
                );
            }
        }
    } else if blast.crater_depth_m > 0.0 {
        let _ = world.terrain.mutate_cell(
            center_cell,
            Some(-blast.crater_depth_m.abs()),
            None,
            None,
            Some(0.60),
        );
    }
    if blast.crater_depth_m >= 0.35 {
        let micro_r = (blast.crater_depth_m.abs() * 2.4).clamp(1.5, 8.0);
        let _ = world.create_micro_cover_instance(
            WorldInstanceKind::Crater,
            Team::Neutral,
            None,
            blast.center,
            micro_r,
            blast.crater_depth_m.abs(),
            MicroProfile::WendlandC2,
            format!("crater_{tick}_{blast_id}"),
        );
        world.record_terrain_destruction(
            "crater",
            blast.center,
            (blast.radius_m * 0.45).clamp(4.0, 22.0),
        );
    } else if blast.crater_depth_m > 0.0 {
        world.record_terrain_destruction(
            "scorch",
            blast.center,
            (blast.radius_m * 0.35).clamp(3.0, 14.0),
        );
    }

    // Step 3: Package deferred unidirectional P2M residual energy & threat payload.
    // Total residual blast energy scales linearly with normalized kill-zone span `clamp(kill_r / Delta, 1, 4)`
    // while strictly conserving zeroth and first moments across the 3x3 N_2 stencil.
    let z_abs = blast.burst_z as f64;
    let z_agl = (blast.burst_z - ground_z) as f64;
    let energy_scale = (kill_r / TACTICAL_CELL_SIZE_M).clamp(1.0, 4.0) as f64;
    let h_energy_f64 = (blast.peak_kpa.max(0.0) as f64) * energy_scale;
    let threat_e = 0.85 * ((blast.peak_kpa.max(0.0) as f64) / 100.0).clamp(0.4, 2.5);

    let payload = P2mBlastPayload {
        blast_id,
        center: blast.center,
        burst_z: blast.burst_z,
        kill_r,
        shock_r,
        blast_h: BlastEvent {
            id: blast_id,
            x: blast.center.x as f64,
            y: blast.center.y as f64,
            z_abs,
            z_agl,
            e_residual: h_energy_f64,
            grad_x: 0.0,
            grad_y: 0.0,
        },
        blast_supp: BlastEvent {
            id: blast_id,
            x: blast.center.x as f64,
            y: blast.center.y as f64,
            z_abs,
            z_agl,
            e_residual: 1.5,
            grad_x: 0.0,
            grad_y: 0.0,
        },
        blast_threat: BlastEvent {
            id: blast_id,
            x: blast.center.x as f64,
            y: blast.center.y as f64,
            z_abs,
            z_agl,
            e_residual: threat_e,
            grad_x: 0.0,
            grad_y: 0.0,
        },
        threat_teams,
    };

    (totals, Some(payload))
}

/// Stage-10 Step 2 (Unidirectional P2M Merge):
/// Sorts all deferred blast payloads strictly by canonical `blast_id` ascending, executes
/// `build_p2m_deposit_with_origin` (`3x3` quadratic B-spline `N_2` + Barth-Jespersen limiter)
/// into disjoint slots, merges deterministically via `scatter_p2m_deterministic` onto 1-cell
/// ghost-halo `f64` buffers, and commits interior cells into `WorldState` with **open absorbing
/// boundaries** (discarding outer ghost halo energy).
///
/// Preserves outer-ring (`kill_r < d <= shock_r`) macro air-blast suppression & sound/flash intel
/// gated by mountain-ridge reverse-slope checks, strictly without touching micro fragment damage.
pub fn commit_p2m_blast_batch_deterministic(
    world: &mut WorldState,
    payloads: &mut [P2mBlastPayload],
) {
    if payloads.is_empty() {
        return;
    }

    // Canonical ascending `BlastId` order guarantees identical floating-point accumulation
    // regardless of thread count or submission ordering.
    payloads.sort_unstable_by_key(|p| p.blast_id);

    let nx_phys = world.terrain.cols;
    let ny_phys = world.terrain.rows;
    let ox = world.terrain.geom.origin_m[0] as f64;
    let oy = world.terrain.geom.origin_m[1] as f64;

    let n = payloads.len();
    let empty_dep = P2mDeposit3x3 {
        base_gx: 0,
        base_gy: 0,
        vals: [[0.0; 3]; 3],
    };
    let mut deps_h = vec![empty_dep; n];
    let mut deps_s = vec![empty_dep; n];
    let mut deps_t = vec![empty_dep; n];

    // Two-stage Map-then-Deterministic-Merge:
    // Stage 1: Map each BlastEvent independently into its BlastId-indexed disjoint stencil slot.
    if n >= 16 {
        deps_h
            .par_iter_mut()
            .zip(deps_s.par_iter_mut())
            .zip(deps_t.par_iter_mut())
            .enumerate()
            .for_each(|(i, ((slot_h, slot_s), slot_t))| {
                let p = &payloads[i];
                *slot_h = build_p2m_deposit_with_origin(&p.blast_h, nx_phys, ny_phys, ox, oy);
                *slot_s = build_p2m_deposit_with_origin(&p.blast_supp, nx_phys, ny_phys, ox, oy);
                *slot_t = build_p2m_deposit_with_origin(&p.blast_threat, nx_phys, ny_phys, ox, oy);
            });
    } else {
        for i in 0..n {
            let p = &payloads[i];
            deps_h[i] = build_p2m_deposit_with_origin(&p.blast_h, nx_phys, ny_phys, ox, oy);
            deps_s[i] = build_p2m_deposit_with_origin(&p.blast_supp, nx_phys, ny_phys, ox, oy);
            deps_t[i] = build_p2m_deposit_with_origin(&p.blast_threat, nx_phys, ny_phys, ox, oy);
        }
    }

    // Stage 2: Deterministic BlastId-ascending scatter onto 1-cell ghost-halo `f64` grids.
    let mut halo_h = P2mHaloGrid::new(nx_phys, ny_phys);
    let mut halo_s = P2mHaloGrid::new(nx_phys, ny_phys);
    halo_h.scatter_ordered(&deps_h);
    halo_s.scatter_ordered(&deps_s);

    // Open absorbing boundary commit into `WorldState` physical cells `[1..=ny_phys][1..=nx_phys]`.
    halo_h.commit_absorbing_add_f32(&mut world.cell_h_blast);
    halo_s.commit_absorbing_add_f32(&mut world.cell_s_supp);

    // Per-team threat registers (`team_s_threat[0]` Red, `team_s_threat[1]` Blue) in BlastId order.
    let any_red_threat = payloads.iter().any(|p| p.threat_teams[0]);
    let any_blue_threat = payloads.iter().any(|p| p.threat_teams[1]);
    if any_red_threat {
        let mut halo_t0 = P2mHaloGrid::new(nx_phys, ny_phys);
        for (i, p) in payloads.iter().enumerate() {
            if p.threat_teams[0] {
                halo_t0.scatter_ordered(std::slice::from_ref(&deps_t[i]));
            }
        }
        halo_t0.commit_absorbing_add_f32(&mut world.team_s_threat[0]);
    }
    if any_blue_threat {
        let mut halo_t1 = P2mHaloGrid::new(nx_phys, ny_phys);
        for (i, p) in payloads.iter().enumerate() {
            if p.threat_teams[1] {
                halo_t1.scatter_ordered(std::slice::from_ref(&deps_t[i]));
            }
        }
        halo_t1.commit_absorbing_add_f32(&mut world.team_s_threat[1]);
    }

    // Preserve macro sound/flash intel & outer-ring `R_shock` macro air-blast suppression envelope
    // (strictly gated by ridge_slope; inner `cell_h_blast` remains pure 3x3 N_2 P2M).
    for p in payloads.iter() {
        let Ok(center_cell) = world.terrain.geom.world_to_cell(p.center) else {
            continue;
        };
        if let Ok(cidx) = world.terrain.idx(center_cell) {
            world.inject_team_intel(Team::Red, cidx, 0.35);
            world.inject_team_intel(Team::Blue, cidx, 0.35);
        }
        let r_cells = world.terrain.geom.kernel_radius_to_cell_support(p.shock_r);
        for dr in -r_cells..=r_cells {
            for dc in -r_cells..=r_cells {
                let cell = CellCoord::new(center_cell.r + dr, center_cell.c + dc);
                let Ok(cidx) = world.terrain.idx(cell) else {
                    continue;
                };
                let d = world
                    .terrain
                    .geom
                    .cell_distance_m(center_cell, cell)
                    .unwrap_or(f32::MAX);
                if d <= p.kill_r || d > p.shock_r {
                    continue;
                }
                let center_p = world.terrain.geom.cell_center_m(cell).unwrap_or(p.center);
                let ridge_slope = terrain_blocking_floor_slope_grid(
                    &world.terrain,
                    p.center,
                    p.burst_z,
                    center_p,
                    d,
                );
                let target_top_slope =
                    (world.terrain.elevation_m[cidx] + 2.0 - p.burst_z) / d.max(4.0);
                if ridge_slope > target_top_slope && d > TACTICAL_CELL_SIZE_M {
                    continue;
                }
                let outer_t =
                    (1.0 - (d - p.kill_r) / (p.shock_r - p.kill_r).max(1.0)).clamp(0.0, 1.0);
                let tail = outer_t * outer_t;
                if cidx < world.cell_s_supp.len() {
                    world.cell_s_supp[cidx] += 0.95 * tail;
                }
                world.inject_team_intel(Team::Red, cidx, 0.20 * tail);
                world.inject_team_intel(Team::Blue, cidx, 0.20 * tail);
            }
        }
    }
}
