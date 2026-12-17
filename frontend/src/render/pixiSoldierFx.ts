// GenTactix V2 frontend · 单兵手持道具绘制 + 世界空间落地脚印与解绑枪口焰/枪烟（1:1 对齐试验场 & SPEC §7.4）

import { Container, Graphics, Sprite } from 'pixi.js';
import { getFieldAtlasFrames } from '../art/fieldHdAssets';
import type { TickPlayback } from '../engine/types';

export interface SoldierFootprint {
  x: number;
  y: number;
  rad: number;
  spawnTick: number;
  spawnMs: number;
}

export interface DetachedMuzzleBlast {
  key: string;
  x: number;
  y: number;
  rad: number;
  spawnTick: number;
  spawnMs: number;
  durMs: number;
  scale: number;
}

/** Z4 非武器手持道具矢量绘制（1:1 复刻 soldier_lab.js：望远镜 / 德军饭盒勺 / 红十字急救包）。 */
export function drawSoldierHandheldProp(g: Graphics, propKey: string): boolean {
  g.clear();
  if (propKey === 'prop_binoculars') {
    g.rect(-5, -8, 12, 6).fill(0x34393c).stroke({ color: 0x24292e, width: 1.6, alpha: 0.78 });
    g.rect(-5, 2, 12, 6).fill(0x34393c).stroke({ color: 0x24292e, width: 1.6, alpha: 0.78 });
    g.rect(6, -7.2, 1.8, 4.4).fill(0x7698aa);
    g.rect(6, 2.8, 1.8, 4.4).fill(0x7698aa);
    return true;
  }
  if (propKey === 'prop_messkit') {
    g.roundRect(-7, -9, 14, 18, 5).fill(0x626d5c).stroke({ color: 0x24292e, width: 1.6, alpha: 0.78 });
    g.roundRect(-4.5, -6.5, 9, 13, 3).fill(0xc9b88e);
    g.moveTo(0, 2).lineTo(10, 9).stroke({ color: 0xbcc4c8, width: 1.8 });
    return true;
  }
  if (propKey === 'prop_medkit') {
    g.roundRect(-6, -8, 12, 16, 2).fill(0xd8d4c5).stroke({ color: 0x24292e, width: 1.6, alpha: 0.78 });
    g.rect(-1.5, -4.5, 3, 9).fill(0xb53c34);
    g.rect(-4.5, -1.5, 9, 3).fill(0xb53c34);
    return true;
  }
  return false;
}

/** 单兵世界空间特效池：下层严格锚定世界地面的脚步鞋印 + 上层完全解绑人物的枪口焰与飘散枪烟。 */
export class SoldierWorldFxPool {
  public readonly groundLayer = new Container();
  public readonly blastLayer = new Container();

  private readonly footprintGfx = new Graphics();
  private readonly blastGfx = new Graphics();
  private readonly flashSprites: Sprite[] = [];
  private readonly footprints: SoldierFootprint[] = [];
  private readonly blasts: DetachedMuzzleBlast[] = [];
  private readonly seenBlastKeys = new Set<string>();
  private lastTick = -1;
  private lastElapsedMs = -1;

  constructor() {
    this.groundLayer.addChild(this.footprintGfx);
    this.blastLayer.addChild(this.blastGfx);
    for (let i = 0; i < 16; i++) {
      const sp = new Sprite();
      sp.anchor.set(0.5, 1);
      sp.visible = false;
      this.flashSprites.push(sp);
      this.blastLayer.addChild(sp);
    }
  }

  public beginFrame(tick: number, elapsedMs: number): void {
    // Rewind or jump to a different tick clears ephemeral marks cleanly
    if (tick < this.lastTick || (tick === this.lastTick && elapsedMs + 400 < this.lastElapsedMs)) {
      this.clear();
    }
    this.lastTick = tick;
    this.lastElapsedMs = elapsedMs;
  }

  public addFootprint(x: number, y: number, rad: number, tick: number, elapsedMs: number): void {
    this.footprints.push({ x, y, rad, spawnTick: tick, spawnMs: elapsedMs });
    if (this.footprints.length > 96) this.footprints.shift();
  }

  public maybeSpawnMuzzleBlast(
    soldierId: number,
    squadId: number,
    posX: number,
    posY: number,
    aimRad: number,
    isProne: boolean,
    isHeavy: boolean,
    isFaust: boolean,
    playback: TickPlayback | null,
    elapsedMs: number,
  ): void {
    const fireEvents = playback?.fireEvents;
    if (!fireEvents || fireEvents.length === 0) return;
    const tick = playback.tick;
    for (let i = 0; i < fireEvents.length; i++) {
      const ev = fireEvents[i]!;
      if (ev.sourceUnitId !== squadId) continue;
      const age = elapsedMs - ev.ms;
      if (age < 0 || age > 420) continue;
      const key = `${tick}:${soldierId}:${ev.ms}:${i}`;
      if (this.seenBlastKeys.has(key)) continue;
      this.seenBlastKeys.add(key);
      const muzzleDistM = isProne ? 1.24 : 1.04;
      const sideOffM = 0.095;
      const ca = Math.cos(aimRad);
      const sa = Math.sin(aimRad);
      this.blasts.push({
        key,
        x: posX + ca * muzzleDistM - sa * sideOffM,
        y: posY + sa * muzzleDistM + ca * sideOffM,
        rad: aimRad,
        spawnTick: tick,
        spawnMs: ev.ms,
        durMs: isHeavy ? 420 : 320,
        scale: isHeavy ? 1.15 : isFaust ? 1.55 : 0.85,
      });
      if (this.blasts.length > 32) this.blasts.shift();
    }
  }

  public render(tick: number, elapsedMs: number): void {
    const nowAbsMs = tick * 16_000 + elapsedMs;

    // 1. World-locked ground footprints (18s smooth fade)
    this.footprintGfx.clear();
    let writeIdx = 0;
    for (let i = 0; i < this.footprints.length; i++) {
      const fp = this.footprints[i]!;
      const ageSec = (nowAbsMs - (fp.spawnTick * 16_000 + fp.spawnMs)) / 1000;
      if (ageSec < 0 || ageSec > 18) continue;
      this.footprints[writeIdx++] = fp;
      const fade = Math.max(0, 1 - ageSec / 18);
      const alpha = 0.24 * fade;
      if (alpha <= 0.008) continue;
      const c = Math.cos(fp.rad);
      const s = Math.sin(fp.rad);
      const rx = 0.14;
      const ry = 0.06;
      this.footprintGfx
        .poly([
          fp.x + c * rx, fp.y + s * rx,
          fp.x - s * ry, fp.y + c * ry,
          fp.x - c * rx, fp.y - s * rx,
          fp.x + s * ry, fp.y - c * ry,
        ])
        .fill({ color: 0x1c1914, alpha });
    }
    this.footprints.length = writeIdx;

    // 2. Detached world-space muzzle flashes & drifting gunsmoke
    this.blastGfx.clear();
    for (const sp of this.flashSprites) sp.visible = false;
    const coneFrames = getFieldAtlasFrames('vfx.muzzle_cone', 8, 8);
    let bWrite = 0;
    let spriteIdx = 0;
    for (let i = 0; i < this.blasts.length; i++) {
      const bl = this.blasts[i]!;
      const ageMs = nowAbsMs - (bl.spawnTick * 16_000 + bl.spawnMs);
      if (ageMs < 0 || ageMs >= bl.durMs) continue;
      this.blasts[bWrite++] = bl;
      const t = ageMs / bl.durMs;
      const driftX = bl.x + 0.45 * (ageMs / 1000);
      const driftY = bl.y;

      if (ageMs < 46 && spriteIdx < this.flashSprites.length) {
        const ft = ageMs / 46;
        const fa = Math.pow(Math.max(0, 1 - ft), 1.35) * 0.92;
        if (coneFrames.length > 0) {
          const sp = this.flashSprites[spriteIdx++]!;
          const fi = Math.min(coneFrames.length - 1, Math.floor(ft * 6));
          sp.texture = coneFrames[fi]!;
          sp.position.set(bl.x, bl.y);
          sp.rotation = bl.rad + Math.PI / 2;
          sp.width = 0.42 * bl.scale;
          sp.height = 0.88 * bl.scale;
          sp.alpha = fa;
          sp.visible = true;
        } else {
          this.blastGfx
            .circle(bl.x, bl.y, 0.22 * bl.scale * (1 - ft * 0.4))
            .fill({ color: 0xffd57a, alpha: fa });
        }
      }

      const smokeA = Math.sin(Math.min(1, t * 2.2) * Math.PI * 0.5) * Math.pow(1 - t, 1.35) * 0.36;
      if (smokeA > 0.01) {
        const radM = (0.1 + 0.38 * Math.sqrt(t)) * bl.scale;
        this.blastGfx.circle(driftX, driftY, radM).fill({ color: 0xdad7ca, alpha: smokeA });
      }
    }
    this.blasts.length = bWrite;
  }

  public clear(): void {
    this.footprints.length = 0;
    this.blasts.length = 0;
    this.seenBlastKeys.clear();
    this.footprintGfx.clear();
    this.blastGfx.clear();
    for (const sp of this.flashSprites) sp.visible = false;
  }
}
