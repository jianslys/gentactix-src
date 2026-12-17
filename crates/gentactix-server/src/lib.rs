#[cfg(feature = "embed-frontend")]
pub mod embedded;
pub mod routes;
pub mod routes_debug;
pub mod routes_paperwork;

pub use routes::build_router;

use gentactix_core::engine::PureEngine;
use gentactix_core::ruleset::{ScenarioImportSpec, SimRuleset};
use std::path::Path;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Clone)]
pub struct AppState {
    pub engine: Arc<RwLock<PureEngine>>,
}

impl AppState {
    pub fn new_blank(
        rows: usize,
        cols: usize,
        base_elevation_m: f32,
        ruleset: SimRuleset,
    ) -> Result<Self, String> {
        let engine = PureEngine::new_blank(rows, cols, base_elevation_m, ruleset)?;
        Ok(Self {
            engine: Arc::new(RwLock::new(engine)),
        })
    }

    pub fn from_scenario_file(path: &Path) -> Result<Self, String> {
        let raw = std::fs::read_to_string(path)
            .map_err(|e| format!("failed to read scenario '{}': {e}", path.display()))?;
        let cleaned = raw.strip_prefix('\u{feff}').unwrap_or(&raw);
        let spec: ScenarioImportSpec = serde_json::from_str(cleaned)
            .map_err(|e| format!("invalid ScenarioImportSpec JSON '{}': {e}", path.display()))?;
        let engine = PureEngine::from_scenario_import(&spec)?;
        Ok(Self {
            engine: Arc::new(RwLock::new(engine)),
        })
    }
}
