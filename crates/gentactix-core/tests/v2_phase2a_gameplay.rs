use gentactix_core::commands::TacticalCommand;
use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::WorldPos;
use gentactix_core::ruleset::{
    ObjectiveSpec, ScenarioImportSpec, ScenarioSpec, SimRuleset, TerrainSourceSpec, UnitSpawnSpec,
};
use gentactix_core::state::MissionOutcome;
use gentactix_core::terrain::TerrainKind;
use gentactix_core::types::{MobilityKind, Team, UnitId, UnitRole};
use std::path::Path;

#[test]
fn test_phase2a_demo_1943_platoon_scenario_and_fsm_ai() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ai_skirmish_fixture.json");
    let raw = std::fs::read_to_string(&path).expect("ai_skirmish_fixture.json must exist");
    let spec: ScenarioImportSpec =
        serde_json::from_str(&raw).expect("ai_skirmish_fixture.json must parse");

    let mut eng = PureEngine::from_scenario_import(&spec).expect("sandbox scenario must build");
    assert_eq!(eng.world.units.len(), 10);
    assert_eq!(eng.world.objectives.len(), 3);
    assert_eq!(eng.world.scenario_meta.theater_label, "测试沙盘");
    assert_eq!(eng.world.mission_status.outcome, MissionOutcome::Ongoing);

    // Record Blue combat squad #7 initial position before stepping
    let blue_start = eng.world.units[&7].pos;
    // Save snapshot before stepping to verify FSM AI bit-exact determinism on reload
    let saved = eng.save_json().expect("save_json must succeed");

    let _ = eng.step_n_ticks(6, Team::Red);
    let blue_after = eng.world.units[&7].pos;
    assert!(
        blue_after.distance_to(blue_start) > 10.0,
        "D5-B Tactical FSM AI must autonomously maneuver Blue OpFor squad #7 toward objectives (moved {:.2}m)",
        blue_after.distance_to(blue_start)
    );
    let sha_a = eng.authoritative_sha256();

    // Reload saved tick 0 and replay 6 ticks -> must be bit-identical
    eng.load_json(&saved).expect("load_json must succeed");
    let _ = eng.step_n_ticks(6, Team::Red);
    let sha_b = eng.authoritative_sha256();
    assert_eq!(sha_a, sha_b, "D5-B FSM AI must remain 100% bit-deterministic across save/load");
}

#[test]
fn test_phase2a_indirect_mortar_fires_over_ridge_and_records_craters() {
    let rows = 48usize;
    let cols = 48usize;
    let mut elevation_m = vec![0.0f32; rows * cols];
    let mut cells = vec![TerrainKind::Plain; rows * cols];
    // Erect a 45m tall impassable mountain ridge across col 20..=22 blocking 100% of direct LOS
    for r in 0..rows {
        for c in 20..=22 {
            elevation_m[r * cols + c] = 45.0;
            cells[r * cols + c] = TerrainKind::Mountain;
        }
    }

    let mut ruleset = SimRuleset::tactical_standard();
    ruleset.enable_time_machine_deferral = false;
    ruleset.enable_g_field_autonomy = false;
    ruleset.enforce_fog_of_war = false;

    let spec = ScenarioSpec {
        name: "indirect_ridge_test".into(),
        epoch_seconds: 1700000000,
        night: false,
        ruleset,
        terrain: TerrainSourceSpec::InlineGrid {
            rows,
            cols,
            elevation_m,
            cells,
        },
        platoons: vec![],
        units: vec![
            UnitSpawnSpec {
                callsign: "Mortar-81".into(),
                team: Team::Red,
                platoon_id: None,
                role: UnitRole::HeavyWeaponTeam,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(96.0, 192.0),
                facing_deg: 0.0,
                men: 4,
                hp: 100.0,
                armor_mm: 0.0,
                weapon_id: "wpn_grw34".into(),
                ammo_id: "ammo_80_wgr34_he".into(),
                fuze_id: Some("fuze_wgrz38".into()),
                mount_ids: vec![],
                ammo_rounds: 30,
                smoke_grenades: 0,
                base_speed_mps: 1.3,
                vision_m: 300.0,
                base_radio_range_m: 800.0,
            },
            UnitSpawnSpec {
                callsign: "Blue-Target".into(),
                team: Team::Blue,
                platoon_id: None,
                role: UnitRole::InfantrySquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(264.0, 192.0),
                facing_deg: 180.0,
                men: 9,
                hp: 120.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 300,
                smoke_grenades: 0,
                base_speed_mps: 1.6,
                vision_m: 300.0,
                base_radio_range_m: 600.0,
            },
        ],
        objectives: vec![],
    };

    let mut eng = PureEngine::from_scenario(&spec).expect("indirect scenario must build");
    let target_pos = WorldPos::new(264.0, 192.0);
    // Confirm direct LOS is 100% blocked by the 45m ridge
    let los = eng.preview_los(WorldPos::new(96.0, 192.0), target_pos, 400.0);
    assert!(!los.visible, "45m mountain ridge must block direct LOS");

    let out = eng.submit_command(
        TacticalCommand::AttackPos {
            unit_id: UnitId(1),
            target: target_pos,
            fire_mode: Default::default(),
        },
        1,
    );
    assert!(out.accepted);

    let steps = eng.step_n_ticks(2, Team::Neutral);
    assert!(steps.iter().any(|s| s.report.fire_events > 0), "indirect mortar must fire over ridge");
    assert!(eng.world.units[&1].ammo_rounds < 30, "mortar ammo must decrement");
    assert!(
        eng.world.combat_logs.iter().any(|l| l.kind == "indirect_fire"),
        "indirect_fire combat log must be emitted"
    );
    let obs = eng.observe(Team::Neutral);
    assert!(
        !obs.terrain_destructions.is_empty(),
        "indirect mortar shells must record craters in ObservedStateView.terrain_destructions"
    );
    assert!(
        eng.world.units[&2].suppression > 0.0 || eng.world.units[&2].hp < 120.0,
        "target behind ridge must receive indirect blast suppression or damage"
    );
}

#[test]
fn test_phase2a_objective_capture_contestation_and_victory() {
    let mut ruleset = SimRuleset::tactical_standard();
    ruleset.enable_time_machine_deferral = false;
    ruleset.enable_g_field_autonomy = false;
    ruleset.enforce_fog_of_war = false;

    let spec = ScenarioSpec {
        name: "objective_capture_test".into(),
        epoch_seconds: 1700000000,
        night: false,
        ruleset,
        terrain: TerrainSourceSpec::Flat {
            rows: 32,
            cols: 32,
            base_elevation_m: 0.0,
        },
        platoons: vec![],
        units: vec![
            UnitSpawnSpec {
                callsign: "Red-Cap".into(),
                team: Team::Red,
                platoon_id: None,
                role: UnitRole::InfantrySquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(128.0, 128.0),
                facing_deg: 0.0,
                men: 9,
                hp: 120.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 300,
                smoke_grenades: 0,
                base_speed_mps: 1.6,
                vision_m: 200.0,
                base_radio_range_m: 600.0,
            },
            UnitSpawnSpec {
                callsign: "Blue-Reserve".into(),
                team: Team::Blue,
                platoon_id: None,
                role: UnitRole::InfantrySquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(220.0, 220.0),
                facing_deg: 180.0,
                men: 9,
                hp: 120.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 300,
                smoke_grenades: 0,
                base_speed_mps: 1.6,
                vision_m: 200.0,
                base_radio_range_m: 600.0,
            },
        ],
        objectives: vec![ObjectiveSpec {
            id: "obj_center".into(),
            name: "中心要点".into(),
            center: WorldPos::new(128.0, 128.0),
            radius_m: 32.0,
            owner: None,
        }],
    };

    let mut eng = PureEngine::from_scenario(&spec).expect("objective scenario must build");
    eng.world.scenario_meta.hold_ticks_required = 3;

    // 2 ticks to reach +1.0 capture progress -> Red owns obj_center
    let _ = eng.step_n_ticks(2, Team::Neutral);
    assert_eq!(eng.world.objectives[0].owner, Some(Team::Red));
    assert_eq!(eng.world.mission_status.red_objectives, 1);

    // Move Blue into same objective -> contested stalls hold progression
    eng.world.units.get_mut(&2).unwrap().pos = WorldPos::new(132.0, 128.0);
    let _ = eng.step_16s(Team::Neutral);
    assert!(eng.world.objective_states["obj_center"].contested);

    // Move Blue back out and hold 3 ticks -> RedVictory!
    eng.world.units.get_mut(&2).unwrap().pos = WorldPos::new(220.0, 220.0);
    let _ = eng.step_n_ticks(3, Team::Neutral);
    assert_eq!(eng.world.mission_status.outcome, MissionOutcome::RedVictory);
}
