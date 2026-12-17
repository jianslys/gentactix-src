// GenTactix V2 frontend · Enlisted 1943 96 px/m 14套黄金姿势、零滑步步态表、摆臂混合与 FK 武器挂点数学（零 PixiJS 依赖）
// 1:1 对齐 data/art_presets/golden_soldier_motion_1943.json 与试验场 soldier_lab.js

export const SOLDIER_PX_PER_M = 96;
export type ArmSlotZ = 'Z3' | 'Z5' | 'Z7';
export type ModularWeaponKey = 'wpn_kar98k' | 'wpn_mg42' | 'wpn_mp40' | 'wpn_panzerfaust';
export type SoldierStanceKey = 'stand' | 'crouch' | 'squat' | 'prone' | 'supine';
export type GaitModeKey = 'walk' | 'sprint' | 'crouch';
export type OperateActionKey = 'reload' | 'bandage' | 'eat' | 'recon' | 'hug_head' | 'surrender';

export interface GaitModeSpec {
  frontX: number;
  rearX: number;
  stanceFrac: number;
  cycleM: number;
}

export const SOLDIER_GAIT_MODES: Record<GaitModeKey, GaitModeSpec> = {
  walk: { frontX: 25.0, rearX: -39.0, stanceFrac: 0.52, cycleM: (25.0 - -39.0) / SOLDIER_PX_PER_M / 0.52 },
  sprint: { frontX: 29.0, rearX: -43.0, stanceFrac: 0.315, cycleM: (29.0 - -43.0) / SOLDIER_PX_PER_M / 0.315 },
  crouch: { frontX: 22.0, rearX: -36.0, stanceFrac: 0.43, cycleM: (22.0 - -36.0) / SOLDIER_PX_PER_M / 0.43 },
};
export const PRONE_CYCLE_M = 0.56;

export interface LegPivotSpec {
  px: number;
  py: number;
  baseOffX: number;
  baseOffY: number;
  nativeRight: boolean;
}

export const ARM_PIVOT_PX = { px: 128, py: 109 } as const;
export const LEG_PIVOTS: Record<string, LegPivotSpec> = {
  leg_stand: { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: false },
  leg_short_f: { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: false },
  leg_short_b: { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: false },
  leg_long_f: { px: 142, py: 114, baseOffX: 14, baseOffY: -14, nativeRight: false },
  leg_bent_f: { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: false },
  leg_kneel_r: { px: 128, py: 128, baseOffX: 0, baseOffY: 0, nativeRight: true },
  leg_long_b: { px: 98, py: 116, baseOffX: -38, baseOffY: -12, nativeRight: false },
  leg_bent_b: { px: 96, py: 118, baseOffX: -38, baseOffY: -12, nativeRight: false },
};

export interface SoldierPoseSpec {
  torso: string; back: string;
  torsoX: number; torsoY: number; torsoRot: number;
  headX: number; headY: number; headRot: number;
  lArmSpr: string; lArmZ: ArmSlotZ; lArmX: number; lArmY: number; lArmRot: number; lArmSc: number;
  rArmSpr: string; rArmZ: ArmSlotZ; rArmX: number; rArmY: number; rArmRot: number; rArmSc: number;
  lLegSpr: string; lLegX: number; lLegY: number; lLegRot: number;
  rLegSpr: string; rLegX: number; rLegY: number; rLegRot: number;
  prop: string; propX: number; propY: number; propRot: number;
}

export interface ArmSwingLayer {
  spr: string; x: number; y: number; rot: number; sx: number; sy: number; alpha: number;
}
export interface ArmSwingSpec {
  slot: ArmSlotZ; fwd: ArmSwingLayer; back: ArmSwingLayer;
}
export interface LegBlendSpec { a: string; b: string; w: number; }
export interface KinWalkLegSpec { footX: number; lift: number; }
export interface RecoilOffsets {
  wpnDx: number; armDx: number; armRot: number; torsoDx: number; torsoRot: number; legDx: number; legRot: number;
}

export const GOLDEN_POSES: Record<string, SoldierPoseSpec> = {
  stand_aim: {
    torso: 'torso_stand', back: 'back_stand', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 10, headY: 3.5, headRot: -20,
    lArmSpr: 'arm_forward_bent', lArmZ: 'Z3', lArmX: 0, lArmY: -19, lArmRot: 13, lArmSc: 0.99,
    rArmSpr: 'arm_raise_alt', rArmZ: 'Z3', rArmX: -2, rArmY: 19, rArmRot: -57, rArmSc: 0.99,
    lLegSpr: 'leg_stand', lLegX: 3, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_stand', rLegX: -3, rLegY: 0, rLegRot: 4,
    prop: 'wpn_kar98k', propX: 49, propY: 9.5, propRot: -2,
  },
  stand_idle: {
    torso: 'torso_stand', back: 'back_stand', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 2, headY: 0, headRot: 0,
    lArmSpr: 'arm_rest', lArmZ: 'Z3', lArmX: 1, lArmY: -19, lArmRot: 37, lArmSc: 1,
    rArmSpr: 'arm_rest', rArmZ: 'Z5', rArmX: -2, rArmY: 19, rArmRot: -42, rArmSc: 1,
    lLegSpr: 'leg_stand', lLegX: 1, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_stand', rLegX: -1, rLegY: 0, rLegRot: 0,
    prop: 'wpn_kar98k', propX: 16.5, propY: 8.5, propRot: -45,
  },
  kneel_aim: {
    torso: 'torso_crouch', back: 'back_kneel', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 12.5, headY: 3, headRot: -20,
    lArmSpr: 'arm_forward_bent', lArmZ: 'Z3', lArmX: 0, lArmY: -19, lArmRot: 13, lArmSc: 1,
    rArmSpr: 'arm_raise_alt', rArmZ: 'Z3', rArmX: -2, rArmY: 19, rArmRot: -56, rArmSc: 1,
    lLegSpr: 'leg_short_f', lLegX: 0, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_kneel_r', rLegX: 0, rLegY: 0, rLegRot: 0,
    prop: 'wpn_kar98k', propX: 49, propY: 9.5, propRot: -2,
  },
  crouch_low: {
    torso: 'torso_crouch', back: 'back_kneel', torsoX: 2, torsoY: 0, torsoRot: 6, headX: 8, headY: 0, headRot: 0,
    lArmSpr: 'arm_chest', lArmZ: 'Z3', lArmX: 4, lArmY: -19, lArmRot: 35, lArmSc: 1,
    rArmSpr: 'arm_chest', rArmZ: 'Z5', rArmX: 2, rArmY: 19, rArmRot: -24, rArmSc: 1,
    lLegSpr: 'leg_bent_f', lLegX: -10.5, lLegY: 10, lLegRot: 0, rLegSpr: 'leg_bent_f', rLegX: -19, rLegY: -10, rLegRot: 0,
    prop: 'wpn_kar98k', propX: 23.5, propY: -2.5, propRot: -60,
  },
  prone_mg42: {
    torso: 'torso_prone', back: 'back_prone', torsoX: -8, torsoY: 0, torsoRot: 0, headX: 28, headY: 3, headRot: -12,
    lArmSpr: 'arm_chest', lArmZ: 'Z3', lArmX: 18, lArmY: -19, lArmRot: 22, lArmSc: 1,
    rArmSpr: 'arm_raise', rArmZ: 'Z3', rArmX: 18, rArmY: 19, rArmRot: -50, rArmSc: 1,
    lLegSpr: 'leg_long_b', lLegX: 0, lLegY: 0, lLegRot: 11, rLegSpr: 'leg_long_b', rLegX: 0, rLegY: 0, rLegRot: -9,
    prop: 'wpn_mg42', propX: 63.5, propY: 9.5, propRot: -2,
  },
  prone_k98: {
    torso: 'torso_prone', back: 'back_prone', torsoX: -8, torsoY: 0, torsoRot: 0, headX: 33.5, headY: 3, headRot: -12,
    lArmSpr: 'arm_forward_bent', lArmZ: 'Z3', lArmX: 18, lArmY: -19, lArmRot: 15, lArmSc: 1,
    rArmSpr: 'arm_raise_alt', rArmZ: 'Z3', rArmX: 16, rArmY: 19, rArmRot: -56, rArmSc: 1,
    lLegSpr: 'leg_long_b', lLegX: 0, lLegY: 0, lLegRot: 10, rLegSpr: 'leg_long_b', rLegX: 0, rLegY: 0, rLegRot: -9,
    prop: 'wpn_kar98k', propX: 71.5, propY: 8.5, propRot: -2,
  },
  duck_hug_head: {
    torso: 'torso_crouch', back: 'back_kneel', torsoX: 2, torsoY: 0, torsoRot: 0, headX: 9, headY: 0, headRot: 0,
    lArmSpr: 'arm_raise', lArmZ: 'Z7', lArmX: 4, lArmY: -19, lArmRot: 77, lArmSc: 0.96,
    rArmSpr: 'arm_raise', rArmZ: 'Z7', rArmX: 4, rArmY: 19, rArmRot: -77, rArmSc: 0.96,
    lLegSpr: 'leg_bent_f', lLegX: -17.5, lLegY: 0, lLegRot: 12, rLegSpr: 'leg_bent_f', rLegX: -17.5, rLegY: 0, rLegRot: -15,
    prop: 'none', propX: 30, propY: 0, propRot: 0,
  },
  prone_hug_head: {
    torso: 'torso_prone', back: 'back_prone', torsoX: -8, torsoY: 0, torsoRot: 0, headX: 30, headY: 0, headRot: 0,
    lArmSpr: 'arm_raise', lArmZ: 'Z7', lArmX: 20, lArmY: -19, lArmRot: 69, lArmSc: 0.96,
    rArmSpr: 'arm_raise', rArmZ: 'Z7', rArmX: 20, rArmY: 19, rArmRot: -69, rArmSc: 0.96,
    lLegSpr: 'leg_long_b', lLegX: 0, lLegY: 0, lLegRot: -2, rLegSpr: 'leg_long_b', rLegX: 0, rLegY: 0, rLegRot: 2,
    prop: 'none', propX: 40, propY: 0, propRot: 0,
  },
  eat_messkit: {
    torso: 'torso_crouch', back: 'back_kneel', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 13.5, headY: 0, headRot: 6,
    lArmSpr: 'arm_chest', lArmZ: 'Z3', lArmX: 3, lArmY: -19, lArmRot: 4, lArmSc: 1,
    rArmSpr: 'arm_chest', rArmZ: 'Z5', rArmX: 2, rArmY: 19, rArmRot: 2, rArmSc: 1,
    lLegSpr: 'leg_bent_f', lLegX: -19.5, lLegY: -1, lLegRot: -2, rLegSpr: 'leg_bent_f', rLegX: -16.5, rLegY: -2, rLegRot: 1,
    prop: 'prop_messkit', propX: 30, propY: -2, propRot: -12,
  },
  look_recon: {
    torso: 'torso_stand', back: 'back_stand', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 6, headY: 0, headRot: 0,
    lArmSpr: 'arm_raise', lArmZ: 'Z5', lArmX: 3, lArmY: -19, lArmRot: 64, lArmSc: 0.96,
    rArmSpr: 'arm_raise', rArmZ: 'Z5', rArmX: 3, rArmY: 19, rArmRot: -66, rArmSc: 0.96,
    lLegSpr: 'leg_stand', lLegX: 0, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_stand', rLegX: 0, rLegY: 0, rLegRot: 0,
    prop: 'prop_binoculars', propX: 23, propY: 0, propRot: 0,
  },
  operate_weapon: {
    torso: 'torso_stand', back: 'back_stand', torsoX: 0, torsoY: 0, torsoRot: 8, headX: 6, headY: 1, headRot: 12,
    lArmSpr: 'arm_forward_bent', lArmZ: 'Z3', lArmX: 2, lArmY: -19, lArmRot: 5, lArmSc: 0.96,
    rArmSpr: 'arm_chest', rArmZ: 'Z5', rArmX: 2, rArmY: 19, rArmRot: 2, rArmSc: 0.98,
    lLegSpr: 'leg_stand', lLegX: 2, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_stand', rLegX: -2, rLegY: 0, rLegRot: 0,
    prop: 'wpn_kar98k', propX: 46, propY: 0, propRot: -26,
  },
  operate_item: {
    torso: 'torso_crouch', back: 'back_kneel', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 8, headY: 0, headRot: 0,
    lArmSpr: 'arm_chest', lArmZ: 'Z3', lArmX: 3, lArmY: -19, lArmRot: 2, lArmSc: 1,
    rArmSpr: 'arm_chest', rArmZ: 'Z3', rArmX: 3, rArmY: 19, rArmRot: -5, rArmSc: 1,
    lLegSpr: 'leg_bent_f', lLegX: -14.5, lLegY: 0, lLegRot: 18, rLegSpr: 'leg_kneel_r', rLegX: 0, rLegY: -10, rLegRot: -12,
    prop: 'prop_medkit', propX: 32, propY: 0, propRot: 8,
  },
  surrender_raise: {
    torso: 'torso_stand', back: 'back_stand', torsoX: 0, torsoY: 0, torsoRot: 0, headX: 2, headY: 0, headRot: 0,
    lArmSpr: 'arm_raise', lArmZ: 'Z7', lArmX: 0, lArmY: -19, lArmRot: -6, lArmSc: 1,
    rArmSpr: 'arm_raise', rArmZ: 'Z7', rArmX: 0, rArmY: 19, rArmRot: 6, rArmSc: 1,
    lLegSpr: 'leg_stand', lLegX: 0, lLegY: 0, lLegRot: 0, rLegSpr: 'leg_stand', rLegX: 0, rLegY: 0, rLegRot: 0,
    prop: 'none', propX: 30, propY: 0, propRot: 0,
  },
  supine_rest: {
    torso: 'torso_supine', back: 'none', torsoX: 6, torsoY: 0, torsoRot: 0, headX: -28, headY: 0, headRot: 180,
    lArmSpr: 'arm_rest', lArmZ: 'Z3', lArmX: -12, lArmY: -22, lArmRot: 142, lArmSc: 0.96,
    rArmSpr: 'arm_rest', rArmZ: 'Z3', rArmX: -12, rArmY: 22, rArmRot: -142, rArmSc: 0.96,
    lLegSpr: 'leg_long_f', lLegX: 6, lLegY: -4, lLegRot: -9, rLegSpr: 'leg_long_f', rLegX: 6, rLegY: 4, rLegRot: 11,
    prop: 'none', propX: 0, propY: 0, propRot: 0,
  },
};

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
export function smoothstep(t: number): number {
  const x = clamp(t, 0, 1);
  return x * x * (3 - 2 * x);
}
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
export function normAngleRad(a: number): number {
  let r = a % (Math.PI * 2);
  if (r > Math.PI) r -= Math.PI * 2;
  if (r < -Math.PI) r += Math.PI * 2;
  return r;
}

export function resolveWeaponKey(weaponId?: string): ModularWeaponKey {
  const w = (weaponId ?? '').toLowerCase();
  if (w.includes('mg')) return 'wpn_mg42';
  if (w.includes('mp40') || w.includes('ppsh') || w.includes('smg')) return 'wpn_mp40';
  if (w.includes('panzerfaust') || w.includes('faust') || w.includes('rpg')) return 'wpn_panzerfaust';
  return 'wpn_kar98k';
}

export function evalGaitFoot(u: number, modeKey: GaitModeKey): { footX: number; lift: number } {
  const gm = SOLDIER_GAIT_MODES[modeKey];
  const stridePx = gm.frontX - gm.rearX;
  const ph = ((u % 1) + 1) % 1;
  if (ph < gm.stanceFrac) return { footX: gm.frontX - stridePx * (ph / gm.stanceFrac), lift: 0 };
  const wf = (ph - gm.stanceFrac) / (1 - gm.stanceFrac);
  return { footX: gm.rearX + stridePx * smoothstep(wf), lift: Math.sin(wf * Math.PI) };
}

export function firstOrderPulse(eMs: number, kickMs: number, recMs: number): number {
  if (eMs <= 0) return 0;
  if (eMs <= kickMs) {
    const u = eMs / Math.max(1, kickMs);
    return (1 - Math.exp(-3.0 * u)) / (1 - Math.exp(-3.0));
  }
  const v = Math.exp(-(eMs - kickMs) / Math.max(8, recMs / 3.0));
  return v < 0.004 ? 0 : v;
}

export function computeWeaponSocket(
  armX: number, armY: number, armRotDeg: number, armSc: number,
  propX: number, propY: number, propRotDeg: number,
): { lx: number; ly: number; lRot: number } {
  const rad = (armRotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = propX - armX;
  const dy = propY - armY;
  const invSc = 1 / Math.max(0.1, armSc || 1);
  return { lx: (dx * c + dy * s) * invSc, ly: (-dx * s + dy * c) * invSc, lRot: propRotDeg - armRotDeg };
}

export function applyWeaponSocket(
  armX: number, armY: number, armRotDeg: number, armSc: number,
  sock: { lx: number; ly: number; lRot: number },
): { x: number; y: number; rot: number } {
  const rad = (armRotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const sc = armSc || 1;
  return { x: armX + (sock.lx * c - sock.ly * s) * sc, y: armY + (sock.lx * s + sock.ly * c) * sc, rot: armRotDeg + sock.lRot };
}

export function parseStance(raw: string | undefined, fallback: SoldierStanceKey): SoldierStanceKey {
  if (raw === 'prone' || raw === 'crouch' || raw === 'stand' || raw === 'supine' || raw === 'squat') return raw;
  if (raw === 'stand_slung' || raw === 'stand_aim' || raw === 'raise_weapon') return 'stand';
  return fallback;
}

export function parseOperateAction(raw: string | undefined): OperateActionKey | null {
  if (raw === 'reload' || raw === 'bandage' || raw === 'eat' || raw === 'recon' || raw === 'hug_head' || raw === 'surrender') return raw;
  return null;
}

export function clonePoseWithWeapon(key: string, wpn: ModularWeaponKey): SoldierPoseSpec {
  const p: SoldierPoseSpec = { ...(GOLDEN_POSES[key] ?? GOLDEN_POSES.stand_idle!) };
  if (p.prop.startsWith('wpn_')) {
    p.prop = wpn;
    if (wpn === 'wpn_mp40') p.propX -= 7;
    else if (wpn === 'wpn_mg42' && key !== 'prone_mg42') p.propX += 4;
    else if (wpn === 'wpn_panzerfaust') { p.propX -= 4; p.propY += 2; }
  }
  return p;
}

export function stanceToPoseKey(stance: SoldierStanceKey, aiming: boolean, wpn: ModularWeaponKey): string {
  if (stance === 'supine') return 'supine_rest';
  if (stance === 'prone') return wpn === 'wpn_mg42' ? 'prone_mg42' : 'prone_k98';
  if (stance === 'squat') return 'crouch_low';
  if (stance === 'crouch') return 'kneel_aim';
  return aiming ? 'stand_aim' : 'stand_idle';
}

export function blendPoses(a: SoldierPoseSpec, b: SoldierPoseSpec, tRaw: number): SoldierPoseSpec {
  const t = smoothstep(tRaw);
  const base = t < 0.5 ? a : b;
  return {
    ...base,
    torsoX: lerp(a.torsoX, b.torsoX, t), torsoY: lerp(a.torsoY, b.torsoY, t), torsoRot: lerp(a.torsoRot, b.torsoRot, t),
    headX: lerp(a.headX, b.headX, t), headY: lerp(a.headY, b.headY, t), headRot: lerp(a.headRot, b.headRot, t),
    lArmX: lerp(a.lArmX, b.lArmX, t), lArmY: lerp(a.lArmY, b.lArmY, t), lArmRot: lerp(a.lArmRot, b.lArmRot, t), lArmSc: lerp(a.lArmSc, b.lArmSc, t),
    rArmX: lerp(a.rArmX, b.rArmX, t), rArmY: lerp(a.rArmY, b.rArmY, t), rArmRot: lerp(a.rArmRot, b.rArmRot, t), rArmSc: lerp(a.rArmSc, b.rArmSc, t),
    lLegX: lerp(a.lLegX, b.lLegX, t), lLegY: lerp(a.lLegY, b.lLegY, t), lLegRot: lerp(a.lLegRot, b.lLegRot, t),
    rLegX: lerp(a.rLegX, b.rLegX, t), rLegY: lerp(a.rLegY, b.rLegY, t), rLegRot: lerp(a.rLegRot, b.rLegRot, t),
    propX: lerp(a.propX, b.propX, t), propY: lerp(a.propY, b.propY, t), propRot: lerp(a.propRot, b.propRot, t),
  };
}

export function makeWalkArmSwing(sw: number, isRight: boolean, ampScale = 0.88): ArmSwingSpec {
  const side = isRight ? 1 : -1;
  const s = sw * ampScale;
  if (s >= 0) {
    const wF = smoothstep(s / 0.38);
    return {
      slot: 'Z3',
      fwd: { spr: 'arm_walk_f', x: 0, y: side * 19.5, rot: -side * (2 + s * 6), sx: 0.42 + s * 0.56, sy: 1.0, alpha: wF },
      back: { spr: 'arm_rest', x: s * 3.0, y: side * 19.5, rot: -side * 10, sx: 1.0, sy: 1.0, alpha: 1 - wF },
    };
  }
  const b = -s;
  const wB = smoothstep(b / 0.38);
  return {
    slot: 'Z3',
    fwd: { spr: 'arm_walk_b', x: 0, y: side * 19.5, rot: side * (2 + b * 6), sx: 0.42 + b * 0.58, sy: 1.0, alpha: wB },
    back: { spr: 'arm_rest', x: -b * 3.0, y: side * 19.5, rot: -side * 10, sx: 1.0, sy: 1.0, alpha: 1 - wB },
  };
}

export function makeFreeRunArm(sw: number, isRight: boolean): ArmSwingSpec {
  const side = isRight ? 1 : -1;
  const wBack = smoothstep((-sw - 0.02) / 0.55);
  return {
    slot: 'Z5',
    fwd: {
      spr: 'arm_chest', x: 1 + Math.max(0, sw) * 8.0, y: side * 19.5,
      rot: side * (-6 - sw * 22), sx: 0.78 + Math.max(0, sw) * 0.28, sy: 0.98, alpha: 1 - wBack,
    },
    back: {
      spr: 'arm_run_b', x: -Math.max(0, -sw) * 2.5, y: side * 19.8,
      rot: side * (3 + Math.max(0, -sw) * 9), sx: 0.64 + Math.max(0, -sw) * 0.42, sy: 1.0, alpha: wBack,
    },
  };
}

export function applyUnarmedSlungPosture(base: SoldierPoseSpec): void {
  base.prop = 'none';
  if (base.torso === 'torso_stand') {
    base.lArmSpr = 'arm_rest'; base.lArmZ = 'Z3'; base.lArmX = 0; base.lArmY = -19.5; base.lArmRot = 14; base.lArmSc = 1;
    base.rArmSpr = 'arm_rest'; base.rArmZ = 'Z3'; base.rArmX = 0; base.rArmY = 19.5; base.rArmRot = -14; base.rArmSc = 1;
    base.headX = 2; base.headY = 0; base.headRot = 0;
  } else if (base.torso === 'torso_crouch') {
    base.lArmSpr = 'arm_chest'; base.lArmZ = 'Z3'; base.lArmX = 2; base.lArmY = -19; base.lArmRot = 24; base.lArmSc = 0.96;
    base.rArmSpr = 'arm_chest'; base.rArmZ = 'Z3'; base.rArmX = 2; base.rArmY = 19; base.rArmRot = -24; base.rArmSc = 0.96;
    base.headX = 8; base.headY = 0; base.headRot = 0;
  } else if (base.torso === 'torso_prone') {
    base.lArmSpr = 'arm_forward_bent'; base.lArmZ = 'Z3'; base.lArmX = 16; base.lArmY = -19.5; base.lArmRot = 8; base.lArmSc = 0.96;
    base.rArmSpr = 'arm_forward_bent'; base.rArmZ = 'Z3'; base.rArmX = 16; base.rArmY = 19.5; base.rArmRot = -8; base.rArmSc = 0.96;
    base.headX = 30; base.headY = 0; base.headRot = 0;
  }
}

export function computeSoldierRecoil(
  fireAgeMs: number, isProne: boolean, isCrouch: boolean, isSupine: boolean, soldierId: number,
): RecoilOffsets {
  const rec: RecoilOffsets = { wpnDx: 0, armDx: 0, armRot: 0, torsoDx: 0, torsoRot: 0, legDx: 0, legRot: 0 };
  if (fireAgeMs < 0 || fireAgeMs >= 260 || isSupine) return rec;
  const pulse = firstOrderPulse(fireAgeMs, isProne ? 14 : 20, isProne ? 60 : 110);
  const sign = (soldierId % 2 === 0 ? 1 : -1) * pulse;
  if (isProne) {
    rec.wpnDx = -0.6 * pulse; rec.armDx = -0.4 * pulse; rec.armRot = 0.35 * sign;
    rec.torsoDx = -0.95 * pulse; rec.torsoRot = 0.65 * sign; rec.legDx = -0.25 * pulse; rec.legRot = 0.3 * sign;
  } else if (isCrouch) {
    rec.wpnDx = -0.8 * pulse; rec.armDx = -0.85 * pulse; rec.armRot = 0.8 * sign;
    rec.torsoDx = -0.5 * pulse; rec.torsoRot = 0.45 * sign; rec.legDx = -0.05 * pulse;
  } else {
    rec.wpnDx = -1.1 * pulse; rec.armDx = -1.4 * pulse; rec.armRot = 1.4 * sign;
    rec.torsoDx = -0.5 * pulse; rec.torsoRot = 0.6 * sign;
  }
  return rec;
}
