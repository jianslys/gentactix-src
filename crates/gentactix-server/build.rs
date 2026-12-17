use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "json" => "application/json; charset=utf-8",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn collect_files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut paths: Vec<PathBuf> = entries.flatten().map(|e| e.path()).collect();
    paths.sort();
    for p in paths {
        if p.is_dir() {
            collect_files(root, &p, out);
        } else if p.is_file() {
            if let Ok(rel) = p.strip_prefix(root) {
                let web_path = rel.to_string_lossy().replace('\\', "/");
                out.push((web_path, p));
            }
        }
    }
}

fn main() {
    println!("cargo:rerun-if-env-changed=CARGO_FEATURE_EMBED_FRONTEND");
    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR missing"));
    let gen_path = out_dir.join("embedded_frontend.rs");
    let mut f = fs::File::create(&gen_path).expect("failed to create embedded_frontend.rs");

    if env::var_os("CARGO_FEATURE_EMBED_FRONTEND").is_none() {
        writeln!(f, "pub const ASSETS: &[(&str, &str, &[u8])] = &[];").unwrap();
        return;
    }

    let manifest_dir = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let dist_dir = manifest_dir.join("..").join("..").join("frontend").join("dist");
    let dist_canon = fs::canonicalize(&dist_dir)
        .expect("frontend/dist not found — run `npm run build` inside frontend/ first");
    println!("cargo:rerun-if-changed={}", dist_canon.display());

    let mut files = Vec::new();
    collect_files(&dist_canon, &dist_canon, &mut files);
    files.sort_by(|a, b| a.0.cmp(&b.0));
    assert!(
        files.iter().any(|(k, _)| k == "index.html"),
        "frontend/dist/index.html missing"
    );

    writeln!(f, "pub const ASSETS: &[(&str, &str, &[u8])] = &[").unwrap();
    for (web_path, abs_path) in files {
        let mime = mime_for(&abs_path);
        let raw = abs_path.to_string_lossy();
        let cleaned = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
        let abs_str = cleaned.replace('\\', "/");
        writeln!(
            f,
            "    ({web_path:?}, {mime:?}, include_bytes!({abs_str:?})),"
        )
        .unwrap();
    }
    writeln!(f, "];").unwrap();
}
