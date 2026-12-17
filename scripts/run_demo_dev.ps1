# GenTactix V2 · demo 分支一键本地起服试玩脚手架（遵循 D7：保持开发态，无打包开销）
param(
    [string]$Listen = "127.0.0.1:8767",
    [string]$Scenario = "data/scenarios/sandbox_test.json",
    [switch]$Release
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
# Windows Vitest/Vite 大写盘符规范化
if ($RepoRoot -match '^[a-z]:') {
    $RepoRoot = $RepoRoot.Substring(0, 1).ToUpper() + $RepoRoot.Substring(1)
}

Write-Host "[GenTactix Demo] RepoRoot = $RepoRoot" -ForegroundColor Cyan
Write-Host "[GenTactix Demo] Building gentactix-server..." -ForegroundColor Cyan

Push-Location $RepoRoot
try {
    if ($Release) {
        cargo build --release -p gentactix-server
        $ServerExe = Join-Path $RepoRoot "target\release\gentactix-server.exe"
    } else {
        cargo build -p gentactix-server
        $ServerExe = Join-Path $RepoRoot "target\debug\gentactix-server.exe"
    }
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }

    Write-Host "[GenTactix Demo] Starting Rust server on http://$Listen ($Scenario)..." -ForegroundColor Green
    $srv = Start-Process -FilePath $ServerExe `
        -ArgumentList @("--listen", $Listen, "--scenario", $Scenario) `
        -WorkingDirectory $RepoRoot `
        -PassThru -NoNewWindow

    try {
        $healthy = $false
        for ($i = 0; $i -lt 40; $i++) {
            try {
                $resp = Invoke-WebRequest -Uri "http://$Listen/health" -UseBasicParsing -TimeoutSec 2
                if ($resp.StatusCode -eq 200) { $healthy = $true; break }
            } catch {}
            Start-Sleep -Milliseconds 250
        }
        if (-not $healthy) { throw "gentactix-server failed health check on http://$Listen/health" }

        Write-Host "[GenTactix Demo] Backend ready! Starting Vite frontend at http://127.0.0.1:5173 ..." -ForegroundColor Green
        Push-Location (Join-Path $RepoRoot "frontend")
        try {
            npm run dev
        } finally {
            Pop-Location
        }
    } finally {
        if ($srv -and -not $srv.HasExited) {
            Write-Host "[GenTactix Demo] Stopping gentactix-server (PID $($srv.Id))..." -ForegroundColor Yellow
            Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
        }
    }
} finally {
    Pop-Location
}
