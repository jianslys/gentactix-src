// GenTactix V2 frontend · 四号 G 真 3D 刚体姿态与高低机俯仰动力学解算器（纯数学零 Pixi 依赖）

import { interpolateKeyframes } from '../engine/playback';
import type { TerrainModel, TickPlayback, UnitState, Vec2 } from '../engine/types';
import {
  sampleHullDegAt,
  sampleVehicleTelemetryAt,
  shortestAngleDeltaDeg,
} from './cadenceSampler';

export const PZ4G_PX_PER_M = 96;
export const PZ4G_WORLD_SPAN_M = 1024 / PZ4G_PX_PER_M;

export const TILT_KNOTS_DEG = [0.0, 0.25, 0.5, 0.75, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0] as const;
export const HULL_PARALLAX_DY_M = 0.52;
export const TURRET_PARALLAX_DY_M = 1.35;
export const BARREL_PIVOT_DY_M = 1.22;

export const TRUNNION_X_M = 0.88;
export const MANTLET_CENTER_X_M = 1.35;
export const BARREL_CENTER_X_M = 2.75;
export const ELEV_MIN_DEG = -15.0;
export const ELEV_MAX_DEG = 25.0;
export const ELEV_STEP_DEG = 0.5;
export const ELEV_FRAME_COUNT = 81;

export interface TiltBlendPlan {
  f0: number;
  f1: number;
  deg0: number;
  deg1: number;
  wMag: number;
  contDeg: number;
  contDirRad: number;
  snappedDirRad: number;
}

export interface TankDynamicAttitude {
  chassisTiltDeg: number;
  chassisDipRad: number;
  worldElevDeg: number;
  gunElevDeg: number;
  shotHullDxM: number;
  shotHullDyM: number;
  shotTrackDxM: number;
}

export function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** 炮管一阶液压后坐（KwK 40 锁定：45ms 后坐峰，240ms 指数复进） */
export function computeFirstOrderRecoil(ageMs: number, kickMs = 45, recoverMs = 240): number {
  if (ageMs < 0 || ageMs > kickMs + recoverMs * 3) return 0;
  if (ageMs <= kickMs) return Math.sin((ageMs / kickMs) * Math.PI * 0.5);
  return Math.exp(-(ageMs - kickMs) / (recoverMs * 0.55));
}

function knotFrameIdx(dirIdx: number, knotIdx: number): number {
  if (knotIdx <= 0) return 0;
  return 1 + dirIdx * (TILT_KNOTS_DEG.length - 1) + (knotIdx - 1);
}

/** 运动补偿双帧倾角混合计划（仅在径向相邻两帧间混合，杜绝 4 帧双炮塔重影） */
export function computeTiltBlendPlan(dirRad: number, tiltDeg: number): TiltBlendPlan {
  const clamped = clampNum(tiltDeg, 0, 5.0);
  const degNorm = ((((dirRad * 180) / Math.PI) % 360) + 360) % 360;
  const nearestDir = Math.round(degNorm / 45.0) % 8;
  const snappedDirRad = (nearestDir * Math.PI) / 4;
  if (clamped < 0.015) {
    return { f0: 0, f1: 0, deg0: 0, deg1: 0, wMag: 0, contDeg: 0, contDirRad: dirRad, snappedDirRad: 0 };
  }
  let k0 = 0;
  while (k0 < TILT_KNOTS_DEG.length - 2 && clamped > TILT_KNOTS_DEG[k0 + 1]!) k0 += 1;
  const k1 = k0 + 1;
  const deg0 = TILT_KNOTS_DEG[k0]!;
  const deg1 = TILT_KNOTS_DEG[k1]!;
  const wMag = clampNum((clamped - deg0) / Math.max(1e-4, deg1 - deg0), 0, 1);
  return {
    f0: knotFrameIdx(nearestDir, k0),
    f1: knotFrameIdx(nearestDir, k1),
    deg0,
    deg1,
    wMag,
    contDeg: clamped,
    contDirRad: dirRad,
    snappedDirRad,
  };
}

/** 双线性采样当前战场地形高程（米），驱动真实坡度俯仰/侧倾与火炮高低角解算 */
export function sampleTerrainElevationM(terrain: TerrainModel | undefined, x: number, y: number): number {
  if (!terrain) return 0;
  const bin = terrain.binary;
  if (bin && bin.rows > 0 && bin.cols > 0 && bin.elevationM.length >= bin.rows * bin.cols) {
    const gx = clampNum(x / Math.max(1e-3, bin.cellM) - 0.5, 0, bin.cols - 1);
    const gy = clampNum(y / Math.max(1e-3, bin.cellM) - 0.5, 0, bin.rows - 1);
    const c0 = Math.floor(gx);
    const r0 = Math.floor(gy);
    const c1 = Math.min(bin.cols - 1, c0 + 1);
    const r1 = Math.min(bin.rows - 1, r0 + 1);
    const fx = gx - c0;
    const fy = gy - r0;
    const z00 = bin.elevationM[r0 * bin.cols + c0] ?? 0;
    const z10 = bin.elevationM[r0 * bin.cols + c1] ?? 0;
    const z01 = bin.elevationM[r1 * bin.cols + c0] ?? 0;
    const z11 = bin.elevationM[r1 * bin.cols + c1] ?? 0;
    return (z00 * (1 - fx) + z10 * fx) * (1 - fy) + (z01 * (1 - fx) + z11 * fx) * fy;
  }
  let h = 0;
  for (const hill of terrain.hills) {
    const dx = x - hill.center.x;
    const dy = y - hill.center.y;
    const r2 = Math.max(1, hill.radiusM * hill.radiusM);
    h += hill.heightM * Math.exp(-(dx * dx + dy * dy) / (2 * r2));
  }
  return h;
}

/** 确定性计算四号 G 在任意毫秒的真 3D 悬挂纵倾/侧倾、开火后坐摇摆与高低机俯仰角 */
export function computeTankDynamicAttitude(
  u: UnitState,
  hullDeg: number,
  turretDeg: number,
  fireAgeMs: number,
  playback: TickPlayback | null,
  elapsedMs: number,
  terrain: TerrainModel | undefined,
  targetPos: Vec2 | undefined,
): TankDynamicAttitude {
  const hullRad = (hullDeg * Math.PI) / 180;
  const turretRelRad = (shortestAngleDeltaDeg(hullDeg, turretDeg) * Math.PI) / 180;
  const cosH = Math.cos(hullRad);
  const sinH = Math.sin(hullRad);

  let pitchDeg = 0;
  let rollDeg = 0;
  if (terrain) {
    const zFront = sampleTerrainElevationM(terrain, u.pos.x + cosH * 2.4, u.pos.y + sinH * 2.4);
    const zRear = sampleTerrainElevationM(terrain, u.pos.x - cosH * 2.4, u.pos.y - sinH * 2.4);
    const zRight = sampleTerrainElevationM(terrain, u.pos.x - sinH * 1.4, u.pos.y + cosH * 1.4);
    const zLeft = sampleTerrainElevationM(terrain, u.pos.x + sinH * 1.4, u.pos.y - cosH * 1.4);
    pitchDeg += clampNum((Math.atan2(zFront - zRear, 4.8) * 180) / Math.PI, -4.2, 4.2);
    rollDeg += clampNum((Math.atan2(zLeft - zRight, 2.8) * 180) / Math.PI, -4.2, 4.2);
  }

  const unitSegs = playback?.unitCadence?.[u.id];
  const kf = playback?.keyframes?.[u.id];
  const tel = sampleVehicleTelemetryAt(unitSegs, elapsedMs, u.powertrain, hullDeg, kf);

  if (kf && kf.length >= 2) {
    const pPrev = interpolateKeyframes(kf, Math.max(0, elapsedMs - 180))?.pos ?? u.pos;
    const pCurr = interpolateKeyframes(kf, elapsedMs)?.pos ?? u.pos;
    const pNext = interpolateKeyframes(kf, elapsedMs + 180)?.pos ?? u.pos;
    const vPrev = ((pCurr.x - pPrev.x) * cosH + (pCurr.y - pPrev.y) * sinH) / 0.18;
    const vNext = ((pNext.x - pCurr.x) * cosH + (pNext.y - pCurr.y) * sinH) / 0.18;
    const accelMps2 = clampNum((vNext - vPrev) / 0.18, -5.5, 4.0);
    pitchDeg += accelMps2 * 0.45;
  }

  if (tel.phase === 'braking') pitchDeg -= 1.65;
  else if (tel.phase === 'accelerating') pitchDeg += 0.95;
  else if (tel.phase === 'shifting_gear') pitchDeg -= 0.72;

  const hPrev = sampleHullDegAt(unitSegs, Math.max(0, elapsedMs - 160), hullDeg);
  const hNext = sampleHullDegAt(unitSegs, elapsedMs + 160, hullDeg);
  const yawRateRadS = ((shortestAngleDeltaDeg(hPrev, hNext) * Math.PI) / 180) / 0.32;
  rollDeg += clampNum(-yawRateRadS * Math.max(0.8, tel.speedMps) * 1.1, -2.4, 2.4);

  let vibDipX = 0;
  let vibDipZ = 0;
  if (u.alive && (tel.rpm > 0 || tel.phase !== 'engine_off')) {
    const tSec = elapsedMs * 0.001 + u.id * 0.37;
    const ignBoost = tel.phase === 'ignition' ? 2.6 : 1.0;
    const amp = (0.1 + clampNum(tel.rpm / 3000, 0, 1) * 0.14 + tel.throttle * 0.18) * ignBoost;
    vibDipX = amp * Math.sin(tSec * 22.0);
    vibDipZ = amp * 0.65 * Math.cos(tSec * 29.5);
  }

  let gunBounceDeg = 0;
  let shotHullDxM = 0;
  let shotHullDyM = 0;
  let shotTrackDxM = 0;
  if (fireAgeMs >= 0 && fireAgeMs < 1400) {
    const tSec = fireAgeMs * 0.001;
    const rockWave = Math.sin(tSec * 9.8) * Math.exp(-tSec * 3.8);
    const kickDeg = 2.55 * rockWave;
    pitchDeg += kickDeg * Math.cos(turretRelRad);
    rollDeg += kickDeg * Math.sin(turretRelRad);
    gunBounceDeg = -2.1 * Math.sin(tSec * 14.2) * Math.exp(-tSec * 4.4);

    const pulseH = computeFirstOrderRecoil(fireAgeMs, 45, 240);
    const pulseT = computeFirstOrderRecoil(fireAgeMs, 52, 276);
    const ax = -Math.cos(turretRelRad);
    const lat = -Math.sin(turretRelRad);
    shotTrackDxM = ax * (3.0 / PZ4G_PX_PER_M) * pulseT;
    shotHullDxM = ax * ((3.0 * pulseT + 1.2 * pulseH) / PZ4G_PX_PER_M);
    shotHullDyM = lat * ((1.8 * pulseH) / PZ4G_PX_PER_M);
  }

  const dipX = -pitchDeg + vibDipX;
  const dipZ = rollDeg + vibDipZ;
  const chassisTiltDeg = Math.min(5.0, Math.hypot(dipX, dipZ));
  const chassisDipRad = Math.atan2(dipZ, dipX);

  const turDipRad = chassisDipRad - turretRelRad;
  const chassisPitchAlongBarrelDeg = chassisTiltDeg * Math.cos(turDipRad);
  let gunElevDeg = 0;
  if (targetPos) {
    const dist = Math.max(8, Math.hypot(targetPos.x - u.pos.x, targetPos.y - u.pos.y));
    const zSelf = sampleTerrainElevationM(terrain, u.pos.x, u.pos.y);
    const zTgt = sampleTerrainElevationM(terrain, targetPos.x, targetPos.y);
    const ballisticDropM = 0.5 * 9.81 * (dist / 750) * (dist / 750);
    const reqWorldDeg = (Math.atan2(zTgt - zSelf + ballisticDropM, dist) * 180) / Math.PI;
    gunElevDeg = clampNum(reqWorldDeg + chassisPitchAlongBarrelDeg, -10.0, 20.0);
  }
  const worldElevDeg = clampNum(gunElevDeg + gunBounceDeg - chassisPitchAlongBarrelDeg, ELEV_MIN_DEG, ELEV_MAX_DEG);

  return { chassisTiltDeg, chassisDipRad, worldElevDeg, gunElevDeg, shotHullDxM, shotHullDyM, shotTrackDxM };
}
