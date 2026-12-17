use clap::Parser;
use gentactix_core::ruleset::SimRuleset;
use gentactix_server::{build_router, AppState};
use std::path::PathBuf;
use tokio::net::TcpListener;

const DEFAULT_SANDBOX_SCENARIO: &str = "data/scenarios/sandbox_test.json";

#[derive(Parser, Debug)]
#[command(name = "gentactix-server", version)]
struct Args {
    #[arg(long, default_value = "127.0.0.1:8767")]
    listen: String,
    #[arg(long, default_value_t = 64)]
    rows: usize,
    #[arg(long, default_value_t = 64)]
    cols: usize,
    #[arg(long)]
    scenario: Option<PathBuf>,
    #[arg(long, default_value_t = false)]
    blank: bool,
    #[arg(long, default_value_t = false)]
    no_open: bool,
}

#[cfg(feature = "embed-frontend")]
fn open_browser(url: &str) {
    #[cfg(target_os = "windows")]
    {
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn();
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
    }
}

#[tokio::main]
async fn main() {
    let args = Args::parse();
    let (state, banner) = if let Some(path) = args.scenario.as_ref() {
        let st = AppState::from_scenario_file(path)
            .unwrap_or_else(|e| panic!("failed to load scenario '{}': {e}", path.display()));
        (st, format!("scenario={}", path.display()))
    } else if !args.blank && PathBuf::from(DEFAULT_SANDBOX_SCENARIO).is_file() {
        let path = PathBuf::from(DEFAULT_SANDBOX_SCENARIO);
        let st = AppState::from_scenario_file(&path)
            .unwrap_or_else(|e| panic!("failed to load default sandbox scenario '{}': {e}", path.display()));
        (st, format!("scenario={DEFAULT_SANDBOX_SCENARIO}"))
    } else {
        let st = AppState::new_blank(args.rows, args.cols, 0.0, SimRuleset::hardcore_platoon())
            .expect("failed to initialize blank V2 world");
        (st, format!("{}x{} @ 8.0m blank", args.rows, args.cols))
    };

    let listener = match TcpListener::bind(&args.listen).await {
        Ok(l) => l,
        Err(_) if cfg!(feature = "embed-frontend") => TcpListener::bind("127.0.0.1:0")
            .await
            .expect("failed to bind fallback TCP listener"),
        Err(e) => panic!("failed to bind TCP listener {}: {}", args.listen, e),
    };
    let addr = listener.local_addr().expect("failed to query local addr");
    let url = format!("http://{addr}");
    println!("GenTactix V2 listening on {url} ({banner})");
    #[cfg(feature = "embed-frontend")]
    if !args.no_open {
        open_browser(&url);
    }
    axum::serve(listener, build_router(state))
        .await
        .expect("server exited unexpectedly");
}
