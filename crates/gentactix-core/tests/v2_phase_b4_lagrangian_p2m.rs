//! Phase B4 integration & bit-determinism regression suite for the Asymmetric
//! Eulerian-Lagrangian Micro-Damage & Unidirectional `N_2` P2M pipeline.
//!
//! Verifies:
//! 1. Zeroth-moment (energy conservation) & first-moment (centroid zero-drift) on `WorldState`
//!    via `3x3` `N_2` P2M + open absorbing boundary behavior + automatic `Crater` realization.
//! 2. Detachment of both direct-fire and radial-blast infantry cover from legacy 8m `cover_bonus`,
//!    replaced by continuous Lagrangian `Rock` / `Crater` `S_strip` occlusion and air-blast
//!    diffraction decoupling (`<= 70%`).
//! 3. `DerivedState` destroy/rebuild invariance and JSON save/load `authoritative_sha256` identity
//!    with `WorldInstanceKind::{Crater, Rock}` particles.
//! 4. Multi-tick 13-stage clock `authoritative_sha256` absolute bitwise consistency across
//!    1, 4, and 8 Rayon threads under concurrent blasts, direct fire, and Lagrangian cover.

use gentactix_core::clock::ballistics_lagrangian::MicroProfile;
use gentactix_core::clock::{
    commit_p2m_blast_batch_deterministic, resolve_and_commit_radial_blast_with_derived,
    resolve_radial_blast_micro_only, RadialBlastField, TickStage,
};
use gentactix_core::commands::TacticalCommand;
use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::{CellCoord, SchmidtPostureState, WorldPos, TACTICAL_CELL_SIZE_M};
use gentactix_core::ruleset::{SimRuleset, UnitSpawnSpec};
use gentactix_core::step_cache::WorldInstanceKind;
use gentactix_core::types::{FireDiscipline, MobilityKind, Team, UnitId, UnitRole};

#[allow(clippy::too_many_arguments)]
fn unit_spec(
    callsign: &str,
    team: Team,
    role: UnitRole,
    mobility: MobilityKind,
    pos: WorldPos,
    men: u16,
    hp: f32,
    wpn: &str,
    ammo: &str,
    mounts: Vec<&str>,
) -> UnitSpawnSpec {
    UnitSpawnSpec {
        callsign: callsign.into(),
        team,
        platoon_id: None,
        role,
        mobility,
        pos,
        facing_deg: 0.0,
        men,
        hp,
        armor_mm: 0.0,
        weapon_id: wpn.into(),
        ammo_id: ammo.into(),
        fuze_id: None,
        mount_ids: mounts.into_iter().map(str::to_string).collect(),
        ammo_rounds: 2000,
        smoke_grenades: 0,
        base_speed_mps: 2.0,
        vision_m: 600.0,
        base_radio_range_m: 800.0,
    }
}

#[test]
fn test_b4_p2m_zeroth_and_first_moment_conservation_and_open_absorbing_border() {
    let rs = SimRuleset::arcade_sandbox();
    let mut eng = PureEngine::new_blank(32, 32, 10.0, rs.clone()).unwrap();

    // Arbitrary sub-grid interior detonation (NOT on a cell center!)
    let bx = 101.35_f32;
    let by = 139.72_f32;
    let kill_r = 16.0_f32; // energy_scale = 16 / 8 = 2.0
    let peak_kpa = 140.0_f32;
    let expected_total_h = (peak_kpa as f64) * 2.0;

    let blast = RadialBlastField {
        source_id: UnitId(1),
        center: WorldPos::new(bx, by),
        burst_z: 10.5,
        radius_m: kill_r,
        peak_kpa,
        fragments_total: 80,
        frag_armor_pen_mm: 15.0,
        frag_damage: 12.0,
        crater_depth_m: 1.1,
        det_seed: 0xBEEF_1234,
    };
    let _ = resolve_and_commit_radial_blast_with_derived(
        &mut eng.world,
        Some(&eng.derived),
        1,
        &blast,
    );

    // 1. Verify strict 3x3 compact support, zeroth moment (energy conservation), and first moment (zero centroid drift)
    let cols = eng.world.terrain.cols;
    let rows = eng.world.terrain.rows;
    let mut non_zero_cells = 0usize;
    let mut sum_h = 0.0_f64;
    let mut mx = 0.0_f64;
    let mut my = 0.0_f64;
    for r in 0..rows {
        for c in 0..cols {
            let h = eng.world.cell_h_blast[r * cols + c] as f64;
            assert!(h >= 0.0, "cell_h_blast must remain strictly non-negative");
            if h > 0.0 {
                non_zero_cells += 1;
                let cx = (c as f64 + 0.5) * (TACTICAL_CELL_SIZE_M as f64);
                let cy = (r as f64 + 0.5) * (TACTICAL_CELL_SIZE_M as f64);
                sum_h += h;
                mx += cx * h;
                my += cy * h;
            }
        }
    }
    assert!(
        (4..=9).contains(&non_zero_cells),
        "3x3 N_2 P2M stencil must touch <= 9 cells, got {non_zero_cells}"
    );
    assert!(
        (sum_h - expected_total_h).abs() < 1e-3,
        "zeroth-moment energy conservation failed: sum_h={sum_h} vs expected={expected_total_h}"
    );
    let centroid_x = mx / sum_h;
    let centroid_y = my / sum_h;
    assert!(
        (centroid_x - bx as f64).abs() < 1e-3 && (centroid_y - by as f64).abs() < 1e-3,
        "first-moment centroid drift: got ({centroid_x:.5},{centroid_y:.5}) vs ({bx},{by})"
    );

    // 2. Verify crater was realized as a continuous Lagrangian `WorldInstanceKind::Crater`
    let crater_inst = eng
        .world
        .world_instances
        .values()
        .find(|inst| inst.kind == WorldInstanceKind::Crater && inst.active)
        .expect("blast with crater_depth_m >= 0.35 must spawn a Lagrangian Crater particle");
    assert_eq!(crater_inst.micro_profile, MicroProfile::WendlandC2);
    assert!((crater_inst.pos.x - bx).abs() < 1e-4 && (crater_inst.pos.y - by).abs() < 1e-4);

    // 3. Verify open absorbing boundary: detonation right on left edge (x = 0.0, y = 100.0)
    // discards outer 50% ghost halo energy cleanly without reflecting back or leaving -0.0.
    let mut eng_edge = PureEngine::new_blank(32, 32, 10.0, rs).unwrap();
    let edge_blast = RadialBlastField {
        source_id: UnitId(2),
        center: WorldPos::new(0.0, 100.0), // col 0 left border, row 12 center (12.5 * 8 = 100)
        burst_z: 10.5,
        radius_m: 8.0, // energy_scale = 1.0 -> total E = 100.0
        peak_kpa: 100.0,
        fragments_total: 40,
        frag_armor_pen_mm: 10.0,
        frag_damage: 10.0,
        crater_depth_m: 0.0,
        det_seed: 0xCAFE_5678,
    };
    let _ = resolve_and_commit_radial_blast_with_derived(
        &mut eng_edge.world,
        Some(&eng_edge.derived),
        1,
        &edge_blast,
    );
    let edge_sum: f64 = eng_edge.world.cell_h_blast.iter().map(|&v| v as f64).sum();
    assert!(
        (edge_sum - 50.0).abs() < 1e-3,
        "open absorbing border must retain interior 50% and discard outer 50% halo, got {edge_sum}"
    );
    for &v in &eng_edge.world.cell_h_blast {
        assert_ne!(v.to_bits(), (-0.0_f32).to_bits(), "must never emit -0.0");
    }
}

#[test]
fn test_b4_direct_fire_and_blast_decoupled_from_cover_bonus_and_shielded_by_rock_and_crater() {
    let mut rs = SimRuleset::arcade_sandbox();
    rs.enforce_suppression_posture = false;
    rs.enforce_ammo_consumption = false;

    // --- Part A: Direct-fire detachment from legacy 8m `cover_bonus` vs Lagrangian `Rock` ---
    let run_direct_fire = |legacy_cover_bonus: f32, add_rock: bool| -> (f32, u16) {
        let mut eng = PureEngine::new_blank(64, 64, 10.0, rs.clone()).unwrap();
        let red_id = eng
            .submit_command(
                TacticalCommand::SpawnUnit {
                    spec: Box::new(unit_spec(
                        "Red-MG",
                        Team::Red,
                        UnitRole::HeavyWeaponTeam,
                        MobilityKind::Foot,
                        WorldPos::new(40.0, 200.0),
                        5,
                        100.0,
                        "wpn_mg42",
                        "ammo_792x57_ss",
                        vec!["mount_lafette_42"],
                    )),
                },
                1,
            )
            .created_id
            .unwrap();
        let blue_id = eng
            .submit_command(
                TacticalCommand::SpawnUnit {
                    spec: Box::new(unit_spec(
                        "Blue-Inf",
                        Team::Blue,
                        UnitRole::InfantrySquad,
                        MobilityKind::Foot,
                        WorldPos::new(100.0, 200.0),
                        9,
                        100.0,
                        "wpn_luger_p08",
                        "ammo_9x19_m08_ball",
                        vec![],
                    )),
                },
                1,
            )
            .created_id
            .unwrap();
        eng.submit_command(
            TacticalCommand::SetFireDiscipline {
                unit_id: UnitId(blue_id),
                discipline: FireDiscipline::HoldFire,
            },
            1,
        );

        if legacy_cover_bonus > 0.0 {
            let cell = eng
                .world
                .terrain
                .geom
                .world_to_cell(WorldPos::new(100.0, 200.0))
                .unwrap();
            eng.world
                .terrain
                .mutate_cell(cell, None, None, Some(legacy_cover_bonus), None)
                .unwrap();
        }
        if add_rock {
            // Place a tall boulder right in front of the Blue squad at x=94, y=200 (r=3.0m, h=2.4m)
            eng.world
                .create_micro_cover_instance(
                    WorldInstanceKind::Rock,
                    Team::Neutral,
                    None,
                    WorldPos::new(94.0, 200.0),
                    3.0,
                    2.4,
                    MicroProfile::SemiEllipsoid,
                    "boulder_cover",
                )
                .unwrap();
        }

        eng.submit_command(
            TacticalCommand::AttackPos {
                unit_id: UnitId(red_id),
                target: WorldPos::new(100.0, 200.0),
                fire_mode: FireDiscipline::FireAtWill,
            },
            1,
        );
        eng.step_16s(Team::Red);
        let u = &eng.world.units[&blue_id];
        (u.hp, u.men)
    };

    let (hp_open, men_open) = run_direct_fire(0.0, false);
    let (hp_legacy_bonus, men_legacy_bonus) = run_direct_fire(0.95, false);
    let (hp_rock, men_rock) = run_direct_fire(0.0, true);

    assert!(hp_open < 100.0, "open-ground squad must take MG fire");
    assert_eq!(
        hp_open.to_bits(),
        hp_legacy_bonus.to_bits(),
        "direct-fire infantry damage must be 100% decoupled from legacy 8m cover_bonus"
    );
    assert_eq!(men_open, men_legacy_bonus);
    assert_eq!(
        hp_rock, 100.0,
        "tall Lagrangian Rock (S_strip = 1.0) must completely block flat MG bullets, got hp={hp_rock}"
    );
    assert_eq!(men_rock, 9);

    // --- Part B: Radial blast Rock shielding (fragment block + diffraction bypass) & Crater inner-shoulder ---
    let mut eng_blast = PureEngine::new_blank(64, 64, 10.0, rs).unwrap();
    let blast_pos = WorldPos::new(200.0, 200.0);

    // Three equidistant Blue squads at 14m from blast center:
    // 1. East (214, 200): open ground (with bogus legacy cover_bonus = 0.90 that must be ignored!)
    // 2. West (186, 200): shielded behind a tall Rock at (192, 200) (r=3.0m, h=2.4m)
    // 3. North (200, 214): standing inside a deep Wendland C^2 Crater at (200, 214) (r=4.0m, depth=1.5m)
    let id_open = eng_blast
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(unit_spec(
                    "Open-East",
                    Team::Blue,
                    UnitRole::InfantrySquad,
                    MobilityKind::Foot,
                    WorldPos::new(214.0, 200.0),
                    9,
                    108.0,
                    "wpn_luger_p08",
                    "ammo_9x19_m08_ball",
                    vec![],
                )),
            },
            1,
        )
        .created_id
        .unwrap();
    let id_rock = eng_blast
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(unit_spec(
                    "Rock-West",
                    Team::Blue,
                    UnitRole::InfantrySquad,
                    MobilityKind::Foot,
                    WorldPos::new(186.0, 200.0),
                    9,
                    108.0,
                    "wpn_luger_p08",
                    "ammo_9x19_m08_ball",
                    vec![],
                )),
            },
            1,
        )
        .created_id
        .unwrap();
    let id_crater = eng_blast
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(unit_spec(
                    "Crater-North",
                    Team::Blue,
                    UnitRole::InfantrySquad,
                    MobilityKind::Foot,
                    WorldPos::new(200.0, 214.0),
                    9,
                    108.0,
                    "wpn_luger_p08",
                    "ammo_9x19_m08_ball",
                    vec![],
                )),
            },
            1,
        )
        .created_id
        .unwrap();

    // Put Prone/Pinned posture on crater squad (h=1.0m) so inner shoulder shields deeply against airburst
    eng_blast.world.units.get_mut(&id_crater).unwrap().posture = SchmidtPostureState::Pinned;
    eng_blast.world.units.get_mut(&id_open).unwrap().posture = SchmidtPostureState::Pinned;
    eng_blast.world.units.get_mut(&id_rock).unwrap().posture = SchmidtPostureState::Pinned;

    let open_cell = eng_blast
        .world
        .terrain
        .geom
        .world_to_cell(WorldPos::new(214.0, 200.0))
        .unwrap();
    eng_blast
        .world
        .terrain
        .mutate_cell(open_cell, None, None, Some(0.90), None)
        .unwrap();

    eng_blast
        .world
        .create_micro_cover_instance(
            WorldInstanceKind::Rock,
            Team::Neutral,
            None,
            WorldPos::new(192.0, 200.0),
            3.0,
            2.4,
            MicroProfile::SemiEllipsoid,
            "west_rock",
        )
        .unwrap();
    eng_blast
        .world
        .create_micro_cover_instance(
            WorldInstanceKind::Crater,
            Team::Neutral,
            None,
            WorldPos::new(200.0, 214.0),
            4.0,
            1.5,
            MicroProfile::WendlandC2,
            "north_crater",
        )
        .unwrap();
    eng_blast.derived.rebuild_if_needed(&eng_blast.world);

    let airburst = RadialBlastField {
        source_id: UnitId(99),
        center: blast_pos,
        burst_z: 11.2, // 1.2m airburst AGL
        radius_m: 32.0,
        peak_kpa: 180.0,
        fragments_total: 180,
        frag_armor_pen_mm: 20.0,
        frag_damage: 18.0,
        crater_depth_m: 0.8,
        det_seed: 0xDEAD_BEEF,
    };
    let _ = resolve_and_commit_radial_blast_with_derived(
        &mut eng_blast.world,
        Some(&eng_blast.derived),
        1,
        &airburst,
    );

    let u_open = &eng_blast.world.units[&id_open];
    let u_rock = &eng_blast.world.units[&id_rock];
    let u_crater = &eng_blast.world.units[&id_crater];

    assert!(u_open.hp < 95.0, "open squad must take heavy fragment damage, got {}", u_open.hp);
    assert_eq!(
        u_rock.hp, 108.0,
        "tall Rock must block straight-line fragments (S_strip = 1.0), got hp={}",
        u_rock.hp
    );
    assert!(
        u_rock.suppression > 0.25,
        "air-blast diffraction bypass must still suppress behind rock (capped at 70%), got supp={}",
        u_rock.suppression
    );
    assert!(
        u_crater.hp > u_open.hp + 10.0,
        "Wendland C^2 crater inner-shoulder must shield squad better than open ground: crater hp={} vs open hp={}",
        u_crater.hp,
        u_open.hp
    );
}

#[test]
fn test_b4_derived_rebuild_invariance_and_save_load_roundtrip_with_micro_instances() {
    let mut eng = PureEngine::new_blank(32, 32, 12.0, SimRuleset::arcade_sandbox()).unwrap();
    eng.world
        .create_micro_cover_instance(
            WorldInstanceKind::Crater,
            Team::Neutral,
            None,
            WorldPos::new(66.5, 74.25),
            3.5,
            1.2,
            MicroProfile::WendlandC2,
            "shell_crater_1",
        )
        .unwrap();
    eng.world
        .create_micro_cover_instance(
            WorldInstanceKind::Rock,
            Team::Neutral,
            None,
            WorldPos::new(71.0, 74.25),
            2.2,
            1.8,
            MicroProfile::SemiEllipsoid,
            "granite_rock_1",
        )
        .unwrap();

    eng.derived.rebuild_if_needed(&eng.world);
    let snap_before = eng.derived.spatial_obstacle_buckets.clone();
    let q_before = eng
        .derived
        .query_obstacles_in_radius(&eng.world, WorldPos::new(68.0, 74.0), 10.0);
    assert_eq!(q_before.len(), 2);

    // Destroy DerivedState and rebuild from scratch -> must be bit-identical
    eng.derived.invalidate();
    assert!(eng.derived.rebuild_if_needed(&eng.world));
    assert_eq!(eng.derived.spatial_obstacle_buckets, snap_before);
    assert_eq!(
        eng.derived
            .query_obstacles_in_radius(&eng.world, WorldPos::new(68.0, 74.0), 10.0),
        q_before
    );

    // JSON save/load roundtrip preserves authoritative_sha256 bit-for-bit
    let sha_before = eng.world.authoritative_sha256();
    let saved = eng.save_json().unwrap();
    let mut eng2 = PureEngine::new_blank(8, 8, 0.0, SimRuleset::arcade_sandbox()).unwrap();
    eng2.load_json(&saved).unwrap();
    assert_eq!(eng2.world.authoritative_sha256(), sha_before);
    assert_eq!(
        eng2.derived
            .query_obstacles_in_radius(&eng2.world, WorldPos::new(68.0, 74.0), 10.0),
        q_before
    );
}

#[test]
fn test_b4_13_stage_clock_multithreaded_1_4_8_authoritative_sha256_bitwise_identical() {
    let run_scenario = |threads: usize| -> Vec<String> {
        let pool = rayon::ThreadPoolBuilder::new()
            .num_threads(threads)
            .build()
            .expect("create rayon thread pool");
        pool.install(|| {
            let mut rs = SimRuleset::arcade_sandbox();
            rs.enforce_suppression_posture = true;
            rs.enforce_ammo_consumption = true;
            let mut eng = PureEngine::new_blank(64, 64, 15.0, rs).unwrap();

            // Preload zone around the battlefield so individual SoldierInstances participate
            eng.submit_command(
                TacticalCommand::AddPreloadZone {
                    center: WorldPos::new(220.0, 220.0),
                    radius_m: 120.0,
                },
                1,
            );

            // Seed multiple Lagrangian Rock & Crater particles (including overlapping pairs)
            for i in 0..8u32 {
                let fx = 160.0 + (i as f32) * 14.5;
                let fy = 216.0 + ((i % 3) as f32 - 1.0) * 5.0;
                let kind = if i % 2 == 0 {
                    WorldInstanceKind::Rock
                } else {
                    WorldInstanceKind::Crater
                };
                eng.world
                    .create_micro_cover_instance(
                        kind,
                        Team::Neutral,
                        None,
                        WorldPos::new(fx, fy),
                        3.2,
                        1.3,
                        MicroProfile::WendlandC2,
                        format!("cover_{i}"),
                    )
                    .unwrap();
            }

            // Spawn Red direct-fire MGs + mortar battery + Blue defending squads
            let mut red_mgs = Vec::new();
            for k in 0..4u32 {
                let uid = eng
                    .submit_command(
                        TacticalCommand::SpawnUnit {
                            spec: Box::new(unit_spec(
                                &format!("Red-MG-{k}"),
                                Team::Red,
                                UnitRole::HeavyWeaponTeam,
                                MobilityKind::Foot,
                                WorldPos::new(110.0, 196.0 + (k as f32) * 16.0),
                                5,
                                100.0,
                                "wpn_mg42",
                                "ammo_792x57_ss",
                                vec!["mount_lafette_42"],
                            )),
                        },
                        1,
                    )
                    .created_id
                    .unwrap();
                red_mgs.push(uid);
            }
            for k in 0..4u32 {
                let uid = eng
                    .submit_command(
                        TacticalCommand::SpawnUnit {
                            spec: Box::new(unit_spec(
                                &format!("Blue-Def-{k}"),
                                Team::Blue,
                                UnitRole::InfantrySquad,
                                MobilityKind::Foot,
                                WorldPos::new(230.0 + (k as f32) * 10.0, 198.0 + (k as f32) * 14.0),
                                9,
                                108.0,
                                "wpn_luger_p08",
                                "ammo_9x19_m08_ball",
                                vec![],
                            )),
                        },
                        1,
                    )
                    .created_id
                    .unwrap();
                eng.submit_command(
                    TacticalCommand::SetFireDiscipline {
                        unit_id: UnitId(uid),
                        discipline: FireDiscipline::ReturnFire,
                    },
                    1,
                );
            }

            // Schedule multiple timed detonations + direct fire orders
            for (idx, &rid) in red_mgs.iter().enumerate() {
                eng.submit_command(
                    TacticalCommand::AttackPos {
                        unit_id: UnitId(rid),
                        target: WorldPos::new(240.0, 200.0 + (idx as f32) * 14.0),
                        fire_mode: FireDiscipline::FireAtWill,
                    },
                    1,
                );
                eng.submit_command(
                    TacticalCommand::ScheduleTimedCharge {
                        unit_id: UnitId(rid),
                        pos: WorldPos::new(228.5 + (idx as f32) * 9.25, 204.3 + (idx as f32) * 11.7),
                        delay_ticks: 2 + (idx as u64 % 3),
                        blast_radius_m: 28.0,
                        blast_kpa: 155.0,
                        crater_depth_m: 1.4,
                    },
                    1,
                );
            }

            // Also test a 20-blast parallel P2M batch directly on the world (hits parallel n >= 16 branch!)
            eng.derived.rebuild_if_needed(&eng.world);
            let mut batch_payloads = Vec::with_capacity(20);
            for bid in (1..=20u32).rev() {
                // Deliberately insert in reverse BlastId order to prove canonical sorting!
                let bx = 180.25 + (bid as f32) * 4.37;
                let by = 190.75 + ((bid * 7) % 13) as f32 * 5.13;
                let (_, p_opt) = resolve_radial_blast_micro_only(
                    &mut eng.world,
                    Some(&eng.derived),
                    0,
                    bid,
                    [false, true],
                    &RadialBlastField {
                        source_id: UnitId(red_mgs[0]),
                        center: WorldPos::new(bx, by),
                        burst_z: 15.6,
                        radius_m: 16.0,
                        peak_kpa: 95.0 + (bid as f32) * 3.0,
                        fragments_total: 40,
                        frag_armor_pen_mm: 12.0,
                        frag_damage: 8.0,
                        crater_depth_m: 0.45,
                        det_seed: 0x9988_7766 ^ (bid as u64),
                    },
                );
                if let Some(p) = p_opt {
                    batch_payloads.push(p);
                }
            }
            commit_p2m_blast_batch_deterministic(&mut eng.world, &mut batch_payloads);

            let mut hashes = Vec::with_capacity(8);
            for _ in 0..8 {
                let out = eng.step_16s(Team::Red);
                assert_eq!(out.report.stages_executed, TickStage::ALL);
                assert!(eng.scratch.is_completely_empty());
                hashes.push(out.report.authoritative_sha256);
            }
            hashes
        })
    };

    let h1 = run_scenario(1);
    let h4 = run_scenario(4);
    let h8 = run_scenario(8);

    assert_eq!(h1.len(), 8);
    for tick_idx in 0..8 {
        assert_eq!(
            h1[tick_idx], h4[tick_idx],
            "tick {} authoritative_sha256 mismatch: 1-thread vs 4-thread",
            tick_idx + 1
        );
        assert_eq!(
            h1[tick_idx], h8[tick_idx],
            "tick {} authoritative_sha256 mismatch: 1-thread vs 8-thread",
            tick_idx + 1
        );
    }

    // Verify CellCoord sanity check untouched
    let _ = CellCoord::new(0, 0);
}
