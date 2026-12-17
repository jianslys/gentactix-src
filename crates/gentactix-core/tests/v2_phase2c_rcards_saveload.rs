use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::WorldPos;
use gentactix_core::ruleset::{
    PlatoonSpec, ScenarioImportSpec, ScenarioSpec, SimRuleset, TerrainSourceSpec, UnitSpawnSpec,
};
use gentactix_core::state::InventoryItem;
use gentactix_core::step_cache::WorldInstanceKind;
use gentactix_core::types::{MobilityKind, Team, UnitId, UnitRole};
use gentactix_core::visibility::SubordinationKind;

fn load_1943_engine() -> PureEngine {
    let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("tests/fixtures/ai_skirmish_fixture.json");
    let raw = std::fs::read_to_string(&path).expect("read ai_skirmish_fixture.json");
    let import: ScenarioImportSpec =
        serde_json::from_str(&raw).expect("parse ai_skirmish_fixture.json");
    PureEngine::from_scenario_import(&import).expect("build sandbox engine")
}

#[test]
fn phase2c_5m_gate_enforces_strict_anti_cheat_for_hostiles_allies_and_entities() {
    let mut ruleset = SimRuleset::tactical_standard();
    ruleset.enforce_fog_of_war = true;
    ruleset.enable_g_field_autonomy = false;
    ruleset.enable_time_machine_deferral = false;

    let spec = ScenarioSpec {
        name: "phase2c_5m_gate_test".into(),
        epoch_seconds: 23400,
        night: false,
        ruleset,
        terrain: TerrainSourceSpec::Flat {
            rows: 32,
            cols: 32,
            base_elevation_m: 10.0,
        },
        platoons: vec![
            PlatoonSpec {
                id: 1,
                name: "1st Platoon (Player)".into(),
                team: Team::Red,
                hq_unit_id: None,
            },
            PlatoonSpec {
                id: 2,
                name: "2nd Platoon (Neighbor Ally)".into(),
                team: Team::Red,
                hq_unit_id: None,
            },
            PlatoonSpec {
                id: 3,
                name: "OpFor Platoon".into(),
                team: Team::Blue,
                hq_unit_id: None,
            },
        ],
        units: vec![
            UnitSpawnSpec {
                callsign: "HQ-1".into(),
                team: Team::Red,
                platoon_id: Some(1),
                role: UnitRole::PlatoonHq,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(100.0, 100.0),
                facing_deg: 0.0,
                men: 4,
                hp: 40.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 200,
                smoke_grenades: 2,
                base_speed_mps: 3.0,
                vision_m: 200.0,
                base_radio_range_m: 500.0,
            },
            UnitSpawnSpec {
                callsign: "ALLY-NEIGHBOR".into(),
                team: Team::Red,
                platoon_id: Some(2),
                role: UnitRole::InfantrySquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(130.0, 100.0),
                facing_deg: 0.0,
                men: 6,
                hp: 60.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 240,
                smoke_grenades: 1,
                base_speed_mps: 3.0,
                vision_m: 180.0,
                base_radio_range_m: 350.0,
            },
            UnitSpawnSpec {
                callsign: "BLUE-POINTBLANK".into(),
                team: Team::Blue,
                platoon_id: Some(3),
                role: UnitRole::ArmoredVehicle,
                mobility: MobilityKind::Tracked,
                pos: WorldPos::new(103.0, 100.0), // 3.0m point-blank from Red HQ!
                facing_deg: 180.0,
                men: 5,
                hp: 300.0,
                armor_mm: 50.0,
                weapon_id: "wpn_mg42".into(),
                ammo_id: "ammo_792x57_pmk".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 40,
                smoke_grenades: 0,
                base_speed_mps: 6.0,
                vision_m: 200.0,
                base_radio_range_m: 500.0,
            },
        ],
        objectives: vec![],
    };

    let mut engine = PureEngine::from_scenario(&spec).expect("build 5m gate world");
    // Mark HQ as player-controlled, neighbor ally as non-player-controlled
    engine.world.units.get_mut(&1).unwrap().is_player_controlled = true;
    engine.world.units.get_mut(&2).unwrap().is_player_controlled = false;

    // Place two supply/corpse entities: one 40m away (> 5m), one 3m away (<= 5m)
    let far_id = engine
        .world
        .create_world_instance(
            WorldInstanceKind::Corpse,
            Team::Blue,
            None,
            WorldPos::new(116.0, 100.0),
            "fallen_enemy_far",
            0.0,
            0.0,
            0.0,
        )
        .expect("create far corpse");
    engine
        .world
        .world_instances
        .get_mut(&far_id)
        .unwrap()
        .inventory
        .push(InventoryItem::new("item_erkennungsmarke", 1, Some("BLUE-FAR".into())));

    let near_id = engine
        .world
        .create_world_instance(
            WorldInstanceKind::Corpse,
            Team::Blue,
            None,
            WorldPos::new(102.0, 100.0),
            "fallen_enemy_near",
            0.0,
            0.0,
            0.0,
        )
        .expect("create near corpse");
    engine
        .world
        .world_instances
        .get_mut(&near_id)
        .unwrap()
        .inventory
        .push(InventoryItem::new("item_erkennungsmarke", 1, Some("BLUE-NEAR".into())));

    // 1. ActiveHostile at 3.0m point-blank STILL NEVER opens 5m gate & NEVER leaks vehicle_damage!
    let hostile_detail = engine
        .observe_unit_detail(Team::Red, UnitId(3))
        .expect("point-blank enemy vehicle is visible");
    assert_eq!(hostile_detail.subordination, Some(SubordinationKind::ActiveHostile));
    assert_eq!(hostile_detail.within_5m_gate, Some(false));
    assert!(
        hostile_detail.vehicle_damage.is_none(),
        "ActiveHostile vehicle MUST NOT leak internal 8 subsystems even at 3m!"
    );
    assert!(hostile_detail.ammo_rounds.is_none());

    // 2. NonSubordinateAlly at 30m (> 5m) hides internal details; moving within 5m unlocks!
    let ally_far = engine
        .observe_unit_detail(Team::Red, UnitId(2))
        .expect("neighbor ally visible");
    assert_eq!(ally_far.subordination, Some(SubordinationKind::NonSubordinateAlly));
    assert_eq!(ally_far.within_5m_gate, Some(false));
    assert!(ally_far.soldiers.is_none(), "non-subordinate ally > 5m hides detailed roster");
    assert!(ally_far.ammo_rounds.is_none());

    engine.world.units.get_mut(&2).unwrap().pos = WorldPos::new(103.5, 100.0);
    let ally_near = engine
        .observe_unit_detail(Team::Red, UnitId(2))
        .expect("neighbor ally near");
    assert_eq!(ally_near.within_5m_gate, Some(true));
    assert!(
        ally_near.soldiers.is_some(),
        "non-subordinate ally <= 5m unlocks full inspection"
    );

    // Mark the far corpse's cell as spotted in Red's I-field (simulating LOS observation at 16m > 5m)
    let far_cell = engine
        .world
        .terrain
        .geom
        .world_to_cell(WorldPos::new(116.0, 100.0))
        .unwrap();
    let far_cidx = engine.world.terrain.idx(far_cell).unwrap();
    engine.world.team_i_intel[0][far_cidx] = 0.9;
    engine.world.team_i_vis_tier[0][far_cidx] = gentactix_core::types::VisTier::Full;

    // 3. EmptyEntity (Corpse) > 5m hides inventory, <= 5m unlocks inventory (dogtag/gear)
    let obs = engine.observe(Team::Red);
    let far_inst = obs
        .visible_instances
        .iter()
        .find(|i| i.instance_id == far_id)
        .expect("far corpse visible in LOS");
    assert_eq!(far_inst.within_5m_gate, Some(false));
    assert!(far_inst.inventory.is_none(), "corpse > 5m must hide inventory/dogtag");

    let near_inst = obs
        .visible_instances
        .iter()
        .find(|i| i.instance_id == near_id)
        .expect("near corpse visible");
    assert_eq!(near_inst.within_5m_gate, Some(true));
    assert!(
        near_inst.inventory.as_ref().is_some_and(|inv| !inv.is_empty()),
        "corpse <= 5m must unlock inventory via 5m I-field gate"
    );
}

#[test]
fn phase2c_save_load_roundtrip_preserves_sha256_and_r_card_metadata() {
    let mut engine = load_1943_engine();
    engine.step_16s(Team::Red);
    let sha_before = engine.authoritative_sha256();
    let saved_json = engine.save_json().expect("save_json");

    // Advance 2 more ticks so state diverges, then reload saved_json
    engine.step_16s(Team::Red);
    engine.step_16s(Team::Red);
    assert_ne!(engine.authoritative_sha256(), sha_before);

    engine.load_json(&saved_json).expect("load_json");
    let sha_after = engine.authoritative_sha256();
    assert_eq!(
        sha_before, sha_after,
        "load_json must restore bit-exact authoritative SHA-256"
    );

    let obs = engine.observe(Team::Red);
    let first_red = obs
        .soldiers
        .iter()
        .find(|s| s.team == Team::Red && s.alive)
        .expect("friendly soldier");
    assert_eq!(first_red.subordination, Some(SubordinationKind::DirectSubordinate));
    assert!(first_red.duty_role.is_some());
    assert!(first_red.regions.is_some());
    assert!(first_red.age_years.is_some());
}
