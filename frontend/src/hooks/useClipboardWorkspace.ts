// GenTactix V2 frontend · 野战手写板 O1 / O1A / Q 对峙与物理销毁确认工作区 Hook

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  BackendConfrontationAction,
  BackendConfrontationRequest,
  BackendConfrontationSettlement,
} from '../engine/types';
import type { MapViewMode } from '../render/canvasLayers';
import {
  createInitialFieldClipboardState,
  settleConfrontationSlips,
  shredSlipInstance,
  startReturningSlip,
  stowSlipInstance,
  type FieldClipboardStoreState,
  type FieldSlipInstance,
} from '../store/fieldClipboardStore';
import type { useWindowManager } from '../store/gameContext';
import {
  evaluateConfrontationSlots,
  type ConfrontationMode,
  type ConfrontationReceiptData,
  type ConfrontationSlotSpec,
} from '../ui/InspectionConfrontationOverlay';

export interface ClipboardBackendHooks {
  hqUnitId?: number;
  getActiveDecreeCodes?: () => string[];
  onSyncSlip?: (slip: FieldSlipInstance) => Promise<void>;
  onSettleConfrontation?: (req: BackendConfrontationRequest) => Promise<BackendConfrontationSettlement | null>;
}

export function useClipboardWorkspace(
  _winMgrRef: React.MutableRefObject<ReturnType<typeof useWindowManager>>,
  mapViewMode: MapViewMode,
  backendHooks?: ClipboardBackendHooks,
) {
  const [fieldClipboard, setFieldClipboard] = useState<FieldClipboardStoreState>(() =>
    createInitialFieldClipboardState(),
  );
  const [confrontationMode, setConfrontationMode] = useState<ConfrontationMode | null>(null);
  const [settledReceipt, setSettledReceipt] = useState<ConfrontationReceiptData | null>(null);
  const [f1RevealToken, setF1RevealToken] = useState<number>(0);
  const [pendingShredSlipId, setPendingShredSlipId] = useState<string | null>(null);

  const confrontationModeRef = useRef<ConfrontationMode | null>(null);
  confrontationModeRef.current = confrontationMode;
  const settledReceiptRef = useRef<ConfrontationReceiptData | null>(null);
  settledReceiptRef.current = settledReceipt;
  const fieldClipboardRef = useRef(fieldClipboard);
  fieldClipboardRef.current = fieldClipboard;
  const mapViewModeRef = useRef(mapViewMode);
  mapViewModeRef.current = mapViewMode;
  const returnTimersRef = useRef<Map<string, number>>(new Map());

  const handleEnsureF1Visible = useCallback(() => {
    if (mapViewModeRef.current === 'field') {
      setF1RevealToken((n) => n + 1);
    }
  }, []);

  const handleRequestShredSlip = useCallback((instanceId: string) => {
    const inst = fieldClipboardRef.current.slips.find((s) => s.instanceId === instanceId);
    if (!inst) return;
    if (!inst.signed && !inst.oneWayMeasure) {
      setFieldClipboard((s) => shredSlipInstance(s, instanceId));
      return;
    }
    setPendingShredSlipId(instanceId);
  }, []);

  const handleConfirmShred = useCallback(() => {
    setPendingShredSlipId((cur) => {
      if (cur) setFieldClipboard((s) => shredSlipInstance(s, cur));
      return null;
    });
  }, []);

  const handleCancelShred = useCallback(() => {
    setPendingShredSlipId(null);
  }, []);

  const handleEnterConfrontation = useCallback((mode: ConfrontationMode) => {
    if (settledReceiptRef.current) return;
    setConfrontationMode(mode);
    setSettledReceipt(null);
  }, []);

  const backendHooksRef = useRef(backendHooks);
  backendHooksRef.current = backendHooks;

  const handleSignChecklist = useCallback((slots: ConfrontationSlotSpec[]) => {
    const curMode = confrontationModeRef.current;
    if (!curMode || settledReceiptRef.current) return;
    const curBoard = fieldClipboardRef.current;
    const receiptData = evaluateConfrontationSlots(curMode, slots, curBoard.slips);
    const slottedSlips = curBoard.slips.filter(
      (s) => s.state === 'slotted' && slots.some((sp) => sp.slotId === s.slottedId),
    );
    const slottedIds = slottedSlips.map((s) => s.instanceId);
    const { nextState } = settleConfrontationSlips(curBoard, slottedIds, {
      issuer: receiptData.issuer,
      checklistRef: receiptData.checklistRef,
      verdict: receiptData.verdict,
      measure: receiptData.measure,
      dept: receiptData.dept,
      bodyNote: receiptData.bodyNote,
    });
    setFieldClipboard(nextState);
    setSettledReceipt(receiptData);

    const hooks = backendHooksRef.current;
    if (hooks?.onSettleConfrontation) {
      const stage: 'Q1' | 'Q2' = curMode;
      const declaredAction: BackendConfrontationAction =
        receiptData.verdict === 'pass'
          ? 'pass'
          : receiptData.verdict === 'warn'
            ? 'turn_back'
            : curMode === 'Q2'
              ? 'detain'
              : 'confiscate';
      void (async () => {
        if (hooks.onSyncSlip) {
          for (const sl of slottedSlips) {
            await hooks.onSyncSlip(sl);
          }
        }
        const res = await hooks.onSettleConfrontation!({
          confrontation_id: receiptData.checklistRef,
          stage,
          inspector_unit_id: hooks.hqUnitId ?? 1,
          subject_id: curMode,
          declared_action: declaredAction,
          evidence_slip_ids: slottedIds,
          decree_refs: hooks.getActiveDecreeCodes?.() ?? [],
          disciplinary_record_ids: [],
        });
        if (res) {
          const sign = res.legitimacy_delta >= 0 ? '+' : '';
          setSettledReceipt((prev) =>
            prev
              ? {
                  ...prev,
                  checklistRef: res.receipt_code,
                  bodyNote: `${prev.bodyNote} · 权威回执 ${res.receipt_code}（合法性 ${sign}${res.legitimacy_delta.toFixed(2)}）`,
                }
              : prev,
          );
        }
      })();
    }
  }, []);

  const handleArchiveReceiptAndClose = useCallback(() => {
    setSettledReceipt(null);
    setConfrontationMode(null);
  }, []);

  const handleClipStowSlip = useCallback((instanceId: string) => {
    setFieldClipboard((prev) => startReturningSlip(prev, instanceId));
    const oldTimer = returnTimersRef.current.get(instanceId);
    if (oldTimer !== undefined) window.clearTimeout(oldTimer);
    const tid = window.setTimeout(() => {
      returnTimersRef.current.delete(instanceId);
      setFieldClipboard((prev) => stowSlipInstance(prev, instanceId));
    }, 150);
    returnTimersRef.current.set(instanceId, tid);
  }, []);

  useEffect(() => {
    const timers = returnTimersRef.current;
    return () => {
      timers.forEach((tid) => window.clearTimeout(tid));
      timers.clear();
    };
  }, []);

  return {
    fieldClipboard,
    setFieldClipboard,
    confrontationMode,
    confrontationModeRef,
    settledReceipt,
    f1RevealToken,
    pendingShredSlipId,
    handleEnsureF1Visible,
    handleRequestShredSlip,
    handleConfirmShred,
    handleCancelShred,
    handleEnterConfrontation,
    handleSignChecklist,
    handleArchiveReceiptAndClose,
    handleClipStowSlip,
  };
}
