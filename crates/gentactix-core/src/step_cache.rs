use crate::clock::ballistics_lagrangian::{MicroProfile, ObstacleParticle};
use crate::commands::TacticalCommand;
use crate::directives::GDirectiveTransition;
use crate::math_ops::{LifeChannel, WorldPos};
use crate::state::{InventoryItem, SoldierOrder};
use crate::time_machine::TimeCategory;
use crate::types::{Team, UnitId};
use serde::{Deserialize, Serialize};

/// Maximum cross-tick schedule horizon: 60 days = 5,184,000 s = 324,000 ticks @ 16s.
pub const MAX_STEP_CACHE_DAYS: u64 = 60;
pub const MAX_STEP_CACHE_HORIZON_TICKS: u64 = 324_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorldInstanceKind {
    TimedCharge,
    Mine,
    Fortification,
    Crater,
    Rock,
    DroppedItem,
    DroppedWeapon,
    Corpse,
    SupplyBox,
    CampFacility,
}

/// Physical world instance created immediately inside `WorldState`.
/// Visibility of ALL instances is governed strictly by the I-field (`I_intel`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorldInstanceRecord {
    pub instance_id: u64,
    pub kind: WorldInstanceKind,
    pub team: Team,
    #[serde(default)]
    pub owner_unit_id: Option<UnitId>,
    pub pos: WorldPos,
    pub created_tick: u64,
    pub active: bool,
    pub label: String,
    #[serde(default)]
    pub blast_radius_m: f32,
    #[serde(default)]
    pub blast_kpa: f32,
    #[serde(default)]
    pub crater_depth_m: f32,
    #[serde(default)]
    pub micro_radius_m: f32,
    #[serde(default)]
    pub micro_height_m: f32,
    #[serde(default)]
    pub micro_profile: MicroProfile,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inventory: Vec<InventoryItem>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub facility_channel: Option<LifeChannel>,
    #[serde(default)]
    pub facility_capacity: u16,
    #[serde(default)]
    pub buried: bool,
}

impl WorldInstanceRecord {
    /// Projects micro-terrain / micro-cover instances (`Crater`, `Rock`, `Fortification`)
    /// into continuous Lagrangian `ObstacleParticle` primitives for point-to-point `S_strip` occlusion.
    #[inline]
    pub fn to_obstacle_particle(&self) -> Option<ObstacleParticle> {
        if !self.active {
            return None;
        }
        match self.kind {
            WorldInstanceKind::Crater => {
                let r = if self.micro_radius_m > 1e-3 {
                    self.micro_radius_m
                } else if self.blast_radius_m > 1e-3 {
                    self.blast_radius_m
                } else {
                    2.5
                };
                let depth = if self.crater_depth_m > 1e-3 {
                    self.crater_depth_m
                } else if self.micro_height_m > 1e-3 {
                    self.micro_height_m
                } else {
                    0.8
                };
                Some(ObstacleParticle::crater(
                    self.pos.x as f64,
                    self.pos.y as f64,
                    r as f64,
                    depth as f64,
                    self.micro_profile,
                ))
            }
            WorldInstanceKind::Rock => {
                let r = if self.micro_radius_m > 1e-3 {
                    self.micro_radius_m
                } else {
                    2.0
                };
                let height = if self.micro_height_m > 1e-3 {
                    self.micro_height_m
                } else {
                    1.2
                };
                Some(ObstacleParticle::convex_cover(
                    self.pos.x as f64,
                    self.pos.y as f64,
                    r as f64,
                    height as f64,
                    self.micro_profile,
                ))
            }
            WorldInstanceKind::Fortification => {
                let r = if self.micro_radius_m > 1e-3 {
                    self.micro_radius_m
                } else {
                    2.8
                };
                let depth = if self.crater_depth_m > 1e-3 {
                    self.crater_depth_m
                } else if self.micro_height_m > 1e-3 {
                    self.micro_height_m
                } else {
                    1.15
                };
                Some(ObstacleParticle::crater(
                    self.pos.x as f64,
                    self.pos.y as f64,
                    r as f64,
                    depth as f64,
                    self.micro_profile,
                ))
            }
            _ => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WaveZoneKind {
    Bombardment,
    Assault,
    PermittedAo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WaveZoneSpec {
    pub kind: WaveZoneKind,
    pub center: WorldPos,
    pub radius_m: f32,
    #[serde(default)]
    pub waypoints: Vec<WorldPos>,
    #[serde(default = "default_g0_weight")]
    pub g0_weight: f32,
}

const fn default_g0_weight() -> f32 {
    1.0
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ActiveWaveDirective {
    pub wave_id: u64,
    pub team: Team,
    pub activated_tick: u64,
    pub zones: Vec<WaveZoneSpec>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ScheduledEventKind {
    CommandTicket {
        cmd_sec_in_tick: u32,
        category: Option<TimeCategory>,
        unit_name: String,
        command: Box<TacticalCommand>,
    },
    TimedDetonation {
        instance_id: u64,
        team: Team,
        pos: WorldPos,
        blast_radius_m: f32,
        blast_kpa: f32,
        crater_depth_m: f32,
    },
    CommanderWave {
        wave_id: u64,
        team: Team,
        zones: Vec<WaveZoneSpec>,
    },
    SoldierCommandTicket {
        soldier_id: u32,
        cmd_sec_in_tick: u32,
        category: TimeCategory,
        order: SoldierOrder,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        peer_target_id: Option<u32>,
    },
    GDirectiveTransition {
        transition: GDirectiveTransition,
    },
}

/// Pure tick-trigger entry inside `WorldState.step_cache`.
/// `StepCache` ONLY schedules *when* things fire/detonate/activate; it never filters visibility.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ScheduledStepEvent {
    pub event_id: u64,
    pub source_tick: u64,
    pub target_tick: u64,
    pub exact_ms: u32,
    pub team: Team,
    pub kind: ScheduledEventKind,
}
