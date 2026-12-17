use gentactix_core::directives::{
    compute_directive_comm_delay_ticks, AuxCommandActionKind, AuxCommandActionRequest,
    BuildInstanceTemplate, CombatDoctrine, CommandDirectiveKind, CommandTableKind, FireRoe,
    MoveDoctrine, PromotedCommandGraphic, PromotedCommandStatus, PromotedGeometryKind,
    UnitClipSchedule,
};
use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::WorldPos;
use gentactix_core::paperwork::{TacticalPlanSignRequest, TacticalPlanState, TacticalWave};
use gentactix_core::ruleset::{PlatoonSpec, ScenarioSpec, SimRuleset, TerrainSourceSpec, UnitSpawnSpec};
use gentactix_core::types::{FireDiscipline, MobilityKind, Team, UnitRole, DEFAULT_EPOCH_SECONDS};
use std::collections::BTreeMap;

fn make_unit(callsign: &str, role: UnitRole, x: f32, y: f32) -> UnitSpawnSpec {
    UnitSpawnSpec {
        callsign: callsign.into(),
        team: Team::Red,
        platoon_id: Some(1),
        role,
        mobility: MobilityKind::Foot,
        pos: WorldPos::new(x, y),
        facing_deg: 0.0,
        men: 8,
        hp: 100.0,
        armor_mm: 0.0,
        weapon_id: "wpn_mg42".into(),
        ammo_id: "ammo_792x57_ss".into(),
        fuze_id: None,
        mount_ids: vec![],
        ammo_rounds: 600,
        smoke_grenades: 2,
        base_speed_mps: 2.0,
        vision_m: 250.0,
        base_radio_range_m: 800.0,
    }
}

fn setup_engine() -> PureEngine {
    let mut rs = SimRuleset::tactical_standard();
    rs.enable_g_field_autonomy = true;
    rs.enforce_command_radius = true;
    rs.enforce_radio_deygout = true;
    rs.enable_time_machine_deferral = false;

    let spec = ScenarioSpec {
        name: "G-Directives Integration".into(),
        epoch_seconds: DEFAULT_EPOCH_SECONDS,
        night: false,
        ruleset: rs,
        terrain: TerrainSourceSpec::Flat {
            rows: 64,
            cols: 64,
            base_elevation_m: 10.0,
        },
        platoons: vec![PlatoonSpec {
            id: 1,
            name: "Red-Platoon".into(),
            team: Team::Red,
            hq_unit_id: Some(1),
        }],
        units: vec![
            make_unit("HQ-1", UnitRole::PlatoonHq, 64.0, 128.0),
            make_unit("Sqd-Alpha", UnitRole::InfantrySquad, 80.0, 128.0),
            make_unit("Eng-Bravo", UnitRole::EngineerSquad, 280.0, 128.0), // > 130m away -> remote radio comm!
        ],
        objectives: vec![],
    };
    let mut eng = PureEngine::from_scenario(&spec).unwrap();
    eng.world.units.get_mut(&2).unwrap().is_player_controlled = true;
    eng
}

#[test]
fn test_g_directive_polyline_wave_override_doctrine_and_cable_immunity() {
    let mut eng = setup_engine();

    // Unit 2 (80m,128m) is within 130m of HQ (64m,128m) -> 0 ticks comm delay
    assert_eq!(
        compute_directive_comm_delay_ticks(&eng.world, &eng.derived, Some(1), 2),
        0
    );
    // Unit 3 (280m,128m) is > 130m away with no cable -> >= 1 tick comm delay (pure comm, zero LUT)
    let remote_delay = compute_directive_comm_delay_ticks(&eng.world, &eng.derived, Some(1), 3);
    assert!(remote_delay >= 1);

    let mut u2_sched = BTreeMap::new();
    u2_sched.insert(
        2,
        UnitClipSchedule {
            start_sec: DEFAULT_EPOCH_SECONDS,
            end_sec: None,
        },
    );
    let mut u2_sched_w2 = BTreeMap::new();
    u2_sched_w2.insert(
        2,
        UnitClipSchedule {
            start_sec: DEFAULT_EPOCH_SECONDS + 32,
            end_sec: None,
        },
    );

    let mut u3_sched_aux = BTreeMap::new();
    u3_sched_aux.insert(
        3,
        UnitClipSchedule {
            start_sec: DEFAULT_EPOCH_SECONDS,
            end_sec: None,
        },
    );

    let plan = TacticalPlanState {
        waves: vec![
            TacticalWave {
                id: "w1".into(),
                index: 1,
                start_time_text: "06:30:00".into(),
                end_time_text: "06:40:00".into(),
                locked: false,
            },
            TacticalWave {
                id: "w2".into(),
                index: 2,
                start_time_text: "06:30:32".into(),
                end_time_text: "06:40:00".into(),
                locked: false,
            },
        ],
        graphics: vec![],
        promoted_commands: vec![
            PromotedCommandGraphic {
                id: "pcmd-move-1".into(),
                target_table: CommandTableKind::WaveLedger,
                geometry_kind: PromotedGeometryKind::Polyline,
                points: vec![WorldPos::new(112.0, 128.0), WorldPos::new(128.0, 128.0)],
                source_draft_ids: None,
                cable_instance_ids: None,
                front_side: Some(1),
                directive_kind: CommandDirectiveKind::Overwatch,
                build_instance_template: None,
                weapon_class: None,
                heavy_fire_rounds: None,
                unit_ids: vec![2],
                unit_schedules: Some(u2_sched),
                doctrine: CombatDoctrine {
                    roe: FireRoe::HoldFire,
                    move_stance: MoveDoctrine::Stealth,
                    conserve_ammo: Some(true),
                    retreat_mode: None,
                    drop_policy: None,
                },
                wave_id: Some("w1".into()),
                start_time_text: "06:30:00".into(),
                end_time_text: "".into(),
                status: PromotedCommandStatus::DraftPromoted,
                comm_delay_ms: None,
            },
            PromotedCommandGraphic {
                id: "pcmd-move-2".into(),
                target_table: CommandTableKind::WaveLedger,
                geometry_kind: PromotedGeometryKind::Polyline,
                points: vec![WorldPos::new(180.0, 160.0), WorldPos::new(200.0, 160.0)],
                source_draft_ids: None,
                cable_instance_ids: None,
                front_side: Some(-1),
                directive_kind: CommandDirectiveKind::Move,
                build_instance_template: None,
                weapon_class: None,
                heavy_fire_rounds: None,
                unit_ids: vec![2],
                unit_schedules: Some(u2_sched_w2),
                doctrine: CombatDoctrine {
                    roe: FireRoe::FireAtWill,
                    move_stance: MoveDoctrine::Fast,
                    conserve_ammo: Some(false),
                    retreat_mode: None,
                    drop_policy: None,
                },
                wave_id: Some("w2".into()),
                start_time_text: "06:30:32".into(),
                end_time_text: "".into(),
                status: PromotedCommandStatus::DraftPromoted,
                comm_delay_ms: None,
            },
            PromotedCommandGraphic {
                id: "pcmd-build-fox".into(),
                target_table: CommandTableKind::AuxCommandLedger,
                geometry_kind: PromotedGeometryKind::Point,
                points: vec![WorldPos::new(282.0, 128.0)],
                source_draft_ids: None,
                cable_instance_ids: None,
                front_side: None,
                directive_kind: CommandDirectiveKind::BuildInstance,
                build_instance_template: Some(BuildInstanceTemplate::Foxhole),
                weapon_class: None,
                heavy_fire_rounds: None,
                unit_ids: vec![3],
                unit_schedules: Some(u3_sched_aux),
                doctrine: CombatDoctrine::default(),
                wave_id: None,
                start_time_text: "".into(),
                end_time_text: "".into(),
                status: PromotedCommandStatus::DraftPromoted,
                comm_delay_ms: None,
            },
        ],
        smudges: vec![],
        focused_wave_id: "all".into(),
        master_start_time_text: "06:30:00".into(),
        master_end_time_text: "06:40:00".into(),
        next_graphic_seq: 1,
        next_wave_seq: 3,
        next_smudge_seq: 1,
        next_command_seq: 4,
    };

    eng.put_tactical_plan(plan).unwrap();

    // Sign both waves
    eng.sign_tactical_plan_wave(TacticalPlanSignRequest {
        wave_id: "w1".into(),
        signer: "Cmdr".into(),
        team: Team::Red,
        hq_unit_id: Some(1),
        delay_ticks: 0,
    })
    .unwrap();
    eng.sign_tactical_plan_wave(TacticalPlanSignRequest {
        wave_id: "w2".into(),
        signer: "Cmdr".into(),
        team: Team::Red,
        hq_unit_id: Some(1),
        delay_ticks: 0,
    })
    .unwrap();

    // Dispatch aux build_instance (foxhole on unit 3)
    let aux_resp = eng
        .act_tactical_plan_aux(AuxCommandActionRequest {
            command_id: "pcmd-build-fox".into(),
            action: AuxCommandActionKind::Dispatch,
            team: Team::Red,
            hq_unit_id: Some(1),
            signer: None,
        })
        .unwrap();
    assert_eq!(aux_resp.status, PromotedCommandStatus::InTransit);

    // Tick 1: Wave 1 activates immediately for player-controlled Unit 2; applies HoldFire + Stealth movement!
    eng.step_16s(Team::Red);
    let u2 = &eng.world.units[&2];
    assert_eq!(u2.fire_discipline, FireDiscipline::HoldFire);
    assert!(u2.pos.x > 80.0, "is_player_controlled unit 2 should move under Wave 1 G-directive");

    // Tick 2: Wave 2 overrides Wave 1 at exact planned tick 2 without postponement -> switches ROE to FireAtWill!
    eng.step_16s(Team::Red);
    let u2_after_w2 = &eng.world.units[&2];
    assert_eq!(u2_after_w2.fire_discipline, FireDiscipline::FireAtWill);
    assert!(
        eng.world
            .active_g_directives
            .iter()
            .any(|d| d.unit_id == 2 && d.command_id == "pcmd-move-2"),
        "Wave 2 must supersede Wave 1 cleanly"
    );

    // Tick 3: Unit 3 completes foxhole build_instance & creates physical WorldInstanceRecord
    eng.step_16s(Team::Red);
    assert!(
        !eng.world.world_instances.is_empty(),
        "completed foxhole build_instance should persist physical fortification"
    );

    // Now lay_cable between HQ (unit:1 at 64,128) and Unit 3 (unit:3 at 280,128) directly via Unit 2/3
    let cable_cmd = PromotedCommandGraphic {
        id: "pcmd-cable".into(),
        target_table: CommandTableKind::AuxCommandLedger,
        geometry_kind: PromotedGeometryKind::CableLink,
        points: vec![WorldPos::new(64.0, 128.0), WorldPos::new(280.0, 128.0)],
        source_draft_ids: None,
        cable_instance_ids: Some(["unit:1".into(), "unit:3".into()]),
        front_side: None,
        directive_kind: CommandDirectiveKind::LayCable,
        build_instance_template: None,
        weapon_class: None,
        heavy_fire_rounds: None,
        unit_ids: vec![3],
        unit_schedules: None,
        doctrine: CombatDoctrine::default(),
        wave_id: None,
        start_time_text: "".into(),
        end_time_text: "".into(),
        status: PromotedCommandStatus::DraftPromoted,
        comm_delay_ms: None,
    };
    let mut cur_plan = eng.get_tactical_plan();
    cur_plan.promoted_commands.push(cable_cmd);
    eng.put_tactical_plan(cur_plan).unwrap();
    eng.act_tactical_plan_aux(AuxCommandActionRequest {
        command_id: "pcmd-cable".into(),
        action: AuxCommandActionKind::Dispatch,
        team: Team::Red,
        hq_unit_id: Some(1),
        signer: None,
    })
    .unwrap();

    // Advance enough ticks for Unit 3 to walk to unit:1 (64,128) and back to unit:3 (280,128) laying cable
    for _ in 0..18 {
        eng.step_16s(Team::Red);
        if !eng.world.cable_links.is_empty() {
            break;
        }
    }
    assert!(
        !eng.world.cable_links.is_empty(),
        "Unit 3 should autonomously path between instance A and B and register CableLinkRecord"
    );
    eng.derived.rebuild_if_needed(&eng.world);
    assert_eq!(
        compute_directive_comm_delay_ticks(&eng.world, &eng.derived, Some(1), 3),
        0,
        "wired cable link between HQ and Unit 3 must grant 0-tick comm delay"
    );
}
