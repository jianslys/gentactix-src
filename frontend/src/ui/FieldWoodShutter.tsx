// GenTactix V2 frontend · 真实视图底部独立木板卷帘大表（F1 · Z1 / Z2 / Z3）
// 1. 仅在真实视图（field）底边出现，拉手支持无级拖拽并平滑三档吸附（0 / 0.5 / 1），单击直接切换全开/收起；
// 2. O1 右驻展开时自动让出右侧栏位（avoid-o1），确保 Z3 纸摞与 O1 并排直拖零遮挡；
// 3. 拖拽全程用 Ref + GSAP 驱动 translateY，零 React 重渲染。

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer, WalletMiscItem } from '../store/fieldClipboardStore';
import type { F1ReferenceDoc } from '../store/woodShutterStore';
import { FieldZ1Rack } from './FieldZ1Rack';
import { FieldZ2Workbench } from './FieldZ2Workbench';
import { FieldZ3PaperStack } from './FieldZ3PaperStack';
import { applyShutterDragLag, pulseF1Accessories } from './secondaryMotion';
import { UiTag } from './UiTag';

export const F1_HANDLE_HEIGHT_PX = 28;
export const F1_DEFAULT_W1_HEIGHT_PX = 53;

export interface FieldWoodShutterProps {
  /** 可选：跨视图切换（M 键）时记忆当前露出高度比例（0=收底，1=顶到 W1） */
  savedOpenRatioRef?: React.MutableRefObject<number>;
  /** 外部请求至少半幅滑开 F1（如点击 O1A 钱包私物放入 Z2 时） */
  ensureHalfOpenToken?: number;
  /** O1 右驻展开时避让右侧 336px，不遮挡 O1 夹板 */
  avoidRightRail?: boolean;
  refs: F1ReferenceDoc[];
  benchSlips: FieldSlipInstance[];
  z3Slips: FieldSlipInstance[];
  benchMiscItems: WalletMiscItem[];
  onMoveRefToBench: (refId: string, pos?: { x: number; y: number }) => void;
  onReturnRefToRack: (refId: string) => void;
  onMoveBenchRef: (refId: string, x: number, y: number) => void;
  onToggleBenchRefFolded: (refId: string) => void;
  onCycleDecreeRule?: (ruleId: string) => void;
  onExtractZ3SlipToBench: (instanceId: string, pos?: { x: number; y: number }) => void;
  onMoveBenchSlip: (instanceId: string, x: number, y: number) => void;
  onToggleBenchSlipFolded: (instanceId: string) => void;
  onReturnSlipToZ3: (instanceId: string) => void;
  onTransferSlipContainer?: (instanceId: string, target: SlipStowContainer) => void;
  onDropSlipOnQSlot?: (slotId: string, instanceId: string) => void;
  onChangeBenchSlipField: (instanceId: string, fieldId: string, value: string) => void;
  onChangeBenchSlipBody: (instanceId: string, bodyText: string) => void;
  onSignBenchSlip: (instanceId: string) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onMoveBenchMisc: (itemId: string, x: number, y: number) => void;
  onToggleBenchMiscFolded: (itemId: string) => void;
  onReturnMiscToWallet: (itemId: string) => void;
}

function measureTopBoundPx(): number {
  if (typeof document === 'undefined') return F1_DEFAULT_W1_HEIGHT_PX;
  const w1 = document.querySelector<HTMLElement>('[data-testid="top-control-bar"]');
  if (w1) {
    const bottom = Math.round(w1.getBoundingClientRect().bottom);
    if (bottom > 0) return bottom;
  }
  return F1_DEFAULT_W1_HEIGHT_PX;
}

function measureViewportHeightPx(): number {
  if (typeof window === 'undefined') return 720;
  return window.innerHeight > 0 ? window.innerHeight : 720;
}

export const FieldWoodShutter: React.FC<FieldWoodShutterProps> = ({
  savedOpenRatioRef,
  ensureHalfOpenToken = 0,
  avoidRightRail = false,
  refs,
  benchSlips,
  z3Slips,
  benchMiscItems,
  onMoveRefToBench,
  onReturnRefToRack,
  onMoveBenchRef,
  onToggleBenchRefFolded,
  onCycleDecreeRule,
  onExtractZ3SlipToBench,
  onMoveBenchSlip,
  onToggleBenchSlipFolded,
  onReturnSlipToZ3,
  onTransferSlipContainer,
  onDropSlipOnQSlot,
  onChangeBenchSlipField,
  onChangeBenchSlipBody,
  onSignBenchSlip,
  onRequestShredSlip,
  onMoveBenchMisc,
  onToggleBenchMiscFolded,
  onReturnMiscToWallet,
}) => {
  const clipRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLElement | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);

  const metricsRef = useRef<{ topBoundPx: number; boardHeightPx: number; maxY: number }>({
    topBoundPx: F1_DEFAULT_W1_HEIGHT_PX,
    boardHeightPx: 720 - F1_DEFAULT_W1_HEIGHT_PX,
    maxY: 720 - F1_DEFAULT_W1_HEIGHT_PX - F1_HANDLE_HEIGHT_PX,
  });

  const currentYRef = useRef<number>(metricsRef.current.maxY);
  const dragRef = useRef<{ startClientY: number; lastClientY: number; startY: number; moved: boolean } | null>(null);

  const writeRatioAttrs = (y: number, maxY: number, ratio: number) => {
    const roundedY = Math.round(y);
    const board = boardRef.current;
    if (board) {
      board.setAttribute('data-shutter-y', String(roundedY));
      board.setAttribute('data-shutter-max-y', String(maxY));
      board.setAttribute('data-shutter-open-ratio', String(Number(ratio.toFixed(4))));
    }
    if (handleRef.current) {
      handleRef.current.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    }
  };

  const applyShutterY = (rawY: number) => {
    const { maxY } = metricsRef.current;
    const clampedY = Math.max(0, Math.min(maxY, Math.round(rawY)));
    currentYRef.current = clampedY;
    const ratio = maxY > 0 ? Number(((maxY - clampedY) / maxY).toFixed(4)) : 0;
    if (savedOpenRatioRef) savedOpenRatioRef.current = ratio;
    const board = boardRef.current;
    if (board) gsap.set(board, { y: clampedY });
    writeRatioAttrs(clampedY, maxY, ratio);
  };

  const animateShutterToRatio = (rawRatio: number) => {
    const { maxY } = metricsRef.current;
    const ratio = Math.max(0, Math.min(1, rawRatio));
    const targetY = Math.round(maxY * (1 - ratio));
    const dir: -1 | 1 = targetY < currentYRef.current ? -1 : 1;
    currentYRef.current = targetY;
    if (savedOpenRatioRef) savedOpenRatioRef.current = ratio;
    writeRatioAttrs(targetY, maxY, ratio);
    const board = boardRef.current;
    if (board) {
      gsap.to(board, {
        y: targetY,
        duration: 0.15,
        ease: 'power3.out',
        overwrite: 'auto',
      });
      pulseF1Accessories(board, dir);
    }
  };

  const syncLayoutBounds = (preserveRatio: boolean) => {
    const topBoundPx = measureTopBoundPx();
    const vh = measureViewportHeightPx();
    const boardHeightPx = Math.max(F1_HANDLE_HEIGHT_PX, vh - topBoundPx);
    const maxY = Math.max(0, boardHeightPx - F1_HANDLE_HEIGHT_PX);

    const prevMaxY = metricsRef.current.maxY;
    const prevRatio =
      preserveRatio && prevMaxY > 0
        ? Math.max(0, Math.min(1, (prevMaxY - currentYRef.current) / prevMaxY))
        : (savedOpenRatioRef?.current ?? 0);

    metricsRef.current = { topBoundPx, boardHeightPx, maxY };

    if (clipRef.current) {
      clipRef.current.style.top = `${topBoundPx}px`;
    }
    applyShutterY(maxY * (1 - prevRatio));
  };

  useLayoutEffect(() => {
    syncLayoutBounds(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (ensureHalfOpenToken <= 0) return;
    const { maxY } = metricsRef.current;
    if (maxY <= 0) return;
    const curRatio = (maxY - currentYRef.current) / maxY;
    if (curRatio >= 0.35) return;
    const targetY = Math.round(maxY * 0.45);
    const board = boardRef.current;
    currentYRef.current = targetY;
    if (savedOpenRatioRef) savedOpenRatioRef.current = 0.55;
    if (board) {
      gsap.to(board, {
        y: targetY,
        duration: 0.15,
        ease: 'power2.out',
        onComplete: () => applyShutterY(targetY),
      });
      board.setAttribute('data-shutter-open-ratio', '0.55');
      pulseF1Accessories(board, -1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ensureHalfOpenToken]);

  useEffect(() => {
    const onResize = () => syncLayoutBounds(true);

    const onPointerMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dy = ev.clientY - drag.startClientY;
      const stepVy = ev.clientY - drag.lastClientY;
      drag.lastClientY = ev.clientY;
      if (!drag.moved && Math.abs(dy) >= 6) drag.moved = true;
      if (drag.moved) {
        applyShutterY(drag.startY + dy);
        applyShutterDragLag(boardRef.current, -stepVy);
      }
    };

    const onPointerUp = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      boardRef.current?.classList.remove('dragging');
      const { maxY } = metricsRef.current;
      const curRatio = maxY > 0 ? (maxY - currentYRef.current) / maxY : 0;
      if (!drag.moved) {
        animateShutterToRatio(curRatio < 0.5 ? 1 : 0);
        return;
      }
      const snapped = curRatio < 0.25 ? 0 : curRatio < 0.75 ? 0.5 : 1;
      animateShutterToRatio(snapped);
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={clipRef}
      className={`f1-shutter-clip-frame ${avoidRightRail ? 'avoid-o1' : ''}`}
      data-testid="f1-shutter-clip"
      data-avoid-o1={String(Boolean(avoidRightRail))}
      style={{ top: `${F1_DEFAULT_W1_HEIGHT_PX}px` }}
    >
      <section
        ref={boardRef}
        className="f1-wood-board"
        data-testid="f1-wood-shutter"
        data-ui-id="F1"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          ref={handleRef}
          className="f1-shutter-handle"
          data-testid="f1-shutter-handle"
          data-ui-id="F1.HANDLE"
          role="slider"
          aria-label="真实视图底边木板卷帘拉手"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          tabIndex={0}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            if (boardRef.current) gsap.killTweensOf(boardRef.current);
            dragRef.current = {
              startClientY: e.clientY,
              lastClientY: e.clientY,
              startY: currentYRef.current,
              moved: false,
            };
            boardRef.current?.classList.add('dragging');
          }}
        >
          <UiTag id="F1" kind="win" />
          <UiTag id="F1.HANDLE" />
          <span className="f1-handle-grip" aria-hidden="true" />
        </div>

        <div className="f1-wood-slots" data-testid="f1-wood-slots">
          <div className="f1-slot-col f1-slot-left" data-testid="f1-slot-left" data-ui-id="F1.Z1">
            <div className="f1-yellow-box f1-yellow-z1">
              <FieldZ1Rack
                refs={refs}
                onMoveRefToBench={onMoveRefToBench}
                onReturnRefToRack={onReturnRefToRack}
              />
            </div>
          </div>
          <div className="f1-slot-col f1-slot-center" data-testid="f1-slot-center" data-ui-id="F1.Z2">
            <div className="f1-yellow-box f1-yellow-z2">
              <FieldZ2Workbench
                benchRefs={refs.filter((r) => r.location === 'z2_bench')}
                benchSlips={benchSlips}
                benchMiscItems={benchMiscItems}
                onMoveRef={onMoveBenchRef}
                onToggleRefFolded={onToggleBenchRefFolded}
                onReturnRefToZ1={onReturnRefToRack}
                onCycleDecreeRule={onCycleDecreeRule}
                onMoveSlip={onMoveBenchSlip}
                onToggleSlipFolded={onToggleBenchSlipFolded}
                onReturnSlipToZ3={onReturnSlipToZ3}
                onTransferSlipContainer={onTransferSlipContainer}
                onDropSlipOnQSlot={onDropSlipOnQSlot}
                onChangeSlipField={onChangeBenchSlipField}
                onChangeSlipBody={onChangeBenchSlipBody}
                onSignSlip={onSignBenchSlip}
                onRequestShredSlip={onRequestShredSlip}
                onMoveMisc={onMoveBenchMisc}
                onToggleMiscFolded={onToggleBenchMiscFolded}
                onReturnMiscToWallet={onReturnMiscToWallet}
              />
            </div>
          </div>
          <div className="f1-slot-col f1-slot-right" data-testid="f1-slot-right" data-ui-id="F1.Z3">
            <div className="f1-yellow-box f1-yellow-z3">
              <FieldZ3PaperStack
                slips={z3Slips}
                onExtractSlipToBench={onExtractZ3SlipToBench}
                onTransferSlipContainer={onTransferSlipContainer}
                onRequestShredSlip={onRequestShredSlip}
                onDropSlipOnQSlot={onDropSlipOnQSlot}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
