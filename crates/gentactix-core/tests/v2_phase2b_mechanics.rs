use gentactix_core::commands::TacticalCommand;
use gentactix_core::directives::has_wired_cable_connection;
use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::WorldPos;
use gentactix_core::paperwork::{
    ConfrontationDeclaredAction, ConfrontationSettlementRequest, ConfrontationStage,
    ConfrontationVerdict, DecreeDocument, FieldSlipInstance, SlipFamily, SlipStatus,
};
use gentactix_core::ruleset::{
    PlatoonSpec, ScenarioImportSpec, ScenarioSpec, SimRuleset, TerrainSourceSpec, UnitSpawnSpec,
};
use gentactix_core::state::{MissionOutcome, SoldierId, SoldierOrder};
use gentactix_core::types::{MobilityKind, MoveStance, Team, UnitRole};
use serde_json::json;

fn load_1943_engine() -> PureEngine {
    let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let path = manifest_dir
        .join("tests")
        .join("fixtures")
        .join("ai_skirmish_fixture.json");
    let raw = std::fs::read_to_string(&path).expect("read ai_skirmish_fixture.json");
    let import: ScenarioImportSpec =
        serde_json::from_str(&raw).expect("parse ai_skirmish_fixture.json");
    PureEngine::from_scenario_import(&import).expect("build sandbox engine")
}

#[test]
fn phase2b_single_soldier_micro_order_and_life_field_observation() {
    let mut engine = load_1943_engine();
    let obs0 = engine.observe(Team::Red);
    let red_soldier = obs0
        .soldiers
        .iter()
        .find(|s| s.team == Team::Red && s.alive)
        .expect("at least one friendly soldier visible at tick 0")
        .clone();
    assert!(
        red_soldier.l_field_id > 0,
        "friendly infantry soldier must bind to a 33x33 LifeFieldPatch"
    );
    assert!(red_soldier.physio.is_some());

    let l_red = engine
        .observe_field("l", Team::Red)
        .expect("observe L field for red");
    let l_neutral = engine
        .observe_field("l", Team::Neutral)
        .expect("observe L field for neutral");
    let red_l_count = l_red["life_fields"].as_object().map_or(0, |m| m.len());
    let all_l_count = l_neutral["life_fields"].as_object().map_or(0, |m| m.len());
    assert!(red_l_count > 0, "red must see its own life fields");
    assert!(
        all_l_count > red_l_count,
        "neutral referee must see both red and blue life fields while red fog hides blue"
    );

    let dest = WorldPos::new(red_soldier.pos.x + 16.0, red_soldier.pos.y);
    let out = engine.submit_command(
        TacticalCommand::IssueSoldierOrder {
            soldier_id: SoldierId(red_soldier.id.0),
            order: SoldierOrder::Move {
                waypoints: vec![dest],
                stance: MoveStance::Cautious,
            },
        },
        3,
    );
    assert!(out.accepted, "soldier micro-order must be accepted: {:?}", out);

    let obs_pending = engine.observe(Team::Red);
    let s_pending = obs_pending
        .soldiers
        .iter()
        .find(|s| s.id == red_soldier.id)
        .expect("ordered soldier remains visible");
    assert!(
        s_pending.pending_action.is_some(),
        "0ms pending_action contract must publish immediately"
    );

    let target_tick = out.deferred_until_tick.unwrap_or(1) + 1;
    while engine.world.tick < target_tick {
        engine.step_16s(Team::Red);
    }
    let s_after = engine
        .world
        .soldiers
        .get(&red_soldier.id.0)
        .expect("soldier exists");
    assert!(
        s_after.pos.distance_to(red_soldier.pos) > 1.0,
        "soldier must physically relocate after micro-order activates"
    );
}

#[test]
fn phase2b_paperwork_slips_confrontation_legitimacy_and_decree_override() {
    let mut engine = load_1943_engine();
    let hq_id = engine
        .world
        .units
        .values()
        .find(|u| u.team == Team::Red && u.role == UnitRole::PlatoonHq)
        .expect("red hq")
        .id
        .0;

    // 1. Upsert stamped O1 slip
    let slip = engine
        .upsert_field_slip(FieldSlipInstance {
            slip_id: "slip-o1-checkpoint-01".into(),
            family: SlipFamily::O1,
            title: "宪兵临检拘留单".into(),
            status: SlipStatus::Stamped,
            issuer_unit_id: hq_id,
            recipient_unit_id: None,
            created_tick: 0,
            stamped_tick: None,
            stamp_seal: None,
            fields: serde_json::Map::new(),
            ticket_id: None,
        })
        .expect("upsert stamped O1 slip");
    assert!(slip.stamp_seal.is_some());

    // 2. Put active F1.Z1 decree overriding ruleset boolean
    let mut rules = serde_json::Map::new();
    rules.insert("enforce_command_radius".into(), json!(false));
    let (ver, count) = engine
        .put_wartime_decrees(vec![DecreeDocument {
            decree_id: "decree-f1-z1-01".into(),
            code: "F1-Z1-CURFEW".into(),
            title: "前线紧急戒严令".into(),
            effective_tick: 0,
            expires_tick: None,
            active: true,
            clauses: vec!["跨建制通行须持红章及黑章核验".into()],
            enforcement_rules: rules,
        }])
        .expect("put wartime decrees");
    assert_eq!(ver, 1);
    assert_eq!(count, 1);
    assert!(
        !engine.ruleset().enforce_command_radius,
        "active F1.Z1 decree must immediately override SimRuleset"
    );

    // 3. Lawful Q2 detention backed by slip + decree raises legitimacy
    let lawful = engine
        .settle_confrontation(ConfrontationSettlementRequest {
            confrontation_id: "conf-q2-01".into(),
            stage: ConfrontationStage::Q2,
            inspector_unit_id: hq_id,
            subject_id: "unknown_courier_01".into(),
            declared_action: ConfrontationDeclaredAction::Detain,
            evidence_slip_ids: vec!["slip-o1-checkpoint-01".into()],
            decree_refs: vec!["F1-Z1-CURFEW".into()],
            disciplinary_record_ids: vec![],
        })
        .expect("settle lawful detention");
    assert_eq!(lawful.verdict, ConfrontationVerdict::Detained);
    assert!(lawful.legitimacy_delta > 0.0);
    assert!(engine.world.legitimacy_score > 1.0);
    let obs1 = engine.observe(Team::Red);
    assert!((obs1.mission_status.legitimacy - engine.world.legitimacy_score).abs() < 1e-5);

    // 4. Unbacked force escalation drops legitimacy and surfaces in MissionStatus end-game reason
    let unlawful = engine
        .settle_confrontation(ConfrontationSettlementRequest {
            confrontation_id: "conf-q1-02".into(),
            stage: ConfrontationStage::Q1,
            inspector_unit_id: hq_id,
            subject_id: "civilian_cart_02".into(),
            declared_action: ConfrontationDeclaredAction::EscalateForce,
            evidence_slip_ids: vec![],
            decree_refs: vec![],
            disciplinary_record_ids: vec![],
        })
        .expect("settle unbacked escalation");
    assert_eq!(unlawful.verdict, ConfrontationVerdict::Resisted);
    assert!(unlawful.legitimacy_delta < 0.0);
    assert!(engine.world.legitimacy_score < 1.0);

    // Trigger end-game evaluation by eliminating Blue units
    for u in engine.world.units.values_mut() {
        if u.team == Team::Blue {
            u.alive = false;
            u.men = 0;
            u.hp = 0.0;
        }
    }
    engine.world.update_objectives_and_mission_status();
    assert_eq!(engine.world.mission_status.outcome, MissionOutcome::RedVictory);
    assert!(
        engine.world.mission_status.reason.contains("合法性"),
        "MissionStatus end-game reason must grade legitimacy: {}",
        engine.world.mission_status.reason
    );
}

#[test]
fn phase2b_autonomous_engineer_cable_lay_and_observed_cable_links() {
    let mut ruleset = SimRuleset::tactical_standard();
    ruleset.enable_g_field_autonomy = true;
    ruleset.enable_time_machine_deferral = false;
    ruleset.enforce_fog_of_war = true;

    let spec = ScenarioSpec {
        name: "engineer_cable_test".into(),
        epoch_seconds: 23400,
        night: false,
        ruleset,
        terrain: TerrainSourceSpec::Flat {
            rows: 48,
            cols: 48,
            base_elevation_m: 10.0,
        },
        platoons: vec![PlatoonSpec {
            id: 1,
            name: "1st Pioneer Platoon".into(),
            team: Team::Red,
            hq_unit_id: None,
        }],
        units: vec![
            UnitSpawnSpec {
                callsign: "HQ-1".into(),
                team: Team::Red,
                platoon_id: Some(1),
                role: UnitRole::PlatoonHq,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(96.0, 120.0),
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
                vision_m: 180.0,
                base_radio_range_m: 500.0,
            },
            UnitSpawnSpec {
                callsign: "PIO-1".into(),
                team: Team::Red,
                platoon_id: Some(1),
                role: UnitRole::EngineerSquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(100.0, 120.0),
                facing_deg: 0.0,
                men: 8,
                hp: 80.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 320,
                smoke_grenades: 2,
                base_speed_mps: 3.5,
                vision_m: 160.0,
                base_radio_range_m: 350.0,
            },
            UnitSpawnSpec {
                callsign: "OUTPOST-1".into(),
                team: Team::Red,
                platoon_id: Some(1),
                role: UnitRole::InfantrySquad,
                mobility: MobilityKind::Foot,
                pos: WorldPos::new(240.0, 120.0),
                facing_deg: 0.0,
                men: 9,
                hp: 90.0,
                armor_mm: 0.0,
                weapon_id: "wpn_kar98k".into(),
                ammo_id: "ammo_792x57_ss".into(),
                fuze_id: None,
                mount_ids: vec![],
                ammo_rounds: 360,
                smoke_grenades: 2,
                base_speed_mps: 3.0,
                vision_m: 180.0,
                base_radio_range_m: 350.0,
            },
        ],
        objectives: vec![],
    };

    let mut engine = PureEngine::from_scenario(&spec).expect("build cable scenario");
    for u in engine.world.units.values_mut() {
        u.is_player_controlled = u.role != UnitRole::EngineerSquad;
    }

    for _ in 0..8 {
        engine.step_16s(Team::Red);
        if !engine.world.cable_links.is_empty() {
            break;
        }
    }

    assert!(
        !engine.world.cable_links.is_empty(),
        "autonomous EngineerSquad must lay field wire between HQ and distant outpost"
    );
    let hq_pos = engine.world.units[&1].pos;
    let out_pos = engine.world.units[&3].pos;
    assert!(has_wired_cable_connection(&engine.world, hq_pos, out_pos));

    let obs_red = engine.observe(Team::Red);
    assert_eq!(obs_red.cable_links.len(), 1);
    let obs_blue = engine.observe(Team::Blue);
    assert!(
        obs_blue.cable_links.is_empty(),
        "fog of war must hide friendly cable_links from opposing team"
    );
}
