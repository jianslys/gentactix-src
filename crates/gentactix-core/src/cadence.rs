//! Unified Millisecond Cadence Schedule (`节奏表`) Engine.
//!
//! Governs:
//! 1. Physical action gates for individual soldiers (3 interrupt tiers, 4-region injury scaling,
//!    emergency hit-the-dirt truncation, cross-tick transition carryover).
//! 2. Plan-B Vehicle Engine & Transmission Powertrain:
//!    - Standard 2nd-order damped engine flywheel RPM response (`rpm'' + 2*zeta*wn*rpm' + wn^2*(rpm - rpm_target) = 0`)
//!    - Full-load engine torque curve `tau(rpm, throttle)` (Maybach HL 120 TRM baseline)
//!    - 23.5t Newtonian longitudinal dynamics (`M * dv/dt = F_drive - F_roll - F_grade - F_aero`)
//!    - Speed-window & hull-heading gear shift gates (no instant F<->R kiting, no high-speed pivot snap)
//! 3. Reactive encounter LOS contact -> commander reaction -> physical turret slew -> exact `t_fire_ms`.
//!
//! Iron rules:
//! - Lock cadence within the current 16s tick; carry ONLY physical intermediate state across ticks.
//! - Bit-exact determinism: pure arithmetic, zero wall-clock randomness, zero `HashMap`.

use crate::clock::los_combat::check_los;
use crate::damage_model::{BodyPartKind, BodyRegionState, VehicleDamageState, VehicleSubsystemKind};
use crate::math_ops::{LifeChannel, SchmidtPostureState, WorldPos};
use crate::state::SoldierOrder;
use crate::terrain::TerrainGrid;
use crate::types::MoveStance;
use serde::{Deserialize, Serialize};

/// Authoritative 16-second tick window in milliseconds.
pub const TICK_WINDOW_MS: u32 = 16_000;

/// Three-tier action interruptibility contract.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "tier", rename_all = "snake_case")]
pub enum InterruptTier {
    /// Mid-motion inertia / gear shift / ignition / collapse: cannot be snapped out of mid-phase.
    HardLocked,
    /// Requires stow/abort cleanup cost (e.g. bipod stow, medical kit, vehicle repair) before dropping.
    CleanupCost { abort_ms: u32 },
    /// Freely interruptible without penalty (idle, sentry scan, slow walk, steady cruise).
    #[default]
    Free,
}

/// Unified physical cadence phase tag emitted onto `ParticleTrackNode.cadence_segments`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CadencePhase {
    // Soldier physical phases
    Stand,
    Crouch,
    Prone,
    Supine,
    TransitionPose,
    StowWeapon,
    DeployWeapon,
    Move,
    EmergencyDrop,
    Operate,
    // Vehicle powertrain & gunnery phases
    EngineOff,
    Ignition,
    Idle,
    ShiftingGear,
    Accelerating,
    Cruising,
    Braking,
    Turning,
    TurretSlew,
    Firing,
}

/// Single millisecond-accurate cadence segment inside `[0, 16_000]`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CadenceSegment {
    pub start_ms: u32,
    pub end_ms: u32,
    pub phase: CadencePhase,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose_from: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pose_to: Option<String>,
    #[serde(default)]
    pub speed_mps: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gear: Option<i8>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turret_deg_start: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turret_deg_end: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hull_deg_start: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hull_deg_end: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rpm_start: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rpm_end: Option<f32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub throttle: Option<f32>,
    #[serde(default)]
    pub interrupt_tier: InterruptTier,
}

impl CadenceSegment {
    pub fn duration_ms(&self) -> u32 {
        self.end_ms.saturating_sub(self.start_ms)
    }

    fn soldier(
        start_ms: u32,
        end_ms: u32,
        phase: CadencePhase,
        pose_from: &str,
        pose_to: &str,
        speed_mps: f32,
        interrupt_tier: InterruptTier,
    ) -> Self {
        Self {
            start_ms,
            end_ms,
            phase,
            pose_from: Some(pose_from.into()),
            pose_to: Some(pose_to.into()),
            speed_mps,
            gear: None,
            turret_deg_start: None,
            turret_deg_end: None,
            hull_deg_start: None,
            hull_deg_end: None,
            rpm_start: None,
            rpm_end: None,
            throttle: None,
            interrupt_tier,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn vehicle(
        start_ms: u32,
        end_ms: u32,
        phase: CadencePhase,
        speed_mps: f32,
        gear: i8,
        rpm_start: f32,
        rpm_end: f32,
        throttle: f32,
        hull_deg_start: f32,
        hull_deg_end: f32,
        interrupt_tier: InterruptTier,
    ) -> Self {
        Self {
            start_ms,
            end_ms,
            phase,
            pose_from: None,
            pose_to: None,
            speed_mps,
            gear: Some(gear),
            turret_deg_start: None,
            turret_deg_end: None,
            hull_deg_start: Some((hull_deg_start * 10.0).round() / 10.0),
            hull_deg_end: Some((hull_deg_end * 10.0).round() / 10.0),
            rpm_start: Some(rpm_start.round()),
            rpm_end: Some(rpm_end.round()),
            throttle: Some((throttle * 100.0).round() / 100.0),
            interrupt_tier,
        }
    }
}

// ============================================================================
// Soldier Action-Gate Cadence
// ============================================================================

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SoldierStance {
    #[default]
    Stand,
    Crouch,
    Prone,
    Supine,
}

impl SoldierStance {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stand => "stand",
            Self::Crouch => "crouch",
            Self::Prone => "prone",
            Self::Supine => "supine",
        }
    }

    pub fn to_phase(self) -> CadencePhase {
        match self {
            Self::Stand => CadencePhase::Stand,
            Self::Crouch => CadencePhase::Crouch,
            Self::Prone => CadencePhase::Prone,
            Self::Supine => CadencePhase::Supine,
        }
    }

    pub fn speed_cap_mult(self) -> f32 {
        match self {
            Self::Stand => 1.0,
            Self::Crouch => 0.68,
            Self::Prone => 0.38,
            Self::Supine => 0.0,
        }
    }
}

/// Persistent cross-tick physical action-gate state stored on `SoldierInstance`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SoldierCadenceState {
    #[serde(default)]
    pub stance: SoldierStance,
    #[serde(default = "default_true")]
    pub weapon_deployed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_target_stance: Option<SoldierStance>,
    #[serde(default)]
    pub pending_remaining_ms: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_phase: Option<CadencePhase>,
    #[serde(default)]
    pub last_suppression: f32,
}

fn default_true() -> bool {
    true
}

impl Default for SoldierCadenceState {
    fn default() -> Self {
        Self {
            stance: SoldierStance::Stand,
            weapon_deployed: true,
            pending_target_stance: None,
            pending_remaining_ms: 0,
            pending_phase: None,
            last_suppression: 0.0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct SoldierCadenceInput<'a> {
    pub alive: bool,
    pub posture: SchmidtPostureState,
    pub suppression: f32,
    pub regions: &'a [BodyRegionState; 4],
    pub load_kg: f32,
    pub weapon_id: &'a str,
    pub order: &'a SoldierOrder,
    pub wants_move: bool,
    pub move_stance: MoveStance,
    pub base_move_speed_mps: f32,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SoldierCadencePlan {
    pub segments: Vec<CadenceSegment>,
    pub move_start_ms: u32,
    pub move_duration_ms: u32,
    pub effective_move_speed_mps: f32,
    pub sprint_locked: bool,
    pub emergency_dropped: bool,
}

#[inline]
fn round_ms(v: f32) -> u32 {
    v.clamp(0.0, 60_000.0).round() as u32
}

#[inline]
fn is_heavy_bipod_weapon(weapon_id: &str) -> bool {
    let w = weapon_id.to_ascii_lowercase();
    w.contains("mg42")
        || w.contains("mg34")
        || w.contains("dp28")
        || w.contains("maxim")
        || w.contains("mortar")
}

#[inline]
fn step_stance_toward(cur: SoldierStance, goal: SoldierStance) -> Option<(SoldierStance, u32)> {
    if cur == goal {
        return None;
    }
    match (cur, goal) {
        (SoldierStance::Supine, _) => Some((SoldierStance::Prone, 1_100)),
        (_, SoldierStance::Supine) => Some((SoldierStance::Supine, 500)),
        (SoldierStance::Prone, SoldierStance::Crouch | SoldierStance::Stand) => {
            Some((SoldierStance::Crouch, 950))
        }
        (SoldierStance::Crouch, SoldierStance::Stand) => Some((SoldierStance::Stand, 700)),
        (SoldierStance::Stand, SoldierStance::Crouch | SoldierStance::Prone) => {
            Some((SoldierStance::Crouch, 550))
        }
        (SoldierStance::Crouch, SoldierStance::Prone) => Some((SoldierStance::Prone, 750)),
        _ => None,
    }
}

pub fn plan_soldier_tick_cadence(
    state: &mut SoldierCadenceState,
    input: &SoldierCadenceInput<'_>,
) -> SoldierCadencePlan {
    let mut segments: Vec<CadenceSegment> = Vec::with_capacity(6);
    if !input.alive {
        state.stance = SoldierStance::Supine;
        state.pending_target_stance = None;
        state.pending_remaining_ms = 0;
        state.pending_phase = None;
        segments.push(CadenceSegment::soldier(
            0,
            TICK_WINDOW_MS,
            CadencePhase::Supine,
            "supine",
            "supine",
            0.0,
            InterruptTier::HardLocked,
        ));
        return SoldierCadencePlan {
            segments,
            move_start_ms: TICK_WINDOW_MS,
            move_duration_ms: 0,
            effective_move_speed_mps: 0.0,
            sprint_locked: true,
            emergency_dropped: false,
        };
    }

    let upper_int = input.regions[BodyPartKind::UpperLimbs as usize]
        .integrity
        .clamp(0.0, 1.0);
    let lower_int = input.regions[BodyPartKind::LowerLimbs as usize]
        .integrity
        .clamp(0.0, 1.0);

    let sprint_locked = lower_int < 0.45;
    let lower_time_mult = if lower_int < 0.45 {
        1.0 + (0.45 - lower_int) * 1.8
    } else if lower_int < 0.80 {
        1.0 + (0.80 - lower_int) * 0.5
    } else {
        1.0
    };
    let upper_time_mult = if upper_int < 0.45 {
        1.0 + (0.45 - upper_int) * 2.0
    } else if upper_int < 0.80 {
        1.0 + (0.80 - upper_int) * 0.6
    } else {
        1.0
    };
    let load_time_mult = 1.0 + (input.load_kg - 12.0).max(0.0) * 0.025;

    let supp_spike = (input.suppression - state.last_suppression).max(0.0);
    let emergency_trigger = (input.suppression >= 0.72 || supp_spike >= 0.35)
        && state.stance != SoldierStance::Prone
        && state.stance != SoldierStance::Supine;
    state.last_suppression = input.suppression;

    let mut cursor_ms: u32 = 0;

    if emergency_trigger {
        let cleanup_ms = if matches!(
            input.order,
            SoldierOrder::MaintainVehicle { .. }
                | SoldierOrder::PeerInteract { .. }
                | SoldierOrder::CollaborativePipeline { .. }
        ) || (state.weapon_deployed && is_heavy_bipod_weapon(input.weapon_id))
        {
            round_ms(260.0 * upper_time_mult)
        } else {
            0
        };
        if cleanup_ms > 0 {
            let end = (cursor_ms + cleanup_ms).min(TICK_WINDOW_MS);
            let s_str = state.stance.as_str();
            segments.push(CadenceSegment::soldier(
                cursor_ms,
                end,
                CadencePhase::StowWeapon,
                s_str,
                s_str,
                0.0,
                InterruptTier::CleanupCost { abort_ms: cleanup_ms },
            ));
            cursor_ms = end;
            state.weapon_deployed = false;
        }
        let drop_ms = round_ms(450.0 * lower_time_mult);
        let drop_end = (cursor_ms + drop_ms).min(TICK_WINDOW_MS);
        let from_str = state.stance.as_str();
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            drop_end,
            CadencePhase::EmergencyDrop,
            from_str,
            "prone",
            0.0,
            InterruptTier::HardLocked,
        ));
        cursor_ms = drop_end;
        state.stance = SoldierStance::Prone;
        state.pending_target_stance = None;
        state.pending_remaining_ms = 0;
        state.pending_phase = None;

        if cursor_ms < TICK_WINDOW_MS {
            let hug = input.suppression >= 0.80;
            segments.push(CadenceSegment::soldier(
                cursor_ms,
                TICK_WINDOW_MS,
                if hug {
                    CadencePhase::Operate
                } else {
                    CadencePhase::Prone
                },
                "prone",
                if hug { "hug_head" } else { "prone" },
                0.0,
                InterruptTier::Free,
            ));
        }
        return SoldierCadencePlan {
            segments,
            move_start_ms: TICK_WINDOW_MS,
            move_duration_ms: 0,
            effective_move_speed_mps: 0.0,
            sprint_locked,
            emergency_dropped: true,
        };
    }

    if state.pending_remaining_ms > 0 {
        let take = state.pending_remaining_ms.min(TICK_WINDOW_MS - cursor_ms);
        let end = cursor_ms + take;
        let target_stance = state.pending_target_stance.unwrap_or(state.stance);
        let phase = state.pending_phase.unwrap_or(CadencePhase::TransitionPose);
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            end,
            phase,
            state.stance.as_str(),
            target_stance.as_str(),
            0.0,
            InterruptTier::HardLocked,
        ));
        cursor_ms = end;
        state.pending_remaining_ms = state.pending_remaining_ms.saturating_sub(take);
        if state.pending_remaining_ms == 0 {
            if phase == CadencePhase::StowWeapon {
                state.weapon_deployed = false;
            } else if phase == CadencePhase::DeployWeapon {
                state.weapon_deployed = true;
            } else {
                state.stance = target_stance;
            }
            state.pending_target_stance = None;
            state.pending_phase = None;
        } else {
            return SoldierCadencePlan {
                segments,
                move_start_ms: TICK_WINDOW_MS,
                move_duration_ms: 0,
                effective_move_speed_mps: 0.0,
                sprint_locked,
                emergency_dropped: false,
            };
        }
    }

    let goal_stance = if input.posture == SchmidtPostureState::Prone {
        SoldierStance::Prone
    } else if input.posture == SchmidtPostureState::Pinned {
        SoldierStance::Crouch
    } else if input.wants_move {
        match input.move_stance {
            MoveStance::Fast if !sprint_locked => SoldierStance::Stand,
            MoveStance::Cautious => SoldierStance::Crouch,
            _ => SoldierStance::Stand,
        }
    } else {
        match input.order {
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Sleep,
                ..
            } => SoldierStance::Prone,
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Sentry,
                ..
            } => SoldierStance::Stand,
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Food | LifeChannel::Medic | LifeChannel::Latrine | LifeChannel::Work,
                ..
            }
            | SoldierOrder::MaintainVehicle { .. }
            | SoldierOrder::PeerInteract { .. }
            | SoldierOrder::CollaborativePipeline { .. } => SoldierStance::Crouch,
            _ => {
                if state.stance == SoldierStance::Supine {
                    SoldierStance::Prone
                } else {
                    state.stance
                }
            }
        }
    };

    let needs_stow = input.wants_move
        && state.weapon_deployed
        && (state.stance == SoldierStance::Prone || is_heavy_bipod_weapon(input.weapon_id));
    if needs_stow && cursor_ms < TICK_WINDOW_MS {
        let base_stow = if is_heavy_bipod_weapon(input.weapon_id) {
            1_350.0
        } else {
            650.0
        };
        let dur = round_ms(base_stow * upper_time_mult);
        let take = dur.min(TICK_WINDOW_MS - cursor_ms);
        let s_str = state.stance.as_str();
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            cursor_ms + take,
            CadencePhase::StowWeapon,
            s_str,
            s_str,
            0.0,
            InterruptTier::CleanupCost { abort_ms: 250 },
        ));
        cursor_ms += take;
        if take < dur {
            state.pending_remaining_ms = dur - take;
            state.pending_target_stance = Some(state.stance);
            state.pending_phase = Some(CadencePhase::StowWeapon);
            return SoldierCadencePlan {
                segments,
                move_start_ms: TICK_WINDOW_MS,
                move_duration_ms: 0,
                effective_move_speed_mps: 0.0,
                sprint_locked,
                emergency_dropped: false,
            };
        }
        state.weapon_deployed = false;
    }

    while cursor_ms < TICK_WINDOW_MS {
        let Some((next_stance, base_ms)) = step_stance_toward(state.stance, goal_stance) else {
            break;
        };
        let dur = round_ms((base_ms as f32) * lower_time_mult * load_time_mult);
        let take = dur.min(TICK_WINDOW_MS - cursor_ms);
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            cursor_ms + take,
            CadencePhase::TransitionPose,
            state.stance.as_str(),
            next_stance.as_str(),
            0.0,
            InterruptTier::HardLocked,
        ));
        cursor_ms += take;
        if take < dur {
            state.pending_remaining_ms = dur - take;
            state.pending_target_stance = Some(next_stance);
            state.pending_phase = Some(CadencePhase::TransitionPose);
            return SoldierCadencePlan {
                segments,
                move_start_ms: TICK_WINDOW_MS,
                move_duration_ms: 0,
                effective_move_speed_mps: 0.0,
                sprint_locked,
                emergency_dropped: false,
            };
        }
        state.stance = next_stance;
    }

    if input.wants_move && cursor_ms < TICK_WINDOW_MS {
        let stance_cap = state.stance.speed_cap_mult();
        let injury_sprint_cap = if sprint_locked && input.move_stance == MoveStance::Fast {
            0.70
        } else {
            1.0
        };
        let eff_speed = (input.base_move_speed_mps * stance_cap * injury_sprint_cap).max(0.0);
        let move_start_ms = cursor_ms;
        let move_duration_ms = TICK_WINDOW_MS.saturating_sub(cursor_ms);
        let s_str = state.stance.as_str();
        let slung_sprint = state.stance == SoldierStance::Stand
            && matches!(input.order, SoldierOrder::CourierRun { .. })
            && !is_heavy_bipod_weapon(input.weapon_id);
        let move_pose_to = if slung_sprint { "stand_slung" } else { s_str };
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            TICK_WINDOW_MS,
            CadencePhase::Move,
            s_str,
            move_pose_to,
            eff_speed,
            InterruptTier::Free,
        ));
        return SoldierCadencePlan {
            segments,
            move_start_ms,
            move_duration_ms,
            effective_move_speed_mps: eff_speed,
            sprint_locked,
            emergency_dropped: false,
        };
    }

    if !input.wants_move
        && !state.weapon_deployed
        && cursor_ms < TICK_WINDOW_MS
        && matches!(input.order, SoldierOrder::Idle | SoldierOrder::AttackPos { .. })
    {
        let base_dep = if is_heavy_bipod_weapon(input.weapon_id) {
            1_400.0
        } else {
            550.0
        };
        let dur = round_ms(base_dep * upper_time_mult);
        let take = dur.min(TICK_WINDOW_MS - cursor_ms);
        let s_str = state.stance.as_str();
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            cursor_ms + take,
            CadencePhase::DeployWeapon,
            s_str,
            s_str,
            0.0,
            InterruptTier::CleanupCost { abort_ms: 200 },
        ));
        cursor_ms += take;
        if take < dur {
            state.pending_remaining_ms = dur - take;
            state.pending_target_stance = Some(state.stance);
            state.pending_phase = Some(CadencePhase::DeployWeapon);
        } else {
            state.weapon_deployed = true;
        }
    }

    // Option A: Standing non-ADS firing gate (240ms raise_weapon before aiming/firing)
    if !input.wants_move
        && state.stance == SoldierStance::Stand
        && state.weapon_deployed
        && cursor_ms < TICK_WINDOW_MS
        && matches!(input.order, SoldierOrder::AttackPos { .. })
    {
        let raise_dur = round_ms(240.0 * upper_time_mult);
        let take = raise_dur.min(TICK_WINDOW_MS - cursor_ms);
        if take > 0 {
            segments.push(CadenceSegment::soldier(
                cursor_ms,
                cursor_ms + take,
                CadencePhase::DeployWeapon,
                "stand",
                "raise_weapon",
                0.0,
                InterruptTier::CleanupCost { abort_ms: 120 },
            ));
            cursor_ms += take;
        }
    }

    if cursor_ms < TICK_WINDOW_MS {
        let s_str = state.stance.as_str();
        let (phase, pose_from, pose_to, tier) = match input.order {
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Food,
                ..
            } => (
                CadencePhase::Operate,
                "squat",
                "eat",
                InterruptTier::CleanupCost { abort_ms: 260 },
            ),
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Medic,
                ..
            }
            | SoldierOrder::PeerInteract { .. } => (
                CadencePhase::Operate,
                "crouch",
                "bandage",
                InterruptTier::CleanupCost { abort_ms: 300 },
            ),
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Sentry,
                ..
            } => (
                CadencePhase::Operate,
                "stand",
                "recon",
                InterruptTier::Free,
            ),
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Latrine,
                ..
            } => (
                CadencePhase::Crouch,
                "squat",
                "squat",
                InterruptTier::CleanupCost { abort_ms: 300 },
            ),
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Work,
                ..
            }
            | SoldierOrder::MaintainVehicle { .. }
            | SoldierOrder::CollaborativePipeline { .. } => (
                CadencePhase::Operate,
                s_str,
                "bandage",
                InterruptTier::CleanupCost { abort_ms: 300 },
            ),
            SoldierOrder::AttackPos { .. } => (
                state.stance.to_phase(),
                s_str,
                if state.stance == SoldierStance::Stand {
                    "stand_aim"
                } else {
                    s_str
                },
                InterruptTier::Free,
            ),
            _ if input.suppression >= 0.80 => (
                CadencePhase::Operate,
                s_str,
                "hug_head",
                InterruptTier::Free,
            ),
            _ => (state.stance.to_phase(), s_str, s_str, InterruptTier::Free),
        };
        segments.push(CadenceSegment::soldier(
            cursor_ms,
            TICK_WINDOW_MS,
            phase,
            pose_from,
            pose_to,
            0.0,
            tier,
        ));
    }

    SoldierCadencePlan {
        segments,
        move_start_ms: TICK_WINDOW_MS,
        move_duration_ms: 0,
        effective_move_speed_mps: 0.0,
        sprint_locked,
        emergency_dropped: false,
    }
}

/// Deterministic 50ms-substep 2D inertial infantry integrator ported from Soldier Lab (`soldier_physics.js`).
/// Emits synchronized 200ms `(ms, [x, y])` keyframes:
/// - Holds strictly stationary during action-gate delay `[0..move_start_ms]` (stow/transition/deploy);
/// - Applies realistic human acceleration (`7.2 m/s^2`) & sharp-cut braking (`11.5 m/s^2`) along waypoints;
/// - Guarantees exact landing on `end` at `end_ms` with zero lateral teleport.
#[allow(clippy::too_many_arguments)]
pub fn integrate_soldier_motion_keyframes(
    start: WorldPos,
    mid_waypoints: &[WorldPos],
    end: WorldPos,
    eff_speed_mps: f32,
    move_start_ms: u32,
    end_ms: u32,
    accel_mps2: f32,
    brake_mps2: f32,
) -> Vec<(u32, [f32; 2])> {
    let mut pts: Vec<WorldPos> = Vec::with_capacity(mid_waypoints.len() + 2);
    pts.push(start);
    for &wp in mid_waypoints {
        if pts.last().is_some_and(|p| p.distance_to(wp) > 0.25) && wp.distance_to(end) > 0.25 {
            pts.push(wp);
        }
    }
    if pts.last().is_some_and(|p| p.distance_to(end) > 0.05) {
        pts.push(end);
    }
    if pts.len() <= 1 || eff_speed_mps <= 0.01 || move_start_ms >= end_ms {
        let p0 = [start.x, start.y];
        return vec![(0, p0), (end_ms, p0)];
    }

    let mut cum: Vec<f32> = Vec::with_capacity(pts.len());
    cum.push(0.0);
    for w in pts.windows(2) {
        cum.push(*cum.last().unwrap_or(&0.0) + w[0].distance_to(w[1]));
    }
    let total_dist = *cum.last().unwrap_or(&0.0);
    if total_dist <= 1e-3 {
        let p0 = [start.x, start.y];
        return vec![(0, p0), (end_ms, p0)];
    }

    let sample_path = |s: f32| -> [f32; 2] {
        let sc = s.clamp(0.0, total_dist);
        for i in 0..pts.len() - 1 {
            let s0 = cum[i];
            let s1 = cum[i + 1];
            if sc <= s1 + 1e-4 || i + 2 == pts.len() {
                let f = ((sc - s0) / (s1 - s0).max(1e-5)).clamp(0.0, 1.0);
                return [
                    pts[i].x + (pts[i + 1].x - pts[i].x) * f,
                    pts[i].y + (pts[i + 1].y - pts[i].y) * f,
                ];
            }
        }
        [end.x, end.y]
    };

    let move_ms = end_ms.saturating_sub(move_start_ms).max(1);
    let move_sec = (move_ms as f32) / 1000.0;
    // Scale cruise cap slightly so trapezoidal ramp (accel + brake) still completes total_dist cleanly within move_sec
    let cruise_spd = (total_dist / move_sec).max(eff_speed_mps).min(eff_speed_mps * 1.12);
    let acc = accel_mps2.max(1.0);
    let brk = brake_mps2.max(1.5);

    let mut out: Vec<(u32, [f32; 2])> = Vec::with_capacity((end_ms / 200) as usize + 4);
    out.push((0, [start.x, start.y]));
    if move_start_ms > 0 {
        out.push((move_start_ms, [start.x, start.y]));
    }

    let mut s = 0.0f32;
    let mut v = 0.0f32;
    let step_ms: u32 = 50;
    let dt = (step_ms as f32) / 1000.0;
    let mut t_ms = move_start_ms;
    let mut next_emit_ms = move_start_ms + 200;

    while t_ms < end_ms {
        let dt_ms = step_ms.min(end_ms - t_ms);
        let dt_s = if dt_ms == step_ms { dt } else { (dt_ms as f32) / 1000.0 };
        let rem_dist = (total_dist - s).max(0.0);
        let rem_sec = ((end_ms - t_ms) as f32 / 1000.0).max(0.05);
        // Stopping distance for smooth braking arrival at destination
        let stop_dist = (v * v) / (2.0 * brk);
        let target_v = if rem_dist <= 0.02 {
            0.0
        } else if rem_dist <= stop_dist + 0.15 {
            (2.0 * brk * rem_dist).sqrt().min(cruise_spd)
        } else {
            (rem_dist / rem_sec).max(cruise_spd * 0.92).min(cruise_spd)
        };

        let dv = target_v - v;
        let max_dv = if dv >= 0.0 { acc * dt_s } else { brk * dt_s };
        if dv.abs() <= max_dv {
            v = target_v;
        } else {
            v += dv.signum() * max_dv;
        }
        s = (s + v * dt_s).min(total_dist);
        t_ms += dt_ms;

        if t_ms >= next_emit_ms && t_ms < end_ms {
            out.push((t_ms, sample_path(s)));
            next_emit_ms += 200;
        }
    }

    if out.last().map(|&(m, _)| m) != Some(end_ms) {
        out.push((end_ms, [end.x, end.y]));
    } else if let Some(last) = out.last_mut() {
        last.1 = [end.x, end.y];
    }
    out
}

// ============================================================================
// Plan-B Vehicle Engine + Transmission Powertrain Cadence
// ============================================================================

/// Default Pz.Kpfw. IV Ausf. G internal fuel capacity in liters.
pub const DEFAULT_VEHICLE_FUEL_CAPACITY_L: f32 = 470.0;

/// Steering transmission architecture gate.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SteeringKind {
    /// Clutch-and-brake / single-differential (e.g. Pz.IV G, T-34, Sherman):
    /// NO neutral pivot! Turning requires forward/reverse velocity along an arc (`R >= min_turn_radius_m`).
    ClutchBrake { min_turn_radius_m: f32 },
    /// Dual-differential / regenerative steering (e.g. Tiger I, modern MBTs): permits 0-speed neutral pivot.
    DualDifferential,
}

/// Physical powertrain specification (Plan B: torque curve + gear total ratios + vehicle mass + steering gate).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct VehicleDrivetrainSpec {
    pub mass_kg: f32,
    pub idle_rpm: f32,
    pub peak_torque_rpm: f32,
    pub redline_rpm: f32,
    pub peak_torque_nm: f32,
    pub sprocket_radius_m: f32,
    pub drivetrain_eff: f32,
    /// Total reduction ratios `|i_g| * i_final` for `[R, G1, G2, G3, G4, G5, G6]`.
    pub total_ratios: [f32; 7],
    pub brake_force_n: f32,
    /// Natural frequency (rad/s) & damping ratio for 2nd-order engine flywheel RPM response.
    pub rpm_omega_n: f32,
    pub rpm_zeta: f32,
    pub steering: SteeringKind,
}

impl VehicleDrivetrainSpec {
    /// Pz.Kpfw. IV Ausf. G · Maybach HL 120 TRM (11.87L V12, 300 PS @ 3000 RPM) + SSG 76 (6F/1R), 23.5 t, Clutch-Brake steering.
    pub const fn pz4_ausf_g() -> Self {
        Self {
            mass_kg: 23_500.0,
            idle_rpm: 750.0,
            peak_torque_rpm: 2_100.0,
            redline_rpm: 3_000.0,
            peak_torque_nm: 780.0,
            sprocket_radius_m: 0.38,
            drivetrain_eff: 0.82,
            // [R, G1, G2, G3, G4, G5, G6] total reduction (gearbox * final drive)
            total_ratios: [52.0, 50.0, 32.0, 22.0, 16.0, 12.8, 10.75],
            brake_force_n: 122_000.0,
            rpm_omega_n: 7.5,
            rpm_zeta: 0.88,
            // Pz.IV G has single-side clutch-brake steering (NO dual-flow neutral pivot); R_min = 1.20m (halfTrackWidth)
            steering: SteeringKind::ClutchBrake {
                min_turn_radius_m: 1.20,
            },
        }
    }

    #[inline]
    pub fn total_ratio_for_gear(&self, gear: i8) -> f32 {
        match gear {
            -1 => self.total_ratios[0],
            1 => self.total_ratios[1],
            2 => self.total_ratios[2],
            3 => self.total_ratios[3],
            4 => self.total_ratios[4],
            5 => self.total_ratios[5],
            6 => self.total_ratios[6],
            _ => 0.0,
        }
    }

    /// Full-throttle engine torque curve `tau_full(rpm)` in N*m.
    #[inline]
    pub fn full_load_torque_nm(&self, rpm: f32) -> f32 {
        let r = rpm.clamp(self.idle_rpm * 0.6, self.redline_rpm * 1.05);
        let norm = (r - self.peak_torque_rpm) / (self.peak_torque_rpm - self.idle_rpm).max(1.0);
        let curve = (1.0 - 0.34 * norm * norm).clamp(0.58, 1.0);
        self.peak_torque_nm * curve
    }

    /// Wheel-coupled engine RPM at longitudinal speed `|v|` in gear `g`.
    #[inline]
    pub fn wheel_coupled_rpm(&self, abs_speed_mps: f32, gear: i8) -> f32 {
        let ratio = self.total_ratio_for_gear(gear);
        if ratio <= 0.0 {
            return self.idle_rpm;
        }
        (abs_speed_mps * ratio / self.sprocket_radius_m) * (60.0 / std::f32::consts::TAU)
    }

    /// Physical speed `[v_min, v_max]` synchronization window for gear `g` (m/s, unsigned magnitude).
    #[inline]
    pub fn gear_speed_window_mps(&self, gear: i8) -> (f32, f32) {
        let ratio = self.total_ratio_for_gear(gear);
        if ratio <= 0.0 {
            return (0.0, 0.0);
        }
        let mps_per_rpm = (std::f32::consts::TAU * self.sprocket_radius_m) / (60.0 * ratio);
        let v_max = self.redline_rpm * mps_per_rpm;
        let v_min = if gear == 1 || gear == -1 {
            0.0
        } else {
            (self.idle_rpm * 1.15) * mps_per_rpm
        };
        (v_min, v_max)
    }
}

/// Persistent cross-tick vehicle powertrain state stored on `UnitRecord`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct VehiclePowertrainState {
    #[serde(default)]
    pub engine_running: bool,
    /// `-1` = Reverse (R), `0` = Neutral (N), `1..=6` = Forward gears.
    #[serde(default)]
    pub gear: i8,
    #[serde(default)]
    pub shift_cooldown_ms: u32,
    /// Signed longitudinal speed in m/s (`> 0` forward, `< 0` reverse).
    #[serde(default)]
    pub speed_mps: f32,
    #[serde(default)]
    pub yaw_rate_deg_s: f32,
    /// Current engine flywheel speed (RPM), driven by 2nd-order damped ODE.
    #[serde(default)]
    pub rpm: f32,
    /// First derivative `d(rpm)/dt` (RPM/s) for 2nd-order continuity across ticks.
    #[serde(default)]
    pub rpm_dot: f32,
    #[serde(default)]
    pub throttle: f32,
    #[serde(default = "default_fuel_liters")]
    pub fuel_liters: f32,
    #[serde(default = "default_fuel_liters")]
    pub fuel_capacity_liters: f32,
    #[serde(default)]
    pub turret_facing_deg: f32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub turret_target_deg: Option<f32>,
    /// 3rd-order steering cascade persistence across ticks (driver lever -> brake band -> Iz torque).
    #[serde(default)]
    pub lever_l: f32,
    #[serde(default)]
    pub lever_r: f32,
    #[serde(default)]
    pub steer_l: f32,
    #[serde(default)]
    pub steer_r: f32,
    #[serde(default)]
    pub steer_torque_nm: f32,
    #[serde(default)]
    pub auto_rev_latched: bool,
}

fn default_fuel_liters() -> f32 {
    DEFAULT_VEHICLE_FUEL_CAPACITY_L
}

impl Default for VehiclePowertrainState {
    fn default() -> Self {
        Self::new_with_facing(0.0, DEFAULT_VEHICLE_FUEL_CAPACITY_L)
    }
}

impl VehiclePowertrainState {
    pub fn new_with_facing(facing_deg: f32, fuel_capacity_liters: f32) -> Self {
        let cap = fuel_capacity_liters.max(10.0);
        Self {
            engine_running: false,
            gear: 0,
            shift_cooldown_ms: 0,
            speed_mps: 0.0,
            yaw_rate_deg_s: 0.0,
            rpm: 0.0,
            rpm_dot: 0.0,
            throttle: 0.0,
            fuel_liters: cap,
            fuel_capacity_liters: cap,
            turret_facing_deg: normalize_deg(facing_deg),
            turret_target_deg: None,
            lever_l: 0.0,
            lever_r: 0.0,
            steer_l: 0.0,
            steer_r: 0.0,
            steer_torque_nm: 0.0,
            auto_rev_latched: false,
        }
    }

    pub fn fuel_ratio(&self) -> f32 {
        (self.fuel_liters / self.fuel_capacity_liters.max(1.0)).clamp(0.0, 1.0)
    }
}

#[derive(Debug, Clone)]
pub struct VehicleCadenceInput<'a> {
    pub alive: bool,
    pub start_pos: WorldPos,
    pub hull_facing_deg: f32,
    pub path_waypoints: Vec<WorldPos>,
    pub desired_heading_deg: Option<f32>,
    pub target_distance_m: f32,
    pub max_speed_mps: f32,
    pub terrain_cost: f32,
    /// Positive = uphill grade (`dh / ds`), negative = downhill.
    pub slope_grade: f32,
    pub vehicle_damage: Option<&'a VehicleDamageState>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct VehicleCadencePlan {
    pub segments: Vec<CadenceSegment>,
    pub distance_travelled_m: f32,
    pub move_start_ms: u32,
    pub final_hull_facing_deg: f32,
    pub reverse_motion: bool,
    pub fuel_consumed_l: f32,
    /// Relative world offsets `[dx, dy]` traced during curved ClutchBrake turns.
    pub arc_offsets: Vec<[f32; 2]>,
    /// Authoritative timestamped 2D world trajectory `(t_ms, [x, y])` integrated strictly tangent to `hull_deg` (ZERO lateral drift!).
    pub exact_keyframes: Vec<(u32, [f32; 2])>,
}

#[inline]
pub fn normalize_deg(deg: f32) -> f32 {
    let mut a = deg % 360.0;
    if a > 180.0 {
        a -= 360.0;
    } else if a <= -180.0 {
        a += 360.0;
    }
    a
}

#[inline]
pub fn shortest_angle_deg(from_deg: f32, to_deg: f32) -> f32 {
    normalize_deg(to_deg - from_deg)
}

/// Integrates the 2nd-order engine flywheel RPM ODE over `dt_s` in `50ms` substeps:
/// `rpm'' + 2 * zeta * wn * rpm' + wn^2 * (rpm - target_rpm) = 0`.
fn step_second_order_rpm(
    pt: &mut VehiclePowertrainState,
    spec: &VehicleDrivetrainSpec,
    target_rpm: f32,
    eng_int: f32,
    dt_s: f32,
) {
    let wn = spec.rpm_omega_n * (0.40 + 0.60 * eng_int.clamp(0.15, 1.0));
    let zeta = spec.rpm_zeta;
    let substeps = 5usize;
    let sub_dt = dt_s / (substeps as f32);
    for _ in 0..substeps {
        let accel = wn * wn * (target_rpm - pt.rpm) - 2.0 * zeta * wn * pt.rpm_dot;
        pt.rpm_dot += accel * sub_dt;
        pt.rpm += pt.rpm_dot * sub_dt;
        if pt.rpm < 0.0 {
            pt.rpm = 0.0;
            pt.rpm_dot = pt.rpm_dot.max(0.0);
        } else if pt.rpm > spec.redline_rpm * 1.04 {
            pt.rpm = spec.redline_rpm * 1.04;
            pt.rpm_dot = pt.rpm_dot.min(0.0);
        }
    }
}

/// Returns whether shifting from `cur_gear` to `next_gear` is physically permitted by
/// current signed speed `v_mps` (inertia & direction lock + gear sync window).
pub fn is_gear_shift_allowed(
    spec: &VehicleDrivetrainSpec,
    v_mps: f32,
    cur_gear: i8,
    next_gear: i8,
) -> bool {
    if next_gear == 0 || next_gear == cur_gear {
        return true;
    }
    // Direction inertia lock: NEVER slam Reverse while rolling forward (or Forward while reversing).
    if next_gear < 0 && v_mps > 0.15 {
        return false;
    }
    if next_gear > 0 && v_mps < -0.15 {
        return false;
    }
    let abs_v = v_mps.abs();
    let (vmin, vmax) = spec.gear_speed_window_mps(next_gear);
    // Allow engaging 1st / R from standstill; higher gears must match speed window and step smoothly.
    if next_gear > 1 {
        if abs_v < vmin * 0.85 || abs_v > vmax * 1.02 {
            return false;
        }
        if cur_gear <= 0 && next_gear > 2 {
            return false;
        }
    }
    true
}

fn push_or_merge_segment(segments: &mut Vec<CadenceSegment>, seg: CadenceSegment) {
    if seg.end_ms <= seg.start_ms {
        return;
    }
    // Preserve high-resolution 200ms heading fidelity during active turns (zero S-curve yaw lag/drift!)
    let seg_yaw = seg
        .hull_deg_start
        .zip(seg.hull_deg_end)
        .map(|(a, b)| shortest_angle_deg(a, b).abs())
        .unwrap_or(0.0);
    if seg.phase != CadencePhase::Turning && seg_yaw < 0.35 {
        if let Some(last) = segments.last_mut() {
            let last_yaw = last
                .hull_deg_start
                .zip(last.hull_deg_end)
                .map(|(a, b)| shortest_angle_deg(a, b).abs())
                .unwrap_or(0.0);
            if last.phase == seg.phase
                && last.gear == seg.gear
                && last.interrupt_tier == seg.interrupt_tier
                && last.turret_deg_start.is_none()
                && seg.turret_deg_start.is_none()
                && last.end_ms == seg.start_ms
                && last_yaw < 0.35
            {
                let prev_dt = last.end_ms.saturating_sub(last.start_ms) as f32;
                let add_dt = seg.end_ms.saturating_sub(seg.start_ms) as f32;
                let total_dt = (prev_dt + add_dt).max(1.0);
                last.speed_mps = (last.speed_mps * prev_dt + seg.speed_mps * add_dt) / total_dt;
                last.end_ms = seg.end_ms;
                last.rpm_end = seg.rpm_end;
                last.throttle = seg.throttle;
                if seg.hull_deg_end.is_some() {
                    last.hull_deg_end = seg.hull_deg_end;
                }
                return;
            }
        }
    }
    segments.push(seg);
}

#[inline]
fn step_driver_lever(cur: f32, cmd: f32, pull_sec: f32, dt: f32) -> f32 {
    if cmd > cur {
        let base_rate = 1.0 / pull_sec.clamp(0.35, 2.6);
        let zone_mul = if cur < 0.40 {
            1.55
        } else {
            0.74 - 0.18 * ((cur - 0.40) / 0.60)
        };
        (cur + base_rate * zone_mul * dt).clamp(0.0, 1.0)
    } else {
        (cur - 4.2 * dt).clamp(0.0, 1.0)
    }
}

/// Plans a vehicle's `[0, 16_000ms]` 2D non-holonomic powertrain cadence (Maybach HL 120 TRM + SSG 76 +
/// 3rd-order single-side Clutch-Brake steering + PD lookahead pursuit) and emits synchronized
/// timestamped `exact_keyframes` strictly tangent to `hull_deg` (ZERO lateral drift!).
pub fn plan_vehicle_tick_cadence(
    pt: &mut VehiclePowertrainState,
    input: &VehicleCadenceInput<'_>,
) -> VehicleCadencePlan {
    let spec = VehicleDrivetrainSpec::pz4_ausf_g();
    let mut segments: Vec<CadenceSegment> = Vec::with_capacity(24);
    let initial_fuel = pt.fuel_liters;

    let (eng_int, trk_int, fuel_int, crew_ok, cooked) = if let Some(vd) = input.vehicle_damage {
        (
            vd.subsystems[VehicleSubsystemKind::Engine as usize].clamp(0.0, 1.0),
            vd.subsystems[VehicleSubsystemKind::Tracks as usize].clamp(0.0, 1.0),
            vd.subsystems[VehicleSubsystemKind::FuelTank as usize].clamp(0.0, 1.0),
            vd.crew_alive > 0,
            vd.ammo_cooked_off,
        )
    } else {
        (1.0, 1.0, 1.0, true, false)
    };

    if input.alive && fuel_int < 0.60 && pt.fuel_liters > 0.0 {
        let leak_l = ((0.60 - fuel_int) * 4.5).max(0.0);
        pt.fuel_liters = (pt.fuel_liters - leak_l).max(0.0);
    }

    let can_power = input.alive
        && crew_ok
        && !cooked
        && eng_int > 0.15
        && trk_int > 0.15
        && fuel_int > 0.10
        && pt.fuel_liters > 0.01;

    // Build active 2D waypoint queue (uses explicit A* path if provided, else synthesizes from heading+dist).
    let mut waypoints: Vec<WorldPos> = if !input.path_waypoints.is_empty() {
        input.path_waypoints.clone()
    } else if let Some(hdg) = input.desired_heading_deg {
        if input.target_distance_m > 0.4 {
            let r = hdg.to_radians();
            vec![WorldPos::new(
                input.start_pos.x + r.cos() * input.target_distance_m,
                input.start_pos.y + r.sin() * input.target_distance_m,
            )]
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };

    let mut pos_x = input.start_pos.x;
    let mut pos_y = input.start_pos.y;
    let mut hull_deg = normalize_deg(input.hull_facing_deg);
    let mut yaw_rate_rad_s = pt.yaw_rate_deg_s.to_radians();

    let wants_move_initial = !waypoints.is_empty();
    let mut reverse_ever = pt.auto_rev_latched;

    // Surface rolling & steering scrub drag from terrain_cost (road ~0.040, steppe ~0.068, mud ~0.135)
    let c_roll = (0.068 * input.terrain_cost.clamp(0.55, 2.60)).clamp(0.036, 0.185);
    let steer_drag = input.terrain_cost.clamp(0.75, 1.85);
    let g_acc = 9.81f32;
    let weight_n = spec.mass_kg * g_acc;
    let grade_sin = input.slope_grade.clamp(-0.35, 0.35);
    let f_roll_mag = weight_n * c_roll;
    let f_slope = weight_n * grade_sin;
    let f_resist_static = f_roll_mag + f_slope;
    let brake_decel_mps2 = (spec.brake_force_n / spec.mass_kg) + c_roll * g_acc;
    let max_yaw_deg_s = (42.0 * trk_int).clamp(10.0, 46.0);
    let max_yaw_rad_s = max_yaw_deg_s.to_radians();
    let speed_limit_mps = input.max_speed_mps.clamp(1.2, 11.2);
    let min_turn_r = match spec.steering {
        SteeringKind::ClutchBrake { min_turn_radius_m } => min_turn_radius_m.max(1.20),
        SteeringKind::DualDifferential => 1.20,
    };

    let mut ignition_rem_ms: u32 = if wants_move_initial && can_power && !pt.engine_running {
        1_200
    } else {
        0
    };
    let mut auto_shift_cd_ms: u32 = 0;

    // 50ms physical integration substeps (320 steps/16s); emit synchronized keyframes & segments every 200ms!
    let emit_ms: u32 = 200;
    let sub_steps: u32 = 4;
    let dt_sub: f32 = (emit_ms as f32 / sub_steps as f32) / 1000.0;

    let mut dist_m: f32 = 0.0;
    let mut move_start_ms: u32 = TICK_WINDOW_MS;
    let mut arc_offsets: Vec<[f32; 2]> = Vec::new();
    let mut exact_keyframes: Vec<(u32, [f32; 2])> = Vec::with_capacity(84);
    exact_keyframes.push((0, [pos_x, pos_y]));
    let mut last_kf_pos = [pos_x, pos_y];
    let mut stationary_since_ms: Option<u32> = None;

    let mut t_ms: u32 = 0;
    while t_ms < TICK_WINDOW_MS {
        let next_ms = (t_ms + emit_ms).min(TICK_WINDOW_MS);
        let actual_dt = (next_ms - t_ms) as f32 / 1000.0;
        let sub_dt = actual_dt / (sub_steps as f32);
        let rpm_before = pt.rpm;
        let hull_before = hull_deg;
        let speed_before = pt.speed_mps;
        let mut block_phase = CadencePhase::Idle;
        let mut block_tier = InterruptTier::Free;
        let mut block_dist = 0.0f32;

        for _ in 0..sub_steps {
            let step_ms_u = (sub_dt * 1000.0).round() as u32;
            auto_shift_cd_ms = auto_shift_cd_ms.saturating_sub(step_ms_u);

            // Pop reached intermediate/final waypoints
            while let Some(&wp) = waypoints.first() {
                let d = ((wp.x - pos_x).powi(2) + (wp.y - pos_y).powi(2)).sqrt();
                let reach_r = if waypoints.len() > 1 { 3.2 } else { 0.85 };
                if d < reach_r {
                    waypoints.remove(0);
                    pt.auto_rev_latched = false;
                } else {
                    break;
                }
            }

            // 0. Immobilized or out of fuel
            if !can_power {
                pt.throttle = 0.0;
                pt.lever_l = 0.0;
                pt.lever_r = 0.0;
                pt.steer_l = 0.0;
                pt.steer_r = 0.0;
                pt.steer_torque_nm = 0.0;
                yaw_rate_rad_s = 0.0;
                step_second_order_rpm(pt, &spec, 0.0, eng_int, sub_dt);
                if pt.speed_mps.abs() > 0.04 {
                    let prev_v = pt.speed_mps;
                    let dec = brake_decel_mps2 * sub_dt;
                    pt.speed_mps = if pt.speed_mps > 0.0 {
                        (pt.speed_mps - dec).max(0.0)
                    } else {
                        (pt.speed_mps + dec).min(0.0)
                    };
                    let ds = 0.5 * (prev_v + pt.speed_mps) * sub_dt;
                    let r = hull_deg.to_radians();
                    pos_x += ds * r.cos();
                    pos_y += ds * r.sin();
                    block_dist += ds.abs();
                    block_phase = CadencePhase::Braking;
                    block_tier = InterruptTier::HardLocked;
                } else {
                    pt.speed_mps = 0.0;
                    pt.gear = 0;
                    pt.engine_running = false;
                    pt.rpm = 0.0;
                    pt.rpm_dot = 0.0;
                    block_phase = CadencePhase::EngineOff;
                    block_tier = InterruptTier::Free;
                }
                continue;
            }

            // 1. Cold-start ignition gate (1200ms)
            if ignition_rem_ms > 0 {
                ignition_rem_ms = ignition_rem_ms.saturating_sub(step_ms_u);
                pt.throttle = 0.12;
                let crank_target = if ignition_rem_ms > 400 { 480.0 } else { spec.idle_rpm };
                step_second_order_rpm(pt, &spec, crank_target, eng_int, sub_dt);
                pt.fuel_liters = (pt.fuel_liters - 0.12 * sub_dt).max(0.0);
                if ignition_rem_ms == 0 {
                    pt.engine_running = true;
                    pt.rpm = pt.rpm.max(spec.idle_rpm);
                }
                block_phase = CadencePhase::Ignition;
                block_tier = InterruptTier::HardLocked;
                continue;
            }

            // 2. Determine autopilot driver inputs (w, s, a, d) + debounced SSG 76 gear shifts
            let mut inp_w = false;
            let mut inp_s = false;
            let mut inp_a = false;
            let mut inp_d = false;

            if let Some(&target) = waypoints.first() {
                let dx = target.x - pos_x;
                let dy = target.y - pos_y;
                let dist = (dx * dx + dy * dy).sqrt();
                let desired_deg = dy.atan2(dx).to_degrees();
                let err_deg = shortest_angle_deg(hull_deg, desired_deg);
                let abs_err_deg = err_deg.abs();

                // Latched reverse decision with hysteresis (never flip-flops mid-reverse!)
                let total_rem = dist + waypoints.windows(2).map(|w| w[0].distance_to(w[1])).sum::<f32>();
                if !pt.auto_rev_latched {
                    if abs_err_deg > 128.0 && total_rem <= 28.0 {
                        pt.auto_rev_latched = true;
                    }
                } else if abs_err_deg < 72.0 && dist > 6.0 {
                    pt.auto_rev_latched = false;
                }
                let want_rev = pt.auto_rev_latched;
                if want_rev {
                    reverse_ever = true;
                }

                let eff_err_deg = if want_rev {
                    shortest_angle_deg(hull_deg, normalize_deg(desired_deg + 180.0))
                } else {
                    err_deg
                };
                let abs_eff_err = eff_err_deg.abs();

                // 3rd-order PD predictive lead compensating for 1.05s lever throw + 23.5t Iz yaw inertia
                let lead_sec = 0.62;
                let pred_err_deg = normalize_deg(eff_err_deg - yaw_rate_rad_s.to_degrees() * lead_sec);
                let abs_pred_err = pred_err_deg.abs();

                let abs_v = pt.speed_mps.abs();
                let stopping_dist = (abs_v * abs_v) / (2.0 * (brake_decel_mps2 * 0.72).max(1.5));
                let final_wp = waypoints.len() == 1;
                let can_shift = auto_shift_cd_ms == 0 && pt.shift_cooldown_ms == 0;

                if (final_wp && dist <= stopping_dist + 0.50 && abs_v > 0.30)
                    || (want_rev && pt.speed_mps > 0.18)
                    || (!want_rev && pt.speed_mps < -0.18)
                {
                    inp_s = true;
                } else if !want_rev && abs_eff_err > 65.0 && abs_v > 3.6 {
                    // Slow down before carving a sharp 90° corner at high speed (like a real tank driver!)
                    inp_s = true;
                    if can_shift && pt.gear > 1 {
                        pt.gear -= 1;
                        pt.shift_cooldown_ms = 420;
                        auto_shift_cd_ms = 650;
                    }
                } else {
                    // Debounced gear management respecting torque headroom on slopes!
                    if can_shift {
                        if want_rev {
                            if pt.gear != -1 && is_gear_shift_allowed(&spec, pt.speed_mps, pt.gear, -1) {
                                pt.gear = -1;
                                pt.shift_cooldown_ms = 700;
                                auto_shift_cd_ms = 700;
                            }
                        } else if pt.gear <= 0 {
                            if is_gear_shift_allowed(&spec, pt.speed_mps, pt.gear, 1) {
                                pt.gear = 1;
                                pt.shift_cooldown_ms = 700;
                                auto_shift_cd_ms = 700;
                            }
                        } else {
                            let cur_g = pt.gear;
                            let wheel_rpm = spec.wheel_coupled_rpm(abs_v, cur_g);
                            let can_upshift = if cur_g < 6
                                && abs_eff_err <= 12.0
                                && abs_pred_err <= 9.0
                                && wheel_rpm >= spec.redline_rpm * 0.88
                                && abs_v < speed_limit_mps - 0.25
                                && total_rem > 14.0
                                && is_gear_shift_allowed(&spec, pt.speed_mps, cur_g, cur_g + 1)
                            {
                                let next_g = cur_g + 1;
                                let next_rpm = spec.wheel_coupled_rpm(abs_v, next_g).max(spec.idle_rpm);
                                let next_f_drive = spec.full_load_torque_nm(next_rpm)
                                    * eng_int
                                    * spec.total_ratio_for_gear(next_g)
                                    * spec.drivetrain_eff
                                    / spec.sprocket_radius_m;
                                next_f_drive > f_resist_static * 1.38
                            } else {
                                false
                            };
                            let cur_f_drive = spec.full_load_torque_nm(pt.rpm.max(spec.idle_rpm))
                                * eng_int
                                * spec.total_ratio_for_gear(cur_g)
                                * spec.drivetrain_eff
                                / spec.sprocket_radius_m;
                            let lugging = cur_g > 1
                                && (abs_eff_err > 34.0
                                    || wheel_rpm < spec.idle_rpm * 1.45
                                    || cur_f_drive < f_resist_static * 1.02);

                            if can_upshift {
                                pt.gear = cur_g + 1;
                                pt.shift_cooldown_ms = 420;
                                auto_shift_cd_ms = 800;
                            } else if lugging && is_gear_shift_allowed(&spec, pt.speed_mps, cur_g, cur_g - 1) {
                                pt.gear = cur_g - 1;
                                pt.shift_cooldown_ms = 420;
                                auto_shift_cd_ms = 750;
                            }
                        }
                    }

                    let right_dir_gear = if want_rev { pt.gear == -1 } else { pt.gear >= 1 };
                    let coast_before_stop = final_wp && dist < stopping_dist * 2.0 + 1.5 && abs_v > 1.4;
                    let coast_in_fast_turn = !want_rev && abs_eff_err > 36.0 && abs_v > 3.2;
                    inp_w = right_dir_gear && !coast_before_stop && !coast_in_fast_turn;

                    // Polarity-accurate 3rd-order steering!
                    let deadband_deg = if want_rev { 4.0 } else { 4.5 };
                    if abs_pred_err > deadband_deg {
                        let want_cw = pred_err_deg > 0.0;
                        let need_a = if want_rev { want_cw } else { !want_cw };
                        let gentle_only = abs_pred_err < 14.0 && abs_eff_err < 18.0;
                        if need_a {
                            if !gentle_only || pt.lever_l < 0.42 {
                                inp_a = true;
                            }
                        } else if !gentle_only || pt.lever_r < 0.42 {
                            inp_d = true;
                        }
                    }
                }
            } else {
                // Reached all waypoints: brake cleanly to 0 and idle
                if pt.speed_mps.abs() > 0.04 {
                    inp_s = true;
                } else {
                    pt.speed_mps = 0.0;
                    pt.gear = 0;
                    pt.auto_rev_latched = false;
                }
            }

            // 3. Active shift cut timer
            let shifting_now = pt.shift_cooldown_ms > 0;
            if shifting_now {
                pt.shift_cooldown_ms = pt.shift_cooldown_ms.saturating_sub(step_ms_u);
            }

            // 4. 3rd-order Steering Cascade Stage 1 & 2 (lever -> brake band pressure)
            let dual_brake = if inp_s || (inp_a && inp_d) { 1.0f32 } else { 0.0 };
            let cmd_l = if dual_brake < 0.5 && inp_a { 1.0 } else { 0.0 };
            let cmd_r = if dual_brake < 0.5 && inp_d { 1.0 } else { 0.0 };
            pt.lever_l = step_driver_lever(pt.lever_l, cmd_l, 1.05, sub_dt);
            pt.lever_r = step_driver_lever(pt.lever_r, cmd_r, 1.05, sub_dt);

            let band_alpha = 1.0 - (-sub_dt / 0.14).exp();
            pt.steer_l += (pt.lever_l - pt.steer_l) * band_alpha;
            pt.steer_r += (pt.lever_r - pt.steer_r) * band_alpha;
            if pt.steer_l < 0.002 && pt.lever_l == 0.0 {
                pt.steer_l = 0.0;
            }
            if pt.steer_r < 0.002 && pt.lever_r == 0.0 {
                pt.steer_r = 0.0;
            }

            let lever_mag = pt.lever_l.max(pt.lever_r);
            let steer_mag = pt.steer_l.max(pt.steer_r);
            let steer_clutch_drop = (lever_mag / 0.40).clamp(0.0, 1.0);
            let brake_clamp_l = ((pt.steer_l - 0.35) / 0.50).clamp(0.0, 1.0);
            let brake_clamp_r = ((pt.steer_r - 0.35) / 0.50).clamp(0.0, 1.0);
            let steer_brake_clamp = brake_clamp_l.max(brake_clamp_r);

            let engaged = pt.engine_running && !shifting_now && pt.gear != 0;
            let raw_throttle = if engaged && inp_w && dual_brake < 0.5 { 0.92 } else { 0.0 };
            pt.throttle += (raw_throttle - pt.throttle) * (1.0 - (-sub_dt * 6.5).exp());

            // 5. 2nd-order Flywheel RPM ODE
            let ratio = spec.total_ratio_for_gear(pt.gear);
            let (_, v_max_gear) = spec.gear_speed_window_mps(pt.gear);
            let cap_v = v_max_gear.min(speed_limit_mps);
            let coupled_rpm = if ratio > 0.0 {
                spec.wheel_coupled_rpm(pt.speed_mps.abs(), pt.gear)
            } else {
                spec.idle_rpm
            };
            let target_rpm = if !pt.engine_running {
                0.0
            } else if !engaged {
                spec.idle_rpm
            } else {
                let slip_boost = if pt.speed_mps.abs() < 1.2 { pt.throttle * 680.0 } else { pt.throttle * 260.0 };
                (coupled_rpm + slip_boost - steer_brake_clamp * 150.0).clamp(spec.idle_rpm, spec.redline_rpm)
            };
            step_second_order_rpm(pt, &spec, target_rpm, eng_int, sub_dt);

            // 6. Longitudinal Newtonian Force Balance (23.5t Pz.IV G)
            let mut f_drive = 0.0f32;
            let mut f_eng_brake = 0.0f32;
            if engaged && dual_brake < 0.5 {
                let dir_sign = if pt.gear < 0 { -1.0 } else { 1.0 };
                let rev_lim = (1.0 - ((pt.speed_mps.abs() - cap_v * 0.94) / (cap_v * 0.14).max(0.35)).max(0.0)).clamp(0.0, 1.0);
                let tau = spec.full_load_torque_nm(pt.rpm) * pt.throttle * eng_int * rev_lim;
                let steer_factor = 1.0 - 0.28 * steer_clutch_drop;
                f_drive = dir_sign * ((tau * ratio * spec.drivetrain_eff) / spec.sprocket_radius_m) * trk_int * steer_factor;
                if pt.throttle < 0.05 && pt.speed_mps.abs() > 0.08 {
                    f_eng_brake = -pt.speed_mps.signum() * (3_200.0 + ratio * 380.0);
                }
            }

            let abs_spd = pt.speed_mps.abs();
            let f_aero = 0.5 * 1.225 * 4.8 * pt.speed_mps * abs_spd;
            let f_steer_drag = if steer_mag > 0.02 && abs_spd > 0.02 {
                pt.speed_mps.signum()
                    * (1_800.0 * steer_clutch_drop
                        + (11_500.0 + (abs_spd - 1.15).max(0.0) * 18_500.0) * steer_brake_clamp)
                    * steer_drag
            } else {
                0.0
            };
            let f_main_brake = spec.brake_force_n * dual_brake;
            let f_active = f_drive + f_eng_brake - f_slope - f_aero - f_steer_drag;
            let f_static_limit = f_roll_mag + f_main_brake;

            let prev_v = pt.speed_mps;
            if prev_v.abs() < 0.04 && f_active.abs() <= f_static_limit {
                pt.speed_mps = 0.0;
            } else {
                let sign_v = if prev_v.abs() >= 0.04 { prev_v.signum() } else { f_active.signum() };
                let f_net = f_active - sign_v * f_static_limit;
                let next_v = prev_v + (f_net / spec.mass_kg) * sub_dt;
                if prev_v.abs() > 0.01 && next_v.signum() != prev_v.signum() && f_drive.abs() < f_static_limit {
                    pt.speed_mps = 0.0;
                } else {
                    pt.speed_mps = next_v.clamp(-4.5, speed_limit_mps);
                }
            }

            // 7. 3rd-order Steering Stage 3: 23.5-Ton Hull Yaw Newton-Euler Dynamics (Iz = 82,000 kg*m^2)
            let mut target_yaw_rad_s = 0.0f32;
            let steer_net = pt.steer_r - pt.steer_l;
            if steer_net.abs() > 0.02 && dual_brake < 0.5 {
                let steer_sign = steer_net.signum();
                let eff_curv = (1.0 / min_turn_r) * (0.14 * steer_clutch_drop + 0.86 * steer_brake_clamp);
                let abs_v = pt.speed_mps.abs();
                if abs_v > 0.04 {
                    let raw_w = (abs_v * eff_curv).clamp(0.0, max_yaw_rad_s);
                    let dir_sign = if pt.speed_mps >= 0.0 { 1.0 } else { -1.0 };
                    target_yaw_rad_s = steer_sign * dir_sign * raw_w;
                } else if engaged && pt.throttle > 0.12 && steer_brake_clamp > 0.15 {
                    let creep_v = (if pt.gear < 0 { -1.0 } else { 1.0 })
                        * (0.88 * pt.throttle * (ratio / 50.0) * steer_brake_clamp).clamp(0.25, 1.05);
                    pt.speed_mps += (creep_v - pt.speed_mps) * (sub_dt * 4.5).min(1.0);
                    let raw_w = (pt.speed_mps.abs() * eff_curv).clamp(0.0, max_yaw_rad_s);
                    target_yaw_rad_s = steer_sign * pt.speed_mps.signum() * raw_w;
                }
            }

            let iz = 82_000.0f32;
            let speed_lub = 1.0 / (1.0 + pt.speed_mps.abs() * 0.16);
            let axle_recouple = (1.0 - steer_clutch_drop) * 185_000.0;
            let c_scrub = (165_000.0 * (0.55 + 0.45 * speed_lub)
                + axle_recouple
                + if dual_brake > 0.5 { 240_000.0 } else { 0.0 })
                * steer_drag;
            let m_static = (22_000.0 * speed_lub + if dual_brake > 0.5 { 65_000.0 } else { 0.0 }) * steer_drag;

            let desired_torque = if target_yaw_rad_s != 0.0 {
                c_scrub * target_yaw_rad_s + target_yaw_rad_s.signum() * m_static * 1.05
            } else {
                0.0
            };
            let torque_lag = 1.0 - (-sub_dt / 0.12).exp();
            pt.steer_torque_nm += (desired_torque - pt.steer_torque_nm) * torque_lag;
            if pt.steer_torque_nm.abs() < 50.0 && desired_torque == 0.0 {
                pt.steer_torque_nm = 0.0;
            }

            if yaw_rate_rad_s.abs() < 0.003 && pt.steer_torque_nm.abs() <= m_static {
                yaw_rate_rad_s = 0.0;
            } else {
                let sign_w = if yaw_rate_rad_s.abs() >= 0.003 {
                    yaw_rate_rad_s.signum()
                } else {
                    pt.steer_torque_nm.signum()
                };
                let m_resist = c_scrub * yaw_rate_rad_s + sign_w * m_static;
                let next_w = yaw_rate_rad_s + ((pt.steer_torque_nm - m_resist) / iz) * sub_dt;
                if yaw_rate_rad_s.abs() > 0.002
                    && next_w.signum() != yaw_rate_rad_s.signum()
                    && pt.steer_torque_nm.abs() <= m_static
                {
                    yaw_rate_rad_s = 0.0;
                } else {
                    yaw_rate_rad_s = next_w.clamp(-max_yaw_rad_s * 1.15, max_yaw_rad_s * 1.15);
                }
            }

            // 8. STRICT NON-HOLONOMIC 2D POSE INTEGRATION (Position 100% tangent to hull heading -> ZERO DRIFT!)
            let d_theta_rad = yaw_rate_rad_s * sub_dt;
            let mid_rad = hull_deg.to_radians() + 0.5 * d_theta_rad;
            let ds_fwd = pt.speed_mps * sub_dt;
            pos_x += ds_fwd * mid_rad.cos();
            pos_y += ds_fwd * mid_rad.sin();
            hull_deg = normalize_deg(hull_deg + d_theta_rad.to_degrees());
            block_dist += ds_fwd.abs();

            // Fuel consumption proportional to real mechanical power
            let omega_eng = pt.rpm * std::f32::consts::TAU / 60.0;
            let power_kw = (spec.full_load_torque_nm(pt.rpm) * pt.throttle * omega_eng / 1000.0).max(2.0);
            let fuel_lps = if pt.engine_running { 0.0022 + power_kw * 0.00042 } else { 0.0 };
            pt.fuel_liters = (pt.fuel_liters - fuel_lps * sub_dt).max(0.0);

            // Classify dominant phase for this 200ms window
            block_phase = if dual_brake > 0.5 && prev_v.abs() > 0.04 {
                CadencePhase::Braking
            } else if shifting_now {
                CadencePhase::ShiftingGear
            } else if yaw_rate_rad_s.to_degrees().abs() > 3.5 || steer_brake_clamp > 0.20 {
                CadencePhase::Turning
            } else if pt.speed_mps.abs() <= 0.04 {
                if pt.engine_running { CadencePhase::Idle } else { CadencePhase::EngineOff }
            } else if (pt.speed_mps.abs() - speed_before.abs()) / actual_dt.max(0.05) > 0.14 {
                CadencePhase::Accelerating
            } else {
                CadencePhase::Cruising
            };
            block_tier = match block_phase {
                CadencePhase::Braking | CadencePhase::ShiftingGear | CadencePhase::Ignition => InterruptTier::HardLocked,
                CadencePhase::Turning => InterruptTier::CleanupCost { abort_ms: 250 },
                CadencePhase::Accelerating => InterruptTier::CleanupCost { abort_ms: 200 },
                _ => InterruptTier::Free,
            };
        }

        dist_m += block_dist;
        if move_start_ms == TICK_WINDOW_MS && block_dist > 0.02 {
            move_start_ms = t_ms;
        }
        if block_phase == CadencePhase::Turning && block_dist > 0.01 {
            arc_offsets.push([pos_x - input.start_pos.x, pos_y - input.start_pos.y]);
        }

        // Emit exact timestamped keyframe (compressing long stationary holds while keeping exact stop & resume edges!)
        let moved_since_kf = ((pos_x - last_kf_pos[0]).powi(2) + (pos_y - last_kf_pos[1]).powi(2)).sqrt();
        if moved_since_kf > 0.015 {
            if let Some(st_ms) = stationary_since_ms.take() {
                if st_ms > exact_keyframes.last().map(|k| k.0).unwrap_or(0) && st_ms < t_ms {
                    exact_keyframes.push((t_ms, last_kf_pos));
                }
            }
            exact_keyframes.push((next_ms, [pos_x, pos_y]));
            last_kf_pos = [pos_x, pos_y];
        } else if stationary_since_ms.is_none() {
            stationary_since_ms = Some(next_ms);
        }

        push_or_merge_segment(
            &mut segments,
            CadenceSegment::vehicle(
                t_ms,
                next_ms,
                block_phase,
                pt.speed_mps.abs(),
                pt.gear,
                rpm_before,
                pt.rpm,
                pt.throttle,
                hull_before,
                hull_deg,
                block_tier,
            ),
        );
        t_ms = next_ms;
    }

    // Ensure keyframe timeline cleanly reaches 16000ms (holding stationary if arrived early — ZERO slow-motion glide!)
    if exact_keyframes.last().is_none_or(|k| k.0 < TICK_WINDOW_MS) {
        exact_keyframes.push((TICK_WINDOW_MS, [pos_x, pos_y]));
    }

    pt.yaw_rate_deg_s = (yaw_rate_rad_s.to_degrees() * 100.0).round() / 100.0;
    pt.speed_mps = (pt.speed_mps * 1000.0).round() / 1000.0;
    pt.fuel_liters = (pt.fuel_liters * 1000.0).round() / 1000.0;
    pt.rpm = pt.rpm.round();
    pt.rpm_dot = pt.rpm_dot.round();
    pt.throttle = (pt.throttle * 100.0).round() / 100.0;
    pt.lever_l = (pt.lever_l * 1000.0).round() / 1000.0;
    pt.lever_r = (pt.lever_r * 1000.0).round() / 1000.0;
    pt.steer_l = (pt.steer_l * 1000.0).round() / 1000.0;
    pt.steer_r = (pt.steer_r * 1000.0).round() / 1000.0;
    pt.steer_torque_nm = pt.steer_torque_nm.round();
    let _ = dt_sub;

    VehicleCadencePlan {
        segments,
        distance_travelled_m: dist_m,
        move_start_ms,
        final_hull_facing_deg: hull_deg,
        reverse_motion: reverse_ever,
        fuel_consumed_l: (initial_fuel - pt.fuel_liters).max(0.0),
        arc_offsets,
        exact_keyframes,
    }
}

// ============================================================================
// Reactive Encounter LOS -> Reaction -> Turret Slew -> Exact Fire Cadence
// ============================================================================

#[derive(Debug, Clone, PartialEq)]
pub struct EncounterFireCadence {
    pub detected: bool,
    pub t_contact_ms: u32,
    pub fired_this_tick: bool,
    pub t_fire_ms: Option<u32>,
    pub end_turret_deg: f32,
    pub segments: Vec<CadenceSegment>,
}

fn sample_polyline_at_ms(track: &[(u32, WorldPos)], ms: u32) -> WorldPos {
    if track.is_empty() {
        return WorldPos::new(0.0, 0.0);
    }
    if ms <= track[0].0 || track.len() == 1 {
        return track[0].1;
    }
    for w in track.windows(2) {
        let (t0, p0) = w[0];
        let (t1, p1) = w[1];
        if ms <= t1 {
            let span = t1.saturating_sub(t0);
            if span == 0 {
                return p1;
            }
            let f = ((ms - t0) as f32 / span as f32).clamp(0.0, 1.0);
            return WorldPos::new(p0.x + (p1.x - p0.x) * f, p0.y + (p1.y - p0.y) * f);
        }
    }
    track[track.len() - 1].1
}

#[allow(clippy::too_many_arguments)]
pub fn compute_encounter_fire_cadence(
    terrain: &TerrainGrid,
    night: bool,
    actor_track: &[(u32, WorldPos)],
    target_track: &[(u32, WorldPos)],
    vision_m: f32,
    current_turret_deg: f32,
    slew_deg_per_s: f32,
    reaction_gate_ms: u32,
    aim_settle_ms: u32,
    min_start_ms: u32,
) -> EncounterFireCadence {
    let start_ms = min_start_ms.min(TICK_WINDOW_MS);
    let mut contact: Option<(u32, WorldPos, WorldPos)> = None;
    let mut t = start_ms;
    while t <= TICK_WINDOW_MS {
        let pa = sample_polyline_at_ms(actor_track, t);
        let pt = sample_polyline_at_ms(target_track, t);
        let los = check_los(terrain, pa, pt, vision_m, night);
        if los.visible {
            contact = Some((t, pa, pt));
            break;
        }
        if t == TICK_WINDOW_MS {
            break;
        }
        t = (t + 500).min(TICK_WINDOW_MS);
    }

    let Some((t_contact_ms, p_actor, p_target)) = contact else {
        return EncounterFireCadence {
            detected: false,
            t_contact_ms: TICK_WINDOW_MS,
            fired_this_tick: false,
            t_fire_ms: None,
            end_turret_deg: normalize_deg(current_turret_deg),
            segments: Vec::new(),
        };
    };

    let target_deg = normalize_deg((p_target.y - p_actor.y).atan2(p_target.x - p_actor.x).to_degrees());
    let delta_deg = shortest_angle_deg(current_turret_deg, target_deg);
    let rate = slew_deg_per_s.max(0.5);
    let slew_start_ms = t_contact_ms.saturating_add(reaction_gate_ms);

    if slew_start_ms >= TICK_WINDOW_MS {
        return EncounterFireCadence {
            detected: true,
            t_contact_ms,
            fired_this_tick: false,
            t_fire_ms: None,
            end_turret_deg: normalize_deg(current_turret_deg),
            segments: Vec::new(),
        };
    }

    let slew_needed_ms = round_ms((delta_deg.abs() / rate) * 1000.0);
    let slew_end_ms = slew_start_ms.saturating_add(slew_needed_ms);
    let fire_ms = slew_end_ms.saturating_add(aim_settle_ms);

    let mut segments = Vec::with_capacity(2);
    if fire_ms <= TICK_WINDOW_MS {
        if slew_needed_ms > 0 {
            segments.push(CadenceSegment {
                start_ms: slew_start_ms,
                end_ms: slew_end_ms,
                phase: CadencePhase::TurretSlew,
                pose_from: None,
                pose_to: None,
                speed_mps: 0.0,
                gear: None,
                turret_deg_start: Some(normalize_deg(current_turret_deg)),
                turret_deg_end: Some(target_deg),
                hull_deg_start: None,
                hull_deg_end: None,
                rpm_start: None,
                rpm_end: None,
                throttle: None,
                interrupt_tier: InterruptTier::CleanupCost { abort_ms: 150 },
            });
        }
        segments.push(CadenceSegment {
            start_ms: fire_ms,
            end_ms: (fire_ms + 320).min(TICK_WINDOW_MS),
            phase: CadencePhase::Firing,
            pose_from: None,
            pose_to: None,
            speed_mps: 0.0,
            gear: None,
            turret_deg_start: Some(target_deg),
            turret_deg_end: Some(target_deg),
            hull_deg_start: None,
            hull_deg_end: None,
            rpm_start: None,
            rpm_end: None,
            throttle: None,
            interrupt_tier: InterruptTier::HardLocked,
        });
        EncounterFireCadence {
            detected: true,
            t_contact_ms,
            fired_this_tick: true,
            t_fire_ms: Some(fire_ms.clamp(1, TICK_WINDOW_MS)),
            end_turret_deg: target_deg,
            segments,
        }
    } else {
        let avail_s = ((TICK_WINDOW_MS - slew_start_ms) as f32) / 1000.0;
        let max_rot = rate * avail_s;
        let partial_deg = normalize_deg(current_turret_deg + delta_deg.clamp(-max_rot, max_rot));
        segments.push(CadenceSegment {
            start_ms: slew_start_ms,
            end_ms: TICK_WINDOW_MS,
            phase: CadencePhase::TurretSlew,
            pose_from: None,
            pose_to: None,
            speed_mps: 0.0,
            gear: None,
            turret_deg_start: Some(normalize_deg(current_turret_deg)),
            turret_deg_end: Some(partial_deg),
            hull_deg_start: None,
            hull_deg_end: None,
            rpm_start: None,
            rpm_end: None,
            throttle: None,
            interrupt_tier: InterruptTier::CleanupCost { abort_ms: 150 },
        });
        EncounterFireCadence {
            detected: true,
            t_contact_ms,
            fired_this_tick: false,
            t_fire_ms: None,
            end_turret_deg: partial_deg,
            segments,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::damage_model::ArmorProfileRha;
    use crate::math_ops::CellCoord;
    use crate::terrain::{TerrainGrid, TerrainKind};

    fn healthy_regions() -> [BodyRegionState; 4] {
        [
            BodyRegionState {
                integrity: 1.0,
                cumulative_damage: 0.0,
            },
            BodyRegionState {
                integrity: 1.0,
                cumulative_damage: 0.0,
            },
            BodyRegionState {
                integrity: 1.0,
                cumulative_damage: 0.0,
            },
            BodyRegionState {
                integrity: 1.0,
                cumulative_damage: 0.0,
            },
        ]
    }

    #[test]
    fn soldier_prone_to_sprint_expands_full_transition_chain() {
        let mut st = SoldierCadenceState {
            stance: SoldierStance::Prone,
            weapon_deployed: true,
            ..Default::default()
        };
        let regs = healthy_regions();
        let order = SoldierOrder::Move {
            waypoints: vec![WorldPos::new(80.0, 40.0)],
            stance: MoveStance::Fast,
        };
        let plan = plan_soldier_tick_cadence(
            &mut st,
            &SoldierCadenceInput {
                alive: true,
                posture: SchmidtPostureState::Active,
                suppression: 0.0,
                regions: &regs,
                load_kg: 12.0,
                weapon_id: "wpn_kar98k",
                order: &order,
                wants_move: true,
                move_stance: MoveStance::Fast,
                base_move_speed_mps: 3.5,
            },
        );
        assert_eq!(plan.segments.len(), 4);
        assert_eq!(plan.segments[0].phase, CadencePhase::StowWeapon);
        assert_eq!(plan.segments[1].phase, CadencePhase::TransitionPose);
        assert_eq!(plan.segments[1].pose_from.as_deref(), Some("prone"));
        assert_eq!(plan.segments[1].pose_to.as_deref(), Some("crouch"));
        assert_eq!(plan.segments[2].pose_from.as_deref(), Some("crouch"));
        assert_eq!(plan.segments[2].pose_to.as_deref(), Some("stand"));
        assert_eq!(plan.segments[3].phase, CadencePhase::Move);
        assert!(plan.move_start_ms >= 2000 && plan.move_start_ms < TICK_WINDOW_MS);
        assert_eq!(st.stance, SoldierStance::Stand);
    }

    #[test]
    fn soldier_lower_limb_injury_locks_sprint_and_lengthens_rise() {
        let mut regs = healthy_regions();
        regs[BodyPartKind::LowerLimbs as usize].integrity = 0.25;
        let mut st_injured = SoldierCadenceState {
            stance: SoldierStance::Prone,
            weapon_deployed: false,
            ..Default::default()
        };
        let mut st_healthy = st_injured.clone();
        let order = SoldierOrder::Move {
            waypoints: vec![WorldPos::new(80.0, 40.0)],
            stance: MoveStance::Fast,
        };
        let plan_injured = plan_soldier_tick_cadence(
            &mut st_injured,
            &SoldierCadenceInput {
                alive: true,
                posture: SchmidtPostureState::Active,
                suppression: 0.0,
                regions: &regs,
                load_kg: 12.0,
                weapon_id: "wpn_kar98k",
                order: &order,
                wants_move: true,
                move_stance: MoveStance::Fast,
                base_move_speed_mps: 3.5,
            },
        );
        let healthy = healthy_regions();
        let plan_healthy = plan_soldier_tick_cadence(
            &mut st_healthy,
            &SoldierCadenceInput {
                alive: true,
                posture: SchmidtPostureState::Active,
                suppression: 0.0,
                regions: &healthy,
                load_kg: 12.0,
                weapon_id: "wpn_kar98k",
                order: &order,
                wants_move: true,
                move_stance: MoveStance::Fast,
                base_move_speed_mps: 3.5,
            },
        );
        assert!(plan_injured.sprint_locked);
        assert!(!plan_healthy.sprint_locked);
        assert!(plan_injured.move_start_ms > plan_healthy.move_start_ms);
        assert!(plan_injured.effective_move_speed_mps < plan_healthy.effective_move_speed_mps);
    }

    #[test]
    fn soldier_emergency_drop_truncates_and_chains_fast_prone() {
        let mut st = SoldierCadenceState {
            stance: SoldierStance::Stand,
            weapon_deployed: true,
            last_suppression: 0.1,
            ..Default::default()
        };
        let regs = healthy_regions();
        let order = SoldierOrder::Move {
            waypoints: vec![WorldPos::new(100.0, 40.0)],
            stance: MoveStance::Fast,
        };
        let plan = plan_soldier_tick_cadence(
            &mut st,
            &SoldierCadenceInput {
                alive: true,
                posture: SchmidtPostureState::Active,
                suppression: 0.80,
                regions: &regs,
                load_kg: 12.0,
                weapon_id: "wpn_mg42",
                order: &order,
                wants_move: true,
                move_stance: MoveStance::Fast,
                base_move_speed_mps: 3.5,
            },
        );
        assert!(plan.emergency_dropped);
        assert_eq!(plan.move_duration_ms, 0);
        assert_eq!(st.stance, SoldierStance::Prone);
        assert!(plan.segments.iter().any(|s| s.phase == CadencePhase::EmergencyDrop));
    }

    #[test]
    fn vehicle_plan_b_cold_start_torque_curve_and_clean_shifting() {
        let mut pt = VehiclePowertrainState::new_with_facing(0.0, 470.0);
        let vd = VehicleDamageState::new_with_facing(ArmorProfileRha::from_base_mm(80.0), 5, 0.0, false);
        let plan = plan_vehicle_tick_cadence(
            &mut pt,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(0.0),
                target_distance_m: 150.0,
                max_speed_mps: 8.5,
                terrain_cost: 1.0,
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        assert_eq!(plan.segments[0].phase, CadencePhase::Ignition);
        let shift_count = plan
            .segments
            .iter()
            .filter(|s| s.phase == CadencePhase::ShiftingGear)
            .count();
        assert!(
            (1..=4).contains(&shift_count),
            "23.5t Pz.IV G on grass should shift 1..4 times cleanly, got {shift_count}"
        );
        assert!(plan.move_start_ms >= 1_900);
        assert!(plan.distance_travelled_m > 35.0 && plan.distance_travelled_m < 110.0);
        assert!(plan.fuel_consumed_l > 0.25 && pt.fuel_liters < 470.0);
        assert!(pt.rpm >= 1_100.0 && pt.rpm <= 3_150.0);
    }

    #[test]
    fn vehicle_plan_b_steep_slope_limits_gear_via_newtonian_force() {
        let mut pt_flat = VehiclePowertrainState::new_with_facing(0.0, 470.0);
        pt_flat.engine_running = true;
        pt_flat.rpm = 750.0;
        let mut pt_hill = pt_flat.clone();
        let vd = VehicleDamageState::new_with_facing(ArmorProfileRha::from_base_mm(80.0), 5, 0.0, false);

        let plan_flat = plan_vehicle_tick_cadence(
            &mut pt_flat,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(0.0),
                target_distance_m: 180.0,
                max_speed_mps: 10.5,
                terrain_cost: 0.7, // road
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        let plan_hill = plan_vehicle_tick_cadence(
            &mut pt_hill,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(0.0),
                target_distance_m: 180.0,
                max_speed_mps: 10.5,
                terrain_cost: 1.5, // soft uphill
                slope_grade: 0.14,
                vehicle_damage: Some(&vd),
            },
        );
        assert!(pt_hill.gear < pt_flat.gear, "uphill soft ground must naturally hold lower gear");
        assert!(plan_hill.distance_travelled_m < plan_flat.distance_travelled_m * 0.75);
    }

    #[test]
    fn vehicle_forward_to_reverse_and_high_speed_turn_brake_first() {
        let mut pt = VehiclePowertrainState::new_with_facing(0.0, 470.0);
        pt.engine_running = true;
        pt.gear = 3;
        pt.speed_mps = 4.8;
        pt.rpm = 2_400.0;
        let vd = VehicleDamageState::new_with_facing(ArmorProfileRha::from_base_mm(80.0), 5, 0.0, false);

        // Reverse request while rolling forward at 4.8 m/s -> MUST brake first then shift to R
        let mut pt_rev = pt.clone();
        let plan_rev = plan_vehicle_tick_cadence(
            &mut pt_rev,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(180.0),
                target_distance_m: 16.0,
                max_speed_mps: 8.5,
                terrain_cost: 1.0,
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        assert!(plan_rev.reverse_motion);
        assert_eq!(plan_rev.segments[0].phase, CadencePhase::Braking);
        assert!(plan_rev.segments.iter().any(|s| s.gear == Some(-1)));

        // Sharp 90 deg turn while rolling at 4.8 m/s -> MUST brake down before pivoting
        let mut pt_turn = pt;
        let plan_turn = plan_vehicle_tick_cadence(
            &mut pt_turn,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(90.0),
                target_distance_m: 60.0,
                max_speed_mps: 8.5,
                terrain_cost: 1.0,
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        assert_eq!(plan_turn.segments[0].phase, CadencePhase::Braking);
        let turn_segs: Vec<&CadenceSegment> = plan_turn
            .segments
            .iter()
            .filter(|s| s.phase == CadencePhase::Turning)
            .collect();
        assert!(!turn_segs.is_empty(), "must have ClutchBrake Turning segments");
        let total_yaw_sweep: f32 = turn_segs
            .iter()
            .map(|s| shortest_angle_deg(s.hull_deg_start.unwrap_or(0.0), s.hull_deg_end.unwrap_or(0.0)).abs())
            .sum();
        assert!(
            total_yaw_sweep > 40.0,
            "Turning segments must record continuous hull yaw sweep, got {total_yaw_sweep}"
        );
        assert!(
            turn_segs.iter().any(|s| s.speed_mps > 0.5) && !plan_turn.arc_offsets.is_empty(),
            "Pz.IV G ClutchBrake turn must move along a real forward arc (no 0-speed neutral pivot!)"
        );
    }

    #[test]
    fn vehicle_2d_nonholonomic_zero_lateral_drift_on_sharp_turn_and_slalom() {
        let mut pt = VehiclePowertrainState::new_with_facing(0.0, 470.0);
        pt.engine_running = true;
        pt.gear = 2;
        pt.speed_mps = 3.2;
        pt.rpm = 1_900.0;
        let vd = VehicleDamageState::new_with_facing(ArmorProfileRha::from_base_mm(80.0), 5, 0.0, false);

        let plan = plan_vehicle_tick_cadence(
            &mut pt,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: vec![
                    WorldPos::new(118.0, 92.0),
                    WorldPos::new(136.0, 108.0),
                    WorldPos::new(154.0, 94.0),
                ],
                desired_heading_deg: None,
                target_distance_m: 0.0,
                max_speed_mps: 8.5,
                terrain_cost: 1.0,
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        assert!(plan.exact_keyframes.len() >= 10);
        let mut max_lat_mps = 0.0f32;
        for w in plan.exact_keyframes.windows(2) {
            let (t0, p0) = w[0];
            let (t1, p1) = w[1];
            let dt = (t1.saturating_sub(t0) as f32) / 1000.0;
            if dt <= 1e-4 {
                continue;
            }
            let dx = p1[0] - p0[0];
            let dy = p1[1] - p0[1];
            let ds = (dx * dx + dy * dy).sqrt();
            if ds < 0.05 {
                continue;
            }
            let mid_ms = (t0 + t1) / 2;
            let seg = plan
                .segments
                .iter()
                .find(|s| mid_ms >= s.start_ms && mid_ms <= s.end_ms && s.hull_deg_start.is_some())
                .expect("segment covering keyframe");
            let span = (seg.end_ms - seg.start_ms).max(1) as f32;
            let f = ((mid_ms - seg.start_ms) as f32 / span).clamp(0.0, 1.0);
            let h0 = seg.hull_deg_start.unwrap();
            let h1 = seg.hull_deg_end.unwrap_or(h0);
            let hull_mid_rad = normalize_deg(h0 + shortest_angle_deg(h0, h1) * f).to_radians();
            // Lateral velocity component perpendicular to hull heading MUST be near zero!
            let v_lat = (-dx * hull_mid_rad.sin() + dy * hull_mid_rad.cos()).abs() / dt;
            if v_lat > max_lat_mps {
                max_lat_mps = v_lat;
            }
        }
        assert!(
            max_lat_mps < 0.08,
            "Tank must NEVER drift laterally; max lateral slip = {max_lat_mps:.4} m/s"
        );
    }

    #[test]
    fn vehicle_empty_fuel_or_broken_tracks_stops_vehicle() {
        let mut pt = VehiclePowertrainState::new_with_facing(0.0, 470.0);
        pt.engine_running = true;
        pt.fuel_liters = 0.0;
        let vd = VehicleDamageState::new_with_facing(ArmorProfileRha::from_base_mm(80.0), 5, 0.0, false);
        let plan = plan_vehicle_tick_cadence(
            &mut pt,
            &VehicleCadenceInput {
                alive: true,
                start_pos: WorldPos::new(100.0, 100.0),
                hull_facing_deg: 0.0,
                path_waypoints: Vec::new(),
                desired_heading_deg: Some(0.0),
                target_distance_m: 80.0,
                max_speed_mps: 8.5,
                terrain_cost: 1.0,
                slope_grade: 0.0,
                vehicle_damage: Some(&vd),
            },
        );
        assert_eq!(plan.distance_travelled_m, 0.0);
        assert!(!pt.engine_running);
        assert_eq!(plan.segments[0].phase, CadencePhase::EngineOff);
    }

    #[test]
    fn encounter_los_contact_and_turret_slew_carryover() {
        let mut grid = TerrainGrid::new_flat(24, 24, 10.0);
        for r in 0..8 {
            let _ = grid.mutate_cell(CellCoord::new(r, 10), Some(30.0), Some(TerrainKind::Urban), None, None);
        }
        let actor_track = vec![(0, WorldPos::new(40.0, 40.0)), (16_000, WorldPos::new(40.0, 40.0))];
        let target_track = vec![(0, WorldPos::new(120.0, 40.0)), (16_000, WorldPos::new(120.0, 128.0))];

        let enc_fast = compute_encounter_fire_cadence(
            &grid,
            false,
            &actor_track,
            &target_track,
            240.0,
            20.0,
            15.0,
            800,
            450,
            0,
        );
        assert!(enc_fast.detected);
        assert!(enc_fast.t_contact_ms > 0 && enc_fast.t_contact_ms < 14_000);
        assert!(enc_fast.fired_this_tick);
        let t_fire = enc_fast.t_fire_ms.unwrap();
        assert!(t_fire > enc_fast.t_contact_ms + 800);

        let enc_slow = compute_encounter_fire_cadence(
            &grid,
            false,
            &actor_track,
            &target_track,
            240.0,
            -170.0,
            10.0,
            800,
            450,
            0,
        );
        assert!(enc_slow.detected);
        assert!(!enc_slow.fired_this_tick);
        assert!(enc_slow.t_fire_ms.is_none());
        assert_ne!(enc_slow.end_turret_deg, -170.0);
    }

    #[test]
    fn soldier_2d_inertial_keyframes_respect_action_gates_and_smooth_braking() {
        let start = WorldPos::new(20.0, 30.0);
        let end = WorldPos::new(36.0, 30.0); // 16.0m straight run
        let move_start_ms = 2_400;
        let kfs = integrate_soldier_motion_keyframes(
            start,
            &[],
            end,
            2.2,
            move_start_ms,
            TICK_WINDOW_MS,
            7.2,
            11.5,
        );
        assert!(kfs.len() >= 10, "expected dense 200ms keyframes, got {}", kfs.len());
        // Action-gate hold: [0 .. move_start_ms] must stay strictly anchored at start!
        assert_eq!(kfs[0].0, 0);
        assert!((kfs[0].1[0] - start.x).abs() < 1e-4 && (kfs[0].1[1] - start.y).abs() < 1e-4);
        let at_gate = kfs.iter().find(|(ms, _)| *ms == move_start_ms).expect("gate boundary keyframe");
        assert!((at_gate.1[0] - start.x).abs() < 1e-4 && (at_gate.1[1] - start.y).abs() < 1e-4);
        // Strictly monotonic timestamps and exact final landing on end
        for w in kfs.windows(2) {
            assert!(w[1].0 > w[0].0, "timestamps must be strictly increasing");
            assert!(w[1].1[0] >= w[0].1[0] - 1e-4, "must advance monotonically along +X");
        }
        let last = kfs.last().unwrap();
        assert_eq!(last.0, TICK_WINDOW_MS);
        assert!((last.1[0] - end.x).abs() < 1e-3 && (last.1[1] - end.y).abs() < 1e-3);
        // First 200ms after move_start_ms must ramp smoothly from 0 (inertial acceleration, not instant cruise jump!)
        let next_after_gate = kfs.iter().find(|(ms, _)| *ms > move_start_ms).unwrap();
        let dt_s = (next_after_gate.0 - move_start_ms) as f32 / 1000.0;
        let initial_avg_v = (next_after_gate.1[0] - start.x) / dt_s.max(1e-4);
        assert!(
            initial_avg_v > 0.1 && initial_avg_v < 2.2,
            "initial ramp velocity should reflect 7.2 m/s^2 accel, got {initial_avg_v:.3}"
        );
    }

    #[test]
    fn soldier_cadence_emits_lab_contextual_actions_and_raise_weapon_gate() {
        let regs = healthy_regions();
        // 1. Standing AttackPos emits 240ms raise_weapon gate before stand_aim
        let mut st_atk = SoldierCadenceState {
            stance: SoldierStance::Stand,
            weapon_deployed: true,
            ..Default::default()
        };
        let order_atk = SoldierOrder::AttackPos {
            target: WorldPos::new(120.0, 40.0),
            fire_mode: crate::types::FireDiscipline::FireAtWill,
        };
        let p_atk = plan_soldier_tick_cadence(
            &mut st_atk,
            &SoldierCadenceInput {
                alive: true,
                posture: SchmidtPostureState::Active,
                suppression: 0.0,
                regions: &regs,
                load_kg: 12.0,
                weapon_id: "wpn_kar98k",
                order: &order_atk,
                wants_move: false,
                move_stance: MoveStance::Normal,
                base_move_speed_mps: 1.4,
            },
        );
        assert!(p_atk.segments.iter().any(|s| s.phase == CadencePhase::DeployWeapon && s.pose_to.as_deref() == Some("raise_weapon") && s.duration_ms() == 240));
        assert!(p_atk.segments.iter().any(|s| s.phase == CadencePhase::Stand && s.pose_to.as_deref() == Some("stand_aim")));

        // 2. LifeChannel::Food -> squat + eat, Sentry -> stand + recon
        let mut st_eat = SoldierCadenceState { stance: SoldierStance::Crouch, weapon_deployed: true, ..Default::default() };
        let order_eat = SoldierOrder::DwellLifeSlot { channel: LifeChannel::Food, target_cell: CellCoord::new(4, 4), remain_ticks: 2 };
        let p_eat = plan_soldier_tick_cadence(
            &mut st_eat,
            &SoldierCadenceInput {
                alive: true, posture: SchmidtPostureState::Active, suppression: 0.0, regions: &regs,
                load_kg: 12.0, weapon_id: "wpn_kar98k", order: &order_eat, wants_move: false,
                move_stance: MoveStance::Normal, base_move_speed_mps: 1.4,
            },
        );
        assert!(p_eat.segments.iter().any(|s| s.phase == CadencePhase::Operate && s.pose_to.as_deref() == Some("eat")));

        let mut st_rec = SoldierCadenceState { stance: SoldierStance::Stand, weapon_deployed: true, ..Default::default() };
        let order_rec = SoldierOrder::DwellLifeSlot { channel: LifeChannel::Sentry, target_cell: CellCoord::new(4, 4), remain_ticks: 2 };
        let p_rec = plan_soldier_tick_cadence(
            &mut st_rec,
            &SoldierCadenceInput {
                alive: true, posture: SchmidtPostureState::Active, suppression: 0.0, regions: &regs,
                load_kg: 12.0, weapon_id: "wpn_kar98k", order: &order_rec, wants_move: false,
                move_stance: MoveStance::Normal, base_move_speed_mps: 1.4,
            },
        );
        assert!(p_rec.segments.iter().any(|s| s.phase == CadencePhase::Operate && s.pose_to.as_deref() == Some("recon")));

        // 3. CourierRun -> stand_slung sprint
        let mut st_cour = SoldierCadenceState { stance: SoldierStance::Stand, weapon_deployed: true, ..Default::default() };
        let order_cour = SoldierOrder::CourierRun {
            target_squad_id: crate::types::UnitId(2),
            dispatch_tag: "urgent_dispatch".into(),
            pickup_corpse_id: None,
            returning_home: false,
        };
        let p_cour = plan_soldier_tick_cadence(
            &mut st_cour,
            &SoldierCadenceInput {
                alive: true, posture: SchmidtPostureState::Active, suppression: 0.0, regions: &regs,
                load_kg: 12.0, weapon_id: "wpn_kar98k", order: &order_cour, wants_move: true,
                move_stance: MoveStance::Fast, base_move_speed_mps: 3.45,
            },
        );
        assert!(p_cour.segments.iter().any(|s| s.phase == CadencePhase::Move && s.pose_to.as_deref() == Some("stand_slung")));
    }
}
