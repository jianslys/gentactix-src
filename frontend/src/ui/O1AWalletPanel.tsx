// GenTactix V2 frontend · 独立桌面随身皮钱包 O1A（与 O1 手写板完全解耦，常态停驻右上方露皮边角，手动拉出展开）

import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer, WalletMiscItem } from '../store/fieldClipboardStore';
import { FreeStackSlipZone } from './FreeStackSlipZone';
import { UiTag } from './UiTag';

export interface O1AWalletPanelProps {
  walletOpen: boolean;
  avoidRightO1?: boolean;
  onToggleWallet: () => void;
  onCloseWallet: () => void;
  walletSlips: FieldSlipInstance[];
  miscItems: WalletMiscItem[];
  onOpenSlip: (instanceId: string) => void;
  onMoveStowedSlip: (instanceId: string, x: number, y: number) => void;
  onRaiseStowedSlip: (instanceId: string) => void;
  onTransferSlipContainer?: (instanceId: string, target: SlipStowContainer, benchPos?: { x: number; y: number }) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onPlaceMiscOnBench?: (itemId: string, pos?: { x: number; y: number }) => void;
  onDropOnQSlot?: (slotId: string, instanceId: string) => void;
}

const canAnimate = (): boolean =>
  typeof window !== 'undefined' && typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent || '');

const STOW_REST_X = 190;
const STOW_HOVER_X = 170;

export const O1AWalletPanel: React.FC<O1AWalletPanelProps> = ({
  walletOpen,
  avoidRightO1 = false,
  onToggleWallet,
  onCloseWallet,
  walletSlips,
  miscItems,
  onOpenSlip,
  onMoveStowedSlip,
  onRaiseStowedSlip,
  onTransferSlipContainer,
  onRequestShredSlip,
  onPlaceMiscOnBench,
  onDropOnQSlot,
}) => {
  const stowBtnRef = useRef<HTMLButtonElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const ghostLabelRef = useRef<HTMLSpanElement | null>(null);
  const [peekHovered, setPeekHovered] = useState(false);
  const [customPos, setCustomPos] = useState<{ x: number; y: number } | null>(null);
  const prevOpenRef = useRef<boolean>(walletOpen);

  const miscDragRef = useRef<{
    itemId: string;
    name: string;
    sx: number;
    sy: number;
    moved: boolean;
  } | null>(null);
  const walletDragRef = useRef<{
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    lx: number;
    ly: number;
    moved: boolean;
  } | null>(null);
  const suppressMiscClickRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = walletOpen;

    if (!walletOpen) {
      setPeekHovered(false);
      if (canAnimate() && stowBtnRef.current) {
        if (wasOpen) {
          gsap.fromTo(
            stowBtnRef.current,
            { x: 40, rotation: 0 },
            { x: STOW_REST_X, rotation: -2.4, duration: 0.22, ease: 'power2.inOut', overwrite: 'auto' },
          );
        } else {
          gsap.set(stowBtnRef.current, { x: STOW_REST_X, rotation: -2.4 });
        }
      }
      return;
    }

    if (canAnimate() && bodyRef.current && !wasOpen) {
      gsap.fromTo(
        bodyRef.current,
        { x: 150, rotation: -1.6, opacity: 0.88 },
        { x: 0, rotation: 0, opacity: 1, duration: 0.25, ease: 'power3.out', overwrite: 'auto', clearProps: 'transform,opacity' },
      );
    }
  }, [walletOpen]);

  useEffect(() => {
    if (walletOpen || !canAnimate() || !stowBtnRef.current) return;
    gsap.to(stowBtnRef.current, {
      x: peekHovered ? STOW_HOVER_X : STOW_REST_X,
      rotation: peekHovered ? -0.9 : -2.4,
      duration: peekHovered ? 0.14 : 0.18,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }, [peekHovered, walletOpen]);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const wd = walletDragRef.current;
      if (wd && bodyRef.current) {
        const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
        const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
        const nx = Math.max(8, Math.min(vw - 320, wd.ox + (ev.clientX - wd.sx)));
        const ny = Math.max(54, Math.min(vh - 120, wd.oy + (ev.clientY - wd.sy)));
        wd.lx = nx;
        wd.ly = ny;
        wd.moved = wd.moved || Math.hypot(ev.clientX - wd.sx, ev.clientY - wd.sy) >= 6;
        if (wd.moved) {
          gsap.set(bodyRef.current, { x: nx - wd.ox, y: ny - wd.oy });
        }
      }

      const d = miscDragRef.current;
      if (!d) return;
      const moved = d.moved || Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) >= 8;
      if (!moved) return;
      d.moved = true;
      const ghost = ghostRef.current;
      if (ghost) {
        if (ghostLabelRef.current) ghostLabelRef.current.textContent = d.name;
        ghost.style.visibility = 'visible';
        gsap.set(ghost, { x: ev.clientX + 10, y: ev.clientY + 10 });
      }
    };

    const onUp = (ev: PointerEvent) => {
      const wd = walletDragRef.current;
      if (wd) {
        walletDragRef.current = null;
        if (bodyRef.current) gsap.set(bodyRef.current, { clearProps: 'x,y' });
        if (wd.moved) {
          setCustomPos({ x: Math.round(wd.lx), y: Math.round(wd.ly) });
        }
      }

      const d = miscDragRef.current;
      if (!d) return;
      miscDragRef.current = null;
      if (ghostRef.current) ghostRef.current.style.visibility = 'hidden';
      if (!d.moved) return;
      suppressMiscClickRef.current = d.itemId;
      window.setTimeout(() => {
        if (suppressMiscClickRef.current === d.itemId) suppressMiscClickRef.current = null;
      }, 0);

      const walletBody = document.querySelector<HTMLElement>('[data-ui-id="O1A.BODY"]');
      const wr = walletBody?.getBoundingClientRect();
      const insideWallet = Boolean(
        wr &&
          wr.width > 0 &&
          ev.clientX >= wr.left &&
          ev.clientX <= wr.right &&
          ev.clientY >= wr.top &&
          ev.clientY <= wr.bottom,
      );
      if (insideWallet) return;

      const z2 = document.querySelector<HTMLElement>('[data-testid="f1-z2-canvas"]');
      const zr = z2?.getBoundingClientRect();
      if (
        zr &&
        zr.width > 0 &&
        zr.height > 0 &&
        ev.clientX >= zr.left &&
        ev.clientX <= zr.right &&
        ev.clientY >= zr.top &&
        ev.clientY <= zr.bottom
      ) {
        onPlaceMiscOnBench?.(d.itemId, { x: ev.clientX - zr.left - 80, y: ev.clientY - zr.top - 18 });
      } else {
        onPlaceMiscOnBench?.(d.itemId);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [onPlaceMiscOnBench]);

  const openPlacementStyle: React.CSSProperties = customPos
    ? { left: `${customPos.x}px`, top: `${customPos.y}px`, right: 'auto' }
    : { top: '64px', right: avoidRightO1 ? '344px' : '68px' };

  return (
    <section
      className={`o1a-desk-dock ${walletOpen ? 'is-open' : 'is-stowed'}`}
      data-ui-id="O1A"
      data-testid="o1a-desk-dock"
      data-o1a-state={walletOpen ? 'open' : 'stowed'}
    >
      {!walletOpen && (
        <button
          ref={stowBtnRef}
          type="button"
          className="o1a-stowed-flap"
          data-testid="o1a-wallet-toggle"
          data-ui-id="O1A.TOGGLE"
          title="拉出随身皮钱包（独立查看证件与随身钱物）"
          onMouseEnter={() => setPeekHovered(true)}
          onMouseLeave={() => setPeekHovered(false)}
          onClick={onToggleWallet}
        >
          <span className="o1a-stowed-stamp">
            <UiTag id="O1A" kind="win" />
            <span>皮夹</span>
            <span className="o1a-stowed-count" data-testid="o1a-wallet-count">
              {walletSlips.length} 张 · {miscItems.length} 物
            </span>
          </span>
        </button>
      )}

      {walletOpen && (
        <div
          ref={bodyRef}
          className="o1a-wallet-body"
          data-testid="o1a-wallet-body"
          data-ui-id="O1A.BODY"
          style={openPlacementStyle}
        >
          <div
            className="o1a-wallet-body-hdr"
            title="按住皮革顶边可拖移 · 右侧钮扣推回桌边"
            onPointerDown={(e) => {
              if (e.button !== 0 || (e.target as HTMLElement | null)?.closest('button')) return;
              const r = bodyRef.current?.getBoundingClientRect();
              if (!r) return;
              walletDragRef.current = {
                sx: e.clientX,
                sy: e.clientY,
                ox: r.left,
                oy: r.top,
                lx: r.left,
                ly: r.top,
                moved: false,
              };
            }}
          >
            <span className="o1a-wallet-title">
              <UiTag id="O1A" kind="win" />
              <UiTag id="O1A.BODY" /> 随身皮夹
            </span>
            <span className="o1a-wallet-count" data-testid="o1a-wallet-count">
              {walletSlips.length} 张 · {miscItems.length} 物
            </span>
            <button
              type="button"
              className="paper-inline-btn mini o1a-stow-btn"
              data-testid="o1a-wallet-close"
              onClick={() => {
                setCustomPos(null);
                onCloseWallet();
              }}
            >
              推回桌边
            </button>
          </div>

          <FreeStackSlipZone
            zoneId="O1A.SLIPS"
            testId="o1a-wallet-stack"
            slips={walletSlips}
            emptyText="—"
            badgeMode="any"
            containerId="o1a_wallet"
            onOpenSlip={onOpenSlip}
            onMoveStowedSlip={onMoveStowedSlip}
            onRaiseStowedSlip={onRaiseStowedSlip}
            onTransferContainer={onTransferSlipContainer}
            onRequestShredSlip={onRequestShredSlip}
            onDropOnQSlot={onDropOnQSlot}
          />

          <div className="o1a-misc-compartment" data-testid="o1a-misc-compartment" data-ui-id="O1A.ITEMS">
            <div className="o1a-misc-hdr">
              <UiTag id="O1A.ITEMS" /> 钱与私物
            </div>
            <div className="o1a-misc-list">
              {miscItems.length === 0 ? (
                <span className="p1-empty-hint">—</span>
              ) : (
                miscItems.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={`placeholder-white-box o1a-misc-chip interactive kind-${item.kind}`}
                    data-testid={`o1a-misc-${item.id}`}
                    data-ui-id={item.uiId}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      miscDragRef.current = {
                        itemId: item.id,
                        name: item.name,
                        sx: e.clientX,
                        sy: e.clientY,
                        moved: false,
                      };
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (suppressMiscClickRef.current === item.id) {
                        suppressMiscClickRef.current = null;
                        return;
                      }
                      onPlaceMiscOnBench?.(item.id);
                    }}
                  >
                    <UiTag id={item.uiId} />
                    <strong>{item.name}</strong>
                    {item.amountText && <span className="o1a-misc-amt">{item.amountText}</span>}
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      <div
        ref={ghostRef}
        className="o1a-misc-drag-ghost"
        data-testid="o1a-misc-drag-ghost"
        style={{ visibility: 'hidden', pointerEvents: 'none', left: 0, top: 0 }}
      >
        <span ref={ghostLabelRef} />
      </div>
    </section>
  );
};
