// GenTactix V2 frontend · 统一毫秒节奏表采样器（单兵行动门姿态 / 载具炮塔平滑回转 / 精确单发后坐力）

import type { FieldHdAssetKey } from '../art/fieldHdAssets';
import { interpolateKeyframes } from '../engine/playback';
import type {
  BackendCadenceSegment,
  CadenceInterruptTier,
  CadencePhase,
  ObservedSoldier,
  TickPlayback,
  UnitKeyframe,
  VehiclePowertrainView,
} from '../engine/types';

let debugEntityLabelsEnabled = false;

export function isDebugEntityLabelsEnabled(): boolean {
  return debugEntityLabelsEnabled;
}

export function setDebugEntityLabelsEnabled(enabled: boolean): void {
  debugEntityLabelsEnabled = enabled;
}

export interface SampledVehicleTelemetry {
  phase: CadencePhase;
  gear: number;
  rpm: number;
  speedMps: number;
  throttle: number;
  hullDeg: number;
  turretDeg: number;
  trackLMps: number;
  trackRMps: number;
  interruptTier?: CadenceInterruptTier;
}

export interface IntegratedTrackOffsets {
  leftM: number;
  rightM: number;
  leftMps: number;
  rightMps: number;
}

/** 沿节奏表平滑插值车体世界航向角（度），零 16s 末瞬切。 */
export function sampleHullDegAt(
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
  fallbackDeg: number,
): number {
  if (!segments || segments.length === 0) return fallbackDeg;
  const hullSegs = segments.filter(
    (s) => s.hull_deg_start !== undefined && s.hull_deg_end !== undefined,
  );
  if (hullSegs.length === 0) return fallbackDeg;

  const first = hullSegs[0]!;
  if (elapsedMs <= first.start_ms) return first.hull_deg_start!;
  for (const seg of hullSegs) {
    if (elapsedMs >= seg.start_ms && elapsedMs <= seg.end_ms) {
      const span = Math.max(1, seg.end_ms - seg.start_ms);
      const t = Math.max(0, Math.min(1, (elapsedMs - seg.start_ms) / span));
      const d = shortestAngleDeltaDeg(seg.hull_deg_start!, seg.hull_deg_end!);
      return seg.hull_deg_start! + d * t;
    }
    if (elapsedMs < seg.start_ms) return seg.hull_deg_start!;
  }
  return hullSegs[hullSegs.length - 1]!.hull_deg_end!;
}

/** 履带从动投影：直接由车体真实位移 Δp 与车体旋转 Δθ 积分出左右履带接地滚动米数。
 *  铁律：车体不动 -> 履带绝对不动；直线进退 -> 1:1 咬地；ClutchBrake 弧转 -> 内侧自动近乎刹死；双流原地转 -> 自动异向。 */
export function computeTrackRollFromBodyMotion(
  keyframes: UnitKeyframe[] | undefined,
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
  fallbackHullDeg: number,
  halfTrackGaugeM = 1.2,
): IntegratedTrackOffsets {
  if (elapsedMs <= 0 || (!keyframes?.length && !segments?.length)) {
    return { leftM: 0, rightM: 0, leftMps: 0, rightMps: 0 };
  }
  const stepMs = 100;
  let leftM = 0;
  let rightM = 0;
  let leftMps = 0;
  let rightMps = 0;

  let prevMs = 0;
  let prevPos = interpolateKeyframes(keyframes, 0)?.pos ?? { x: 0, y: 0 };
  let prevHull = sampleHullDegAt(segments, 0, fallbackHullDeg);

  while (prevMs < elapsedMs) {
    const nextMs = Math.min(elapsedMs, prevMs + stepMs);
    const dtSec = Math.max(1e-4, (nextMs - prevMs) / 1000);
    const nextPos = interpolateKeyframes(keyframes, nextMs)?.pos ?? prevPos;
    const nextHull = sampleHullDegAt(segments, nextMs, prevHull);

    const dHullDeg = shortestAngleDeltaDeg(prevHull, nextHull);
    const midRad = ((prevHull + 0.5 * dHullDeg) * Math.PI) / 180;
    const dx = nextPos.x - prevPos.x;
    const dy = nextPos.y - prevPos.y;
    const dsFwd = dx * Math.cos(midRad) + dy * Math.sin(midRad);
    const dYawRad = (dHullDeg * Math.PI) / 180;

    // World coords (+x right, +y down): clockwise right turn has dYawRad > 0 -> left outer track rolls farther
    const dLeft = dsFwd + dYawRad * halfTrackGaugeM;
    const dRight = dsFwd - dYawRad * halfTrackGaugeM;
    leftM += dLeft;
    rightM += dRight;
    leftMps = dLeft / dtSec;
    rightMps = dRight / dtSec;

    prevMs = nextMs;
    prevPos = nextPos;
    prevHull = nextHull;
  }

  return { leftM, rightM, leftMps, rightMps };
}

export function formatGearLabel(gear: number): string {
  if (gear < 0) return 'R';
  if (gear === 0) return 'N';
  return `G${gear}`;
}

export function formatPhaseZh(phase: CadencePhase): string {
  switch (phase) {
    case 'engine_off': return '熄火';
    case 'ignition': return '冷机点火';
    case 'idle': return '怠速';
    case 'shifting_gear': return '离合换挡';
    case 'accelerating': return '提速';
    case 'cruising': return '巡航';
    case 'braking': return '制动';
    case 'turning': return '差速转向';
    case 'turret_slew': return '炮塔回转';
    case 'firing': return '开火击发';
    case 'stow_weapon': return '收枪/收架';
    case 'deploy_weapon': return '架枪展开';
    case 'transition_pose': return '姿态过渡';
    case 'emergency_drop': return '紧急扑倒';
    case 'move': return '行进';
    case 'operate': return '作业';
    case 'stand': return '站姿';
    case 'crouch': return '蹲姿';
    case 'prone': return '卧姿';
    case 'supine': return '仰卧/倒地';
  }
}

export function formatInterruptZh(tier?: CadenceInterruptTier): string {
  if (!tier) return '自由';
  if (tier.tier === 'hard_locked') return '硬锁';
  if (tier.tier === 'cleanup_cost') return `收尾${tier.abort_ms}ms`;
  return '自由';
}

/** 采样载具在任意毫秒下的真实动力/转速/档位/车体航向/左右履带从动速率/炮塔读数。 */
export function sampleVehicleTelemetryAt(
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
  fallbackPowertrain?: VehiclePowertrainView,
  fallbackFacingDeg = 0,
  keyframes?: UnitKeyframe[],
): SampledVehicleTelemetry {
  const seg = samplePrimaryCadenceAt(segments, elapsedMs);
  const hullDeg = sampleHullDegAt(segments, elapsedMs, fallbackFacingDeg);
  const hasTurretTrack = Boolean(
    segments?.some((s) => s.turret_deg_start !== undefined && s.turret_deg_end !== undefined),
  );
  const turretDeg = hasTurretTrack
    ? sampleTurretDegAt(segments, elapsedMs, fallbackPowertrain?.turret_facing_deg ?? hullDeg)
    : hullDeg;
  const roll = computeTrackRollFromBodyMotion(keyframes, segments, elapsedMs, fallbackFacingDeg);
  if (!seg) {
    return {
      phase: fallbackPowertrain?.engine_running ? 'idle' : 'engine_off',
      gear: fallbackPowertrain?.gear ?? 0,
      rpm: fallbackPowertrain?.rpm ?? 0,
      speedMps: Math.abs(fallbackPowertrain?.speed_mps ?? 0),
      throttle: fallbackPowertrain?.throttle ?? 0,
      hullDeg,
      turretDeg,
      trackLMps: roll.leftMps,
      trackRMps: roll.rightMps,
      interruptTier: { tier: 'free' },
    };
  }
  const span = Math.max(1, seg.end_ms - seg.start_ms);
  const t = Math.max(0, Math.min(1, (elapsedMs - seg.start_ms) / span));
  const r0 = seg.rpm_start ?? fallbackPowertrain?.rpm ?? 0;
  const r1 = seg.rpm_end ?? r0;
  return {
    phase: seg.phase,
    gear: seg.gear ?? fallbackPowertrain?.gear ?? 0,
    rpm: Math.round(r0 + (r1 - r0) * t),
    speedMps: seg.speed_mps ?? 0,
    throttle: seg.throttle ?? fallbackPowertrain?.throttle ?? 0,
    hullDeg,
    turretDeg,
    trackLMps: roll.leftMps,
    trackRMps: roll.rightMps,
    interruptTier: seg.interrupt_tier,
  };
}

export function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  let d = (toDeg - fromDeg) % 360;
  if (d > 180) d -= 360;
  else if (d <= -180) d += 360;
  return d;
}

/** 采样当前毫秒对应的非炮塔主动作段（姿态 / 动力档位）。 */
export function samplePrimaryCadenceAt(
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
): BackendCadenceSegment | undefined {
  if (!segments || segments.length === 0) return undefined;
  let lastPrimary: BackendCadenceSegment | undefined;
  for (const seg of segments) {
    if (seg.phase === 'turret_slew' || seg.phase === 'firing') continue;
    lastPrimary = seg;
    if (elapsedMs >= seg.start_ms && elapsedMs <= seg.end_ms) {
      return seg;
    }
  }
  return lastPrimary;
}

/** 沿节奏表采样坦克炮塔当前绝对世界朝向（度），平滑回转，零瞬切。 */
export function sampleTurretDegAt(
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
  fallbackDeg: number,
): number {
  if (!segments || segments.length === 0) return fallbackDeg;
  const turretSegs = segments
    .filter((s) => s.turret_deg_start !== undefined && s.turret_deg_end !== undefined)
    .sort((a, b) => a.start_ms - b.start_ms);
  if (turretSegs.length === 0) return fallbackDeg;

  const first = turretSegs[0]!;
  if (elapsedMs < first.start_ms) {
    return first.turret_deg_start!;
  }
  for (const seg of turretSegs) {
    if (elapsedMs >= seg.start_ms && elapsedMs <= seg.end_ms) {
      const span = Math.max(1, seg.end_ms - seg.start_ms);
      const t = Math.max(0, Math.min(1, (elapsedMs - seg.start_ms) / span));
      const d = shortestAngleDeltaDeg(seg.turret_deg_start!, seg.turret_deg_end!);
      return seg.turret_deg_start! + d * t;
    }
    if (elapsedMs < seg.start_ms) {
      return seg.turret_deg_start!;
    }
  }
  return turretSegs[turretSegs.length - 1]!.turret_deg_end!;
}

/** 采样某单位最近一次真实开火事件距今的毫秒数（用于驱动一阶液压后坐力）；未开火返回 -1。 */
export function sampleLastFireAgeMs(
  playback: TickPlayback | null | undefined,
  unitId: number,
  elapsedMs: number,
): number {
  const fireEvents = playback?.fireEvents;
  if (!fireEvents || fireEvents.length === 0) return -1;
  let latestMs = -1;
  for (const ev of fireEvents) {
    if (ev.sourceUnitId === unitId && ev.ms <= elapsedMs && ev.ms > latestMs) {
      latestMs = ev.ms;
    }
  }
  return latestMs >= 0 ? elapsedMs - latestMs : -1;
}

/** 根据后端单兵节奏表段精确驱动 Enlisted 姿态（趴下->蹲->站->跑，严禁瞬切）。 */
export function resolveSoldierPoseFromCadence(
  s: ObservedSoldier,
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
): { poseKey: FieldHdAssetKey; moving: boolean } {
  if (!s.alive) return { poseKey: 'soldier.supine_down', moving: false };
  const wpn = (s.weaponId ?? '').toLowerCase();
  const isMg = wpn.includes('mg');
  const isSmg = wpn.includes('mp40') || wpn.includes('ppsh') || wpn.includes('smg');

  const seg = samplePrimaryCadenceAt(segments, elapsedMs);
  if (seg) {
    if (seg.phase === 'supine') return { poseKey: 'soldier.supine_down', moving: false };
    if (seg.phase === 'emergency_drop' || seg.phase === 'prone') {
      return { poseKey: isMg ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98', moving: false };
    }
    if (seg.phase === 'crouch' || seg.phase === 'operate') {
      return { poseKey: 'soldier.crouch_aim_k98', moving: false };
    }
    if (seg.phase === 'transition_pose') {
      const span = Math.max(1, seg.end_ms - seg.start_ms);
      const t = (elapsedMs - seg.start_ms) / span;
      const pose = t < 0.5 ? (seg.pose_from ?? 'crouch') : (seg.pose_to ?? 'crouch');
      if (pose === 'prone') {
        return { poseKey: isMg ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98', moving: false };
      }
      if (pose === 'crouch') return { poseKey: 'soldier.crouch_aim_k98', moving: false };
      if (pose === 'supine') return { poseKey: 'soldier.supine_down', moving: false };
      return { poseKey: isSmg ? 'soldier.stand_aim_mp40' : 'soldier.stand_aim_k98', moving: false };
    }
    if (seg.phase === 'stow_weapon' || seg.phase === 'deploy_weapon') {
      const pose = seg.pose_from ?? 'crouch';
      if (pose === 'prone') {
        return { poseKey: isMg ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98', moving: false };
      }
      if (pose === 'crouch') return { poseKey: 'soldier.crouch_aim_k98', moving: false };
      return { poseKey: isSmg ? 'soldier.stand_aim_mp40' : 'soldier.stand_aim_k98', moving: false };
    }
    if (seg.phase === 'move') {
      const pose = seg.pose_to ?? seg.pose_from ?? 'stand';
      if (pose === 'prone') {
        return { poseKey: isMg ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98', moving: true };
      }
      if (pose === 'crouch') return { poseKey: 'soldier.crouch_aim_k98', moving: true };
      return { poseKey: 'soldier.stand_march_k98', moving: true };
    }
  }

  // Fallback when no cadence segments are present (e.g. tick 0 idle or offline mock)
  if (s.posture === 'prone') {
    return { poseKey: isMg ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98', moving: false };
  }
  if (s.posture === 'pinned') {
    return { poseKey: 'soldier.crouch_aim_k98', moving: false };
  }
  if (s.orderKind === 'move') {
    return { poseKey: 'soldier.stand_march_k98', moving: true };
  }
  return { poseKey: isSmg ? 'soldier.stand_aim_mp40' : 'soldier.stand_aim_k98', moving: false };
}
