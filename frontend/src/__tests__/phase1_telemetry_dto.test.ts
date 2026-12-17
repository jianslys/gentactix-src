// GenTactix V2 frontend · Phase 1 Exit DTO 遥测契约单测审计
// 覆盖："S<id>" 单兵轨迹、smoke 映射、exact_ms、RawScheduledSummary.kind（含 soldier_command）与 UnitDetailView v2.2 字段。

import { describe, expect, it } from 'vitest';
import { mapObservedSmoke, mapScheduledQueue } from '../engine/httpDtoMappers';
import { convertBackendPlayback, parsePieceId } from '../engine/playback';
import type {
  BackendTimeMachinePayload,
  CommandOutcomeJson,
  UnitDetailView,
  WorldSnapshot,
} from '../engine/types';

function makeSnap(tick: number): WorldSnapshot {
  return {
    tick,
    elapsedMs: 0,
    observer: 'red',
    units: [
      {
        id: 1,
        name: '排部 HQ',
        team: 'red',
        role: 'platoon_hq',
        pos: { x: 112, y: 248 },
        soldiers: 5,
        maxSoldiers: 5,
        ammo: 240,
        maxAmmo: 240,
        suppression: 0,
        workProgress: 0,
        discipline: 'return_fire',
        alive: true,
        activity: { type: 'hold' },
      },
    ],
    groundObjects: [],
    destruction: [],
    smoke: [],
    night: false,
  };
}

describe('Phase 1 Exit · DTO 遥测契约与单兵轨迹审计', () => {
  it('parsePieceId 与 convertBackendPlayback 保留 "S<id>" 单兵子实例轨迹且不产生 NaN', () => {
    expect(parsePieceId('101')).toEqual({ kind: 'unit', id: 101 });
    expect(parsePieceId('S12')).toEqual({ kind: 'soldier', id: 12 });
    expect(parsePieceId('bad_id')).toBeNull();

    const payload: BackendTimeMachinePayload = {
      tick: 1,
      window_ms: [0, 16000],
      unit_baselines: [{ piece_id: '1', team: 'red', hp_start: 100, men_start: 5, ammo_start: 240 }],
      particle_tracks: [
        {
          piece_id: '1',
          team: 'red',
          pos_start: [112, 248],
          pos_end: [128, 248],
          initial_visibility: 1,
          is_prerender_skirt: false,
          keyframes: [
            [0, [112, 248]],
            [16000, [128, 248]],
          ],
        },
        {
          piece_id: 'S12',
          team: 'red',
          pos_start: [114, 250],
          pos_end: [130, 252],
          initial_visibility: 1,
          is_prerender_skirt: false,
          keyframes: [
            [0, [114, 250]],
            [8000, [122, 251]],
            [16000, [130, 252]],
          ],
        },
        {
          piece_id: 'S99',
          team: 'blue',
          pos_start: [400, 200],
          pos_end: [390, 200],
          initial_visibility: 0,
          is_prerender_skirt: true,
          keyframes: [[0, [400, 200]]],
        },
      ],
      playback_events: [],
    };

    const pb = convertBackendPlayback(makeSnap(0), makeSnap(1), payload, 'red');
    expect(pb.keyframes[1]).toHaveLength(2);
    expect(pb.soldierKeyframes?.[12]).toHaveLength(3);
    expect(pb.soldierKeyframes?.[12]?.[1]?.pos).toEqual({ x: 122, y: 251 });
    // 预渲染裙边（initial_visibility=0）必须严格屏蔽
    expect(pb.soldierKeyframes?.[99]).toBeUndefined();
    expect(Number.isNaN(Number(Object.keys(pb.keyframes)[0]))).toBe(false);
  });

  it('mapObservedSmoke 与 mapScheduledQueue 正确映射烟雾与 soldier_command / g_directive 事件', () => {
    const smoke = mapObservedSmoke(
      [{ id: 'smoke-31-17', pos: { x: 140, y: 252 }, radius_m: 9.5, density: 0.9 }],
      3,
    );
    expect(smoke).toEqual([
      { id: 'smoke-31-17', pos: { x: 140, y: 252 }, radiusM: 9.5, createdTick: 3 },
    ]);

    const queue = mapScheduledQueue(
      [
        {
          event_id: 7,
          source_tick: 1,
          target_tick: 2,
          sec_in_tick: 4,
          exact_ms: 3420,
          kind: 'soldier_command',
          subject_unit_id: 12,
          label: 'S12:move',
        },
        {
          event_id: 8,
          source_tick: 1,
          target_tick: 2,
          sec_in_tick: 1,
          exact_ms: 1000,
          kind: 'g_directive_activate',
          subject_unit_id: 2,
          label: 'cmd-1',
        },
      ],
      'red',
    );
    expect(queue).toHaveLength(2);
    expect(queue[0]!.kind).toBe('soldier_command');
    expect(queue[0]!.payload).toEqual({ type: 'soldier_command', soldierId: 12, label: 'S12:move' });
    expect(queue[1]!.payload).toEqual({
      type: 'g_directive',
      action: 'activate',
      commandId: 'cmd-1',
      label: 'cmd-1',
    });
  });

  it('CommandOutcomeJson.exact_ms 与 UnitDetailView v2.2 字段契约完整可用', () => {
    const outcome: CommandOutcomeJson = {
      accepted: true,
      deferred_until_tick: 2,
      ticket_id: 42,
      exact_ms: 6150,
      code: 'DEFERRED_TO_TIME_MACHINE',
      detail: 'ok',
    };
    expect(outcome.exact_ms).toBe(6150);

    const detail: UnitDetailView = {
      id: 2,
      callsign: '一班 Rifle-1',
      team: 'red',
      pos: { x: 168, y: 224 },
      facing_deg: 0,
      alive: true,
      vis_tier: 'full',
      parent_squad_id: 1,
      l_field_id: 1,
      preloaded_full_sim: true,
    };
    expect(detail.preloaded_full_sim).toBe(true);
    expect(detail.l_field_id).toBe(1);
  });
});
