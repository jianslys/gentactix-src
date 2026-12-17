// GenTactix V2 frontend · 第二阶段真实后端适配器（全功能对齐 Phase B1~B4 HTTP 契约）
// 连真后端时：原子指令直发 POST /api/command，由 Rust 核心唯一计算双哈希混淆、远程偏移与欧拉弹道场。

import type { TacticalPlanState } from '../drawing/cadTypes';
import type { BackendAdapter } from './backendAdapter';
import { computeCommandDelay } from './directives';
import {
  buildCommanderWaveZones,
  mapCableLinks,
  mapMissionStatus,
  mapObjectives,
  mapObservedSmoke,
  mapObservedSoldiers,
  mapObservedUnits,
  mapScenarioMeta,
  mapScheduledQueue,
  mapTerrainDestructions,
  mapVisibleInstances,
  normalizeCommandForRust,
  type RawObservedState,
} from './httpDtoMappers';
import {
  getDecreesHttp,
  putDecreesHttp,
  settleConfrontationHttp,
  upsertFieldSlipHttp,
} from './httpPaperworkApi';
import { actAuxCommandHttp, signTacticalWaveHttp, syncTacticalPlanHttp } from './httpTacticalPlanApi';
import { convertBackendPlayback } from './playback';
import { parseTerrainBinary, terrainBinaryToModel } from './terrainBinary';
import {
  TICK_MS,
  TICK_SECONDS,
  type BackendConfrontationRequest,
  type BackendConfrontationSettlement,
  type BackendDecreeDocument,
  type BackendDecreesPayload,
  type BackendFieldSlip,
  type BackendTimeMachinePayload,
  type CommandDelayInfo,
  type CommandOutcomeJson,
  type GFieldSnapshot,
  type IFieldTriplet,
  type InitialWorld,
  type IssueQueueReceipt,
  type IssueQueueRequest,
  type IssueWaveRequest,
  type LFieldSnapshot,
  type ScheduledStepEvent,
  type Team,
  type TerrainModel,
  type TickPlayback,
  type UnitDetailView,
  type UnitState,
  type WaveDirective,
  type WorldLoadReceipt,
  type WorldSnapshot,
} from './types';

export interface HttpEngineAdapterOptions {
  baseUrl: string;
}

export class HttpEngineAdapter implements BackendAdapter {
  readonly kind = 'http' as const;
  private readonly baseUrl: string;
  private cachedTick = 0;
  private cachedHqId = 1;
  private cachedUnits: UnitState[] = [];
  private cachedSnapshot: WorldSnapshot | null = null;
  private cachedScheduled: ScheduledStepEvent[] = [];
  private waveSeq = 100;

  constructor(options: HttpEngineAdapterOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await fetch(`${this.baseUrl}${path}`, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${path}: ${await res.text()}`);
    }
    return (await res.json()) as T;
  }

  private async requestBinary(path: string): Promise<ArrayBuffer> {
    const res = await fetch(`${this.baseUrl}${path}`);
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${path}: ${await res.text()}`);
    }
    return res.arrayBuffer();
  }

  getCurrentTick(): number {
    return this.cachedTick;
  }

  async checkHealth(): Promise<{ ok: boolean; version?: string; cell_m?: number; tick_s?: number }> {
    try {
      const h = await this.requestJson<{ status: string; version?: string; cell_m?: number; tick_s?: number }>('/health');
      return { ok: h.status === 'ok', version: h.version, cell_m: h.cell_m, tick_s: h.tick_s };
    } catch {
      return { ok: false };
    }
  }

  async loadInitial(observer: Team): Promise<InitialWorld> {
    const [snapshot, binBuf] = await Promise.all([
      this.getSnapshot(observer),
      this.requestBinary('/api/terrain.bin').catch(() => null),
    ]);
    const terrain: TerrainModel = binBuf
      ? terrainBinaryToModel(parseTerrainBinary(binBuf))
      : { widthM: 512, heightM: 512, hills: [], patches: [], river: [], roads: [] };
    const hq = snapshot.units.find((u) => u.role === 'platoon_hq' && u.team === observer) ?? snapshot.units[0];
    this.cachedHqId = hq?.id ?? 1;
    return {
      snapshot,
      waves: [],
      hqUnitId: this.cachedHqId,
      directCommandRadiusM: 140,
      radioRadiusM: 600,
      terrain,
    };
  }

  async getSnapshot(observer: Team): Promise<WorldSnapshot> {
    const raw = await this.requestJson<RawObservedState>(`/api/state?team=${observer}`);
    this.cachedTick = raw.tick ?? this.cachedTick;

    const units = mapObservedUnits(raw.units);
    const soldiers = mapObservedSoldiers(raw.soldiers);
    const cableLinks = mapCableLinks(raw.cable_links);
    const { groundObjects, destruction: instDestr } = mapVisibleInstances(raw.visible_instances, this.cachedTick);
    const destruction = [...instDestr, ...mapTerrainDestructions(raw.terrain_destructions)];
    const smoke = mapObservedSmoke(raw.smoke, this.cachedTick);
    const objectives = mapObjectives(raw.objectives, raw.objective_states);
    const missionStatus = mapMissionStatus(raw.mission_status);
    const scenarioMeta = mapScenarioMeta(raw.scenario_meta);
    this.cachedScheduled = mapScheduledQueue(raw.step_cache_queue, observer);

    this.cachedUnits = units;
    const snap: WorldSnapshot = {
      tick: this.cachedTick,
      elapsedMs: 0,
      observer,
      units,
      soldiers,
      cableLinks,
      groundObjects,
      destruction,
      smoke,
      objectives,
      missionStatus,
      scenarioMeta,
      authoritativeSha256: raw.authoritative_sha256,
      night: false,
    };
    this.cachedSnapshot = snap;
    return snap;
  }

  previewCommandDelay(unitId: number): CommandDelayInfo | undefined {
    const hq = this.cachedUnits.find((u) => u.id === this.cachedHqId);
    const target = this.cachedUnits.find((u) => u.id === unitId);
    if (!hq || !target) return undefined;
    return computeCommandDelay(hq, target, 140);
  }

  async submitRawCommand(cmd: Record<string, unknown>, cmdSecInTick = 1): Promise<CommandOutcomeJson> {
    return this.requestJson<CommandOutcomeJson>('/api/command', {
      method: 'POST',
      body: JSON.stringify({ ...cmd, cmd_sec_in_tick: cmdSecInTick }),
    });
  }

  async issueQueue(request: IssueQueueRequest): Promise<IssueQueueReceipt> {
    const receipts: IssueQueueReceipt['receipts'] = [];
    for (const dir of request.directives) {
      const eventIds: string[] = [];
      let firstTick = this.cachedTick + 1;
      let endTick = this.cachedTick + 1;
      let delayTicks = 0;
      let remote = false;

      for (const atom of dir.atoms) {
        const secInTick = Math.max(1, Math.min(TICK_SECONDS, Math.floor((atom.offsetSec % TICK_SECONDS) + 1)));
        const out = await this.submitRawCommand(normalizeCommandForRust(atom.command), secInTick);
        if (out.ticket_id !== undefined) eventIds.push(String(out.ticket_id));
        if (out.deferred_until_tick !== undefined) {
          if (eventIds.length <= 1) firstTick = out.deferred_until_tick;
          endTick = Math.max(endTick, out.deferred_until_tick);
        }
        if (out.remote_delay_ticks && out.remote_delay_ticks > 0) {
          remote = true;
          delayTicks = Math.max(delayTicks, out.remote_delay_ticks);
        }
      }
      receipts.push({
        directiveId: dir.directiveId,
        unitId: dir.unitId,
        category: 'command',
        lutSlot: 0,
        anchorTick: firstTick,
        anchorExactMs: 1000,
        remote,
        delayTicks,
        firstTick,
        firstExactMs: 1000,
        endTick,
        endExactMs: 16000,
        eventIds,
      });
    }
    return { issueTick: this.cachedTick, receipts };
  }

  async issueWave(request: IssueWaveRequest): Promise<WaveDirective> {
    const zones = buildCommanderWaveZones(request);
    const out = await this.submitRawCommand({
      kind: 'issue_commander_wave',
      team: 'red',
      hq_unit_id: this.cachedHqId,
      delay_ticks: 1,
      zones,
    });
    const effTick = out.deferred_until_tick ?? this.cachedTick + 2;
    return {
      id: `wave-http-${this.waveSeq++}`,
      title: request.title,
      issuer: '指挥员(真后端)',
      createdTick: this.cachedTick,
      effectiveTick: effTick,
      effectiveExactMs: 4200,
      remote: (out.remote_delay_ticks ?? 0) > 0,
      delayTicks: out.remote_delay_ticks ?? 1,
      geometry: request.geometry,
      effective: effTick <= this.cachedTick,
    };
  }

  async advanceTick(observer: Team): Promise<TickPlayback> {
    const prevSnap =
      this.cachedSnapshot ??
      (await this.getSnapshot(observer).catch(() => ({
        tick: this.cachedTick,
        elapsedMs: 0,
        observer,
        units: this.cachedUnits,
        groundObjects: [],
        destruction: [],
        smoke: [],
        night: false,
      })));

    const stepRes = await this.requestJson<{
      tick?: number;
      steps?: Array<{ playback?: BackendTimeMachinePayload }>;
    }>('/api/clock/step', {
      method: 'POST',
      body: JSON.stringify({ ticks: 1, observer_team: observer }),
    });
    this.cachedTick = stepRes.tick ?? this.cachedTick + 1;
    const finalSnap = await this.getSnapshot(observer);
    const payload = stepRes.steps?.[0]?.playback;
    if (payload) {
      return convertBackendPlayback(prevSnap, finalSnap, payload, observer);
    }
    return {
      tick: this.cachedTick,
      observer,
      baseline: prevSnap,
      keyframes: {},
      changes: [],
      log: [],
      shakeAtMs: [],
      completedDirectiveIds: [],
      effectiveWaveIds: [],
      final: { ...finalSnap, elapsedMs: TICK_MS },
    };
  }

  async fastForwardTo(targetTick: number, observer: Team): Promise<TickPlayback[]> {
    const out: TickPlayback[] = [];
    const goal = Math.max(this.cachedTick, Math.floor(targetTick));
    while (this.cachedTick < goal) {
      out.push(await this.advanceTick(observer));
    }
    return out;
  }

  async lookahead(targetTick: number, observer: Team): Promise<ScheduledStepEvent[]> {
    if (this.cachedSnapshot === null) {
      await this.getSnapshot(observer).catch(() => null);
    }
    return this.cachedScheduled.filter((e) => e.targetTick === targetTick);
  }

  async listScheduled(observer: Team): Promise<ScheduledStepEvent[]> {
    if (this.cachedSnapshot === null) {
      await this.getSnapshot(observer).catch(() => null);
    }
    return [...this.cachedScheduled];
  }

  async getUnitDetail(unitId: number, observer: Team): Promise<UnitDetailView | undefined> {
    try {
      return await this.requestJson<UnitDetailView>(`/api/units/${unitId}?team=${observer}`);
    } catch {
      return undefined;
    }
  }

  async getIField(observer: Team): Promise<IFieldTriplet | undefined> {
    try {
      return await this.requestJson<IFieldTriplet>(`/api/fields/i?team=${observer}`);
    } catch {
      return undefined;
    }
  }

  async getGField(observer: Team): Promise<GFieldSnapshot | undefined> {
    try {
      return await this.requestJson<GFieldSnapshot>(`/api/fields/g?team=${observer}`);
    } catch {
      return undefined;
    }
  }

  async getLField(observer: Team): Promise<LFieldSnapshot | undefined> {
    try {
      return await this.requestJson<LFieldSnapshot>(`/api/fields/l?team=${observer}`);
    } catch {
      return undefined;
    }
  }

  async issueSoldierOrder(
    soldierId: number,
    order: Record<string, unknown>,
    cmdSecInTick = 1,
  ): Promise<CommandOutcomeJson> {
    return this.submitRawCommand({ kind: 'issue_soldier_order', soldier_id: soldierId, order }, cmdSecInTick);
  }

  async upsertFieldSlip(slip: BackendFieldSlip): Promise<BackendFieldSlip | undefined> {
    return upsertFieldSlipHttp((p, init) => this.requestJson(p, init), slip);
  }

  async settleConfrontation(
    req: BackendConfrontationRequest,
  ): Promise<BackendConfrontationSettlement | undefined> {
    return settleConfrontationHttp((p, init) => this.requestJson(p, init), req);
  }

  async getDecrees(): Promise<BackendDecreesPayload | undefined> {
    return getDecreesHttp((p, init) => this.requestJson(p, init));
  }

  async putDecrees(
    decrees: BackendDecreeDocument[],
  ): Promise<{ ok: boolean; version: number; count: number } | undefined> {
    return putDecreesHttp((p, init) => this.requestJson(p, init), decrees);
  }

  async syncTacticalPlan(plan: TacticalPlanState): Promise<void> {
    await syncTacticalPlanHttp((p, init) => this.requestJson(p, init), plan);
  }

  async signTacticalWave(waveId: string, signer = '指挥员', hqUnitId?: number): Promise<void> {
    await signTacticalWaveHttp((p, init) => this.requestJson(p, init), waveId, signer, hqUnitId ?? this.cachedHqId);
  }

  async actAuxCommand(commandId: string, action: 'dispatch' | 'revoke', hqUnitId?: number): Promise<void> {
    await actAuxCommandHttp((p, init) => this.requestJson(p, init), commandId, action, hqUnitId ?? this.cachedHqId);
  }

  async saveWorldJson(): Promise<string> {
    const res = await fetch(`${this.baseUrl}/api/world/save`);
    if (!res.ok) throw new Error(`HTTP ${res.status} /api/world/save: ${await res.text()}`);
    return res.text();
  }

  async loadWorldJson(json: string): Promise<WorldLoadReceipt> {
    const res = await fetch(`${this.baseUrl}/api/world/load`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: json,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} /api/world/load: ${await res.text()}`);
    const out = (await res.json()) as WorldLoadReceipt;
    this.cachedTick = out.tick ?? this.cachedTick;
    return out;
  }
}
