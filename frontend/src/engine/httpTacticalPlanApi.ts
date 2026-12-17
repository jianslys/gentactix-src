// GenTactix V2 frontend · HTTP 真后端战术规划/签波次/附属表动作薄封装

import type { TacticalPlanState } from '../drawing/cadTypes';

export async function syncTacticalPlanHttp(
  requestJson: <T>(path: string, init?: RequestInit) => Promise<T>,
  plan: TacticalPlanState,
): Promise<void> {
  await requestJson('/api/tactical-plan', {
    method: 'PUT',
    body: JSON.stringify(plan),
  });
}

export async function signTacticalWaveHttp(
  requestJson: <T>(path: string, init?: RequestInit) => Promise<T>,
  waveId: string,
  signer: string,
  hqUnitId?: number,
): Promise<void> {
  await requestJson('/api/tactical-plan/sign', {
    method: 'POST',
    body: JSON.stringify({
      waveId,
      signer,
      team: 'red',
      hq_unit_id: hqUnitId,
      delay_ticks: 0,
    }),
  });
}

export async function actAuxCommandHttp(
  requestJson: <T>(path: string, init?: RequestInit) => Promise<T>,
  commandId: string,
  action: 'dispatch' | 'revoke',
  hqUnitId?: number,
): Promise<void> {
  await requestJson('/api/tactical-plan/aux', {
    method: 'POST',
    body: JSON.stringify({
      commandId,
      action,
      team: 'red',
      hq_unit_id: hqUnitId,
    }),
  });
}
