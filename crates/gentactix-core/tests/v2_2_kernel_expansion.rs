use gentactix_core::commands::TacticalCommand;
use gentactix_core::damage_model::{BodyPartKind, VehicleSubsystemKind};
use gentactix_core::engine::PureEngine;
use gentactix_core::math_ops::{
    CellCoord, LifeChannel, SchmidtPostureState, SoldierPhysio, TransientBlastWorkspace, WorldPos,
};
use gentactix_core::ruleset::{SimRuleset, UnitSpawnSpec};
use gentactix_core::state::{
    InventoryItem, MandateCriterion, MandateStatus, PeerInteractKind, PipelineTaskKind, SoldierId,
    SoldierOrder, CELL_CAPACITY_MAX_WEIGHT,
};
use gentactix_core::step_cache::WorldInstanceKind;
use gentactix_core::terrain::TerrainKind;
use gentactix_core::types::{FireDiscipline, MobilityKind, MoveStance, Team, UnitId, UnitRole};

fn inf_spec(callsign: &str, team: Team, pos: WorldPos, men: u16, ammo: u32) -> UnitSpawnSpec {
    UnitSpawnSpec {
        callsign: callsign.into(),
        team,
        platoon_id: None,
        role: UnitRole::InfantrySquad,
        mobility: MobilityKind::Foot,
        pos,
        facing_deg: 0.0,
        men,
        hp: (men as f32) * 12.0,
        armor_mm: 0.0,
        weapon_id: "wpn_mg42".into(),
        ammo_id: "ammo_792x57_ss".into(),
        fuze_id: None,
        mount_ids: vec!["mount_zweibein_34_42".into()],
        ammo_rounds: ammo,
        smoke_grenades: 2,
        base_speed_mps: 2.0,
        vision_m: 400.0,
        base_radio_range_m: 800.0,
    }
}

fn tank_spec(callsign: &str, team: Team, pos: WorldPos) -> UnitSpawnSpec {
    UnitSpawnSpec {
        callsign: callsign.into(),
        team,
        platoon_id: None,
        role: UnitRole::ArmoredVehicle,
        mobility: MobilityKind::Tracked,
        pos,
        facing_deg: 0.0,
        men: 4,
        hp: 280.0,
        armor_mm: 80.0,
        weapon_id: "wpn_mg42".into(),
        ammo_id: "ammo_792x57_pmk".into(),
        fuze_id: None,
        mount_ids: vec!["mount_lafette_42".into()],
        ammo_rounds: 500,
        smoke_grenades: 2,
        base_speed_mps: 6.0,
        vision_m: 400.0,
        base_radio_range_m: 900.0,
    }
}

#[test]
fn test_v2_2_todo_a_256m_dual_ring_blast_limbs_and_tank_turret_cookoff() {
    let mut rs = SimRuleset::arcade_sandbox();
    rs.enforce_suppression_posture = true;
    rs.enforce_ammo_consumption = true;

    let mut eng = PureEngine::new_blank(80, 80, 15.0, rs).unwrap();

    // 1. Verify TransientBlastWorkspace dual-ring algebra: R_kill = 96m -> R_shock = 216m <= 256m
    let mut ws = TransientBlastWorkspace::default();
    let bomb_cell = CellCoord::new(40, 20); // (164m, 324m)
    ws.splat_explosion(&eng.world.terrain.geom, bomb_cell, 96.0, 240.0, 400, 1)
        .unwrap();
    let outer_cell = CellCoord::new(40, 38); // 18 cells = 144m (> 96m R_kill, <= 216m R_shock)
    let outer_idx = eng.world.terrain.idx(outer_cell).unwrap();
    assert_eq!(
        ws.fragment_flux.get(&outer_idx).copied().unwrap_or(0),
        0,
        "outer shockwave band MUST have 0 fragment flux"
    );
    assert!(
        ws.peak_overpressure_kpa
            .get(&outer_idx)
            .copied()
            .unwrap_or(0.0)
            > 0.0,
        "outer shockwave band MUST carry positive Max overpressure"
    );

    // 2. Place mountain ridge west of bomb to protect reverse-slope squad
    for r in 37..=43 {
        eng.world
            .terrain
            .mutate_cell(
                CellCoord::new(r, 14),
                Some(75.0),
                Some(TerrainKind::Mountain),
                None,
                None,
            )
            .unwrap();
    }

    let bomber = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Bomber-Eng", Team::Red, WorldPos::new(500.0, 500.0), 4, 100)),
            },
            1,
        )
        .created_id
        .unwrap();
    let inner_victim = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Inner-30m", Team::Blue, WorldPos::new(194.0, 324.0), 9, 200)),
            },
            1,
        )
        .created_id
        .unwrap();
    let outer_shock_victim = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Outer-148m", Team::Blue, WorldPos::new(312.0, 324.0), 9, 200)),
            },
            1,
        )
        .created_id
        .unwrap();
    let ridge_sheltered = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Ridge-Safe", Team::Blue, WorldPos::new(64.0, 324.0), 9, 200)),
            },
            1,
        )
        .created_id
        .unwrap();
    for uid in [bomber, inner_victim, outer_shock_victim, ridge_sheltered] {
        eng.submit_command(
            TacticalCommand::SetFireDiscipline {
                unit_id: UnitId(uid),
                discipline: FireDiscipline::HoldFire,
            },
            1,
        );
    }

    // Detonate 2500-lb bomb (R_kill = 96.0m, R_shock = 216.0m, crater = 3.2m) at (164, 324)
    eng.submit_command(
        TacticalCommand::ScheduleTimedCharge {
            unit_id: UnitId(bomber),
            pos: WorldPos::new(164.0, 324.0),
            delay_ticks: 1,
            blast_radius_m: 96.0,
            blast_kpa: 260.0,
            crater_depth_m: 3.2,
        },
        1,
    );
    eng.step_16s(Team::Red);

    // Multi-cell crater deformed neighbor cell (40, 21) as well as center (40, 20)
    let c_center = eng.world.terrain.idx(CellCoord::new(40, 20)).unwrap();
    let c_neighbor = eng.world.terrain.idx(CellCoord::new(40, 21)).unwrap();
    assert!(eng.world.terrain.crater_depth_m[c_center] >= 3.0);
    assert!(
        eng.world.terrain.crater_depth_m[c_neighbor] > 0.5,
        "heavy bomb crater must deform multi-cell radius"
    );

    // Inner ring took fragment HP loss; outer ring took ZERO HP/casualties but got shockwave-pinned!
    assert!(eng.world.units[&inner_victim].hp < 108.0);
    assert_eq!(
        eng.world.units[&outer_shock_victim].hp, 108.0,
        "outer shockwave ring must deal ZERO fragment HP damage"
    );
    assert_eq!(eng.world.units[&outer_shock_victim].men, 9);
    assert!(
        eng.world.units[&outer_shock_victim].suppression > 0.60
            && eng.world.units[&outer_shock_victim].posture != SchmidtPostureState::Active,
        "outer shockwave must shock exposed infantry into Pinned/Prone"
    );
    // Reverse-slope squad behind ridge took zero damage AND zero suppression!
    assert_eq!(eng.world.units[&ridge_sheltered].hp, 108.0);
    assert_eq!(eng.world.units[&ridge_sheltered].suppression, 0.0);

    // 3. Tank casemate fixed arc, Optics penalty, and burning -> ammo_cooked_off secondary blast!
    let stug = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(tank_spec("StuG-III", Team::Red, WorldPos::new(400.0, 100.0))),
            },
            1,
        )
        .created_id
        .unwrap();
    eng.submit_command(
        TacticalCommand::SetVehicleCasemate {
            unit_id: UnitId(stug),
            casemate_fixed: true,
        },
        1,
    );
    // StuG faces East (0 deg); aiming North (90 deg, outside +-12 deg casemate arc) must not fire!
    eng.submit_command(
        TacticalCommand::AttackPos {
            unit_id: UnitId(stug),
            target: WorldPos::new(400.0, 220.0),
            fire_mode: FireDiscipline::FireAtWill,
        },
        1,
    );
    let ammo_before = eng.world.units[&stug].ammo_rounds;
    eng.step_16s(Team::Red);
    assert_eq!(
        eng.world.units[&stug].ammo_rounds, ammo_before,
        "casemate gun cannot fire 90 deg off hull axis"
    );

    // Degrade Optics -> vision drops; ignite hull fire + low AmmoRack -> secondary cook-off blast!
    {
        let u = eng.world.units.get_mut(&stug).unwrap();
        let vd = u.vehicle_damage.as_mut().unwrap();
        vd.subsystems[VehicleSubsystemKind::Optics as usize] = 0.0;
        vd.burning = true;
        vd.subsystems[VehicleSubsystemKind::AmmoRack as usize] = 0.20;
        assert!(u.effective_vision_m() < u.vision_m * 0.4);
    }
    let bystander = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec(
                    "Near-Burning-Tank",
                    Team::Red,
                    WorldPos::new(412.0, 100.0),
                    6,
                    120,
                )),
            },
            1,
        )
        .created_id
        .unwrap();
    eng.step_16s(Team::Red);
    assert!(!eng.world.units[&stug].alive);
    assert!(eng.world.units[&stug].vehicle_damage.as_ref().unwrap().ammo_cooked_off);
    assert!(
        eng.world.units[&bystander].hp < 72.0,
        "secondary ammo cook-off blast must damage nearby units within 24m"
    );
}

#[test]
fn test_v2_2_todo_b_objective_soldiers_preload_latch_split_squad_and_weight_occupancy() {
    let rs = SimRuleset::arcade_sandbox();
    let mut eng = PureEngine::new_blank(64, 64, 10.0, rs).unwrap();

    let sq_id = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Alpha-Sq", Team::Red, WorldPos::new(120.0, 120.0), 9, 270)),
            },
            1,
        )
        .created_id
        .unwrap();

    // 1. Objective SoldierInstances exist from tick 0 with full catalog auto-loadout!
    assert_eq!(eng.world.soldiers.len(), 9);
    let total_personal_ammo: u32 = eng.world.soldiers.values().map(|s| s.ammo_count()).sum();
    assert_eq!(total_personal_ammo, 270);
    for s in eng.world.soldiers.values() {
        assert!(s.inventory.iter().any(|i| i.item_id == "wpn_mg42"));
        assert!(s.inventory.iter().any(|i| i.item_id == "med_verbandpaeckchen"));
        assert!(s.inventory.iter().any(|i| i.item_id == "sup_eiserne_portion"));
        assert!(s.inventory.iter().any(|i| {
            i.item_id == "item_erkennungsmarke" && i.meta_tag.as_deref() == Some(s.callsign.as_str())
        }));
    }
    assert!(!eng.world.units[&sq_id].preloaded_full_sim);

    // 2. AddPreloadZone latches squad irreversibly; observe() never mutates hash!
    eng.submit_command(
        TacticalCommand::AddPreloadZone {
            center: WorldPos::new(120.0, 120.0),
            radius_m: 80.0,
        },
        1,
    );
    assert!(eng.world.units[&sq_id].preloaded_full_sim);
    let sha_pre = eng.world.authoritative_sha256();
    let obs = eng.observe(Team::Red);
    assert_eq!(obs.soldiers.len(), 9);
    assert_eq!(eng.world.authoritative_sha256(), sha_pre);

    // 3. SplitSquad detaches 4 soldiers into a fireteam ORBAT node with its own l_field_id
    let detach_ids: Vec<SoldierId> = eng
        .world
        .soldiers
        .keys()
        .take(4)
        .copied()
        .map(SoldierId)
        .collect();
    let split_out = eng.submit_command(
        TacticalCommand::SplitSquad {
            mother_id: UnitId(sq_id),
            soldier_ids: detach_ids.clone(),
            callsign: Some("Alpha-Assault".into()),
        },
        1,
    );
    assert!(split_out.accepted);
    let ft_id = split_out.created_id.unwrap();
    assert_eq!(eng.world.units[&sq_id].men, 5);
    assert_eq!(eng.world.units[&ft_id].men, 4);
    assert_eq!(eng.world.units[&ft_id].parent_squad_id, Some(UnitId(sq_id)));
    assert_ne!(
        eng.world.units[&sq_id].l_field_id,
        eng.world.units[&ft_id].l_field_id
    );
    assert_eq!(eng.world.soldiers.len(), 9, "SplitSquad never creates or destroys soldiers");

    // 4. Stage 6 weight-based occupancy: 1 tank (6) + 6 soldiers (6) = 12 max in one 8m cell!
    let target_cell = CellCoord::new(25, 25);
    let cell_center = eng.world.terrain.geom.cell_center_m(target_cell).unwrap();
    let tank_id = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(tank_spec("Support-Tank", Team::Red, cell_center)),
            },
            1,
        )
        .created_id
        .unwrap();
    let _ = tank_id;
    let all_sids: Vec<SoldierId> = eng.world.soldiers.keys().copied().map(SoldierId).collect();
    for sid in &all_sids {
        eng.world.soldiers.get_mut(&sid.0).unwrap().pos =
            WorldPos::new(cell_center.x - 16.0, cell_center.y);
        eng.submit_command(
            TacticalCommand::IssueSoldierOrder {
                soldier_id: *sid,
                order: SoldierOrder::Move {
                    waypoints: vec![cell_center],
                    stance: MoveStance::Fast,
                },
            },
            1,
        );
    }
    eng.step_16s(Team::Red);
    let soldiers_in_tank_cell = eng
        .world
        .soldiers
        .values()
        .filter(|s| eng.world.terrain.geom.world_to_cell(s.pos) == Ok(target_cell))
        .count();
    assert!(
        soldiers_in_tank_cell <= 6,
        "1 tank (weight 6) + soldiers (weight 1 each) must not exceed cell weight cap {} (got {} soldiers)",
        CELL_CAPACITY_MAX_WEIGHT,
        soldiers_in_tank_cell
    );
    assert!(soldiers_in_tank_cell >= 4, "up to 6 companion soldiers CAN share the cell with 1 tank");
}

#[test]
fn test_v2_2_todo_c_life_field_33x33_staggered_auction_and_combat_preemption() {
    let mut rs = SimRuleset::hardcore_platoon();
    rs.enable_time_machine_deferral = false;
    rs.enable_g_field_autonomy = false;
    rs.enable_life_field = true;

    let mut eng = PureEngine::new_blank(64, 64, 10.0, rs).unwrap();
    eng.submit_command(
        TacticalCommand::AddPreloadZone {
            center: WorldPos::new(200.0, 200.0),
            radius_m: 150.0,
        },
        1,
    );

    let sq_id = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Camp-Sq", Team::Red, WorldPos::new(200.0, 200.0), 8, 240)),
            },
            1,
        )
        .created_id
        .unwrap();

    // 1. Deterministic staggered phase: soldiers do NOT have identical bowel/hunger/fatigue!
    let p1 = SoldierPhysio::from_unit_hash(23400, "Camp-Sq-S1");
    let p2 = SoldierPhysio::from_unit_hash(23400, "Camp-Sq-S2");
    assert_ne!(p1.bowel, p2.bowel);

    // 2. Place explicit Latrine facility (capacity = 1) and spike bowel on 2 soldiers -> only 1 wins auction!
    let lat_pos = WorldPos::new(184.0, 200.0);
    eng.submit_command(
        TacticalCommand::PlaceCampFacility {
            owner_unit_id: Some(UnitId(sq_id)),
            team: Team::Red,
            pos: lat_pos,
            channel: LifeChannel::Latrine,
            capacity: 1,
            label: Some("field_latrine".into()),
            inventory: vec![],
        },
        1,
    );
    let sids: Vec<u32> = eng.world.soldiers.keys().copied().collect();
    eng.world.soldiers.get_mut(&sids[0]).unwrap().physio.bowel = 0.88;
    eng.world.soldiers.get_mut(&sids[1]).unwrap().physio.bowel = 0.80;
    eng.world.soldiers.get_mut(&sids[2]).unwrap().physio.fatigue = 0.85;

    eng.step_16s(Team::Red);
    assert!(matches!(
        eng.world.soldiers[&sids[0]].order,
        SoldierOrder::DwellLifeSlot {
            channel: LifeChannel::Latrine,
            ..
        }
    ));
    assert!(matches!(
        eng.world.soldiers[&sids[2]].order,
        SoldierOrder::DwellLifeSlot {
            channel: LifeChannel::Sleep,
            ..
        }
    ));
    assert_eq!(
        eng.world.soldiers[&sids[2]].effective_vision_m(),
        4.0,
        "sleeping soldier vision shrinks to 4.0m"
    );

    // Step 2 more ticks -> S0 relieves bowel on site!
    eng.step_n_ticks(2, Team::Red);
    assert!(eng.world.soldiers[&sids[0]].physio.bowel < 0.60);

    // 3. Issue combat AttackPos on squad -> immediately preempts S2's Sleep dwell!
    eng.world.soldiers.get_mut(&sids[2]).unwrap().order = SoldierOrder::DwellLifeSlot {
        channel: LifeChannel::Sleep,
        target_cell: CellCoord::new(25, 25),
        remain_ticks: 6,
    };
    eng.submit_command(
        TacticalCommand::AttackPos {
            unit_id: UnitId(sq_id),
            target: WorldPos::new(280.0, 200.0),
            fire_mode: FireDiscipline::FireAtWill,
        },
        1,
    );
    eng.step_16s(Team::Red);
    assert!(
        !matches!(
            eng.world.soldiers[&sids[2]].order,
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Sleep,
                ..
            }
        ),
        "combat alert must immediately preempt Sleep dwell"
    );
}

#[test]
fn test_v2_2_todo_d_four_executors_inventory_conservation_orphan_locks_and_corpse_relay() {
    let mut rs = SimRuleset::arcade_sandbox();
    rs.enforce_ammo_consumption = false;
    let mut eng = PureEngine::new_blank(80, 80, 10.0, rs).unwrap();
    eng.submit_command(
        TacticalCommand::AddPreloadZone {
            center: WorldPos::new(250.0, 250.0),
            radius_m: 350.0,
        },
        1,
    );

    let sq_a = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Logi-Sq", Team::Red, WorldPos::new(100.0, 200.0), 6, 60)),
            },
            1,
        )
        .created_id
        .unwrap();
    let sq_far = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec("Front-Sq", Team::Red, WorldPos::new(520.0, 200.0), 4, 40)),
            },
            1,
        )
        .created_id
        .unwrap();
    for uid in [sq_a, sq_far] {
        eng.submit_command(
            TacticalCommand::SetFireDiscipline {
                unit_id: UnitId(uid),
                discipline: FireDiscipline::HoldFire,
            },
            1,
        );
    }

    let sids_a: Vec<u32> = eng
        .world
        .soldiers
        .values()
        .filter(|s| s.squad_id == UnitId(sq_a))
        .map(|s| s.id.0)
        .collect();

    // 1. PeerInteract BandageWound + Actor-Death Orphan Lock Cleanup!
    {
        let medic = sids_a[0];
        let wounded = sids_a[1];
        let w_pos = eng.world.soldiers[&medic].pos;
        let w_mut = eng.world.soldiers.get_mut(&wounded).unwrap();
        w_mut.pos = WorldPos::new(w_pos.x + 0.8, w_pos.y);
        w_mut.bleed_rate_per_tick = 12.0;
        w_mut.regions[BodyPartKind::LowerLimbs as usize].integrity = 0.25;

        // Start 2-tick bandage -> tick 1 locks wounded -> kill medic before tick 2 -> Stage 0 frees lock!
        eng.submit_command(
            TacticalCommand::IssueSoldierOrder {
                soldier_id: SoldierId(medic),
                order: SoldierOrder::PeerInteract {
                    sub: PeerInteractKind::BandageWound,
                    target_soldier_id: Some(SoldierId(wounded)),
                    remain_ticks: 2,
                },
            },
            1,
        );
        eng.step_16s(Team::Red);
        assert_eq!(
            eng.world.soldiers[&wounded].locked_by_peer,
            Some(SoldierId(medic))
        );

        // Simulate medic killed mid-action -> Stage 0 must release orphan lock!
        eng.world.soldiers.get_mut(&medic).unwrap().alive = false;
        eng.step_16s(Team::Red);
        assert_eq!(
            eng.world.soldiers[&wounded].locked_by_peer, None,
            "orphan peer lock MUST clear immediately if actor dies"
        );

        // Second comrade S2 finishes 1-tick bandage -> bleeding stops & leg rises to 0.5!
        let medic2 = sids_a[2];
        eng.world.soldiers.get_mut(&medic2).unwrap().pos = w_pos;
        eng.world.soldiers.get_mut(&wounded).unwrap().bleed_rate_per_tick = 5.0;
        eng.submit_command(
            TacticalCommand::IssueSoldierOrder {
                soldier_id: SoldierId(medic2),
                order: SoldierOrder::PeerInteract {
                    sub: PeerInteractKind::BandageWound,
                    target_soldier_id: Some(SoldierId(wounded)),
                    remain_ticks: 1,
                },
            },
            1,
        );
        eng.step_16s(Team::Red);
        assert_eq!(eng.world.soldiers[&wounded].bleed_rate_per_tick, 0.0);
        assert_eq!(
            eng.world.soldiers[&wounded].regions[BodyPartKind::LowerLimbs as usize].integrity,
            0.5
        );
    }

    // 2. CollaborativePipeline HaulSupply + Carrier Death 100% Inventory Conservation + FieldKitchenCook!
    let src_box = eng
        .submit_command(
            TacticalCommand::SpawnSupplyBox {
                owner_unit_id: Some(UnitId(sq_a)),
                team: Team::Red,
                pos: WorldPos::new(100.0, 200.0),
                label: Some("rear_ammo_crate".into()),
                inventory: vec![InventoryItem::new("ammo_792x57_ss", 200, None)],
            },
            1,
        )
        .created_id
        .unwrap() as u64;
    let dst_box = eng
        .submit_command(
            TacticalCommand::SpawnSupplyBox {
                owner_unit_id: Some(UnitId(sq_a)),
                team: Team::Red,
                pos: WorldPos::new(148.0, 200.0),
                label: Some("front_ammo_crate".into()),
                inventory: vec![],
            },
            1,
        )
        .created_id
        .unwrap() as u64;

    let count_world_ammo = |e: &PureEngine| -> u32 {
        let s_sum: u32 = e
            .world
            .soldiers
            .values()
            .filter(|s| s.alive)
            .flat_map(|s| s.inventory.iter())
            .filter(|i| i.item_id == "ammo_792x57_ss")
            .map(|i| i.quantity)
            .sum();
        let i_sum: u32 = e
            .world
            .world_instances
            .values()
            .filter(|inst| inst.active)
            .flat_map(|inst| inst.inventory.iter())
            .filter(|i| i.item_id == "ammo_792x57_ss")
            .map(|i| i.quantity)
            .sum();
        s_sum + i_sum
    };
    let ammo_total_initial = count_world_ammo(&eng);

    let anchor_sid = sids_a[2];
    let carrier_sid = sids_a[3];
    eng.world.soldiers.get_mut(&carrier_sid).unwrap().pos = WorldPos::new(100.0, 200.0);
    eng.submit_command(
        TacticalCommand::StartCollaborativePipeline {
            soldier_ids: vec![SoldierId(anchor_sid), SoldierId(carrier_sid)],
            sub: PipelineTaskKind::HaulSupply {
                item_id: "ammo_792x57_ss".into(),
                batch_qty: 50,
            },
            src_pos: WorldPos::new(100.0, 200.0),
            dst_pos: WorldPos::new(148.0, 200.0),
            src_instance_id: Some(src_box),
            dst_instance_id: Some(dst_box),
        },
        1,
    );
    // Tick 1: carrier picks up 50 rounds from src_box -> src_box has 150, total conserved!
    eng.step_16s(Team::Red);
    assert_eq!(count_world_ammo(&eng), ammo_total_initial);
    assert_eq!(eng.world.world_instances[&src_box].inventory[0].quantity, 150);

    // Carrier bleeds out mid-route -> all carried rounds land in his Corpse -> 100% conserved!
    eng.world.soldiers.get_mut(&carrier_sid).unwrap().hp = 1.0;
    eng.world
        .soldiers
        .get_mut(&carrier_sid)
        .unwrap()
        .bleed_rate_per_tick = 120.0;
    eng.step_16s(Team::Red);
    assert!(!eng.world.soldiers[&carrier_sid].alive);
    assert_eq!(
        count_world_ammo(&eng),
        ammo_total_initial,
        "ammo total MUST remain 100% conserved when pipeline carrier dies mid-route"
    );

    // FieldKitchenCook converts raw + water + firewood -> 4 sup_hot_meal!
    let kitchen_id = eng
        .submit_command(
            TacticalCommand::PlaceCampFacility {
                owner_unit_id: Some(UnitId(sq_a)),
                team: Team::Red,
                pos: WorldPos::new(102.0, 202.0),
                channel: LifeChannel::Food,
                capacity: 4,
                label: Some("goulash_cannon".into()),
                inventory: vec![
                    InventoryItem::new("sup_raw_ingredients", 1, None),
                    InventoryItem::new("mat_water_bucket_10l", 1, None),
                    InventoryItem::new("mat_firewood_bundle", 1, None),
                ],
            },
            1,
        )
        .created_id
        .unwrap() as u64;
    let cook_sid = sids_a[4];
    eng.world.soldiers.get_mut(&cook_sid).unwrap().pos = WorldPos::new(102.0, 202.0);
    eng.submit_command(
        TacticalCommand::StartCollaborativePipeline {
            soldier_ids: vec![SoldierId(cook_sid)],
            sub: PipelineTaskKind::FieldKitchenCook,
            src_pos: WorldPos::new(102.0, 202.0),
            dst_pos: WorldPos::new(102.0, 202.0),
            src_instance_id: Some(kitchen_id),
            dst_instance_id: Some(kitchen_id),
        },
        1,
    );
    eng.step_16s(Team::Red);
    assert!(eng.world.world_instances[&kitchen_id]
        .inventory
        .iter()
        .any(|i| i.item_id == "sup_hot_meal" && i.quantity == 4));

    // 3. DismountCrewForRepair extinguishes fire, repairs Tracks, and re-boards!
    let tank_id = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(tank_spec("Repair-Tank", Team::Red, WorldPos::new(120.0, 260.0))),
            },
            1,
        )
        .created_id
        .unwrap();
    {
        let vd = eng.world.units.get_mut(&tank_id).unwrap().vehicle_damage.as_mut().unwrap();
        vd.burning = true;
        vd.subsystems[VehicleSubsystemKind::Tracks as usize] = 0.40;
    }
    let dismount = eng.submit_command(
        TacticalCommand::DismountCrewForRepair {
            vehicle_id: UnitId(tank_id),
            subsystem: VehicleSubsystemKind::Tracks,
            remain_ticks: 2,
        },
        1,
    );
    assert!(dismount.accepted);
    let crew_sid = dismount.created_id.unwrap();
    assert_eq!(eng.world.units[&tank_id].men, 3);
    eng.step_n_ticks(2, Team::Red);
    assert!(!eng.world.units[&tank_id].vehicle_damage.as_ref().unwrap().burning);
    assert!(
        eng.world.units[&tank_id].vehicle_damage.as_ref().unwrap().subsystems
            [VehicleSubsystemKind::Tracks as usize]
            > 0.90
    );
    assert_eq!(
        eng.world.units[&tank_id].men, 4,
        "crewman must re-board into crew_alive after repair completes"
    );
    assert!(!eng.world.soldiers.contains_key(&crew_sid));

    // 4. CourierRun (> 130m cross-boundary) + KIA Corpse Relay Pickup!
    let courier1 = sids_a[5];
    eng.submit_command(
        TacticalCommand::IssueSoldierOrder {
            soldier_id: SoldierId(courier1),
            order: SoldierOrder::CourierRun {
                target_squad_id: UnitId(sq_far),
                dispatch_tag: "ORD-RELAY-77".into(),
                pickup_corpse_id: None,
                returning_home: false,
            },
        },
        1,
    );
    // Courier 1 runs 3 ticks (> 130m away from home without pullback!) then bleeds out en route
    eng.step_n_ticks(3, Team::Red);
    assert!(eng.world.soldiers[&courier1].pos.x > 190.0);
    eng.world.soldiers.get_mut(&courier1).unwrap().hp = 1.0;
    eng.world
        .soldiers
        .get_mut(&courier1)
        .unwrap()
        .bleed_rate_per_tick = 120.0;
    eng.step_16s(Team::Red);
    assert!(!eng.world.soldiers[&courier1].alive);

    let courier_corpse_id = eng
        .world
        .world_instances
        .values()
        .find(|i| {
            i.active
                && i.kind == WorldInstanceKind::Corpse
                && i.inventory
                    .iter()
                    .any(|it| it.meta_tag.as_deref() == Some("ORD-RELAY-77"))
        })
        .expect("fallen courier corpse MUST hold doc_field_dispatch ORD-RELAY-77")
        .instance_id;

    // Friendly soldier from Front-Sq runs relay pickup on courier_corpse_id and delivers!
    let relay_sid = eng
        .world
        .soldiers
        .values()
        .find(|s| s.alive && s.squad_id == UnitId(sq_far))
        .unwrap()
        .id
        .0;
    eng.submit_command(
        TacticalCommand::IssueSoldierOrder {
            soldier_id: SoldierId(relay_sid),
            order: SoldierOrder::CourierRun {
                target_squad_id: UnitId(sq_far),
                dispatch_tag: "ORD-RELAY-77".into(),
                pickup_corpse_id: Some(courier_corpse_id),
                returning_home: false,
            },
        },
        1,
    );
    eng.step_n_ticks(14, Team::Red);
    assert!(
        eng.world
            .combat_logs
            .iter()
            .any(|l| l.kind == "courier_delivered" && l.message.contains("ORD-RELAY-77")),
        "friendly relay courier must loot dispatch from corpse and complete delivery"
    );
}

#[test]
fn test_v2_2_superior_mandate_player_free_will_0ms_pending_cancel_and_save_load_sha256() {
    let mut rs = SimRuleset::hardcore_platoon();
    rs.enable_time_machine_deferral = true;
    rs.enable_g_field_autonomy = true;
    let mut eng = PureEngine::new_blank(64, 64, 10.0, rs).unwrap();

    eng.submit_command(
        TacticalCommand::AddPreloadZone {
            center: WorldPos::new(150.0, 150.0),
            radius_m: 200.0,
        },
        1,
    );
    let player_sq = eng
        .submit_command(
            TacticalCommand::SpawnUnit {
                spec: Box::new(inf_spec(
                    "Player-1st",
                    Team::Red,
                    WorldPos::new(100.0, 100.0),
                    6,
                    180,
                )),
            },
            1,
        )
        .created_id
        .unwrap();
    eng.submit_command(
        TacticalCommand::SetPlayerControlled {
            unit_id: UnitId(player_sq),
            is_player_controlled: true,
        },
        1,
    );

    // 1. Issue SuperiorMandate ordering player to capture (260, 100) within 3 ticks.
    // Player exercises 100% free will and stays at (100, 100) -> Mandate never hijacks squad!
    let m_out = eng.submit_command(
        TacticalCommand::IssueSuperiorMandate {
            target_squad_id: UnitId(player_sq),
            deadline_ticks: 2,
            title: "Capture Hill 260".into(),
            criterion: MandateCriterion::ReachArea {
                center: WorldPos::new(260.0, 100.0),
                radius_m: 20.0,
            },
        },
        1,
    );
    assert!(m_out.accepted);
    let mid = m_out.created_id.unwrap() as u64;

    // 2. Test 0ms pending_action on IssueSoldierOrder + CancelStepEvent interruption!
    let s0 = *eng.world.soldiers.keys().next().unwrap();
    let defer_out = eng.submit_command(
        TacticalCommand::IssueSoldierOrder {
            soldier_id: SoldierId(s0),
            order: SoldierOrder::Move {
                waypoints: vec![WorldPos::new(80.0, 80.0)],
                stance: MoveStance::Fast,
            },
        },
        4,
    );
    assert!(defer_out.accepted && defer_out.code == "DEFERRED_SOLDIER_ORDER");
    let ticket_id = defer_out.ticket_id.unwrap();
    assert!(defer_out.exact_ms.is_some());
    assert_eq!(
        eng.world.soldiers[&s0]
            .pending_action
            .as_ref()
            .unwrap()
            .action_kind,
        "move",
        "0ms pending_action must be populated immediately before tick step"
    );
    assert_eq!(eng.world.soldiers[&s0].order, SoldierOrder::Idle);

    // Cancel before activation -> pending_action cleared cleanly!
    let cancel_out = eng.submit_command(TacticalCommand::CancelStepEvent { event_id: ticket_id }, 5);
    assert!(cancel_out.accepted);
    assert!(eng.world.soldiers[&s0].pending_action.is_none());

    // 3. Save/Load mid-mandate and step past deadline -> bit-identical SHA-256 + DisciplinaryRecord!
    let saved = eng.save_json().unwrap();
    let mut eng_b = PureEngine::new_blank(16, 16, 0.0, SimRuleset::arcade_sandbox()).unwrap();
    eng_b.load_json(&saved).unwrap();
    assert_eq!(
        eng.world.authoritative_sha256(),
        eng_b.world.authoritative_sha256()
    );

    let morale_before = eng.world.units[&player_sq].morale;
    for _ in 0..3 {
        let a = eng.step_16s(Team::Red);
        let b = eng_b.step_16s(Team::Red);
        assert_eq!(a.report.authoritative_sha256, b.report.authoritative_sha256);
    }

    assert_eq!(eng.world.mandates[&mid].status, MandateStatus::Violated);
    assert_eq!(eng.world.disciplinary_records.len(), 1);
    assert_eq!(
        eng.world.disciplinary_records[0].charge_code,
        "FAILURE_TO_REACH_OBJECTIVE_ON_TIME"
    );
    assert_eq!(
        eng.world.units[&player_sq].morale, morale_before,
        "kernel MUST NOT tamper with unit morale/stats upon mandate violation"
    );
    assert!(
        eng.world.units[&player_sq].pos.x < 140.0,
        "player-controlled unit MUST NOT be hijacked toward mandate objective"
    );
}
