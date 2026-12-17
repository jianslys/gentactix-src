// GenTactix V2 frontend · Phase 2B 扩展 Hook（G/L 场切换、单兵微操、O1/Q1/Q2 & F1.Z1 真后端联动）

import { useCallback, useEffect, useState } from 'react';
import type { BackendAdapter } from '../engine/backendAdapter';
import { buildBackendDecreesFromF1Doc, toBackendFieldSlip } from '../engine/httpPaperworkApi';
import type {
  BackendConfrontationRequest,
  BackendConfrontationSettlement,
  GFieldSnapshot,
  LFieldSnapshot,
  Team,
} from '../engine/types';
import type { FieldOverlayMode } from '../render/pixiFieldOverlays';
import type { FieldSlipInstance } from '../store/clipboard/clipboardTypes';
import type { BackendMode } from '../store/gameContext';
import type { WoodShutterState } from '../store/woodShutterStore';

export interface UsePhase2BExtensionsParams {
  adapter: BackendAdapter;
  backendMode: BackendMode;
  observer: Team;
  tickNumber: number;
  hqUnitId: number;
  onRefreshSnapshot?: () => Promise<void>;
  setStatusNote: (note: string) => void;
}

export function usePhase2BExtensions({
  adapter,
  backendMode,
  observer,
  tickNumber,
  hqUnitId,
  onRefreshSnapshot,
  setStatusNote,
}: UsePhase2BExtensionsParams) {
  const [fieldOverlayMode, setFieldOverlayMode] = useState<FieldOverlayMode>('off');
  const [gField, setGField] = useState<GFieldSnapshot | null>(null);
  const [lField, setLField] = useState<LFieldSnapshot | null>(null);

  const refreshGLFields = useCallback(
    async (modeOverride?: FieldOverlayMode) => {
      const mode = modeOverride ?? fieldOverlayMode;
      if (backendMode !== 'http') {
        setGField(null);
        setLField(null);
        return;
      }
      if (mode === 'g' && adapter.getGField) {
        const g = await adapter.getGField(observer);
        setGField(g ?? null);
      } else if (adapter.getLField) {
        const l = await adapter.getLField(observer);
        setLField(l ?? null);
      }
    },
    [adapter, backendMode, fieldOverlayMode, observer],
  );

  useEffect(() => {
    if (backendMode !== 'http') {
      setGField(null);
      setLField(null);
      return;
    }
    void refreshGLFields(fieldOverlayMode);
  }, [backendMode, fieldOverlayMode, observer, tickNumber, refreshGLFields]);

  const cycleFieldOverlayMode = useCallback(() => {
    setFieldOverlayMode((prev) => (prev === 'off' ? 'g' : prev === 'g' ? 'l' : 'off'));
  }, []);

  const issueSoldierOrder = useCallback(
    async (soldierId: number, order: Record<string, unknown>) => {
      if (!adapter.issueSoldierOrder) {
        setStatusNote('当前离线 Mock 沙盒暂不支持单兵微操直控');
        return;
      }
      try {
        const res = await adapter.issueSoldierOrder(soldierId, order, 1);
        setStatusNote(
          res.accepted
            ? `单兵 #${soldierId} 微操已受理（${res.code} · 生效拍 T#${res.deferred_until_tick ?? tickNumber + 1}）`
            : `单兵 #${soldierId} 指令被拒：${res.detail}`,
        );
        if (onRefreshSnapshot) await onRefreshSnapshot();
      } catch (err) {
        setStatusNote(err instanceof Error ? `单兵微操失败：${err.message}` : '单兵微操失败');
      }
    },
    [adapter, onRefreshSnapshot, setStatusNote, tickNumber],
  );

  const syncFieldSlip = useCallback(
    async (slip: FieldSlipInstance) => {
      if (backendMode !== 'http' || !adapter.upsertFieldSlip) return;
      try {
        const dto = toBackendFieldSlip(slip, hqUnitId, tickNumber);
        await adapter.upsertFieldSlip(dto);
      } catch (err) {
        setStatusNote(err instanceof Error ? `单据同步失败：${err.message}` : '单据同步失败');
      }
    },
    [adapter, backendMode, hqUnitId, setStatusNote, tickNumber],
  );

  const settleConfrontationBackend = useCallback(
    async (req: BackendConfrontationRequest): Promise<BackendConfrontationSettlement | null> => {
      if (backendMode !== 'http' || !adapter.settleConfrontation) return null;
      try {
        const res = await adapter.settleConfrontation(req);
        if (res && onRefreshSnapshot) {
          await onRefreshSnapshot();
        }
        return res ?? null;
      } catch (err) {
        setStatusNote(err instanceof Error ? `盘查结算同步失败：${err.message}` : '盘查结算同步失败');
        return null;
      }
    },
    [adapter, backendMode, onRefreshSnapshot, setStatusNote],
  );

  const syncDecreesFromWoodShutter = useCallback(
    async (shutter: WoodShutterState) => {
      if (backendMode !== 'http' || !adapter.putDecrees) return;
      const decreeDoc = shutter.refs.find((r) => r.kind === 'decree');
      const docs = buildBackendDecreesFromF1Doc(decreeDoc, tickNumber);
      if (docs.length === 0) return;
      try {
        const res = await adapter.putDecrees(docs);
        if (res) {
          setStatusNote(`F1.Z1 战地法令已同步（v${res.version} · ${res.count} 款生效）`);
        }
      } catch (err) {
        setStatusNote(err instanceof Error ? `战地法令同步失败：${err.message}` : '战地法令同步失败');
      }
    },
    [adapter, backendMode, setStatusNote, tickNumber],
  );

  const [saveLoadOpen, setSaveLoadOpen] = useState<boolean>(false);
  const [missionBriefOpen, setMissionBriefOpen] = useState<boolean>(false);
  const [initialWorldJson, setInitialWorldJson] = useState<string | null>(null);

  useEffect(() => {
    if (backendMode !== 'http' || tickNumber !== 0 || initialWorldJson || !adapter.saveWorldJson) return;
    let alive = true;
    void adapter
      .saveWorldJson()
      .then((json) => {
        if (alive && json) setInitialWorldJson(json);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [adapter, backendMode, initialWorldJson, tickNumber]);

  const handleSaveWorld = useCallback(async () => {
    if (backendMode !== 'http' || !adapter.saveWorldJson) return null;
    try {
      const json = await adapter.saveWorldJson();
      const snap = await adapter.getSnapshot(observer);
      const sha256 = snap.authoritativeSha256 ?? '';
      setStatusNote(`战局快照已保存 T#${snap.tick}（SHA-256: ${sha256.slice(0, 12)}...）`);
      return { json, sha256, tick: snap.tick };
    } catch (err) {
      setStatusNote(err instanceof Error ? `存档失败：${err.message}` : '存档失败');
      return null;
    }
  }, [adapter, backendMode, observer, setStatusNote]);

  const handleLoadWorld = useCallback(
    async (json: string) => {
      if (backendMode !== 'http' || !adapter.loadWorldJson) return null;
      try {
        const res = await adapter.loadWorldJson(json);
        if (onRefreshSnapshot) await onRefreshSnapshot();
        await refreshGLFields();
        setStatusNote(`读档成功 T#${res.tick}（SHA-256: ${res.authoritative_sha256.slice(0, 12)}...）`);
        return res;
      } catch (err) {
        setStatusNote(err instanceof Error ? `读档失败：${err.message}` : '读档失败');
        return null;
      }
    },
    [adapter, backendMode, onRefreshSnapshot, refreshGLFields, setStatusNote],
  );

  const handleRestartScenario = useCallback(async () => {
    if (backendMode === 'http' && initialWorldJson && adapter.loadWorldJson) {
      try {
        await adapter.loadWorldJson(initialWorldJson);
        if (onRefreshSnapshot) await onRefreshSnapshot();
        await refreshGLFields();
        setStatusNote('战局已重置至初始拍 T#0');
        return;
      } catch (err) {
        setStatusNote(err instanceof Error ? `重置战局失败：${err.message}` : '重置战局失败');
      }
    }
    if (typeof window !== 'undefined' && typeof window.location?.reload === 'function') {
      window.location.reload();
    }
  }, [adapter, backendMode, initialWorldJson, onRefreshSnapshot, refreshGLFields, setStatusNote]);

  return {
    fieldOverlayMode,
    setFieldOverlayMode,
    cycleFieldOverlayMode,
    gField,
    lField,
    refreshGLFields,
    issueSoldierOrder,
    syncFieldSlip,
    settleConfrontationBackend,
    syncDecreesFromWoodShutter,
    saveLoadOpen,
    setSaveLoadOpen,
    missionBriefOpen,
    setMissionBriefOpen,
    handleSaveWorld,
    handleLoadWorld,
    handleRestartScenario,
  };
}
