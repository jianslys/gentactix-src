//! Asymmetric Eulerian-Lagrangian micro-damage occlusion & P2M deterministic kernel.
//!
//! Strictly IEEE-754 cross-platform bit-deterministic:
//! - Uses ONLY basic arithmetic (`+`, `-`, `*`, `/`), `sqrt`, `abs`, `min`, `max`, `clamp`, `floor`.
//! - ZERO platform `libm` transcendental calls (`sin`, `cos`, `atan2`, `exp`, `powf`, `hypot`).
//! - ZERO explicit or implicit FMA (`mul_add`) contractions.
//! - Deterministic `BlastId`-ordered two-stage P2M merge (`Map-then-Deterministic-Merge`).

use serde::{Deserialize, Serialize};

/// Canonical tactical Eulerian cell size in meters (`TACTICAL_CELL_SIZE_M = 8.0`).
pub const DELTA: f64 = 8.0;
/// Exact binary reciprocal of `DELTA` (`1.0 / 8.0 = 0.125`).
pub const INV_DELTA: f64 = 0.125;
/// Minimum horizontal ray distance (meters) below which direct-hit zero-occlusion branch triggers.
pub const MIN_RAY_DIST_M: f64 = 1e-3;
/// Minimum target posture height (meters) below which occlusion degenerates safely to `0.0`.
pub const MIN_POSTURE_HEIGHT_M: f64 = 1e-6;
/// Maximum air-blast overpressure shielding behind a rigid barrier due to top/lateral bypass waves.
pub const MAX_BLAST_DIFFRACTION_SHIELDING: f64 = 0.70;

const S_EPS: f64 = 1e-9;

/// Compactly supported radial micro-terrain / micro-cover profile.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Default, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MicroProfile {
    /// `alpha = 0.5`: `f(u) = sqrt(1 - u^2)` — exact closed-form quadratic grazing solution.
    SemiEllipsoid,
    /// `alpha = 1.0`: `f(u) = 1 - u^2` — exact closed-form quadratic grazing solution.
    Paraboloid,
    /// 2D Wendland `C^2` kernel `(1 - r)_+^4 * (4r + 1)` — origin-singularity-free bracketed Newton.
    #[default]
    WendlandC2,
}

/// Continuous Lagrangian micro-terrain or micro-cover particle (`r_p` typically `1m..8m`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct ObstacleParticle {
    pub x: f64,
    pub y: f64,
    pub r: f64,
    pub inv_r2: f64,
    /// Positive vertical amplitude `d_k > 0` (depth for craters, height for convex cover).
    pub depth: f64,
    /// `-1.0` for concave crater/foxhole depression, `+1.0` for convex cover/rock/berm.
    pub sign: f64,
    pub profile: MicroProfile,
}

impl ObstacleParticle {
    /// Constructs a validated `ObstacleParticle` with precomputed `inv_r2`.
    #[inline]
    pub fn new(x: f64, y: f64, r: f64, depth: f64, sign: f64, profile: MicroProfile) -> Self {
        let safe_r = if r.is_finite() && r > 0.0 { r } else { 0.0 };
        let safe_d = if depth.is_finite() && depth > 0.0 { depth } else { 0.0 };
        let inv_r2 = if safe_r > 1e-12 {
            1.0 / (safe_r * safe_r)
        } else {
            0.0
        };
        let norm_sign = if sign < 0.0 { -1.0 } else { 1.0 };
        Self {
            x,
            y,
            r: safe_r,
            inv_r2,
            depth: safe_d,
            sign: norm_sign,
            profile,
        }
    }

    /// Convenience constructor for a concave crater (`sign = -1.0`).
    #[inline]
    pub fn crater(x: f64, y: f64, r: f64, depth: f64, profile: MicroProfile) -> Self {
        Self::new(x, y, r, depth, -1.0, profile)
    }

    /// Convenience constructor for a convex rock/berm/fortification (`sign = +1.0`).
    #[inline]
    pub fn convex_cover(x: f64, y: f64, r: f64, height: f64, profile: MicroProfile) -> Self {
        Self::new(x, y, r, height, 1.0, profile)
    }
}

/// Canonical Lagrangian blast source for deterministic P2M projection.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BlastEvent {
    pub id: u32,
    pub x: f64,
    pub y: f64,
    /// Absolute detonation elevation `z_b` (meters).
    pub z_abs: f64,
    /// Detonation height above local datum `\tilde{z}_b = z_b - z_0(x_b)` (meters).
    pub z_agl: f64,
    /// Residual energy / hazard / threat scalar to deposit into the Eulerian grid.
    pub e_residual: f64,
    /// Optional APIC scalar gradient dQ/dx (set to `0.0` for isotropic blasts).
    pub grad_x: f64,
    /// Optional APIC scalar gradient dQ/dy (set to `0.0` for isotropic blasts).
    pub grad_y: f64,
}

/// Precomputed `3x3` quadratic B-spline (`N_2`) deposit stencil anchored in ghost-halo coordinates.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct P2mDeposit3x3 {
    /// Leftmost halo column index (`i0_x`, corresponding to physical column `i0_x - 1`).
    pub base_gx: usize,
    /// Topmost halo row index (`i0_y`, corresponding to physical row `i0_y - 1`).
    pub base_gy: usize,
    /// Stencil values indexed as `vals[dx][dy]` for `dx, dy in 0..3`.
    pub vals: [[f64; 3]; 3],
}

/// Reusable 1-cell ghost-halo `f64` accumulation grid (`stride_x = nx_phys + 2`, `ny_halo = ny_phys + 2`).
#[derive(Debug, Clone, PartialEq)]
pub struct P2mHaloGrid {
    pub nx_phys: usize,
    pub ny_phys: usize,
    pub stride_x: usize,
    pub data: Vec<f64>,
}

impl P2mHaloGrid {
    pub fn new(nx_phys: usize, ny_phys: usize) -> Self {
        let stride_x = nx_phys + 2;
        let len = stride_x * (ny_phys + 2);
        Self {
            nx_phys,
            ny_phys,
            stride_x,
            data: vec![0.0; len],
        }
    }

    #[inline]
    pub fn clear(&mut self) {
        self.data.fill(0.0);
    }

    #[inline]
    pub fn scatter_ordered(&mut self, deposits_ordered_by_id: &[P2mDeposit3x3]) {
        scatter_p2m_deterministic(deposits_ordered_by_id, &mut self.data, self.stride_x);
    }

    /// Extracts physical interior `[1..=ny_phys][1..=nx_phys]` into `dst_phys` (`ny_phys * nx_phys`),
    /// discarding the outer 1-cell ghost halo (open absorbing boundary).
    #[inline]
    pub fn commit_absorbing_add_f32(&self, dst_phys: &mut [f32]) {
        commit_p2m_halo_absorbing_f32(&self.data, self.nx_phys, self.ny_phys, dst_phys);
    }

    /// Computes total zeroth moment (mass/energy sum) over the full halo-extended grid.
    pub fn zeroth_moment_full(&self) -> f64 {
        let mut sum = 0.0_f64;
        for &v in &self.data {
            sum += v;
        }
        sum
    }

    /// Computes first moment `(sum x_i * q_i, sum y_i * q_i)` over the full halo-extended grid
    /// relative to grid origin `(origin_x, origin_y)`.
    pub fn first_moment_full(&self, origin_x: f64, origin_y: f64) -> (f64, f64) {
        let mut mx = 0.0_f64;
        let mut my = 0.0_f64;
        let ny_halo = self.ny_phys + 2;
        for gy in 0..ny_halo {
            let cy = origin_y + ((gy as isize - 1) as f64 + 0.5) * DELTA;
            let row = gy * self.stride_x;
            for gx in 0..self.stride_x {
                let q = self.data[row + gx];
                if q != 0.0 {
                    let cx = origin_x + ((gx as isize - 1) as f64 + 0.5) * DELTA;
                    mx += cx * q;
                    my += cy * q;
                }
            }
        }
        (mx, my)
    }
}

#[inline]
fn sanitize_f64(v: f64) -> f64 {
    if v == 0.0 {
        0.0
    } else {
        v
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

/// Evaluates `obstacle_max_local_slope` and also returns the winning ray parameter `s* in (0, 1]`.
#[allow(clippy::too_many_arguments)]
#[inline]
fn obstacle_max_local_slope_with_s(
    bx: f64,
    by: f64,
    zb_agl: f64,
    vx: f64,
    vy: f64,
    dist: f64,
    inv_d2: f64,
    obs: &ObstacleParticle,
) -> Option<(f64, f64)> {
    if !dist.is_finite()
        || dist < MIN_RAY_DIST_M
        || !inv_d2.is_finite()
        || inv_d2 <= 0.0
        || !bx.is_finite()
        || !by.is_finite()
        || !zb_agl.is_finite()
        || !vx.is_finite()
        || !vy.is_finite()
        || !obs.r.is_finite()
        || obs.r <= 1e-12
        || !obs.depth.is_finite()
        || obs.depth <= 1e-12
    {
        return None;
    }

    let dx = obs.x - bx;
    let dy = obs.y - by;
    let sc = (dx * vx + dy * vy) * inv_d2;
    let d_b2 = dx * dx + dy * dy;
    let b_perp2 = (d_b2 - sc * sc * dist * dist).max(0.0);
    let r2 = obs.r * obs.r;
    if b_perp2 >= r2 {
        return None; // O(1) fast rejection: ray misses compact support
    }

    let rho = (r2 - b_perp2).sqrt();
    if rho <= 1e-12 {
        return None;
    }
    let delta_s = rho / dist;
    let s_in = sc - delta_s;
    let s_out = sc + delta_s;
    if s_out <= S_EPS || s_in >= 1.0 {
        return None; // Support lies completely outside ray (0, 1)
    }

    // A concave crater containing neither source nor target cannot project shadow above flat datum.
    if obs.sign < 0.0 && s_in > S_EPS && s_out < 1.0 {
        return None;
    }

    let u_min = if s_in < S_EPS { (S_EPS - sc) / delta_s } else { -1.0 };
    let u_max = if s_out > 1.0 { (1.0 - sc) / delta_s } else { 1.0 };
    if u_min > u_max {
        return None;
    }
    let eta = sc / delta_s;
    let inv_r2 = if obs.inv_r2 > 0.0 && obs.inv_r2.is_finite() {
        obs.inv_r2
    } else {
        1.0 / r2
    };
    let b_rat2 = (b_perp2 * inv_r2).clamp(0.0, 1.0);
    let c_ratio = (1.0 - b_rat2).max(1e-15); // (rho / r_k)^2 in (0, 1]

    match obs.profile {
        MicroProfile::SemiEllipsoid => {
            if obs.sign < 0.0 {
                // Both endpoints inside a convex-walled concave bowl: unobstructed LOS.
                if s_in <= S_EPS && s_out >= 1.0 {
                    return None;
                }
                let s_rim = if s_in > S_EPS { s_in } else { s_out.min(1.0) };
                return Some((-zb_agl / s_rim, s_rim));
            }
            let h_eff = obs.depth * c_ratio.sqrt();
            let eval_u = |u: f64| -> (f64, f64) {
                let f_val = (1.0 - u * u).max(0.0).sqrt();
                let s = (sc + delta_s * u).max(S_EPS);
                ((h_eff * f_val - zb_agl) / s, s)
            };
            let mut best = eval_u(u_min);
            let end_val = eval_u(u_max);
            if end_val.0 > best.0 {
                best = end_val;
            }
            let gam = zb_agl / h_eff;
            let denom = eta * eta + gam * gam;
            if denom > 1e-15 {
                let disc = (denom - 1.0).max(0.0).sqrt();
                let u_star = ((-eta + gam * disc) / denom).clamp(u_min, u_max);
                let cand = eval_u(u_star);
                if cand.0 > best.0 {
                    best = cand;
                }
            }
            Some(best)
        }
        MicroProfile::Paraboloid => {
            if obs.sign < 0.0 {
                if s_in <= S_EPS && s_out >= 1.0 {
                    return None;
                }
                let s_rim = if s_in > S_EPS { s_in } else { s_out.min(1.0) };
                return Some((-zb_agl / s_rim, s_rim));
            }
            let h_eff = obs.depth * c_ratio;
            let eval_u = |u: f64| -> (f64, f64) {
                let f_val = (1.0 - u * u).max(0.0);
                let s = (sc + delta_s * u).max(S_EPS);
                ((h_eff * f_val - zb_agl) / s, s)
            };
            let mut best = eval_u(u_min);
            let end_val = eval_u(u_max);
            if end_val.0 > best.0 {
                best = end_val;
            }
            let gam = zb_agl / h_eff;
            let disc = (eta * eta + gam - 1.0).max(0.0).sqrt();
            let u_star = (-eta + disc).clamp(u_min, u_max);
            let cand = eval_u(u_star);
            if cand.0 > best.0 {
                best = cand;
            }
            Some(best)
        }
        MicroProfile::WendlandC2 => {
            // Origin r-cancellation bracketed Newton solver (captures convex hill & concave inner shoulder).
            let gam = obs.sign * zb_agl / obs.depth;
            let r_inf = 0.125 * (1.0 + (1.0 + 48.0 * b_rat2).sqrt());
            let u_inf = ((r_inf * r_inf - b_rat2).max(0.0) / c_ratio).sqrt().min(1.0);

            let (mut lo, mut hi) = if obs.sign < 0.0 {
                if zb_agl >= 0.0 {
                    (u_min.max(-1.0), u_max.min(-u_inf))
                } else {
                    (u_min.max(u_inf), u_max.min(1.0))
                }
            } else {
                // Interior local maximum on a convex Wendland cap strictly satisfies f''(u) <= 0 <=> |u| <= u_inf.
                (u_min.max(-u_inf), u_max.min(u_inf))
            };

            let eval_u = |u: f64| -> (f64, f64) {
                let r = (b_rat2 + c_ratio * u * u).sqrt().min(1.0);
                let omr = 1.0 - r;
                let omr2 = omr * omr;
                let psi = omr2 * omr2 * (4.0 * r + 1.0);
                let s = (sc + delta_s * u).max(S_EPS);
                ((obs.sign * obs.depth * psi - zb_agl) / s, s)
            };

            let mut best = eval_u(u_min);
            let end_val = eval_u(u_max);
            if end_val.0 > best.0 {
                best = end_val;
            }

            if lo < hi {
                let mut u = 0.5 * (lo + hi);
                for _ in 0..8 {
                    let r = (b_rat2 + c_ratio * u * u).sqrt().min(1.0);
                    let omr = 1.0 - r;
                    let omr2 = omr * omr;
                    let omr3 = omr2 * omr;
                    let f = omr2 * omr2 * (4.0 * r + 1.0);
                    let fp = -20.0 * c_ratio * u * omr3;
                    let u2_over_r = if r > 1e-14 { (u * u) / r } else { 0.0 };
                    let fpp = -20.0 * c_ratio * omr2 * (omr - 3.0 * c_ratio * u2_over_r);

                    let g = (eta + u) * fp - f + gam;
                    let gp = (eta + u) * fpp;

                    if obs.sign < 0.0 {
                        if g < 0.0 {
                            lo = u;
                        } else {
                            hi = u;
                        }
                    } else if g > 0.0 {
                        lo = u;
                    } else {
                        hi = u;
                    }

                    let u_next = if gp.abs() > 1e-14 {
                        let cand = u - g / gp;
                        if cand > lo && cand < hi {
                            cand
                        } else {
                            0.5 * (lo + hi)
                        }
                    } else {
                        0.5 * (lo + hi)
                    };
                    if (u_next - u).abs() < 1e-12 {
                        u = u_next;
                        break;
                    }
                    u = u_next;
                }
                let cand = eval_u(u);
                if cand.0 > best.0 {
                    best = cand;
                }
            }
            Some(best)
        }
    }
}

/// Proposition 1: Maximum local climb slope `(\Delta z(s*) - \tilde{z}_b) / s*` (meters)
/// for a single compactly supported micro-terrain particle along ray `(bx, by) -> (bx+vx, by+vy)`.
#[allow(clippy::too_many_arguments)]
#[inline]
pub fn obstacle_max_local_slope(
    bx: f64,
    by: f64,
    zb_agl: f64,
    vx: f64,
    vy: f64,
    dist: f64,
    inv_d2: f64,
    obs: &ObstacleParticle,
) -> Option<f64> {
    obstacle_max_local_slope_with_s(bx, by, zb_agl, vx, vy, dist, inv_d2, obs).map(|(slope, _)| slope)
}

#[derive(Clone, Copy)]
struct ActiveRayObstacle {
    obs: ObstacleParticle,
    idx: usize,
    sc: f64,
    inv_delta_s: f64,
    s_in: f64,
    s_out: f64,
    s_lo: f64,
    s_hi: f64,
    b_rat2: f64,
    c_ratio: f64,
}

impl ActiveRayObstacle {
    /// Evaluates `(dz, dz/ds, d2z/ds2)` at ray parameter `s`.
    #[inline]
    fn eval_dz_and_derivs(&self, s: f64) -> (f64, f64, f64) {
        if s <= self.s_in || s >= self.s_out {
            return (0.0, 0.0, 0.0);
        }
        let u = (s - self.sc) * self.inv_delta_s;
        let u2 = u * u;
        if u2 >= 1.0 {
            return (0.0, 0.0, 0.0);
        }
        let inv_ds = self.inv_delta_s;
        let inv_ds2 = inv_ds * inv_ds;
        match self.obs.profile {
            MicroProfile::SemiEllipsoid => {
                let amp = self.obs.sign * self.obs.depth * self.c_ratio.sqrt();
                let one_m_u2 = (1.0 - u2).max(1e-12);
                let w = one_m_u2.sqrt();
                let dz = amp * w;
                let dz_p = amp * (-u / w) * inv_ds;
                let dz_pp = amp * (-1.0 / (one_m_u2 * w)) * inv_ds2;
                (dz, dz_p, dz_pp)
            }
            MicroProfile::Paraboloid => {
                let amp = self.obs.sign * self.obs.depth * self.c_ratio;
                let dz = amp * (1.0 - u2);
                let dz_p = amp * (-2.0 * u) * inv_ds;
                let dz_pp = amp * (-2.0) * inv_ds2;
                (dz, dz_p, dz_pp)
            }
            MicroProfile::WendlandC2 => {
                let amp = self.obs.sign * self.obs.depth;
                let r = (self.b_rat2 + self.c_ratio * u2).sqrt().min(1.0);
                let omr = 1.0 - r;
                let omr2 = omr * omr;
                let omr3 = omr2 * omr;
                let dz = amp * (omr2 * omr2 * (4.0 * r + 1.0));
                let fp = -20.0 * self.c_ratio * u * omr3;
                let u2_over_r = if r > 1e-14 { u2 / r } else { 0.0 };
                let fpp = -20.0 * self.c_ratio * omr2 * (omr - 3.0 * self.c_ratio * u2_over_r);
                (dz, amp * fp * inv_ds, amp * fpp * inv_ds2)
            }
        }
    }
}

/// Evaluates the exact global maximum local climb slope across a slice of micro-terrain particles,
/// automatically merging weakly overlapping ray-support intervals into connected clusters and solving
/// composite profiles `Delta z(s) = sum_{k in C} Delta z_k(s)` with safeguarded damped Newton (<= 6 steps).
pub fn obstacles_max_local_slope_clustered(
    bx: f64,
    by: f64,
    zb_agl: f64,
    tx: f64,
    ty: f64,
    obstacles: &[ObstacleParticle],
) -> Option<f64> {
    if obstacles.is_empty()
        || !bx.is_finite()
        || !by.is_finite()
        || !zb_agl.is_finite()
        || !tx.is_finite()
        || !ty.is_finite()
    {
        return None;
    }
    let vx = tx - bx;
    let vy = ty - by;
    let d2 = vx * vx + vy * vy;
    let dist = d2.sqrt();
    if !dist.is_finite() || dist < MIN_RAY_DIST_M {
        return None;
    }
    let inv_d2 = 1.0 / d2;

    let mut active: Vec<ActiveRayObstacle> = Vec::new();
    for (idx, obs) in obstacles.iter().enumerate() {
        if !obs.r.is_finite() || obs.r <= 1e-12 || !obs.depth.is_finite() || obs.depth <= 1e-12 {
            continue;
        }
        let dx = obs.x - bx;
        let dy = obs.y - by;
        let sc = (dx * vx + dy * vy) * inv_d2;
        let d_b2 = dx * dx + dy * dy;
        let b_perp2 = (d_b2 - sc * sc * d2).max(0.0);
        let r2 = obs.r * obs.r;
        if b_perp2 >= r2 {
            continue;
        }
        let rho = (r2 - b_perp2).sqrt();
        if rho <= 1e-12 {
            continue;
        }
        let delta_s = rho / dist;
        let s_in = sc - delta_s;
        let s_out = sc + delta_s;
        if s_out <= S_EPS || s_in >= 1.0 {
            continue;
        }
        let s_lo = s_in.max(S_EPS);
        let s_hi = s_out.min(1.0);
        if s_lo > s_hi {
            continue;
        }
        let inv_r2 = if obs.inv_r2 > 0.0 && obs.inv_r2.is_finite() {
            obs.inv_r2
        } else {
            1.0 / r2
        };
        let b_rat2 = (b_perp2 * inv_r2).clamp(0.0, 1.0);
        let c_ratio = (1.0 - b_rat2).max(1e-15);
        active.push(ActiveRayObstacle {
            obs: *obs,
            idx,
            sc,
            inv_delta_s: 1.0 / delta_s,
            s_in,
            s_out,
            s_lo,
            s_hi,
            b_rat2,
            c_ratio,
        });
    }

    if active.is_empty() {
        return None;
    }

    // Deterministic interval ordering by (s_lo, s_hi, original index).
    active.sort_unstable_by(|a, b| {
        a.s_lo
            .total_cmp(&b.s_lo)
            .then_with(|| a.s_hi.total_cmp(&b.s_hi))
            .then_with(|| a.idx.cmp(&b.idx))
    });

    let mut global_best: Option<f64> = None;
    let mut start = 0usize;
    while start < active.len() {
        let mut end = start + 1;
        let cluster_lo = active[start].s_lo;
        let mut cluster_hi = active[start].s_hi;
        while end < active.len() && active[end].s_lo < cluster_hi - 1e-12 {
            if active[end].s_hi > cluster_hi {
                cluster_hi = active[end].s_hi;
            }
            end += 1;
        }

        let cluster = &active[start..end];
        let cluster_slope = if cluster.len() == 1 {
            obstacle_max_local_slope(bx, by, zb_agl, vx, vy, dist, inv_d2, &cluster[0].obs)
        } else {
            solve_overlapping_cluster_slope(
                bx, by, zb_agl, vx, vy, dist, inv_d2, cluster, cluster_lo, cluster_hi,
            )
        };

        if let Some(val) = cluster_slope {
            if val.is_finite() {
                global_best = Some(match global_best {
                    Some(prev) => prev.max(val),
                    None => val,
                });
            }
        }
        start = end;
    }

    global_best
}

#[allow(clippy::too_many_arguments)]
fn solve_overlapping_cluster_slope(
    bx: f64,
    by: f64,
    zb_agl: f64,
    vx: f64,
    vy: f64,
    dist: f64,
    inv_d2: f64,
    cluster: &[ActiveRayObstacle],
    cluster_lo: f64,
    cluster_hi: f64,
) -> Option<f64> {
    // Pure intermediate concave cluster containing neither endpoint cannot project above flat datum.
    let all_intermediate_craters = cluster
        .iter()
        .all(|a| a.obs.sign < 0.0 && a.s_in > S_EPS && a.s_out < 1.0);
    if all_intermediate_craters {
        return None;
    }

    let eval_cluster = |s: f64| -> (f64, f64, f64) {
        let mut dz = 0.0_f64;
        let mut dz_p = 0.0_f64;
        let mut dz_pp = 0.0_f64;
        for item in cluster {
            let (z, zp, zpp) = item.eval_dz_and_derivs(s);
            dz += z;
            dz_p += zp;
            dz_pp += zpp;
        }
        (dz, dz_p, dz_pp)
    };
    let eval_phi = |s: f64| -> f64 {
        let sc = s.clamp(cluster_lo, cluster_hi);
        let (dz, _, _) = eval_cluster(sc);
        (dz - zb_agl) / sc
    };

    let mut best = eval_phi(cluster_lo).max(eval_phi(cluster_hi));
    let span = (cluster_hi - cluster_lo).max(1e-12);

    // Collect deterministic seed set: isolated cut points, member endpoints, centers, and adjacent midpoints.
    let mut seeds: Vec<f64> = Vec::with_capacity(cluster.len() * 4 + 2);
    seeds.push(0.5 * (cluster_lo + cluster_hi));
    for item in cluster {
        best = best.max(eval_phi(item.s_lo)).max(eval_phi(item.s_hi));
        let sc_clamped = item.sc.clamp(cluster_lo, cluster_hi);
        best = best.max(eval_phi(sc_clamped));
        seeds.push(sc_clamped);
        if let Some((_, s_iso)) =
            obstacle_max_local_slope_with_s(bx, by, zb_agl, vx, vy, dist, inv_d2, &item.obs)
        {
            seeds.push(s_iso.clamp(cluster_lo, cluster_hi));
        }
    }
    for pair in cluster.windows(2) {
        let mid = (0.5 * (pair[0].sc + pair[1].sc)).clamp(cluster_lo, cluster_hi);
        seeds.push(mid);
    }

    // Multi-start safeguarded damped Newton (<= 6 steps) on G(s) = s * dz'(s) - dz(s) + zb_agl = 0.
    for s0 in seeds {
        let mut s = s0;
        for _ in 0..6 {
            let (dz, dz_p, dz_pp) = eval_cluster(s);
            let phi_cur = (dz - zb_agl) / s;
            if phi_cur > best {
                best = phi_cur;
            }
            let g = s * dz_p - dz + zb_agl;
            if g.abs() < 1e-12 {
                break;
            }
            let gp = s * dz_pp;
            if gp.abs() <= 1e-14 {
                break;
            }
            let raw_step = (g / gp).clamp(-0.35 * span, 0.35 * span);
            let mut step = raw_step;
            let mut accepted = false;
            for _ in 0..4 {
                let s_cand = (s - step).clamp(cluster_lo, cluster_hi);
                let (cz, cz_p, _) = eval_cluster(s_cand);
                let cg = s_cand * cz_p - cz + zb_agl;
                let cphi = (cz - zb_agl) / s_cand;
                if cphi > best {
                    best = cphi;
                }
                if cg.abs() < g.abs() || cphi > phi_cur {
                    let diff = (s_cand - s).abs();
                    s = s_cand;
                    accepted = true;
                    if diff < 1e-12 {
                        break;
                    }
                    break;
                }
                step *= 0.5;
            }
            if !accepted {
                break;
            }
        }
        best = best.max(eval_phi(s));
    }

    Some(best)
}

/// Proposition 1: Transcendental-free algebraic strip solid-angle occlusion `S_strip in [0, 1]`.
///
/// `max_total_slope = m0 + max_local_slope`, where `m0 = z_0(x_t) - z_0(x_b)`.
/// Naturally cross-platform IEEE-754 bit-deterministic (only `+`, `-`, `*`, `/`, `sqrt`).
#[inline]
pub fn solid_angle_occlusion_strip(
    dist: f64,
    z_b_abs: f64,
    z_t_abs: f64,
    h_posture: f64,
    max_total_slope: f64,
) -> f64 {
    if !dist.is_finite()
        || dist < MIN_RAY_DIST_M
        || !h_posture.is_finite()
        || h_posture <= MIN_POSTURE_HEIGHT_M
        || !z_b_abs.is_finite()
        || !z_t_abs.is_finite()
        || !max_total_slope.is_finite()
    {
        return 0.0;
    }
    let z_top = z_t_abs + h_posture;
    let z_shad = (z_b_abs + max_total_slope).clamp(z_t_abs, z_top);
    if z_shad <= z_t_abs {
        return 0.0;
    }
    if z_shad >= z_top {
        return 1.0;
    }
    let d2 = dist * dist;
    let sin_theta = |v: f64| -> f64 { v / (d2 + v * v).sqrt() };
    let s1 = sin_theta(z_t_abs - z_b_abs);
    let ss = sin_theta(z_shad - z_b_abs);
    let s2 = sin_theta(z_top - z_b_abs);
    let denom = s2 - s1;
    if denom.abs() <= 1e-15 {
        return 0.0;
    }
    sanitize_f64(((ss - s1) / denom).clamp(0.0, 1.0))
}

/// Evaluates the superimposed micro-terrain elevation offset `Delta z(x, y)` (meters)
/// at a point `(x, y)` from a slice of compactly supported Lagrangian particles.
#[inline]
pub fn micro_elevation_delta(x: f64, y: f64, obstacles: &[ObstacleParticle]) -> f64 {
    let mut dz = 0.0_f64;
    for obs in obstacles {
        if !obs.r.is_finite() || obs.r <= 1e-12 || !obs.depth.is_finite() || obs.depth <= 1e-12 {
            continue;
        }
        let dx = x - obs.x;
        let dy = y - obs.y;
        let d2 = dx * dx + dy * dy;
        let r2 = obs.r * obs.r;
        if d2 >= r2 {
            continue;
        }
        let inv_r2 = if obs.inv_r2 > 0.0 && obs.inv_r2.is_finite() {
            obs.inv_r2
        } else {
            1.0 / r2
        };
        let q2 = (d2 * inv_r2).clamp(0.0, 1.0);
        let val = match obs.profile {
            MicroProfile::SemiEllipsoid => obs.sign * obs.depth * (1.0 - q2).max(0.0).sqrt(),
            MicroProfile::Paraboloid => obs.sign * obs.depth * (1.0 - q2).max(0.0),
            MicroProfile::WendlandC2 => {
                let r = q2.sqrt().min(1.0);
                let omr = 1.0 - r;
                let omr2 = omr * omr;
                obs.sign * obs.depth * omr2 * omr2 * (4.0 * r + 1.0)
            }
        };
        dz += val;
    }
    sanitize_f64(dz)
}

/// Result of continuous Lagrangian point-to-point micro-cover occlusion evaluation.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct MicroOcclusionResult {
    /// Straight-line fragment/bullet solid-angle occlusion `S_strip in [0, 1]`.
    pub s_strip: f64,
    /// Air-blast overpressure diffraction shielding `S_blast in [0, 0.70]`.
    pub s_blast: f64,
    /// Micro-terrain elevation delta at the target position (meters).
    pub target_micro_dz: f64,
}

/// Evaluates continuous point-to-point micro-terrain occlusion (`S_strip` and blast diffraction `S_blast`)
/// from a slice of candidate Lagrangian obstacle particles, with zero dependence on 8m `cover_bonus`.
#[allow(clippy::too_many_arguments)]
pub fn evaluate_micro_occlusion_from_obstacles(
    bx: f64,
    by: f64,
    z0_b: f64,
    z_b_abs: f64,
    tx: f64,
    ty: f64,
    z0_t: f64,
    h_posture: f64,
    obstacles: &[ObstacleParticle],
) -> MicroOcclusionResult {
    if obstacles.is_empty() || !h_posture.is_finite() || h_posture <= MIN_POSTURE_HEIGHT_M {
        return MicroOcclusionResult::default();
    }
    let vx = tx - bx;
    let vy = ty - by;
    let d2 = vx * vx + vy * vy;
    let dist = d2.sqrt();
    if !dist.is_finite() || dist < MIN_RAY_DIST_M {
        return MicroOcclusionResult::default();
    }

    let target_micro_dz = micro_elevation_delta(tx, ty, obstacles);
    let z_t_abs = z0_t + target_micro_dz;
    let zb_agl = z_b_abs - z0_b;
    let m0 = z0_t - z0_b;

    let Some(max_local_slope) =
        obstacles_max_local_slope_clustered(bx, by, zb_agl, tx, ty, obstacles)
    else {
        return MicroOcclusionResult {
            s_strip: 0.0,
            s_blast: 0.0,
            target_micro_dz,
        };
    };

    let s_strip =
        solid_angle_occlusion_strip(dist, z_b_abs, z_t_abs, h_posture, m0 + max_local_slope);
    if s_strip <= 0.0 {
        return MicroOcclusionResult {
            s_strip: 0.0,
            s_blast: 0.0,
            target_micro_dz,
        };
    }

    // Identify dominant shielding particle along the ray to parameterize bypass-wave diffraction.
    let inv_d2 = 1.0 / d2;
    let mut dom_slope = f64::NEG_INFINITY;
    let mut dom_width = 0.0_f64;
    let mut dom_height = 0.0_f64;
    let mut dom_rear = 0.0_f64;
    for obs in obstacles {
        if let Some((sl, s_star)) =
            obstacle_max_local_slope_with_s(bx, by, zb_agl, vx, vy, dist, inv_d2, obs)
        {
            if sl > dom_slope {
                dom_slope = sl;
                dom_width = 2.0 * obs.r;
                dom_height = obs.depth;
                dom_rear = ((1.0 - s_star) * dist).max(0.0);
            }
        }
    }
    let s_blast = if dom_height > 1e-6 {
        blast_diffraction_shielding(s_strip, dom_width, dom_height, dom_rear)
    } else {
        0.0
    };

    MicroOcclusionResult {
        s_strip,
        s_blast,
        target_micro_dz,
    }
}

/// Decouples air-blast overpressure diffraction shielding from straight-line fragment occlusion.
///
/// Rigid barriers cap peak overpressure reduction around `70%` inside the `3h` rear zone and lose
/// effectiveness for narrow barriers (`width < 3h`) or far behind the barrier (`rear_dist > 3h`)
/// due to top and lateral bypass wave convergence. Purely algebraic (zero `libm`).
#[inline]
pub fn blast_diffraction_shielding(
    s_strip: f64,
    obstacle_width_m: f64,
    obstacle_height_m: f64,
    rear_dist_m: f64,
) -> f64 {
    if !s_strip.is_finite()
        || s_strip <= 0.0
        || !obstacle_height_m.is_finite()
        || obstacle_height_m <= 1e-6
    {
        return 0.0;
    }
    let w = if obstacle_width_m.is_finite() && obstacle_width_m > 0.0 {
        obstacle_width_m
    } else {
        0.0
    };
    let rear = if rear_dist_m.is_finite() && rear_dist_m > 0.0 {
        rear_dist_m
    } else {
        0.0
    };
    let aspect = (w / (3.0 * obstacle_height_m)).clamp(0.15, 1.0);
    let rear_h = rear / obstacle_height_m;
    let rear_factor = if rear_h <= 3.0 {
        1.0
    } else {
        1.0 / (1.0 + 0.35 * (rear_h - 3.0))
    };
    let s = s_strip.clamp(0.0, 1.0);
    sanitize_f64(
        (s * MAX_BLAST_DIFFRACTION_SHIELDING * aspect * rear_factor)
            .clamp(0.0, MAX_BLAST_DIFFRACTION_SHIELDING),
    )
}

/// Proposition 4: 1D quadratic B-spline `N_2` (`M_3` / TSC) branchless 3-point weights, `xi in [-0.5, 0.5]`.
#[inline]
pub fn n2_weights_1d(xi: f64) -> [f64; 3] {
    let a = 0.5 - xi;
    let b = 0.5 + xi;
    [
        sanitize_f64(0.5 * a * a),
        sanitize_f64(0.75 - xi * xi),
        sanitize_f64(0.5 * b * b),
    ]
}

/// Proposition 4: Builds a `3x3` `N_2` P2M deposit stencil anchored in 1-cell ghost-halo coordinates,
/// with Barth-Jespersen positivity-preserving APIC slope limiting (`origin = [0.0, 0.0]`).
#[inline]
pub fn build_p2m_deposit(b: &BlastEvent, nx_phys: usize, ny_phys: usize) -> P2mDeposit3x3 {
    build_p2m_deposit_with_origin(b, nx_phys, ny_phys, 0.0, 0.0)
}

/// Origin-aware variant of `build_p2m_deposit` for grids with non-zero `GridGeometry.origin_m`.
#[inline]
pub fn build_p2m_deposit_with_origin(
    b: &BlastEvent,
    nx_phys: usize,
    ny_phys: usize,
    origin_x: f64,
    origin_y: f64,
) -> P2mDeposit3x3 {
    if nx_phys == 0 || ny_phys == 0 || !b.e_residual.is_finite() || b.e_residual <= 0.0 {
        return P2mDeposit3x3 {
            base_gx: 0,
            base_gy: 0,
            vals: [[0.0; 3]; 3],
        };
    }

    let max_x = nx_phys as f64;
    let max_y = ny_phys as f64;
    let gx_f = ((b.x - origin_x) * INV_DELTA).clamp(0.0, max_x);
    let gy_f = ((b.y - origin_y) * INV_DELTA).clamp(0.0, max_y);

    let i0_x = (gx_f.floor() as isize).clamp(0, (nx_phys as isize) - 1);
    let i0_y = (gy_f.floor() as isize).clamp(0, (ny_phys as isize) - 1);
    let xi_x = (gx_f - (i0_x as f64 + 0.5)).clamp(-0.5, 0.5);
    let xi_y = (gy_f - (i0_y as f64 + 0.5)).clamp(-0.5, 0.5);

    let wx = n2_weights_1d(xi_x);
    let wy = n2_weights_1d(xi_y);

    let grad_x = if b.grad_x.is_finite() { b.grad_x } else { 0.0 };
    let grad_y = if b.grad_y.is_finite() { b.grad_y } else { 0.0 };

    let mut neg_max = 0.0_f64;
    if grad_x != 0.0 || grad_y != 0.0 {
        for a in 0..3 {
            let dx = ((a as isize - 1) as f64 - xi_x) * DELTA;
            for c in 0..3 {
                let dy = ((c as isize - 1) as f64 - xi_y) * DELTA;
                let lin = grad_x * dx + grad_y * dy;
                if -lin > neg_max {
                    neg_max = -lin;
                }
            }
        }
    }
    let alpha_lim = if neg_max > 1e-15 && b.e_residual > 0.0 {
        (b.e_residual / neg_max).min(1.0)
    } else {
        1.0
    };

    let mut vals = [[0.0_f64; 3]; 3];
    for a in 0..3 {
        let dx = ((a as isize - 1) as f64 - xi_x) * DELTA;
        for c in 0..3 {
            let dy = ((c as isize - 1) as f64 - xi_y) * DELTA;
            let w = wx[a] * wy[c];
            let q = b.e_residual + alpha_lim * (grad_x * dx + grad_y * dy);
            vals[a][c] = sanitize_f64(w * q.max(0.0));
        }
    }

    P2mDeposit3x3 {
        base_gx: i0_x as usize,
        base_gy: i0_y as usize,
        vals,
    }
}

/// Deterministic two-stage merge: accumulates `BlastId`-ordered `3x3` deposit stencils into a
/// 1-cell ghost-halo Eulerian grid (`stride_x = nx_phys + 2`).
pub fn scatter_p2m_deterministic(
    deposits_ordered_by_id: &[P2mDeposit3x3],
    euler_field_with_halo: &mut [f64],
    stride_x: usize,
) {
    if stride_x < 3 {
        return;
    }
    let len = euler_field_with_halo.len();
    for dep in deposits_ordered_by_id {
        for dy in 0..3 {
            let row = (dep.base_gy + dy) * stride_x + dep.base_gx;
            if row + 2 < len {
                euler_field_with_halo[row] += dep.vals[0][dy];
                euler_field_with_halo[row + 1] += dep.vals[1][dy];
                euler_field_with_halo[row + 2] += dep.vals[2][dy];
            }
        }
    }
}

/// Commits the physical interior `[1..=ny_phys][1..=nx_phys]` of a halo-padded `f64` P2M buffer
/// into a `ny_phys * nx_phys` `f32` Eulerian register with **open absorbing boundaries**
/// (outer 1-cell ghost halo is discarded cleanly; `-0.0` sanitized to `0.0`).
pub fn commit_p2m_halo_absorbing_f32(
    halo: &[f64],
    nx_phys: usize,
    ny_phys: usize,
    dst_phys: &mut [f32],
) {
    let stride_x = nx_phys + 2;
    let expected_halo = stride_x * (ny_phys + 2);
    let expected_phys = nx_phys * ny_phys;
    if halo.len() < expected_halo || dst_phys.len() < expected_phys {
        return;
    }
    for r in 0..ny_phys {
        let halo_row = (r + 1) * stride_x + 1;
        let phys_row = r * nx_phys;
        for c in 0..nx_phys {
            let v = halo[halo_row + c];
            if v != 0.0 && v.is_finite() {
                let next = (dst_phys[phys_row + c] as f64 + v) as f32;
                dst_phys[phys_row + c] = sanitize_f32(next);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rayon::prelude::*;

    #[test]
    fn test_semi_ellipsoid_and_paraboloid_closed_form_grazing() {
        // Convex semi-ellipsoid hill: r = 4m, h = 2m, center at x=12, y=0; blast at (0,0), zb_agl=0.5, target at (24,0).
        let hill_se = ObstacleParticle::convex_cover(12.0, 0.0, 4.0, 2.0, MicroProfile::SemiEllipsoid);
        let slope_se = obstacle_max_local_slope(0.0, 0.0, 0.5, 24.0, 0.0, 24.0, 1.0 / 576.0, &hill_se)
            .expect("convex hill must produce grazing slope");
        // Verify numerical maximum via fine grid sweep over u in [-1, 1] matches closed-form to < 1e-12
        let mut sweep_max = f64::NEG_INFINITY;
        for i in 0..=4000 {
            let u = -1.0 + 2.0 * (i as f64) / 4000.0;
            let s = 0.5 + (4.0 / 24.0) * u;
            let z = 2.0 * (1.0 - u * u).max(0.0).sqrt();
            sweep_max = sweep_max.max((z - 0.5) / s);
        }
        assert!(
            (slope_se - sweep_max).abs() < 1e-6 && slope_se >= sweep_max - 1e-12,
            "semi-ellipsoid slope {slope_se} vs sweep {sweep_max}"
        );

        // Convex paraboloid hill: check exactness
        let hill_pb = ObstacleParticle::convex_cover(12.0, 0.0, 4.0, 2.0, MicroProfile::Paraboloid);
        let slope_pb = obstacle_max_local_slope(0.0, 0.0, 0.5, 24.0, 0.0, 24.0, 1.0 / 576.0, &hill_pb)
            .expect("convex paraboloid must produce grazing slope");
        let mut sweep_pb = f64::NEG_INFINITY;
        for i in 0..=4000 {
            let u = -1.0 + 2.0 * (i as f64) / 4000.0;
            let s = 0.5 + (4.0 / 24.0) * u;
            let z = 2.0 * (1.0 - u * u);
            sweep_pb = sweep_pb.max((z - 0.5) / s);
        }
        assert!(
            (slope_pb - sweep_pb).abs() < 1e-6 && slope_pb >= sweep_pb - 1e-12,
            "paraboloid slope {slope_pb} vs sweep {sweep_pb}"
        );

        // Concave semi-ellipsoid crater: target at crater center (12,0), blast at (0,0), zb_agl=1.5 -> rim at s=8/12=2/3
        let crater_se = ObstacleParticle::crater(12.0, 0.0, 4.0, 1.0, MicroProfile::SemiEllipsoid);
        let slope_crater =
            obstacle_max_local_slope(0.0, 0.0, 1.5, 12.0, 0.0, 12.0, 1.0 / 144.0, &crater_se)
                .expect("crater rim must graze");
        let expected_rim = -1.5 / (8.0 / 12.0);
        assert!((slope_crater - expected_rim).abs() < 1e-14);
    }

    #[test]
    fn test_wendland_c2_inner_shoulder_defilade_gain_matches_theory() {
        // Paper benchmark: eta = 3.0, crater radius r=4.0, depth d_k=1.0, target at crater center (x=12, y=0)
        // Blast at (0,0) => sc=1.0, delta_s=4/12=1/3, eta=3.0.
        let crater = ObstacleParticle::crater(12.0, 0.0, 4.0, 1.0, MicroProfile::WendlandC2);

        // Case 1: zb_agl / d_k = 1.5 -> rim approx shadow = -0.750, true inner-shoulder shadow = -0.482 (+0.268 gain)
        let s1 = obstacle_max_local_slope(0.0, 0.0, 1.5, 12.0, 0.0, 12.0, 1.0 / 144.0, &crater)
            .expect("inner-shoulder slope");
        let z_shad_1 = 1.5 + s1;
        assert!(
            (z_shad_1 - (-0.482)).abs() < 0.005,
            "expected inner-shoulder shadow ~ -0.482, got {z_shad_1}"
        );
        assert!(z_shad_1 > -0.750 + 0.25, "must significantly beat naive rim approx");

        // Case 2: zb_agl / d_k = 3.0 -> rim approx shadow = -1.500 (0% cover), true inner-shoulder = -0.825 (17.5% depth)
        let s2 = obstacle_max_local_slope(0.0, 0.0, 3.0, 12.0, 0.0, 12.0, 1.0 / 144.0, &crater)
            .expect("high airburst inner-shoulder slope");
        let z_shad_2 = 3.0 + s2;
        assert!(
            (z_shad_2 - (-0.825)).abs() < 0.005,
            "expected inner-shoulder shadow ~ -0.825, got {z_shad_2}"
        );

        // Case 3: In-crater detonation (blast at crater center (0,0), zb_agl = -0.8, target outside at (12,0))
        // Paper: exit inner-shoulder lifts max climb slope from rim approx 0.800*3 = 2.4 to ~1.225*3 = 3.675
        // Wait: in local units delta_s = 1/3, phi_local = (z - zb)/s; at rim s = 1/3 -> 0.8 / (1/3) = 2.4;
        // normalized by delta_s: s_norm = phi_local * delta_s = 0.8 -> 1.225 (+53.1%).
        let crater_origin = ObstacleParticle::crater(0.0, 0.0, 4.0, 1.0, MicroProfile::WendlandC2);
        let s3 = obstacle_max_local_slope(0.0, 0.0, -0.8, 12.0, 0.0, 12.0, 1.0 / 144.0, &crater_origin)
            .expect("exit inner-shoulder slope");
        let s3_norm = s3 * (4.0 / 12.0);
        assert!(
            (s3_norm - 1.225).abs() < 0.01,
            "expected normalized exit slope ~ 1.225 (+53.1% over 0.800), got {s3_norm}"
        );
    }

    #[test]
    fn test_overlapping_cluster_captures_composite_ridge_above_isolated_envelope() {
        // Two overlapping convex Wendland C2 berms along ray (0,0) -> (100,0)
        // sc1 = 0.42 (x=42), sc2 = 0.50 (x=50), r = 14m (delta_s = 0.14), h1 = 1.2m, h2 = 1.3m, zb_agl = 0.2m
        let obs = [
            ObstacleParticle::convex_cover(42.0, 0.0, 14.0, 1.2, MicroProfile::WendlandC2),
            ObstacleParticle::convex_cover(50.0, 0.0, 14.0, 1.3, MicroProfile::WendlandC2),
        ];
        let iso1 = obstacle_max_local_slope(0.0, 0.0, 0.2, 100.0, 0.0, 100.0, 1e-4, &obs[0]).unwrap();
        let iso2 = obstacle_max_local_slope(0.0, 0.0, 0.2, 100.0, 0.0, 100.0, 1e-4, &obs[1]).unwrap();
        let iso_env = iso1.max(iso2);

        let composite = obstacles_max_local_slope_clustered(0.0, 0.0, 0.2, 100.0, 0.0, &obs)
            .expect("overlapping cluster slope");

        // Compare against dense brute-force reference on s in [0.28, 0.64]
        let mut brute_max = f64::NEG_INFINITY;
        for i in 0..=10000 {
            let s = 0.28 + 0.36 * (i as f64) / 10000.0;
            let x = 100.0 * s;
            let mut dz = 0.0;
            for o in &obs {
                let r = ((x - o.x).abs() / o.r).min(1.0);
                let omr = 1.0 - r;
                dz += o.depth * omr * omr * omr * omr * (4.0 * r + 1.0);
            }
            brute_max = brute_max.max((dz - 0.2) / s);
        }

        assert!(
            composite > iso_env * 1.15,
            "Wendland composite ridge {composite} must exceed isolated envelope {iso_env}"
        );
        assert!(
            (composite - brute_max).abs() < 1e-7,
            "clustered Newton {composite} must match dense reference {brute_max}"
        );

        // Also test overlapping Paraboloid berms (broader tails -> > 55% uplift over isolated envelope)
        let obs_pb = [
            ObstacleParticle::convex_cover(42.0, 0.0, 14.0, 1.2, MicroProfile::Paraboloid),
            ObstacleParticle::convex_cover(50.0, 0.0, 14.0, 1.3, MicroProfile::Paraboloid),
        ];
        let iso_pb = obstacle_max_local_slope(0.0, 0.0, 0.2, 100.0, 0.0, 100.0, 1e-4, &obs_pb[0])
            .unwrap()
            .max(obstacle_max_local_slope(0.0, 0.0, 0.2, 100.0, 0.0, 100.0, 1e-4, &obs_pb[1]).unwrap());
        let comp_pb = obstacles_max_local_slope_clustered(0.0, 0.0, 0.2, 100.0, 0.0, &obs_pb)
            .expect("overlapping paraboloid cluster slope");
        let mut brute_pb = f64::NEG_INFINITY;
        for i in 0..=10000 {
            let s = 0.28 + 0.36 * (i as f64) / 10000.0;
            let x = 100.0 * s;
            let mut dz = 0.0;
            for o in &obs_pb {
                let u = (x - o.x) / o.r;
                if u.abs() < 1.0 {
                    dz += o.depth * (1.0 - u * u);
                }
            }
            brute_pb = brute_pb.max((dz - 0.2) / s);
        }
        assert!(
            comp_pb > iso_pb * 1.55,
            "paraboloid composite ridge {comp_pb} must strongly exceed isolated envelope {iso_pb}"
        );
        assert!(
            (comp_pb - brute_pb).abs() < 1e-7,
            "paraboloid clustered Newton {comp_pb} must match dense reference {brute_pb}"
        );
    }

    #[test]
    fn test_solid_angle_occlusion_strip_benchmark_and_singularities() {
        // Paper table: h_posture = 1.75m, z_t = -0.8m, 50% linear shadow -> z_shad = -0.8 + 0.875 = +0.075m
        let z_t = -0.8;
        let h = 1.75;
        let z_shad_target = z_t + 0.5 * h;

        // D = 2.0m, z_b = 2.0m (close airburst) -> paper S_strip = 0.344698
        let s_close = solid_angle_occlusion_strip(2.0, 2.0, z_t, h, z_shad_target - 2.0);
        assert!(
            (s_close - 0.344698).abs() < 1e-5,
            "expected 0.344698, got {s_close}"
        );

        // D = 4.0m, z_b = 2.0m -> paper S_strip = 0.437521
        let s_mid = solid_angle_occlusion_strip(4.0, 2.0, z_t, h, z_shad_target - 2.0);
        assert!(
            (s_mid - 0.437521).abs() < 1e-5,
            "expected 0.437521, got {s_mid}"
        );

        // D = 8.0m, z_b = 2.0m -> paper S_strip = 0.481493
        let s_cell = solid_angle_occlusion_strip(8.0, 2.0, z_t, h, z_shad_target - 2.0);
        assert!(
            (s_cell - 0.481493).abs() < 1e-5,
            "expected 0.481493, got {s_cell}"
        );

        // Singularity & NaN guards: zero distance, zero height, NaN slope -> strictly 0.0 (never NaN)
        assert_eq!(solid_angle_occlusion_strip(0.0, 1.0, 0.0, 1.7, 0.5), 0.0);
        assert_eq!(solid_angle_occlusion_strip(5e-4, 1.0, 0.0, 1.7, 0.5), 0.0);
        assert_eq!(solid_angle_occlusion_strip(10.0, 1.0, 0.0, 0.0, 0.5), 0.0);
        assert_eq!(solid_angle_occlusion_strip(10.0, 1.0, 0.0, 1.7, f64::NAN), 0.0);
    }

    #[test]
    fn test_blast_diffraction_caps_at_70pct_and_decays_for_narrow_or_far_barriers() {
        let full_wide_close = blast_diffraction_shielding(1.0, 6.0, 1.5, 2.0);
        assert!((full_wide_close - 0.70).abs() < 1e-12);

        let narrow = blast_diffraction_shielding(1.0, 1.5, 1.5, 2.0);
        assert!(narrow < 0.30 && narrow > 0.10, "narrow barrier must suffer lateral bypass: {narrow}");

        let far_rear = blast_diffraction_shielding(1.0, 6.0, 1.5, 12.0);
        assert!(far_rear < 0.40 && far_rear > 0.15, "far rear zone must lose overpressure shelter: {far_rear}");
    }

    #[test]
    fn test_n2_weights_moments_across_subgrid_sweep() {
        for i in 0..=100 {
            let xi = -0.5 + (i as f64) / 100.0;
            let w = n2_weights_1d(xi);
            assert!(w[0] >= 0.0 && w[1] >= 0.0 && w[2] >= 0.0);
            let m0 = w[0] + w[1] + w[2];
            let m1 = -w[0] + w[2];
            let m2 = (-1.0 - xi) * (-1.0 - xi) * w[0]
                + (-xi) * (-xi) * w[1]
                + (1.0 - xi) * (1.0 - xi) * w[2];
            assert!((m0 - 1.0).abs() < 1e-15, "m0={m0} at xi={xi}");
            assert!((m1 - xi).abs() < 1e-15, "m1={m1} != xi={xi}");
            assert!((m2 - 0.25).abs() < 1e-15, "m2={m2} != 0.25 at xi={xi}");
        }
    }

    #[test]
    fn test_p2m_zeroth_and_first_moment_conservation_including_boundary_half_cell() {
        let nx = 16usize;
        let ny = 16usize;
        let test_positions = [
            (0.0, 0.0),                         // exact origin corner
            (1.25, 0.75),                       // exterior half-cell [0, 0.5*Delta)
            (4.0, 4.0),                         // cell 0 center
            (51.37, 83.91),                     // arbitrary interior point
            (nx as f64 * DELTA - 0.5, 64.0),    // far-right half-cell
            (nx as f64 * DELTA, ny as f64 * DELTA), // exact far corner
        ];

        for (idx, &(bx, by)) in test_positions.iter().enumerate() {
            let energy = 125.5 + (idx as f64) * 17.25;
            let ev = BlastEvent {
                id: idx as u32 + 1,
                x: bx,
                y: by,
                z_abs: 10.5,
                z_agl: 0.5,
                e_residual: energy,
                grad_x: 0.0,
                grad_y: 0.0,
            };
            let dep = build_p2m_deposit(&ev, nx, ny);
            let mut halo = P2mHaloGrid::new(nx, ny);
            halo.scatter_ordered(&[dep]);

            let m0 = halo.zeroth_moment_full();
            let (mx, my) = halo.first_moment_full(0.0, 0.0);
            let cx = mx / m0;
            let cy = my / m0;

            assert!(
                (m0 - energy).abs() < 1e-12,
                "zeroth moment violation at ({bx},{by}): got {m0}, expected {energy}"
            );
            assert!(
                (cx - bx).abs() < 1e-12 && (cy - by).abs() < 1e-12,
                "first moment centroid drift at ({bx},{by}): got ({cx},{cy})"
            );
        }
    }

    #[test]
    fn test_barth_jespersen_apic_limiter_preserves_positivity_and_mass() {
        // Paper steep gradient test: q_p = 1.0, c_p = (0.85, -0.60) / Delta, xi = (0.3, -0.4)
        // Place particle in cell (5, 5): x = (5.5 + 0.3)*8 = 46.4, y = (5.5 - 0.4)*8 = 40.8
        let ev = BlastEvent {
            id: 1,
            x: (5.5 + 0.3) * DELTA,
            y: (5.5 - 0.4) * DELTA,
            z_abs: 0.5,
            z_agl: 0.5,
            e_residual: 1.0,
            grad_x: 0.85 / DELTA,
            grad_y: -0.60 / DELTA,
        };
        let dep = build_p2m_deposit(&ev, 16, 16);
        let mut sum = 0.0;
        for row in dep.vals {
            for v in row {
                assert!(v >= 0.0, "Barth-Jespersen limiter must forbid negative node values, got {v}");
                sum += v;
            }
        }
        assert!(
            (sum - 1.0).abs() < 1e-14,
            "APIC deposit must conserve zeroth moment exactly, got {sum}"
        );
    }

    #[test]
    fn test_open_absorbing_boundary_discards_ghost_halo_cleanly() {
        let nx = 8usize;
        let ny = 8usize;
        // Blast right on left border x = 0.0, y = 36.0 (center of row 4):
        // wx(-0.5) = [0.5, 0.5, 0.0], so 50% enters ghost col 0 and 50% enters physical col 0.
        let ev = BlastEvent {
            id: 7,
            x: 0.0,
            y: 4.5 * DELTA,
            z_abs: 0.5,
            z_agl: 0.5,
            e_residual: 100.0,
            grad_x: 0.0,
            grad_y: 0.0,
        };
        let dep = build_p2m_deposit(&ev, nx, ny);
        let mut halo = P2mHaloGrid::new(nx, ny);
        halo.scatter_ordered(&[dep]);
        assert!((halo.zeroth_moment_full() - 100.0).abs() < 1e-12);

        let mut phys = vec![0.0_f32; nx * ny];
        halo.commit_absorbing_add_f32(&mut phys);
        let phys_sum: f64 = phys.iter().map(|&v| v as f64).sum();
        assert!(
            (phys_sum - 50.0).abs() < 1e-4,
            "open absorbing boundary must discard outer 50% ghost energy, got phys_sum={phys_sum}"
        );
        // Zero -0.0 bit patterns anywhere
        for &v in &phys {
            assert_ne!(v.to_bits(), (-0.0_f32).to_bits());
        }
    }

    #[test]
    fn test_p2m_two_stage_parallel_map_deterministic_merge_bitwise_across_threads() {
        let nx = 32usize;
        let ny = 32usize;
        let events: Vec<BlastEvent> = (0..128u32)
            .map(|id| {
                let fx = ((id * 37 + 11) % 256) as f64 * 0.97 + 0.13;
                let fy = ((id * 53 + 29) % 256) as f64 * 0.97 + 0.27;
                BlastEvent {
                    id,
                    x: fx,
                    y: fy,
                    z_abs: 10.0,
                    z_agl: 0.5,
                    e_residual: 40.0 + (id as f64) * 0.375,
                    grad_x: ((id % 5) as f64 - 2.0) * 0.15,
                    grad_y: ((id % 7) as f64 - 3.0) * 0.12,
                }
            })
            .collect();

        let run_with_threads = |threads: usize| -> Vec<u64> {
            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(threads)
                .build()
                .expect("build thread pool");
            pool.install(|| {
                let mut deposits = vec![
                    P2mDeposit3x3 {
                        base_gx: 0,
                        base_gy: 0,
                        vals: [[0.0; 3]; 3],
                    };
                    events.len()
                ];
                // Stage 1: Parallel read-only map into disjoint BlastId-indexed slots
                deposits
                    .par_iter_mut()
                    .enumerate()
                    .for_each(|(i, slot)| {
                        *slot = build_p2m_deposit(&events[i], nx, ny);
                    });
                // Stage 2: Deterministic BlastId-ordered merge
                let mut halo = P2mHaloGrid::new(nx, ny);
                halo.scatter_ordered(&deposits);
                halo.data.iter().map(|v| v.to_bits()).collect()
            })
        };

        let bits_1 = run_with_threads(1);
        let bits_4 = run_with_threads(4);
        let bits_8 = run_with_threads(8);
        assert_eq!(bits_1, bits_4, "1-thread vs 4-thread P2M bit mismatch");
        assert_eq!(bits_1, bits_8, "1-thread vs 8-thread P2M bit mismatch");
    }
}
