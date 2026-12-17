// GenTactix V2 frontend · 单兵 8 层模块骨骼运动学求解器（零 PixiJS 依赖，1:1 对齐试验场 soldier_lab.js）
// 严格只读消费后端 soldierKeyframes + soldierCadence + fireEvents：零滑步步态、原地转向垫步、离心倾身、14套姿势与7帧背枪

import type { BackendCadenceSegment, ObservedSoldier, UnitKeyframe, Vec2 } from '../engine/types';
import { interpolateKeyframes } from '../engine/playback';
import { samplePrimaryCadenceAt, shortestAngleDeltaDeg } from './cadenceSampler';
import {
  PRONE_CYCLE_M,
  SOLDIER_GAIT_MODES,
  applyUnarmedSlungPosture,
  applyWeaponSocket,
  blendPoses,
  clamp,
  clonePoseWithWeapon,
  computeSoldierRecoil,
  computeWeaponSocket,
  evalGaitFoot,
  makeFreeRunArm,
  makeWalkArmSwing,
  normAngleRad,
  parseOperateAction,
  parseStance,
  resolveWeaponKey,
  smoothstep,
  stanceToPoseKey,
  type ArmSwingSpec,
  type GaitModeKey,
  type KinWalkLegSpec,
  type LegBlendSpec,
  type OperateActionKey,
  type RecoilOffsets,
  type SoldierPoseSpec,
  type SoldierStanceKey,
} from './pixiSoldierPoses';

export {
  ARM_PIVOT_PX,
  LEG_PIVOTS,
  PRONE_CYCLE_M,
  SOLDIER_GAIT_MODES,
  SOLDIER_PX_PER_M,
  evalGaitFoot,
  resolveWeaponKey,
  smoothstep,
  type ArmSlotZ,
  type ArmSwingLayer,
  type ArmSwingSpec,
  type GaitModeKey,
  type KinWalkLegSpec,
  type LegBlendSpec,
  type LegPivotSpec,
  type ModularWeaponKey,
  type OperateActionKey,
  type RecoilOffsets,
  type SoldierPoseSpec,
  type SoldierStanceKey,
} from './pixiSoldierPoses';

export interface SoldierMotionSample {
  pos: Vec2;
  vx: number;
  vy: number;
  speedMps: number;
  distM: number;
  bodyRad: number;
  aimRad: number;
  waistTwistRad: number;
  leanFwd: number;
  leanLat: number;
  gaitCycle01: number;
  stepHalfIndex: number;
  isTurningInPlace: boolean;
  turnStepCycle01: number;
  sprinting: boolean;
  moving: boolean;
  stance: SoldierStanceKey;
}

export interface SolvedSoldierRigFrame {
  pose: SoldierPoseSpec;
  legBlendL: LegBlendSpec | null;
  legBlendR: LegBlendSpec | null;
  kinWalkL: KinWalkLegSpec | null;
  kinWalkR: KinWalkLegSpec | null;
  armSwingL: ArmSwingSpec | null;
  armSwingR: ArmSwingSpec | null;
  rec: RecoilOffsets;
  bodyRad: number;
  upperTwistRad: number;
  slungKar98kFrame: number | null;
  proneSlungKar98k: boolean;
  shadowRx: number;
  shadowRy: number;
}

/** 纯只读积分：直接由后端下发的 soldierKeyframes + soldierCadence 积分真实位移、离心侧倾与原地转向垫步相位。 */
export function sampleSoldierKinematics(
  soldier: ObservedSoldier,
  keyframes: UnitKeyframe[] | undefined,
  segments: BackendCadenceSegment[] | undefined,
  elapsedMs: number,
  yawRateRadS = 0,
  turnCycleAccum = 0,
): SoldierMotionSample {
  const seg = samplePrimaryCadenceAt(segments, elapsedMs);
  const fallbackStance: SoldierStanceKey = !soldier.alive
    ? 'supine'
    : soldier.posture === 'prone'
      ? 'prone'
      : soldier.posture === 'pinned'
        ? 'crouch'
        : 'stand';
  let stance: SoldierStanceKey = fallbackStance;
  if (!soldier.alive || seg?.phase === 'supine') stance = 'supine';
  else if (seg?.phase === 'prone' || seg?.phase === 'emergency_drop') stance = 'prone';
  else if (seg?.phase === 'crouch') stance = parseStance(seg.pose_to ?? seg.pose_from, 'crouch');
  else if (seg?.phase === 'operate') stance = parseStance(seg.pose_from, fallbackStance);
  else if (seg?.phase === 'move') stance = parseStance(seg.pose_to ?? seg.pose_from, fallbackStance);
  else if (seg?.phase === 'transition_pose') {
    const span = Math.max(1, seg.end_ms - seg.start_ms);
    const t = clamp((elapsedMs - seg.start_ms) / span, 0, 1);
    stance = parseStance(t < 0.5 ? seg.pose_from : seg.pose_to, fallbackStance);
  } else if (seg?.phase === 'stow_weapon' || seg?.phase === 'deploy_weapon') {
    stance = parseStance(seg.pose_from, fallbackStance);
  } else if (seg?.phase === 'stand') stance = 'stand';

  const curPos = interpolateKeyframes(keyframes, elapsedMs)?.pos ?? soldier.pos;
  let distM = 0, vx = 0, vy = 0, speedMps = 0, leanFwd = 0, leanLat = 0;

  if (keyframes && keyframes.length >= 2 && elapsedMs > 0) {
    let prevMs = 0;
    let prevPos = interpolateKeyframes(keyframes, 0)?.pos ?? curPos;
    let prevVx = 0, prevVy = 0, prevSpeed = 0;
    while (prevMs < elapsedMs) {
      const nextMs = Math.min(elapsedMs, prevMs + 100);
      const dt = Math.max(1e-4, (nextMs - prevMs) / 1000);
      const nextPos = interpolateKeyframes(keyframes, nextMs)?.pos ?? prevPos;
      const dx = nextPos.x - prevPos.x;
      const dy = nextPos.y - prevPos.y;
      const ds = Math.hypot(dx, dy);
      distM += ds;
      vx = dx / dt; vy = dy / dt; speedMps = ds / dt;
      const ax = (vx - prevVx) / Math.max(0.05, dt);
      const ay = (vy - prevVy) / Math.max(0.05, dt);
      if (speedMps > 0.15) {
        const hx = vx / speedMps;
        const hy = vy / speedMps;
        leanFwd = clamp((ax * hx + ay * hy) / 8.5, -1, 1);
        leanLat = clamp((-ax * hy + ay * hx) / 10.0, -1, 1);
      } else {
        leanFwd = clamp((speedMps - prevSpeed) / Math.max(0.05, dt) / 9.0, -1, 1);
        leanLat = 0;
      }
      prevVx = vx; prevVy = vy; prevSpeed = speedMps; prevMs = nextMs; prevPos = nextPos;
    }
  } else if (seg?.phase === 'move' && (seg.speed_mps ?? 0) > 0.05) {
    speedMps = seg.speed_mps ?? 0;
    distM = speedMps * Math.max(0, (Math.min(elapsedMs, seg.end_ms) - seg.start_ms) / 1000);
    const rad = ((soldier.facingDeg ?? 0) * Math.PI) / 180;
    vx = Math.cos(rad) * speedMps; vy = Math.sin(rad) * speedMps;
  }

  const moving = soldier.alive && stance !== 'supine' && speedMps > 0.08 && (seg ? seg.phase === 'move' : true);
  const sprinting = moving && stance === 'stand' && (speedMps >= 2.25 || (seg?.speed_mps ?? 0) >= 2.35);
  const cycleM =
    stance === 'prone' ? PRONE_CYCLE_M :
    stance === 'crouch' ? SOLDIER_GAIT_MODES.crouch.cycleM :
    sprinting ? SOLDIER_GAIT_MODES.sprint.cycleM : SOLDIER_GAIT_MODES.walk.cycleM;
  const rawCycles = distM / Math.max(0.1, cycleM);
  const gaitCycle01 = (rawCycles + ((soldier.id * 0.37) % 1)) % 1;
  const stepHalfIndex = Math.floor(rawCycles * 2.0);

  const aimRad = ((soldier.facingDeg ?? 0) * Math.PI) / 180;
  let bodyRad = aimRad;
  let segYawRate = yawRateRadS;
  if (moving && speedMps > 0.12) {
    bodyRad = Math.atan2(vy, vx);
  } else if (seg?.hull_deg_start !== undefined && seg.hull_deg_end !== undefined) {
    const span = Math.max(1, seg.end_ms - seg.start_ms);
    const dDeg = shortestAngleDeltaDeg(seg.hull_deg_start, seg.hull_deg_end);
    bodyRad = ((seg.hull_deg_start + dDeg * clamp((elapsedMs - seg.start_ms) / span, 0, 1)) * Math.PI) / 180;
    segYawRate = ((dDeg * Math.PI) / 180) / (span / 1000);
  }
  const isTurningInPlace = soldier.alive && stance !== 'supine' && !moving && Math.abs(segYawRate) > 0.38;
  const turnStepCycle01 = (turnCycleAccum + (isTurningInPlace ? elapsedMs * 0.0022 : 0)) % 1;
  const waistTwistRad = stance === 'prone' || stance === 'supine' ? 0 : clamp(normAngleRad(aimRad - bodyRad), -0.9, 0.9);
  return {
    pos: curPos, vx, vy, speedMps, distM, bodyRad, aimRad, waistTwistRad, leanFwd, leanLat,
    gaitCycle01, stepHalfIndex, isTurningInPlace, turnStepCycle01, sprinting, moving, stance,
  };
}

/** 1:1 复刻试验场 14 套姿态求解：抬枪门、6类作业、背枪三态自由双臂、原地垫步、零滑步步态与部位加权后坐力。 */
export function solveSoldierRigFrame(
  soldier: ObservedSoldier,
  segments: BackendCadenceSegment[] | undefined,
  motion: SoldierMotionSample,
  elapsedMs: number,
  fireAgeMs: number,
): SolvedSoldierRigFrame {
  const wpn = resolveWeaponKey(soldier.weaponId);
  const seg = samplePrimaryCadenceAt(segments, elapsedMs);
  const isFiring = fireAgeMs >= 0 && fireAgeMs < 1400;
  const isRaiseGate = seg?.phase === 'deploy_weapon' && seg.pose_to === 'raise_weapon';
  const aiming = isFiring || seg?.phase === 'firing' || seg?.pose_to === 'stand_aim' || soldier.orderKind === 'fire' || soldier.orderKind === 'suppress';
  const limping = (soldier.regions?.[3]?.integrity ?? 1) < 0.45;
  const opKind: OperateActionKey | null =
    seg?.phase === 'operate'
      ? (parseOperateAction(seg.pose_to) ?? 'bandage')
      : soldier.onSentryDuty && !motion.moving && !aiming && motion.stance === 'stand'
        ? 'recon'
        : null;

  let base: SoldierPoseSpec;
  let weaponSlung = seg?.phase === 'move' && seg.pose_to === 'stand_slung';

  if (!soldier.alive || motion.stance === 'supine') {
    base = clonePoseWithWeapon('supine_rest', wpn);
  } else if (seg?.phase === 'transition_pose') {
    const t = clamp((elapsedMs - seg.start_ms) / Math.max(1, seg.end_ms - seg.start_ms), 0, 1);
    base = blendPoses(
      clonePoseWithWeapon(stanceToPoseKey(parseStance(seg.pose_from, motion.stance), aiming, wpn), wpn),
      clonePoseWithWeapon(stanceToPoseKey(parseStance(seg.pose_to, motion.stance), aiming, wpn), wpn),
      t,
    );
  } else if (seg?.phase === 'emergency_drop') {
    const t = clamp((elapsedMs - seg.start_ms) / Math.max(1, seg.end_ms - seg.start_ms), 0, 1);
    base = t < 0.42
      ? blendPoses(clonePoseWithWeapon('stand_idle', wpn), clonePoseWithWeapon('kneel_aim', wpn), t / 0.42)
      : blendPoses(clonePoseWithWeapon('kneel_aim', wpn), clonePoseWithWeapon(stanceToPoseKey('prone', true, wpn), wpn), (t - 0.42) / 0.58);
  } else if (isRaiseGate && seg) {
    const t = clamp((elapsedMs - seg.start_ms) / Math.max(1, seg.end_ms - seg.start_ms), 0, 1);
    base = blendPoses(clonePoseWithWeapon('stand_idle', wpn), clonePoseWithWeapon('stand_aim', wpn), t);
  } else if (seg?.phase === 'stow_weapon' || seg?.phase === 'deploy_weapon') {
    const rawT = clamp((elapsedMs - seg.start_ms) / Math.max(1, seg.end_ms - seg.start_ms), 0, 1);
    base = blendPoses(
      clonePoseWithWeapon(stanceToPoseKey(motion.stance, true, wpn), wpn),
      clonePoseWithWeapon(stanceToPoseKey(motion.stance, false, wpn), wpn),
      seg.phase === 'stow_weapon' ? rawT : 1 - rawT,
    );
    const reachPeak = Math.sin(rawT * Math.PI);
    base.rArmSpr = 'arm_chest'; base.rArmZ = 'Z5'; base.rArmRot -= reachPeak * 48; base.rArmX -= reachPeak * 6;
    if ((seg.phase === 'stow_weapon' && rawT >= 0.5) || (seg.phase === 'deploy_weapon' && rawT < 0.5)) {
      base.prop = 'none'; weaponSlung = true;
    } else {
      base.propRot -= reachPeak * 34; base.propX -= reachPeak * 12;
    }
  } else if (opKind) {
    const opKey =
      opKind === 'hug_head' ? (motion.stance === 'prone' ? 'prone_hug_head' : 'duck_hug_head') :
      opKind === 'reload' ? 'operate_weapon' : opKind === 'bandage' ? 'operate_item' :
      opKind === 'eat' ? 'eat_messkit' : opKind === 'recon' ? 'look_recon' : 'surrender_raise';
    base = clonePoseWithWeapon(opKey, wpn);
    const osc = Math.sin(elapsedMs * 0.0085 + soldier.id * 1.1);
    if (opKind === 'reload') { base.rArmX += osc * 3.5; base.rArmRot += osc * 11; }
    else if (opKind === 'bandage') { base.lArmRot += osc * 7; base.rArmRot -= osc * 7; }
    else if (opKind === 'eat') { base.rArmX += osc * 3.2; base.headRot += osc * 4; }
    else if (opKind === 'recon') { const scan = Math.sin(elapsedMs * 0.0012 + soldier.id * 1.7); base.torsoRot += scan * 11; base.headRot += scan * 6; }
    else if (opKind === 'hug_head') { const fl = Math.sin(elapsedMs * 0.014 + soldier.id) * 1.2; base.headX -= Math.abs(fl) * 0.6; base.lArmRot += fl; base.rArmRot -= fl; }
    if (opKind !== 'reload') weaponSlung = true;
  } else {
    base = clonePoseWithWeapon(stanceToPoseKey(motion.stance, aiming, wpn), wpn);
  }

  if (weaponSlung && seg?.phase !== 'stow_weapon' && seg?.phase !== 'deploy_weapon' && !opKind) {
    applyUnarmedSlungPosture(base);
  }

  const hasWeapon = base.prop.startsWith('wpn_');
  let weaponParentSocket = hasWeapon
    ? computeWeaponSocket(base.rArmX, base.rArmY, base.rArmRot, base.rArmSc, base.propX, base.propY, base.propRot)
    : null;

  const isProne = base.torso === 'torso_prone';
  const isCrouch = base.torso === 'torso_crouch';
  const isSupine = base.torso === 'torso_supine';

  let legBlendL: LegBlendSpec | null = null, legBlendR: LegBlendSpec | null = null;
  let kinWalkL: KinWalkLegSpec | null = null, kinWalkR: KinWalkLegSpec | null = null;
  let armSwingL: ArmSwingSpec | null = null, armSwingR: ArmSwingSpec | null = null;

  if (motion.moving && !isSupine) {
    const u = motion.gaitCycle01;
    const rad = u * Math.PI * 2;
    if (isProne) {
      const s = Math.sin(rad);
      const lb = s > 0 ? smoothstep(s * 1.1) : 0;
      const rb = s < 0 ? smoothstep(-s * 1.1) : 0;
      legBlendL = { a: 'leg_long_b', b: 'leg_bent_b', w: lb };
      legBlendR = { a: 'leg_long_b', b: 'leg_bent_b', w: rb };
      base.lLegX += lb * 3.5 - rb * 2.0; base.rLegX += rb * 3.5 - lb * 2.0;
      const heave = Math.sin(rad * 2) * 1.4, reach = -s;
      base.lArmSpr = 'arm_forward_bent'; base.lArmZ = 'Z5';
      base.lArmX = 16 + reach * 9.5; base.lArmY = -20.5; base.lArmRot = 2 - reach * 22; base.lArmSc = 0.96 + reach * 0.07;
      if (!hasWeapon) {
        base.rArmSpr = 'arm_forward_bent'; base.rArmZ = 'Z5';
        base.rArmX = 16 - reach * 9.5; base.rArmY = 20.5; base.rArmRot = -2 - reach * 22; base.rArmSc = 0.96 - reach * 0.07;
      } else { base.rArmX += heave * 1.2 + s * 1.8; base.rArmRot -= s * 3.2; }
      base.torsoX += heave; base.torsoY -= s * 1.5; base.torsoRot += s * 2.8; base.headRot -= s * 2.2;
    } else {
      const gaitKey: GaitModeKey = isCrouch ? 'crouch' : motion.sprinting ? 'sprint' : 'walk';
      if (isCrouch) {
        const c = Math.cos(rad);
        legBlendL = { a: 'leg_short_f', b: 'leg_kneel_r', w: smoothstep(0.5 - 0.5 * c) };
        legBlendR = { a: 'leg_short_f', b: 'leg_kneel_r', w: smoothstep(0.5 + 0.5 * c) };
        base.lLegX = c * 5.5; base.rLegX = -c * 5.5 * (limping ? 0.6 : 1.0);
        base.lLegY = 0; base.rLegY = 0; base.lLegRot = 0; base.rLegRot = 0;
      } else {
        const fL = evalGaitFoot(u, gaitKey), fR = evalGaitFoot(u + 0.5, gaitKey);
        kinWalkL = { footX: fL.footX, lift: fL.lift * (motion.sprinting ? 1.25 : 1.0) };
        kinWalkR = { footX: fR.footX * (limping ? 0.58 : 1.0), lift: fR.lift * (limping ? 0.55 : motion.sprinting ? 1.25 : 1.0) };
      }
      const sprintAmp = motion.sprinting ? 1.55 : 1.0;
      const swayY = -1.5 * sprintAmp * Math.sin(rad) + (limping ? Math.max(0, -Math.sin(rad)) * 2.6 : 0);
      const bobX = 0.85 * sprintAmp * Math.cos(rad * 2);
      const shTwist = 3.8 * sprintAmp * Math.cos(rad);
      base.torsoX += bobX + (motion.sprinting ? 4.5 : 0); base.torsoY += swayY;
      base.torsoRot += shTwist + (limping ? Math.max(0, -Math.sin(rad)) * 5.0 : 0);
      base.headX += bobX * 0.5 + (motion.sprinting ? 3.5 : 0); base.headY += swayY * 0.6; base.headRot -= shTwist * 0.8;
      const leftSwing = -Math.cos(rad), rightSwing = Math.cos(rad);

      if (aiming && !motion.sprinting) {
        base.rArmX += bobX * 0.4; base.rArmY += swayY * 0.25; base.rArmRot -= shTwist * 0.68;
        base.lArmX += bobX * 0.4; base.lArmY += swayY * 0.25; base.lArmRot -= shTwist * 0.68;
      } else if (motion.sprinting || isCrouch) {
        const cAmp = motion.sprinting ? 1.0 : 0.78;
        if (isCrouch) { base.headX = 8 + bobX * 0.5; base.headY = swayY * 0.6; base.headRot = -shTwist * 0.8; }
        if (!hasWeapon) {
          armSwingL = makeFreeRunArm(leftSwing * cAmp, false);
          armSwingR = makeFreeRunArm(rightSwing * cAmp, true);
        } else if (wpn === 'wpn_kar98k') {
          armSwingL = makeFreeRunArm(leftSwing * cAmp, false);
          base.rArmSpr = 'arm_chest'; base.rArmZ = 'Z5';
          base.rArmX = -1 + rightSwing * 8.5 * cAmp; base.rArmY = 19.5;
          base.rArmRot = 12 - rightSwing * 20 * cAmp; base.rArmSc = 0.98 + rightSwing * 0.05 * cAmp;
          weaponParentSocket = { lx: 30, ly: -10, lRot: -24 };
        } else {
          const sweep = leftSwing * cAmp;
          base.rArmSpr = 'arm_chest'; base.rArmZ = 'Z5';
          base.rArmX = 1 - sweep * 6.5; base.rArmY = 19.5 + sweep * 1.5; base.rArmRot = -22 + sweep * 18; base.rArmSc = 1.0;
          weaponParentSocket = { lx: 29, ly: -13, lRot: -14 };
          base.lArmSpr = 'arm_chest'; base.lArmZ = 'Z3';
          base.lArmX = 3 + sweep * 6.5; base.lArmY = -19.5 + sweep * 1.5; base.lArmRot = 22 + sweep * 18; base.lArmSc = 1.0;
        }
      } else if (!hasWeapon) {
        armSwingL = makeWalkArmSwing(leftSwing, false, 0.88);
        armSwingR = makeWalkArmSwing(rightSwing, true, 0.88);
      } else if (wpn === 'wpn_kar98k') {
        armSwingL = makeWalkArmSwing(leftSwing, false, 0.88);
        armSwingR = makeWalkArmSwing(rightSwing, true, 0.45);
        armSwingR.slot = 'Z5';
        weaponParentSocket = null;
        base.propX = 11.5 + rightSwing * 12.5 + bobX * 0.35;
        base.propY = 22.5 + swayY * 0.25;
        base.propRot = -7 - rightSwing * 6.5;
      } else {
        const stabRot = -shTwist * 0.42;
        base.rArmX += bobX * 0.55; base.rArmY += swayY * 0.35; base.rArmRot += stabRot;
        base.lArmX += bobX * 0.55; base.lArmY += swayY * 0.35; base.lArmRot += stabRot;
      }
    }
  } else if (motion.isTurningInPlace && !isSupine) {
    const u = motion.turnStepCycle01;
    const s = Math.sin(u * Math.PI * 2);
    if (isProne) {
      const lb = s > 0 ? smoothstep(s * 1.15) : 0, rb = s < 0 ? smoothstep(-s * 1.15) : 0;
      legBlendL = { a: 'leg_long_b', b: 'leg_bent_b', w: lb };
      legBlendR = { a: 'leg_long_b', b: 'leg_bent_b', w: rb };
      base.lLegX += lb * 3 - rb * 2; base.rLegX += rb * 3 - lb * 2;
      base.lArmSpr = 'arm_forward_bent'; base.lArmZ = 'Z5';
      base.lArmX = 16 - s * 7.0; base.lArmY = -20.5; base.lArmRot = 2 + s * 18.0;
      base.rArmX += s * 1.2; base.rArmRot -= s * 3.2; base.torsoRot += s * 2.0;
    } else if (isCrouch) {
      base.lLegX += s * 3; base.lLegRot -= s * 8; base.rLegX -= s * 2.5; base.rLegRot -= s * 7; base.torsoRot += s * 1.5;
    } else {
      const fL = evalGaitFoot(u, 'walk'), fR = evalGaitFoot(u + 0.5, 'walk');
      kinWalkL = { footX: fL.footX * 0.42, lift: fL.lift * 0.85 };
      kinWalkR = { footX: fR.footX * 0.42, lift: fR.lift * 0.85 };
      base.torsoRot += s * 1.8; base.headRot -= s * 1.4;
    }
  } else if (!isSupine) {
    const br = Math.sin(elapsedMs * 0.0021 + soldier.id * 1.3);
    base.torsoX += br * 0.45; base.rArmX += br * 0.35; base.lArmX += br * 0.35;
    if (!aiming && !opKind) base.headRot += Math.sin(elapsedMs * 0.0009 + soldier.id * 2.1) * 7.5;
  }

  if (!isProne && !isSupine) {
    base.torsoX += motion.leanFwd * 4.0; base.torsoY += motion.leanLat * 3.2;
    base.headX += motion.leanFwd * 2.2; base.torsoRot += motion.leanLat * 5.0;
  }

  const inDirectGate = seg?.phase === 'transition_pose' || seg?.phase === 'stow_weapon' || seg?.phase === 'deploy_weapon' || Boolean(opKind);
  if (weaponParentSocket && !inDirectGate) {
    const bound = applyWeaponSocket(base.rArmX, base.rArmY, base.rArmRot, base.rArmSc, weaponParentSocket);
    base.propX = bound.x; base.propY = bound.y; base.propRot = bound.rot;
  }

  const rec = computeSoldierRecoil(fireAgeMs, isProne, isCrouch, isSupine, soldier.id);
  const showSlung = (weaponSlung || !hasWeapon) && wpn === 'wpn_kar98k' && !isSupine;
  let slungKar98kFrame: number | null = null;
  let proneSlungKar98k = false;
  if (showSlung) {
    if (isProne) proneSlungKar98k = true;
    else {
      const swayNorm = motion.moving
        ? Math.sin(motion.gaitCycle01 * Math.PI * 2) * (motion.sprinting ? 1.0 : 0.65) - motion.leanFwd * 0.45
        : -motion.leanFwd * 0.5;
      slungKar98kFrame = clamp(Math.round(3 + swayNorm * 3), 0, 6);
    }
  }

  return {
    pose: base, legBlendL, legBlendR, kinWalkL, kinWalkR, armSwingL, armSwingR, rec,
    bodyRad: motion.bodyRad, upperTwistRad: isProne || isSupine ? 0 : motion.waistTwistRad,
    slungKar98kFrame, proneSlungKar98k, shadowRx: isProne || isSupine ? 68 : 26, shadowRy: isProne || isSupine ? 26 : 32,
  };
}
