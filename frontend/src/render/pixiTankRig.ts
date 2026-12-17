// GenTactix V2 frontend · 四号 G 真 3D 多图集 PixiJS 场景装配器
// 集成：73帧车体/去防盾炮塔刚体倾角（运动补偿双帧无重影）+ 81帧Z-Clip高低机防盾摇架 + 81帧KwK 40俯仰炮管与套筒内后坐。

import { Container, Graphics, Sprite, Text, Texture, TilingSprite } from 'pixi.js';
import { getFieldAtlasFrames, getFieldHdTexture } from '../art/fieldHdAssets';
import type { TerrainModel, TickPlayback, UnitState, Vec2 } from '../engine/types';
import {
  computeTrackRollFromBodyMotion,
  formatGearLabel,
  formatPhaseZh,
  isDebugEntityLabelsEnabled,
  sampleHullDegAt,
  sampleLastFireAgeMs,
  sampleTurretDegAt,
  sampleVehicleTelemetryAt,
  shortestAngleDeltaDeg,
} from './cadenceSampler';
import {
  BARREL_CENTER_X_M,
  BARREL_PIVOT_DY_M,
  ELEV_FRAME_COUNT,
  ELEV_MIN_DEG,
  ELEV_STEP_DEG,
  HULL_PARALLAX_DY_M,
  MANTLET_CENTER_X_M,
  PZ4G_PX_PER_M,
  PZ4G_WORLD_SPAN_M,
  TRUNNION_X_M,
  TURRET_PARALLAX_DY_M,
  clampNum,
  computeFirstOrderRecoil,
  computeTankDynamicAttitude,
  computeTiltBlendPlan,
  type TiltBlendPlan,
} from './pixiTankAttitude';

export {
  PZ4G_PX_PER_M,
  computeFirstOrderRecoil,
  computeTankDynamicAttitude,
  computeTiltBlendPlan,
  sampleTerrainElevationM,
  type TankDynamicAttitude,
  type TiltBlendPlan,
} from './pixiTankAttitude';

const TRACK_LEN_PX = 796 - 261;
const TRACK_THICK_PX = 424 - 364;
const TRACK_CENTER_X_M = ((261 + 796) * 0.5 - 512) / PZ4G_PX_PER_M;
const TRACK_L_Y_M = ((364 + 424) * 0.5 - 512) / PZ4G_PX_PER_M;
const TRACK_R_Y_M = ((610 + 670) * 0.5 - 512) / PZ4G_PX_PER_M;

const HULL_FRAME_W_M = 672 / PZ4G_PX_PER_M;
const HULL_FRAME_H_M = 384 / PZ4G_PX_PER_M;
const TURRET_FRAME_W_M = 448 / PZ4G_PX_PER_M;
const TURRET_FRAME_H_M = 288 / PZ4G_PX_PER_M;
const MANTLET_FRAME_W_M = 192 / PZ4G_PX_PER_M;
const MANTLET_FRAME_H_M = 128 / PZ4G_PX_PER_M;
const BARREL_FRAME_W_M = 256 / PZ4G_PX_PER_M;
const BARREL_FRAME_H_M = 64 / PZ4G_PX_PER_M;

export interface HdTankRig {
  root: Container;
  hullGroup: Container;
  groundShadow: Graphics;
  trackL: Sprite;
  trackR: Sprite;
  maskL: Sprite;
  maskR: Sprite;
  treadL: TilingSprite | null;
  treadR: TilingSprite | null;
  hullBase: Sprite;
  hullBlend: Sprite;
  turretGroup: Container;
  barrelShadow: Graphics;
  turretBase: Sprite;
  turretBlend: Sprite;
  gunAssembly: Container;
  barrelBase: Sprite;
  barrelBlend: Sprite;
  mantletBase: Sprite;
  mantletBlend: Sprite;
  debugLabel: Text;
}

let cachedTreadTexture: Texture | null = null;

function getTreadTileTexture(): Texture | null {
  if (cachedTreadTexture) return cachedTreadTexture;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 48;
  c.height = TRACK_THICK_PX;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.clearRect(0, 0, c.width, c.height);
  for (let x = 0; x < 48; x += 16) {
    ctx.fillStyle = 'rgba(10, 11, 12, 0.88)';
    ctx.fillRect(x, 0, 5, TRACK_THICK_PX);
    ctx.fillStyle = 'rgba(66, 63, 56, 0.45)';
    ctx.fillRect(x + 5, 0, 7, TRACK_THICK_PX);
    ctx.fillStyle = 'rgba(218, 206, 182, 0.68)';
    ctx.fillRect(x + 12, 0, 4, TRACK_THICK_PX);
  }
  const tex = Texture.from(c);
  if (tex.source) {
    tex.source.addressMode = 'repeat';
    tex.source.scaleMode = 'linear';
    tex.source.autoGenerateMipmaps = true;
  }
  cachedTreadTexture = tex;
  return tex;
}

export function createHdTankRig(parent: Container): HdTankRig {
  const root = new Container();
  const hullGroup = new Container();
  const turretGroup = new Container();
  const gunAssembly = new Container();
  const mk = () => { const sp = new Sprite(); sp.anchor.set(0.5); return sp; };

  const groundShadow = new Graphics();
  const barrelShadow = new Graphics();
  const trackL = mk();
  const trackR = mk();
  const maskL = mk();
  const maskR = mk();
  const hullBase = mk();
  const hullBlend = mk();
  const turretBase = mk();
  const turretBlend = mk();
  const barrelBase = mk();
  const barrelBlend = mk();
  const mantletBase = mk();
  const mantletBlend = mk();

  const treadTex = getTreadTileTexture();
  const mkTread = (yM: number, alphaMask: Sprite): TilingSprite | null => {
    if (!treadTex) return null;
    const ts = new TilingSprite({ texture: treadTex, width: TRACK_LEN_PX, height: TRACK_THICK_PX });
    ts.anchor.set(0.5);
    ts.scale.set(1 / PZ4G_PX_PER_M, 1 / PZ4G_PX_PER_M);
    ts.position.set(TRACK_CENTER_X_M, yM);
    ts.alpha = 0.88;
    ts.mask = alphaMask;
    return ts;
  };
  const treadL = mkTread(TRACK_L_Y_M, maskL);
  const treadR = mkTread(TRACK_R_Y_M, maskR);

  hullGroup.addChild(groundShadow, trackL, maskL);
  if (treadL) hullGroup.addChild(treadL);
  hullGroup.addChild(trackR, maskR);
  if (treadR) hullGroup.addChild(treadR);
  hullGroup.addChild(hullBase, hullBlend);

  gunAssembly.addChild(barrelBase, barrelBlend, mantletBase, mantletBlend);
  turretGroup.addChild(barrelShadow, turretBase, turretBlend, gunAssembly);

  const debugLabel = new Text({
    text: '',
    style: { fontFamily: 'Consolas, monospace', fontSize: 18, fill: '#f7e7b4', stroke: { color: '#0d1115', width: 4 } },
  });
  debugLabel.anchor.set(0.5, 1);
  debugLabel.scale.set(0.08);
  debugLabel.position.set(0, -4.6);
  debugLabel.visible = false;

  root.addChild(hullGroup, turretGroup, debugLabel);
  parent.addChild(root);

  return {
    root, hullGroup, groundShadow, trackL, trackR, maskL, maskR, treadL, treadR,
    hullBase, hullBlend, turretGroup, barrelShadow, turretBase, turretBlend,
    gunAssembly, barrelBase, barrelBlend, mantletBase, mantletBlend, debugLabel,
  };
}

function applyMotionCompensatedTilt(
  baseSp: Sprite, blendSp: Sprite, frames: Texture[], fallbackTex: Texture,
  blend: TiltBlendPlan, frameWM: number, frameHM: number, layerHeightM: number,
  offsetXM: number, offsetYM: number, tint: number, alpha: number,
): void {
  if (frames.length < 73) {
    baseSp.texture = fallbackTex;
    baseSp.width = PZ4G_WORLD_SPAN_M;
    baseSp.height = PZ4G_WORLD_SPAN_M;
    baseSp.position.set(offsetXM, offsetYM);
    baseSp.tint = tint;
    baseSp.alpha = alpha;
    baseSp.visible = true;
    blendSp.visible = false;
    return;
  }
  const contRad = (blend.contDeg * Math.PI) / 180;
  const tgtX = layerHeightM * Math.sin(contRad) * Math.cos(blend.contDirRad);
  const tgtY = layerHeightM * Math.sin(contRad) * Math.sin(blend.contDirRad);
  const rad0 = (blend.deg0 * Math.PI) / 180;
  const f0X = layerHeightM * Math.sin(rad0) * Math.cos(blend.snappedDirRad);
  const f0Y = layerHeightM * Math.sin(rad0) * Math.sin(blend.snappedDirRad);
  baseSp.texture = frames[blend.f0]!;
  baseSp.width = frameWM;
  baseSp.height = frameHM;
  baseSp.position.set(offsetXM + tgtX - f0X, offsetYM + tgtY - f0Y);
  baseSp.tint = tint;
  baseSp.alpha = alpha;
  baseSp.visible = true;

  if (blend.f1 !== blend.f0 && blend.wMag > 0.01) {
    const rad1 = (blend.deg1 * Math.PI) / 180;
    const f1X = layerHeightM * Math.sin(rad1) * Math.cos(blend.snappedDirRad);
    const f1Y = layerHeightM * Math.sin(rad1) * Math.sin(blend.snappedDirRad);
    blendSp.texture = frames[blend.f1]!;
    blendSp.width = frameWM;
    blendSp.height = frameHM;
    blendSp.position.set(offsetXM + tgtX - f1X, offsetYM + tgtY - f1Y);
    blendSp.tint = tint;
    blendSp.alpha = alpha * blend.wMag;
    blendSp.visible = true;
  } else {
    blendSp.visible = false;
  }
}

function applyElevAtlasPair(
  baseSp: Sprite, blendSp: Sprite, frames: Texture[], i0: number, i1: number, wE: number,
  frameWM: number, frameHM: number, localXM: number, tint: number, alpha: number,
): void {
  baseSp.texture = frames[i0]!;
  baseSp.width = frameWM;
  baseSp.height = frameHM;
  baseSp.position.set(localXM, 0);
  baseSp.tint = tint;
  baseSp.alpha = alpha;
  baseSp.visible = true;
  if (i1 !== i0 && wE > 0.01) {
    blendSp.texture = frames[i1]!;
    blendSp.width = frameWM;
    blendSp.height = frameHM;
    blendSp.position.set(localXM, 0);
    blendSp.tint = tint;
    blendSp.alpha = alpha * wE;
    blendSp.visible = true;
  } else {
    blendSp.visible = false;
  }
}

export function syncHdTankRig(
  rig: HdTankRig, u: UnitState, allUnits: UnitState[],
  playback: TickPlayback | null, elapsedMs: number, terrain: TerrainModel | undefined,
): void {
  const tL = getFieldHdTexture('pz4g.track_l');
  const tR = getFieldHdTexture('pz4g.track_r');
  const tHull = getFieldHdTexture('pz4g.hull');
  const tTurret = getFieldHdTexture('pz4g.turret');
  const tBarrel = getFieldHdTexture('pz4g.gun_barrel');
  if (!tHull || !tTurret || !tBarrel) return;

  const hullFrames = getFieldAtlasFrames('pz4g.hull_tilt73', 9, 9);
  const turretFrames = getFieldAtlasFrames('pz4g.turret_tilt73', 9, 9);
  const mantletFrames = getFieldAtlasFrames('pz4g.mantlet_elev81', 9, 9);
  const barrelFrames = getFieldAtlasFrames('pz4g.barrel_elev81', 9, 9);

  rig.root.visible = true;
  rig.root.position.set(u.pos.x, u.pos.y);

  const unitSegs = playback?.unitCadence?.[u.id];
  const hullDeg = sampleHullDegAt(unitSegs, elapsedMs, u.facingDeg ?? 0);
  const hullRad = (hullDeg * Math.PI) / 180;
  const hasTurretTrack = Boolean(unitSegs?.some((s) => s.turret_deg_start !== undefined && s.turret_deg_end !== undefined));
  const activeTargetPos: Vec2 | undefined = (() => {
    if (u.activity.type === 'fire') return u.activity.target;
    const ev = playback?.fireEvents?.find((f) => f.sourceUnitId === u.id && f.targetUnitId !== undefined);
    return ev?.targetUnitId !== undefined ? allUnits.find((x) => x.id === ev.targetUnitId)?.pos : undefined;
  })();

  const fallbackTurretDeg = hasTurretTrack
    ? (u.powertrain?.turret_facing_deg ?? hullDeg)
    : activeTargetPos
      ? (Math.atan2(activeTargetPos.y - u.pos.y, activeTargetPos.x - u.pos.x) * 180) / Math.PI
      : hullDeg;
  const turretDeg = hasTurretTrack ? sampleTurretDegAt(unitSegs, elapsedMs, fallbackTurretDeg) : fallbackTurretDeg;
  const turretRad = (turretDeg * Math.PI) / 180;
  const turretRelRad = (shortestAngleDeltaDeg(hullDeg, turretDeg) * Math.PI) / 180;

  const fireAgeMs = sampleLastFireAgeMs(playback, u.id, elapsedMs);
  const recoilMag =
    fireAgeMs >= 0
      ? computeFirstOrderRecoil(fireAgeMs, 45, 240)
      : u.activity.type === 'fire' && playback && (!playback.fireEvents || playback.fireEvents.length === 0)
        ? computeFirstOrderRecoil(elapsedMs % 3200, 45, 240)
        : 0;

  const att = computeTankDynamicAttitude(u, hullDeg, turretDeg, fireAgeMs, playback, elapsedMs, terrain, activeTargetPos);
  const hullBlend = computeTiltBlendPlan(att.chassisDipRad, att.chassisTiltDeg);
  const turDipRad = att.chassisDipRad - turretRelRad;
  const turBlend = computeTiltBlendPlan(turDipRad, att.chassisTiltDeg);

  const tint = !u.alive ? 0x6b6660 : u.team === 'blue' ? 0x95ad80 : 0xffffff;
  const alpha = u.alive ? 1.0 : 0.72;

  const shShiftX = (Math.cos(att.chassisDipRad) * att.chassisTiltDeg * 1.4) / PZ4G_PX_PER_M;
  const shShiftY = (Math.sin(att.chassisDipRad) * att.chassisTiltDeg * 1.4) / PZ4G_PX_PER_M;
  rig.groundShadow.clear();
  rig.groundShadow
    .roundRect(-2.83 + 0.1 + shShiftX, -1.58 + 0.12 + shShiftY, 5.81, 3.18, 0.23)
    .fill({ color: 0x0a0c0a, alpha: 0.3 * alpha });

  const treadScroll = computeTrackRollFromBodyMotion(playback?.keyframes?.[u.id], unitSegs, elapsedMs, u.facingDeg ?? 0);
  if (rig.treadL) {
    rig.treadL.tilePosition.x = treadScroll.leftM * PZ4G_PX_PER_M;
    rig.treadL.position.set(TRACK_CENTER_X_M + att.shotTrackDxM, TRACK_L_Y_M);
    rig.treadL.visible = Boolean(tL);
  }
  if (rig.treadR) {
    rig.treadR.tilePosition.x = treadScroll.rightM * PZ4G_PX_PER_M;
    rig.treadR.position.set(TRACK_CENTER_X_M + att.shotTrackDxM, TRACK_R_Y_M);
    rig.treadR.visible = Boolean(tR);
  }

  rig.hullGroup.rotation = hullRad;
  rig.turretGroup.rotation = turretRad;

  const setTrack = (sp: Sprite, m: Sprite, tex: Texture | null) => {
    if (!tex) return;
    sp.texture = tex; sp.width = PZ4G_WORLD_SPAN_M; sp.height = PZ4G_WORLD_SPAN_M;
    sp.position.set(att.shotTrackDxM, 0); sp.tint = tint; sp.alpha = alpha; sp.visible = true;
    m.texture = tex; m.width = PZ4G_WORLD_SPAN_M; m.height = PZ4G_WORLD_SPAN_M; m.position.set(att.shotTrackDxM, 0);
  };
  setTrack(rig.trackL, rig.maskL, tL);
  setTrack(rig.trackR, rig.maskR, tR);

  applyMotionCompensatedTilt(
    rig.hullBase, rig.hullBlend, hullFrames, tHull, hullBlend,
    HULL_FRAME_W_M, HULL_FRAME_H_M, HULL_PARALLAX_DY_M, att.shotHullDxM, att.shotHullDyM, tint, alpha,
  );

  const turKickX = att.shotHullDxM * Math.cos(turretRelRad) + att.shotHullDyM * Math.sin(turretRelRad);
  const turKickY = -att.shotHullDxM * Math.sin(turretRelRad) + att.shotHullDyM * Math.cos(turretRelRad);
  const elevRad = (att.worldElevDeg * Math.PI) / 180;
  const cosE = Math.cos(elevRad);
  const sinE = Math.sin(elevRad);
  const recoilProjM = recoilMag * (34 / PZ4G_PX_PER_M) * cosE;
  const barTiltRad = (att.chassisTiltDeg * Math.PI) / 180;
  const barShiftX = BARREL_PIVOT_DY_M * Math.sin(barTiltRad) * Math.cos(turDipRad) + turKickX;
  const barShiftY = BARREL_PIVOT_DY_M * Math.sin(barTiltRad) * Math.sin(turDipRad) + turKickY;

  rig.barrelShadow.clear();
  {
    const cosW = Math.cos(turretRad);
    const sinW = Math.sin(turretRad);
    const sunLx = 1.0 * cosW + 1.15 * sinW;
    const sunLy = -1.0 * sinW + 1.15 * cosW;
    const rootX = TRUNNION_X_M + 0.95 * cosE - recoilProjM + barShiftX;
    const tipX = TRUNNION_X_M + (3.75 - TRUNNION_X_M) * cosE - recoilProjM + barShiftX;
    const shScale = 16.0 / PZ4G_PX_PER_M;
    const sRootX = rootX + sunLx * (1.94 + 0.95 * sinE) * shScale;
    const sRootY = barShiftY + sunLy * (1.94 + 0.95 * sinE) * shScale;
    const sTipX = tipX + sunLx * (1.94 + (3.75 - TRUNNION_X_M) * sinE) * shScale;
    const sTipY = barShiftY + sunLy * (1.94 + (3.75 - TRUNNION_X_M) * sinE) * shScale;
    const shAlpha = clampNum(0.32 - Math.max(0, sinE) * 0.12, 0.1, 0.36) * alpha;
    rig.barrelShadow
      .moveTo(sRootX, sRootY)
      .lineTo(sTipX, sTipY)
      .stroke({ width: (11 + Math.max(0, sinE) * 5) / PZ4G_PX_PER_M, color: 0x0a0c0a, alpha: shAlpha, cap: 'round' })
      .ellipse(sTipX, sTipY, 12 / PZ4G_PX_PER_M, (9 + Math.max(0, sinE) * 3) / PZ4G_PX_PER_M)
      .fill({ color: 0x0a0c0a, alpha: shAlpha });
  }

  applyMotionCompensatedTilt(
    rig.turretBase, rig.turretBlend, turretFrames, tTurret, turBlend,
    TURRET_FRAME_W_M, TURRET_FRAME_H_M, TURRET_PARALLAX_DY_M, turKickX, turKickY, tint, alpha,
  );

  const fFloat = (att.worldElevDeg - ELEV_MIN_DEG) / ELEV_STEP_DEG;
  const i0 = clampNum(Math.floor(fFloat), 0, ELEV_FRAME_COUNT - 1);
  const i1 = Math.min(ELEV_FRAME_COUNT - 1, i0 + 1);
  const wE = clampNum(fFloat - i0, 0, 1);

  if (barrelFrames.length >= ELEV_FRAME_COUNT && mantletFrames.length >= ELEV_FRAME_COUNT) {
    const perspScale = 1.0 + sinE * 0.055;
    rig.gunAssembly.position.set(TRUNNION_X_M + barShiftX, barShiftY);
    rig.gunAssembly.scale.set(perspScale, perspScale);
    applyElevAtlasPair(
      rig.barrelBase, rig.barrelBlend, barrelFrames, i0, i1, wE,
      BARREL_FRAME_W_M, BARREL_FRAME_H_M, BARREL_CENTER_X_M - TRUNNION_X_M - recoilProjM, tint, alpha,
    );
    applyElevAtlasPair(
      rig.mantletBase, rig.mantletBlend, mantletFrames, i0, i1, wE,
      MANTLET_FRAME_W_M, MANTLET_FRAME_H_M, MANTLET_CENTER_X_M - TRUNNION_X_M, tint, alpha,
    );
  } else {
    rig.gunAssembly.position.set(turKickX, turKickY);
    rig.gunAssembly.scale.set(1, 1);
    rig.barrelBase.texture = tBarrel;
    rig.barrelBase.width = PZ4G_WORLD_SPAN_M;
    rig.barrelBase.height = PZ4G_WORLD_SPAN_M;
    rig.barrelBase.position.set(-recoilProjM, 0);
    rig.barrelBase.tint = tint;
    rig.barrelBase.alpha = alpha;
    rig.barrelBase.visible = true;
    rig.barrelBlend.visible = false;
    rig.mantletBase.visible = false;
    rig.mantletBlend.visible = false;
  }

  if (isDebugEntityLabelsEnabled()) {
    const tel = sampleVehicleTelemetryAt(unitSegs, elapsedMs, u.powertrain, hullDeg, playback?.keyframes?.[u.id]);
    const elevSign = att.worldElevDeg >= 0 ? '+' : '';
    rig.debugLabel.text = `${formatGearLabel(tel.gear)} ${tel.rpm}rpm ${tel.speedMps.toFixed(1)}m/s 仰${elevSign}${att.worldElevDeg.toFixed(1)}° ${formatPhaseZh(tel.phase)}`;
    rig.debugLabel.visible = true;
  } else {
    rig.debugLabel.visible = false;
  }
}
