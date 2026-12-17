// GenTactix V2 frontend · Phase 2B 单元测试（单兵微操 DTO / 电缆连线 / 战地单据与法令映射 / 合法性）

import { describe, expect, it } from 'vitest';
import {
  mapCableLinks,
  mapMissionStatus,
  mapObservedSoldiers,
} from '../engine/httpDtoMappers';
import {
  buildBackendDecreesFromF1Doc,
  toBackendFieldSlip,
} from '../engine/httpPaperworkApi';
import { createInitialFieldClipboardState, signSlipInstance } from '../store/fieldClipboardStore';
import {
  createInitialWoodShutterState,
  cycleDecreeRuleStatus,
} from '../store/woodShutterStore';

describe('Phase 2B DTO Mappers & Paperwork Contracts', () => {
  it('maps ObservedStateView soldiers, cable_links, and mission legitimacy faithfully', () => {
    const soldiers = mapObservedSoldiers([
      {
        id: 101,
        callsign: '1-1-S1',
        team: 'red',
        squad_id: 2,
        l_field_id: 7,
        pos: { x: 140, y: 200 },
        facing_deg: 45,
        posture: 'active',
        alive: true,
        vis_tier: 'full',
        hp: 95,
        suppression: 0.1,
        physio: { bowel: 0.2, hunger: 0.3, fatigue: 0.25, morale: 0.9 },
        order: { kind: 'move' },
        pending_action: { action_kind: 'move', activate_tick: 4 },
        on_sentry_duty: false,
      },
    ]);
    expect(soldiers).toHaveLength(1);
    expect(soldiers[0]).toMatchObject({
      id: 101,
      squadId: 2,
      lFieldId: 7,
      orderKind: 'move',
      pendingActionKind: 'move',
      pendingActivateTick: 4,
    });

    const links = mapCableLinks([
      {
        link_id: 9,
        team: 'red',
        endpoint_a: { x: 100, y: 100 },
        endpoint_b: { x: 260, y: 120 },
        instance_a: 'unit:1',
        instance_b: 'unit:3',
        active: true,
        created_tick: 2,
      },
      {
        link_id: 10,
        team: 'red',
        endpoint_a: { x: 10, y: 10 },
        endpoint_b: { x: 20, y: 20 },
        instance_a: 'a',
        instance_b: 'b',
        active: false,
        created_tick: 1,
      },
    ]);
    expect(links).toHaveLength(1);
    expect(links[0]!.linkId).toBe(9);

    const status = mapMissionStatus({
      outcome: 'ongoing',
      reason: '',
      red_objectives: 2,
      blue_objectives: 1,
      total_objectives: 3,
      red_alive_men: 25,
      blue_alive_men: 18,
      red_hold_ticks: 3,
      blue_hold_ticks: 0,
      hold_ticks_required: 8,
      max_ticks: 60,
      legitimacy: 1.18,
    });
    expect(status?.legitimacy).toBeCloseTo(1.18, 4);
  });

  it('converts O1 FieldSlipInstance and F1.Z1 decrees to authoritative Rust DTOs', () => {
    const board0 = createInitialFieldClipboardState();
    const targetSlip = board0.slips[0]!;
    const board1 = signSlipInstance(board0, targetSlip.instanceId);
    const signedSlip = board1.slips.find((s) => s.instanceId === targetSlip.instanceId)!;

    const dto = toBackendFieldSlip(signedSlip, 1, 5);
    expect(dto.slip_id).toBe(signedSlip.instanceId);
    expect(dto.status).toBe(signedSlip.oneWayMeasure ? 'dispatched' : 'stamped');
    expect(dto.issuer_unit_id).toBe(1);
    expect(dto.created_tick).toBe(5);

    const shutter0 = createInitialWoodShutterState();
    const shutter1 = cycleDecreeRuleStatus(shutter0, 'dec-1');
    const decreeDoc = shutter1.refs.find((r) => r.kind === 'decree');
    expect(decreeDoc?.decreeRevision).toBe((shutter0.refs.find((r) => r.kind === 'decree')?.decreeRevision ?? 4) + 1);
    const backendDecrees = buildBackendDecreesFromF1Doc(decreeDoc, 5);
    expect(backendDecrees.length).toBeGreaterThanOrEqual(4);
    const dec1 = backendDecrees.find((d) => d.decree_id === 'dec-1')!;
    expect(dec1.active).toBe(true);
    expect(dec1.enforcement_rules).toEqual({ enforce_command_radius: true });
  });
});
