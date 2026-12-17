pub mod autonomy;
pub mod ballistics_field;
pub mod ballistics_lagrangian;
pub mod g_directive_exec;
pub mod indirect_ballistics;
pub mod los_combat;
pub mod orchestrator;
pub mod pathfinding;
pub mod phases;
pub mod radial_blast;
pub mod soldier_executors;

pub use ballistics_field::{resolve_direct_cone_batch_into, resolve_direct_cone_batch_parallel};
pub use ballistics_lagrangian::{
    blast_diffraction_shielding, build_p2m_deposit, build_p2m_deposit_with_origin,
    commit_p2m_halo_absorbing_f32, evaluate_micro_occlusion_from_obstacles, micro_elevation_delta,
    n2_weights_1d, obstacle_max_local_slope, obstacles_max_local_slope_clustered,
    scatter_p2m_deterministic, solid_angle_occlusion_strip, BlastEvent, MicroOcclusionResult,
    MicroProfile, ObstacleParticle, P2mDeposit3x3, P2mHaloGrid,
};
pub use los_combat::{check_los, resolve_fire_exchange, FireOutcome, LosResult};
pub use orchestrator::{generate_work_points, TickOrchestrator, TickReport};
pub use pathfinding::{constrain_segment_motion, find_path_world, is_cell_passable, is_point_passable};
pub use phases::TickStage;
pub use radial_blast::{
    commit_p2m_blast_batch_deterministic, resolve_and_commit_radial_blast,
    resolve_and_commit_radial_blast_with_derived, resolve_radial_blast_micro_only,
    AppliedCombatTotals, P2mBlastPayload, RadialBlastField,
};
