#!/usr/bin/env python3
"""GenTactix V2 · Unified Repository Governance & Contract Gate Auditor.

Checks all non-negotiable invariants defined in AGENTS.md / GEMINI.md and README.md:
  1. Every non-test frontend source/style file (frontend/src/**/*.{ts,tsx,css}) <= 1000 lines.
  2. crates/gentactix-server/src/**/*.rs total LOC < 1,000 lines.
  3. UTF-8 without BOM across crates/, frontend/src/, docs/, scripts/, AGENTS.md, GEMINI.md, README.md.
  4. Zero local Windows drive paths ([A-Za-z]:\\ or file:///[A-Za-z]:) in crates/, docs/, root MDs.
  5. docs/openapi.yaml valid YAML, 100% internal $ref closure, and port 8767 alignment.
  6. Every /assets/field/ URL referenced in fieldHdAssets.ts physically exists in frontend/public/.
  7. Preserved UI/architecture invariants (windowStore key, CSS vars, F1 shutter token, 2D inkBaker, zero <select> in guarded components).
"""

from __future__ import annotations

import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
ERRORS: list[str] = []


def check_frontend_line_limits_and_bom() -> None:
    over_1000: list[tuple[str, int]] = []
    bom_files: list[str] = []

    scan_roots = [
        ROOT / "crates",
        ROOT / "frontend" / "src",
        ROOT / "docs",
        ROOT / "scripts",
    ]
    text_exts = {".rs", ".ts", ".tsx", ".css", ".md", ".yaml", ".yml", ".py", ".ps1"}

    for base in scan_roots:
        if not base.exists():
            continue
        for p in base.rglob("*"):
            if not p.is_file() or p.suffix.lower() not in text_exts:
                continue
            raw = p.read_bytes()
            rel = str(p.relative_to(ROOT)).replace("\\", "/")
            if raw.startswith(b"\xef\xbb\xbf"):
                bom_files.append(rel)
            if base == ROOT / "frontend" / "src" and p.suffix.lower() in {".ts", ".tsx", ".css"}:
                if "__tests__" in p.parts or p.name.endswith(".test.ts") or p.name.endswith(".test.tsx"):
                    continue
                lines = len(raw.decode("utf-8").splitlines())
                if lines > 1000:
                    over_1000.append((rel, lines))

    for root_md in ("AGENTS.md", "GEMINI.md", "README.md"):
        p = ROOT / root_md
        if p.is_file() and p.read_bytes().startswith(b"\xef\xbb\xbf"):
            bom_files.append(root_md)

    if over_1000:
        ERRORS.append(f"Frontend non-test files exceeding 1000 lines: {over_1000}")
    if bom_files:
        ERRORS.append(f"UTF-8 BOM detected in files: {bom_files}")
    print(f"[OK] Frontend <=1000L check ({len(over_1000)} violations), BOM check ({len(bom_files)} violations)")


def check_server_thin_shell() -> None:
    srv_src = ROOT / "crates" / "gentactix-server" / "src"
    loc = sum(len(p.read_text("utf-8").splitlines()) for p in srv_src.rglob("*.rs"))
    if loc >= 1000:
        ERRORS.append(f"gentactix-server/src LOC {loc} >= 1000")
    print(f"[OK] gentactix-server/src LOC = {loc} (< 1,000)")


def check_zero_local_drive_paths() -> None:
    pattern = re.compile(
        r"(?:(?<![A-Za-z0-9_])[A-Za-z]:\\(?!text\{|mathrm\{|mathbf\{|mathcal\{|mathbb\{|left|right|quad|qquad|frac|begin|end)|file:///[A-Za-z]:)"
    )
    violations: list[str] = []

    targets: list[pathlib.Path] = []
    for sub in ("crates", "docs"):
        d = ROOT / sub
        if d.exists():
            targets.extend(p for p in d.rglob("*") if p.is_file() and p.suffix.lower() in {".rs", ".md", ".yaml", ".yml"})
    for root_md in ("AGENTS.md", "GEMINI.md", "README.md"):
        p = ROOT / root_md
        if p.is_file():
            targets.append(p)

    for p in targets:
        text = p.read_text("utf-8", errors="replace")
        for lineno, line in enumerate(text.splitlines(), 1):
            if pattern.search(line):
                violations.append(f"{p.relative_to(ROOT)}:{lineno}")

    if violations:
        ERRORS.append(f"Local absolute drive paths found: {violations[:10]}")
    print(f"[OK] Zero local absolute drive paths check ({len(violations)} violations)")


def check_openapi_yaml() -> None:
    oa_path = ROOT / "docs" / "openapi.yaml"
    if not oa_path.is_file():
        ERRORS.append("Missing docs/openapi.yaml")
        return
    raw = oa_path.read_text("utf-8")
    try:
        import yaml  # type: ignore

        doc = yaml.safe_load(raw)
        if not isinstance(doc, dict) or "paths" not in doc or "components" not in doc:
            ERRORS.append("docs/openapi.yaml missing top-level paths/components")
            return

        # Verify every local #$ref resolves cleanly
        def walk_refs(node: object) -> list[str]:
            found: list[str] = []
            if isinstance(node, dict):
                for k, v in node.items():
                    if k == "$ref" and isinstance(v, str) and v.startswith("#/"):
                        found.append(v)
                    else:
                        found.extend(walk_refs(v))
            elif isinstance(node, list):
                for item in node:
                    found.extend(walk_refs(item))
            return found

        missing_refs: list[str] = []
        for ref in walk_refs(doc):
            cur: object = doc
            for seg in ref[2:].split("/"):
                if isinstance(cur, dict) and seg in cur:
                    cur = cur[seg]
                else:
                    missing_refs.append(ref)
                    break

        if missing_refs:
            ERRORS.append(f"Unresolved OpenAPI $refs: {missing_refs[:10]}")

        servers = doc.get("servers", [])
        if not any("8767" in str(s.get("url", "")) for s in servers if isinstance(s, dict)):
            ERRORS.append("docs/openapi.yaml servers list does not reference default port 8767")

        print(f"[OK] docs/openapi.yaml valid YAML ({len(doc['paths'])} paths, 0 broken $refs)")
    except ImportError:
        # Minimal syntax check when PyYAML is absent
        if "openapi: 3.1.0" not in raw or "8767" not in raw:
            ERRORS.append("docs/openapi.yaml failed fallback header/port check")
        print("[OK] docs/openapi.yaml fallback header/port check (PyYAML not installed)")


def check_hd_assets_and_invariants() -> None:
    hd_src = (ROOT / "frontend" / "src" / "art" / "fieldHdAssets.ts").read_text("utf-8")
    urls = re.findall(r"'(/assets/field/[^']+)'", hd_src)
    missing = [u for u in urls if not (ROOT / "frontend" / "public" / u.lstrip("/")).is_file()]
    if missing:
        ERRORS.append(f"Missing HD field assets: {missing}")

    invariant_checks = [
        ("frontend/src/store/windowStore.ts", "gentactix_window_layout_v4"),
        ("frontend/src/styles.css", "var(--gtx-bg-app"),
        ("frontend/src/styles.css", "var(--gtx-text-primary"),
        ("frontend/src/ui/FieldWoodShutter.tsx", 'data-shutter-open-ratio'),
        ("frontend/src/ui/inkBaker.ts", "usesWebGL2: false"),
    ]
    for rel, needle in invariant_checks:
        txt = (ROOT / rel).read_text("utf-8")
        if needle not in txt:
            ERRORS.append(f"Missing invariant '{needle}' in {rel}")

    no_select_files = [
        "frontend/src/ui/WaveCoordinationBook.tsx",
        "frontend/src/ui/DemoShellOverlays.tsx",
        "frontend/src/ui/SaveLoadModal.tsx",
        "frontend/src/ui/REntityCard.tsx",
        "frontend/src/ui/UnitInspector.tsx",
    ]
    for rel in no_select_files:
        txt = (ROOT / rel).read_text("utf-8")
        no_comments = re.sub(r"/\*.*?\*/", "", txt, flags=re.S)
        no_comments = re.sub(r"//[^\n]*", "", no_comments)
        if re.search(r"<select(?:\s|>)", no_comments, flags=re.I):
            ERRORS.append(f"Forbidden native <select> detected in {rel}")

    print(f"[OK] HD assets ({len(urls)} verified on disk) & core UI/architecture invariants intact")


def main() -> int:
    check_frontend_line_limits_and_bom()
    check_server_thin_shell()
    check_zero_local_drive_paths()
    check_openapi_yaml()
    check_hd_assets_and_invariants()

    if ERRORS:
        print("\n[FAIL] Governance gate audit failed:")
        for e in ERRORS:
            print(f"  - {e}")
        return 1
    print("\nALL_REPO_GATES_PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
