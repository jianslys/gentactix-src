// GenTactix V2 frontend · Enlisted 1943 8层模块化单兵 PixiJS v8 纯只读渲染器（1:1 对齐实验室）
// Z0接地阴影 → Z1a双腿 → [独立腰部扭转] → Z1b躯干 → Z2背具+7帧背挂Kar98k → Z3下臂 → Z4武器/手持道具 → Z5上臂 → Z6头盔 → Z7头顶臂

import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { getFieldAtlasFrames, getFieldHdTexture, type FieldHdAssetKey } from '../art/fieldHdAssets';
import type { ObservedSoldier, TickPlayback, UnitKeyframe } from '../engine/types';
import {
  formatPhaseZh,
  isDebugEntityLabelsEnabled,
  resolveSoldierPoseFromCadence,
  sampleLastFireAgeMs,
  samplePrimaryCadenceAt,
} from './cadenceSampler';
import {
  ARM_PIVOT_PX,
  LEG_PIVOTS,
  SOLDIER_PX_PER_M,
  resolveWeaponKey,
  sampleSoldierKinematics,
  smoothstep,
  solveSoldierRigFrame,
  type ArmSlotZ,
  type ArmSwingSpec,
  type KinWalkLegSpec,
  type LegBlendSpec,
} from './pixiSoldierKinematics';
import { drawSoldierHandheldProp, type SoldierWorldFxPool } from './pixiSoldierFx';

const DEG2RAD = Math.PI / 180;
export const SOLDIER_WORLD_SPAN_M = (256 / SOLDIER_PX_PER_M) * 1.35;
const SOLDIER_PX_TO_WORLD = SOLDIER_WORLD_SPAN_M / 256;

interface ArmSlotSprites {
  lFwd: Sprite;
  lBack: Sprite;
  rFwd: Sprite;
  rBack: Sprite;
}

export interface HdSoldierRig {
  root: Container;
  rigScale: Container;
  shadow: Graphics;
  lowerRoot: Container;
  lLegA: Sprite;
  lLegB: Sprite;
  rLegA: Sprite;
  rLegB: Sprite;
  upperRoot: Container;
  torso: Sprite;
  back: Sprite;
  slungKar98k: Sprite;
  armsZ3: ArmSlotSprites;
  weapon: Sprite;
  propGfx: Graphics;
  armsZ5: ArmSlotSprites;
  headSkin: Sprite;
  helmet: Sprite;
  armsZ7: ArmSlotSprites;
  fallbackSprite: Sprite;
  debugLabel: Text;
  lastShadowProne: boolean;
  lastPropKey: string;
  lastStepHalfIndex: number;
  lastStepTick: number;
  lastFacingDeg: number;
  lastSampleMs: number;
  turnCycleAccum: number;
}

function makeSprite(ax = 0.5, ay = 0.5): Sprite {
  const s = new Sprite();
  s.anchor.set(ax, ay);
  s.visible = false;
  return s;
}

function makeArmSlot(parent: Container): ArmSlotSprites {
  const ax = ARM_PIVOT_PX.px / 256;
  const ay = ARM_PIVOT_PX.py / 256;
  const slot: ArmSlotSprites = {
    lFwd: makeSprite(ax, ay),
    lBack: makeSprite(ax, ay),
    rFwd: makeSprite(ax, ay),
    rBack: makeSprite(ax, ay),
  };
  parent.addChild(slot.lBack, slot.lFwd, slot.rBack, slot.rFwd);
  return slot;
}

function modTex(part: string) {
  return getFieldHdTexture(`soldier.mod.${part}` as FieldHdAssetKey);
}

export function isModularSoldierKitReady(): boolean {
  return Boolean(
    getFieldHdTexture('soldier.mod.torso_stand') &&
      getFieldHdTexture('soldier.mod.head_skin') &&
      getFieldHdTexture('soldier.mod.helmet') &&
      getFieldHdTexture('soldier.mod.leg_stand') &&
      getFieldHdTexture('soldier.mod.arm_rest') &&
      getFieldHdTexture('soldier.mod.wpn_kar98k'),
  );
}

export function createHdSoldierRig(parent: Container): HdSoldierRig {
  const root = new Container();
  const rigScale = new Container();
  rigScale.scale.set(SOLDIER_PX_TO_WORLD);

  const shadow = new Graphics();
  const lowerRoot = new Container();
  const lLegA = makeSprite();
  const lLegB = makeSprite();
  const rLegA = makeSprite();
  const rLegB = makeSprite();

  const upperRoot = new Container();
  const torso = makeSprite();
  const back = makeSprite();
  const slungKar98k = makeSprite();
  const weapon = makeSprite();
  const propGfx = new Graphics();
  propGfx.visible = false;
  const headSkin = makeSprite();
  const helmet = makeSprite();

  lowerRoot.addChild(lLegA, lLegB, rLegA, rLegB, upperRoot);
  upperRoot.addChild(torso, back, slungKar98k);
  const armsZ3 = makeArmSlot(upperRoot);
  upperRoot.addChild(weapon, propGfx);
  const armsZ5 = makeArmSlot(upperRoot);
  upperRoot.addChild(headSkin, helmet);
  const armsZ7 = makeArmSlot(upperRoot);

  rigScale.addChild(shadow, lowerRoot);

  const fallbackSprite = new Sprite();
  fallbackSprite.anchor.set(0.5);
  fallbackSprite.visible = false;

  const debugLabel = new Text({
    text: '',
    style: {
      fontFamily: 'Consolas, monospace',
      fontSize: 16,
      fill: '#b9f6ca',
      stroke: { color: '#0d1115', width: 4 },
    },
  });
  debugLabel.anchor.set(0.5, 1);
  debugLabel.scale.set(0.06);
  debugLabel.visible = false;

  root.addChild(rigScale, fallbackSprite, debugLabel);
  parent.addChild(root);

  const rig: HdSoldierRig = {
    root, rigScale, shadow, lowerRoot, lLegA, lLegB, rLegA, rLegB,
    upperRoot, torso, back, slungKar98k, armsZ3, weapon, propGfx, armsZ5, headSkin, helmet, armsZ7,
    fallbackSprite, debugLabel, lastShadowProne: false, lastPropKey: '',
    lastStepHalfIndex: -1, lastStepTick: -1, lastFacingDeg: 0, lastSampleMs: -1, turnCycleAccum: 0,
  };
  redrawShadow(rig, 26, 32, false);
  return rig;
}

function redrawShadow(rig: HdSoldierRig, rx: number, ry: number, prone: boolean): void {
  rig.shadow.clear();
  rig.shadow.ellipse(-2, 4, rx, ry).fill({ color: 0x0e120e, alpha: 0.32 });
  rig.lastShadowProne = prone;
}

function placeLegSprite(
  sp: Sprite, sprKey: string, x: number, y: number, rotDeg: number,
  isRight: boolean, alpha: number, sx = 1, sy = 1, tint = 0xffffff,
): void {
  const tex = modTex(sprKey);
  if (!tex || alpha <= 0.01) {
    sp.visible = false;
    return;
  }
  const pv = LEG_PIVOTS[sprKey] ?? { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: false };
  const dy = (isRight ? -pv.baseOffY : pv.baseOffY) + y;
  const flipY = pv.nativeRight ? !isRight : isRight;
  sp.visible = true;
  sp.texture = tex;
  sp.anchor.set(pv.px / 256, pv.py / 256);
  sp.position.set(pv.baseOffX + x, dy);
  sp.rotation = rotDeg * DEG2RAD;
  sp.scale.set(sx, flipY ? -sy : sy);
  sp.alpha = alpha;
  sp.tint = tint;
}

function syncLegPair(
  spA: Sprite, spB: Sprite, kin: KinWalkLegSpec | null, blend: LegBlendSpec | null,
  staticSpr: string, x: number, y: number, rotDeg: number, isRight: boolean,
  extraDx: number, extraRot: number, tint: number,
): void {
  if (kin) {
    const sideSign = isRight ? 1 : -1;
    const tuckY = -sideSign * (4.2 - kin.lift * 0.6);
    const liftSy = 1.0 + kin.lift * 0.035;
    const fx = kin.footX + extraDx;
    if (fx >= 0.6) {
      const wF = smoothstep((fx - 4.0) / 11.0);
      placeLegSprite(spA, 'leg_stand', (fx - 0.6) * 0.72, tuckY, extraRot - sideSign * 14.0, isRight, 1 - wF, 1.0, liftSy, tint);
      const sxF = Math.max(0.42, Math.min(1.38, fx / 19.5));
      placeLegSprite(spB, 'leg_short_f', 0, tuckY, extraRot - sideSign * 17.0, isRight, wF, sxF, liftSy, tint);
    } else {
      const wB = smoothstep((-fx - 5.5) / 13.0);
      placeLegSprite(spA, 'leg_stand', (fx - 0.6) * 0.65, tuckY, extraRot - sideSign * 14.0, isRight, 1 - wB, 1.0, liftSy, tint);
      const sxB = Math.max(0.32, Math.min(1.25, -fx / 32.0));
      placeLegSprite(spB, 'leg_short_b', 0, tuckY, extraRot + sideSign * 2.0, isRight, wB, sxB, liftSy, tint);
    }
    return;
  }
  if (blend) {
    placeLegSprite(spA, blend.a, x + extraDx, y, rotDeg + extraRot, isRight, 1 - blend.w, 1, 1, tint);
    placeLegSprite(spB, blend.b, x + extraDx, y, rotDeg + extraRot, isRight, blend.w, 1, 1, tint);
    return;
  }
  placeLegSprite(spA, staticSpr, x + extraDx, y, rotDeg + extraRot, isRight, 1, 1, 1, tint);
  spB.visible = false;
}

function placeArmSprite(
  sp: Sprite, sprKey: string, x: number, y: number, rotDeg: number,
  sx: number, sy: number, isRight: boolean, alpha: number, tint: number,
): void {
  const tex = modTex(sprKey);
  if (!tex || alpha <= 0.01) {
    sp.visible = false;
    return;
  }
  sp.visible = true;
  sp.texture = tex;
  sp.position.set(x, y);
  sp.rotation = rotDeg * DEG2RAD;
  sp.scale.set(sx, isRight ? -sy : sy);
  sp.alpha = alpha;
  sp.tint = tint;
}

function syncArmSlot(
  slotSprites: ArmSlotSprites, slotId: ArmSlotZ,
  armSwingL: ArmSwingSpec | null, armSwingR: ArmSwingSpec | null,
  lSpr: string, lZ: ArmSlotZ, lX: number, lY: number, lRot: number, lSc: number,
  rSpr: string, rZ: ArmSlotZ, rX: number, rY: number, rRot: number, rSc: number,
  netArmX: number, armRecRot: number, tint: number,
): void {
  slotSprites.lFwd.visible = false;
  slotSprites.lBack.visible = false;
  slotSprites.rFwd.visible = false;
  slotSprites.rBack.visible = false;

  if (armSwingL) {
    if (armSwingL.slot === slotId) {
      placeArmSprite(slotSprites.lBack, armSwingL.back.spr, armSwingL.back.x + netArmX, armSwingL.back.y, armSwingL.back.rot + armRecRot, armSwingL.back.sx, armSwingL.back.sy, false, armSwingL.back.alpha, tint);
      placeArmSprite(slotSprites.lFwd, armSwingL.fwd.spr, armSwingL.fwd.x + netArmX, armSwingL.fwd.y, armSwingL.fwd.rot + armRecRot, armSwingL.fwd.sx, armSwingL.fwd.sy, false, armSwingL.fwd.alpha, tint);
    }
  } else if (lZ === slotId) {
    placeArmSprite(slotSprites.lFwd, lSpr, lX + netArmX, lY, lRot + armRecRot, lSc, lSc, false, 1, tint);
  }

  if (armSwingR) {
    if (armSwingR.slot === slotId) {
      placeArmSprite(slotSprites.rBack, armSwingR.back.spr, armSwingR.back.x + netArmX, armSwingR.back.y, armSwingR.back.rot - armRecRot, armSwingR.back.sx, armSwingR.back.sy, true, armSwingR.back.alpha, tint);
      placeArmSprite(slotSprites.rFwd, armSwingR.fwd.spr, armSwingR.fwd.x + netArmX, armSwingR.fwd.y, armSwingR.fwd.rot - armRecRot, armSwingR.fwd.sx, armSwingR.fwd.sy, true, armSwingR.fwd.alpha, tint);
    }
  } else if (rZ === slotId) {
    placeArmSprite(slotSprites.rFwd, rSpr, rX + netArmX, rY, rRot - armRecRot, rSc, rSc, true, 1, tint);
  }
}

export function syncHdSoldierRig(
  rig: HdSoldierRig,
  soldier: ObservedSoldier,
  playback: TickPlayback | null,
  elapsedMs: number,
  overrideKeyframes?: UnitKeyframe[],
  worldFx?: SoldierWorldFxPool,
): boolean {
  const segments = playback?.soldierCadence?.[soldier.id];
  const keyframes = overrideKeyframes ?? playback?.soldierKeyframes?.[soldier.id];
  const tint = !soldier.alive ? 0x78716c : soldier.team === 'blue' ? 0xa3b88c : 0xffffff;
  const alpha = soldier.alive ? 0.98 : 0.62;

  if (!isModularSoldierKitReady()) {
    const { poseKey, moving } = resolveSoldierPoseFromCadence(soldier, segments, elapsedMs);
    const tex = getFieldHdTexture(poseKey) ?? getFieldHdTexture('soldier.stand_aim_k98');
    if (!tex) {
      rig.root.visible = false;
      return false;
    }
    rig.root.visible = true;
    rig.rigScale.visible = false;
    rig.fallbackSprite.visible = true;
    rig.fallbackSprite.texture = tex;
    rig.fallbackSprite.width = SOLDIER_WORLD_SPAN_M;
    rig.fallbackSprite.height = SOLDIER_WORLD_SPAN_M;
    rig.root.position.set(soldier.pos.x, soldier.pos.y);
    const sway = moving ? Math.sin(elapsedMs * 0.012 + soldier.id * 1.7) * 0.08 : 0;
    rig.fallbackSprite.rotation = ((soldier.facingDeg ?? 0) * DEG2RAD) + sway;
    rig.fallbackSprite.tint = tint;
    rig.fallbackSprite.alpha = alpha;
    syncDebugLabel(rig, soldier, segments, elapsedMs);
    return true;
  }

  let yawRateRadS = 0;
  const curFacing = soldier.facingDeg ?? 0;
  if (rig.lastSampleMs >= 0 && elapsedMs > rig.lastSampleMs) {
    const dtSec = Math.max(0.01, (elapsedMs - rig.lastSampleMs) / 1000);
    let dDeg = (curFacing - rig.lastFacingDeg) % 360;
    if (dDeg > 180) dDeg -= 360;
    else if (dDeg < -180) dDeg += 360;
    yawRateRadS = (dDeg * DEG2RAD) / dtSec;
    if (Math.abs(yawRateRadS) > 0.35) rig.turnCycleAccum = (rig.turnCycleAccum + Math.abs(yawRateRadS) * dtSec * 0.9) % 1;
  }
  rig.lastFacingDeg = curFacing;
  rig.lastSampleMs = elapsedMs;

  const motion = sampleSoldierKinematics(soldier, keyframes, segments, elapsedMs, yawRateRadS, rig.turnCycleAccum);
  const fireAgeMs = sampleLastFireAgeMs(playback, soldier.squadId, elapsedMs);
  const solved = solveSoldierRigFrame(soldier, segments, motion, elapsedMs, fireAgeMs);
  const p = solved.pose;
  const rec = solved.rec;

  // World-locked footprints & detached muzzle blast FX (SPEC §7.4)
  const tick = playback?.tick ?? 0;
  if (worldFx && soldier.alive) {
    if (motion.moving && motion.stance !== 'prone') {
      if (rig.lastStepTick !== tick) {
        rig.lastStepTick = tick;
        rig.lastStepHalfIndex = motion.stepHalfIndex;
      } else if (motion.stepHalfIndex > rig.lastStepHalfIndex) {
        rig.lastStepHalfIndex = motion.stepHalfIndex;
        const side = motion.stepHalfIndex % 2 === 0 ? -1 : 1;
        const fx = motion.pos.x - Math.sin(solved.bodyRad) * side * 0.14;
        const fy = motion.pos.y + Math.cos(solved.bodyRad) * side * 0.14;
        worldFx.addFootprint(fx, fy, solved.bodyRad, tick, elapsedMs);
      }
    }
    const wpnKey = resolveWeaponKey(soldier.weaponId);
    worldFx.maybeSpawnMuzzleBlast(
      soldier.id, soldier.squadId, motion.pos.x, motion.pos.y, motion.aimRad,
      p.torso === 'torso_prone', wpnKey === 'wpn_mg42', wpnKey === 'wpn_panzerfaust', playback, elapsedMs,
    );
  }

  rig.root.visible = true;
  rig.rigScale.visible = true;
  rig.rigScale.alpha = alpha;
  rig.fallbackSprite.visible = false;
  rig.root.position.set(motion.pos.x, motion.pos.y);

  const shadowProne = solved.shadowRx > 40;
  if (shadowProne !== rig.lastShadowProne) redrawShadow(rig, solved.shadowRx, solved.shadowRy, shadowProne);
  rig.shadow.rotation = solved.bodyRad;
  rig.lowerRoot.rotation = solved.bodyRad;

  syncLegPair(rig.lLegA, rig.lLegB, solved.kinWalkL, solved.legBlendL, p.lLegSpr, p.lLegX, p.lLegY, p.lLegRot, false, rec.legDx, rec.legRot, tint);
  syncLegPair(rig.rLegA, rig.rLegB, solved.kinWalkR, solved.legBlendR, p.rLegSpr, p.rLegX, p.rLegY, p.rLegRot, true, rec.legDx, -rec.legRot, tint);

  rig.upperRoot.rotation = solved.upperTwistRad + (p.torsoRot + rec.torsoRot) * DEG2RAD;
  rig.upperRoot.position.set(rec.torsoDx, 0);

  const torsoTex = modTex(p.torso);
  if (torsoTex) {
    rig.torso.visible = true; rig.torso.texture = torsoTex; rig.torso.position.set(p.torsoX, p.torsoY); rig.torso.tint = tint;
  } else rig.torso.visible = false;

  const backTex = p.back && p.back !== 'none' ? modTex(p.back) : null;
  if (backTex) {
    rig.back.visible = true; rig.back.texture = backTex; rig.back.position.set(p.torsoX, p.torsoY); rig.back.tint = tint;
  } else rig.back.visible = false;

  if (solved.proneSlungKar98k) {
    const k98 = modTex('wpn_kar98k');
    if (k98) {
      rig.slungKar98k.visible = true; rig.slungKar98k.texture = k98;
      rig.slungKar98k.position.set(p.torsoX - 2, p.torsoY + 8);
      rig.slungKar98k.rotation = 162 * DEG2RAD; rig.slungKar98k.scale.set(0.24, 0.24); rig.slungKar98k.tint = tint;
    } else rig.slungKar98k.visible = false;
  } else if (solved.slungKar98kFrame !== null) {
    const frames = getFieldAtlasFrames('soldier.mod.back_kar98k_slung7', 7, 1);
    const frameTex = frames[solved.slungKar98kFrame];
    if (frameTex) {
      rig.slungKar98k.visible = true; rig.slungKar98k.texture = frameTex;
      rig.slungKar98k.position.set(p.torsoX - 17, p.torsoY + 20);
      rig.slungKar98k.rotation = 0; rig.slungKar98k.scale.set(0.5, 0.5); rig.slungKar98k.tint = tint;
    } else rig.slungKar98k.visible = false;
  } else rig.slungKar98k.visible = false;

  const netArmX = rec.armDx - rec.torsoDx;
  syncArmSlot(rig.armsZ3, 'Z3', solved.armSwingL, solved.armSwingR, p.lArmSpr, p.lArmZ, p.lArmX, p.lArmY, p.lArmRot, p.lArmSc, p.rArmSpr, p.rArmZ, p.rArmX, p.rArmY, p.rArmRot, p.rArmSc, netArmX, rec.armRot, tint);
  syncArmSlot(rig.armsZ5, 'Z5', solved.armSwingL, solved.armSwingR, p.lArmSpr, p.lArmZ, p.lArmX, p.lArmY, p.lArmRot, p.lArmSc, p.rArmSpr, p.rArmZ, p.rArmX, p.rArmY, p.rArmRot, p.rArmSc, netArmX, rec.armRot, tint);
  syncArmSlot(rig.armsZ7, 'Z7', solved.armSwingL, solved.armSwingR, p.lArmSpr, p.lArmZ, p.lArmX, p.lArmY, p.lArmRot, p.lArmSc, p.rArmSpr, p.rArmZ, p.rArmX, p.rArmY, p.rArmRot, p.rArmSc, netArmX, rec.armRot, tint);

  const wpnTex = p.prop.startsWith('wpn_') ? modTex(p.prop) : null;
  if (wpnTex) {
    rig.weapon.visible = true; rig.weapon.texture = wpnTex;
    rig.weapon.position.set(p.propX + (rec.wpnDx - rec.torsoDx), p.propY);
    rig.weapon.rotation = (p.propRot + rec.armRot * 0.7) * DEG2RAD;
    rig.weapon.scale.set(0.25, 0.25); rig.weapon.tint = tint;
    rig.propGfx.visible = false;
  } else {
    rig.weapon.visible = false;
    if (p.prop.startsWith('prop_')) {
      if (rig.lastPropKey !== p.prop) {
        drawSoldierHandheldProp(rig.propGfx, p.prop);
        rig.lastPropKey = p.prop;
      }
      rig.propGfx.visible = true;
      rig.propGfx.position.set(p.propX, p.propY);
      rig.propGfx.rotation = p.propRot * DEG2RAD;
    } else rig.propGfx.visible = false;
  }

  const headTex = modTex('head_skin');
  if (headTex) {
    rig.headSkin.visible = true; rig.headSkin.texture = headTex;
    rig.headSkin.position.set(p.headX, p.headY); rig.headSkin.rotation = p.headRot * DEG2RAD; rig.headSkin.tint = tint;
  } else rig.headSkin.visible = false;

  const helmTex = modTex('helmet');
  if (helmTex) {
    rig.helmet.visible = true; rig.helmet.texture = helmTex;
    rig.helmet.position.set(p.headX, p.headY); rig.helmet.rotation = p.headRot * DEG2RAD; rig.helmet.tint = tint;
  } else rig.helmet.visible = false;

  syncDebugLabel(rig, soldier, segments, elapsedMs);
  return true;
}

function syncDebugLabel(
  rig: HdSoldierRig,
  soldier: ObservedSoldier,
  segments: TickPlayback['soldierCadence'] extends Record<number, infer S> | undefined ? S | undefined : never,
  elapsedMs: number,
): void {
  if (!isDebugEntityLabelsEnabled()) {
    rig.debugLabel.visible = false;
    return;
  }
  const seg = samplePrimaryCadenceAt(segments, elapsedMs);
  rig.debugLabel.text = seg
    ? seg.phase === 'transition_pose'
      ? `${seg.pose_from ?? ''}→${seg.pose_to ?? ''}`
      : seg.pose_to && seg.pose_to !== seg.pose_from
        ? `${formatPhaseZh(seg.phase)}·${seg.pose_to}`
        : formatPhaseZh(seg.phase)
    : soldier.posture;
  rig.debugLabel.position.set(0, -1.6);
  rig.debugLabel.visible = true;
}
