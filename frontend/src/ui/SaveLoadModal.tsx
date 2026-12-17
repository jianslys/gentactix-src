// GenTactix V2 frontend · 局中存读档与权威 SHA-256 确定性验真弹窗（GET /api/world/save & POST /api/world/load）

import React, { useEffect, useState } from 'react';

export interface SavedWorldSlot {
  id: string;
  name: string;
  tick: number;
  sha256: string;
  savedAt: string;
  json: string;
}

export interface SaveLoadModalProps {
  open: boolean;
  backendMode: 'http' | 'mock';
  currentTick: number;
  currentSha256?: string;
  onSaveWorld: () => Promise<{ json: string; sha256: string; tick: number } | null>;
  onLoadWorld: (json: string) => Promise<{ ok: boolean; tick: number; authoritative_sha256: string } | null>;
  onClose: () => void;
}

const STORAGE_KEY = 'gentactix.v2.saved_world_slots';

function loadStoredSlots(): SavedWorldSlot[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedWorldSlot[];
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

export const SaveLoadModal: React.FC<SaveLoadModalProps> = ({
  open,
  backendMode,
  currentTick,
  currentSha256,
  onSaveWorld,
  onLoadWorld,
  onClose,
}) => {
  const [slots, setSlots] = useState<SavedWorldSlot[]>(() => loadStoredSlots());
  const [slotName, setSlotName] = useState<string>('');
  const [rawJsonInput, setRawJsonInput] = useState<string>('');
  const [busy, setBusy] = useState<boolean>(false);
  const [verifyBanner, setVerifyBanner] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.code === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [open, onClose]);

  if (!open) return null;

  const persistSlots = (next: SavedWorldSlot[]) => {
    setSlots(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next.slice(0, 6)));
    } catch {
      // storage quota full: keep in memory
    }
  };

  const handleSaveSlot = async () => {
    setBusy(true);
    setVerifyBanner(null);
    try {
      const res = await onSaveWorld();
      if (!res) {
        setVerifyBanner({ ok: false, text: '当前模式不支持真后端存档（请切换至真后端 :8767）' });
        return;
      }
      const nextSlot: SavedWorldSlot = {
        id: `slot-${Date.now()}`,
        name: slotName.trim() || `战局快照 T#${res.tick}`,
        tick: res.tick,
        sha256: res.sha256,
        savedAt: new Date().toLocaleTimeString(),
        json: res.json,
      };
      persistSlots([nextSlot, ...slots].slice(0, 6));
      setSlotName('');
      setVerifyBanner({
        ok: true,
        text: `存档成功 T#${res.tick} · 权威 SHA-256: ${res.sha256.slice(0, 16)}...`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadSlot = async (slot: SavedWorldSlot) => {
    setBusy(true);
    setVerifyBanner(null);
    try {
      const res = await onLoadWorld(slot.json);
      if (!res) {
        setVerifyBanner({ ok: false, text: '读档失败：后端未响应' });
        return;
      }
      const matched = !slot.sha256 || res.authoritative_sha256 === slot.sha256;
      setVerifyBanner({
        ok: matched,
        text: matched
          ? `读档成功 T#${res.tick} · SHA-256 比特一致 ✓ (${res.authoritative_sha256.slice(0, 16)}...)`
          : `读档完成 T#${res.tick} · 哈希差异！期望 ${slot.sha256.slice(0, 12)} 实得 ${res.authoritative_sha256.slice(0, 12)}`,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleLoadRawJson = async () => {
    if (!rawJsonInput.trim()) return;
    setBusy(true);
    setVerifyBanner(null);
    try {
      const res = await onLoadWorld(rawJsonInput.trim());
      if (res) {
        setVerifyBanner({
          ok: true,
          text: `外部 JSON 载入成功 T#${res.tick} · SHA-256: ${res.authoritative_sha256.slice(0, 16)}...`,
        });
        setRawJsonInput('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      className="basic-ui-win"
      data-testid="save-load-modal"
      style={{ position: 'fixed', right: '24px', top: '64px', width: '430px', zIndex: 70 }}
    >
      <header className="basic-ui-header">
        <div className="basic-ui-title">
          <strong>局中存读档与 SHA-256 确定性验真</strong>
        </div>
        <button type="button" className="basic-ui-btn" data-testid="save-load-close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="basic-ui-body" style={{ fontSize: '11px' }}>
        <div className="basic-ui-kv-row">
          <span>当前回合：T#{currentTick}</span>
          <span title={currentSha256 ?? ''}>
            当前 SHA-256：{currentSha256 ? `${currentSha256.slice(0, 16)}...` : '未同步'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: '6px', margin: '6px 0' }}>
          <input
            type="text"
            value={slotName}
            onChange={(e) => setSlotName(e.target.value)}
            placeholder={`快照名称（默认：战局快照 T#${currentTick}）`}
            style={{ flex: 1, fontSize: '11px', padding: '3px 6px' }}
          />
          <button
            type="button"
            className="basic-ui-btn"
            data-testid="btn-world-save"
            disabled={busy || backendMode !== 'http'}
            onClick={() => void handleSaveSlot()}
          >
            {busy ? '处理中...' : '保存快照'}
          </button>
        </div>

        {verifyBanner && (
          <div
            data-testid="save-load-verify-banner"
            data-hash-verified={String(verifyBanner.ok)}
            style={{
              padding: '5px 7px',
              marginBottom: '6px',
              border: `1px solid ${verifyBanner.ok ? '#3f6a52' : '#991b1b'}`,
              background: verifyBanner.ok ? 'rgba(63, 106, 82, 0.14)' : 'rgba(153, 27, 27, 0.12)',
              color: verifyBanner.ok ? '#14532d' : '#7f1d1d',
            }}
          >
            {verifyBanner.text}
          </div>
        )}

        <div className="basic-ui-section-title">
          <strong>已存快照槽位（{slots.length} / 6）</strong>
        </div>
        <div className="basic-ui-scroll-box" style={{ maxHeight: '150px' }}>
          {slots.length === 0 ? (
            <div style={{ padding: '6px', color: '#57534e' }}>暂无本地存档快照；点击「保存快照」导出权威世界状态。</div>
          ) : (
            <table className="basic-ui-table">
              <thead>
                <tr>
                  <th>名称</th>
                  <th>拍号</th>
                  <th>SHA-256</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {slots.map((slot) => (
                  <tr key={slot.id} data-testid={`save-slot-${slot.id}`}>
                    <td>{slot.name}</td>
                    <td>T#{slot.tick}</td>
                    <td title={slot.sha256}>{slot.sha256.slice(0, 10)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="basic-ui-btn"
                        data-testid={`btn-load-slot-${slot.id}`}
                        disabled={busy || backendMode !== 'http'}
                        onClick={() => void handleLoadSlot(slot)}
                      >
                        读档验真
                      </button>{' '}
                      <button
                        type="button"
                        className="basic-ui-btn"
                        onClick={() => persistSlots(slots.filter((s) => s.id !== slot.id))}
                      >
                        删
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <div className="basic-ui-section-title" style={{ marginTop: '6px' }}>
          <strong>粘贴 JSON 存档导入</strong>
        </div>
        <div style={{ display: 'flex', gap: '6px' }}>
          <input
            type="text"
            value={rawJsonInput}
            onChange={(e) => setRawJsonInput(e.target.value)}
            placeholder="粘贴 /api/world/save 导出的 JSON..."
            style={{ flex: 1, fontSize: '10.5px', padding: '3px 6px' }}
          />
          <button
            type="button"
            className="basic-ui-btn"
            data-testid="btn-world-load-json"
            disabled={busy || backendMode !== 'http' || !rawJsonInput.trim()}
            onClick={() => void handleLoadRawJson()}
          >
            导入
          </button>
        </div>
      </div>
    </section>
  );
};
