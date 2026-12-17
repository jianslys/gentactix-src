// GenTactix V2 frontend · 自由散放纸堆区域组件（供 O1.P1.PENDING 与 O1A.BODY 共用）
// 交互约定（真 GSAP + Ref 零冲突架构）：
// 1. React 内联 style 绝不写入 transform，旋转与拖拽位移 100% 归 GSAP 管理，外部任意重渲染永不覆盖拖拽态；
// 2. 拖拽全程不触发 onRaiseStowedSlip（仅 DOM 临时置顶），松手后再提交置顶与落盘坐标，并由 useLayoutEffect 零闪回对齐；
// 3. 轻点（位移 < 8px）直接弹出摊开；拖出板外松手触发 GSAP back.out(1.4) 弹簧回弹。

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer } from '../store/fieldClipboardStore';
import { EXTERNAL_STAMP_META, SLIP_BY_ID } from './FieldSlipCatalog';
import { UiTag } from './UiTag';

export const FREE_STACK_DRAG_THRESHOLD_PX = 8;

export interface FreeStackSlipZoneProps {
  zoneId: string;
  testId: string;
  slips: FieldSlipInstance[];
  emptyText: string;
  badgeMode: 'pending' | 'signed' | 'any';
  /** 当前纸堆所属容器，支持跨区拖拽直转 O1 <-> O1A */
  containerId?: SlipStowContainer;
  onOpenSlip: (instanceId: string) => void;
  onMoveStowedSlip: (instanceId: string, x: number, y: number) => void;
  onRaiseStowedSlip: (instanceId: string) => void;
  onTransferContainer?: (instanceId: string, target: SlipStowContainer, benchPos?: { x: number; y: number }) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onDropOnQSlot?: (slotId: string, instanceId: string) => void;
}

export interface TransferDropHit {
  container: SlipStowContainer;
  benchPos?: { x: number; y: number };
}

/** 判断屏幕松手坐标是否命中 O1.P1 销毁槽（O1 停靠收起露边时禁用） */
export function findShredSlotAtPoint(clientX: number, clientY: number): boolean {
  const el = document.querySelector<HTMLElement>('[data-testid="p1-shred-slot"]');
  if (!el) return false;
  if (el.closest('[data-o1-state="stowed"]')) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom;
}

/** 拖拽经过销毁槽时高亮槽位 */
export function setShredSlotHot(hot: boolean): void {
  const el = document.querySelector<HTMLElement>('[data-testid="p1-shred-slot"]');
  if (!el) return;
  if (hot) el.classList.add('shred-hot');
  else el.classList.remove('shred-hot');
}

function hitSelectorRect(selector: string, clientX: number, clientY: number): DOMRect | null {
  const els = Array.from(document.querySelectorAll<HTMLElement>(selector));
  for (const el of els) {
    if (el.closest('[data-o1-state="stowed"]')) continue;
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0 && clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return r;
    }
  }
  return null;
}

/** 拖拽经过 O1 / O1A 接纳区时高亮边框提示 */
export function setTransferTargetHot(target: 'o1_p1' | 'o1a_wallet' | null): void {
  const o1Boards = document.querySelectorAll<HTMLElement>('[data-ui-id="O1.BOARD"]');
  for (const el of Array.from(o1Boards)) {
    if (target === 'o1_p1' && !el.closest('[data-o1-state="stowed"]')) el.classList.add('o1-drop-hot');
    else el.classList.remove('o1-drop-hot');
  }
  const o1aEls = document.querySelectorAll<HTMLElement>('[data-ui-id="O1A.BODY"], [data-testid="o1a-wallet-toggle"]');
  for (const el of Array.from(o1aEls)) {
    if (target === 'o1a_wallet') el.classList.add('o1a-drop-hot');
    else el.classList.remove('o1a-drop-hot');
  }
}

/**
 * 按视觉层级从高到低判定跨容器落点（带顶层遮挡守卫，绝不穿透高层 O1/O1A 误吸进底层 F1）：
 * 1) O1A 随身钱包（最高）
 * 2) O1 手写板整板 / 首页待办区（无论当前翻到第几页均可接纳）
 * 3) F1.Z3 / F1.Z2（仅当坐标不在 O1/O1A 遮挡内，且 F1 未收折到最底边时生效）
 */
export function findTransferContainerAtPoint(
  clientX: number,
  clientY: number,
  exclude?: SlipStowContainer,
): TransferDropHit | null {
  if (hitSelectorRect('[data-ui-id="O1A.BODY"], [data-testid="o1a-wallet-toggle"]', clientX, clientY)) {
    return exclude === 'o1a_wallet' ? null : { container: 'o1a_wallet' };
  }

  if (hitSelectorRect('[data-testid="p1-pending-zone"], [data-ui-id="O1.BOARD"]', clientX, clientY)) {
    return exclude === 'o1_p1' ? null : { container: 'o1_p1' };
  }

  const f1Board = document.querySelector<HTMLElement>('[data-testid="f1-wood-shutter"]');
  const f1Rect = f1Board?.getBoundingClientRect();
  if (f1Rect && f1Rect.height > 0) {
    const ratioAttr = f1Board?.getAttribute('data-shutter-open-ratio');
    const ratio = ratioAttr !== null && ratioAttr !== undefined ? Number(ratioAttr) : 1;
    if (clientY < f1Rect.top || (Number.isFinite(ratio) && ratio <= 0.02)) {
      return null;
    }
  }

  if (exclude !== 'f1_z3' && hitSelectorRect('[data-testid="f1-slot-right"]', clientX, clientY)) {
    return { container: 'f1_z3' };
  }

  if (exclude !== 'f1_z2') {
    const z2Rect = hitSelectorRect('[data-testid="f1-z2-canvas"]', clientX, clientY);
    if (z2Rect) {
      return {
        container: 'f1_z2',
        benchPos: { x: clientX - z2Rect.left - 120, y: clientY - z2Rect.top - 24 },
      };
    }
  }

  return null;
}

/** 根据屏幕松手坐标查找是否命中对面 Q1/Q2 盘查清单槽位 */
export function findQSlotAtPoint(clientX: number, clientY: number): string | null {
  const slots = document.querySelectorAll<HTMLElement>('[data-q-slot-id]');
  for (const el of Array.from(slots)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
      return el.getAttribute('data-q-slot-id');
    }
  }
  return null;
}

export const FreeStackSlipZone: React.FC<FreeStackSlipZoneProps> = ({
  zoneId,
  testId,
  slips,
  emptyText,
  badgeMode,
  containerId,
  onOpenSlip,
  onMoveStowedSlip,
  onRaiseStowedSlip,
  onTransferContainer,
  onRequestShredSlip,
  onDropOnQSlot,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const slipElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const pendingClearIdsRef = useRef<Set<string>>(new Set());
  const suppressClickIdRef = useRef<string | null>(null);
  const shredRectRef = useRef<DOMRect | null>(null);
  const shredHotRef = useRef<boolean>(false);
  const dragRef = useRef<{
    instanceId: string;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
    dx: number;
    dy: number;
    origRot: number;
    moved: boolean;
  } | null>(null);

  // 由 GSAP 统一维护纸条静止旋转角 & 落盘坐标后的零闪回 transform 复位
  useLayoutEffect(() => {
    const activeDragId = dragRef.current?.instanceId;
    for (const inst of slips) {
      if (inst.instanceId === activeDragId) continue;
      const el = slipElMapRef.current.get(inst.instanceId);
      if (!el) continue;
      if (pendingClearIdsRef.current.has(inst.instanceId)) {
        pendingClearIdsRef.current.delete(inst.instanceId);
        gsap.set(el, { x: 0, y: 0, rotation: inst.stackRot });
        el.classList.remove('dragging');
        el.classList.add('snapping');
        el.style.zIndex = '';
      } else if (!gsap.isTweening(el)) {
        gsap.set(el, { rotation: inst.stackRot });
      }
    }
  }, [slips]);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.sx;
      const dy = ev.clientY - drag.sy;
      const moved = drag.moved || Math.hypot(dx, dy) >= FREE_STACK_DRAG_THRESHOLD_PX;
      if (!moved) return;
      drag.moved = true;
      drag.dx = dx;
      drag.dy = dy;
      const el = slipElMapRef.current.get(drag.instanceId);
      if (el) {
        gsap.killTweensOf(el);
        el.classList.add('dragging');
        el.classList.remove('snapping');
        el.style.zIndex = '120';
        gsap.set(el, { x: dx, y: dy, rotation: 0 });
      }
      if (onRequestShredSlip) {
        const sr = shredRectRef.current;
        const hot = Boolean(
          sr && sr.width > 0 && sr.height > 0 && ev.clientX >= sr.left && ev.clientX <= sr.right && ev.clientY >= sr.top && ev.clientY <= sr.bottom,
        );
        if (hot !== shredHotRef.current) {
          shredHotRef.current = hot;
          setShredSlotHot(hot);
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      shredRectRef.current = null;
      if (shredHotRef.current) {
        shredHotRef.current = false;
        setShredSlotHot(false);
      }
      suppressClickIdRef.current = drag.instanceId;
      const el = slipElMapRef.current.get(drag.instanceId);

      if (!drag.moved) {
        if (el) el.style.zIndex = '';
        onRaiseStowedSlip(drag.instanceId);
        onOpenSlip(drag.instanceId);
      } else {
        const hitShred = Boolean(onRequestShredSlip && findShredSlotAtPoint(ev.clientX, ev.clientY));
        const hitSlotId = !hitShred && onDropOnQSlot ? findQSlotAtPoint(ev.clientX, ev.clientY) : null;
        const hitTransfer =
          !hitShred && !hitSlotId && onTransferContainer
            ? findTransferContainerAtPoint(ev.clientX, ev.clientY, containerId)
            : null;
        if (hitShred && onRequestShredSlip) {
          if (el) {
            el.classList.remove('dragging');
            el.style.zIndex = '';
            gsap.set(el, { x: 0, y: 0, rotation: drag.origRot });
          }
          onRequestShredSlip(drag.instanceId);
        } else if (hitSlotId && onDropOnQSlot) {
          if (el) {
            el.classList.remove('dragging');
            el.style.zIndex = '';
            gsap.set(el, { x: 0, y: 0, rotation: drag.origRot });
          }
          onDropOnQSlot(hitSlotId, drag.instanceId);
        } else if (hitTransfer && onTransferContainer) {
          if (el) {
            el.classList.remove('dragging');
            el.style.zIndex = '';
            gsap.set(el, { x: 0, y: 0, rotation: drag.origRot });
          }
          onTransferContainer(drag.instanceId, hitTransfer.container, hitTransfer.benchPos);
        } else {
          const cx = drag.ox + drag.dx;
          const cy = drag.oy + drag.dy;
          const box = containerRef.current?.getBoundingClientRect();
          const hasRealBox = Boolean(box && box.width > 0 && box.height > 0);
          let insideBounds: boolean;
          if (hasRealBox && box) {
            const boardEl = containerRef.current?.closest('[data-ui-id="O1.BOARD"], [data-ui-id="O1A.BODY"]');
            const boundRect = boardEl ? boardEl.getBoundingClientRect() : box;
            insideBounds =
              ev.clientX >= boundRect.left &&
              ev.clientX <= boundRect.right &&
              ev.clientY >= boundRect.top &&
              ev.clientY <= boundRect.bottom;
          } else {
            insideBounds = cx >= -10 && cx <= 260 && cy >= -10 && cy <= 240;
          }

          if (insideBounds) {
            pendingClearIdsRef.current.add(drag.instanceId);
            onRaiseStowedSlip(drag.instanceId);
            onMoveStowedSlip(drag.instanceId, cx, cy);
          } else if (el) {
            el.classList.remove('dragging');
            el.classList.add('snapping');
            el.style.zIndex = '';
            gsap.to(el, {
              x: 0,
              y: 0,
              rotation: drag.origRot,
              duration: 0.14,
              ease: 'power2.out',
            });
          }
        }
      }
      window.setTimeout(() => {
        suppressClickIdRef.current = null;
      }, 0);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [containerId, onDropOnQSlot, onMoveStowedSlip, onOpenSlip, onRaiseStowedSlip, onRequestShredSlip, onTransferContainer]);

  return (
    <div ref={containerRef} className="free-stack-canvas" data-testid={testId} data-ui-id={zoneId}>
      {slips.length === 0 ? (
        <div className="p1-empty-hint">{emptyText}</div>
      ) : (
        slips.map((inst) => {
          const tpl = SLIP_BY_ID[inst.slipTypeId];
          return (
            <div
              key={inst.instanceId}
              ref={(node) => {
                if (node) slipElMapRef.current.set(inst.instanceId, node);
                else slipElMapRef.current.delete(inst.instanceId);
              }}
              role="button"
              tabIndex={0}
              className={`free-stack-slip paper-style-${tpl.paperStyle} ${
                inst.oneWayMeasure
                  ? 'stack-measure'
                  : (badgeMode === 'any' ? inst.signed : badgeMode === 'signed')
                    ? 'stack-signed'
                    : 'stack-pending'
              } snapping`}
              data-testid={`slip-stub-${inst.instanceId}`}
              data-slip-id={tpl.id}
              data-slip-code={tpl.code}
              data-ui-id={tpl.id}
              style={{
                left: `${inst.stackPos.x}px`,
                top: `${inst.stackPos.y}px`,
                zIndex: inst.stackZ,
              }}
              title="不限范围随意拖动（松手在板外自动弹回原位）· 盘查时可直接拖入对面槽位 · 轻点摊开"
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                if (onRequestShredSlip) {
                  const shredEl = document.querySelector<HTMLElement>('[data-testid="p1-shred-slot"]');
                  shredRectRef.current = shredEl ? shredEl.getBoundingClientRect() : null;
                }
                const el = slipElMapRef.current.get(inst.instanceId);
                if (el) el.style.zIndex = '120';
                dragRef.current = {
                  instanceId: inst.instanceId,
                  sx: e.clientX,
                  sy: e.clientY,
                  ox: inst.stackPos.x,
                  oy: inst.stackPos.y,
                  dx: 0,
                  dy: 0,
                  origRot: inst.stackRot,
                  moved: false,
                };
              }}
              onClick={(e) => {
                if (suppressClickIdRef.current === inst.instanceId) {
                  suppressClickIdRef.current = null;
                  return;
                }
                e.stopPropagation();
                onOpenSlip(inst.instanceId);
              }}
            >
              <span className="stagger-slip-main">
                <UiTag id={tpl.id} /> <strong>{tpl.title}</strong>
                {inst.boundLabel && <em className="stagger-bound">· {inst.boundLabel}</em>}
              </span>
              <span className="stagger-right-marks">
                {inst.requiredStamps.map((dept) => {
                  const meta = EXTERNAL_STAMP_META[dept];
                  const hasStamp = inst.appliedStamps.includes(dept);
                  return (
                    <span
                      key={dept}
                      className={`mini-ink-dot shape-${meta.shape} ${hasStamp ? 'filled' : 'missing'}`}
                      style={{ borderColor: meta.color, backgroundColor: hasStamp ? meta.color : 'transparent' }}
                      title={hasStamp ? `已盖 ${meta.shortLabel}` : `缺少 ${meta.shortLabel}`}
                    />
                  );
                })}
                <span
                  className={`stagger-badge ${
                    inst.oneWayMeasure
                      ? 'measure'
                      : (badgeMode === 'any' ? inst.signed : badgeMode === 'signed')
                        ? 'signed'
                        : 'pending'
                  }`}
                >
                  {inst.oneWayMeasure
                    ? '已生效回执'
                    : (badgeMode === 'any' ? inst.signed : badgeMode === 'signed')
                      ? '已签'
                      : '未签'}
                </span>
              </span>
            </div>
          );
        })
      )}
    </div>
  );
};
