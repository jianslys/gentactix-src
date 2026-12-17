// GenTactix V2 frontend · Phase 2A 战略要点、终局胜负、动态地形破坏与剧本元数据 DTO 单测

import { describe, expect, it } from 'vitest';
import {
  mapMissionStatus,
  mapObjectives,
  mapScenarioMeta,
  mapTerrainDestructions,
} from '../engine/httpDtoMappers';

describe('Phase 2A · Objective / MissionStatus / TerrainDestruction / ScenarioMeta DTO 映射', () => {
  it('mapTerrainDestructions 正确映射弹坑与焦痕增量并保留 createdTick', () => {
    const out = mapTerrainDestructions([
      { id: 'td-2-crater-0', kind: 'crater', pos: { x: 400, y: 384 }, radius_m: 9.2, created_tick: 2 },
      { id: 'td-2-scorch-1', kind: 'scorch', pos: { x: 412, y: 380 }, radius_m: 5.5, created_tick: 2 },
    ]);
    expect(out).toEqual([
      { id: 'td-2-crater-0', kind: 'crater', pos: { x: 400, y: 384 }, radiusM: 9.2, createdTick: 2 },
      { id: 'td-2-scorch-1', kind: 'scorch', pos: { x: 412, y: 380 }, radiusM: 5.5, createdTick: 2 },
    ]);
  });

  it('mapObjectives 融合 ObjectiveSpec 与 ObjectiveCaptureState（归属/争夺/进度）', () => {
    const out = mapObjectives(
      [
        { id: 'obj_a', name: 'OBJ-A', center: { x: 312, y: 264 }, radius_m: 40, owner: 'red' },
        { id: 'obj_b', name: 'OBJ-B', center: { x: 400, y: 384 }, radius_m: 44, owner: null },
      ],
      {
        obj_a: { contested: false, capture_progress: 1.0 },
        obj_b: { contested: true, capture_progress: 0.5 },
      },
    );
    expect(out[0]).toMatchObject({ owner: 'red', contested: false, captureProgress: 1.0 });
    expect(out[1]).toMatchObject({ owner: null, contested: true, captureProgress: 0.5 });
  });

  it('mapMissionStatus 与 mapScenarioMeta 完整透传终局态与剧本元数据', () => {
    const ms = mapMissionStatus({
      outcome: 'red_victory',
      reason: '红方稳固控制 2/3 战略要点',
      red_objectives: 2,
      blue_objectives: 1,
      total_objectives: 3,
      red_alive_men: 24,
      blue_alive_men: 14,
      red_hold_ticks: 8,
      blue_hold_ticks: 0,
      hold_ticks_required: 8,
      max_ticks: 60,
    });
    expect(ms?.outcome).toBe('red_victory');
    expect(ms?.redObjectives).toBe(2);
    expect(ms?.holdTicksRequired).toBe(8);

    const meta = mapScenarioMeta({
      scenario_title: '测试沙盘 · Sandbox',
      theater_label: '测试沙盘',
      sheet_subtitle: 'SANDBOX · 96×96 @ 8m',
      hold_ticks_required: 8,
      max_ticks: 60,
    });
    expect(meta?.theaterLabel).toBe('测试沙盘');
    expect(meta?.scenarioTitle).toContain('Sandbox');
  });
});
