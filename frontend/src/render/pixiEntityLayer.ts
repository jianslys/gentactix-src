// GenTactix V2 frontend · PixiJS v8 L4 原生实体场景图（兵牌节点池 / 地面物品 / 烟幕 / 走表特效 / 主图感知雾）
// 所有节点直接用世界米制坐标挂在 worldContainer 下；平移缩放时仅调整逆缩放比例，零重绘、零纹理上传。

import { Container, Graphics, Sprite, Text } from 'pixi.js';
import { getArtImage } from '../art/assetLoader';
import type { ArtSlotKey } from '../art/assetManifest';
import { THEME_TOKENS } from '../art/themeTokens';
import type { GroundObject, IFieldTriplet, TerrainModel, TickPlayback, UnitState, Vec2, WorldSnapshot } from '../engine/types';
import type { MapViewMode } from './canvasLayers';
import { drawDashedPolyline, drawDashedRect, hexToPixiColor } from './pixiDrawingHelpers';
import { PixiFieldVisionFog, syncL4PlaybackEffects } from './pixiFogAndFx';
import { PixiHdFieldEntityLayer } from './pixiHdEntities';
import {
  PIXI_FONT_PRINT,
  PIXI_FONT_TYPEWRITER,
  PIXI_GROUND_LABEL_STYLE,
  PIXI_UNIT_ECHELON_STYLE,
  PIXI_UNIT_NAME_STYLE,
  PIXI_UNIT_SUB_STYLE,
} from './pixiInkText';
import { getCachedArtTexture } from './pixiStaticLayers';

export interface L4SyncInput {
  snapshot: WorldSnapshot;
  hqUnitId: number;
  selectedUnitId?: number;
  selectedGroundObjectId?: string;
  showUnits: boolean;
  showGroundObjects: boolean;
  mapViewMode: MapViewMode;
  iField?: IFieldTriplet | null;
  activePlayback: TickPlayback | null;
  elapsedMs: number;
  worldWidthM: number;
  worldHeightM: number;
  terrain?: TerrainModel;
  invScale: number;
}

interface UnitNodeEntry {
  root: Container;
  bodyG: Graphics;
  artSprite: Sprite;
  turretSprite: Sprite;
  echelonText: Text;
  nameText: Text;
  subText: Text;
}

interface GroundNodeEntry {
  root: Container;
  iconG: Graphics;
  artSprite: Sprite;
  labelText: Text;
}

export class PixiL4EntityLayer {
  public readonly root = new Container();
  private readonly groundLayer = new Container();
  private readonly smokeG = new Graphics();
  private readonly smokeSprites = new Container();
  private readonly routeG = new Graphics();
  private readonly hdEntities = new PixiHdFieldEntityLayer();
  private readonly unitLayer = new Container();
  private readonly fxG = new Graphics();
  private readonly fxLabels = new Container();
  private readonly visionFog = new PixiFieldVisionFog();

  private readonly unitPool = new Map<number, UnitNodeEntry>();
  private readonly groundPool = new Map<string, GroundNodeEntry>();
  private currentInvScale = 1;
  private lastIsTactical = false;

  constructor() {
    this.root.addChild(this.groundLayer);
    this.root.addChild(this.smokeG);
    this.root.addChild(this.smokeSprites);
    this.root.addChild(this.routeG);
    this.root.addChild(this.hdEntities.root);
    this.root.addChild(this.unitLayer);
    this.root.addChild(this.fxG);
    this.root.addChild(this.fxLabels);
    this.root.addChild(this.visionFog.container);
  }

  /** 仅缩放变化时快速同步所有兵牌/物品节点逆缩放（零重绘） */
  public setInverseScale(invScale: number): void {
    this.currentInvScale = invScale;
    for (const entry of this.unitPool.values()) {
      if (this.lastIsTactical) entry.root.scale.set(invScale);
    }
    for (const entry of this.groundPool.values()) {
      entry.root.scale.set(invScale);
    }
    for (const child of this.fxLabels.children) {
      child.scale.set(invScale);
    }
  }

  public sync(input: L4SyncInput): void {
    this.currentInvScale = input.invScale;
    const { snapshot, mapViewMode, invScale } = input;
    const isTactical = mapViewMode === 'tactical';
    this.lastIsTactical = isTactical;
    const hq = snapshot.units.find((u) => u.id === input.hqUnitId);
    const hqPos = hq?.pos;
    const fieldVisionR = 220;

    const useLegacyHqCull =
      mapViewMode === 'field' && !input.iField && snapshot.observer !== 'neutral' && Boolean(hqPos);
    const inLocalField = (pos: Vec2): boolean => {
      if (!useLegacyHqCull || !hqPos) return true;
      return Math.hypot(pos.x - hqPos.x, pos.y - hqPos.y) <= fieldVisionR;
    };

    this.syncGroundObjects(snapshot.groundObjects, !isTactical && input.showGroundObjects, input.selectedGroundObjectId, isTactical, inLocalField);
    this.syncSmoke(snapshot);
    this.hdEntities.sync(
      !isTactical && input.showUnits,
      snapshot.units,
      snapshot.soldiers,
      input.activePlayback,
      input.elapsedMs,
      inLocalField,
      input.terrain,
    );
    this.syncUnits(snapshot.units, input.showUnits, input.selectedUnitId, isTactical, inLocalField);
    syncL4PlaybackEffects(this.fxG, this.fxLabels, snapshot, input.activePlayback, input.elapsedMs, inLocalField, invScale);
    this.visionFog.sync(
      mapViewMode,
      snapshot.observer,
      input.iField ?? null,
      snapshot.units,
      hqPos,
      fieldVisionR,
      input.worldWidthM,
      input.worldHeightM,
      invScale,
    );
  }

  private getOrCreateGroundNode(id: string): GroundNodeEntry {
    let entry = this.groundPool.get(id);
    if (!entry) {
      const root = new Container();
      const iconG = new Graphics();
      const artSprite = new Sprite();
      artSprite.anchor.set(0.5);
      artSprite.visible = false;
      const labelText = new Text({ text: '', style: { ...PIXI_GROUND_LABEL_STYLE } });
      labelText.anchor.set(0, 0.5);
      labelText.position.set(8, 0);
      root.addChild(iconG, artSprite, labelText);
      this.groundLayer.addChild(root);
      entry = { root, iconG, artSprite, labelText };
      this.groundPool.set(id, entry);
    }
    return entry;
  }

  private syncGroundObjects(
    objects: GroundObject[],
    visible: boolean,
    selectedId: string | undefined,
    isTactical: boolean,
    inLocalField: (p: Vec2) => boolean,
  ): void {
    const aliveIds = new Set<string>();
    if (visible) {
      for (const obj of objects) {
        if (!inLocalField(obj.pos)) continue;
        aliveIds.add(obj.id);
        const entry = this.getOrCreateGroundNode(obj.id);
        entry.root.visible = true;
        entry.root.position.set(obj.pos.x, obj.pos.y);
        entry.root.scale.set(this.currentInvScale);

        const g = entry.iconG;
        g.clear();
        if (obj.id === selectedId) {
          g.circle(0, 0, 11).stroke({ width: 2, color: 0x2563eb });
        }

        const artTex = getCachedArtTexture(getArtImage(`obj.${obj.kind}` as ArtSlotKey));
        if (artTex) {
          entry.artSprite.texture = artTex;
          entry.artSprite.width = 18;
          entry.artSprite.height = 18;
          entry.artSprite.visible = true;
        } else {
          entry.artSprite.visible = false;
          if (obj.kind === 'item') {
            g.rect(-5, -4, 10, 8).fill({ color: 0xc89b3c }).stroke({ width: 1.2, color: 0x3b2e13 });
          } else if (obj.kind === 'weapon') {
            g.moveTo(-7, 3).lineTo(7, -3).stroke({ width: 2.4, color: 0x2d3138 });
          } else if (obj.kind === 'charge') {
            g.rect(-5, -5, 10, 10).fill({ color: 0xdc2626 }).stroke({ width: 1.4, color: 0x450a0a });
            g.circle(0, 0, 2).fill({ color: 0xfef08a });
          } else if (obj.kind === 'mine') {
            g.circle(0, 0, 5).fill({ color: 0x7f1d1d }).stroke({ width: 1.2, color: 0xfecaca });
          } else {
            g.moveTo(-4, -4).lineTo(4, 4).moveTo(4, -4).lineTo(-4, 4).stroke({ width: 2, color: 0x6f2424 });
          }
        }

        const isDanger = obj.kind === 'charge' || obj.kind === 'mine';
        entry.labelText.text = obj.label;
        entry.labelText.style.fill = isDanger
          ? isTactical ? '#984a3f' : '#f8b4a8'
          : isTactical ? '#3e4b43' : '#ece7d5';
      }
    }

    for (const [id, entry] of this.groundPool) {
      if (!aliveIds.has(id)) entry.root.visible = false;
    }
  }

  private syncSmoke(snapshot: WorldSnapshot): void {
    this.smokeG.clear();
    const removed = this.smokeSprites.removeChildren();
    for (const c of removed) c.destroy({ children: true, texture: false });
    const smokeTex = getCachedArtTexture(getArtImage('fx.smoke'));

    for (const s of snapshot.smoke) {
      if (smokeTex) {
        const sp = new Sprite(smokeTex);
        sp.anchor.set(0.5);
        sp.position.set(s.pos.x, s.pos.y);
        sp.width = s.radiusM * 2;
        sp.height = s.radiusM * 2;
        sp.alpha = 0.72;
        this.smokeSprites.addChild(sp);
      } else {
        this.smokeG.circle(s.pos.x, s.pos.y, s.radiusM).fill({ color: 0xe8ecee, alpha: 0.34 });
        this.smokeG.circle(s.pos.x, s.pos.y, s.radiusM * 0.62).fill({ color: 0xe8ecee, alpha: 0.42 });
      }
    }
  }

  private getOrCreateUnitNode(id: number): UnitNodeEntry {
    let entry = this.unitPool.get(id);
    if (!entry) {
      const root = new Container();
      const bodyG = new Graphics();
      const artSprite = new Sprite();
      artSprite.anchor.set(0.5);
      artSprite.visible = false;
      const turretSprite = new Sprite();
      turretSprite.anchor.set(0.5);
      turretSprite.visible = false;

      const echelonText = new Text({ text: '', style: { ...PIXI_UNIT_ECHELON_STYLE } });
      echelonText.anchor.set(0.5, 1);

      const nameText = new Text({ text: '', style: { ...PIXI_UNIT_NAME_STYLE } });
      nameText.anchor.set(0.5, 0);

      const subText = new Text({ text: '', style: { ...PIXI_UNIT_SUB_STYLE } });
      subText.anchor.set(0.5, 0);

      root.addChild(bodyG, artSprite, turretSprite, echelonText, nameText, subText);
      this.unitLayer.addChild(root);
      entry = { root, bodyG, artSprite, turretSprite, echelonText, nameText, subText };
      this.unitPool.set(id, entry);
    }
    return entry;
  }

  private syncUnits(
    units: UnitState[],
    showUnits: boolean,
    selectedUnitId: number | undefined,
    isTactical: boolean,
    inLocalField: (p: Vec2) => boolean,
  ): void {
    this.routeG.clear();
    const aliveIds = new Set<number>();

    if (showUnits) {
      for (const u of units) {
        if (!inLocalField(u.pos)) continue;
        aliveIds.add(u.id);
        const entry = this.getOrCreateUnitNode(u.id);
        entry.root.visible = true;
        entry.root.position.set(u.pos.x, u.pos.y);

        const isSelected = u.id === selectedUnitId;
        const isHq = u.role === 'platoon_hq';
        const isVeh = Boolean(u.isVehicle || u.role === 'armored_vehicle');
        const isEnemy = u.team === 'blue';
        const g = entry.bodyG;
        g.clear();

        // 铁律：实时主地图（field）严禁绘制任何兵牌方块、编制符号或浮空人数牌；仅保留高清实景单兵/坦克与选中细环
        if (!isTactical) {
          entry.root.scale.set(1);
          entry.artSprite.visible = false;
          entry.turretSprite.visible = false;
          entry.echelonText.text = '';
          entry.nameText.text = '';
          entry.subText.text = '';
          if (isSelected) {
            const ringR = isVeh ? 6.2 : 2.1;
            g.circle(0, 0, ringR).stroke({ width: 1.4 * this.currentInvScale, color: 0xc5aa70, alpha: 0.78 });
          }
          if (u.activity.type === 'build') {
            const bw = isVeh ? 10 : 4;
            g.rect(-bw / 2, (isVeh ? 7 : 3), bw * u.workProgress, 0.8)
              .fill({ color: hexToPixiColor(THEME_TOKENS.accentGreen, 0x4d7c58) });
          }
          const targetPos: Vec2 | undefined =
            u.activity.type === 'move' && u.activity.path.length > 0
              ? u.activity.path[u.activity.path.length - 1]
              : u.activity.type === 'fire' || u.activity.type === 'smoke'
                ? u.activity.target
                : undefined;
          if (isSelected && targetPos) {
            const inv = this.currentInvScale;
            drawDashedPolyline(this.routeG, [u.pos, targetPos], 6 * inv, 4 * inv);
            this.routeG.stroke({ width: 1.8 * inv, color: 0xc89f55 });
            this.routeG.circle(targetPos.x, targetPos.y, 4 * inv).stroke({ width: 1.6 * inv, color: 0xc89f55 });
          }
          continue;
        }

        entry.root.scale.set(this.currentInvScale);
        const w = isVeh ? 34 : isHq ? 30 : 28;
        const h = isVeh ? 21 : isHq ? 20 : 18;
        if (isSelected) {
          drawDashedRect(g, -w / 2 - 5, -h / 2 - 5, w + 10, h + 10, 3, 3);
          g.stroke({ width: 1.5, color: 0x455d62 });
        }

        const slotKey: ArtSlotKey = isVeh
          ? isEnemy ? 'unit.armored_vehicle_blue' : 'unit.armored_vehicle_red'
          : isHq ? 'unit.platoon_hq_red'
            : isEnemy ? 'unit.enemy_squad_blue' : 'unit.rifle_squad_red';
        const unitTex = getCachedArtTexture(getArtImage(slotKey));

        if (unitTex) {
          const sz = isVeh ? 34 : 28;
          entry.artSprite.texture = unitTex;
          entry.artSprite.width = sz;
          entry.artSprite.height = sz;
          entry.artSprite.alpha = u.alive ? 1 : 0.45;
          entry.artSprite.rotation = isVeh && u.facingDeg !== undefined ? (u.facingDeg * Math.PI) / 180 : 0;
          entry.artSprite.visible = true;
          const turretTex = isVeh ? getCachedArtTexture(getArtImage(isEnemy ? 'unit.turret_blue' : 'unit.turret_red')) : null;
          if (turretTex) {
            entry.turretSprite.texture = turretTex;
            entry.turretSprite.width = sz * 0.84;
            entry.turretSprite.height = sz * 0.84;
            entry.turretSprite.rotation = entry.artSprite.rotation;
            entry.turretSprite.visible = true;
          } else {
            entry.turretSprite.visible = false;
          }
          entry.echelonText.text = '';
        } else {
          entry.artSprite.visible = false;
          entry.turretSprite.visible = false;
          if (isTactical && isEnemy) {
            const rx = w * 0.62;
            const ry = h * 0.72;
            g.poly([0, -ry, rx, 0, 0, ry, -rx, 0], true)
              .fill({ color: u.alive ? 0xe8c7b3 : 0xc4b8aa })
              .stroke({ width: 1.6, color: 0x984d42 });
            if (isVeh) {
              g.ellipse(0, 0, rx * 0.45, ry * 0.36).stroke({ width: 1.3, color: 0x984d42 });
            } else {
              g.moveTo(-rx * 0.45, -ry * 0.38).lineTo(rx * 0.45, ry * 0.38)
                .moveTo(rx * 0.45, -ry * 0.38).lineTo(-rx * 0.45, ry * 0.38)
                .stroke({ width: 1.3, color: 0x984d42 });
            }
            entry.echelonText.text = 'II ?';
            entry.echelonText.position.set(0, -ry - 2);
            entry.echelonText.style.fill = '#984a3f';
          } else {
            const fillHex = !u.alive ? 0x57534e : isTactical ? 0xb7cbd0 : u.team === 'red' ? 0x436779 : 0xa94f43;
            const rimHex = isTactical ? 0x3a5969 : 0x1b2428;
            const innerHex = isTactical ? 0x3a5969 : 0xf4efe1;
            g.rect(-w / 2, -h / 2, w, h).fill({ color: fillHex }).stroke({ width: 1.65, color: rimHex });
            if (isVeh) {
              g.ellipse(0, 0, w * 0.28, h * 0.26).stroke({ width: 1.4, color: innerHex });
              const rad = ((u.facingDeg ?? 0) * Math.PI) / 180;
              g.moveTo(0, 0).lineTo(Math.cos(rad) * 14, Math.sin(rad) * 14).stroke({ width: 1.4, color: innerHex });
            } else if (isHq) {
              g.moveTo(-w / 2, h / 2).lineTo(-w / 2, h / 2 + 6).stroke({ width: 1.4, color: innerHex });
            } else {
              g.moveTo(-w / 2 + 2, -h / 2 + 2).lineTo(w / 2 - 2, h / 2 - 2)
                .moveTo(w / 2 - 2, -h / 2 + 2).lineTo(-w / 2 + 2, h / 2 - 2)
                .stroke({ width: 1.4, color: innerHex });
            }
            entry.echelonText.text = isHq ? 'III HQ' : isVeh ? 'I' : 'II';
            entry.echelonText.position.set(0, -h / 2 - 2);
            entry.echelonText.style.fill = isTactical ? '#344c59' : '#f0e9d2';
          }
        }

        if (u.activity.type === 'build') {
          g.rect(-w / 2, h / 2 + 24, w * u.workProgress, 3).fill({ color: hexToPixiColor(THEME_TOKENS.accentGreen, 0x4d7c58) });
        }

        entry.nameText.text = u.name;
        entry.nameText.position.set(0, h / 2 + 3);
        entry.nameText.style.fill = isTactical ? (isEnemy ? '#984a3f' : '#3e4b43') : '#f2ede0';

        entry.subText.text = isEnemy ? '推定 · II-?' : `${u.soldiers} PERS`;
        entry.subText.position.set(0, h / 2 + 15);
        entry.subText.style.fill = isTactical ? (isEnemy ? '#984a3f' : '#626b5c') : '#d6d9d4';

        // 选中单位当前行动连线
        const targetPos: Vec2 | undefined =
          u.activity.type === 'move' && u.activity.path.length > 0
            ? u.activity.path[u.activity.path.length - 1]
            : u.activity.type === 'fire' || u.activity.type === 'smoke'
              ? u.activity.target
              : undefined;
        if (isSelected && targetPos) {
          const inv = this.currentInvScale;
          drawDashedPolyline(this.routeG, [u.pos, targetPos], 6 * inv, 4 * inv);
          this.routeG.stroke({ width: 2 * inv, color: 0xc89f55 });
          this.routeG.circle(targetPos.x, targetPos.y, 5 * inv).stroke({ width: 2 * inv, color: 0xc89f55 });
        }
      }
    }

    for (const [id, entry] of this.unitPool) {
      if (!aliveIds.has(id)) entry.root.visible = false;
    }
  }

  public refreshTypography(): void {
    for (const entry of this.unitPool.values()) {
      entry.nameText.style = { ...entry.nameText.style, fontFamily: PIXI_FONT_PRINT };
      entry.echelonText.style = { ...entry.echelonText.style, fontFamily: PIXI_FONT_TYPEWRITER };
      entry.subText.style = { ...entry.subText.style, fontFamily: PIXI_FONT_TYPEWRITER };
    }
    for (const entry of this.groundPool.values()) {
      entry.labelText.style = { ...entry.labelText.style, fontFamily: PIXI_FONT_PRINT };
    }
  }

  public destroy(): void {
    this.hdEntities.destroy();
    this.visionFog.destroy();
    this.unitPool.clear();
    this.groundPool.clear();
  }
}
