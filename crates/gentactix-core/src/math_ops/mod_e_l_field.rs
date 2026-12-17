//! `mod_e_l_field`: Bounded Local `Life` Field (`LifeFieldPatch`) with unique `l_field_id`,
//! 6 physiological/camp channels, `130.0m` (`33x33` cells) compact support, and Schmidt auction bidding.

use super::geometry_8m::{CellCoord, GridGeometry, WorldPos};
use super::mod_a_g_field::AuctionBid;
use crate::terrain::{TerrainGrid, TerrainKind};
use crate::time_machine::mix_time_unit_hash;
use crate::types::UnitId;
use rustc_hash::FxHashMap;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Direct command & Life-field boundary radius (`130.0m` = ~16 tactical 8m cells).
pub const LIFE_FIELD_RADIUS_M: f32 = 130.0;
/// Half-span of the local compact `LifeFieldPatch` (`[-16..=16]` -> `33x33` cells).
pub const LIFE_PATCH_HALF_CELLS: i32 = 16;
pub const LIFE_PATCH_DIM: usize = 33;

/// Six physiological & camp life channels inside a squad's `LifeFieldPatch`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LifeChannel {
    Latrine = 0,
    Food = 1,
    Sleep = 2,
    Medic = 3,
    Work = 4,
    Sentry = 5,
}

impl LifeChannel {
    pub const ALL: [Self; 6] = [
        Self::Latrine,
        Self::Food,
        Self::Sleep,
        Self::Medic,
        Self::Work,
        Self::Sentry,
    ];

    #[inline]
    pub const fn default_dwell_ticks(self) -> u16 {
        match self {
            Self::Latrine => 3, // 48s
            Self::Food => 4,    // 64s
            Self::Sleep => 8,   // 128s nap/rest cycle
            Self::Medic => 3,   // 48s
            Self::Work => 4,    // 64s
            Self::Sentry => 6,  // 96s watch shift
        }
    }
}

/// Four-dimensional physiological vector per individual soldier (`[bowel, hunger, fatigue, morale]`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct SoldierPhysio {
    pub bowel: f32,
    pub hunger: f32,
    pub fatigue: f32,
    pub morale: f32,
    /// Schmidt hysteresis latch flags `[bowel, hunger, fatigue]`.
    #[serde(default)]
    pub latched_urgent: [bool; 3],
}

impl Default for SoldierPhysio {
    fn default() -> Self {
        Self {
            bowel: 0.15,
            hunger: 0.20,
            fatigue: 0.15,
            morale: 0.85,
            latched_urgent: [false; 3],
        }
    }
}

impl SoldierPhysio {
    /// Deterministic staggered initial phase via `mix_time_unit_hash` so a 10-man squad
    /// never rushes to the latrine on the exact same tick.
    pub fn from_unit_hash(epoch_seconds: u64, callsign: &str) -> Self {
        let h = mix_time_unit_hash(epoch_seconds, callsign);
        let b = (((h & 0xFF) as f32) / 255.0) * 0.52;
        let hu = ((((h >> 8) & 0xFF) as f32) / 255.0) * 0.48;
        let fa = ((((h >> 16) & 0xFF) as f32) / 255.0) * 0.42;
        Self {
            bowel: b,
            hunger: hu,
            fatigue: fa,
            morale: 0.88,
            latched_urgent: [false; 3],
        }
    }

    /// Advances physiological needs over one 16s tick.
    pub fn tick_16s(&mut self, moving_or_working: bool) {
        let activity_mult = if moving_or_working { 1.6 } else { 1.0 };
        self.bowel = (self.bowel + 0.0085).clamp(0.0, 1.0);
        self.hunger = (self.hunger + 0.0065 * activity_mult).clamp(0.0, 1.0);
        self.fatigue = (self.fatigue + 0.0075 * activity_mult).clamp(0.0, 1.0);

        // Schmidt hysteresis thresholds (enter high, exit low)
        if self.bowel >= 0.72 {
            self.latched_urgent[0] = true;
        } else if self.bowel <= 0.18 {
            self.latched_urgent[0] = false;
        }

        if self.hunger >= 0.68 {
            self.latched_urgent[1] = true;
        } else if self.hunger <= 0.20 {
            self.latched_urgent[1] = false;
        }

        if self.fatigue >= 0.74 {
            self.latched_urgent[2] = true;
        } else if self.fatigue <= 0.22 {
            self.latched_urgent[2] = false;
        }
    }

    /// Computes urgency drive for a given `LifeChannel`.
    /// `bowel` has the steepest slope above threshold!
    pub fn channel_drive(&self, channel: LifeChannel, wounded: bool) -> f32 {
        match channel {
            LifeChannel::Latrine => {
                if self.bowel >= 0.72 || self.latched_urgent[0] {
                    1.8 + (self.bowel - 0.65).max(0.0) * 6.5 // Steepest slope!
                } else {
                    0.0
                }
            }
            LifeChannel::Food => {
                if self.hunger >= 0.68 || self.latched_urgent[1] {
                    0.95 + (self.hunger - 0.60).max(0.0) * 2.4
                } else {
                    0.0
                }
            }
            LifeChannel::Sleep => {
                if self.fatigue >= 0.74 || self.latched_urgent[2] {
                    1.05 + (self.fatigue - 0.65).max(0.0) * 2.8
                } else {
                    0.0
                }
            }
            LifeChannel::Medic => {
                if wounded {
                    2.6
                } else {
                    0.0
                }
            }
            LifeChannel::Work => {
                if !self.latched_urgent[0] && !self.latched_urgent[1] && !self.latched_urgent[2] {
                    0.42
                } else {
                    0.0
                }
            }
            LifeChannel::Sentry => {
                if self.fatigue < 0.65 && !self.latched_urgent[0] {
                    0.35
                } else {
                    0.0
                }
            }
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LifeSlotCell {
    pub channel: LifeChannel,
    pub cell: CellCoord,
    pub potential: f32,
    pub capacity: u16,
    #[serde(default)]
    pub committed_en_route: u16,
    #[serde(default)]
    pub actual_on_site: u16,
    #[serde(default)]
    pub filth: f32,
}

impl LifeSlotCell {
    #[inline]
    pub fn residual_capacity(&self) -> usize {
        let used = self.committed_en_route.saturating_add(self.actual_on_site);
        self.capacity.saturating_sub(used) as usize
    }
}

/// Bounded `33x33` (`130.0m` radius) local `Life` field bound to a squad/fireteam's `l_field_id`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LifeFieldPatch {
    pub l_field_id: u32,
    pub owner_squad_id: UnitId,
    pub center_pos: WorldPos,
    pub center_cell: CellCoord,
    /// Keyed by packed `u32` slot key `slot_key(local_dr, local_dc, channel)` (`0..8712`).
    pub slots: BTreeMap<u32, LifeSlotCell>,
}

impl LifeFieldPatch {
    #[inline]
    pub const fn slot_key(dr: i32, dc: i32, ch: LifeChannel) -> Option<u32> {
        if dr < -LIFE_PATCH_HALF_CELLS
            || dr > LIFE_PATCH_HALF_CELLS
            || dc < -LIFE_PATCH_HALF_CELLS
            || dc > LIFE_PATCH_HALF_CELLS
        {
            return None;
        }
        let local_idx = (((dr + LIFE_PATCH_HALF_CELLS) as u32) * (LIFE_PATCH_DIM as u32)
            + ((dc + LIFE_PATCH_HALF_CELLS) as u32))
            * 8
            + (ch as u32);
        Some(local_idx)
    }

    pub fn new(l_field_id: u32, owner_squad_id: UnitId, center_pos: WorldPos, geom: &GridGeometry) -> Self {
        let center_cell = geom.world_to_cell(center_pos).unwrap_or(CellCoord::new(0, 0));
        Self {
            l_field_id,
            owner_squad_id,
            center_pos,
            center_cell,
            slots: BTreeMap::new(),
        }
    }

    /// Translates the `Life` field center when its owning command node moves,
    /// shifting relative slots or re-anchoring cleanly within map bounds.
    pub fn relocate_center(&mut self, new_center: WorldPos, terrain: &TerrainGrid) {
        self.center_pos = new_center;
        if let Ok(nc) = terrain.geom.world_to_cell(new_center) {
            if nc != self.center_cell {
                self.center_cell = nc;
                self.slots.clear();
                self.seed_terrain_defaults(terrain);
            }
        }
    }

    /// Dual-track seeding: seeds terrain-aware camp slots inside the `33x33` patch
    /// when explicit facilities haven't filled a channel yet.
    pub fn seed_terrain_defaults(&mut self, terrain: &TerrainGrid) {
        // Deterministic offsets around squad anchor within 130m:
        // Latrine downwind/edge (-4, -4), Food near center (1, 0), Sleep in cover (-1, 1),
        // Medic sheltered (0, -2), Work (2, 1), Sentry perimeter (5, 0) & (-5, 0).
        let seeds: &[(i32, i32, LifeChannel, u16, f32)] = &[
            (-4, -4, LifeChannel::Latrine, 2, 1.25),
            (-4, -3, LifeChannel::Latrine, 2, 1.10),
            (1, 0, LifeChannel::Food, 4, 1.20),
            (-1, 1, LifeChannel::Sleep, 5, 1.15),
            (-2, 1, LifeChannel::Sleep, 5, 1.10),
            (0, -2, LifeChannel::Medic, 3, 1.40),
            (2, 1, LifeChannel::Work, 4, 0.90),
            (5, 0, LifeChannel::Sentry, 2, 1.00),
            (-5, 0, LifeChannel::Sentry, 2, 1.00),
        ];

        for &(dr, dc, ch, cap, base_pot) in seeds {
            let cell = CellCoord::new(self.center_cell.r + dr, self.center_cell.c + dc);
            let Ok(idx) = terrain.idx(cell) else {
                continue;
            };
            if terrain.kind[idx] == TerrainKind::Water {
                continue;
            }
            let cover_bonus = match ch {
                LifeChannel::Sleep | LifeChannel::Medic => terrain.kind[idx].cover_factor() * 0.4,
                LifeChannel::Sentry => (terrain.elevation_m[idx] * 0.01).clamp(0.0, 0.3),
                _ => 0.0,
            };
            let Some(skey) = Self::slot_key(dr, dc, ch) else {
                continue;
            };
            self.slots.entry(skey).or_insert(LifeSlotCell {
                channel: ch,
                cell,
                potential: base_pot + cover_bonus,
                capacity: cap,
                committed_en_route: 0,
                actual_on_site: 0,
                filth: 0.0,
            });
        }
    }

    /// Injects or boosts an explicit camp facility (`WorldInstanceRecord`) inside this `130.0m` patch.
    pub fn register_explicit_facility(
        &mut self,
        pos: WorldPos,
        channel: LifeChannel,
        capacity: u16,
        potential: f32,
        geom: &GridGeometry,
    ) -> bool {
        if pos.distance_to(self.center_pos) > LIFE_FIELD_RADIUS_M {
            return false;
        }
        let Ok(cell) = geom.world_to_cell(pos) else {
            return false;
        };
        let dr = cell.r - self.center_cell.r;
        let dc = cell.c - self.center_cell.c;
        let Some(skey) = Self::slot_key(dr, dc, channel) else {
            return false;
        };
        let slot = self.slots.entry(skey).or_insert(LifeSlotCell {
            channel,
            cell,
            potential,
            capacity: capacity.max(1),
            committed_en_route: 0,
            actual_on_site: 0,
            filth: 0.0,
        });
        slot.potential = slot.potential.max(potential);
        slot.capacity = slot.capacity.max(capacity.max(1));
        true
    }

    pub fn reset_transient_occupancy(&mut self) {
        for slot in self.slots.values_mut() {
            slot.committed_en_route = 0;
            slot.actual_on_site = 0;
        }
    }

    /// Boundary restoration gradient: if a soldier linked to this `l_field_id` drifts beyond
    /// `LIFE_FIELD_RADIUS_M` (`130.0m`), returns a pullback target inside the perimeter (`112.0m`).
    pub fn boundary_pullback_target(&self, soldier_pos: WorldPos) -> Option<WorldPos> {
        let dx = soldier_pos.x - self.center_pos.x;
        let dy = soldier_pos.y - self.center_pos.y;
        let dist = (dx * dx + dy * dy).sqrt();
        if dist <= LIFE_FIELD_RADIUS_M {
            return None;
        }
        let inv = 112.0 / dist.max(1.0);
        Some(WorldPos::new(
            self.center_pos.x + dx * inv,
            self.center_pos.y + dy * inv,
        ))
    }

    /// Generates deterministic integer-cost `AuctionBid`s for an idle soldier against this patch.
    /// `slot_keys_out` maps encoded synthetic `cell_idx` -> `(dr, dc, LifeChannel)`.
    #[allow(clippy::too_many_arguments)]
    pub fn append_auction_bids_for_soldier(
        &self,
        soldier_id: u32,
        soldier_pos: WorldPos,
        physio: &SoldierPhysio,
        wounded: bool,
        under_combat_alert: bool,
        geom: &GridGeometry,
        bids_out: &mut Vec<AuctionBid>,
        capacities_out: &mut FxHashMap<usize, usize>,
        slot_lookup_out: &mut BTreeMap<usize, (u32, u32, LifeChannel)>,
    ) {
        for (&skey, slot) in &self.slots {
            let ch = slot.channel;
            let rem = slot.residual_capacity();
            if rem == 0 {
                continue;
            }
            // Under combat alert: preempt Sleep, Food, Work, Idle/Sentry;
            // only Medic or critical bowel (>= 0.92) may still bid!
            if under_combat_alert {
                let allowed = ch == LifeChannel::Medic
                    || (ch == LifeChannel::Latrine && physio.bowel >= 0.92);
                if !allowed {
                    continue;
                }
            }

            let drive = physio.channel_drive(ch, wounded);
            if drive <= 0.05 {
                continue;
            }
            let Ok(center) = geom.cell_center_m(slot.cell) else {
                continue;
            };
            let dist_m = soldier_pos.distance_to(center);
            let filth_penalty = if ch == LifeChannel::Latrine {
                slot.filth * 40.0
            } else {
                0.0
            };
            // Inner product utility -> lower cost_fixed wins min-cost auction
            let utility = drive * slot.potential * 1000.0;
            let cost_fixed = (10_000.0 - utility + dist_m * 8.0 + filth_penalty)
                .round()
                .max(1.0) as i64;

            let synth_key = ((self.l_field_id as usize) << 16) | ((skey as usize) & 0xFFFF);

            capacities_out.insert(synth_key, rem);
            slot_lookup_out.insert(synth_key, (self.l_field_id, skey, ch));
            bids_out.push(AuctionBid {
                cost_fixed,
                unit_id: soldier_id,
                cell_idx: synth_key,
            });
        }
    }
}
