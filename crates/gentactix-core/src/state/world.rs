use crate::catalog::{AttackProfileIdx, ItemCatalog};
use crate::clock::constrain_segment_motion;
use crate::damage_model::{
    ArmorProfileRha, SoldierRecord, VehicleDamageState, VehicleSubsystemKind,
};
use crate::directives::{ActiveGDirective, CableLinkRecord};
use crate::math_ops::{
    fuse_intel_log_survival, transition_vis_tier_hysteresis, AugmentedArcIntegrator,
    DetonatorSwitchEntity, LifeChannel, LifeFieldPatch, SchmidtPostureState, SoldierPhysio,
    UnitZohDirectiveFilter, WorldPos,
};
use crate::paperwork::{
    ConfrontationSettlement, DecreeDocument, FieldSlipInstance, TacticalPlanState,
};
use crate::ruleset::{ObjectiveSpec, ScenarioMeta, SimRuleset, UnitSpawnSpec};
use crate::state::soldiers::{
    DisciplinaryRecord, InventoryItem, PreloadZone, SoldierId, SoldierInstance, SoldierOrder,
    SuperiorMandate,
};
use crate::step_cache::{
    ActiveWaveDirective, ScheduledStepEvent, WorldInstanceKind, WorldInstanceRecord,
    MAX_STEP_CACHE_HORIZON_TICKS,
};
use crate::terrain::TerrainGrid;
use crate::types::{
    FireDiscipline, MobilityKind, PlatoonId, Team, UnitId, UnitOrder, UnitRole, VisTier,
    DEFAULT_EPOCH_SECONDS, TICK_SECONDS,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PlatoonRecord {
    pub id: PlatoonId,
    pub name: String,
    pub team: Team,
    pub hq_unit: Option<UnitId>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct UnitRecord {
    pub id: UnitId,
    pub callsign: String,
    pub team: Team,
    pub platoon_id: Option<PlatoonId>,
    pub role: UnitRole,
    pub mobility: MobilityKind,
    pub pos: WorldPos,
    pub facing_deg: f32,
    pub alive: bool,
    pub men: u16,
    pub max_men: u16,
    pub hp: f32,
    pub max_hp: f32,
    pub armor_mm: f32,
    pub morale: f32,
    pub suppression: f32,
    pub posture: SchmidtPostureState,
    pub weapon_id: String,
    pub ammo_id: String,
    pub fuze_id: Option<String>,
    pub mount_ids: Vec<String>,
    pub ammo_rounds: u32,
    pub max_ammo_rounds: u32,
    pub smoke_grenades: u16,
    pub base_speed_mps: f32,
    pub vision_m: f32,
    pub base_radio_range_m: f32,
    pub effective_radio_range_m: f32,
    pub order: UnitOrder,
    pub fire_discipline: FireDiscipline,
    pub cooldown_s: f32,
    #[serde(default)]
    pub is_vehicle: bool,
    #[serde(default)]
    pub profile_idx: Option<AttackProfileIdx>,
    #[serde(default)]
    pub soldiers: Vec<SoldierRecord>,
    #[serde(default)]
    pub vehicle_damage: Option<VehicleDamageState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub powertrain: Option<crate::cadence::VehiclePowertrainState>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_squad_id: Option<UnitId>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub l_field_id: Option<u32>,
    #[serde(default)]
    pub is_player_controlled: bool,
    #[serde(default)]
    pub preloaded_full_sim: bool,
}

impl UnitRecord {
    pub fn recompute_damage_aggregates(&mut self) {
        if self.is_vehicle {
            if let Some(vd) = &self.vehicle_damage {
                self.men = vd.crew_alive;
                if vd.ammo_cooked_off || vd.crew_alive == 0 || self.hp <= 0.0 {
                    self.alive = false;
                    self.hp = 0.0;
                }
            }
            return;
        }
        if !self.soldiers.is_empty() {
            let alive_cnt = self.soldiers.iter().filter(|s| s.alive).count() as u16;
            let total_hp: f32 = self.soldiers.iter().filter(|s| s.alive).map(|s| s.hp).sum();
            self.men = alive_cnt;
            self.hp = total_hp.clamp(0.0, self.max_hp);
            if alive_cnt == 0 || self.hp <= 0.0 {
                self.alive = false;
                self.hp = 0.0;
                self.men = 0;
            }
        }
    }

    pub fn effective_upper_limb_scale(&self) -> f32 {
        if self.is_vehicle {
            return 1.0;
        }
        if !self.soldiers.is_empty() {
            let mut count = 0usize;
            let mut sum_arms = 0.0f32;
            for s in &self.soldiers {
                if s.alive {
                    count += 1;
                    sum_arms += s.regions[2].integrity;
                }
            }
            if count > 0 {
                return (sum_arms / count as f32).clamp(0.25, 1.0);
            }
        }
        1.0
    }

    pub fn effective_vision_m(&self) -> f32 {
        if let Some(vd) = &self.vehicle_damage {
            self.vision_m * vd.optics_vision_scale()
        } else {
            self.vision_m
        }
    }

    pub fn effective_speed_scale(&self) -> f32 {
        if let Some(vd) = &self.vehicle_damage {
            let eng = vd.subsystems[VehicleSubsystemKind::Engine as usize];
            let trk = vd.subsystems[VehicleSubsystemKind::Tracks as usize];
            if eng <= 0.15 || trk <= 0.15 || vd.crew_alive == 0 || vd.ammo_cooked_off {
                return 0.0;
            }
            return (0.5 * eng + 0.5 * trk).clamp(0.25, 1.0);
        }
        if !self.soldiers.is_empty() {
            let mut count = 0usize;
            let mut sum_legs = 0.0f32;
            for s in &self.soldiers {
                if s.alive {
                    count += 1;
                    sum_legs += s.regions[3].integrity;
                }
            }
            if count > 0 {
                return (sum_legs / count as f32).clamp(0.30, 1.0);
            }
        }
        1.0
    }

    pub fn effective_radio_scale(&self) -> f32 {
        if let Some(vd) = &self.vehicle_damage {
            let r = vd.subsystems[VehicleSubsystemKind::Radio as usize];
            if r <= 0.15 || vd.ammo_cooked_off || vd.crew_alive == 0 {
                0.0
            } else {
                r.clamp(0.0, 1.0)
            }
        } else {
            1.0
        }
    }

    pub fn can_fire_main_weapon(&self) -> bool {
        if !self.alive || self.men == 0 {
            return false;
        }
        if let Some(vd) = &self.vehicle_damage {
            return !vd.ammo_cooked_off
                && vd.crew_alive > 0
                && vd.subsystems[VehicleSubsystemKind::MainGun as usize] > 0.15;
        }
        true
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CombatLogEntry {
    pub tick: u64,
    pub actor_id: UnitId,
    pub target_id: Option<UnitId>,
    pub kind: String,
    pub dist_m: f32,
    pub casualties: u16,
    pub hp_loss: f32,
    pub suppression_add: f32,
    pub ammo_spent: u32,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MissionOutcome {
    #[default]
    Ongoing,
    RedVictory,
    BlueVictory,
    Draw,
}

#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
pub struct ObjectiveCaptureState {
    pub contested: bool,
    /// -1.0 = full Blue control, 0.0 = neutral, +1.0 = full Red control.
    pub capture_progress: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MissionStatus {
    pub outcome: MissionOutcome,
    #[serde(default)]
    pub reason: String,
    pub red_objectives: u32,
    pub blue_objectives: u32,
    pub total_objectives: u32,
    pub red_alive_men: u32,
    pub blue_alive_men: u32,
    pub red_hold_ticks: u32,
    pub blue_hold_ticks: u32,
    pub hold_ticks_required: u32,
    pub max_ticks: u64,
    #[serde(default = "default_legitimacy")]
    pub legitimacy: f32,
}

impl Default for MissionStatus {
    fn default() -> Self {
        Self {
            outcome: MissionOutcome::Ongoing,
            reason: String::new(),
            red_objectives: 0,
            blue_objectives: 0,
            total_objectives: 0,
            red_alive_men: 0,
            blue_alive_men: 0,
            red_hold_ticks: 0,
            blue_hold_ticks: 0,
            hold_ticks_required: 0,
            max_ticks: 0,
            legitimacy: default_legitimacy(),
        }
    }
}

fn default_legitimacy() -> f32 {
    1.0
}

fn legitimacy_grade_label(score: f32) -> &'static str {
    if score >= 1.15 {
        "法纪严明"
    } else if score >= 0.85 {
        "程序合规"
    } else {
        "程序争议"
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TerrainDestructionRecord {
    pub id: String,
    pub kind: String,
    pub pos: WorldPos,
    pub radius_m: f32,
    pub created_tick: u64,
}

pub const MAX_TERRAIN_DESTRUCTIONS: usize = 1024;

/// Authoritative simulation state: the single source of truth for saves, replays, and hashes.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorldState {
    pub tick: u64,
    pub epoch_seconds: u64,
    pub clock_seconds: u64,
    pub night: bool,
    pub ruleset: SimRuleset,
    pub terrain: TerrainGrid,
    pub platoons: BTreeMap<u32, PlatoonRecord>,
    pub units: BTreeMap<u32, UnitRecord>,
    pub next_unit_id: u32,
    pub next_platoon_id: u32,
    pub objectives: Vec<ObjectiveSpec>,
    pub cell_h_blast: Vec<f32>,
    pub cell_s_supp: Vec<f32>,
    pub engineer_integrators: BTreeMap<u32, AugmentedArcIntegrator>,
    pub detonators: Vec<DetonatorSwitchEntity>,
    pub radio_zoh_filters: BTreeMap<u32, UnitZohDirectiveFilter>,
    pub combat_logs: Vec<CombatLogEntry>,
    pub unit_revision: u64,
    #[serde(default)]
    pub g_work_remaining: BTreeMap<usize, f32>,
    #[serde(default = "default_next_event_id")]
    pub next_event_id: u64,
    #[serde(default)]
    pub world_instances: BTreeMap<u64, WorldInstanceRecord>,
    #[serde(default = "default_next_instance_id")]
    pub next_instance_id: u64,
    #[serde(default)]
    pub step_cache: BTreeMap<u64, Vec<ScheduledStepEvent>>,
    #[serde(default)]
    pub active_wave_directives: Vec<ActiveWaveDirective>,
    #[serde(default)]
    pub team_i_intel: [Vec<f32>; 2],
    #[serde(default)]
    pub team_i_vis_tier: [Vec<VisTier>; 2],
    #[serde(default)]
    pub team_s_threat: [Vec<f32>; 2],
    #[serde(default)]
    pub soldiers: BTreeMap<u32, SoldierInstance>,
    #[serde(default = "default_next_u32")]
    pub next_soldier_id: u32,
    #[serde(default = "default_next_u32")]
    pub next_l_field_id: u32,
    #[serde(default)]
    pub preload_zones: Vec<PreloadZone>,
    #[serde(default)]
    pub life_fields: BTreeMap<u32, LifeFieldPatch>,
    #[serde(default)]
    pub pipeline_integrators: BTreeMap<u64, AugmentedArcIntegrator>,
    #[serde(default = "default_next_event_id")]
    pub next_pipeline_id: u64,
    #[serde(default)]
    pub mandates: BTreeMap<u64, SuperiorMandate>,
    #[serde(default = "default_next_event_id")]
    pub next_mandate_id: u64,
    #[serde(default)]
    pub disciplinary_records: Vec<DisciplinaryRecord>,
    #[serde(default = "default_next_event_id")]
    pub next_disciplinary_id: u64,
    #[serde(default)]
    pub tactical_plan: TacticalPlanState,
    #[serde(default)]
    pub tactical_plan_revision: u64,
    #[serde(default)]
    pub field_slips: BTreeMap<String, FieldSlipInstance>,
    #[serde(default)]
    pub wartime_decrees: Vec<DecreeDocument>,
    #[serde(default)]
    pub decree_version: u64,
    #[serde(default)]
    pub confrontation_history: Vec<ConfrontationSettlement>,
    #[serde(default = "default_legitimacy")]
    pub legitimacy_score: f32,
    #[serde(default)]
    pub active_g_directives: Vec<ActiveGDirective>,
    #[serde(default)]
    pub cable_links: Vec<CableLinkRecord>,
    #[serde(default)]
    pub scenario_meta: ScenarioMeta,
    #[serde(default)]
    pub objective_states: BTreeMap<String, ObjectiveCaptureState>,
    #[serde(default)]
    pub mission_status: MissionStatus,
    #[serde(default)]
    pub terrain_destructions: Vec<TerrainDestructionRecord>,
}

const fn default_next_u32() -> u32 {
    1
}

const fn default_next_event_id() -> u64 {
    1
}

const fn default_next_instance_id() -> u64 {
    1
}

impl WorldState {
    pub fn new_blank(rows: usize, cols: usize, base_elevation_m: f32, ruleset: SimRuleset) -> Self {
        let terrain = TerrainGrid::new_flat(rows, cols, base_elevation_m);
        Self::from_terrain(terrain, ruleset, DEFAULT_EPOCH_SECONDS, false)
    }

    pub fn from_terrain(
        terrain: TerrainGrid,
        ruleset: SimRuleset,
        epoch_seconds: u64,
        night: bool,
    ) -> Self {
        let n_cells = terrain.rows * terrain.cols;
        Self {
            tick: 0,
            epoch_seconds,
            clock_seconds: epoch_seconds,
            night,
            ruleset,
            terrain,
            platoons: BTreeMap::new(),
            units: BTreeMap::new(),
            next_unit_id: 1,
            next_platoon_id: 1,
            objectives: Vec::new(),
            cell_h_blast: vec![0.0; n_cells],
            cell_s_supp: vec![0.0; n_cells],
            engineer_integrators: BTreeMap::new(),
            detonators: Vec::new(),
            radio_zoh_filters: BTreeMap::new(),
            combat_logs: Vec::new(),
            unit_revision: 1,
            g_work_remaining: BTreeMap::new(),
            next_event_id: 1,
            world_instances: BTreeMap::new(),
            next_instance_id: 1,
            step_cache: BTreeMap::new(),
            active_wave_directives: Vec::new(),
            team_i_intel: [vec![0.0; n_cells], vec![0.0; n_cells]],
            team_i_vis_tier: [vec![VisTier::Hidden; n_cells], vec![VisTier::Hidden; n_cells]],
            team_s_threat: [vec![0.0; n_cells], vec![0.0; n_cells]],
            soldiers: BTreeMap::new(),
            next_soldier_id: 1,
            next_l_field_id: 1,
            preload_zones: Vec::new(),
            life_fields: BTreeMap::new(),
            pipeline_integrators: BTreeMap::new(),
            next_pipeline_id: 1,
            mandates: BTreeMap::new(),
            next_mandate_id: 1,
            disciplinary_records: Vec::new(),
            next_disciplinary_id: 1,
            tactical_plan: TacticalPlanState::default(),
            tactical_plan_revision: 0,
            field_slips: BTreeMap::new(),
            wartime_decrees: Vec::new(),
            decree_version: 0,
            confrontation_history: Vec::new(),
            legitimacy_score: default_legitimacy(),
            active_g_directives: Vec::new(),
            cable_links: Vec::new(),
            scenario_meta: ScenarioMeta::default(),
            objective_states: BTreeMap::new(),
            mission_status: MissionStatus::default(),
            terrain_destructions: Vec::new(),
        }
    }

    pub fn record_terrain_destruction(&mut self, kind: &str, pos: WorldPos, radius_m: f32) {
        let seq = self.terrain_destructions.len();
        self.terrain_destructions.push(TerrainDestructionRecord {
            id: format!("td-{}-{}-{}", self.tick, kind, seq),
            kind: kind.to_string(),
            pos: sanitize_pos(pos),
            radius_m: sanitize_f32(radius_m.clamp(2.0, 48.0)),
            created_tick: self.tick,
        });
        if self.terrain_destructions.len() > MAX_TERRAIN_DESTRUCTIONS {
            let excess = self.terrain_destructions.len() - MAX_TERRAIN_DESTRUCTIONS;
            self.terrain_destructions.drain(0..excess);
        }
    }

    /// Evaluates objective capture/contestation (`ObjectiveSpec.owner`) and updates `MissionStatus`.
    pub fn update_objectives_and_mission_status(&mut self) {
        let mut red_alive_units = 0u32;
        let mut blue_alive_units = 0u32;
        let mut red_alive_men = 0u32;
        let mut blue_alive_men = 0u32;
        let mut has_any_red = false;
        let mut has_any_blue = false;

        for u in self.units.values() {
            match u.team {
                Team::Red => {
                    has_any_red = true;
                    if u.alive {
                        red_alive_units += 1;
                        red_alive_men += u.men as u32;
                    }
                }
                Team::Blue => {
                    has_any_blue = true;
                    if u.alive {
                        blue_alive_units += 1;
                        blue_alive_men += u.men as u32;
                    }
                }
                Team::Neutral => {}
            }
        }

        let mut red_objs = 0u32;
        let mut blue_objs = 0u32;
        for obj in &mut self.objectives {
            let mut red_weight = 0u32;
            let mut blue_weight = 0u32;
            for u in self.units.values() {
                if !u.alive {
                    continue;
                }
                if u.pos.distance_to(obj.center) <= obj.radius_m {
                    let w = if u.is_vehicle { 4 } else { (u.men as u32).max(1) };
                    match u.team {
                        Team::Red => red_weight += w,
                        Team::Blue => blue_weight += w,
                        Team::Neutral => {}
                    }
                }
            }
            let st = self
                .objective_states
                .entry(obj.id.clone())
                .or_insert_with(|| ObjectiveCaptureState {
                    contested: false,
                    capture_progress: match obj.owner {
                        Some(Team::Red) => 1.0,
                        Some(Team::Blue) => -1.0,
                        _ => 0.0,
                    },
                });

            if red_weight > 0 && blue_weight > 0 {
                st.contested = true;
            } else if red_weight > 0 {
                st.contested = false;
                st.capture_progress = sanitize_f32((st.capture_progress + 0.5).clamp(-1.0, 1.0));
                if st.capture_progress >= 1.0 {
                    obj.owner = Some(Team::Red);
                } else if st.capture_progress >= 0.0 && obj.owner == Some(Team::Blue) {
                    obj.owner = None;
                }
            } else if blue_weight > 0 {
                st.contested = false;
                st.capture_progress = sanitize_f32((st.capture_progress - 0.5).clamp(-1.0, 1.0));
                if st.capture_progress <= -1.0 {
                    obj.owner = Some(Team::Blue);
                } else if st.capture_progress <= 0.0 && obj.owner == Some(Team::Red) {
                    obj.owner = None;
                }
            } else {
                st.contested = false;
            }

            if obj.owner == Some(Team::Red) {
                red_objs += 1;
            } else if obj.owner == Some(Team::Blue) {
                blue_objs += 1;
            }
        }

        let total_objs = self.objectives.len() as u32;
        let hold_req = self.scenario_meta.hold_ticks_required.max(1);
        self.mission_status.red_objectives = red_objs;
        self.mission_status.blue_objectives = blue_objs;
        self.mission_status.total_objectives = total_objs;
        self.mission_status.red_alive_men = red_alive_men;
        self.mission_status.blue_alive_men = blue_alive_men;
        self.mission_status.hold_ticks_required = hold_req;
        self.mission_status.max_ticks = self.scenario_meta.max_ticks;
        self.mission_status.legitimacy = sanitize_f32(self.legitimacy_score);

        let legit_suffix = if !self.confrontation_history.is_empty()
            || (self.legitimacy_score - 1.0).abs() > 0.005
        {
            format!(
                "（合法性 {:.2} · {}）",
                self.legitimacy_score,
                legitimacy_grade_label(self.legitimacy_score)
            )
        } else {
            String::new()
        };

        if self.mission_status.outcome != MissionOutcome::Ongoing {
            return;
        }
        // Sandbox/test worlds without opposing forces stay Ongoing
        if !has_any_red || !has_any_blue {
            return;
        }

        if blue_alive_units == 0 && red_alive_units > 0 {
            self.mission_status.outcome = MissionOutcome::RedVictory;
            self.mission_status.reason = format!("蓝方守备部队全歼，红方获胜{legit_suffix}");
            return;
        }
        if red_alive_units == 0 && blue_alive_units > 0 {
            self.mission_status.outcome = MissionOutcome::BlueVictory;
            self.mission_status.reason = format!("红方攻击集群失能，蓝方守备获胜{legit_suffix}");
            return;
        }

        if total_objs > 0 {
            let majority = total_objs / 2 + 1;
            if red_objs >= majority {
                self.mission_status.red_hold_ticks = self.mission_status.red_hold_ticks.saturating_add(1);
                self.mission_status.blue_hold_ticks = 0;
                if self.mission_status.red_hold_ticks >= hold_req {
                    self.mission_status.outcome = MissionOutcome::RedVictory;
                    self.mission_status.reason =
                        format!("红方稳固控制 {red_objs}/{total_objs} 战略要点{legit_suffix}");
                    return;
                }
            } else if blue_objs >= majority {
                self.mission_status.blue_hold_ticks = self.mission_status.blue_hold_ticks.saturating_add(1);
                self.mission_status.red_hold_ticks = 0;
                if self.mission_status.blue_hold_ticks >= hold_req {
                    self.mission_status.outcome = MissionOutcome::BlueVictory;
                    self.mission_status.reason =
                        format!("蓝方稳固控制 {blue_objs}/{total_objs} 战略要点{legit_suffix}");
                    return;
                }
            } else {
                self.mission_status.red_hold_ticks = 0;
                self.mission_status.blue_hold_ticks = 0;
            }
        }

        if self.scenario_meta.max_ticks > 0 && self.tick >= self.scenario_meta.max_ticks {
            if red_objs > blue_objs {
                self.mission_status.outcome = MissionOutcome::RedVictory;
                self.mission_status.reason =
                    format!("时限届满，红方以 {red_objs}:{blue_objs} 要点优势获胜{legit_suffix}");
            } else if blue_objs > red_objs {
                self.mission_status.outcome = MissionOutcome::BlueVictory;
                self.mission_status.reason =
                    format!("时限届满，蓝方以 {blue_objs}:{red_objs} 要点优势获胜{legit_suffix}");
            } else {
                self.mission_status.outcome = MissionOutcome::Draw;
                self.mission_status.reason = format!("时限届满，双方要点持平{legit_suffix}");
            }
        }
    }

    #[inline]
    pub fn alloc_soldier_id(&mut self) -> SoldierId {
        let id = self.next_soldier_id.max(1);
        self.next_soldier_id = id.saturating_add(1);
        SoldierId(id)
    }

    #[inline]
    pub fn alloc_l_field_id(&mut self) -> u32 {
        let id = self.next_l_field_id.max(1);
        self.next_l_field_id = id.saturating_add(1);
        id
    }

    #[inline]
    pub fn alloc_pipeline_id(&mut self) -> u64 {
        let id = self.next_pipeline_id.max(1);
        self.next_pipeline_id = id.saturating_add(1);
        id
    }

    #[inline]
    pub fn alloc_mandate_id(&mut self) -> u64 {
        let id = self.next_mandate_id.max(1);
        self.next_mandate_id = id.saturating_add(1);
        id
    }

    #[inline]
    pub fn alloc_disciplinary_id(&mut self) -> u64 {
        let id = self.next_disciplinary_id.max(1);
        self.next_disciplinary_id = id.saturating_add(1);
        id
    }

    #[inline]
    pub fn alloc_event_id(&mut self) -> u64 {
        let id = self.next_event_id.max(1);
        self.next_event_id = id.saturating_add(1);
        id
    }

    #[inline]
    pub fn alloc_instance_id(&mut self) -> u64 {
        let id = self.next_instance_id.max(1);
        self.next_instance_id = id.saturating_add(1);
        id
    }

    pub fn inject_team_intel(&mut self, team: Team, cell_idx: usize, j_evidence: f32) {
        if j_evidence <= 0.0 {
            return;
        }
        let targets: &[usize] = match team.index() {
            Some(0) => &[0],
            Some(1) => &[1],
            _ => &[0, 1],
        };
        for &t_idx in targets {
            if cell_idx < self.team_i_intel[t_idx].len() {
                let fused = fuse_intel_log_survival(self.team_i_intel[t_idx][cell_idx], j_evidence);
                self.team_i_intel[t_idx][cell_idx] = fused;
                if cell_idx < self.team_i_vis_tier[t_idx].len() {
                    self.team_i_vis_tier[t_idx][cell_idx] =
                        transition_vis_tier_hysteresis(self.team_i_vis_tier[t_idx][cell_idx], fused);
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_world_instance(
        &mut self,
        kind: WorldInstanceKind,
        team: Team,
        owner_unit_id: Option<UnitId>,
        pos: WorldPos,
        label: impl Into<String>,
        blast_radius_m: f32,
        blast_kpa: f32,
        crater_depth_m: f32,
    ) -> Result<u64, String> {
        let pos_clean = sanitize_pos(pos);
        let cell = self
            .terrain
            .geom
            .world_to_cell(pos_clean)
            .map_err(|e| format!("world instance out of bounds: {e}"))?;
        let id = self.alloc_instance_id();
        self.world_instances.insert(
            id,
            WorldInstanceRecord {
                instance_id: id,
                kind,
                team,
                owner_unit_id,
                pos: pos_clean,
                created_tick: self.tick,
                active: true,
                label: label.into(),
                blast_radius_m: sanitize_f32(blast_radius_m.max(0.0)),
                blast_kpa: sanitize_f32(blast_kpa.max(0.0)),
                crater_depth_m: sanitize_f32(crater_depth_m.max(0.0)),
                micro_radius_m: 0.0,
                micro_height_m: 0.0,
                micro_profile: crate::clock::ballistics_lagrangian::MicroProfile::WendlandC2,
                inventory: Vec::new(),
                facility_channel: None,
                facility_capacity: 0,
                buried: false,
            },
        );
        if let Ok(cidx) = self.terrain.idx(cell) {
            // Creator/owning side has immediate awareness (I_intel >= 0.75) on its own created instance.
            if team != Team::Neutral {
                self.inject_team_intel(team, cidx, 2.5);
            }
        }
        self.unit_revision = self.unit_revision.wrapping_add(1);
        Ok(id)
    }

    /// Creates a continuous Lagrangian micro-cover / micro-terrain entity (`Crater`, `Rock`, or `Fortification`)
    /// with explicit compact-support radius, amplitude, and radial profile.
    #[allow(clippy::too_many_arguments)]
    pub fn create_micro_cover_instance(
        &mut self,
        kind: WorldInstanceKind,
        team: Team,
        owner_unit_id: Option<UnitId>,
        pos: WorldPos,
        radius_m: f32,
        depth_or_height_m: f32,
        profile: crate::clock::ballistics_lagrangian::MicroProfile,
        label: impl Into<String>,
    ) -> Result<u64, String> {
        let r = sanitize_f32(radius_m.max(0.0));
        let h = sanitize_f32(depth_or_height_m.max(0.0));
        let crater_d = if matches!(kind, WorldInstanceKind::Crater | WorldInstanceKind::Fortification) {
            h
        } else {
            0.0
        };
        let id = self.create_world_instance(kind, team, owner_unit_id, pos, label, 0.0, 0.0, crater_d)?;
        if let Some(inst) = self.world_instances.get_mut(&id) {
            inst.micro_radius_m = r;
            inst.micro_height_m = h;
            inst.micro_profile = profile;
        }
        Ok(id)
    }

    pub fn create_world_instance_with_inventory(
        &mut self,
        kind: WorldInstanceKind,
        team: Team,
        owner_unit_id: Option<UnitId>,
        pos: WorldPos,
        label: impl Into<String>,
        inventory: Vec<InventoryItem>,
    ) -> Result<u64, String> {
        let id = self.create_world_instance(kind, team, owner_unit_id, pos, label, 0.0, 0.0, 0.0)?;
        if let Some(inst) = self.world_instances.get_mut(&id) {
            inst.inventory = inventory;
        }
        Ok(id)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_camp_facility(
        &mut self,
        team: Team,
        owner_unit_id: Option<UnitId>,
        pos: WorldPos,
        channel: LifeChannel,
        capacity: u16,
        label: impl Into<String>,
        initial_inventory: Vec<InventoryItem>,
    ) -> Result<u64, String> {
        let cap = capacity.max(1);
        let id = self.create_world_instance(
            WorldInstanceKind::CampFacility,
            team,
            owner_unit_id,
            pos,
            label,
            0.0,
            0.0,
            0.0,
        )?;
        if let Some(inst) = self.world_instances.get_mut(&id) {
            inst.facility_channel = Some(channel);
            inst.facility_capacity = cap;
            inst.inventory = initial_inventory;
        }
        for patch in self.life_fields.values_mut() {
            let _ = patch.register_explicit_facility(pos, channel, cap, 1.85, &self.terrain.geom);
        }
        Ok(id)
    }

    /// Registers a preload zone and irreversibly latches any squad inside `radius_m` into `preloaded_full_sim = true`.
    pub fn add_preload_zone(&mut self, center: WorldPos, radius_m: f32) -> usize {
        let r = sanitize_f32(radius_m.max(8.0));
        let c = sanitize_pos(center);
        self.preload_zones.push(PreloadZone {
            center: c,
            radius_m: r,
        });
        self.latch_units_in_preload_zones()
    }

    pub fn latch_units_in_preload_zones(&mut self) -> usize {
        if self.preload_zones.is_empty() {
            return 0;
        }
        let mut newly_latched = 0usize;
        let zones = self.preload_zones.clone();
        let mut ensure_patches: Vec<(u32, UnitId, WorldPos)> = Vec::new();
        for u in self.units.values_mut() {
            if !u.alive || u.preloaded_full_sim {
                continue;
            }
            if zones.iter().any(|z| u.pos.distance_to(z.center) <= z.radius_m) {
                u.preloaded_full_sim = true;
                newly_latched += 1;
                if let Some(lid) = u.l_field_id {
                    ensure_patches.push((lid, u.id, u.pos));
                }
            }
        }
        for (lid, uid, pos) in ensure_patches {
            let geom = self.terrain.geom.clone();
            let patch = self
                .life_fields
                .entry(lid)
                .or_insert_with(|| LifeFieldPatch::new(lid, uid, pos, &geom));
            if patch.slots.is_empty() {
                patch.seed_terrain_defaults(&self.terrain);
            }
            for inst in self.world_instances.values() {
                if inst.active && inst.kind == WorldInstanceKind::CampFacility {
                    if let Some(ch) = inst.facility_channel {
                        let _ = patch.register_explicit_facility(
                            inst.pos,
                            ch,
                            inst.facility_capacity.max(1),
                            1.85,
                            &geom,
                        );
                    }
                }
            }
        }
        if newly_latched > 0 {
            self.unit_revision = self.unit_revision.wrapping_add(1);
        }
        newly_latched
    }

    pub fn schedule_step_event(&mut self, mut event: ScheduledStepEvent) -> Result<u64, String> {
        let max_tick = self.tick.saturating_add(MAX_STEP_CACHE_HORIZON_TICKS);
        if event.target_tick < self.tick || event.target_tick > max_tick {
            return Err(format!(
                "step_cache target_tick {} out of 60-day range [{}..={}]",
                event.target_tick, self.tick, max_tick
            ));
        }
        if event.event_id == 0 {
            event.event_id = self.alloc_event_id();
        }
        event.exact_ms = event.exact_ms.clamp(1, 16_000);
        let eid = event.event_id;
        self.step_cache.entry(event.target_tick).or_default().push(event);
        Ok(eid)
    }

    pub fn drain_due_step_events(&mut self, up_to_tick: u64) -> Vec<ScheduledStepEvent> {
        let due_ticks: Vec<u64> = self
            .step_cache
            .keys()
            .copied()
            .take_while(|&t| t <= up_to_tick)
            .collect();
        if due_ticks.is_empty() {
            return Vec::new();
        }
        let mut out = Vec::new();
        for t in due_ticks {
            if let Some(mut bucket) = self.step_cache.remove(&t) {
                out.append(&mut bucket);
            }
        }
        out.sort_by_key(|ev| (ev.target_tick, ev.exact_ms, ev.event_id));
        out
    }

    pub fn cancel_step_event(
        &mut self,
        event_id: u64,
        tick_hint: Option<u64>,
    ) -> Option<ScheduledStepEvent> {
        if let Some(t) = tick_hint {
            if let Some(bucket) = self.step_cache.get_mut(&t) {
                if let Some(pos) = bucket.iter().position(|e| e.event_id == event_id) {
                    let removed = bucket.remove(pos);
                    if bucket.is_empty() {
                        self.step_cache.remove(&t);
                    }
                    return Some(removed);
                }
            }
        }
        let found_tick = self
            .step_cache
            .iter()
            .find_map(|(&t, bucket)| bucket.iter().any(|e| e.event_id == event_id).then_some(t))?;
        let bucket = self.step_cache.get_mut(&found_tick)?;
        let pos = bucket.iter().position(|e| e.event_id == event_id)?;
        let removed = bucket.remove(pos);
        if bucket.is_empty() {
            self.step_cache.remove(&found_tick);
        }
        Some(removed)
    }

    pub fn spawn_platoon(&mut self, name: String, team: Team) -> PlatoonId {
        let id = self.next_platoon_id;
        self.next_platoon_id = self.next_platoon_id.saturating_add(1);
        self.platoons.insert(
            id,
            PlatoonRecord {
                id: PlatoonId(id),
                name,
                team,
                hq_unit: None,
            },
        );
        self.unit_revision = self.unit_revision.wrapping_add(1);
        PlatoonId(id)
    }

    pub fn insert_platoon_with_id(
        &mut self,
        id: u32,
        name: String,
        team: Team,
        hq_unit: Option<UnitId>,
    ) -> Result<PlatoonId, String> {
        if id == 0 {
            return Err("platoon id must be >= 1".into());
        }
        if self.platoons.contains_key(&id) {
            return Err(format!("duplicate platoon id {}", id));
        }
        self.platoons.insert(
            id,
            PlatoonRecord {
                id: PlatoonId(id),
                name,
                team,
                hq_unit,
            },
        );
        if id >= self.next_platoon_id {
            self.next_platoon_id = id.saturating_add(1);
        }
        self.unit_revision = self.unit_revision.wrapping_add(1);
        Ok(PlatoonId(id))
    }

    pub fn spawn_unit(
        &mut self,
        spec: &UnitSpawnSpec,
        catalog: &ItemCatalog,
    ) -> Result<UnitId, String> {
        self.terrain
            .geom
            .world_to_cell(spec.pos)
            .map_err(|e| format!("unit '{}' spawn position invalid: {e}", spec.callsign))?;

        let platoon_ref = match spec.platoon_id {
            Some(pid) => {
                if !self.platoons.contains_key(&pid) {
                    return Err(format!(
                        "unit '{}' references unknown platoon_id {}",
                        spec.callsign, pid
                    ));
                }
                Some(PlatoonId(pid))
            }
            None => None,
        };

        if !spec.weapon_id.is_empty() || !spec.ammo_id.is_empty() {
            let mount_refs: Vec<&str> = spec.mount_ids.iter().map(String::as_str).collect();
            catalog.resolve_attack_profile(
                &spec.weapon_id,
                &spec.ammo_id,
                spec.fuze_id.as_deref(),
                &mount_refs,
            )?;
        }

        let uid = self.next_unit_id;
        self.next_unit_id = self.next_unit_id.saturating_add(1);
        let id = UnitId(uid);

        let is_vehicle = spec.role == UnitRole::ArmoredVehicle
            || spec.mobility == MobilityKind::Tracked;
        let profile_idx = if !spec.weapon_id.is_empty() && !spec.ammo_id.is_empty() {
            catalog.find_profile_idx(
                &spec.weapon_id,
                &spec.ammo_id,
                spec.fuze_id.as_deref(),
                &spec.mount_ids,
            )
        } else {
            None
        };
        let clean_pos = sanitize_pos(spec.pos);
        let clean_facing = sanitize_f32(spec.facing_deg);
        let in_preload = self
            .preload_zones
            .iter()
            .any(|z| clean_pos.distance_to(z.center) <= z.radius_m);

        let (soldiers, vehicle_damage, l_field_id) = if is_vehicle {
            (
                Vec::new(),
                Some(VehicleDamageState::new_with_facing(
                    ArmorProfileRha::from_base_mm(spec.armor_mm),
                    spec.men,
                    clean_facing,
                    false,
                )),
                None,
            )
        } else {
            let lid = self.alloc_l_field_id();
            let mut patch = LifeFieldPatch::new(lid, id, clean_pos, &self.terrain.geom);
            patch.seed_terrain_defaults(&self.terrain);
            for inst in self.world_instances.values() {
                if inst.active && inst.kind == WorldInstanceKind::CampFacility {
                    if let Some(ch) = inst.facility_channel {
                        let _ = patch.register_explicit_facility(
                            inst.pos,
                            ch,
                            inst.facility_capacity.max(1),
                            1.85,
                            &self.terrain.geom,
                        );
                    }
                }
            }
            self.life_fields.insert(lid, patch);

            let men_cnt = spec.men.max(1);
            let per_hp = (spec.hp.max(1.0) / men_cnt as f32).max(1.0);
            let ammo_base = spec.ammo_rounds / (men_cnt as u32);
            let ammo_rem = spec.ammo_rounds % (men_cnt as u32);
            let mut rec_list = Vec::with_capacity(men_cnt as usize);

            for slot in 1..=men_cnt {
                let sid = self.alloc_soldier_id();
                let s_callsign = format!("{}-S{}", spec.callsign, slot);
                let s_pos = formation_offset_pos(
                    &self.terrain,
                    spec.mobility,
                    clean_pos,
                    clean_facing,
                    slot,
                    men_cnt,
                );
                let mut inv = Vec::with_capacity(5);
                if !spec.weapon_id.is_empty() && catalog.get(&spec.weapon_id).is_some() {
                    inv.push(InventoryItem::new(&spec.weapon_id, 1, None));
                }
                let share = ammo_base + u32::from((slot as u32) <= ammo_rem);
                if !spec.ammo_id.is_empty() && share > 0 && catalog.get(&spec.ammo_id).is_some() {
                    inv.push(InventoryItem::new(&spec.ammo_id, share, None));
                }
                if catalog.get("med_verbandpaeckchen").is_some() {
                    inv.push(InventoryItem::new("med_verbandpaeckchen", 1, None));
                }
                if catalog.get("sup_eiserne_portion").is_some() {
                    inv.push(InventoryItem::new("sup_eiserne_portion", 1, None));
                }
                if catalog.get("item_erkennungsmarke").is_some() {
                    inv.push(InventoryItem::new(
                        "item_erkennungsmarke",
                        1,
                        Some(s_callsign.clone()),
                    ));
                }

                let base_rec = SoldierRecord::new_healthy(slot, per_hp);
                let inst = SoldierInstance {
                    id: sid,
                    slot_in_squad: slot,
                    callsign: s_callsign.clone(),
                    team: spec.team,
                    squad_id: id,
                    l_field_id: lid,
                    dismounted_from_vehicle: None,
                    pos: s_pos,
                    facing_deg: clean_facing,
                    posture: SchmidtPostureState::Active,
                    alive: true,
                    hp: per_hp,
                    max_hp: per_hp,
                    regions: base_rec.regions.clone(),
                    bleeding_loss: 0.0,
                    bleed_rate_per_tick: 0.0,
                    suppression: 0.0,
                    physio: SoldierPhysio::from_unit_hash(self.epoch_seconds, &s_callsign),
                    weapon_id: spec.weapon_id.clone(),
                    ammo_id: spec.ammo_id.clone(),
                    base_speed_mps: spec.base_speed_mps.max(0.1),
                    vision_m: spec.vision_m.max(8.0),
                    inventory: inv,
                    order: SoldierOrder::Idle,
                    direct_player_order: false,
                    locked_by_peer: None,
                    on_sentry_duty: false,
                    pending_action: None,
                    cadence: crate::cadence::SoldierCadenceState::default(),
                };
                rec_list.push(inst.to_soldier_record());
                self.soldiers.insert(sid.0, inst);
            }
            (rec_list, None, Some(lid))
        };

        let rec = UnitRecord {
            id,
            callsign: spec.callsign.clone(),
            team: spec.team,
            platoon_id: platoon_ref,
            role: spec.role,
            mobility: spec.mobility,
            pos: clean_pos,
            facing_deg: clean_facing,
            alive: true,
            men: spec.men,
            max_men: spec.men,
            hp: spec.hp.max(1.0),
            max_hp: spec.hp.max(1.0),
            armor_mm: sanitize_f32(spec.armor_mm.max(0.0)),
            morale: 1.0,
            suppression: 0.0,
            posture: SchmidtPostureState::Active,
            weapon_id: spec.weapon_id.clone(),
            ammo_id: spec.ammo_id.clone(),
            fuze_id: spec.fuze_id.clone(),
            mount_ids: spec.mount_ids.clone(),
            ammo_rounds: spec.ammo_rounds,
            max_ammo_rounds: spec.ammo_rounds,
            smoke_grenades: spec.smoke_grenades,
            base_speed_mps: spec.base_speed_mps.max(0.1),
            vision_m: spec.vision_m.max(8.0),
            base_radio_range_m: spec.base_radio_range_m.max(0.0),
            effective_radio_range_m: spec.base_radio_range_m.max(0.0),
            order: UnitOrder::Hold,
            fire_discipline: FireDiscipline::FireAtWill,
            cooldown_s: 0.0,
            is_vehicle,
            profile_idx,
            soldiers,
            vehicle_damage,
            powertrain: is_vehicle.then(|| {
                crate::cadence::VehiclePowertrainState::new_with_facing(
                    clean_facing,
                    crate::cadence::DEFAULT_VEHICLE_FUEL_CAPACITY_L,
                )
            }),
            parent_squad_id: None,
            l_field_id,
            is_player_controlled: false,
            preloaded_full_sim: in_preload,
        };

        self.units.insert(uid, rec);
        if let Ok(cell) = self.terrain.geom.world_to_cell(spec.pos) {
            if let Ok(cidx) = self.terrain.idx(cell) {
                if spec.team != Team::Neutral {
                    self.inject_team_intel(spec.team, cidx, 2.5);
                }
            }
        }
        if spec.role == UnitRole::PlatoonHq {
            if let Some(pid) = spec.platoon_id {
                if let Some(pl) = self.platoons.get_mut(&pid) {
                    if pl.hq_unit.is_none() {
                        pl.hq_unit = Some(id);
                    }
                }
            }
        }
        self.unit_revision = self.unit_revision.wrapping_add(1);
        Ok(id)
    }

    pub fn set_unit_armor_rha(&mut self, id: UnitId, rha: ArmorProfileRha) -> bool {
        let Some(u) = self.units.get_mut(&id.0) else {
            return false;
        };
        u.armor_mm = sanitize_f32(rha.front_mm.max(0.0));
        u.is_vehicle = true;
        if let Some(vd) = &mut u.vehicle_damage {
            vd.armor_rha = rha;
        } else {
            u.vehicle_damage = Some(VehicleDamageState::new(rha, u.men.max(1)));
        }
        if u.powertrain.is_none() {
            u.powertrain = Some(crate::cadence::VehiclePowertrainState::new_with_facing(
                u.facing_deg,
                crate::cadence::DEFAULT_VEHICLE_FUEL_CAPACITY_L,
            ));
        }
        self.unit_revision = self.unit_revision.wrapping_add(1);
        true
    }

    pub fn despawn_unit(&mut self, id: UnitId) -> bool {
        let removed_unit = self.units.remove(&id.0);
        let removed = removed_unit.is_some();
        if let Some(u) = removed_unit {
            if let Some(lid) = u.l_field_id {
                self.life_fields.remove(&lid);
            }
            self.soldiers
                .retain(|_, s| s.squad_id != id && s.dismounted_from_vehicle != Some(id));
            for pl in self.platoons.values_mut() {
                if pl.hq_unit == Some(id) {
                    pl.hq_unit = None;
                }
            }
            self.engineer_integrators.remove(&id.0);
            self.radio_zoh_filters.remove(&id.0);
            self.unit_revision = self.unit_revision.wrapping_add(1);
        }
        removed
    }

    /// Detaches a subset of alive soldiers from `mother_id` into a new ORBAT fireteam `UnitRecord`
    /// with its own independent `l_field_id` (`parent_squad_id = Some(mother_id)`).
    pub fn split_squad_into_fireteam(
        &mut self,
        mother_id: UnitId,
        soldier_ids: &[SoldierId],
        callsign: Option<String>,
    ) -> Result<UnitId, String> {
        if soldier_ids.is_empty() {
            return Err("split_squad requires >= 1 soldier_id".into());
        }
        let mother = self
            .units
            .get(&mother_id.0)
            .cloned()
            .ok_or_else(|| format!("unknown squad {}", mother_id.0))?;
        if !mother.alive || mother.is_vehicle {
            return Err("split_squad requires an alive infantry squad".into());
        }

        let alive_in_mother: Vec<SoldierId> = self
            .soldiers
            .values()
            .filter(|s| s.alive && s.squad_id == mother_id && s.dismounted_from_vehicle.is_none())
            .map(|s| s.id)
            .collect();
        if soldier_ids.len() >= alive_in_mother.len() {
            return Err("cannot detach 100% of alive soldiers from mother squad".into());
        }
        for sid in soldier_ids {
            if !alive_in_mother.contains(sid) {
                return Err(format!(
                    "soldier {} is not an alive member of squad {}",
                    sid.0, mother_id.0
                ));
            }
        }

        let ft_uid = self.next_unit_id;
        self.next_unit_id = self.next_unit_id.saturating_add(1);
        let ft_id = UnitId(ft_uid);
        let ft_lid = self.alloc_l_field_id();

        let mut sx = 0.0f32;
        let mut sy = 0.0f32;
        for (idx, sid) in soldier_ids.iter().enumerate() {
            if let Some(s) = self.soldiers.get_mut(&sid.0) {
                sx += s.pos.x;
                sy += s.pos.y;
                s.squad_id = ft_id;
                s.l_field_id = ft_lid;
                s.slot_in_squad = (idx + 1) as u16;
            }
        }
        let ft_pos = sanitize_pos(WorldPos::new(
            sx / (soldier_ids.len() as f32),
            sy / (soldier_ids.len() as f32),
        ));

        // Re-index remaining mother squad slots deterministically 1..=rem
        let rem_sids: Vec<u32> = self
            .soldiers
            .values()
            .filter(|s| s.squad_id == mother_id && s.dismounted_from_vehicle.is_none())
            .map(|s| s.id.0)
            .collect();
        for (idx, rsid) in rem_sids.into_iter().enumerate() {
            if let Some(s) = self.soldiers.get_mut(&rsid) {
                s.slot_in_squad = (idx + 1) as u16;
            }
        }

        let mut patch = LifeFieldPatch::new(ft_lid, ft_id, ft_pos, &self.terrain.geom);
        patch.seed_terrain_defaults(&self.terrain);
        self.life_fields.insert(ft_lid, patch);

        let in_preload = mother.preloaded_full_sim
            || self
                .preload_zones
                .iter()
                .any(|z| ft_pos.distance_to(z.center) <= z.radius_m);
        let ft_men = soldier_ids.len() as u16;
        let ft_max_hp: f32 = soldier_ids
            .iter()
            .filter_map(|sid| self.soldiers.get(&sid.0).map(|s| s.max_hp))
            .sum();
        let ft_ammo: u32 = soldier_ids
            .iter()
            .filter_map(|sid| self.soldiers.get(&sid.0).map(|s| s.ammo_count()))
            .sum();
        let ft_callsign = callsign.unwrap_or_else(|| format!("{}-FT{}", mother.callsign, ft_uid));

        let ft_rec = UnitRecord {
            id: ft_id,
            callsign: ft_callsign,
            team: mother.team,
            platoon_id: mother.platoon_id,
            role: mother.role,
            mobility: mother.mobility,
            pos: ft_pos,
            facing_deg: mother.facing_deg,
            alive: true,
            men: ft_men,
            max_men: ft_men,
            hp: ft_max_hp.max(1.0),
            max_hp: ft_max_hp.max(1.0),
            armor_mm: 0.0,
            morale: mother.morale,
            suppression: mother.suppression,
            posture: mother.posture,
            weapon_id: mother.weapon_id.clone(),
            ammo_id: mother.ammo_id.clone(),
            fuze_id: mother.fuze_id.clone(),
            mount_ids: mother.mount_ids.clone(),
            ammo_rounds: ft_ammo,
            max_ammo_rounds: ft_ammo.max(1),
            smoke_grenades: mother.smoke_grenades / 2,
            base_speed_mps: mother.base_speed_mps,
            vision_m: mother.vision_m,
            base_radio_range_m: mother.base_radio_range_m,
            effective_radio_range_m: mother.effective_radio_range_m,
            order: UnitOrder::Hold,
            fire_discipline: mother.fire_discipline,
            cooldown_s: 0.0,
            is_vehicle: false,
            profile_idx: mother.profile_idx,
            soldiers: Vec::new(),
            vehicle_damage: None,
            powertrain: None,
            parent_squad_id: Some(mother_id),
            l_field_id: Some(ft_lid),
            is_player_controlled: mother.is_player_controlled,
            preloaded_full_sim: in_preload,
        };
        if let Some(m_mut) = self.units.get_mut(&mother_id.0) {
            m_mut.max_men = m_mut.max_men.saturating_sub(ft_men).max(1);
            m_mut.smoke_grenades = m_mut.smoke_grenades.saturating_sub(ft_rec.smoke_grenades);
        }
        self.units.insert(ft_uid, ft_rec);
        self.sync_unit_from_soldiers(mother_id, mother.preloaded_full_sim);
        self.sync_unit_from_soldiers(ft_id, in_preload);
        self.unit_revision = self.unit_revision.wrapping_add(1);
        Ok(ft_id)
    }

    /// Projects objective `WorldState.soldiers` onto an infantry `UnitRecord`'s aggregate fields.
    pub fn sync_unit_from_soldiers(&mut self, unit_id: UnitId, update_anchor_centroid: bool) {
        let Some(is_veh) = self.units.get(&unit_id.0).map(|u| u.is_vehicle) else {
            return;
        };
        if is_veh {
            if let Some(u) = self.units.get_mut(&unit_id.0) {
                u.recompute_damage_aggregates();
            }
            return;
        }
        let mut recs = Vec::new();
        let mut alive_cnt = 0u16;
        let mut sum_hp = 0.0f32;
        let mut max_hp = 0.0f32;
        let mut sum_supp = 0.0f32;
        let mut sum_ammo = 0u32;
        let mut cx = 0.0f32;
        let mut cy = 0.0f32;
        let mut centroid_cnt = 0usize;

        for s in self
            .soldiers
            .values()
            .filter(|s| s.squad_id == unit_id && s.dismounted_from_vehicle.is_none())
        {
            recs.push(s.to_soldier_record());
            max_hp += s.max_hp;
            if s.alive {
                alive_cnt += 1;
                sum_hp += s.hp;
                sum_supp += s.suppression;
                sum_ammo = sum_ammo.saturating_add(s.ammo_count());
                if !matches!(s.order, SoldierOrder::CourierRun { .. }) {
                    cx += s.pos.x;
                    cy += s.pos.y;
                    centroid_cnt += 1;
                }
            }
        }
        if recs.is_empty() {
            return;
        }
        recs.sort_by_key(|r| r.soldier_id);

        let mut new_anchor_for_patch: Option<(u32, WorldPos)> = None;
        if let Some(u) = self.units.get_mut(&unit_id.0) {
            let preloaded = u.preloaded_full_sim;
            u.soldiers = recs;
            u.men = alive_cnt;
            if max_hp > 0.0 {
                u.max_hp = u.max_hp.max(max_hp);
            }
            u.hp = sum_hp.clamp(0.0, u.max_hp);
            if alive_cnt == 0 || u.hp <= 0.0 {
                u.alive = false;
                u.hp = 0.0;
                u.men = 0;
            } else if preloaded {
                u.ammo_rounds = sum_ammo;
                u.suppression = sum_supp / (alive_cnt as f32);
                if self.ruleset.enforce_suppression_posture {
                    u.posture = u.posture.transition(u.suppression);
                }
                if update_anchor_centroid && centroid_cnt > 0 {
                    let cand = sanitize_pos(WorldPos::new(
                        cx / (centroid_cnt as f32),
                        cy / (centroid_cnt as f32),
                    ));
                    if self.terrain.geom.world_to_cell(cand).is_ok() {
                        u.pos = cand;
                        if let Some(lid) = u.l_field_id {
                            new_anchor_for_patch = Some((lid, cand));
                        }
                    }
                }
            }
        }
        if let Some((lid, pos)) = new_anchor_for_patch {
            if let Some(patch) = self.life_fields.get_mut(&lid) {
                patch.relocate_center(pos, &self.terrain);
            }
        }
    }

    pub fn sync_all_preloaded_units(&mut self, update_anchor_centroid: bool) {
        let uids: Vec<UnitId> = self
            .units
            .values()
            .filter(|u| !u.is_vehicle && u.preloaded_full_sim)
            .map(|u| u.id)
            .collect();
        for uid in uids {
            self.sync_unit_from_soldiers(uid, update_anchor_centroid);
        }
    }

    /// Synchronizes non-preloaded (`!preloaded_full_sim`) `UnitRecord.soldiers` & formation offsets
    /// into `WorldState.soldiers` so macro firefight / legacy `u.soldiers` mutations stay 100% consistent.
    pub fn sync_non_preloaded_soldiers_from_units(&mut self) {
        type UnitSoldierSyncRow = (
            UnitId,
            MobilityKind,
            WorldPos,
            f32,
            u16,
            SchmidtPostureState,
            f32,
            u32,
            Vec<SoldierRecord>,
        );
        let unit_snapshots: Vec<UnitSoldierSyncRow> = self
            .units
            .values()
            .filter(|u| !u.is_vehicle && !u.preloaded_full_sim)
            .map(|u| {
                (
                    u.id,
                    u.mobility,
                    u.pos,
                    u.facing_deg,
                    u.max_men.max(1),
                    u.posture,
                    u.suppression,
                    u.ammo_rounds,
                    u.soldiers.clone(),
                )
            })
            .collect();

        for (uid, mobility, anchor, facing, max_men, posture, supp, total_ammo, recs) in
            unit_snapshots
        {
            let sids: Vec<u32> = self
                .soldiers
                .values()
                .filter(|s| s.squad_id == uid && s.dismounted_from_vehicle.is_none())
                .map(|s| s.id.0)
                .collect();
            let alive_slots: usize = recs.iter().filter(|r| r.alive).count().max(1);
            let ammo_base = total_ammo / (alive_slots as u32);
            let ammo_rem = total_ammo % (alive_slots as u32);
            let mut live_ord = 0u32;

            for sid in sids {
                if let Some(inst) = self.soldiers.get_mut(&sid) {
                    if let Some(r) = recs.iter().find(|r| r.soldier_id == inst.slot_in_squad) {
                        inst.alive = r.alive;
                        inst.hp = r.hp;
                        inst.max_hp = r.max_hp;
                        inst.regions = r.regions.clone();
                        inst.bleeding_loss = r.bleeding_loss;
                        inst.bleed_rate_per_tick = r.bleed_rate_per_tick;
                        inst.suppression = r.suppression.max(supp);
                    }
                    if inst.alive {
                        live_ord += 1;
                        inst.posture = posture;
                        inst.facing_deg = facing;
                        if !matches!(inst.order, SoldierOrder::CourierRun { .. }) {
                            inst.pos = formation_offset_pos(
                                &self.terrain,
                                mobility,
                                anchor,
                                facing,
                                inst.slot_in_squad,
                                max_men,
                            );
                        }
                        if !inst.ammo_id.is_empty() {
                            let target_share = ammo_base + u32::from(live_ord <= ammo_rem);
                            let ammo_id = inst.ammo_id.clone();
                            if let Some(entry) =
                                inst.inventory.iter_mut().find(|i| i.item_id == ammo_id)
                            {
                                entry.quantity = target_share;
                            } else if target_share > 0 {
                                inst.inventory
                                    .push(InventoryItem::new(ammo_id, target_share, None));
                            }
                            inst.inventory.retain(|i| i.quantity > 0);
                        }
                    }
                }
            }
        }
    }

    #[inline]
    pub fn advance_clock_one_tick(&mut self) {
        self.tick = self.tick.saturating_add(1);
        self.clock_seconds = self.epoch_seconds.saturating_add(self.tick << 4);
        debug_assert_eq!(self.clock_seconds, self.epoch_seconds + self.tick * TICK_SECONDS);
    }

    pub fn save_json(&self) -> Result<String, String> {
        serde_json::to_string_pretty(self).map_err(|e| format!("world save_json error: {e}"))
    }

    pub fn load_json(s: &str) -> Result<Self, String> {
        let cleaned = s.strip_prefix('\u{feff}').unwrap_or(s);
        let mut world: Self =
            serde_json::from_str(cleaned).map_err(|e| format!("world load_json error: {e}"))?;
        let n_cells = world.terrain.rows * world.terrain.cols;
        if world.cell_h_blast.len() != n_cells || world.cell_s_supp.len() != n_cells {
            return Err("corrupted world save: cell field dimensions mismatch terrain".into());
        }
        if world.terrain.mine_density.len() != n_cells {
            world.terrain.mine_density.resize(n_cells, 0.0);
        }
        for t in 0..2 {
            if world.team_i_intel[t].len() != n_cells {
                world.team_i_intel[t].resize(n_cells, 0.0);
            }
            if world.team_i_vis_tier[t].len() != n_cells {
                world.team_i_vis_tier[t].resize(n_cells, VisTier::Hidden);
            }
            if world.team_s_threat[t].len() != n_cells {
                world.team_s_threat[t].resize(n_cells, 0.0);
            }
        }
        if let Some(&max_inst) = world.world_instances.keys().max() {
            if world.next_instance_id <= max_inst {
                world.next_instance_id = max_inst.saturating_add(1);
            }
        }
        for u in world.units.values_mut() {
            let inferred_veh =
                u.is_vehicle || u.role == UnitRole::ArmoredVehicle || u.mobility == MobilityKind::Tracked;
            u.is_vehicle = inferred_veh;
            if inferred_veh {
                if u.vehicle_damage.is_none() {
                    u.vehicle_damage = Some(VehicleDamageState::new(
                        ArmorProfileRha::from_base_mm(u.armor_mm),
                        u.men.max(1),
                    ));
                }
            } else if u.soldiers.is_empty() && u.max_men > 0 {
                let per_hp = (u.max_hp.max(1.0) / u.max_men.max(1) as f32).max(1.0);
                for sid in 1..=u.max_men {
                    let mut s = SoldierRecord::new_healthy(sid, per_hp);
                    if sid > u.men || !u.alive {
                        s.alive = false;
                        s.hp = 0.0;
                    }
                    u.soldiers.push(s);
                }
            }
        }
        if let Some(&max_sid) = world.soldiers.keys().max() {
            if world.next_soldier_id <= max_sid {
                world.next_soldier_id = max_sid.saturating_add(1);
            }
        }
        if let Some(&max_lid) = world.life_fields.keys().max() {
            if world.next_l_field_id <= max_lid {
                world.next_l_field_id = max_lid.saturating_add(1);
            }
        }
        // Backfill SoldierInstances & LifeFieldPatches for legacy pre-v2.2 saves
        let missing_squads: Vec<u32> = world
            .units
            .values()
            .filter(|u| !u.is_vehicle && !world.soldiers.values().any(|s| s.squad_id == u.id))
            .map(|u| u.id.0)
            .collect();
        for uid in missing_squads {
            let lid = world.alloc_l_field_id();
            let Some(u_snap) = world.units.get(&uid).cloned() else {
                continue;
            };
            if let Some(u_mut) = world.units.get_mut(&uid) {
                u_mut.l_field_id = Some(lid);
            }
            let mut patch = LifeFieldPatch::new(lid, u_snap.id, u_snap.pos, &world.terrain.geom);
            patch.seed_terrain_defaults(&world.terrain);
            world.life_fields.insert(lid, patch);
            let max_men = u_snap.max_men.max(1);
            for rec in &u_snap.soldiers {
                let sid = world.alloc_soldier_id();
                let s_callsign = format!("{}-S{}", u_snap.callsign, rec.soldier_id);
                let s_pos = formation_offset_pos(
                    &world.terrain,
                    u_snap.mobility,
                    u_snap.pos,
                    u_snap.facing_deg,
                    rec.soldier_id,
                    max_men,
                );
                let mut inv = Vec::new();
                if !u_snap.weapon_id.is_empty() {
                    inv.push(InventoryItem::new(&u_snap.weapon_id, 1, None));
                }
                if !u_snap.ammo_id.is_empty() && u_snap.ammo_rounds > 0 && rec.alive {
                    let share = (u_snap.ammo_rounds / (u_snap.men.max(1) as u32)).max(1);
                    inv.push(InventoryItem::new(&u_snap.ammo_id, share, None));
                }
                inv.push(InventoryItem::new("med_verbandpaeckchen", 1, None));
                inv.push(InventoryItem::new("sup_eiserne_portion", 1, None));
                inv.push(InventoryItem::new(
                    "item_erkennungsmarke",
                    1,
                    Some(s_callsign.clone()),
                ));
                world.soldiers.insert(
                    sid.0,
                    SoldierInstance {
                        id: sid,
                        slot_in_squad: rec.soldier_id,
                        callsign: s_callsign.clone(),
                        team: u_snap.team,
                        squad_id: u_snap.id,
                        l_field_id: lid,
                        dismounted_from_vehicle: None,
                        pos: s_pos,
                        facing_deg: u_snap.facing_deg,
                        posture: u_snap.posture,
                        alive: rec.alive,
                        hp: rec.hp,
                        max_hp: rec.max_hp,
                        regions: rec.regions.clone(),
                        bleeding_loss: rec.bleeding_loss,
                        bleed_rate_per_tick: rec.bleed_rate_per_tick,
                        suppression: rec.suppression,
                        physio: SoldierPhysio::from_unit_hash(world.epoch_seconds, &s_callsign),
                        weapon_id: u_snap.weapon_id.clone(),
                        ammo_id: u_snap.ammo_id.clone(),
                        base_speed_mps: u_snap.base_speed_mps,
                        vision_m: u_snap.vision_m,
                        inventory: inv,
                        order: SoldierOrder::Idle,
                        direct_player_order: false,
                        locked_by_peer: None,
                        on_sentry_duty: false,
                        pending_action: None,
                        cadence: crate::cadence::SoldierCadenceState::default(),
                    },
                );
            }
        }
        for u in world.units.values_mut() {
            if u.is_vehicle && u.powertrain.is_none() {
                u.powertrain = Some(crate::cadence::VehiclePowertrainState::new_with_facing(
                    u.facing_deg,
                    crate::cadence::DEFAULT_VEHICLE_FUEL_CAPACITY_L,
                ));
            }
        }
        let _ = world.latch_units_in_preload_zones();
        Ok(world)
    }

    pub fn authoritative_sha256(&self) -> String {
        let bytes = serde_json::to_vec(self).expect("WorldState serialization must succeed");
        let digest = Sha256::digest(&bytes);
        let mut hex = String::with_capacity(64);
        for b in digest {
            use std::fmt::Write;
            let _ = write!(&mut hex, "{b:02x}");
        }
        hex
    }
}

#[inline]
fn sanitize_f32(v: f32) -> f32 {
    if v == 0.0 {
        0.0
    } else {
        v
    }
}

#[inline]
fn sanitize_pos(p: WorldPos) -> WorldPos {
    WorldPos::new(sanitize_f32(p.x), sanitize_f32(p.y))
}

/// Computes a deterministic tactical wedge/skirmish micro-offset (`~2.2m..6.5m`) around `anchor`,
/// constrained against impassable terrain and map boundaries.
pub fn formation_offset_pos(
    terrain: &TerrainGrid,
    mobility: MobilityKind,
    anchor: WorldPos,
    facing_deg: f32,
    slot_1based: u16,
    total_men: u16,
) -> WorldPos {
    if total_men <= 1 || slot_1based <= 1 {
        return sanitize_pos(anchor);
    }
    let idx = (slot_1based - 1) as i32;
    let rank = (idx + 1) / 2;
    let side = if idx % 2 == 1 { 1.0f32 } else { -1.0f32 };
    let lateral_m = side * (rank as f32) * 2.2;
    let trail_m = -((rank as f32) * 1.4);

    let rad = facing_deg.to_radians();
    let fwd = [rad.cos(), rad.sin()];
    let right = [-fwd[1], fwd[0]];
    let raw = WorldPos::new(
        anchor.x + fwd[0] * trail_m + right[0] * lateral_m,
        anchor.y + fwd[1] * trail_m + right[1] * lateral_m,
    );
    sanitize_pos(constrain_segment_motion(terrain, mobility, anchor, raw))
}
