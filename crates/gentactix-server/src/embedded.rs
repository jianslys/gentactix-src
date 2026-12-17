use axum::http::{header, StatusCode, Uri};
use axum::response::IntoResponse;

include!(concat!(env!("OUT_DIR"), "/embedded_frontend.rs"));

fn lookup(rel: &str) -> Option<(&'static str, &'static [u8])> {
    ASSETS
        .binary_search_by_key(&rel, |&(k, _, _)| k)
        .ok()
        .map(|i| (ASSETS[i].1, ASSETS[i].2))
}

pub async fn serve_embedded_asset(uri: Uri) -> impl IntoResponse {
    let raw = uri.path().trim_start_matches('/');
    let rel = if raw.is_empty() { "index.html" } else { raw };

    if let Some((mime, bytes)) = lookup(rel) {
        return (StatusCode::OK, [(header::CONTENT_TYPE, mime)], bytes).into_response();
    }

    // SPA 路径回退至 index.html（静态资源缺失则老实返回 404，触发前端美术回退）
    if !rel.contains('.') {
        if let Some((mime, bytes)) = lookup("index.html") {
            return (StatusCode::OK, [(header::CONTENT_TYPE, mime)], bytes).into_response();
        }
    }

    (StatusCode::NOT_FOUND, "not found").into_response()
}
