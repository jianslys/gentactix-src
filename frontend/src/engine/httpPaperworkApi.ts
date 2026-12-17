// GenTactix V2 frontend · O1/O1A/F1 单据、Q1/Q2 盘查结算与 F1.Z1 战地法令 HTTP 适配层

import type { FieldSlipInstance } from '../store/clipboard/clipboardTypes';
import type { DecreeRuleItem, F1ReferenceDoc } from '../store/woodShutterStore';
import { SLIP_BY_ID } from '../ui/FieldSlipCatalog';
import type {
  BackendConfrontationRequest,
  BackendConfrontationSettlement,
  BackendDecreeDocument,
  BackendDecreesPayload,
  BackendFieldSlip,
  BackendSlipFamily,
  BackendSlipStatus,
} from './types';

export type JsonRequester = <T>(path: string, init?: RequestInit) => Promise<T>;

export function toBackendFieldSlip(
  slip: FieldSlipInstance,
  issuerUnitId: number,
  currentTick: number,
): BackendFieldSlip {
  const family: BackendSlipFamily =
    slip.stowContainer === 'o1a_wallet'
      ? 'O1A'
      : slip.stowContainer === 'f1_z2' || slip.stowContainer === 'f1_z3'
        ? 'F1'
        : 'O1';
  const hasMissingStamps = slip.requiredStamps.some((d) => !slip.appliedStamps.includes(d));
  const status: BackendSlipStatus = slip.oneWayMeasure
    ? 'dispatched'
    : slip.signed
      ? 'stamped'
      : hasMissingStamps
        ? 'pending_stamp'
        : 'draft';
  const catalog = SLIP_BY_ID[slip.slipTypeId];
  return {
    slip_id: slip.instanceId,
    family,
    title: catalog?.title ?? slip.slipTypeId,
    status,
    issuer_unit_id: issuerUnitId,
    recipient_unit_id: null,
    created_tick: currentTick,
    stamped_tick: slip.signed ? currentTick : null,
    stamp_seal: slip.appliedStamps.length > 0 ? slip.appliedStamps.join(',') : null,
    fields: {
      ...slip.fields,
      slipTypeId: slip.slipTypeId,
      bodyText: slip.bodyText,
      appliedStamps: slip.appliedStamps,
      requiredStamps: slip.requiredStamps,
      settlementMode: slip.settlementMode,
    },
    ticket_id: null,
  };
}

const DECREE_RULE_TO_ENGINE_FLAG: Record<string, { code: string; flag: string; onAllowed: boolean }> = {
  'dec-1': { code: 'F1-Z1-PASS', flag: 'enforce_command_radius', onAllowed: false },
  'dec-2': { code: 'F1-Z1-AMMO', flag: 'enforce_ammo_consumption', onAllowed: true },
  'dec-3': { code: 'F1-Z1-COHESION', flag: 'enforce_platoon_cohesion', onAllowed: false },
  'dec-4': { code: 'F1-Z1-CURFEW', flag: 'enforce_radio_deygout', onAllowed: false },
};

export function decreeRulesToBackendDocuments(
  rules: DecreeRuleItem[],
  effectiveTick = 0,
): BackendDecreeDocument[] {
  return rules.map((r, idx) => {
    const map = DECREE_RULE_TO_ENGINE_FLAG[r.id] ?? {
      code: `F1-Z1-R${idx + 1}`,
      flag: 'enforce_command_radius',
      onAllowed: false,
    };
    const active = r.status !== 'allowed';
    const flagValue = r.status === 'allowed' ? map.onAllowed : !map.onAllowed;
    return {
      decree_id: r.id,
      code: map.code,
      title: r.label,
      effective_tick: effectiveTick,
      expires_tick: null,
      active,
      clauses: [r.detail],
      enforcement_rules: { [map.flag]: flagValue },
    };
  });
}

export function buildBackendDecreesFromF1Doc(
  doc: F1ReferenceDoc | undefined,
  effectiveTick = 0,
): BackendDecreeDocument[] {
  if (!doc?.decreeRules) return [];
  return decreeRulesToBackendDocuments(doc.decreeRules, effectiveTick);
}

export async function upsertFieldSlipHttp(
  requestJson: JsonRequester,
  slip: BackendFieldSlip,
): Promise<BackendFieldSlip> {
  return requestJson<BackendFieldSlip>('/api/slips', {
    method: 'POST',
    body: JSON.stringify(slip),
  });
}

export async function settleConfrontationHttp(
  requestJson: JsonRequester,
  req: BackendConfrontationRequest,
): Promise<BackendConfrontationSettlement> {
  return requestJson<BackendConfrontationSettlement>('/api/confrontation/settle', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export async function getDecreesHttp(requestJson: JsonRequester): Promise<BackendDecreesPayload> {
  return requestJson<BackendDecreesPayload>('/api/decrees');
}

export async function putDecreesHttp(
  requestJson: JsonRequester,
  decrees: BackendDecreeDocument[],
): Promise<{ ok: boolean; version: number; count: number }> {
  return requestJson<{ ok: boolean; version: number; count: number }>('/api/decrees', {
    method: 'PUT',
    body: JSON.stringify({ decrees }),
  });
}
