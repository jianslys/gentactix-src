//! `paperwork`: Authoritative v2.3 persistence and deterministic settlement for
//! M-family CAD Tactical Plans + A1 wave signing, O1/O1A/F1 Field Slips,
//! Q1/Q2 checkpoint confrontation settlement (linked to v2.2 `DisciplinaryRecord`s),
//! and F1.Z1 dynamic wartime decrees.

use crate::commands::CommandOutcome;
use crate::commands::TacticalCommand;
use crate::directives::{
    validate_promoted_commands, CommandDirectiveKind, CommandTableKind, PromotedCommandGraphic,
};
use crate::math_ops::{GridGeometry, WorldPos};
use crate::ruleset::SimRuleset;
use crate::state::WorldState;
use crate::time_machine::mix_time_unit_hash;
use crate::types::{Team, UnitId};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

// =================================================================================================
// 1. M-Family CAD Tactical Plan & A1 Wave Signing
// =================================================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PenColor {
    Red,
    Blue,
    Yellow,
    Black,
    White,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AngleArcKind {
    Interior,
    Adjacent,
    Exterior,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum TacticalGeometry {
    Point {
        pos: WorldPos,
        #[serde(default, rename = "radiusM", skip_serializing_if = "Option::is_none")]
        radius_m: Option<f32>,
    },
    Line {
        start: WorldPos,
        end: WorldPos,
    },
    Circle {
        center: WorldPos,
        #[serde(rename = "radiusM")]
        radius_m: f32,
    },
    AngleArc {
        vertex: WorldPos,
        #[serde(rename = "startAngleRad")]
        start_angle_rad: f32,
        #[serde(rename = "sweepRad")]
        sweep_rad: f32,
        #[serde(rename = "radiusM")]
        radius_m: f32,
        #[serde(rename = "angleDeg")]
        angle_deg: f32,
        #[serde(default, rename = "angleKind", skip_serializing_if = "Option::is_none")]
        angle_kind: Option<AngleArcKind>,
        #[serde(default, rename = "ray1Tip", skip_serializing_if = "Option::is_none")]
        ray1_tip: Option<WorldPos>,
        #[serde(default, rename = "ray2Tip", skip_serializing_if = "Option::is_none")]
        ray2_tip: Option<WorldPos>,
    },
    Ellipse {
        center: WorldPos,
        rx: f32,
        ry: f32,
        #[serde(rename = "rotationRad")]
        rotation_rad: f32,
    },
    Polygon {
        points: Vec<WorldPos>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        filled: Option<bool>,
    },
    Sector {
        origin: WorldPos,
        #[serde(rename = "radiusM")]
        radius_m: f32,
        #[serde(rename = "angleRad")]
        angle_rad: f32,
        #[serde(rename = "spreadRad")]
        spread_rad: f32,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalGraphic {
    pub id: String,
    pub color: PenColor,
    pub geometry: TacticalGeometry,
    #[serde(rename = "dashGap")]
    pub dash_gap: i32,
    #[serde(default, rename = "unitId", skip_serializing_if = "Option::is_none")]
    pub unit_id: Option<u32>,
    #[serde(
        default,
        rename = "parentGraphicId",
        skip_serializing_if = "Option::is_none"
    )]
    pub parent_graphic_id: Option<String>,
    #[serde(default, rename = "waveId", skip_serializing_if = "Option::is_none")]
    pub wave_id: Option<String>,
    #[serde(rename = "orderInCell")]
    pub order_in_cell: i32,
    #[serde(rename = "startTimeText")]
    pub start_time_text: String,
    #[serde(rename = "endTimeText")]
    pub end_time_text: String,
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalWave {
    pub id: String,
    pub index: i32,
    #[serde(rename = "startTimeText")]
    pub start_time_text: String,
    #[serde(rename = "endTimeText")]
    pub end_time_text: String,
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EraserSmudge {
    pub id: String,
    pub pos: WorldPos,
    #[serde(rename = "radiusM")]
    pub radius_m: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalPlanState {
    #[serde(default)]
    pub waves: Vec<TacticalWave>,
    #[serde(default)]
    pub graphics: Vec<TacticalGraphic>,
    #[serde(default, rename = "promotedCommands")]
    pub promoted_commands: Vec<PromotedCommandGraphic>,
    #[serde(default)]
    pub smudges: Vec<EraserSmudge>,
    #[serde(default, rename = "focusedWaveId")]
    pub focused_wave_id: String,
    #[serde(default, rename = "masterStartTimeText")]
    pub master_start_time_text: String,
    #[serde(default, rename = "masterEndTimeText")]
    pub master_end_time_text: String,
    #[serde(default = "default_seq_one", rename = "nextGraphicSeq")]
    pub next_graphic_seq: i32,
    #[serde(default = "default_seq_one", rename = "nextWaveSeq")]
    pub next_wave_seq: i32,
    #[serde(default = "default_seq_one", rename = "nextSmudgeSeq")]
    pub next_smudge_seq: i32,
    #[serde(default = "default_seq_one", rename = "nextCommandSeq")]
    pub next_command_seq: i32,
}

const fn default_seq_one() -> i32 {
    1
}

impl Default for TacticalPlanState {
    fn default() -> Self {
        Self {
            waves: Vec::new(),
            graphics: Vec::new(),
            promoted_commands: Vec::new(),
            smudges: Vec::new(),
            focused_wave_id: String::new(),
            master_start_time_text: String::new(),
            master_end_time_text: String::new(),
            next_graphic_seq: 1,
            next_wave_seq: 1,
            next_smudge_seq: 1,
            next_command_seq: 1,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalPlanPutResponse {
    pub ok: bool,
    pub revision: u64,
    pub wave_count: usize,
    pub graphic_count: usize,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalPlanSignRequest {
    #[serde(rename = "waveId")]
    pub wave_id: String,
    pub signer: String,
    pub team: Team,
    #[serde(default)]
    pub hq_unit_id: Option<u32>,
    #[serde(default)]
    pub delay_ticks: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct TacticalPlanSignResponse {
    pub ok: bool,
    #[serde(rename = "waveId")]
    pub wave_id: String,
    pub locked: bool,
    pub dispatched_commands: Vec<TacticalCommand>,
    pub outcomes: Vec<CommandOutcome>,
}

const VALID_DASH_GAPS: [i32; 6] = [0, 4, 8, 12, 18, 26];

pub fn validate_tactical_plan(
    plan: &TacticalPlanState,
    geom: &GridGeometry,
) -> Result<(), String> {
    for g in &plan.graphics {
        if !VALID_DASH_GAPS.contains(&g.dash_gap) {
            return Err(format!(
                "graphic '{}' has invalid dashGap {} (must be one of 0,4,8,12,18,26)",
                g.id, g.dash_gap
            ));
        }
        match &g.geometry {
            TacticalGeometry::Point { pos, .. } => {
                geom.world_to_cell(*pos)
                    .map_err(|e| format!("graphic '{}' point out of bounds: {e}", g.id))?;
            }
            TacticalGeometry::Line { start, end } => {
                geom.world_to_cell(*start)
                    .map_err(|e| format!("graphic '{}' line start out of bounds: {e}", g.id))?;
                geom.world_to_cell(*end)
                    .map_err(|e| format!("graphic '{}' line end out of bounds: {e}", g.id))?;
            }
            TacticalGeometry::Circle { center, radius_m } => {
                if !radius_m.is_finite() || *radius_m <= 0.0 {
                    return Err(format!("graphic '{}' circle radiusM must be > 0", g.id));
                }
                geom.world_to_cell(*center)
                    .map_err(|e| format!("graphic '{}' circle center out of bounds: {e}", g.id))?;
            }
            TacticalGeometry::AngleArc { vertex, radius_m, .. } => {
                if !radius_m.is_finite() || *radius_m <= 0.0 {
                    return Err(format!("graphic '{}' angle_arc radiusM must be > 0", g.id));
                }
                geom.world_to_cell(*vertex)
                    .map_err(|e| format!("graphic '{}' angle_arc vertex out of bounds: {e}", g.id))?;
            }
            TacticalGeometry::Ellipse { center, rx, ry, .. } => {
                if !rx.is_finite() || !ry.is_finite() || *rx <= 0.0 || *ry <= 0.0 {
                    return Err(format!("graphic '{}' ellipse radii must be > 0", g.id));
                }
                geom.world_to_cell(*center)
                    .map_err(|e| format!("graphic '{}' ellipse center out of bounds: {e}", g.id))?;
            }
            TacticalGeometry::Polygon { points, .. } => {
                if points.len() < 3 {
                    return Err(format!("graphic '{}' polygon requires >= 3 points", g.id));
                }
                for p in points {
                    geom.world_to_cell(*p)
                        .map_err(|e| format!("graphic '{}' polygon vertex out of bounds: {e}", g.id))?;
                }
            }
            TacticalGeometry::Sector { origin, radius_m, .. } => {
                if !radius_m.is_finite() || *radius_m <= 0.0 {
                    return Err(format!("graphic '{}' sector radiusM must be > 0", g.id));
                }
                geom.world_to_cell(*origin)
                    .map_err(|e| format!("graphic '{}' sector origin out of bounds: {e}", g.id))?;
            }
        }
    }
    validate_promoted_commands(&plan.promoted_commands, geom)?;
    Ok(())
}

/// Deterministically compiles `promotedCommands` belonging to `req.wave_id` into high-level descriptors.
/// Raw `plan.graphics` remain pure personal CAD drafts (never inferred by PenColor!).
pub fn compile_wave_to_commands(
    plan: &TacticalPlanState,
    req: &TacticalPlanSignRequest,
    geom: &GridGeometry,
) -> Result<Vec<TacticalCommand>, String> {
    if !plan.waves.iter().any(|w| w.id == req.wave_id) {
        return Err(format!("unknown tactical plan wave '{}'", req.wave_id));
    }

    let mut commands: Vec<TacticalCommand> = Vec::new();
    for pc in &plan.promoted_commands {
        if pc.target_table != CommandTableKind::WaveLedger
            || pc.wave_id.as_deref() != Some(req.wave_id.as_str())
            || pc.points.is_empty()
        {
            continue;
        }
        let clamped_pts: Vec<WorldPos> = pc.points.iter().map(|p| clamp_pos_to_grid(*p, geom)).collect();
        for &uid in &pc.unit_ids {
            match pc.directive_kind {
                CommandDirectiveKind::Fire => {
                    commands.push(TacticalCommand::AttackPos {
                        unit_id: UnitId(uid),
                        target: clamped_pts[0],
                        fire_mode: pc.doctrine.to_fire_discipline(),
                    });
                }
                CommandDirectiveKind::Overwatch => {
                    commands.push(TacticalCommand::MoveUnit {
                        unit_id: UnitId(uid),
                        waypoints: clamped_pts.clone(),
                        stance: pc.doctrine.to_move_stance(),
                    });
                }
                CommandDirectiveKind::Move | CommandDirectiveKind::Retreat => {
                    commands.push(TacticalCommand::MoveUnit {
                        unit_id: UnitId(uid),
                        waypoints: clamped_pts.clone(),
                        stance: pc.doctrine.to_move_stance(),
                    });
                }
                _ => {}
            }
        }
    }

    Ok(commands)
}

fn clamp_pos_to_grid(p: WorldPos, geom: &GridGeometry) -> WorldPos {
    let ext = geom.world_extent_m();
    let ox = geom.origin_m[0];
    let oy = geom.origin_m[1];
    WorldPos::new(
        p.x.clamp(ox + 1.0, ox + ext[0] - 1.0),
        p.y.clamp(oy + 1.0, oy + ext[1] - 1.0),
    )
}

// =================================================================================================
// 2. O1 / O1A / F1 Field Slips
// =================================================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SlipFamily {
    O1,
    O1A,
    F1,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SlipStatus {
    Draft,
    PendingStamp,
    Stamped,
    Dispatched,
    Voided,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FieldSlipInstance {
    pub slip_id: String,
    pub family: SlipFamily,
    pub title: String,
    pub status: SlipStatus,
    pub issuer_unit_id: u32,
    #[serde(default)]
    pub recipient_unit_id: Option<u32>,
    pub created_tick: u64,
    #[serde(default)]
    pub stamped_tick: Option<u64>,
    #[serde(default)]
    pub stamp_seal: Option<String>,
    #[serde(default)]
    pub fields: Map<String, Value>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ticket_id: Option<u64>,
}

// =================================================================================================
// 3. F1.Z1 Dynamic Wartime Decrees
// =================================================================================================

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DecreeDocument {
    pub decree_id: String,
    pub code: String,
    pub title: String,
    pub effective_tick: u64,
    #[serde(default)]
    pub expires_tick: Option<u64>,
    pub active: bool,
    #[serde(default)]
    pub clauses: Vec<String>,
    #[serde(default)]
    pub enforcement_rules: Map<String, Value>,
}

impl DecreeDocument {
    #[inline]
    pub fn is_in_effect(&self, tick: u64) -> bool {
        self.active
            && tick >= self.effective_tick
            && self.expires_tick.is_none_or(|exp| tick < exp)
    }
}

/// Applies controlled boolean overrides from active `F1.Z1` decrees onto `SimRuleset`.
pub fn apply_active_decrees_to_ruleset(
    decrees: &[DecreeDocument],
    tick: u64,
    ruleset: &mut SimRuleset,
) -> Vec<String> {
    let mut applied = Vec::new();
    for d in decrees {
        if !d.is_in_effect(tick) {
            continue;
        }
        for (k, v) in &d.enforcement_rules {
            let Some(flag) = v.as_bool() else {
                continue;
            };
            let matched = match k.as_str() {
                "enforce_command_radius" => {
                    ruleset.enforce_command_radius = flag;
                    true
                }
                "enforce_platoon_cohesion" => {
                    ruleset.enforce_platoon_cohesion = flag;
                    true
                }
                "enforce_radio_deygout" => {
                    ruleset.enforce_radio_deygout = flag;
                    true
                }
                "enforce_suppression_posture" => {
                    ruleset.enforce_suppression_posture = flag;
                    true
                }
                "enforce_ammo_consumption" => {
                    ruleset.enforce_ammo_consumption = flag;
                    true
                }
                "enforce_fog_of_war" => {
                    ruleset.enforce_fog_of_war = flag;
                    true
                }
                "enable_g_field_autonomy" => {
                    ruleset.enable_g_field_autonomy = flag;
                    true
                }
                "enable_time_machine_deferral" => {
                    ruleset.enable_time_machine_deferral = flag;
                    true
                }
                "allow_runtime_map_edit" => {
                    ruleset.allow_runtime_map_edit = flag;
                    true
                }
                "enable_life_field" => {
                    ruleset.enable_life_field = flag;
                    true
                }
                _ => false,
            };
            if matched {
                applied.push(format!("{}:{}={}", d.code, k, flag));
            }
        }
    }
    applied
}

// =================================================================================================
// 4. Q1 / Q2 Checkpoint Confrontation Settlement (bridging v2.2 DisciplinaryRecord)
// =================================================================================================

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ConfrontationStage {
    Q1,
    Q2,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConfrontationDeclaredAction {
    Pass,
    Detain,
    Confiscate,
    EscalateForce,
    TurnBack,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ConfrontationVerdict {
    Cleared,
    Detained,
    Confiscated,
    Resisted,
    TurnedBack,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConfrontationSettlementRequest {
    pub confrontation_id: String,
    pub stage: ConfrontationStage,
    pub inspector_unit_id: u32,
    pub subject_id: String,
    pub declared_action: ConfrontationDeclaredAction,
    #[serde(default)]
    pub evidence_slip_ids: Vec<String>,
    #[serde(default)]
    pub decree_refs: Vec<String>,
    #[serde(default)]
    pub disciplinary_record_ids: Vec<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ConfrontationSettlement {
    pub confrontation_id: String,
    pub resolved_tick: u64,
    pub verdict: ConfrontationVerdict,
    pub unilateral_measure: String,
    pub receipt_code: String,
    pub legitimacy_delta: f32,
    pub state_effects: Vec<String>,
}

/// Deterministically resolves a `Q1/Q2` confrontation using authoritative `WorldState` slips,
/// active `F1.Z1` decrees, and v2.2 `DisciplinaryRecord` case files.
pub fn evaluate_confrontation(
    world: &WorldState,
    req: &ConfrontationSettlementRequest,
) -> Result<ConfrontationSettlement, String> {
    if req.confrontation_id.trim().is_empty() {
        return Err("confrontation_id must be non-empty".into());
    }
    if !world.units.contains_key(&req.inspector_unit_id) {
        return Err(format!("unknown inspector_unit_id {}", req.inspector_unit_id));
    }

    let valid_slips: usize = req
        .evidence_slip_ids
        .iter()
        .filter(|sid| {
            world
                .field_slips
                .get(sid.as_str())
                .is_some_and(|sl| matches!(sl.status, SlipStatus::Stamped | SlipStatus::Dispatched))
        })
        .count();

    let valid_decrees: usize = req
        .decree_refs
        .iter()
        .filter(|code| {
            world
                .wartime_decrees
                .iter()
                .any(|d| d.code == **code && d.is_in_effect(world.tick))
        })
        .count();

    let matched_disciplinary: Vec<u64> = world
        .disciplinary_records
        .iter()
        .filter(|rec| {
            req.disciplinary_record_ids.contains(&rec.record_id)
                || req.subject_id == rec.squad_id.0.to_string()
                || req.subject_id == format!("unit:{}", rec.squad_id.0)
        })
        .map(|r| r.record_id)
        .collect();

    let authority_score = (valid_slips as i32) * 2
        + (valid_decrees as i32) * 2
        + (matched_disciplinary.len() as i32) * 3
        + if req.stage == ConfrontationStage::Q2 { 1 } else { 0 };

    let mut state_effects = Vec::new();
    if valid_slips > 0 {
        state_effects.push(format!("verified_slips:{valid_slips}"));
    }
    if valid_decrees > 0 {
        state_effects.push(format!("cited_decrees:{valid_decrees}"));
    }
    for did in &matched_disciplinary {
        state_effects.push(format!("cited_disciplinary_record:{did}"));
    }

    let (verdict, unilateral_measure, legitimacy_delta) = match req.declared_action {
        ConfrontationDeclaredAction::Pass => {
            let delta = if matched_disciplinary.is_empty() {
                0.05
            } else {
                -0.10 // waving through a flagged disciplinary violator costs legitimacy
            };
            state_effects.push("checkpoint_clearance_logged".into());
            (
                ConfrontationVerdict::Cleared,
                "issued_transit_clearance".to_string(),
                delta,
            )
        }
        ConfrontationDeclaredAction::TurnBack => {
            let delta = if authority_score >= 2 { 0.04 } else { -0.04 };
            state_effects.push("subject_rerouted".into());
            (
                ConfrontationVerdict::TurnedBack,
                "denied_entry_turn_back".to_string(),
                delta,
            )
        }
        ConfrontationDeclaredAction::Confiscate => {
            if authority_score >= 2 {
                state_effects.push("contraband_impound_receipt_issued".into());
                (
                    ConfrontationVerdict::Confiscated,
                    "lawful_confiscation_with_receipt".to_string(),
                    0.06,
                )
            } else {
                state_effects.push("unbacked_confiscation_contested".into());
                (
                    ConfrontationVerdict::Resisted,
                    "unilateral_seizure_contested".to_string(),
                    -0.14,
                )
            }
        }
        ConfrontationDeclaredAction::Detain => {
            if authority_score >= 3 {
                state_effects.push("disciplinary_detention_enforced".into());
                (
                    ConfrontationVerdict::Detained,
                    "lawful_checkpoint_detention".to_string(),
                    0.08,
                )
            } else {
                state_effects.push("detention_lacked_warrant".into());
                (
                    ConfrontationVerdict::Resisted,
                    "unwarranted_detention_resisted".to_string(),
                    -0.16,
                )
            }
        }
        ConfrontationDeclaredAction::EscalateForce => {
            if authority_score >= 4 {
                state_effects.push("armed_compliance_enforced".into());
                (
                    ConfrontationVerdict::Detained,
                    "decree_backed_force_escalation".to_string(),
                    -0.05,
                )
            } else {
                state_effects.push("unauthorized_force_incident".into());
                (
                    ConfrontationVerdict::Resisted,
                    "unilateral_force_escalation_backlash".to_string(),
                    -0.25,
                )
            }
        }
    };

    let h = mix_time_unit_hash(
        world.clock_seconds ^ (req.inspector_unit_id as u64),
        &req.confrontation_id,
    );
    let receipt_code = format!(
        "RCPT-{:?}-T{}-{:06X}",
        req.stage,
        world.tick,
        (h & 0xFF_FFFF) as u32
    );

    Ok(ConfrontationSettlement {
        confrontation_id: req.confrontation_id.clone(),
        resolved_tick: world.tick,
        verdict,
        unilateral_measure,
        receipt_code,
        legitimacy_delta,
        state_effects,
    })
}
