// GenTactix V2 frontend · 1940s 苏军野战手写板 O1（精干右侧窄板 + 零滚动翻页 + 销毁槽）+ 钱包 O1A

import React, { useCallback, useEffect, useState } from 'react';
import type { FieldClipboardStoreState, SlipStowContainer } from '../store/fieldClipboardStore';
import { ClipboardRosterPages } from './ClipboardRosterPages';
import { BakedInkText } from './BakedInkText';
import { SQUAD_ROSTER_SLOTS, TOTAL_CLIPBOARD_PAGES, type BlankSlipId } from './FieldSlipCatalog';
import { FreeStackSlipZone } from './FreeStackSlipZone';
import { UiTag } from './UiTag';
import { PaperPageCurls, usePaperPagination } from './usePaperPagination';

export interface UioClipboardPanelProps {
  clipboardState: FieldClipboardStoreState;
  isStowed?: boolean;
  unseenPendingCount?: number;
  onOpenSlip: (instanceId: string) => void;
  onMoveStowedSlip: (instanceId: string, x: number, y: number) => void;
  onRaiseStowedSlip: (instanceId: string) => void;
  onTransferSlipContainer?: (instanceId: string, target: SlipStowContainer, benchPos?: { x: number; y: number }) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onCreateBusinessSlip: (slipTypeId: BlankSlipId, boundLabel: string, prefill?: Record<string, string>) => void;
  onClearPendingHint: () => void;
  onDropOnQSlot?: (slotId: string, instanceId: string) => void;
}

export const UioClipboardPanel: React.FC<UioClipboardPanelProps> = ({
  clipboardState,
  isStowed = false,
  onOpenSlip,
  onMoveStowedSlip,
  onRaiseStowedSlip,
  onTransferSlipContainer,
  onRequestShredSlip,
  onCreateBusinessSlip,
  onClearPendingHint,
  onDropOnQSlot,
}) => {
  const [page, setPage] = useState<number>(1);
  const [cmdHover, setCmdHover] = useState<boolean>(false);
  const [cmdLocked, setCmdLocked] = useState<boolean>(false);

  useEffect(() => {
    if (!isStowed && page === 1 && clipboardState.unseenPendingCount > 0) {
      onClearPendingHint();
    }
  }, [isStowed, page, clipboardState.unseenPendingCount, onClearPendingHint]);

  const handleBackLevel = useCallback(() => {
    if (page >= 4 && page <= 3 + SQUAD_ROSTER_SLOTS.length) {
      setPage(2);
    } else if (page > 3 + SQUAD_ROSTER_SLOTS.length) {
      setPage(3);
    } else if (page > 1) {
      setPage(1);
    }
  }, [page]);

  const pagination = usePaperPagination({
    page,
    totalPages: TOTAL_CLIPBOARD_PAGES,
    setPage,
    onBackLevel: handleBackLevel,
  });

  const stowedSlips = clipboardState.slips.filter((s) => s.state === 'stowed');
  const openDeskCount = clipboardState.slips.filter((s) => s.state === 'open').length;
  const p1Pending = stowedSlips.filter((s) => s.stowContainer === 'o1_p1');
  const cmdModeClass = !isStowed && cmdLocked ? 'cmd-locked' : !isStowed && cmdHover ? 'cmd-peek' : '';

  return (
    <div
      className={`clipboard-textured-board field-clipboard-v2 ${isStowed ? 'is-stowed' : ''}`}
      data-testid="uio-panel"
      data-o1-state={isStowed ? 'stowed' : 'open'}
      data-ui-id="O1.BOARD"
      onContextMenu={pagination.handleContextMenu}
    >
      <div
        className={`clipboard-cmd-bookmark ${cmdModeClass}`}
        data-testid="cmd-bookmark"
        data-cmd-state={!isStowed && cmdLocked ? 'locked' : !isStowed && cmdHover ? 'peek' : 'stowed'}
        data-ui-id="O1.CMD"
        onMouseEnter={() => {
          if (!isStowed) setCmdHover(true);
        }}
        onMouseLeave={() => setCmdHover(false)}
      >
        <div
          className="placeholder-white-box cmd-bookmark-card"
          data-testid="cmd-bookmark-card"
          onClick={() => {
            if (!isStowed) setCmdLocked((v) => !v);
          }}
        >
          <span className="cmd-red-stripe" aria-hidden="true" />
          <span className="cmd-edge-tab" data-testid="cmd-bookmark-tab" data-ui-id="O1.CMD.TAB">
            <UiTag id="O1.CMD.TAB" />
            指挥
          </span>
          <div className="cmd-bookmark-body" data-ui-id="O1.CMD.BODY">
            <div className="cmd-slip-title">
              <UiTag id="O1.CMD" /> <strong><BakedInkText text="测试沙盘 · 指挥便签" role="title" seedKey="o1-cmd-title" /></strong>
            </div>
            <div className="cmd-slip-line">
              <UiTag id="O1.CMD.BODY" /> 编号：<span className="txt-typewriter">SANDBOX-01</span>
            </div>
            <div className="cmd-slip-line">用途：机制联调与单据流转测试</div>
            <div className="cmd-slip-line">
              口令：<span className="txt-typewriter">TEST-01</span>
            </div>
            <div className="cmd-hand-note">
              <BakedInkText text="手批：先核随身凭据，可疑车辆暂扣" role="brush" multiline seedKey="o1-cmd-hand" />
            </div>
          </div>
        </div>
      </div>

      <div className="o1-clamp-fixture" aria-hidden="true" />

      <div
        className="clipboard-clipped-sheet field-sheet-noscroll"
        data-testid="o1-clipped-sheet"
        data-ui-id="O1.SHEET"
        data-page={page}
        onWheel={pagination.handleWheel}
      >
        {page !== 1 && clipboardState.unseenPendingCount > 0 && (
          <button
            type="button"
            className="placeholder-white-box p1-corner-pending-hint"
            data-testid="p1-pending-hint"
            data-ui-id="O1.P1.HINT"
            onClick={() => setPage(1)}
          >
            <UiTag id="O1.P1.HINT" /> +{clipboardState.unseenPendingCount}
          </button>
        )}

        {page === 1 && (
          <div className="field-page-wrap p1-locked-layout" data-testid="clipboard-page-1" data-ui-id="O1.P1">
            <header className="field-page-hdr">
              <span className="field-page-title">
                <UiTag id="O1.BOARD" kind="win" />
                <UiTag id="O1.P1" /> <BakedInkText text="待签单据" role="title" seedKey="o1-p1-title" />
              </span>
              <span className="field-page-meta" data-testid="p1-desk-count" data-ui-id="O1.P1.CAPACITY">
                <UiTag id="O1.P1.CAPACITY" /> 桌面 {openDeskCount}
              </span>
            </header>

            <div className="p1-section-label">
              <UiTag id="O1.P1.PENDING" /> 待签 ({p1Pending.length})
            </div>

            <FreeStackSlipZone
              zoneId="O1.P1.PENDING"
              testId="p1-pending-zone"
              slips={p1Pending}
              emptyText="—"
              badgeMode="any"
              containerId="o1_p1"
              onOpenSlip={onOpenSlip}
              onMoveStowedSlip={onMoveStowedSlip}
              onRaiseStowedSlip={onRaiseStowedSlip}
              onTransferContainer={onTransferSlipContainer}
              onRequestShredSlip={onRequestShredSlip}
              onDropOnQSlot={onDropOnQSlot}
            />

            <div className="p1-fixed-dock">
              <span
                className="p1-shred-slot"
                data-testid="p1-shred-slot"
                data-ui-id="O1.P1.SHRED"
              >
                <UiTag id="O1.P1.SHRED" /> 销毁槽
              </span>
            </div>
          </div>
        )}

        <ClipboardRosterPages page={page} setPage={setPage} onCreateBusinessSlip={onCreateBusinessSlip} />

        <PaperPageCurls
          page={page}
          totalPages={TOTAL_CLIPBOARD_PAGES}
          onPrev={pagination.goPrev}
          onNext={pagination.goNext}
          prevUiId="O1.NAV.PREV"
          nextUiId="O1.NAV.NEXT"
        />
      </div>
    </div>
  );
};
