//! Unified G-field directive models, pure communication-delay calculation,
//! and Aux Command Ledger dispatch/revocation compilation.

use crate::math_ops::{GridGeometry, WorldPos};
use crate::state::{DerivedState, WorldState};
use crate::types::{FireDiscipline, MoveStance, Team, TICK_SECONDS};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FireRoe {
    FireAtWill,
    #[default]
    ReturnFire,
    HoldFire,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MoveDoctrine {
    Fast,
    #[default]
    Normal,
    Stealth,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RetreatDoctrine {
    #[default]
    Orderly,
    Flee,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DropPolicy {
    #[default]
    None,
    HeavyWeapons,
    Supplies,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
pub struct CombatDoctrine {
    #[serde(default)]
    pub roe: FireRoe,
    #[serde(default, rename = "moveStance")]
    pub move_stance: MoveDoctrine,
    #[serde(default, rename = "conserveAmmo")]
    pub conserve_ammo: Option<bool>,
    #[serde(default, rename = "retreatMode")]
    pub retreat_mode: Option<RetreatDoctrine>,
    #[serde(default, rename = "dropPolicy")]
    pub drop_policy: Option<DropPolicy>,
}

impl CombatDoctrine {
    #[inline]
    pub const fn to_fire_discipline(&self) -> FireDiscipline {
        match self.roe {
            FireRoe::FireAtWill => FireDiscipline::FireAtWill,
            FireRoe::ReturnFire => FireDiscipline::ReturnFire,
            FireRoe::HoldFire => FireDiscipline::HoldFire,
        }
    }

    #[inline]
    pub const fn to_move_stance(&self) -> MoveStance {
        match self.move_stance {
            MoveDoctrine::Fast => MoveStance::Fast,
            MoveDoctrine::Normal => MoveStance::Normal,
            MoveDoctrine::Stealth => MoveStance::Cautious,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandTableKind {
    WaveLedger,
    AuxCommandLedger,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromotedGeometryKind {
    Polyline,
    Point,
    CableLink,
    Polygon,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CommandDirectiveKind {
    Move,
    Retreat,
    Overwatch,
    Fire,
    BuildInstance,
    LayCable,
    Patrol,
    Rest,
    Demine,
    LayMines,
    Construct,
    Medical,
    Resupply,
}

impl CommandDirectiveKind {
    #[inline]
    pub const fn is_work_field(self) -> bool {
        matches!(
            self,
            Self::BuildInstance | Self::LayCable | Self::Demine | Self::LayMines | Self::Construct
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BuildInstanceTemplate {
    HeavyWeapon,
    Bunker,
    Foxhole,
    RadioPost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WeaponClass {
    Light,
    Heavy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromotedCommandStatus {
    #[default]
    DraftPromoted,
    SignedLocked,
    InTransit,
    Active,
    Revoking,
    Revoked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct UnitClipSchedule {
    #[serde(rename = "startSec")]
    pub start_sec: u64,
    #[serde(default, rename = "endSec", skip_serializing_if = "Option::is_none")]
    pub end_sec: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PromotedCommandGraphic {
    pub id: String,
    #[serde(rename = "targetTable")]
    pub target_table: CommandTableKind,
    #[serde(rename = "geometryKind")]
    pub geometry_kind: PromotedGeometryKind,
    #[serde(default)]
    pub points: Vec<WorldPos>,
    #[serde(default, rename = "sourceDraftIds", skip_serializing_if = "Option::is_none")]
    pub source_draft_ids: Option<Vec<String>>,
    #[serde(default, rename = "cableInstanceIds", skip_serializing_if = "Option::is_none")]
    pub cable_instance_ids: Option<[String; 2]>,
    #[serde(default, rename = "frontSide", skip_serializing_if = "Option::is_none")]
    pub front_side: Option<i8>,
    #[serde(rename = "directiveKind")]
    pub directive_kind: CommandDirectiveKind,
    #[serde(default, rename = "buildInstanceTemplate", skip_serializing_if = "Option::is_none")]
    pub build_instance_template: Option<BuildInstanceTemplate>,
    #[serde(default, rename = "weaponClass", skip_serializing_if = "Option::is_none")]
    pub weapon_class: Option<WeaponClass>,
    #[serde(default, rename = "heavyFireRounds", skip_serializing_if = "Option::is_none")]
    pub heavy_fire_rounds: Option<u32>,
    #[serde(default, rename = "unitIds")]
    pub unit_ids: Vec<u32>,
    #[serde(default, rename = "unitSchedules", skip_serializing_if = "Option::is_none")]
    pub unit_schedules: Option<BTreeMap<u32, UnitClipSchedule>>,
    #[serde(default)]
    pub doctrine: CombatDoctrine,
    #[serde(default, rename = "waveId", skip_serializing_if = "Option::is_none")]
    pub wave_id: Option<String>,
    #[serde(default, rename = "startTimeText")]
    pub start_time_text: String,
    #[serde(default, rename = "endTimeText")]
    pub end_time_text: String,
    #[serde(default)]
    pub status: PromotedCommandStatus,
    #[serde(default, rename = "commDelayMs", skip_serializing_if = "Option::is_none")]
    pub comm_delay_ms: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AuxCommandActionKind {
    Dispatch,
    Revoke,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AuxCommandActionRequest {
    #[serde(rename = "commandId")]
    pub command_id: String,
    pub action: AuxCommandActionKind,
    #[serde(default = "default_red_team")]
    pub team: Team,
    #[serde(default)]
    pub hq_unit_id: Option<u32>,
    #[serde(default)]
    pub signer: Option<String>,
}

const fn default_red_team() -> Team {
    Team::Red
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AuxCommandActionResponse {
    pub ok: bool,
    #[serde(rename = "commandId")]
    pub command_id: String,
    pub status: PromotedCommandStatus,
    pub comm_delay_ticks: u64,
    pub effective_tick: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActiveGDirective {
    pub command_id: String,
    pub source_table: CommandTableKind,
    pub team: Team,
    pub unit_id: u32,
    pub slot_index: usize,
    pub slot_count: usize,
    pub geometry_kind: PromotedGeometryKind,
    pub points: Vec<WorldPos>,
    #[serde(default)]
    pub cable_instance_ids: Option<[String; 2]>,
    pub front_side: i8,
    pub directive_kind: CommandDirectiveKind,
    #[serde(default)]
    pub build_instance_template: Option<BuildInstanceTemplate>,
    #[serde(default)]
    pub weapon_class: Option<WeaponClass>,
    #[serde(default)]
    pub heavy_rounds_remaining: Option<u32>,
    pub doctrine: CombatDoctrine,
    pub activated_tick: u64,
    #[serde(default)]
    pub end_tick: Option<u64>,
    #[serde(default)]
    pub cable_stage: u8,
    #[serde(default)]
    pub work_progress_sec: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum GDirectiveTransition {
    Activate { directive: ActiveGDirective },
    Revoke { command_id: String, unit_id: Option<u32> },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CableLinkRecord {
    pub link_id: u64,
    pub team: Team,
    pub endpoint_a: WorldPos,
    pub endpoint_b: WorldPos,
    pub instance_a: String,
    pub instance_b: String,
    pub active: bool,
    pub created_tick: u64,
}

pub fn parse_clock_seconds(text: &str) -> Option<u64> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parts: Vec<&str> = trimmed.split(':').collect();
    if parts.len() != 2 && parts.len() != 3 {
        return None;
    }
    let hh: u64 = parts[0].parse().ok()?;
    let mm: u64 = parts[1].parse().ok()?;
    let ss: u64 = if parts.len() == 3 {
        parts[2].parse().ok()?
    } else {
        0
    };
    if hh > 23 || mm > 59 || ss > 59 {
        return None;
    }
    Some(hh * 3600 + mm * 60 + ss)
}

pub fn clock_sec_to_tick(epoch_seconds: u64, abs_sec: u64) -> u64 {
    abs_sec.saturating_sub(epoch_seconds) / TICK_SECONDS
}

pub fn has_wired_cable_connection(world: &WorldState, pos_a: WorldPos, pos_b: WorldPos) -> bool {
    if pos_a.distance_to(pos_b) <= 28.0 {
        return !world.cable_links.is_empty();
    }
    let active_links: Vec<&CableLinkRecord> = world.cable_links.iter().filter(|l| l.active).collect();
    if active_links.is_empty() {
        return false;
    }
    let mut visited = vec![false; active_links.len()];
    let mut q = VecDeque::new();
    for (idx, link) in active_links.iter().enumerate() {
        if link.endpoint_a.distance_to(pos_a) <= 28.0 || link.endpoint_b.distance_to(pos_a) <= 28.0 {
            visited[idx] = true;
            q.push_back(idx);
        }
    }
    while let Some(cur) = q.pop_front() {
        let lk = active_links[cur];
        if lk.endpoint_a.distance_to(pos_b) <= 28.0 || lk.endpoint_b.distance_to(pos_b) <= 28.0 {
            return true;
        }
        for (nxt_idx, nxt) in active_links.iter().enumerate() {
            if visited[nxt_idx] {
                continue;
            }
            let touches = lk.endpoint_a.distance_to(nxt.endpoint_a) <= 28.0
                || lk.endpoint_a.distance_to(nxt.endpoint_b) <= 28.0
                || lk.endpoint_b.distance_to(nxt.endpoint_a) <= 28.0
                || lk.endpoint_b.distance_to(nxt.endpoint_b) <= 28.0
                || lk.instance_a == nxt.instance_a
                || lk.instance_a == nxt.instance_b
                || lk.instance_b == nxt.instance_a
                || lk.instance_b == nxt.instance_b;
            if touches {
                visited[nxt_idx] = true;
                q.push_back(nxt_idx);
            }
        }
    }
    false
}

/// Pure communication-system latency for G-field command delivery/revocation.
/// Strictly zero LUT obfuscation on the command dispatch path!
pub fn compute_directive_comm_delay_ticks(
    world: &WorldState,
    derived: &DerivedState,
    hq_unit_id: Option<u32>,
    target_unit_id: u32,
) -> u64 {
    if !world.ruleset.enforce_command_radius {
        return 0;
    }
    if hq_unit_id == Some(target_unit_id) {
        return 0;
    }
    let Some(unit) = world.units.get(&target_unit_id).filter(|u| u.alive) else {
        return 0;
    };
    let hq_opt = hq_unit_id
        .and_then(|hid| world.units.get(&hid).filter(|h| h.alive))
        .or_else(|| {
            unit.platoon_id
                .and_then(|pid| world.platoons.get(&pid.0))
                .and_then(|p| p.hq_unit)
                .and_then(|hid| world.units.get(&hid.0).filter(|h| h.alive))
        });
    let Some(hq) = hq_opt else {
        return 0;
    };
    let dist_m = hq.pos.distance_to(unit.pos);
    if dist_m <= 130.0 {
        return 0;
    }
    if has_wired_cable_connection(world, hq.pos, unit.pos) {
        return 0;
    }
    let t_diff = derived.unit_radio_t_diff.get(&target_unit_id).copied().unwrap_or(1.0);
    if t_diff >= 0.70 {
        1
    } else if t_diff >= 0.35 {
        2
    } else if t_diff > 0.08 {
        3
    } else {
        // Runner fallback under severe Deygout blackout
        ((dist_m / (3.2 * 16.0)).ceil() as u64).clamp(2, 32)
    }
}

pub fn validate_promoted_commands(
    commands: &[PromotedCommandGraphic],
    geom: &GridGeometry,
) -> Result<(), String> {
    for c in commands {
        for p in &c.points {
            geom.world_to_cell(*p)
                .map_err(|e| format!("promotedCommand '{}' point out of bounds: {e}", c.id))?;
        }
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
pub fn build_active_directive_for_unit(
    cmd: &PromotedCommandGraphic,
    team: Team,
    uid: u32,
    slot_index: usize,
    slot_count: usize,
    activated_tick: u64,
    epoch_seconds: u64,
    fallback_start_tick: u64,
) -> ActiveGDirective {
    let sched = cmd.unit_schedules.as_ref().and_then(|m| m.get(&uid));
    let start_tick = sched
        .map(|s| clock_sec_to_tick(epoch_seconds, s.start_sec))
        .or_else(|| parse_clock_seconds(&cmd.start_time_text).map(|s| clock_sec_to_tick(epoch_seconds, s)))
        .unwrap_or(fallback_start_tick);

    let end_tick = if cmd.directive_kind == CommandDirectiveKind::Fire && cmd.weapon_class != Some(WeaponClass::Heavy) {
        sched
            .and_then(|s| s.end_sec.map(|es| clock_sec_to_tick(epoch_seconds, es)))
            .or_else(|| parse_clock_seconds(&cmd.end_time_text).map(|es| clock_sec_to_tick(epoch_seconds, es)))
            .map(|t| t.max(start_tick.saturating_add(1)))
    } else {
        None
    };

    let heavy_rounds_remaining = if cmd.directive_kind == CommandDirectiveKind::Fire
        && cmd.weapon_class == Some(WeaponClass::Heavy)
    {
        Some(cmd.heavy_fire_rounds.unwrap_or(3).max(1))
    } else {
        None
    };

    ActiveGDirective {
        command_id: cmd.id.clone(),
        source_table: cmd.target_table,
        team,
        unit_id: uid,
        slot_index,
        slot_count: slot_count.max(1),
        geometry_kind: cmd.geometry_kind,
        points: cmd.points.clone(),
        cable_instance_ids: cmd.cable_instance_ids.clone(),
        front_side: if cmd.front_side == Some(-1) { -1 } else { 1 },
        directive_kind: cmd.directive_kind,
        build_instance_template: cmd.build_instance_template,
        weapon_class: cmd.weapon_class,
        heavy_rounds_remaining,
        doctrine: cmd.doctrine.clone(),
        activated_tick: activated_tick.max(start_tick),
        end_tick,
        cable_stage: 0,
        work_progress_sec: 0.0,
    }
}
