//! Thin HTTP adapter for `POST /api/debug/cadence_demo` (routes strictly through `PureEngine`).

use crate::AppState;
use axum::extract::State;
use axum::http::StatusCode;
use axum::routing::post;
use axum::{Json, Router};
use serde::Deserialize;
use serde_json::{json, Value};

#[derive(Deserialize)]
struct CadenceDemoReq {
    demo: String,
}

pub fn debug_router() -> Router<AppState> {
    Router::new().route("/api/debug/cadence_demo", post(setup_cadence_demo))
}

async fn setup_cadence_demo(
    State(st): State<AppState>,
    Json(req): Json<CadenceDemoReq>,
) -> Result<Json<Value>, (StatusCode, Json<Value>)> {
    let mut g = st.engine.write().await;
    g.setup_cadence_demo(&req.demo)
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, Json(json!({ "ok": false, "error": e }))))
}
