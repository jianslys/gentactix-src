// GenTactix V2 frontend · F1.Z2 中栏：万能自由工作台（Ref + GSAP 零重渲染拖拽 · 去网页按钮化跨容器流转）

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer, WalletMiscItem } from '../store/fieldClipboardStore';
import type { F1ReferenceDoc } from '../store/woodShutterStore';
import { SLIP_BY_ID } from './FieldSlipCatalog';
import { FieldZ2BookletCard } from './FieldZ2BookletCard';
import { FieldZ2SlipCard } from './FieldZ2SlipCard';
import {
  findQSlotAtPoint,
  findShredSlotAtPoint,
  findTransferContainerAtPoint,
  setShredSlotHot,
  setTransferTargetHot,
} from './FreeStackSlipZone';
import { UiTag } from './UiTag';

export interface FieldZ2WorkbenchProps {
  benchRefs: F1ReferenceDoc[];
  benchSlips: FieldSlipInstance[];
  benchMiscItems: WalletMiscItem[];
  onMoveRef: (refId: string, x: number, y: number) => void;
  onToggleRefFolded: (refId: string) => void;
  onReturnRefToZ1: (refId: string) => void;
  onCycleDecreeRule?: (ruleId: string) => void;
  onMoveSlip: (instanceId: string, x: number, y: number) => void;
  onToggleSlipFolded: (instanceId: string) => void;
  onReturnSlipToZ3: (instanceId: string) => void;
  onTransferSlipContainer?: (instanceId: string, target: SlipStowContainer) => void;
  onDropSlipOnQSlot?: (slotId: string, instanceId: string) => void;
  onChangeSlipField: (instanceId: string, fieldId: string, value: string) => void;
  onChangeSlipBody: (instanceId: string, bodyText: string) => void;
  onSignSlip: (instanceId: string) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onMoveMisc: (itemId: string, x: number, y: number) => void;
  onToggleMiscFolded: (itemId: string) => void;
  onReturnMiscToWallet: (itemId: string) => void;
}

type BenchDragKind = 'ref' | 'slip' | 'misc';

function isInsideAnySelector(selector: string, clientX: number, clientY: number): boolean {
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return true;
    }
  }
  return false;
}

export const FieldZ2Workbench: React.FC<FieldZ2WorkbenchProps> = ({
  benchRefs,
  benchSlips,
  benchMiscItems,
  onMoveRef,
  onToggleRefFolded,
  onReturnRefToZ1,
  onCycleDecreeRule,
  onMoveSlip,
  onToggleSlipFolded,
  onReturnSlipToZ3,
  onTransferSlipContainer,
  onDropSlipOnQSlot,
  onChangeSlipField,
  onChangeSlipBody,
  onSignSlip,
  onRequestShredSlip,
  onMoveMisc,
  onToggleMiscFolded,
  onReturnMiscToWallet,
}) => {
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const cardElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const pendingClearKeysRef = useRef<Set<string>>(new Set());
  const cachedRectsRef = useRef<{
    z2: DOMRect | null;
    shred: DOMRect | null;
    o1: DOMRect | null;
    o1a: DOMRect[];
  }>({ z2: null, shred: null, o1: null, o1a: [] });
  const hotStateRef = useRef<{ shred: boolean; target: 'o1_p1' | 'o1a_wallet' | null }>({
    shred: false,
    target: null,
  });
  const dragRef = useRef<{
    key: string;
    kind: BenchDragKind;
    id: string;
    title: string;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    dx: number;
    dy: number;
    moved: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    if (pendingClearKeysRef.current.size === 0) return;
    for (const key of Array.from(pendingClearKeysRef.current)) {
      const el = cardElMapRef.current.get(key);
      if (el) {
        gsap.set(el, { clearProps: 'x,y' });
        el.classList.remove('dragging');
        el.style.zIndex = '';
        el.style.opacity = '';
      }
      pendingClearKeysRef.current.delete(key);
    }
  }, [benchRefs, benchSlips, benchMiscItems]);

  useEffect(() => {
    const ptInRect = (r: DOMRect | null, x: number, y: number) =>
      Boolean(r && r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);

    const clearHoverFeedback = () => {
      if (hotStateRef.current.shred) {
        hotStateRef.current.shred = false;
        setShredSlotHot(false);
      }
      if (hotStateRef.current.target !== null) {
        hotStateRef.current.target = null;
        setTransferTargetHot(null);
      }
      if (ghostRef.current) ghostRef.current.style.visibility = 'hidden';
    };

    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.sx;
      const dy = ev.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      drag.moved = true;
      drag.dx = dx;
      drag.dy = dy;

      const rects = cachedRectsRef.current;
      let targetHint: 'o1_p1' | 'o1a_wallet' | null = null;
      let shredHot = false;
      if (drag.kind === 'slip') {
        shredHot = ptInRect(rects.shred, ev.clientX, ev.clientY);
        if (!shredHot) {
          if (rects.o1a.some((r) => ptInRect(r, ev.clientX, ev.clientY))) targetHint = 'o1a_wallet';
          else if (ptInRect(rects.o1, ev.clientX, ev.clientY)) targetHint = 'o1_p1';
        }
      } else if (drag.kind === 'misc') {
        if (rects.o1a.some((r) => ptInRect(r, ev.clientX, ev.clientY))) targetHint = 'o1a_wallet';
      }

      if (shredHot !== hotStateRef.current.shred) {
        hotStateRef.current.shred = shredHot;
        setShredSlotHot(shredHot);
      }
      if (targetHint !== hotStateRef.current.target) {
        hotStateRef.current.target = targetHint;
        setTransferTargetHot(targetHint);
      }

      const el = cardElMapRef.current.get(drag.key);
      if (el) {
        el.classList.add('dragging');
        el.style.zIndex = '90';
        gsap.set(el, { x: dx, y: dy });
      }

      const outsideZ2 = Boolean(rects.z2 && rects.z2.width > 0 && !ptInRect(rects.z2, ev.clientX, ev.clientY));
      const showGhost = outsideZ2 || shredHot || targetHint !== null;
      if (ghostRef.current) {
        if (showGhost) {
          const suffix = shredHot
            ? ' → 销毁'
            : targetHint === 'o1a_wallet'
              ? ' → 钱包 O1A'
              : targetHint === 'o1_p1'
                ? ' → 手写板 O1'
                : '';
          ghostRef.current.textContent = `${drag.title}${suffix}`;
          ghostRef.current.style.visibility = 'visible';
          gsap.set(ghostRef.current, { x: ev.clientX + 12, y: ev.clientY + 12 });
          if (el) el.style.opacity = '0.32';
        } else {
          ghostRef.current.style.visibility = 'hidden';
          if (el) el.style.opacity = '';
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      clearHoverFeedback();
      const el = cardElMapRef.current.get(drag.key);

      const resetEl = () => {
        if (el) {
          gsap.set(el, { clearProps: 'x,y' });
          el.classList.remove('dragging');
          el.style.zIndex = '';
          el.style.opacity = '';
        }
      };

      if (!drag.moved) {
        if (el) {
          el.style.zIndex = '';
          el.style.opacity = '';
        }
        return;
      }

      if (drag.kind === 'ref' && isInsideAnySelector('[data-testid="f1-slot-left"]', ev.clientX, ev.clientY)) {
        resetEl();
        onReturnRefToZ1(drag.id);
        return;
      }

      if (drag.kind === 'slip') {
        const hitSlotId = onDropSlipOnQSlot ? findQSlotAtPoint(ev.clientX, ev.clientY) : null;
        if (hitSlotId && onDropSlipOnQSlot) {
          resetEl();
          onDropSlipOnQSlot(hitSlotId, drag.id);
          return;
        }
        if (onRequestShredSlip && findShredSlotAtPoint(ev.clientX, ev.clientY)) {
          resetEl();
          onRequestShredSlip(drag.id);
          return;
        }
        const transferHit = findTransferContainerAtPoint(ev.clientX, ev.clientY, 'f1_z2');
        if (transferHit) {
          if ((transferHit.container === 'o1a_wallet' || transferHit.container === 'o1_p1') && onTransferSlipContainer) {
            resetEl();
            onTransferSlipContainer(drag.id, transferHit.container);
            return;
          }
          if (transferHit.container === 'f1_z3') {
            resetEl();
            onReturnSlipToZ3(drag.id);
            return;
          }
        }
      }

      if (
        drag.kind === 'misc' &&
        isInsideAnySelector('[data-ui-id="O1A.BODY"], [data-testid="o1a-wallet-toggle"]', ev.clientX, ev.clientY)
      ) {
        resetEl();
        onReturnMiscToWallet(drag.id);
        return;
      }

      pendingClearKeysRef.current.add(drag.key);
      const nx = drag.ox + drag.dx;
      const ny = drag.oy + drag.dy;
      if (drag.kind === 'ref') onMoveRef(drag.id, nx, ny);
      else if (drag.kind === 'slip') onMoveSlip(drag.id, nx, ny);
      else onMoveMisc(drag.id, nx, ny);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      clearHoverFeedback();
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [
    onDropSlipOnQSlot,
    onMoveMisc,
    onMoveRef,
    onMoveSlip,
    onRequestShredSlip,
    onReturnMiscToWallet,
    onReturnRefToZ1,
    onReturnSlipToZ3,
    onTransferSlipContainer,
  ]);

  const beginDrag = (
    e: React.PointerEvent,
    key: string,
    kind: BenchDragKind,
    id: string,
    title: string,
    ox: number,
    oy: number,
  ) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button, input, textarea, [data-no-drag="true"]')) return;
    e.stopPropagation();
    const el = cardElMapRef.current.get(key);
    if (el) el.style.zIndex = '90';
    const shredEl = document.querySelector<HTMLElement>('[data-testid="p1-shred-slot"]');
    const o1El = document.querySelector<HTMLElement>('[data-ui-id="O1.BOARD"]');
    const o1aEls = Array.from(document.querySelectorAll<HTMLElement>('[data-ui-id="O1A.BODY"], [data-testid="o1a-wallet-toggle"]'));
    cachedRectsRef.current = {
      z2: canvasRef.current ? canvasRef.current.getBoundingClientRect() : null,
      shred: shredEl ? shredEl.getBoundingClientRect() : null,
      o1: o1El ? o1El.getBoundingClientRect() : null,
      o1a: o1aEls.map((n) => n.getBoundingClientRect()),
    };
    dragRef.current = { key, kind, id, title, sx: e.clientX, sy: e.clientY, ox, oy, dx: 0, dy: 0, moved: false };
  };

  const totalCount = benchRefs.length + benchSlips.length + benchMiscItems.length;

  return (
    <div className="f1-z2-wrap" data-testid="f1-z2-workbench">
      <div className="f1-zone-hdr">
        <UiTag id="F1.Z2" />
        <strong>工作台</strong>
        <span className="f1-zone-sub" data-testid="f1-z2-count">
          {totalCount} 件
        </span>
      </div>

      <div ref={canvasRef} className="f1-z2-canvas" data-testid="f1-z2-canvas">
        {benchRefs.map((doc) => {
          const key = `ref:${doc.id}`;
          return (
            <FieldZ2BookletCard
              key={key}
              doc={doc}
              cardRef={(n) => {
                if (n) cardElMapRef.current.set(key, n);
                else cardElMapRef.current.delete(key);
              }}
              onBeginDrag={(e) => beginDrag(e, key, 'ref', doc.id, doc.title, doc.benchPos.x, doc.benchPos.y)}
              onToggleFolded={onToggleRefFolded}
              onReturnToZ1={onReturnRefToZ1}
              onCycleDecreeRule={onCycleDecreeRule}
            />
          );
        })}

        {benchSlips.map((inst) => {
          const key = `slip:${inst.instanceId}`;
          const slipTitle = SLIP_BY_ID[inst.slipTypeId]?.title ?? '单据';
          return (
            <FieldZ2SlipCard
              key={key}
              inst={inst}
              cardRef={(n) => {
                if (n) cardElMapRef.current.set(key, n);
                else cardElMapRef.current.delete(key);
              }}
              onBeginDrag={(e) => beginDrag(e, key, 'slip', inst.instanceId, slipTitle, inst.benchPos.x, inst.benchPos.y)}
              onToggleFolded={onToggleSlipFolded}
              onReturnToZ3={onReturnSlipToZ3}
              onChangeField={onChangeSlipField}
              onChangeBody={onChangeSlipBody}
              onSignSlip={onSignSlip}
            />
          );
        })}

        {benchMiscItems.map((item) => {
          const key = `misc:${item.id}`;
          return (
            <article
              key={key}
              ref={(n) => {
                if (n) cardElMapRef.current.set(key, n);
                else cardElMapRef.current.delete(key);
              }}
              className={`placeholder-white-box f1-bench-card kind-misc kind-${item.kind} ${item.folded ? 'folded' : 'expanded'}`}
              data-testid={`f1-bench-item-${item.id}`}
              data-folded={String(item.folded)}
              data-ui-id={`${item.uiId}.BENCH`}
              style={{ left: `${item.benchPos.x}px`, top: `${item.benchPos.y}px`, zIndex: item.benchZ }}
              onPointerDown={(e) => beginDrag(e, key, 'misc', item.id, item.name, item.benchPos.x, item.benchPos.y)}
              onContextMenu={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onReturnMiscToWallet(item.id);
              }}
              title="双击折叠/展开 · 右键或拖回 O1A 随身钱包"
            >
              <header
                className="f1-bench-card-hdr"
                data-testid={`f1-bench-hdr-${item.id}`}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onToggleMiscFolded(item.id);
                }}
              >
                <strong className="f1-bench-title">{item.name}</strong>
                <span className="f1-bench-formno">{item.folded ? '已折叠' : '私物'}</span>
              </header>
              {!item.folded && (
                <div className="f1-bench-card-body">
                  <div>{item.subtitle}</div>
                  {item.amountText && <strong className="o1a-misc-amt">{item.amountText}</strong>}
                </div>
              )}
            </article>
          );
        })}
      </div>
      {typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={ghostRef}
            className="placeholder-white-box f1-drag-ghost"
            data-testid="f1-z2-drag-ghost"
            style={{ visibility: 'hidden' }}
            aria-hidden="true"
          />,
          document.body,
        )}
    </div>
  );
};
