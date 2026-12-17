//! Objective individual soldier entities (`SoldierInstance`), full catalog-backed
//! `Vec<InventoryItem>`, 4 Universal Kernel Executors (`SoldierOrder`), preload zones,
//! and objective superior mandate / disciplinary case records (`SuperiorMandate`).

use crate::catalog::ItemCatalog;
use crate::damage_model::{BodyPartKind, BodyRegionState, SoldierRecord, VehicleSubsystemKind};
use crate::math_ops::{CellCoord, LifeChannel, SchmidtPostureState, SoldierPhysio, WorldPos};
use crate::types::{EngineerWorkKind, FireDiscipline, MoveStance, Team, UnitId};
use serde::{Deserialize, Serialize};

/// Normalized ballistic cross-section half-width of an individual soldier (`0.32m`).
pub const SOLDIER_HALF_WIDTH_M: f32 = 0.32;
/// Stage 6 cell occupancy weight: individual soldier = 1, vehicle = 6, max per 8m cell = 12.
pub const CELL_WEIGHT_SOLDIER: u16 = 1;
pub const CELL_WEIGHT_VEHICLE: u16 = 6;
pub const CELL_CAPACITY_MAX_WEIGHT: u16 = 12;

/// Standard soldier carry limits (`weight_kg` and grid area `sum(grid_w * grid_h)`).
pub const SOLDIER_STANDARD_LOAD_KG: f32 = 18.0;
pub const SOLDIER_MAX_LOAD_KG: f32 = 42.0;
pub const SOLDIER_MAX_GRID_SLOTS: u32 = 36;

/// Standard supply crate / corpse container limits.
pub const CONTAINER_MAX_LOAD_KG: f32 = 500.0;
pub const CONTAINER_MAX_GRID_SLOTS: u32 = 240;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct SoldierId(pub u32);

/// Physical inventory entry bound to `data/items_catalog.json` (`item_id`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InventoryItem {
    pub item_id: String,
    pub quantity: u32,
    /// Optional unique identity tag (e.g. soldier dogtag owner callsign, dispatch ticket ID, letter ID).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta_tag: Option<String>,
}

impl InventoryItem {
    pub fn new(item_id: impl Into<String>, quantity: u32, meta_tag: Option<String>) -> Self {
        Self {
            item_id: item_id.into(),
            quantity: quantity.max(1),
            meta_tag,
        }
    }
}

/// Computes `(total_weight_kg, occupied_grid_area)` for an inventory list against `ItemCatalog`.
pub fn compute_inventory_load(items: &[InventoryItem], catalog: Option<&ItemCatalog>) -> (f32, u32) {
    let mut weight = 0.0f32;
    let mut slots = 0u32;
    for entry in items {
        if entry.quantity == 0 {
            continue;
        }
        if let Some(cat) = catalog.and_then(|c| c.get(&entry.item_id)) {
            let stack_max = (cat.stack_max.max(1)) as u32;
            let stacks = entry.quantity.div_ceil(stack_max);
            let area_per_stack = (cat.grid_w.max(1) as u32) * (cat.grid_h.max(1) as u32);
            slots = slots.saturating_add(stacks.saturating_mul(area_per_stack));
            // For bulk ammo where catalog weight_kg is per-clip/round, scale gently so 60 rounds != 60kg
            let unit_w = if cat.kind == "ammo" && cat.weight_kg > 0.15 {
                0.03
            } else {
                cat.weight_kg.max(0.0)
            };
            weight += unit_w * (entry.quantity as f32);
        } else {
            slots = slots.saturating_add(1);
            weight += 0.2 * (entry.quantity as f32);
        }
    }
    (weight, slots)
}

/// Movement speed multiplier due to load encumbrance.
#[inline]
pub fn encumbrance_speed_scale(total_weight_kg: f32) -> f32 {
    if total_weight_kg <= SOLDIER_STANDARD_LOAD_KG {
        1.0
    } else {
        (1.0 - (total_weight_kg - SOLDIER_STANDARD_LOAD_KG) / 36.0).clamp(0.45, 1.0)
    }
}

/// Attempts to insert `item` into `inv` while respecting `stack_max`, `max_weight_kg`, and `max_slots`.
pub fn try_push_inventory_item(
    inv: &mut Vec<InventoryItem>,
    item: InventoryItem,
    max_weight_kg: f32,
    max_slots: u32,
    catalog: Option<&ItemCatalog>,
) -> Result<(), String> {
    if item.quantity == 0 {
        return Ok(());
    }
    if let Some(cat) = catalog {
        if cat.get(&item.item_id).is_none() {
            return Err(format!("unknown catalog item '{}'", item.item_id));
        }
    }
    let mut trial = inv.clone();
    if let Some(existing) = trial
        .iter_mut()
        .find(|x| x.item_id == item.item_id && x.meta_tag == item.meta_tag)
    {
        existing.quantity = existing.quantity.saturating_add(item.quantity);
    } else {
        trial.push(item);
    }
    let (w, s) = compute_inventory_load(&trial, catalog);
    if w > max_weight_kg + 1e-4 {
        return Err(format!(
            "inventory overweight: {:.2}kg > {:.2}kg limit",
            w, max_weight_kg
        ));
    }
    if s > max_slots {
        return Err(format!(
            "inventory grid full: {} slots > {} limit",
            s, max_slots
        ));
    }
    *inv = trial;
    Ok(())
}

/// Removes up to `qty` of matching `item_id` (and optional `meta_tag`), returning taken items.
pub fn take_inventory_item(
    inv: &mut Vec<InventoryItem>,
    item_id: &str,
    qty: u32,
    meta_tag: Option<&str>,
) -> Option<InventoryItem> {
    if qty == 0 {
        return None;
    }
    let pos = inv.iter().position(|x| {
        x.item_id == item_id
            && x.quantity > 0
            && meta_tag.is_none_or(|t| x.meta_tag.as_deref() == Some(t))
    })?;
    let take_n = inv[pos].quantity.min(qty);
    let tag = inv[pos].meta_tag.clone();
    inv[pos].quantity -= take_n;
    if inv[pos].quantity == 0 {
        inv.remove(pos);
    }
    Some(InventoryItem {
        item_id: item_id.to_string(),
        quantity: take_n,
        meta_tag: tag,
    })
}

/// Peer-to-peer interaction sub-kinds (`Executor #2`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "peer_kind", rename_all = "snake_case")]
pub enum PeerInteractKind {
    BandageWound,
    DragCasualty { shelter_pos: WorldPos },
    SentryHandover,
    ConsoleMorale,
    RecoverCorpse { corpse_instance_id: u64 },
}

/// Multi-soldier dual-anchor pipeline sub-kinds (`Executor #3`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "pipe_kind", rename_all = "snake_case")]
pub enum PipelineTaskKind {
    HaulSupply {
        item_id: String,
        batch_qty: u32,
    },
    FieldKitchenCook,
    HeavyWeaponSetup {
        weapon_id: String,
    },
    CooperativeFortify {
        work: EngineerWorkKind,
        waypoints: Vec<WorldPos>,
    },
}

/// Unified individual soldier state-machine orders (including all 4 Universal Kernel Executors).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SoldierOrder {
    #[default]
    Idle,
    Move {
        waypoints: Vec<WorldPos>,
        #[serde(default)]
        stance: MoveStance,
    },
    AttackPos {
        target: WorldPos,
        #[serde(default)]
        fire_mode: FireDiscipline,
    },
    /// Executor 1: Fixed-cell life/duty dwell (`Latrine`, `Food`, `Sleep`, `Medic`, `Work`, `Sentry`).
    DwellLifeSlot {
        channel: LifeChannel,
        target_cell: CellCoord,
        remain_ticks: u16,
    },
    /// Executor 2: Peer-to-peer interlocked interaction (`Bandage`, `Drag`, `Handover`, `Console`, `RecoverCorpse`).
    PeerInteract {
        sub: PeerInteractKind,
        #[serde(default)]
        target_soldier_id: Option<SoldierId>,
        remain_ticks: u16,
    },
    /// Executor 3: Dual-anchor collaborative pipeline (`HaulSupply`, `FieldKitchen`, `HeavyWeapon`, `Fortify`).
    CollaborativePipeline {
        pipeline_id: u64,
        sub: PipelineTaskKind,
        is_source_anchor: bool,
        phase_offset: f32,
        src_pos: WorldPos,
        dst_pos: WorldPos,
        #[serde(default)]
        src_instance_id: Option<u64>,
        #[serde(default)]
        dst_instance_id: Option<u64>,
        #[serde(default)]
        outbound_loaded: bool,
    },
    /// Executor 4a: Exterior vehicle companion repair / ammo feed / refueling / firefighting.
    MaintainVehicle {
        vehicle_id: UnitId,
        subsystem: VehicleSubsystemKind,
        slot_offset: [f32; 2],
        remain_ticks: u16,
    },
    /// Executor 4b: Cross-boundary courier dispatch run (exempt from `130.0m` `l_field_id` pullback).
    CourierRun {
        target_squad_id: UnitId,
        dispatch_tag: String,
        #[serde(default)]
        pickup_corpse_id: Option<u64>,
        #[serde(default)]
        returning_home: bool,
    },
}

impl SoldierOrder {
    pub fn enum_tag(&self) -> &'static str {
        match self {
            Self::Idle => "idle",
            Self::Move { .. } => "move",
            Self::AttackPos { .. } => "attack_pos",
            Self::DwellLifeSlot { .. } => "dwell_life_slot",
            Self::PeerInteract { .. } => "peer_interact",
            Self::CollaborativePipeline { .. } => "collaborative_pipeline",
            Self::MaintainVehicle { .. } => "maintain_vehicle",
            Self::CourierRun { .. } => "courier_run",
        }
    }
}

/// Immediate `0ms` frontend animation contract published before `activate_tick` matures.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PendingSoldierAction {
    pub ticket_id: u64,
    pub action_kind: String,
    pub order: SoldierOrder,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub peer_target_id: Option<u32>,
    pub activate_tick: u64,
    pub activate_exact_ms: u32,
}

/// Objective physical individual soldier entity (ALWAYS present in `WorldState.soldiers`, NOT a squad unit).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SoldierInstance {
    pub id: SoldierId,
    pub slot_in_squad: u16,
    pub callsign: String,
    pub team: Team,
    pub squad_id: UnitId,
    pub l_field_id: u32,
    /// `Some(vehicle_id)` only when a vehicle crewman dismounted to repair or bail out.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dismounted_from_vehicle: Option<UnitId>,
    pub pos: WorldPos,
    pub facing_deg: f32,
    pub posture: SchmidtPostureState,
    pub alive: bool,
    pub hp: f32,
    pub max_hp: f32,
    pub regions: [BodyRegionState; 4],
    pub bleeding_loss: f32,
    pub bleed_rate_per_tick: f32,
    pub suppression: f32,
    pub physio: SoldierPhysio,
    pub weapon_id: String,
    pub ammo_id: String,
    pub base_speed_mps: f32,
    pub vision_m: f32,
    pub inventory: Vec<InventoryItem>,
    pub order: SoldierOrder,
    /// True when the player explicitly issued a direct single-soldier order.
    #[serde(default)]
    pub direct_player_order: bool,
    /// Peer-interlock guard: if `Some(actor_id)`, this soldier is held in place until `actor_id` finishes or dies.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub locked_by_peer: Option<SoldierId>,
    /// True when this soldier currently holds an active sentry post lock.
    #[serde(default)]
    pub on_sentry_duty: bool,
    /// Exposed for `0ms` immediate client animation prior to `activate_tick`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pending_action: Option<PendingSoldierAction>,
    /// Persistent physical action-gate cadence state carried across 16s ticks.
    #[serde(default)]
    pub cadence: crate::cadence::SoldierCadenceState,
}

impl SoldierInstance {
    #[inline]
    pub const fn half_width_m(&self) -> f32 {
        SOLDIER_HALF_WIDTH_M
    }

    #[inline]
    pub fn upper_limb_scale(&self) -> f32 {
        self.regions[BodyPartKind::UpperLimbs as usize]
            .integrity
            .clamp(0.25, 1.0)
    }

    #[inline]
    pub fn lower_limb_scale(&self) -> f32 {
        self.regions[BodyPartKind::LowerLimbs as usize]
            .integrity
            .clamp(0.30, 1.0)
    }

    #[inline]
    pub fn effective_vision_m(&self) -> f32 {
        if matches!(
            self.order,
            SoldierOrder::DwellLifeSlot {
                channel: LifeChannel::Sleep,
                ..
            }
        ) {
            4.0
        } else {
            self.vision_m
        }
    }

    pub fn effective_speed_mps(&self, catalog: Option<&ItemCatalog>) -> f32 {
        let (w, _) = compute_inventory_load(&self.inventory, catalog);
        self.base_speed_mps * self.lower_limb_scale() * encumbrance_speed_scale(w)
    }

    pub fn ammo_count(&self) -> u32 {
        self.inventory
            .iter()
            .filter(|i| i.item_id == self.ammo_id)
            .map(|i| i.quantity)
            .sum()
    }

    pub fn apply_first_aid(&mut self) {
        self.bleed_rate_per_tick = 0.0;
        for idx in [BodyPartKind::UpperLimbs as usize, BodyPartKind::LowerLimbs as usize] {
            if self.regions[idx].integrity < 0.5 {
                self.regions[idx].integrity = 0.5;
            }
        }
    }

    pub fn to_soldier_record(&self) -> SoldierRecord {
        SoldierRecord {
            soldier_id: self.slot_in_squad,
            alive: self.alive,
            hp: self.hp,
            max_hp: self.max_hp,
            regions: self.regions.clone(),
            bleeding_loss: self.bleeding_loss,
            bleed_rate_per_tick: self.bleed_rate_per_tick,
            suppression: self.suppression,
        }
    }
}

/// Long-term preload zone triggering irreversible full-precision soldier & `Life` simulation.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PreloadZone {
    pub center: WorldPos,
    pub radius_m: f32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum MandateCriterion {
    ReachArea { center: WorldPos, radius_m: f32 },
    HoldAreaNoRetreat { center: WorldPos, radius_m: f32 },
    NeutralizeUnit { target_unit_id: UnitId },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MandateStatus {
    Pending,
    Fulfilled,
    Violated,
}

/// Superior mandate issued to a player-controlled squad/platoon (NEVER hijacks player control).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct SuperiorMandate {
    pub mandate_id: u64,
    pub target_squad_id: UnitId,
    pub issued_tick: u64,
    pub deadline_tick: u64,
    pub title: String,
    pub criterion: MandateCriterion,
    pub status: MandateStatus,
}

/// Objective immutable disciplinary case file produced upon `SuperiorMandate` breach (consumed by Q-family).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DisciplinaryRecord {
    pub record_id: u64,
    pub mandate_id: u64,
    pub squad_id: UnitId,
    pub tick: u64,
    pub charge_code: String,
    pub summary: String,
}
