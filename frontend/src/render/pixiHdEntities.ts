// GenTactix V2 frontend · 高清实景实体渲染子层（96 px/m 四号 G 真 3D 刚体多图集载具 + Enlisted 256×256 单兵子实例池）
// 严格仅在 field 实景模式激活，按真实物理米制尺寸缩放 + WebGL2 Mipmap，杜绝斜角旋转锯齿与滑步。

import { Container } from 'pixi.js';
import { getFieldHdTexture, type FieldHdAssetKey } from '../art/fieldHdAssets';
import type { ObservedSoldier, TerrainModel, TickPlayback, UnitState, Vec2 } from '../engine/types';
import {
  createHdSoldierRig,
  syncHdSoldierRig,
  type HdSoldierRig,
} from './pixiSoldierRig';
import { SoldierWorldFxPool } from './pixiSoldierFx';
import {
  createHdTankRig,
  syncHdTankRig,
  type HdTankRig,
} from './pixiTankRig';

export { computeFirstOrderRecoil } from './pixiTankRig';

export class PixiHdFieldEntityLayer {
  public readonly root = new Container();
  private readonly tankLayer = new Container();
  private readonly soldierLayer = new Container();
  private readonly soldierFx = new SoldierWorldFxPool();

  private readonly tankPool = new Map<number, HdTankRig>();
  private readonly soldierPool = new Map<number, HdSoldierRig>();

  constructor() {
    this.root.addChild(
      this.soldierFx.groundLayer,
      this.soldierLayer,
      this.soldierFx.blastLayer,
      this.tankLayer,
    );
  }

  private getOrCreateTankRig(unitId: number): HdTankRig {
    let rig = this.tankPool.get(unitId);
    if (!rig) {
      rig = createHdTankRig(this.tankLayer);
      this.tankPool.set(unitId, rig);
    }
    return rig;
  }

  private getOrCreateSoldierRig(soldierId: number): HdSoldierRig {
    let rig = this.soldierPool.get(soldierId);
    if (!rig) {
      rig = createHdSoldierRig(this.soldierLayer);
      this.soldierPool.set(soldierId, rig);
    }
    return rig;
  }

  public sync(
    visible: boolean,
    units: UnitState[],
    soldiers: ObservedSoldier[] | undefined,
    playback: TickPlayback | null,
    elapsedMs: number,
    inLocalField: (pos: Vec2) => boolean,
    terrain?: TerrainModel,
  ): Set<number> {
    const hdRenderedVehicleIds = new Set<number>();
    this.root.visible = visible;
    if (!visible) return hdRenderedVehicleIds;

    // 1. Pz.IV G True-3D Multi-Atlas HD Tanks (73f Hull/Turret Shell + 81f Z-Clipped Mantlet Cradle + 81f Barrel)
    const tankKitReady = Boolean(
      getFieldHdTexture('pz4g.hull') &&
        getFieldHdTexture('pz4g.turret') &&
        getFieldHdTexture('pz4g.gun_barrel'),
    );

    const aliveTankIds = new Set<number>();
    if (tankKitReady) {
      for (const u of units) {
        if (!u.isVehicle && u.role !== 'armored_vehicle') continue;
        if (!inLocalField(u.pos)) continue;

        aliveTankIds.add(u.id);
        hdRenderedVehicleIds.add(u.id);
        const rig = this.getOrCreateTankRig(u.id);
        syncHdTankRig(rig, u, units, playback, elapsedMs, terrain);
      }
    }

    for (const [uid, rig] of this.tankPool) {
      if (!aliveTankIds.has(uid)) rig.root.visible = false;
    }

    // 2. Enlisted 1943 8-Layer Modular Soldier Sub-Instances (zero-slide gait + FK weapon + 7-frame slung Kar98k + world FX)
    const fxTick = playback?.tick ?? 0;
    this.soldierFx.beginFrame(fxTick, elapsedMs);
    const aliveSoldierIds = new Set<number>();
    const renderedSquadIds = new Set<number>();
    if (soldiers && soldiers.length > 0) {
      for (const s of soldiers) {
        if (!inLocalField(s.pos)) continue;
        const rig = this.getOrCreateSoldierRig(s.id);
        if (syncHdSoldierRig(rig, s, playback, elapsedMs, undefined, this.soldierFx)) {
          aliveSoldierIds.add(s.id);
          renderedSquadIds.add(s.squadId);
        }
      }
    }

    // Fallback: if an infantry unit has no ObservedSoldier rows yet (e.g. offline mock), render modular/HD soldier at unit.pos
    for (const u of units) {
      if (u.isVehicle || u.role === 'armored_vehicle' || renderedSquadIds.has(u.id)) continue;
      if (!inLocalField(u.pos)) continue;
      const syntheticId = -u.id;
      const syntheticSoldier: ObservedSoldier = {
        id: syntheticId,
        callsign: u.name,
        team: u.team,
        squadId: u.id,
        lFieldId: 0,
        pos: u.pos,
        facingDeg: u.facingDeg ?? 0,
        posture: u.posture ?? 'active',
        alive: u.alive,
        visTier: u.visTier ?? 'full',
        weaponId: u.role === 'heavy_weapon_team' ? 'wpn_mg42' : 'wpn_kar98k',
        orderKind: u.activity.type,
        suppression: u.suppression,
      };
      const rig = this.getOrCreateSoldierRig(syntheticId);
      if (syncHdSoldierRig(rig, syntheticSoldier, playback, elapsedMs, playback?.keyframes?.[u.id], this.soldierFx)) {
        aliveSoldierIds.add(syntheticId);
      }
    }

    for (const [sid, rig] of this.soldierPool) {
      if (!aliveSoldierIds.has(sid)) {
        rig.root.visible = false;
      }
    }
    this.soldierFx.render(fxTick, elapsedMs);

    return hdRenderedVehicleIds;
  }

  public destroy(): void {
    this.tankPool.clear();
    this.soldierPool.clear();
    this.soldierFx.clear();
  }
}

export function pickSoldierPoseKey(s: ObservedSoldier): FieldHdAssetKey {
  if (!s.alive) return 'soldier.supine_down';
  const wpn = (s.weaponId ?? '').toLowerCase();
  if (s.posture === 'prone') {
    return wpn.includes('mg') ? 'soldier.prone_mg42' : 'soldier.prone_aim_k98';
  }
  if (s.posture === 'pinned') {
    return 'soldier.crouch_aim_k98';
  }
  if (s.orderKind === 'move') {
    return 'soldier.stand_march_k98';
  }
  if (wpn.includes('mp40') || wpn.includes('ppsh') || wpn.includes('smg')) {
    return 'soldier.stand_aim_mp40';
  }
  return 'soldier.stand_aim_k98';
}
