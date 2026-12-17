// GenTactix V2 frontend · 第一阶段内置模拟沙盒 + 16s 逐秒防剧透走表器

import type { BackendAdapter } from './backendAdapter';
import { computeCommandDelay, distance } from './directives';
import { buildMockIField, buildMockUnitDetail } from './mockDetailFactory';
import { advanceUnitStep, applyDetonationEvent, applyUnitCommandAtMs, cloneUnit, cloneWave } from './mockStepHelpers';
import {
  DIRECT_COMMAND_RADIUS_M,
  HQ_UNIT_ID,
  PRESET_CHARGE,
  PRESET_ENEMY_CHARGE,
  RADIO_RADIUS_M,
  VISION_RADIUS_M,
  presetGroundObjects,
  presetTerrain,
  presetUnits,
  presetWaves,
} from './scenario';
import { StepCache } from './stepCache';
import { absMsToSlot, categoryForCommand, obfuscateIssue, slotToAbsMs } from './timeMachine';
import type {
  CommandDelayInfo,
  CommandOutcomeJson,
  DirectiveIssueReceipt,
  DiscreteChange,
  GroundObject,
  IFieldTriplet,
  InitialWorld,
  IssueQueueReceipt,
  IssueQueueRequest,
  IssueWaveRequest,
  PlaybackLogEntry,
  ScheduledStepEvent,
  SmokeCloud,
  Team,
  TerrainDestruction,
  TerrainModel,
  TickPlayback,
  UnitDetailView,
  UnitKeyframe,
  UnitState,
  Vec2,
  WaveDirective,
  WorldSnapshot,
} from './types';
import { TICK_MS, TICK_SECONDS } from './types';

export class LocalMockSandboxAdapter implements BackendAdapter {
  readonly kind = 'local-mock' as const;

  private tick = 0;
  private units: UnitState[];
  private groundObjects: GroundObject[];
  private destruction: TerrainDestruction[] = [];
  private smoke: SmokeCloud[] = [];
  private waves: WaveDirective[];
  private terrain: TerrainModel;
  private stepCache = new StepCache();
  private waveSeq = 3;
  private eventSeq = 1;
  private night = false;

  constructor() {
    this.units = presetUnits();
    this.groundObjects = presetGroundObjects();
    this.waves = presetWaves();
    this.terrain = presetTerrain();

    this.stepCache.schedule(0, {
      eventId: PRESET_CHARGE.eventId,
      team: 'red',
      sourceTick: 0,
      targetTick: PRESET_CHARGE.targetTick,
      secInTick: Math.ceil(PRESET_CHARGE.exactMs / 1000),
      exactMs: PRESET_CHARGE.exactMs,
      kind: 'detonation',
      targetPos: { ...PRESET_CHARGE.pos },
      payload: { type: 'detonation', radiusM: PRESET_CHARGE.radiusM, label: '定时炸药起爆（#0 预埋）' },
    });

    this.stepCache.schedule(0, {
      eventId: PRESET_ENEMY_CHARGE.eventId,
      team: 'blue',
      sourceTick: 0,
      targetTick: PRESET_ENEMY_CHARGE.targetTick,
      secInTick: Math.ceil(PRESET_ENEMY_CHARGE.exactMs / 1000),
      exactMs: PRESET_ENEMY_CHARGE.exactMs,
      kind: 'detonation',
      targetPos: { ...PRESET_ENEMY_CHARGE.pos },
      payload: { type: 'detonation', radiusM: PRESET_ENEMY_CHARGE.radiusM, label: '敌方定时炸药（迷雾隔离）' },
    });

    for (const w of this.waves) {
      this.stepCache.schedule(0, {
        eventId: `wave-ev-${w.id}`,
        team: 'red',
        sourceTick: 0,
        targetTick: w.effectiveTick,
        secInTick: Math.ceil(w.effectiveExactMs / 1000),
        exactMs: w.effectiveExactMs,
        kind: 'g_field_wave',
        payload: { type: 'g_field_wave', waveId: w.id, label: w.title },
      });
    }
  }

  getCurrentTick(): number {
    return this.tick;
  }

  private isVisibleTo(unit: UnitState, observer: Team): boolean {
    if (unit.team === observer || observer === 'neutral') return true;
    const friendlies = this.units.filter((u) => u.team === observer && u.alive);
    return friendlies.some((f) => distance(f.pos, unit.pos) <= VISION_RADIUS_M);
  }

  private snapshotFor(observer: Team, elapsedMs = 0): WorldSnapshot {
    return {
      tick: this.tick,
      elapsedMs,
      observer,
      units: this.units.filter((u) => this.isVisibleTo(u, observer)).map(cloneUnit),
      groundObjects: this.groundObjects.map((g) => ({ ...g, pos: { ...g.pos } })),
      destruction: this.destruction.map((d) => ({
        ...d,
        pos: { ...d.pos },
        points: d.points?.map((p) => ({ ...p })),
      })),
      smoke: this.smoke.map((s) => ({ ...s, pos: { ...s.pos } })),
      night: this.night,
    };
  }

  async loadInitial(observer: Team): Promise<InitialWorld> {
    return {
      snapshot: this.snapshotFor(observer, 0),
      waves: this.waves.map(cloneWave),
      hqUnitId: HQ_UNIT_ID,
      directCommandRadiusM: DIRECT_COMMAND_RADIUS_M,
      radioRadiusM: RADIO_RADIUS_M,
      terrain: this.terrain,
    };
  }

  async getSnapshot(observer: Team): Promise<WorldSnapshot> {
    return this.snapshotFor(observer, 0);
  }

  previewCommandDelay(unitId: number): CommandDelayInfo | undefined {
    const hq = this.units.find((u) => u.id === HQ_UNIT_ID);
    const unit = this.units.find((u) => u.id === unitId);
    if (!unit) return undefined;
    return computeCommandDelay(hq, unit, DIRECT_COMMAND_RADIUS_M);
  }

  async issueQueue(request: IssueQueueRequest): Promise<IssueQueueReceipt> {
    const issueTick = this.tick;
    const hq = this.units.find((u) => u.id === HQ_UNIT_ID);
    const receipts: DirectiveIssueReceipt[] = [];

    for (const dir of request.directives) {
      const unit = this.units.find((u) => u.id === dir.unitId);
      if (!unit) throw new Error(`未找到单位 #${dir.unitId}`);
      if (dir.atoms.length === 0) throw new Error(`纸条 ${dir.directiveId} 原子指令为空`);

      const delay = computeCommandDelay(hq, unit, DIRECT_COMMAND_RADIUS_M);
      const firstAtom = dir.atoms[0]!;
      const cat = categoryForCommand(firstAtom.command);
      const obf = obfuscateIssue(issueTick, unit.name, cat, 0);
      const anchorAbsMs = slotToAbsMs(obf.anchorTick + delay.delayTicks, obf.anchorExactMs);

      const eventIds: string[] = [];
      let firstTick = obf.anchorTick + delay.delayTicks;
      let firstExactMs = obf.anchorExactMs;
      let endTick = firstTick;
      let endExactMs = firstExactMs;

      dir.atoms.forEach((atom, idx) => {
        const slot = absMsToSlot(anchorAbsMs + Math.round(atom.offsetSec * 1000));
        if (idx === 0) {
          firstTick = slot.tick;
          firstExactMs = slot.exactMs;
        }
        if (idx === dir.atoms.length - 1) {
          endTick = slot.tick;
          endExactMs = slot.exactMs;
        }
        const evId = `cmd-${issueTick}-${this.eventSeq++}`;
        eventIds.push(evId);
        this.stepCache.schedule(issueTick, {
          eventId: evId,
          team: unit.team,
          sourceTick: issueTick,
          targetTick: slot.tick,
          secInTick: slot.secInTick,
          exactMs: slot.exactMs,
          kind: atom.isStop ? 'macro_stop' : 'task_command',
          subjectUnitId: unit.id,
          payload: atom.isStop
            ? { type: 'macro_stop', directiveId: dir.directiveId, command: atom.command, label: `${unit.name} · ${atom.label}` }
            : { type: 'task_command', directiveId: dir.directiveId, command: atom.command, label: `${unit.name} · ${atom.label}` },
        });
      });

      receipts.push({
        directiveId: dir.directiveId,
        unitId: unit.id,
        category: cat,
        lutSlot: obf.slot,
        anchorTick: obf.anchorTick,
        anchorExactMs: obf.anchorExactMs,
        remote: delay.remote,
        delayTicks: delay.delayTicks,
        firstTick,
        firstExactMs,
        endTick,
        endExactMs,
        eventIds,
      });
    }

    return { issueTick, receipts };
  }

  async issueWave(request: IssueWaveRequest): Promise<WaveDirective> {
    const hq = this.units.find((u) => u.id === HQ_UNIT_ID);
    const id = `wave-${this.waveSeq++}`;
    const obf = obfuscateIssue(this.tick, request.title || id, 'shell', 0);
    const focus: Vec2 =
      request.geometry.barrages[0]?.type === 'circle'
        ? request.geometry.barrages[0].center
        : request.geometry.barrages[0]?.type === 'polygon' && request.geometry.barrages[0].points[0]
          ? request.geometry.barrages[0].points[0]
          : request.geometry.assaultArrows[0]?.[0] ?? (hq ? hq.pos : { x: 200, y: 200 });
    const dist = hq ? distance(hq.pos, focus) : 0;
    const remote = dist > DIRECT_COMMAND_RADIUS_M;
    const delayTicks = remote ? Math.max(1, Math.ceil((dist - DIRECT_COMMAND_RADIUS_M) / 100)) : 0;
    const effectiveTick = obf.anchorTick + delayTicks;

    const wave: WaveDirective = {
      id,
      title: request.title.trim() || `排波次 #${this.waveSeq - 1}`,
      issuer: '排长指挥',
      createdTick: this.tick,
      effectiveTick,
      effectiveExactMs: obf.anchorExactMs,
      remote,
      delayTicks,
      effective: false,
      geometry: {
        barrages: request.geometry.barrages.map((b) =>
          b.type === 'circle'
            ? { type: 'circle', center: { ...b.center }, radiusM: b.radiusM }
            : { type: 'polygon', points: b.points.map((p) => ({ ...p })) },
        ),
        assaultArrows: request.geometry.assaultArrows.map((a) => a.map((p) => ({ ...p }))),
        aos: request.geometry.aos.map((ao) => ({ min: { ...ao.min }, max: { ...ao.max } })),
      },
    };

    this.waves.push(wave);
    this.stepCache.schedule(this.tick, {
      eventId: `wave-ev-${id}`,
      team: 'red',
      sourceTick: this.tick,
      targetTick: effectiveTick,
      secInTick: Math.ceil(obf.anchorExactMs / 1000),
      exactMs: obf.anchorExactMs,
      kind: 'g_field_wave',
      targetPos: { ...focus },
      payload: { type: 'g_field_wave', waveId: id, label: wave.title },
    });

    return cloneWave(wave);
  }

  async advanceTick(observer: Team): Promise<TickPlayback> {
    const nextTick = this.tick + 1;
    this.tick = nextTick;
    const baseline = this.snapshotFor(observer, 0);

    const keyframes: Record<number, UnitKeyframe[]> = {};
    for (const u of this.units) {
      keyframes[u.id] = [{ ms: 0, pos: { ...u.pos }, workProgress: u.workProgress }];
    }

    const changes: DiscreteChange[] = [];
    const log: PlaybackLogEntry[] = [];
    const shakeAtMs: number[] = [];
    const completedDirectiveIds: string[] = [];
    const effectiveWaveIds: string[] = [];

    const simPos = new Map<number, Vec2>();
    const lastMs = new Map<number, number>();
    const moveSpeed = new Map<number, number>();
    for (const u of this.units) {
      simPos.set(u.id, { ...u.pos });
      lastMs.set(u.id, 0);
      moveSpeed.set(u.id, 2.5);
    }

    const allocSeq = () => this.eventSeq++;
    const due = this.stepCache.drainDue(nextTick);

    for (const ev of due) {
      for (const u of this.units) advanceUnitStep(u, ev.exactMs, simPos, lastMs, moveSpeed, keyframes, changes);

      if (ev.payload.type === 'detonation') {
        applyDetonationEvent({
          nextTick,
          exactMs: ev.exactMs,
          pos: ev.targetPos ?? { x: 320, y: 240 },
          radiusM: ev.payload.radiusM,
          label: ev.payload.label,
          allocSeq,
          units: this.units,
          destruction: this.destruction,
          groundObjects: this.groundObjects,
          changes,
          shakeAtMs,
          log,
        });
      } else if (ev.payload.type === 'task_command' || ev.payload.type === 'macro_stop') {
        const cmd = ev.payload.command;
        const u = this.units.find((x) => x.id === cmd.unit_id);
        if (u && u.alive) {
          applyUnitCommandAtMs({ u, cmd, ms: ev.exactMs, tick: nextTick, allocSeq, units: this.units, smoke: this.smoke, destruction: this.destruction, moveSpeed, changes });
        }
        if (ev.payload.type === 'macro_stop') completedDirectiveIds.push(ev.payload.directiveId);
        log.push({ ms: ev.exactMs, text: `[${(ev.exactMs / 1000).toFixed(1)}s] ${ev.payload.label}`, kind: ev.kind });
      } else if (ev.payload.type === 'g_field_wave') {
        const waveId = ev.payload.waveId;
        const w = this.waves.find((x) => x.id === waveId);
        if (w) {
          w.effective = true;
          effectiveWaveIds.push(w.id);
          const b0 = w.geometry.barrages[0];
          const hitPos = b0?.type === 'circle' ? b0.center : b0?.type === 'polygon' ? b0.points[0] : undefined;
          if (hitPos) {
            const crater: TerrainDestruction = {
              id: `wave-crater-${w.id}`,
              kind: 'scorch',
              pos: { ...hitPos },
              radiusM: b0?.type === 'circle' ? Math.min(28, b0.radiusM * 0.55) : 22,
              createdTick: nextTick,
            };
            this.destruction.push(crater);
            changes.push({ ms: ev.exactMs, type: 'destruction', item: crater });
            shakeAtMs.push(ev.exactMs);
          }
          log.push({ ms: ev.exactMs, text: `[${(ev.exactMs / 1000).toFixed(1)}s] G场生效：${w.title}`, kind: 'g_field_wave' });
        }
      }
    }

    const checkpoints = [4000, 8000, 12000, TICK_MS];
    for (const cp of checkpoints) {
      for (const u of this.units) {
        if ((lastMs.get(u.id) ?? 0) < cp) advanceUnitStep(u, cp, simPos, lastMs, moveSpeed, keyframes, changes);
      }
      for (const u of this.units) {
        if (!u.alive || u.discipline === 'hold_fire' || u.ammo <= 0) continue;
        const enemies = this.units.filter((e) => e.alive && e.team !== u.team && distance(u.pos, e.pos) <= 180);
        if (enemies.length > 0 && cp === 12000) {
          const target = enemies[0]!;
          const spent = Math.min(u.ammo, 12);
          u.ammo -= spent;
          changes.push({ ms: cp, type: 'unit', unitId: u.id, field: 'ammo', value: u.ammo });
          target.suppression = Math.min(100, target.suppression + 15);
          changes.push({ ms: cp, type: 'unit', unitId: target.id, field: 'suppression', value: target.suppression });
          log.push({ ms: cp, text: `[${(cp / 1000).toFixed(0)}s] ${u.name} 向 ${target.name} 短点射 (-${spent} 发)`, kind: 'fire' });
        }
      }
    }

    return {
      tick: nextTick,
      observer,
      baseline,
      keyframes,
      changes,
      log,
      shakeAtMs,
      completedDirectiveIds,
      effectiveWaveIds,
      final: this.snapshotFor(observer, TICK_MS),
    };
  }

  async fastForwardTo(targetTick: number, observer: Team): Promise<TickPlayback[]> {
    const out: TickPlayback[] = [];
    const goal = Math.max(this.tick, Math.floor(targetTick));
    while (this.tick < goal) {
      out.push(await this.advanceTick(observer));
    }
    return out;
  }

  async lookahead(targetTick: number, observer: Team): Promise<ScheduledStepEvent[]> {
    return this.stepCache.lookahead(targetTick, observer);
  }

  async listScheduled(observer: Team): Promise<ScheduledStepEvent[]> {
    return this.stepCache.listForTeam(observer);
  }

  async checkHealth(): Promise<{ ok: boolean; version?: string; cell_m?: number; tick_s?: number }> {
    return { ok: true, version: '2.0.0-mock', cell_m: 8.0, tick_s: TICK_SECONDS };
  }

  async getUnitDetail(unitId: number, _observer: Team): Promise<UnitDetailView | undefined> {
    const u = this.units.find((x) => x.id === unitId);
    return u ? buildMockUnitDetail(u) : undefined;
  }

  async getIField(observer: Team): Promise<IFieldTriplet | undefined> {
    return buildMockIField(observer, this.terrain, this.units, this.destruction);
  }

  async submitRawCommand(cmd: Record<string, unknown>): Promise<CommandOutcomeJson> {
    const unitId = Number(cmd['unit_id'] ?? 0);
    const targetUnit = this.units.find((u) => u.id === unitId);
    if (cmd['kind'] === 'set_night' && typeof cmd['night'] === 'boolean') {
      this.night = cmd['night'];
      return { accepted: true, code: 'MOCK_NIGHT', detail: `night=${this.night}` };
    }
    if (cmd['kind'] === 'set_fire_discipline' && targetUnit) {
      targetUnit.discipline = String(cmd['discipline'] ?? 'return_fire') as UnitState['discipline'];
      return { accepted: true, code: 'MOCK_DISC', detail: 'updated discipline' };
    }
    return { accepted: true, code: 'MOCK_OK', detail: String(cmd['kind'] ?? 'ok') };
  }
}

export { TICK_SECONDS };
