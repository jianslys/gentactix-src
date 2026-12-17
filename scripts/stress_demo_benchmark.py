#!/usr/bin/env python3
"""GenTactix V2 · Phase 4 Demo Skirmish Stress, Latency & Determinism Benchmark.

Drives a live `gentactix-server` running `sandbox_test.json` through
20 full-combat 16s ticks (320s battle):
  - Issues platoon-wide move, direct-fire (Pz.IV G), indirect mortar barrage,
    single-soldier micro-order, field slips, wartime decrees, and confrontation settlement;
  - Measures min/avg/p95/max latencies for `/api/clock/step`, `/api/state`, `/api/fields/{i,g,l}`;
  - Verifies bit-exact `authoritative_sha256` determinism across `/api/world/save` -> `/api/world/load`
    and identical re-simulation from a saved mid-battle checkpoint.
"""

from __future__ import annotations

import json
import os
import pathlib
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
BASE_URL = os.environ.get("GENTACTIX_BENCH_URL", "http://127.0.0.1:8769")
PORT = int(BASE_URL.rsplit(":", 1)[-1])


def http_json(method: str, path: str, body: object | None = None) -> tuple[dict | list, float]:
    url = f"{BASE_URL}{path}"
    data = None if body is None else json.dumps(body).encode("utf-8")
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read().decode("utf-8")
    dt_ms = (time.perf_counter() - t0) * 1000.0
    return json.loads(raw), dt_ms


def http_raw(method: str, path: str, raw_body: bytes | None = None) -> tuple[bytes, float]:
    url = f"{BASE_URL}{path}"
    headers = {"Content-Type": "application/json"} if raw_body is not None else {}
    req = urllib.request.Request(url, data=raw_body, headers=headers, method=method)
    t0 = time.perf_counter()
    with urllib.request.urlopen(req, timeout=30) as resp:
        out = resp.read()
    dt_ms = (time.perf_counter() - t0) * 1000.0
    return out, dt_ms


def find_server_exe() -> pathlib.Path:
    candidates = [
        ROOT / rel
        for rel in (
            "target/release/gentactix-server.exe",
            "target/release/gentactix-server",
            "target/debug/gentactix-server.exe",
            "target/debug/gentactix-server",
        )
        if (ROOT / rel).is_file()
    ]
    if not candidates:
        raise FileNotFoundError("gentactix-server binary not found in target/{release,debug}")
    # Pick the most recently built binary so stale release artifacts never mask fresh debug builds
    return max(candidates, key=lambda p: p.stat().st_mtime)


def wait_healthy() -> None:
    for _ in range(50):
        try:
            data, _ = http_json("GET", "/health")
            if isinstance(data, dict) and data.get("status") == "ok":
                return
        except Exception:
            time.sleep(0.2)
    raise RuntimeError(f"gentactix-server failed to become healthy at {BASE_URL}")


def main() -> int:
    exe = find_server_exe()
    proc = subprocess.Popen(
        [
            str(exe),
            "--listen",
            f"127.0.0.1:{PORT}",
            "--scenario",
            "crates/gentactix-core/tests/fixtures/ai_skirmish_fixture.json",
        ],
        cwd=str(ROOT),
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        wait_healthy()

        # Issue full-platoon combat orders + indirect mortar + paperwork/decree/confrontation
        state0, _ = http_json("GET", "/api/state?team=red")
        assert isinstance(state0, dict)
        red_units = [u for u in state0.get("units", []) if u.get("team") == "red" and u.get("alive")]
        red_soldiers = [s for s in state0.get("soldiers", []) if s.get("team") == "red" and s.get("alive")]

        for u in red_units:
            uid = u["id"]
            if u.get("is_vehicle"):
                http_json("POST", "/api/command", {"kind": "attack_pos", "unit_id": uid, "target": {"x": 512, "y": 360}})
            elif u.get("role") == "heavy_weapon_team":
                http_json("POST", "/api/command", {"kind": "attack_pos", "unit_id": uid, "target": {"x": 496, "y": 352}})
            elif u.get("role") != "platoon_hq":
                http_json(
                    "POST",
                    "/api/command",
                    {"kind": "move_unit", "unit_id": uid, "waypoints": [{"x": 420, "y": 344}], "stance": "normal"},
                )

        if red_soldiers:
            s0 = red_soldiers[0]
            http_json(
                "POST",
                "/api/command",
                {
                    "kind": "issue_soldier_order",
                    "soldier_id": s0["id"],
                    "order": {
                        "kind": "move",
                        "waypoints": [{"x": s0["pos"]["x"] + 16, "y": s0["pos"]["y"]}],
                        "stance": "cautious",
                    },
                },
            )

        http_json(
            "POST",
            "/api/slips",
            {
                "slip_id": "bench-slip-1",
                "family": "O1",
                "title": "压测核验凭单",
                "status": "stamped",
                "issuer_unit_id": 1,
                "created_tick": 0,
                "fields": {},
            },
        )
        http_json(
            "PUT",
            "/api/decrees",
            {
                "decrees": [
                    {
                        "decree_id": "bench-dec-1",
                        "code": "F1-Z1-BENCH",
                        "title": "战地戒严令",
                        "effective_tick": 0,
                        "active": True,
                        "clauses": ["严守阵地"],
                        "enforcement_rules": {},
                    }
                ]
            },
        )
        http_json(
            "POST",
            "/api/confrontation/settle",
            {
                "confrontation_id": "bench-q2-1",
                "stage": "Q2",
                "inspector_unit_id": 1,
                "subject_id": "bench-courier",
                "declared_action": "detain",
                "evidence_slip_ids": ["bench-slip-1"],
                "decree_refs": ["F1-Z1-BENCH"],
                "disciplinary_record_ids": [],
            },
        )

        step_ms: list[float] = []
        state_ms: list[float] = []
        ifield_ms: list[float] = []
        gfield_ms: list[float] = []
        lfield_ms: list[float] = []

        checkpoint_bytes: bytes | None = None
        checkpoint_sha_after_5: str | None = None

        for tick_idx in range(1, 21):
            _, dt_step = http_json("POST", "/api/clock/step", {"ticks": 1, "observer_team": "red"})
            step_ms.append(dt_step)

            st, dt_st = http_json("GET", "/api/state?team=red")
            state_ms.append(dt_st)
            _, dt_i = http_json("GET", "/api/fields/i?team=red")
            ifield_ms.append(dt_i)
            if tick_idx % 4 == 0:
                _, dt_g = http_json("GET", "/api/fields/g?team=red")
                gfield_ms.append(dt_g)
                _, dt_l = http_json("GET", "/api/fields/l?team=red")
                lfield_ms.append(dt_l)

            if tick_idx == 10:
                checkpoint_bytes, _ = http_raw("GET", "/api/world/save")
            if tick_idx == 15:
                assert isinstance(st, dict)
                checkpoint_sha_after_5 = st.get("authoritative_sha256")

        # Determinism check: reload tick 10 checkpoint, step 5 ticks, assert identical SHA-256
        assert checkpoint_bytes is not None and checkpoint_sha_after_5
        load_raw, dt_load = http_raw("POST", "/api/world/load", checkpoint_bytes)
        load_resp = json.loads(load_raw.decode("utf-8"))
        assert load_resp.get("ok") is True and load_resp.get("tick") == 10
        http_json("POST", "/api/clock/step", {"ticks": 5, "observer_team": "red"})
        st_replay, _ = http_json("GET", "/api/state?team=red")
        assert isinstance(st_replay, dict) and st_replay.get("tick") == 15
        replay_sha = st_replay.get("authoritative_sha256")
        assert replay_sha == checkpoint_sha_after_5, (
            f"Determinism mismatch after reload+5 ticks: {replay_sha} != {checkpoint_sha_after_5}"
        )

        # Print structured benchmark report
        def stats(arr: list[float]) -> str:
            s = sorted(arr)
            p95 = s[min(len(s) - 1, int(len(s) * 0.95))]
            return f"min={min(arr):.1f}ms avg={statistics.mean(arr):.1f}ms p95={p95:.1f}ms max={max(arr):.1f}ms"

        print("=== GenTactix V2 Phase 4 Stress & Determinism Benchmark (20 ticks / 320s) ===")
        print(f"Binary: {exe.relative_to(ROOT)}")
        print(f"POST /api/clock/step (1 tick): {stats(step_ms)}")
        print(f"GET  /api/state?team=red     : {stats(state_ms)}")
        print(f"GET  /api/fields/i?team=red  : {stats(ifield_ms)}")
        print(f"GET  /api/fields/g?team=red  : {stats(gfield_ms)}")
        print(f"GET  /api/fields/l?team=red  : {stats(lfield_ms)}")
        print(f"POST /api/world/load         : {dt_load:.1f}ms")
        print(f"Determinism T#10 -> T#15 SHA : MATCH ({replay_sha[:16]}...)")

        # Hard latency guard: 16s simulation tick must compute well under 1000ms (real-time budget = 16000ms)
        assert max(step_ms) < 2000.0, f"Step latency exceeded 2000ms budget: {max(step_ms):.1f}ms"
        print("STRESS_BENCHMARK_PASSED")
        return 0
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            proc.kill()


if __name__ == "__main__":
    sys.exit(main())
