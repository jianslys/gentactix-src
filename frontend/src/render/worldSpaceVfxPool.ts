// GenTactix V2 frontend · WorldSpaceVfxInstance 世界空间解绑特效池（SPEC_SOLDIER_SUBINSTANCE_ART.md §7.1–§7.4）
// 铁律：一切开火火焰、烟盖火 (Over-Smoke)、残烟、扬尘、浮锈与爆破烟火严禁作为载具/单兵子对象挂载；
//       一律当场采样世界坐标与世界朝向快照，在独立世界 VFX 容器中实例化并随全局风场漂移，寿终回收入池。

import { Container, Graphics, Sprite } from 'pixi.js';
import { getFieldAtlasFrames, type FieldHdAssetKey } from '../art/fieldHdAssets';
import type { TickPlayback, Vec2, WorldSnapshot } from '../engine/types';
import { sampleTurretDegAt } from './cadenceSampler';

export interface WorldSpaceVfxInstance {
  id: number;
  kind: 'muzzle_fire' | 'over_smoke' | 'wispy_smoke' | 'explosion_fire' | 'dust_cloud' | 'rust_flake';
  /** Frozen world-space origin sampled at spawn time (NEVER parented to moving emitter!) */
  worldPos: Vec2;
  vel: Vec2;
  rotationRad: number;
  ageMs: number;
  delayMs: number;
  durationMs: number;
  baseScaleM: number;
  endScaleM: number;
  baseAlpha: number;
  tint: number;
  atlasKey?: FieldHdAssetKey;
  atlasCols?: number;
  atlasRows?: number;
  sprite?: Sprite;
  flakeRadiusM?: number;
}

const DEFAULT_WIND_MPS: Vec2 = { x: 2.2, y: -0.6 };
const MAX_ACTIVE_VFX = 240;

export class WorldSpaceVfxPool {
  public readonly container = new Container();
  private readonly spriteLayer = new Container();
  private readonly flakeG = new Graphics();

  private active: WorldSpaceVfxInstance[] = [];
  private freeSprites: Sprite[] = [];
  private spawnedKeys = new Set<string>();
  private lastPlaybackTick = -1;
  private nextId = 1;

  constructor() {
    this.container.addChild(this.spriteLayer, this.flakeG);
  }

  public getActiveCount(): number {
    return this.active.length;
  }

  private acquireSprite(): Sprite {
    const sp = this.freeSprites.pop() ?? new Sprite();
    sp.anchor.set(0.5);
    sp.visible = false;
    this.spriteLayer.addChild(sp);
    return sp;
  }

  private releaseSprite(sp: Sprite): void {
    sp.visible = false;
    sp.removeFromParent();
    if (this.freeSprites.length < 128) {
      this.freeSprites.push(sp);
    } else {
      sp.destroy();
    }
  }

  private pushInstance(inst: Omit<WorldSpaceVfxInstance, 'id' | 'ageMs'>): void {
    if (this.active.length >= MAX_ACTIVE_VFX) {
      const oldest = this.active.shift();
      if (oldest?.sprite) this.releaseSprite(oldest.sprite);
    }
    const sprite = inst.atlasKey ? this.acquireSprite() : undefined;
    this.active.push({ ...inst, id: this.nextId++, ageMs: 0, sprite });
  }

  /** 按 KwK 40 L/43 基准锚点在世界空间生成彻底解绑的开火五阶段特效（火 + 制退器双翼 + 盖顶烟 + 浮锈粒） */
  public spawnDetachedMuzzleBlast(
    muzzleWorld: Vec2,
    aimRad: number,
    isCannon: boolean,
  ): void {
    const scaleMult = isCannon ? 1.0 : 0.35;
    const fx = Math.cos(aimRad);
    const fy = Math.sin(aimRad);

    // Stage 2: Forward muzzle flame (ignitionDelayMs = 11ms, fireDurMs = 90ms)
    this.pushInstance({
      kind: 'muzzle_fire',
      worldPos: { x: muzzleWorld.x + fx * 1.1 * scaleMult, y: muzzleWorld.y + fy * 1.1 * scaleMult },
      vel: { x: fx * 2.4 * scaleMult, y: fy * 2.4 * scaleMult },
      rotationRad: aimRad,
      delayMs: 11,
      durationMs: isCannon ? 120 : 80,
      baseScaleM: 2.2 * scaleMult,
      endScaleM: 4.8 * scaleMult,
      baseAlpha: 0.96,
      tint: 0xffd27d,
      atlasKey: 'vfx.muzzle_cone',
      atlasCols: 8,
      atlasRows: 8,
    });

    // Stage 2b: Double-baffle muzzle brake side jets (±98° for 7.5cm KwK 40)
    if (isCannon) {
      for (const side of [-1, 1] as const) {
        const bRad = aimRad + (side * 98 * Math.PI) / 180;
        const bx = Math.cos(bRad);
        const by = Math.sin(bRad);
        this.pushInstance({
          kind: 'muzzle_fire',
          worldPos: { x: muzzleWorld.x + bx * 0.6, y: muzzleWorld.y + by * 0.6 },
          vel: { x: bx * 3.0, y: by * 3.0 },
          rotationRad: bRad,
          delayMs: 11,
          durationMs: 110,
          baseScaleM: 1.8,
          endScaleM: 3.6,
          baseAlpha: 0.9,
          tint: 0xffc766,
          atlasKey: 'vfx.muzzle_cone',
          atlasCols: 8,
          atlasRows: 8,
        });
      }
    }

    // Stage 4: Over-Smoke (shellExitMs = 13ms, warm orange internal scatter, drifts with wind)
    this.pushInstance({
      kind: 'over_smoke',
      worldPos: { x: muzzleWorld.x + fx * 0.9 * scaleMult, y: muzzleWorld.y + fy * 0.9 * scaleMult },
      vel: { x: fx * 1.8 * scaleMult, y: fy * 1.8 * scaleMult },
      rotationRad: aimRad,
      delayMs: 13,
      durationMs: isCannon ? 2600 : 1200,
      baseScaleM: 2.4 * scaleMult,
      endScaleM: 9.2 * scaleMult,
      baseAlpha: isCannon ? 0.56 : 0.34,
      tint: 0xe6cdb0,
      atlasKey: 'vfx.smoke_dense',
      atlasCols: 8,
      atlasRows: 8,
    });

    // Stage 5: Wispy residual barrel smoke + hull surface rust/dust flakes (detached in world space)
    if (isCannon) {
      this.pushInstance({
        kind: 'wispy_smoke',
        worldPos: { x: muzzleWorld.x, y: muzzleWorld.y },
        vel: { x: fx * 0.6, y: fy * 0.6 },
        rotationRad: aimRad,
        delayMs: 110,
        durationMs: 2200,
        baseScaleM: 1.6,
        endScaleM: 6.5,
        baseAlpha: 0.35,
        tint: 0xd8dce0,
        atlasKey: 'vfx.smoke_wispy',
        atlasCols: 8,
        atlasRows: 8,
      });

      for (let i = 0; i < 12; i++) {
        const ang = (i / 12) * Math.PI * 2 + (muzzleWorld.x % 1);
        const spd = 2.0 + (i % 4) * 0.9;
        this.pushInstance({
          kind: 'rust_flake',
          worldPos: { x: muzzleWorld.x - fx * 2.2, y: muzzleWorld.y - fy * 2.2 },
          vel: { x: Math.cos(ang) * spd, y: Math.sin(ang) * spd },
          rotationRad: ang,
          delayMs: 15,
          durationMs: 950,
          baseScaleM: 0.3,
          endScaleM: 0.12,
          baseAlpha: 0.65,
          tint: i % 2 === 0 ? 0x7c3f24 : 0x8a7d65,
          flakeRadiusM: 0.28 + (i % 3) * 0.12,
        });
      }
    }
  }

  /** 世界空间炮弹/迫击炮弹着点爆炸（火焰 + 黑烟 + 冲击扬尘） */
  public spawnDetachedExplosion(worldPos: Vec2, radiusM: number): void {
    const r = Math.max(4, radiusM);
    this.pushInstance({
      kind: 'dust_cloud',
      worldPos: { ...worldPos },
      vel: { x: 0, y: 0 },
      rotationRad: (worldPos.x * 0.13) % (Math.PI * 2),
      delayMs: 0,
      durationMs: 1800,
      baseScaleM: r * 0.6,
      endScaleM: r * 2.1,
      baseAlpha: 0.48,
      tint: 0xc2b297,
      atlasKey: 'vfx.dust_cloud',
      atlasCols: 4,
      atlasRows: 4,
    });
    this.pushInstance({
      kind: 'explosion_fire',
      worldPos: { ...worldPos },
      vel: { x: 0, y: -0.4 },
      rotationRad: 0,
      delayMs: 0,
      durationMs: 680,
      baseScaleM: r * 0.45,
      endScaleM: r * 1.45,
      baseAlpha: 0.95,
      tint: 0xffb347,
      atlasKey: 'vfx.fire_flames',
      atlasCols: 6,
      atlasRows: 6,
    });
    this.pushInstance({
      kind: 'over_smoke',
      worldPos: { ...worldPos },
      vel: { x: 0.5, y: -0.5 },
      rotationRad: (worldPos.y * 0.17) % (Math.PI * 2),
      delayMs: 60,
      durationMs: 3200,
      baseScaleM: r * 0.55,
      endScaleM: r * 2.4,
      baseAlpha: 0.62,
      tint: 0x3b3834,
      atlasKey: 'vfx.smoke_soot',
      atlasCols: 8,
      atlasRows: 8,
    });
  }

  public ingestPlayback(playback: TickPlayback | null, snapshot: WorldSnapshot, elapsedMs: number): void {
    if (!playback) return;
    if (playback.tick !== this.lastPlaybackTick) {
      this.lastPlaybackTick = playback.tick;
      this.spawnedKeys.clear();
    }

    playback.changes.forEach((ch, idx) => {
      if (ch.ms > elapsedMs) return;
      const key = `${playback.tick}:ch:${idx}`;
      if (this.spawnedKeys.has(key)) return;
      if (ch.type === 'destruction') {
        this.spawnedKeys.add(key);
        this.spawnDetachedExplosion(ch.item.pos, ch.item.radiusM);
      }
    });

    if (playback.fireEvents && playback.fireEvents.length > 0) {
      playback.fireEvents.forEach((fev, idx) => {
        if (fev.ms > elapsedMs) return;
        const key = `${playback.tick}:fev:${idx}:${fev.sourceUnitId}:${fev.ms}`;
        if (this.spawnedKeys.has(key)) return;
        const u = snapshot.units.find((x) => x.id === fev.sourceUnitId);
        if (!u || !u.alive) return;
        this.spawnedKeys.add(key);
        const isCannon = Boolean(u.isVehicle || u.role === 'armored_vehicle');
        const tgt = fev.targetUnitId !== undefined
          ? snapshot.units.find((x) => x.id === fev.targetUnitId)
          : undefined;
        const fallbackDeg = tgt
          ? (Math.atan2(tgt.pos.y - u.pos.y, tgt.pos.x - u.pos.x) * 180) / Math.PI
          : u.activity.type === 'fire'
            ? (Math.atan2(u.activity.target.y - u.pos.y, u.activity.target.x - u.pos.x) * 180) / Math.PI
            : (u.facingDeg ?? 0);
        const aimDeg = sampleTurretDegAt(playback.unitCadence?.[u.id], fev.ms, fallbackDeg);
        const aimRad = (aimDeg * Math.PI) / 180;
        const offsetM = isCannon ? 3.8 : 1.0;
        this.spawnDetachedMuzzleBlast(
          { x: u.pos.x + Math.cos(aimRad) * offsetM, y: u.pos.y + Math.sin(aimRad) * offsetM },
          aimRad,
          isCannon,
        );
      });
      return;
    }

    for (const u of snapshot.units) {
      if (!u.alive || u.activity.type !== 'fire') continue;
      const slot = Math.floor(elapsedMs / 3200);
      const key = `${playback.tick}:fire:${u.id}:${slot}`;
      if (this.spawnedKeys.has(key)) continue;
      this.spawnedKeys.add(key);
      const aimRad = Math.atan2(u.activity.target.y - u.pos.y, u.activity.target.x - u.pos.x);
      const isCannon = Boolean(u.isVehicle || u.role === 'armored_vehicle');
      const offsetM = isCannon ? 3.8 : 1.0;
      this.spawnDetachedMuzzleBlast(
        { x: u.pos.x + Math.cos(aimRad) * offsetM, y: u.pos.y + Math.sin(aimRad) * offsetM },
        aimRad,
        isCannon,
      );
    }
  }

  public tick(dtMs: number, windMps: Vec2 = DEFAULT_WIND_MPS): boolean {
    const dtSec = Math.max(0, Math.min(0.1, dtMs / 1000));
    this.flakeG.clear();
    const survivors: WorldSpaceVfxInstance[] = [];

    for (const inst of this.active) {
      inst.ageMs += dtMs;
      const effAge = inst.ageMs - inst.delayMs;
      if (effAge < 0) {
        survivors.push(inst);
        continue;
      }
      if (effAge >= inst.durationMs) {
        if (inst.sprite) this.releaseSprite(inst.sprite);
        continue;
      }
      const p = effAge / inst.durationMs;
      const damp = Math.pow(0.28, dtSec);
      inst.vel.x *= damp;
      inst.vel.y *= damp;
      const windFactor = inst.kind === 'muzzle_fire' || inst.kind === 'explosion_fire' ? 0.15 : 1.0;
      inst.worldPos.x += (inst.vel.x + windMps.x * windFactor) * dtSec;
      inst.worldPos.y += (inst.vel.y + windMps.y * windFactor) * dtSec;

      const curScale = inst.baseScaleM + (inst.endScaleM - inst.baseScaleM) * Math.sqrt(p);
      const alpha = inst.baseAlpha * (p < 0.12 ? p / 0.12 : 1 - (p - 0.12) / 0.88);

      if (inst.kind === 'rust_flake') {
        this.flakeG
          .circle(inst.worldPos.x, inst.worldPos.y, (inst.flakeRadiusM ?? 0.3) * (1 - p * 0.4))
          .fill({ color: inst.tint, alpha: Math.max(0, alpha) });
      } else if (inst.sprite && inst.atlasKey && inst.atlasCols && inst.atlasRows) {
        const frames = getFieldAtlasFrames(inst.atlasKey, inst.atlasCols, inst.atlasRows);
        if (frames.length > 0) {
          const fi = Math.min(frames.length - 1, Math.floor(p * frames.length));
          inst.sprite.texture = frames[fi]!;
          inst.sprite.position.set(inst.worldPos.x, inst.worldPos.y);
          inst.sprite.width = curScale;
          inst.sprite.height = curScale;
          inst.sprite.rotation = inst.rotationRad;
          inst.sprite.tint = inst.tint;
          inst.sprite.alpha = Math.max(0, Math.min(1, alpha));
          inst.sprite.visible = true;
        }
      }
      survivors.push(inst);
    }

    this.active = survivors;
    return this.active.length > 0;
  }

  public destroy(): void {
    for (const inst of this.active) {
      if (inst.sprite) inst.sprite.destroy();
    }
    this.active = [];
    for (const sp of this.freeSprites) sp.destroy();
    this.freeSprites = [];
  }
}
