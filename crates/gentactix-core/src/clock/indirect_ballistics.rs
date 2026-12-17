//! Parabolic indirect artillery & mortar ballistic solver (`AttackProfile.indirect == true`).
//! Bypasses horizontal line-of-sight (fires high-angle arcs over hills/forests), computes deterministic
//! CEP dispersion using `SplitMix64`, and commits each impact through `resolve_and_commit_radial_blast_with_derived`
//! (full dual-ring blast, reverse-slope shielding, multi-cell cosine craters, and `TerrainDestructionRecord`).

use crate::catalog::ItemCatalog;
use crate::clock::ballistics_field::splitmix_step;
use crate::clock::radial_blast::{
    resolve_radial_blast_micro_only, P2mBlastPayload, RadialBlastField,
};
use crate::math_ops::{WorldPos, MACRO_CELL_SIZE_M};
use crate::state::{CombatLogEntry, DerivedState, UnitRecord, WorldState};
use crate::terrain::TerrainGrid;
use crate::types::{Team, UnitId, TICK_SECONDS_F32};

const MIN_INDIRECT_DIST_M: f32 = 32.0;

#[derive(Debug, Clone)]
pub struct IndirectSalvoPlan {
    pub event_id: u64,
    pub attacker_id: UnitId,
    pub source_team: Team,
    pub aim_pos: WorldPos,
    pub rounds_fired: u32,
    pub impacts: Vec<WorldPos>,
    pub blast_radius_m: f32,
    pub peak_kpa: f32,
    pub fragments_total: u32,
    pub frag_armor_pen_mm: f32,
    pub frag_damage: f32,
    pub crater_depth_m: f32,
    pub det_seed: u64,
}

pub fn is_indirect_weapon(catalog: &ItemCatalog, unit: &UnitRecord) -> bool {
    if let Some(pidx) = unit.profile_idx {
        if let Some(prof) = catalog.compiled_profiles.get(pidx.0 as usize) {
            return prof.indirect;
        }
    }
    catalog
        .get(&unit.weapon_id)
        .and_then(|it| it.weapon.as_ref())
        .is_some_and(|w| w.indirect)
}

#[allow(clippy::too_many_arguments)]
pub fn plan_indirect_salvo(
    terrain: &TerrainGrid,
    catalog: &ItemCatalog,
    attacker: &UnitRecord,
    aim_pos: WorldPos,
    clock_seconds: u64,
    event_id: u64,
    enforce_ammo: bool,
    enforce_suppression: bool,
) -> Option<IndirectSalvoPlan> {
    let dist_m = attacker.pos.distance_to(aim_pos);
    if dist_m < MIN_INDIRECT_DIST_M {
        return None;
    }

    let prof = attacker
        .profile_idx
        .and_then(|idx| catalog.compiled_profiles.get(idx.0 as usize))
        .cloned()
        .or_else(|| {
            let mount_refs: Vec<&str> = attacker.mount_ids.iter().map(String::as_str).collect();
            let r = catalog
                .resolve_attack_profile(
                    &attacker.weapon_id,
                    &attacker.ammo_id,
                    attacker.fuze_id.as_deref(),
                    &mount_refs,
                )
                .ok()?;
            let indirect = catalog
                .get(&attacker.weapon_id)
                .and_then(|it| it.weapon.as_ref())
                .is_some_and(|w| w.indirect);
            Some(crate::catalog::CompactAttackProfile {
                combat_rpm: r.combat_rpm,
                base_accuracy: r.base_accuracy,
                acc_decay_coeff: r.acc_decay_coeff,
                dmg_decay_coeff: r.dmg_decay_coeff,
                damage: r.damage,
                armor_pen_mm: r.armor_pen_mm,
                frag_radius_m: r.frag_radius_m,
                ignore_trench_cover: r.ignore_trench_cover,
                is_dud: r.is_dud,
                indirect,
                post_armor_spall_kill: false,
            })
        })?;

    if !prof.indirect || prof.is_dud {
        return None;
    }

    let supp_mult = if enforce_suppression {
        (1.0 - attacker.suppression * 0.08).clamp(0.35, 1.0)
    } else {
        1.0
    };
    let raw_rounds = ((prof.combat_rpm.max(2.0) * (TICK_SECONDS_F32 / 60.0)) * supp_mult)
        .round()
        .clamp(1.0, 6.0) as u32;
    let rounds_fired = if enforce_ammo {
        raw_rounds.min(attacker.ammo_rounds)
    } else {
        raw_rounds
    };
    if rounds_fired == 0 {
        return None;
    }

    // Parabolic CEP dispersion grows smoothly with range and crew suppression
    let cep_m = (8.0 + dist_m * 0.025) * (1.0 + attacker.suppression * 0.12);
    let max_x = (terrain.cols as f32) * terrain.geom.cell_size_m() - 1.0;
    let max_y = (terrain.rows as f32) * terrain.geom.cell_size_m() - 1.0;

    let mut seed = clock_seconds
        .wrapping_mul(0x9e3779b97f4a7c15)
        ^ (attacker.id.0 as u64).wrapping_mul(0xbf58476d1ce4e5b9)
        ^ event_id;
    let mut impacts = Vec::with_capacity(rounds_fired as usize);
    for _ in 0..rounds_fired {
        seed = splitmix_step(seed.wrapping_add(0x9e3779b97f4a7c15));
        let u1 = ((seed >> 40) as f32) / ((1u32 << 24) as f32);
        seed = splitmix_step(seed.wrapping_add(0x9e3779b97f4a7c15));
        let u2 = ((seed >> 40) as f32) / ((1u32 << 24) as f32);
        let radius = cep_m * u1.sqrt();
        let theta = u2 * std::f32::consts::TAU;
        let ix = (aim_pos.x + radius * theta.cos()).clamp(1.0, max_x.max(1.0));
        let iy = (aim_pos.y + radius * theta.sin()).clamp(1.0, max_y.max(1.0));
        impacts.push(WorldPos::new(ix, iy));
    }

    let blast_radius_m = prof.frag_radius_m.clamp(10.0, MACRO_CELL_SIZE_M);
    let ap_dmg = prof.damage[0].max(16.0);
    let destr_dmg = prof.damage[4].max(24.0);
    let peak_kpa = (55.0 + destr_dmg * 1.4).clamp(60.0, 260.0);
    let fragments_total = (40.0 + ap_dmg * 1.8).clamp(48.0, 240.0) as u32;
    let crater_depth_m = (destr_dmg / 55.0).clamp(0.45, 2.2);

    Some(IndirectSalvoPlan {
        event_id,
        attacker_id: attacker.id,
        source_team: attacker.team,
        aim_pos,
        rounds_fired,
        impacts,
        blast_radius_m,
        peak_kpa,
        fragments_total,
        frag_armor_pen_mm: prof.armor_pen_mm.max(12.0),
        frag_damage: (ap_dmg * 0.42).clamp(12.0, 45.0),
        crater_depth_m,
        det_seed: seed,
    })
}

/// Resolves all rounds of an indirect salvo via microscopic Lagrangian kill first and appends
/// their residual energy/threat payloads into the Stage-10 `BlastId`-ordered P2M batch.
pub fn commit_indirect_salvo_into_p2m(
    world: &mut WorldState,
    derived: &DerivedState,
    salvo: &IndirectSalvoPlan,
    tick_logs: &mut Vec<CombatLogEntry>,
    next_blast_id: &mut u32,
    p2m_payloads: &mut Vec<P2mBlastPayload>,
) -> u16 {
    if world.ruleset.enforce_ammo_consumption {
        if let Some(att) = world.units.get_mut(&salvo.attacker_id.0) {
            att.ammo_rounds = att.ammo_rounds.saturating_sub(salvo.rounds_fired);
        }
    }

    let threat_teams = match salvo.source_team {
        Team::Red => [false, true],
        Team::Blue => [true, false],
        Team::Neutral => [true, true],
    };

    let mut total_cas: u16 = 0;
    let mut total_hp: f32 = 0.0;
    let mut total_supp: f32 = 0.0;
    let mut primary_target: Option<UnitId> = None;
    let mut primary_dist: f32 = 0.0;

    for (idx, &impact_pos) in salvo.impacts.iter().enumerate() {
        let blast_id = *next_blast_id;
        *next_blast_id = next_blast_id.saturating_add(1);
        let burst_z = world.terrain.elevation_at(impact_pos).unwrap_or(0.0) + 0.4;
        let (tot, payload_opt) = resolve_radial_blast_micro_only(
            world,
            Some(derived),
            world.tick,
            blast_id,
            threat_teams,
            &RadialBlastField {
                source_id: salvo.attacker_id,
                center: impact_pos,
                burst_z,
                radius_m: salvo.blast_radius_m,
                peak_kpa: salvo.peak_kpa,
                fragments_total: salvo.fragments_total,
                frag_armor_pen_mm: salvo.frag_armor_pen_mm,
                frag_damage: salvo.frag_damage,
                crater_depth_m: salvo.crater_depth_m,
                det_seed: salvo.det_seed ^ ((idx as u64).wrapping_mul(0x94d049bb133111eb)),
            },
        );
        if let Some(payload) = payload_opt {
            p2m_payloads.push(payload);
        }
        total_cas = total_cas.saturating_add(tot.casualties);
        total_hp += tot.hp_loss;
        total_supp += tot.suppression_add;
        if primary_target.is_none() && tot.primary_target_id.is_some() {
            primary_target = tot.primary_target_id;
            primary_dist = tot.primary_dist_m;
        }
    }

    let entry = CombatLogEntry {
        tick: world.tick,
        actor_id: salvo.attacker_id,
        target_id: primary_target,
        kind: "indirect_fire".into(),
        dist_m: primary_dist,
        casualties: total_cas,
        hp_loss: total_hp,
        suppression_add: total_supp.max(0.8),
        ammo_spent: salvo.rounds_fired,
        message: format!(
            "indirect salvo {} rds near ({:.0},{:.0}) cas={}",
            salvo.rounds_fired, salvo.aim_pos.x, salvo.aim_pos.y, total_cas
        ),
    };
    world.combat_logs.push(entry.clone());
    tick_logs.push(entry);
    total_cas
}
