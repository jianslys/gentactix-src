use crate::AppState;
use axum::extract::{Query, State};
use axum::http::StatusCode;
use axum::routing::{get, post};
use axum::{Json, Router};
use gentactix_core::directives::AuxCommandActionRequest;
use gentactix_core::paperwork::{
    ConfrontationSettlementRequest, DecreeDocument, FieldSlipInstance, SlipStatus,
    TacticalPlanSignRequest, TacticalPlanState,
};
use serde::Deserialize;
use serde_json::{json, Value};

type ApiErr = (StatusCode, Json<Value>);
type ApiRes = Result<Json<Value>, ApiErr>;

fn err_resp(status: StatusCode, msg: impl Into<String>) -> ApiErr {
    (status, Json(json!({ "ok": false, "error": msg.into() })))
}

#[derive(Deserialize)]
struct SlipListQuery {
    status: Option<SlipStatus>,
}

#[derive(Deserialize)]
struct PutDecreesReq {
    decrees: Vec<DecreeDocument>,
}

pub fn paperwork_router() -> Router<AppState> {
    Router::new()
        .route("/api/tactical-plan", get(get_tactical_plan).put(put_tactical_plan))
        .route("/api/tactical-plan/sign", post(sign_tactical_plan_wave))
        .route("/api/tactical-plan/aux", post(act_tactical_plan_aux))
        .route("/api/slips", get(list_slips).post(upsert_slip))
        .route("/api/confrontation/settle", post(settle_confrontation))
        .route("/api/decrees", get(get_decrees).put(put_decrees))
}

async fn get_tactical_plan(State(st): State<AppState>) -> Json<Value> {
    let plan = st.engine.read().await.get_tactical_plan();
    Json(json!(plan))
}

async fn put_tactical_plan(
    State(st): State<AppState>,
    Json(plan): Json<TacticalPlanState>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let res = g
        .put_tactical_plan(plan)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!(res)))
}

async fn sign_tactical_plan_wave(
    State(st): State<AppState>,
    Json(req): Json<TacticalPlanSignRequest>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let res = g
        .sign_tactical_plan_wave(req)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!(res)))
}

async fn act_tactical_plan_aux(
    State(st): State<AppState>,
    Json(req): Json<AuxCommandActionRequest>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let res = g
        .act_tactical_plan_aux(req)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!(res)))
}

async fn list_slips(
    State(st): State<AppState>,
    Query(q): Query<SlipListQuery>,
) -> Json<Value> {
    let slips = st.engine.read().await.list_field_slips(q.status);
    Json(json!({ "slips": slips }))
}

async fn upsert_slip(
    State(st): State<AppState>,
    Json(slip): Json<FieldSlipInstance>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let saved = g
        .upsert_field_slip(slip)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!(saved)))
}

async fn settle_confrontation(
    State(st): State<AppState>,
    Json(req): Json<ConfrontationSettlementRequest>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let outcome = g
        .settle_confrontation(req)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!(outcome)))
}

async fn get_decrees(State(st): State<AppState>) -> Json<Value> {
    let (version, decrees) = st.engine.read().await.get_wartime_decrees();
    Json(json!({ "version": version, "decrees": decrees }))
}

async fn put_decrees(
    State(st): State<AppState>,
    Json(req): Json<PutDecreesReq>,
) -> ApiRes {
    let mut g = st.engine.write().await;
    let (version, count) = g
        .put_wartime_decrees(req.decrees)
        .map_err(|e| err_resp(StatusCode::BAD_REQUEST, e))?;
    Ok(Json(json!({ "ok": true, "version": version, "count": count })))
}
