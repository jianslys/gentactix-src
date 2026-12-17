use crate::catalog::ItemCatalog;
use crate::clock::ballistics_field::{
    resolve_and_commit_radial_blast_with_derived, RadialBlastField,
};
use crate::clock::orchestrator::{trim_combat_logs, update_team_i_intel_after_commit};
use crate::clock::{TickOrchestrator, TickReport};
use crate::commands::{
    execute_command_immediate, execute_soldier_order_immediate, soldier_order_time_category,
    validate_soldier_order, validate_tactical_command_access, CommandOutcome, TacticalCommand,
};
use crate::directives::{
    build_active_directive_for_unit, clock_sec_to_tick, compute_directive_comm_delay_ticks,
    parse_clock_seconds, AuxCommandActionKind, AuxCommandActionRequest,
    AuxCommandActionResponse, CommandTableKind, GDirectiveTransition, PromotedCommandStatus,
};
use crate::math_ops::{WorldPos, TACTICAL_CELL_SIZE_M};
use crate::paperwork::{
    apply_active_decrees_to_ruleset, compile_wave_to_commands, evaluate_confrontation,
    validate_tactical_plan, ConfrontationSettlement, ConfrontationSettlementRequest,
    DecreeDocument, FieldSlipInstance, SlipStatus, TacticalPlanPutResponse,
    TacticalPlanSignRequest, TacticalPlanSignResponse, TacticalPlanState,
};
use crate::preview::{
    preview_engineer_work, preview_fire_arc, preview_los_between, preview_move_path,
    PreviewLosArcResult, PreviewLosLineResult, PreviewPathResult, PreviewWorkResult,
};
use crate::ruleset::{ScenarioImportSpec, ScenarioSpec, SimRuleset};
use crate::state::{
    CombatLogEntry, DerivedState, PendingSoldierAction, SoldierId, TickScratch, WorldState,
};
use crate::step_cache::{
    ActiveWaveDirective, ScheduledEventKind, ScheduledStepEvent, WaveZoneKind,
};
use crate::time_machine::{
    mix_time_unit_hash, query_time_lut, TimeMachineFramePayload,
};
use crate::types::{EngineerWorkKind, MoveStance, Team, UnitId};
use crate::visibility::{
    build_egress_playback_frame, build_observed_unit_detail, build_observed_view_with_hash,
    ObservedStateView, VisibleUnitView,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::Mutex;

pub const MAX_CONFRONTATION_HISTORY: usize = 512;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EngineStepOutput {
    pub report: TickReport,
    pub playback: TimeMachineFramePayload,
    pub activated_commands: Vec<CommandOutcome>,
}

/// Top-level 8-Pillar Pure Simulation Engine assembly.
pub struct PureEngine {
    pub catalog: ItemCatalog,
    pub world: WorldState,
    pub derived: DerivedState,
    pub scratch: TickScratch,
    pub last_report: Option<TickReport>,
    cached_sha256: Mutex<Option<String>>,
}

impl PureEngine {
    #[inline]
    fn invalidate_sha256_cache(&mut self) {
        if let Ok(slot) = self.cached_sha256.get_mut() {
            *slot = None;
        }
    }

    #[inline]
    fn set_cached_sha256(&mut self, sha: String) {
        if let Ok(slot) = self.cached_sha256.get_mut() {
            *slot = Some(sha);
        }
    }

    pub fn new_blank(
        rows: usize,
        cols: usize,
        base_elevation_m: f32,
        ruleset: SimRuleset,
    ) -> Result<Self, String> {
        let catalog = ItemCatalog::embedded().map_err(|errs| errs.join("; "))?;
        let world = WorldState::new_blank(rows, cols, base_elevation_m, ruleset);
        let mut derived = DerivedState::new(world.terrain.rows, world.terrain.cols);
        derived.rebuild_if_needed(&world);
        Ok(Self {
            catalog,
            world,
            derived,
            scratch: TickScratch::default(),
            last_report: None,
            cached_sha256: Mutex::new(None),
        })
    }

    pub fn from_scenario(spec: &ScenarioSpec) -> Result<Self, String> {
        let catalog = ItemCatalog::embedded().map_err(|errs| errs.join("; "))?;
        let mut world = spec.build_world(&catalog)?;
        update_team_i_intel_after_commit(&mut world, &[]);
        let mut derived = DerivedState::new(world.terrain.rows, world.terrain.cols);
        derived.rebuild_if_needed(&world);
        Ok(Self {
            catalog,
            world,
            derived,
            scratch: TickScratch::default(),
            last_report: None,
            cached_sha256: Mutex::new(None),
        })
    }

    pub fn from_scenario_import(spec: &ScenarioImportSpec) -> Result<Self, String> {
        let catalog = ItemCatalog::embedded().map_err(|errs| errs.join("; "))?;
        let mut world = spec.build_world(&catalog)?;
        update_team_i_intel_after_commit(&mut world, &[]);
        let mut derived = DerivedState::new(world.terrain.rows, world.terrain.cols);
        derived.rebuild_if_needed(&world);
        Ok(Self {
            catalog,
            world,
            derived,
            scratch: TickScratch::default(),
            last_report: None,
            cached_sha256: Mutex::new(None),
        })
    }

    pub fn submit_command(&mut self, mut cmd: TacticalCommand, cmd_sec_in_tick: u32) -> CommandOutcome {
        self.invalidate_sha256_cache();
        if let TacticalCommand::CancelStepEvent { event_id } = cmd {
            let hint = self.derived.step_event_index.get(&event_id).copied();
            let outcome = match self.world.cancel_step_event(event_id, hint) {
                Some(removed) => {
                    match removed.kind {
                        ScheduledEventKind::TimedDetonation { instance_id, .. } => {
                            if let Some(inst) = self.world.world_instances.get_mut(&instance_id) {
                                inst.active = false;
                            }
                        }
                        ScheduledEventKind::SoldierCommandTicket { soldier_id, .. } => {
                            if let Some(s) = self.world.soldiers.get_mut(&soldier_id) {
                                if s.pending_action
                                    .as_ref()
                                    .is_some_and(|p| p.ticket_id == event_id)
                                {
                                    s.pending_action = None;
                                }
                            }
                        }
                        _ => {}
                    }
                    CommandOutcome::ok(
                        "STEP_EVENT_CANCELLED",
                        format!("cancelled event #{event_id}"),
                        None,
                    )
                }
                None => CommandOutcome::reject(
                    "EVENT_NOT_FOUND",
                    format!("step_cache event #{event_id} not found"),
                ),
            };
            self.derived.sync_step_event_index(&self.world);
            self.derived.rebuild_if_needed(&self.world);
            return outcome;
        }

        // Handle 0ms pending_action + Time Machine LUT deferral for single-soldier orders!
        if let TacticalCommand::IssueSoldierOrder { soldier_id, ref order } = cmd {
            let peer_target_id = match validate_soldier_order(&self.world, soldier_id, order) {
                Ok(pid) => pid,
                Err((code, detail)) => return CommandOutcome::reject(&code, detail),
            };
            if self.world.ruleset.enable_time_machine_deferral {
                let cat = soldier_order_time_category(order);
                let s_ref = &self.world.soldiers[&soldier_id.0];
                let team = s_ref.team;
                let s_name = s_ref.callsign.clone();
                let t_cmd_clamped = cmd_sec_in_tick.clamp(1, 16);
                let issued_abs_sec = self.world.tick * 16 + (t_cmd_clamped as u64);
                let hash_m = mix_time_unit_hash(issued_abs_sec, &s_name);
                let lut = query_time_lut(cat, hash_m);
                let activate_tick = self.world.tick.saturating_add(1 + lut.turn_skip as u64);
                let ev_id = self.world.alloc_event_id();
                let scheduled = ScheduledStepEvent {
                    event_id: ev_id,
                    source_tick: self.world.tick,
                    target_tick: activate_tick,
                    exact_ms: lut.exact_ms,
                    team,
                    kind: ScheduledEventKind::SoldierCommandTicket {
                        soldier_id: soldier_id.0,
                        cmd_sec_in_tick: t_cmd_clamped,
                        category: cat,
                        order: order.clone(),
                        peer_target_id,
                    },
                };
                if let Err(e) = self.world.schedule_step_event(scheduled) {
                    return CommandOutcome::reject("SCHEDULE_FAILED", e);
                }
                if let Some(s_mut) = self.world.soldiers.get_mut(&soldier_id.0) {
                    s_mut.pending_action = Some(PendingSoldierAction {
                        ticket_id: ev_id,
                        action_kind: order.enum_tag().to_string(),
                        order: order.clone(),
                        peer_target_id,
                        activate_tick,
                        activate_exact_ms: lut.exact_ms,
                    });
                }
                self.derived.sync_step_event_index(&self.world);
                return CommandOutcome {
                    accepted: true,
                    deferred_until_tick: Some(activate_tick),
                    ticket_id: Some(ev_id),
                    exact_ms: Some(lut.exact_ms),
                    remote_delay_ticks: None,
                    via_runner: None,
                    code: "DEFERRED_SOLDIER_ORDER".into(),
                    detail: format!(
                        "soldier {} pending '{}' -> activates at tick {} ({}ms)",
                        soldier_id.0,
                        order.enum_tag(),
                        activate_tick,
                        lut.exact_ms
                    ),
                    created_id: Some(soldier_id.0),
                };
            }
        }

        let access = match validate_tactical_command_access(&self.world, &cmd) {
            Ok(acc) => acc,
            Err((code, detail)) => return CommandOutcome::reject(&code, detail),
        };

        if let TacticalCommand::IssueCommanderWave { delay_ticks, .. } = &mut cmd {
            *delay_ticks = delay_ticks.saturating_add(access.delay_ticks);
        }

        if let Some(cat) = cmd.time_category() {
            if self.world.ruleset.enable_time_machine_deferral || access.delay_ticks > 0 {
                let team = cmd
                    .subject_unit_id()
                    .and_then(|id| self.world.units.get(&id.0))
                    .map(|u| u.team)
                    .unwrap_or(Team::Neutral);
                let unit_name = cmd
                    .subject_unit_id()
                    .and_then(|id| self.world.units.get(&id.0))
                    .map(|u| u.callsign.clone())
                    .unwrap_or_else(|| "global".to_string());

                let t_cmd_clamped = cmd_sec_in_tick.clamp(1, 16);
                let issued_abs_sec = self.world.tick * 16 + (t_cmd_clamped as u64);
                let hash_m = mix_time_unit_hash(issued_abs_sec, &unit_name);
                let lut = query_time_lut(cat, hash_m);
                let tm_skip = if self.world.ruleset.enable_time_machine_deferral {
                    1 + lut.turn_skip as u64
                } else {
                    0
                };
                let activate_tick = self
                    .world
                    .tick
                    .saturating_add(access.delay_ticks)
                    .saturating_add(tm_skip);
                let ev_id = self.world.alloc_event_id();
                let scheduled = ScheduledStepEvent {
                    event_id: ev_id,
                    source_tick: self.world.tick,
                    target_tick: activate_tick,
                    exact_ms: lut.exact_ms,
                    team,
                    kind: ScheduledEventKind::CommandTicket {
                        cmd_sec_in_tick: t_cmd_clamped,
                        category: Some(cat),
                        unit_name,
                        command: Box::new(cmd),
                    },
                };
                if let Err(e) = self.world.schedule_step_event(scheduled) {
                    return CommandOutcome::reject("SCHEDULE_FAILED", e);
                }
                self.derived.sync_step_event_index(&self.world);
                let is_remote = access.delay_ticks > 0;
                let code = if is_remote {
                    "DEFERRED_REMOTE_COMMAND"
                } else {
                    "DEFERRED_TO_TIME_MACHINE"
                };
                let detail = if is_remote {
                    format!("{}; activates at tick {activate_tick}", access.detail)
                } else {
                    format!("deferred via {:?} until tick {activate_tick}", cat)
                };
                return CommandOutcome {
                    accepted: true,
                    deferred_until_tick: Some(activate_tick),
                    ticket_id: Some(ev_id),
                    exact_ms: Some(lut.exact_ms),
                    remote_delay_ticks: is_remote.then_some(access.delay_ticks),
                    via_runner: is_remote.then_some(access.via_runner),
                    code: code.into(),
                    detail,
                    created_id: None,
                };
            }
        }

        let outcome = execute_command_immediate(&mut self.world, &self.catalog, &cmd);
        self.derived.sync_step_event_index(&self.world);
        self.derived.rebuild_if_needed(&self.world);
        outcome
    }

    pub fn step_16s(&mut self, observer_team: Team) -> EngineStepOutput {
        self.try_step_16s(observer_team)
            .expect("PureEngine::step_16s invariant violation")
    }

    pub fn try_step_16s(&mut self, observer_team: Team) -> Result<EngineStepOutput, String> {
        self.invalidate_sha256_cache();
        let target_tick = self.world.tick.saturating_add(1);
        let due = self.world.drain_due_step_events(target_tick);

        let mut activated_commands = Vec::with_capacity(due.len());
        for ev in due {
            match ev.kind {
                ScheduledEventKind::CommandTicket { command, .. } => {
                    let out =
                        execute_command_immediate(&mut self.world, &self.catalog, &command);
                    activated_commands.push(out);
                }
                ScheduledEventKind::TimedDetonation {
                    instance_id,
                    team: _,
                    pos,
                    blast_radius_m,
                    blast_kpa,
                    crater_depth_m,
                } => {
                    let was_active = self
                        .world
                        .world_instances
                        .get_mut(&instance_id)
                        .is_some_and(|inst| {
                            let prev = inst.active;
                            inst.active = false;
                            prev
                        });
                    if was_active {
                        self.derived.rebuild_if_needed(&self.world);
                        apply_area_detonation(
                            &mut self.world,
                            Some(&self.derived),
                            target_tick,
                            pos,
                            blast_radius_m,
                            blast_kpa,
                            crater_depth_m,
                            format!("timed charge #{instance_id} detonated"),
                        );
                        activated_commands.push(CommandOutcome::ok(
                            "TIMED_DETONATION",
                            format!("instance #{instance_id} detonated at tick {target_tick}"),
                            Some(instance_id as u32),
                        ));
                    }
                }
                ScheduledEventKind::CommanderWave {
                    wave_id,
                    team,
                    zones,
                } => {
                    self.derived.rebuild_if_needed(&self.world);
                    for z in &zones {
                        if z.kind == WaveZoneKind::Bombardment {
                            apply_area_detonation(
                                &mut self.world,
                                Some(&self.derived),
                                target_tick,
                                z.center,
                                z.radius_m.max(16.0),
                                120.0 * z.g0_weight.max(0.5),
                                1.5,
                                format!("commander wave #{wave_id} bombardment"),
                            );
                        }
                    }
                    self.world.active_wave_directives.push(ActiveWaveDirective {
                        wave_id,
                        team,
                        activated_tick: target_tick,
                        zones,
                    });
                    self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                    activated_commands.push(CommandOutcome::ok(
                        "COMMANDER_WAVE_ACTIVATED",
                        format!("wave #{wave_id} active at tick {target_tick}"),
                        Some(wave_id as u32),
                    ));
                }
                ScheduledEventKind::SoldierCommandTicket {
                    soldier_id,
                    order,
                    ..
                } => {
                    let out = execute_soldier_order_immediate(
                        &mut self.world,
                        &self.catalog,
                        SoldierId(soldier_id),
                        &order,
                    );
                    activated_commands.push(out);
                }
                ScheduledEventKind::GDirectiveTransition { transition } => {
                    let out = apply_g_directive_transition(&mut self.world, transition);
                    activated_commands.push(out);
                }
            }
        }

        self.derived.sync_step_event_index(&self.world);
        self.derived.rebuild_if_needed(&self.world);
        let report = TickOrchestrator::try_step_16s(
            &mut self.world,
            &mut self.derived,
            &mut self.scratch,
            &self.catalog,
        )?;
        self.set_cached_sha256(report.authoritative_sha256.clone());
        let playback = build_egress_playback_frame(&self.world, &report, observer_team);
        self.last_report = Some(report.clone());
        Ok(EngineStepOutput {
            report,
            playback,
            activated_commands,
        })
    }

    pub fn step_n_ticks(&mut self, n: u32, observer_team: Team) -> Vec<EngineStepOutput> {
        self.try_step_n_ticks(n, observer_team)
            .expect("PureEngine::step_n_ticks invariant violation")
    }

    pub fn try_step_n_ticks(
        &mut self,
        n: u32,
        observer_team: Team,
    ) -> Result<Vec<EngineStepOutput>, String> {
        let mut out = Vec::with_capacity(n as usize);
        for _ in 0..n {
            out.push(self.try_step_16s(observer_team)?);
        }
        Ok(out)
    }

    pub fn observe(&self, observer_team: Team) -> ObservedStateView {
        let recent_logs = self
            .last_report
            .as_ref()
            .map(|r| r.tick_logs.as_slice())
            .unwrap_or(&[]);
        let sha = self.authoritative_sha256();
        build_observed_view_with_hash(&self.world, observer_team, recent_logs, Some(&sha))
    }

    pub fn observe_unit_detail(&self, observer_team: Team, unit_id: UnitId) -> Option<VisibleUnitView> {
        let recent_logs = self
            .last_report
            .as_ref()
            .map(|r| r.tick_logs.as_slice())
            .unwrap_or(&[]);
        build_observed_unit_detail(&self.world, observer_team, unit_id, recent_logs)
    }

    pub fn preview_move(
        &self,
        unit_id: UnitId,
        goal: WorldPos,
        stance: MoveStance,
    ) -> Result<PreviewPathResult, String> {
        preview_move_path(&self.world, unit_id, goal, stance)
    }

    pub fn preview_fire_arc(
        &self,
        unit_id: UnitId,
        center_angle_deg: f32,
        half_arc_deg: f32,
        ray_count: usize,
        max_dist_m: f32,
    ) -> Result<PreviewLosArcResult, String> {
        preview_fire_arc(
            &self.world,
            unit_id,
            center_angle_deg,
            half_arc_deg,
            ray_count,
            max_dist_m,
        )
    }

    pub fn preview_los(
        &self,
        from: WorldPos,
        to: WorldPos,
        max_vision_m: f32,
    ) -> PreviewLosLineResult {
        preview_los_between(&self.world, from, to, max_vision_m)
    }

    pub fn preview_engineer_work(
        &self,
        unit_id: UnitId,
        work: EngineerWorkKind,
        control_points: &[WorldPos],
    ) -> Result<PreviewWorkResult, String> {
        preview_engineer_work(&self.world, unit_id, work, control_points)
    }

    pub fn save_json(&self) -> Result<String, String> {
        self.world.save_json()
    }

    pub fn load_json(&mut self, json: &str) -> Result<(), String> {
        let world = WorldState::load_json(json)?;
        self.world = world;
        self.derived = DerivedState::new(self.world.terrain.rows, self.world.terrain.cols);
        self.derived.rebuild_if_needed(&self.world);
        self.scratch.clear_and_assert_empty();
        self.last_report = None;
        self.invalidate_sha256_cache();
        Ok(())
    }

    // ---------------------------------------------------------------------------------------------
    // Clean Read/Write Facades (keeps `gentactix-server` decoupled from `WorldState`/`DerivedState`)
    // ---------------------------------------------------------------------------------------------

    pub fn authoritative_sha256(&self) -> String {
        if let Ok(mut guard) = self.cached_sha256.lock() {
            if let Some(ref cached) = *guard {
                return cached.clone();
            }
            let computed = self.world.authoritative_sha256();
            *guard = Some(computed.clone());
            return computed;
        }
        self.world.authoritative_sha256()
    }

    pub fn ruleset(&self) -> SimRuleset {
        self.world.ruleset.clone()
    }

    pub fn world_summary(&self) -> (u64, u64, usize, usize) {
        (
            self.world.tick,
            self.world.clock_seconds,
            self.world.units.len(),
            self.world.platoons.len(),
        )
    }

    pub fn terrain_binary_stream(&self) -> Vec<u8> {
        self.world.terrain.to_binary_stream()
    }

    pub fn catalog_manifest(&self) -> Value {
        json!({
            "version": self.catalog.version,
            "schema": self.catalog.schema,
            "count": self.catalog.len(),
            "items": self.catalog.to_raw_items()
        })
    }

    pub fn observe_field(&self, kind: &str, observer_team: Team) -> Result<Value, String> {
        let (rows, cols) = (self.world.terrain.rows, self.world.terrain.cols);
        let ti = observer_team.index().unwrap_or(0);
        match kind {
            "i" => Ok(json!({
                "kind": "i",
                "observer_team": observer_team,
                "rows": rows,
                "cols": cols,
                "cell_m": TACTICAL_CELL_SIZE_M,
                "values": self.derived.team_i_field_threat[ti],
                "i_intel": self.world.team_i_intel[ti],
                "i_vis_tier": self.world.team_i_vis_tier[ti],
                "h_blast": self.world.cell_h_blast,
                "i_threat": self.derived.team_i_field_threat[ti],
            })),
            "g" => Ok(json!({
                "kind": "g",
                "rows": rows,
                "cols": cols,
                "cell_m": TACTICAL_CELL_SIZE_M,
                "cells": self.derived.g_field_cells,
            })),
            "l" => {
                let fog_enforced =
                    self.world.ruleset.enforce_fog_of_war && observer_team != Team::Neutral;
                let filtered: std::collections::BTreeMap<u32, _> = self
                    .world
                    .life_fields
                    .iter()
                    .filter(|(_, patch)| {
                        if !fog_enforced {
                            return true;
                        }
                        self.world
                            .units
                            .get(&patch.owner_squad_id.0)
                            .is_some_and(|u| u.team == observer_team || u.team == Team::Neutral)
                    })
                    .map(|(&k, v)| (k, v))
                    .collect();
                Ok(json!({
                    "kind": "l",
                    "observer_team": observer_team,
                    "cell_m": TACTICAL_CELL_SIZE_M,
                    "life_fields": filtered,
                }))
            }
            _ => Err("field kind must be 'i', 'g', or 'l'".into()),
        }
    }

    // ---------------------------------------------------------------------------------------------
    // v2.3 Authoritative M-CAD Tactical Plan, O1/O1A/F1 Slips, Q1/Q2 Confrontation, F1.Z1 Decrees
    // ---------------------------------------------------------------------------------------------

    pub fn get_tactical_plan(&self) -> TacticalPlanState {
        self.world.tactical_plan.clone()
    }

    pub fn put_tactical_plan(
        &mut self,
        plan: TacticalPlanState,
    ) -> Result<TacticalPlanPutResponse, String> {
        validate_tactical_plan(&plan, &self.world.terrain.geom)?;
        let wave_count = plan.waves.len();
        let graphic_count = plan.graphics.len();
        self.world.tactical_plan = plan;
        self.world.tactical_plan_revision = self.world.tactical_plan_revision.saturating_add(1);
        self.invalidate_sha256_cache();
        Ok(TacticalPlanPutResponse {
            ok: true,
            revision: self.world.tactical_plan_revision,
            wave_count,
            graphic_count,
        })
    }

    pub fn sign_tactical_plan_wave(
        &mut self,
        req: TacticalPlanSignRequest,
    ) -> Result<TacticalPlanSignResponse, String> {
        if req.signer.trim().is_empty() {
            return Err("signer must be non-empty".into());
        }
        let commands = compile_wave_to_commands(
            &self.world.tactical_plan,
            &req,
            &self.world.terrain.geom,
        )?;
        for w in &mut self.world.tactical_plan.waves {
            if w.id == req.wave_id {
                w.locked = true;
            }
        }
        for g in &mut self.world.tactical_plan.graphics {
            if g.wave_id.as_deref() == Some(req.wave_id.as_str()) {
                g.locked = true;
            }
        }
        for pc in &mut self.world.tactical_plan.promoted_commands {
            if pc.target_table == CommandTableKind::WaveLedger
                && pc.wave_id.as_deref() == Some(req.wave_id.as_str())
            {
                pc.status = PromotedCommandStatus::SignedLocked;
            }
        }
        self.world.tactical_plan_revision = self.world.tactical_plan_revision.saturating_add(1);
        self.derived.rebuild_if_needed(&self.world);

        let wave_cmds: Vec<_> = self
            .world
            .tactical_plan
            .promoted_commands
            .iter()
            .filter(|pc| {
                pc.target_table == CommandTableKind::WaveLedger
                    && pc.wave_id.as_deref() == Some(req.wave_id.as_str())
                    && !pc.points.is_empty()
            })
            .cloned()
            .collect();

        let mut outcomes = Vec::new();
        let cur_tick = self.world.tick;
        let epoch_s = self.world.epoch_seconds;

        for pc in &wave_cmds {
            let slot_count = pc.unit_ids.len().max(1);
            for (slot_idx, &uid) in pc.unit_ids.iter().enumerate() {
                let comm_delay = compute_directive_comm_delay_ticks(
                    &self.world,
                    &self.derived,
                    req.hq_unit_id,
                    uid,
                );
                let planned_tick = pc
                    .unit_schedules
                    .as_ref()
                    .and_then(|m| m.get(&uid))
                    .map(|s| clock_sec_to_tick(epoch_s, s.start_sec))
                    .or_else(|| {
                        parse_clock_seconds(&pc.start_time_text)
                            .map(|s| clock_sec_to_tick(epoch_s, s))
                    })
                    .unwrap_or(cur_tick);
                let activate_tick = planned_tick
                    .max(cur_tick.saturating_add(comm_delay.max(req.delay_ticks)));
                let dir = build_active_directive_for_unit(
                    pc,
                    req.team,
                    uid,
                    slot_idx,
                    slot_count,
                    activate_tick,
                    epoch_s,
                    planned_tick,
                );
                let out = schedule_or_apply_g_transition(
                    &mut self.world,
                    req.team,
                    activate_tick,
                    comm_delay,
                    uid,
                    GDirectiveTransition::Activate { directive: dir },
                );
                outcomes.push(out);
            }
        }
        self.derived.sync_step_event_index(&self.world);
        self.derived.rebuild_if_needed(&self.world);

        self.world.combat_logs.push(CombatLogEntry {
            tick: self.world.tick,
            actor_id: UnitId(req.hq_unit_id.unwrap_or(0)),
            target_id: None,
            kind: "wave_signed".into(),
            dist_m: 0.0,
            casualties: 0,
            hp_loss: 0.0,
            suppression_add: 0.0,
            ammo_spent: 0,
            message: format!(
                "wave '{}' signed by {} ({} commands dispatched)",
                req.wave_id,
                req.signer,
                commands.len()
            ),
        });
        trim_combat_logs(&mut self.world.combat_logs);
        self.invalidate_sha256_cache();

        Ok(TacticalPlanSignResponse {
            ok: true,
            wave_id: req.wave_id,
            locked: true,
            dispatched_commands: commands,
            outcomes,
        })
    }

    pub fn act_tactical_plan_aux(
        &mut self,
        req: AuxCommandActionRequest,
    ) -> Result<AuxCommandActionResponse, String> {
        let pc = self
            .world
            .tactical_plan
            .promoted_commands
            .iter()
            .find(|c| {
                c.id == req.command_id && c.target_table == CommandTableKind::AuxCommandLedger
            })
            .cloned()
            .ok_or_else(|| format!("unknown aux command '{}'", req.command_id))?;

        self.derived.rebuild_if_needed(&self.world);
        let cur_tick = self.world.tick;
        let epoch_s = self.world.epoch_seconds;
        let mut max_delay = 0u64;
        for &uid in &pc.unit_ids {
            let d = compute_directive_comm_delay_ticks(&self.world, &self.derived, req.hq_unit_id, uid);
            max_delay = max_delay.max(d);
        }
        let effective_tick = cur_tick.saturating_add(max_delay);

        let next_status = match req.action {
            AuxCommandActionKind::Dispatch => {
                let slot_count = pc.unit_ids.len().max(1);
                for (slot_idx, &uid) in pc.unit_ids.iter().enumerate() {
                    let d = compute_directive_comm_delay_ticks(
                        &self.world,
                        &self.derived,
                        req.hq_unit_id,
                        uid,
                    );
                    let act_tick = cur_tick.saturating_add(d);
                    let dir = build_active_directive_for_unit(
                        &pc,
                        req.team,
                        uid,
                        slot_idx,
                        slot_count,
                        act_tick,
                        epoch_s,
                        cur_tick,
                    );
                    let _ = schedule_or_apply_g_transition(
                        &mut self.world,
                        req.team,
                        act_tick,
                        d,
                        uid,
                        GDirectiveTransition::Activate { directive: dir },
                    );
                }
                if max_delay == 0 {
                    PromotedCommandStatus::Active
                } else {
                    PromotedCommandStatus::InTransit
                }
            }
            AuxCommandActionKind::Revoke => {
                if max_delay == 0 {
                    let _ = apply_g_directive_transition(
                        &mut self.world,
                        GDirectiveTransition::Revoke {
                            command_id: req.command_id.clone(),
                            unit_id: None,
                        },
                    );
                    PromotedCommandStatus::Revoked
                } else {
                    let _ = schedule_or_apply_g_transition(
                        &mut self.world,
                        req.team,
                        effective_tick,
                        max_delay,
                        0,
                        GDirectiveTransition::Revoke {
                            command_id: req.command_id.clone(),
                            unit_id: None,
                        },
                    );
                    PromotedCommandStatus::Revoking
                }
            }
        };

        if let Some(entry) = self
            .world
            .tactical_plan
            .promoted_commands
            .iter_mut()
            .find(|c| c.id == req.command_id)
        {
            entry.status = next_status;
            entry.comm_delay_ms = Some(max_delay.saturating_mul(16_000));
        }
        self.world.tactical_plan_revision = self.world.tactical_plan_revision.saturating_add(1);
        self.derived.sync_step_event_index(&self.world);
        self.derived.rebuild_if_needed(&self.world);
        self.invalidate_sha256_cache();

        Ok(AuxCommandActionResponse {
            ok: true,
            command_id: req.command_id,
            status: next_status,
            comm_delay_ticks: max_delay,
            effective_tick,
        })
    }

    pub fn list_field_slips(&self, status_filter: Option<SlipStatus>) -> Vec<FieldSlipInstance> {
        self.world
            .field_slips
            .values()
            .filter(|sl| status_filter.is_none_or(|st| sl.status == st))
            .cloned()
            .collect()
    }

    pub fn upsert_field_slip(
        &mut self,
        mut slip: FieldSlipInstance,
    ) -> Result<FieldSlipInstance, String> {
        if slip.slip_id.trim().is_empty() {
            return Err("slip_id must be non-empty".into());
        }
        if matches!(slip.status, SlipStatus::Stamped | SlipStatus::Dispatched) {
            if slip.stamped_tick.is_none() {
                slip.stamped_tick = Some(self.world.tick);
            }
            if slip.stamp_seal.is_none() {
                slip.stamp_seal = Some(format!("SEAL-{:?}-T{}", slip.family, self.world.tick));
            }
        }
        if slip.created_tick == 0 {
            slip.created_tick = self.world.tick;
        }
        self.world
            .field_slips
            .insert(slip.slip_id.clone(), slip.clone());
        self.invalidate_sha256_cache();
        Ok(slip)
    }

    pub fn settle_confrontation(
        &mut self,
        req: ConfrontationSettlementRequest,
    ) -> Result<ConfrontationSettlement, String> {
        let settlement = evaluate_confrontation(&self.world, &req)?;
        self.world.legitimacy_score =
            (self.world.legitimacy_score + settlement.legitimacy_delta).clamp(0.0, 2.0);
        self.world.mission_status.legitimacy = self.world.legitimacy_score;
        self.world.confrontation_history.push(settlement.clone());
        if self.world.confrontation_history.len() > MAX_CONFRONTATION_HISTORY {
            let excess = self.world.confrontation_history.len() - MAX_CONFRONTATION_HISTORY;
            self.world.confrontation_history.drain(0..excess);
        }
        self.world.combat_logs.push(CombatLogEntry {
            tick: self.world.tick,
            actor_id: UnitId(req.inspector_unit_id),
            target_id: None,
            kind: "confrontation_settled".into(),
            dist_m: 0.0,
            casualties: 0,
            hp_loss: 0.0,
            suppression_add: 0.0,
            ammo_spent: 0,
            message: format!(
                "{:?} {} vs '{}' -> {:?} ({})",
                req.stage,
                req.confrontation_id,
                req.subject_id,
                settlement.verdict,
                settlement.receipt_code
            ),
        });
        trim_combat_logs(&mut self.world.combat_logs);
        self.invalidate_sha256_cache();
        Ok(settlement)
    }

    pub fn get_wartime_decrees(&self) -> (u64, Vec<DecreeDocument>) {
        (self.world.decree_version, self.world.wartime_decrees.clone())
    }

    pub fn put_wartime_decrees(
        &mut self,
        decrees: Vec<DecreeDocument>,
    ) -> Result<(u64, usize), String> {
        for d in &decrees {
            if d.decree_id.trim().is_empty() || d.code.trim().is_empty() {
                return Err("decree_id and code must be non-empty".into());
            }
        }
        let count = decrees.len();
        self.world.wartime_decrees = decrees;
        self.world.decree_version = self.world.decree_version.saturating_add(1);
        let tick = self.world.tick;
        let _ = apply_active_decrees_to_ruleset(
            &self.world.wartime_decrees,
            tick,
            &mut self.world.ruleset,
        );
        self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
        self.derived.rebuild_if_needed(&self.world);
        self.invalidate_sha256_cache();
        Ok((self.world.decree_version, count))
    }
}

#[allow(clippy::too_many_arguments)]
fn apply_area_detonation(
    world: &mut WorldState,
    derived_opt: Option<&DerivedState>,
    tick: u64,
    center: WorldPos,
    blast_radius_m: f32,
    blast_kpa: f32,
    crater_depth_m: f32,
    message: String,
) {
    let burst_z = world.terrain.elevation_at(center).unwrap_or(0.0) + 0.5;
    let totals = resolve_and_commit_radial_blast_with_derived(
        world,
        derived_opt,
        tick,
        &RadialBlastField {
            source_id: UnitId(0),
            center,
            burst_z,
            radius_m: blast_radius_m,
            peak_kpa: blast_kpa,
            fragments_total: 120,
            frag_armor_pen_mm: 22.0,
            frag_damage: 14.0,
            crater_depth_m,
            det_seed: tick ^ 0x517cc1b727220a95,
        },
    );
    world.combat_logs.push(CombatLogEntry {
        tick,
        actor_id: UnitId(0),
        target_id: totals.primary_target_id,
        kind: "detonation".into(),
        dist_m: totals.primary_dist_m,
        casualties: totals.casualties,
        hp_loss: totals.hp_loss,
        suppression_add: totals.suppression_add.max(1.5),
        ammo_spent: 0,
        message,
    });
    world.unit_revision = world.unit_revision.wrapping_add(1);
}

fn schedule_or_apply_g_transition(
    world: &mut WorldState,
    team: Team,
    target_tick: u64,
    comm_delay: u64,
    uid: u32,
    transition: GDirectiveTransition,
) -> CommandOutcome {
    if target_tick <= world.tick {
        return apply_g_directive_transition(world, transition);
    }
    let ev_id = world.alloc_event_id();
    let scheduled = ScheduledStepEvent {
        event_id: ev_id,
        source_tick: world.tick,
        target_tick,
        exact_ms: 0,
        team,
        kind: ScheduledEventKind::GDirectiveTransition { transition },
    };
    if let Err(e) = world.schedule_step_event(scheduled) {
        return CommandOutcome::reject("SCHEDULE_FAILED", e);
    }
    CommandOutcome {
        accepted: true,
        deferred_until_tick: Some(target_tick),
        ticket_id: Some(ev_id),
        exact_ms: Some(0),
        remote_delay_ticks: (comm_delay > 0).then_some(comm_delay),
        via_runner: None,
        code: "G_DIRECTIVE_SCHEDULED".into(),
        detail: format!("unit #{uid} scheduled for tick {target_tick} (comm={comm_delay})"),
        created_id: Some(uid),
    }
}

fn apply_g_directive_transition(
    world: &mut WorldState,
    transition: GDirectiveTransition,
) -> CommandOutcome {
    match transition {
        GDirectiveTransition::Activate { directive } => {
            let uid = directive.unit_id;
            let cmd_id = directive.command_id.clone();
            let table = directive.source_table;
            if table == CommandTableKind::WaveLedger {
                world.active_g_directives.retain(|d| {
                    !(d.source_table == CommandTableKind::WaveLedger && d.unit_id == uid)
                });
            } else {
                world
                    .active_g_directives
                    .retain(|d| !(d.command_id == cmd_id && d.unit_id == uid));
                if let Some(pc) = world
                    .tactical_plan
                    .promoted_commands
                    .iter_mut()
                    .find(|c| c.id == cmd_id)
                {
                    pc.status = PromotedCommandStatus::Active;
                }
            }
            world.active_g_directives.push(directive);
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok(
                "G_DIRECTIVE_ACTIVE",
                format!("G-field directive '{cmd_id}' assigned to unit #{uid}"),
                Some(uid),
            )
        }
        GDirectiveTransition::Revoke {
            command_id,
            unit_id,
        } => {
            world.active_g_directives.retain(|d| {
                !(d.command_id == command_id && unit_id.is_none_or(|u| d.unit_id == u))
            });
            if let Some(pc) = world
                .tactical_plan
                .promoted_commands
                .iter_mut()
                .find(|c| c.id == command_id)
            {
                pc.status = PromotedCommandStatus::Revoked;
            }
            world.unit_revision = world.unit_revision.wrapping_add(1);
            CommandOutcome::ok(
                "G_DIRECTIVE_REVOKED",
                format!("G-field directive '{command_id}' revoked (completed work preserved)"),
                unit_id,
            )
        }
    }
}

impl PureEngine {
    /// Sets up deterministic physical initial conditions for Cadence Debug demonstrations.
    pub fn setup_cadence_demo(&mut self, demo: &str) -> Result<Value, String> {
        use crate::cadence::{SoldierStance, VehiclePowertrainState, DEFAULT_VEHICLE_FUEL_CAPACITY_L};
        use crate::math_ops::SchmidtPostureState;
        use crate::state::SoldierOrder;
        use crate::types::{FireDiscipline, UnitOrder};

        self.invalidate_sha256_cache();
        let red_tank_id = self
            .world
            .units
            .values()
            .find(|u| u.alive && u.team == Team::Red && u.is_vehicle)
            .map(|u| u.id);
        let blue_tank_id = self
            .world
            .units
            .values()
            .find(|u| u.alive && u.team == Team::Blue && u.is_vehicle)
            .map(|u| u.id)
            .or_else(|| {
                self.world
                    .units
                    .values()
                    .find(|u| u.alive && u.team == Team::Blue)
                    .map(|u| u.id)
            });
        let red_squad_id = self
            .world
            .units
            .values()
            .find(|u| u.alive && u.team == Team::Red && !u.is_vehicle && u.men > 0)
            .map(|u| u.id);

        match demo {
            "tank_sharp_turn" => {
                let vid = red_tank_id.ok_or_else(|| "no red vehicle".to_string())?;
                let rpos = self
                    .world
                    .units
                    .get(&vid.0)
                    .map(|u| u.pos)
                    .unwrap_or(WorldPos::new(384.0, 384.0));
                let mobility = self
                    .world
                    .units
                    .get(&vid.0)
                    .map(|u| u.mobility)
                    .unwrap_or(crate::types::MobilityKind::Tracked);
                // Pick a clean 90-degree (initial_facing, lateral_goal) pair whose arc-exit & post-turn corridor are open
                let mut start_facing = 180.0f32;
                let mut turn_goal = WorldPos::new(rpos.x, (rpos.y - 46.0).max(16.0));
                let candidates: [(f32, f32, f32); 4] = [
                    (180.0, 0.0, -46.0), // Heading West -> 90° right-arc North (wide-open x=380 lane)
                    (0.0, 0.0, -46.0),   // Heading East -> 90° left-arc North
                    (-90.0, 46.0, 0.0),  // Heading North -> 90° right-arc East
                    (0.0, 0.0, 46.0),    // Heading East -> 90° right-arc South
                ];
                for (init_deg, dx, dy) in candidates {
                    let cand = WorldPos::new(rpos.x + dx, rpos.y + dy);
                    let init_rad = init_deg.to_radians();
                    let goal_len = (dx * dx + dy * dy).sqrt().max(1.0);
                    let arc_probe = WorldPos::new(
                        rpos.x + init_rad.cos() * 5.0 + (dx / goal_len) * 3.0,
                        rpos.y + init_rad.sin() * 5.0 + (dy / goal_len) * 3.0,
                    );
                    let probe_ok = self
                        .world
                        .terrain
                        .geom
                        .world_to_cell(arc_probe)
                        .ok()
                        .is_some_and(|c| crate::clock::pathfinding::is_cell_passable(&self.world.terrain, mobility, c));
                    if probe_ok
                        && self.world.terrain.geom.world_to_cell(cand).is_ok()
                        && crate::clock::pathfinding::find_path_world(&self.world.terrain, mobility, arc_probe, cand, 6_000).is_some()
                    {
                        start_facing = init_deg;
                        turn_goal = cand;
                        break;
                    }
                }
                if let Some(u) = self.world.units.get_mut(&vid.0) {
                    u.facing_deg = start_facing;
                    let mut pt = VehiclePowertrainState::new_with_facing(start_facing, DEFAULT_VEHICLE_FUEL_CAPACITY_L);
                    pt.engine_running = true;
                    pt.gear = 3;
                    pt.speed_mps = 4.6;
                    pt.rpm = 2_350.0;
                    pt.turret_facing_deg = start_facing;
                    u.powertrain = Some(pt);
                    if let Some(vd) = &mut u.vehicle_damage {
                        vd.turret_facing_deg = start_facing;
                    }
                    u.order = UnitOrder::Move {
                        waypoints: vec![turn_goal],
                        stance: MoveStance::Normal,
                    };
                }
                self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                Ok(json!({
                    "ok": true,
                    "demo": demo,
                    "focus_unit_id": vid.0,
                    "focus_pos": rpos,
                    "summary": "90°急转弯演练：四号G单侧制动转向(无双流)——3档4.6m/s先刹车→切1档带前速画弧拐90°(内履带近刹死/外履带驱动)→提速"
                }))
            }
            "tank_cold_reverse" => {
                let vid = red_tank_id.ok_or_else(|| "no red vehicle".to_string())?;
                let pos = if let Some(u) = self.world.units.get_mut(&vid.0) {
                    u.facing_deg = 0.0;
                    u.powertrain = Some(VehiclePowertrainState::new_with_facing(
                        0.0,
                        DEFAULT_VEHICLE_FUEL_CAPACITY_L,
                    ));
                    u.order = UnitOrder::Move {
                        waypoints: vec![
                            WorldPos::new(u.pos.x + 56.0, u.pos.y),
                            WorldPos::new(u.pos.x + 40.0, u.pos.y),
                        ],
                        stance: MoveStance::Normal,
                    };
                    u.pos
                } else {
                    WorldPos::new(0.0, 0.0)
                };
                self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                Ok(json!({
                    "ok": true,
                    "demo": demo,
                    "focus_unit_id": vid.0,
                    "focus_pos": pos,
                    "summary": "红方坦克冷机待命：先点火→扭矩曲线逐档前进56m，再刹停切空挡挂R档倒退16m"
                }))
            }
            "tank_encounter_fire" => {
                let rid = red_tank_id.ok_or_else(|| "no red vehicle".to_string())?;
                let (rpos, r_wpn, r_ammo, r_fuze, r_mounts) = self
                    .world
                    .units
                    .get(&rid.0)
                    .map(|u| {
                        (
                            u.pos,
                            u.weapon_id.clone(),
                            u.ammo_id.clone(),
                            u.fuze_id.clone(),
                            u.mount_ids.clone(),
                        )
                    })
                    .unwrap_or_else(|| {
                        (
                            WorldPos::new(384.0, 384.0),
                            String::new(),
                            String::new(),
                            None,
                            Vec::new(),
                        )
                    });
                // Pick an open-LOS flank point 64..92m away so encounter turret slew & firing always trigger cleanly
                let mut spawn_pos = WorldPos::new((rpos.x + 76.0).min(500.0), (rpos.y + 12.0).min(500.0));
                let mut target_pos = WorldPos::new((rpos.x + 58.0).min(496.0), (rpos.y + 6.0).min(496.0));
                for deg in [0.0f32, 30.0, -30.0, 60.0, -60.0, 180.0, 150.0, -150.0, 90.0, -90.0] {
                    let rad = deg.to_radians();
                    let cand_s = WorldPos::new(rpos.x + rad.cos() * 76.0, rpos.y + rad.sin() * 76.0);
                    let cand_t = WorldPos::new(rpos.x + rad.cos() * 54.0, rpos.y + rad.sin() * 54.0);
                    if self.world.terrain.geom.world_to_cell(cand_s).is_ok()
                        && self.world.terrain.geom.world_to_cell(cand_t).is_ok()
                        && crate::clock::los_combat::check_los(&self.world.terrain, rpos, cand_t, 240.0, self.world.night).visible
                    {
                        spawn_pos = cand_s;
                        target_pos = cand_t;
                        break;
                    }
                }
                let bid = match blue_tank_id {
                    Some(id) => id,
                    None => {
                        let spec = crate::ruleset::UnitSpawnSpec {
                            callsign: "BLUE-TARGET-1".into(),
                            team: Team::Blue,
                            platoon_id: None,
                            role: crate::types::UnitRole::ArmoredVehicle,
                            mobility: crate::types::MobilityKind::Tracked,
                            pos: spawn_pos,
                            facing_deg: 180.0,
                            men: 5,
                            hp: 100.0,
                            armor_mm: 50.0,
                            weapon_id: r_wpn,
                            ammo_id: r_ammo,
                            fuze_id: r_fuze,
                            mount_ids: r_mounts,
                            ammo_rounds: 32,
                            smoke_grenades: 2,
                            base_speed_mps: 8.0,
                            vision_m: 260.0,
                            base_radio_range_m: 600.0,
                        };
                        self.world.spawn_unit(&spec, &self.catalog)?
                    }
                };
                let bearing_deg = (target_pos.y - rpos.y).atan2(target_pos.x - rpos.x).to_degrees();
                let start_turret_deg = crate::cadence::normalize_deg(bearing_deg - 78.0);
                if let Some(ru) = self.world.units.get_mut(&rid.0) {
                    ru.facing_deg = bearing_deg;
                    ru.order = UnitOrder::Hold;
                    ru.fire_discipline = FireDiscipline::FireAtWill;
                    if let Some(vd) = &mut ru.vehicle_damage {
                        vd.turret_facing_deg = start_turret_deg;
                    }
                    if let Some(pt) = &mut ru.powertrain {
                        pt.engine_running = true;
                        pt.rpm = 750.0;
                        pt.turret_facing_deg = start_turret_deg;
                    }
                }
                if let Some(bu) = self.world.units.get_mut(&bid.0) {
                    bu.pos = spawn_pos;
                    bu.facing_deg = crate::cadence::normalize_deg(bearing_deg + 180.0);
                    bu.order = UnitOrder::Move {
                        waypoints: vec![target_pos],
                        stance: MoveStance::Normal,
                    };
                }
                self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                update_team_i_intel_after_commit(&mut self.world, &[]);
                self.derived.rebuild_if_needed(&self.world);
                Ok(json!({
                    "ok": true,
                    "demo": demo,
                    "focus_unit_id": rid.0,
                    "enemy_unit_id": bid.0,
                    "focus_pos": rpos,
                    "summary": "遭遇战演练：红方炮塔初始偏角-75°，蓝军靶车冲入射界，看反应→炮塔匀速回转→exact_ms开火后坐"
                }))
            }
            "soldier_prone_sprint" => {
                let sq_id = red_squad_id.ok_or_else(|| "no red infantry squad".to_string())?;
                let sq_pos = self
                    .world
                    .units
                    .get(&sq_id.0)
                    .map(|u| u.pos)
                    .unwrap_or(WorldPos::new(360.0, 360.0));
                self.world.add_preload_zone(sq_pos, 96.0);
                let mut focus_sid = None;
                for s in self.world.soldiers.values_mut() {
                    if s.alive && s.squad_id == sq_id {
                        if focus_sid.is_none() {
                            focus_sid = Some(s.id.0);
                        }
                        s.posture = SchmidtPostureState::Active;
                        s.suppression = 0.0;
                        s.cadence.stance = SoldierStance::Prone;
                        s.cadence.weapon_deployed = true;
                        s.cadence.pending_remaining_ms = 0;
                        s.cadence.last_suppression = 0.0;
                        s.direct_player_order = true;
                        s.order = SoldierOrder::Move {
                            waypoints: vec![WorldPos::new(s.pos.x + 36.0, s.pos.y)],
                            stance: MoveStance::Fast,
                        };
                    }
                }
                self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                Ok(json!({
                    "ok": true,
                    "demo": demo,
                    "focus_unit_id": sq_id.0,
                    "focus_soldier_id": focus_sid,
                    "focus_pos": sq_pos,
                    "summary": "单兵行动门演练：全班卧姿架枪收到奔跑令，依次展开 收枪→卧转蹲→蹲转站→起跑"
                }))
            }
            "soldier_emergency_drop" => {
                let sq_id = red_squad_id.ok_or_else(|| "no red infantry squad".to_string())?;
                let sq_pos = self
                    .world
                    .units
                    .get(&sq_id.0)
                    .map(|u| u.pos)
                    .unwrap_or(WorldPos::new(360.0, 360.0));
                self.world.add_preload_zone(sq_pos, 96.0);
                let mut focus_sid = None;
                for s in self.world.soldiers.values_mut() {
                    if s.alive && s.squad_id == sq_id {
                        if focus_sid.is_none() {
                            focus_sid = Some(s.id.0);
                        }
                        s.cadence.stance = SoldierStance::Stand;
                        s.cadence.weapon_deployed = true;
                        s.cadence.last_suppression = 0.05;
                        s.suppression = 0.88;
                        s.direct_player_order = true;
                        s.order = SoldierOrder::Move {
                            waypoints: vec![WorldPos::new(s.pos.x + 36.0, s.pos.y)],
                            stance: MoveStance::Fast,
                        };
                    }
                }
                self.world.unit_revision = self.world.unit_revision.wrapping_add(1);
                Ok(json!({
                    "ok": true,
                    "demo": demo,
                    "focus_unit_id": sq_id.0,
                    "focus_soldier_id": focus_sid,
                    "focus_pos": sq_pos,
                    "summary": "紧急扑倒演练：行进中单兵遭突发高压制(0.88)，立即截断移动并触发 EmergencyDrop 扑倒"
                }))
            }
            other => Err(format!("unknown cadence demo '{other}'")),
        }
    }
}
