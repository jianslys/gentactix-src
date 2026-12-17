// GenTactix V2 frontend · F1.Z3 右栏（10%）：紧凑叠纸摞 + 悬停实体纸自身向左滑出（绝不另起新窗）+ 拖出至 Z2

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer } from '../store/fieldClipboardStore';
import { SLIP_BY_ID } from './FieldSlipCatalog';
import {
  findQSlotAtPoint,
  findShredSlotAtPoint,
  findTransferContainerAtPoint,
  setShredSlotHot,
  setTransferTargetHot,
} from './FreeStackSlipZone';
import { UiTag } from './UiTag';

export interface FieldZ3PaperStackProps {
  slips: FieldSlipInstance[];
  onExtractSlipToBench: (instanceId: string, pos?: { x: number; y: number }) => void;
  onTransferSlipContainer?: (instanceId: string, target: SlipStowContainer) => void;
  onRequestShredSlip?: (instanceId: string) => void;
  onDropSlipOnQSlot?: (slotId: string, instanceId: string) => void;
}

export const FieldZ3PaperStack: React.FC<FieldZ3PaperStackProps> = ({
  slips,
  onExtractSlipToBench,
  onTransferSlipContainer,
  onRequestShredSlip,
  onDropSlipOnQSlot,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const suppressClickIdRef = useRef<string | null>(null);
  const dragRef = useRef<{
    instanceId: string;
    title: string;
    sx: number;
    sy: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) >= 8) {
        drag.moved = true;
        setHoveredId(null);
      }
      if (drag.moved && ghostRef.current) {
        const shredHot = Boolean(onRequestShredSlip && findShredSlotAtPoint(ev.clientX, ev.clientY));
        setShredSlotHot(shredHot);
        const hit = shredHot ? null : findTransferContainerAtPoint(ev.clientX, ev.clientY, 'f1_z3');
        const targetHint =
          hit?.container === 'o1a_wallet' || hit?.container === 'o1_p1' ? hit.container : null;
        setTransferTargetHot(targetHint);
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
      }
    };

    const onUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      setShredSlotHot(false);
      setTransferTargetHot(null);
      if (ghostRef.current) ghostRef.current.style.visibility = 'hidden';
      if (!drag.moved) return;

      suppressClickIdRef.current = drag.instanceId;
      window.setTimeout(() => {
        if (suppressClickIdRef.current === drag.instanceId) suppressClickIdRef.current = null;
      }, 0);

      const hitSlotId = onDropSlipOnQSlot ? findQSlotAtPoint(ev.clientX, ev.clientY) : null;
      if (hitSlotId && onDropSlipOnQSlot) {
        onDropSlipOnQSlot(hitSlotId, drag.instanceId);
        return;
      }
      if (onRequestShredSlip && findShredSlotAtPoint(ev.clientX, ev.clientY)) {
        onRequestShredSlip(drag.instanceId);
        return;
      }
      const transferHit = findTransferContainerAtPoint(ev.clientX, ev.clientY, 'f1_z3');
      if (transferHit) {
        if ((transferHit.container === 'o1a_wallet' || transferHit.container === 'o1_p1') && onTransferSlipContainer) {
          onTransferSlipContainer(drag.instanceId, transferHit.container);
          return;
        }
        if (transferHit.container === 'f1_z2') {
          onExtractSlipToBench(drag.instanceId, transferHit.benchPos);
          return;
        }
      }
      if (drag.sx - ev.clientX >= 40) {
        onExtractSlipToBench(drag.instanceId);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      setShredSlotHot(false);
      setTransferTargetHot(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [onDropSlipOnQSlot, onExtractSlipToBench, onRequestShredSlip, onTransferSlipContainer]);

  return (
    <div className="f1-z3-rack" data-testid="f1-z3-stack">
      <div className="f1-zone-hdr compact">
        <UiTag id="F1.Z3" />
        <strong>卷宗</strong>
        <span className="f1-zone-sub" data-testid="f1-z3-count">
          {slips.length} 份
        </span>
      </div>

      <div className="f1-z3-pile" data-testid="f1-z3-pile">
        {slips.length === 0 ? (
          <div className="f1-z3-empty">—</div>
        ) : (
          slips.map((inst, idx) => {
            const tpl = SLIP_BY_ID[inst.slipTypeId];
            const popped = hoveredId === inst.instanceId;
            return (
              <div
                key={inst.instanceId}
                className="f1-z3-slot"
                style={{ zIndex: popped ? 55 : 2 + idx }}
              >
                <div
                  role="button"
                  tabIndex={0}
                  className={`placeholder-white-box f1-z3-sheet style-${tpl.paperStyle} ${popped ? 'popped' : ''}`}
                  data-testid={`f1-z3-sheet-${inst.instanceId}`}
                  data-slip-id={tpl.id}
                  data-popped={String(popped)}
                  data-slide-side="left"
                  data-ui-id={`F1.Z3.${inst.instanceId}`}
                  onMouseEnter={() => setHoveredId(inst.instanceId)}
                  onMouseLeave={() => setHoveredId((cur) => (cur === inst.instanceId ? null : cur))}
                  onFocus={() => setHoveredId(inst.instanceId)}
                  onBlur={() => setHoveredId((cur) => (cur === inst.instanceId ? null : cur))}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    dragRef.current = {
                      instanceId: inst.instanceId,
                      title: tpl.title,
                      sx: e.clientX,
                      sy: e.clientY,
                      moved: false,
                    };
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (suppressClickIdRef.current === inst.instanceId) {
                      suppressClickIdRef.current = null;
                      return;
                    }
                    setHoveredId(null);
                    onExtractSlipToBench(inst.instanceId);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setHoveredId(null);
                      onExtractSlipToBench(inst.instanceId);
                    }
                  }}
                >
                  <div className="f1-z3-sheet-edge">
                    <span className="f1-z3-seq">#{idx + 1}</span>
                    <strong className="f1-z3-title">{tpl.title}</strong>
                    <span className="f1-z3-tag">{inst.boundLabel ?? tpl.code}</span>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={ghostRef}
            className="placeholder-white-box f1-drag-ghost"
            data-testid="f1-z3-drag-ghost"
            style={{ visibility: 'hidden' }}
            aria-hidden="true"
          />,
          document.body,
        )}
    </div>
  );
};
