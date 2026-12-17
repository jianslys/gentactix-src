// GenTactix V2 frontend · F1.Z1 左栏：叠加平放的纯纸册子架（统一尺寸样式 · 点击或拖出真搬至 Z2）

import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import gsap from 'gsap';
import type { F1ReferenceDoc } from '../store/woodShutterStore';
import { UiTag } from './UiTag';

export interface FieldZ1RackProps {
  refs: F1ReferenceDoc[];
  onMoveRefToBench: (refId: string, pos?: { x: number; y: number }) => void;
  onReturnRefToRack: (refId: string) => void;
}

const BOOKLET_CODES: Record<string, string> = {
  'ref-decree': 'DOC-01',
  'ref-orbat': 'DOC-02',
  'ref-regulations': 'DOC-03',
  'ref-manual': 'DOC-04',
};

export const FieldZ1Rack: React.FC<FieldZ1RackProps> = ({
  refs,
  onMoveRefToBench,
  onReturnRefToRack,
}) => {
  const ghostRef = useRef<HTMLDivElement | null>(null);
  const suppressClickRef = useRef(false);
  const dragRef = useRef<{ refId: string; title: string; sx: number; sy: number; moved: boolean } | null>(null);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.moved && Math.hypot(ev.clientX - drag.sx, ev.clientY - drag.sy) >= 8) {
        drag.moved = true;
      }
      if (drag.moved && ghostRef.current) {
        ghostRef.current.textContent = `取出册子：${drag.title}`;
        ghostRef.current.style.visibility = 'visible';
        gsap.set(ghostRef.current, { x: ev.clientX + 10, y: ev.clientY + 10 });
      }
    };

    const onUp = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      if (ghostRef.current) ghostRef.current.style.visibility = 'hidden';
      if (!drag.moved) return;

      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      const z2El = document.querySelector<HTMLElement>('[data-testid="f1-z2-canvas"]');
      if (z2El) {
        const r = z2El.getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          ev.clientX >= r.left &&
          ev.clientX <= r.right &&
          ev.clientY >= r.top &&
          ev.clientY <= r.bottom
        ) {
          onMoveRefToBench(drag.refId, { x: ev.clientX - r.left - 80, y: ev.clientY - r.top - 24 });
          return;
        }
      }
      if (ev.clientX - drag.sx >= 50) {
        onMoveRefToBench(drag.refId);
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
  }, [onMoveRefToBench]);

  const stackedRefs = refs.filter((r) => r.location === 'z1_rack');
  const benchOutRefs = refs.filter((r) => r.location === 'z2_bench');

  return (
    <div className="f1-z1-rack" data-testid="f1-z1-rack">
      <div className="f1-zone-hdr">
        <UiTag id="F1.Z1" />
        <strong>法令 · 编制 · 条例 · 手册</strong>
        <span className="f1-zone-sub">{stackedRefs.length}</span>
      </div>

      <div className="f1-z1-scroll">
        <div className="f1-z1-stack" data-testid="f1-z1-stack">
          {stackedRefs.map((doc, idx) => {
            const stampLabel =
              doc.decreeRevision !== undefined
                ? `第${doc.decreeRevision}号令`
                : BOOKLET_CODES[doc.id] ?? 'DOC';
            return (
              <article
                key={doc.id}
                role="button"
                tabIndex={0}
                className="f1-z1-booklet"
                data-testid={`f1-z1-item-${doc.id}`}
                data-booklet-uniform="pure-paper"
                data-slide-side="right"
                data-ui-id={doc.uiId}
                style={{ zIndex: 2 + idx }}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  dragRef.current = {
                    refId: doc.id,
                    title: doc.title,
                    sx: e.clientX,
                    sy: e.clientY,
                    moved: false,
                  };
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  onMoveRefToBench(doc.id);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onMoveRefToBench(doc.id);
                  }
                }}
              >
                <div className="f1-z1-booklet-strip">
                  <span className="f1-z1-code" data-testid={doc.decreeRevision !== undefined ? 'f1-decree-rev' : undefined}>
                    {stampLabel}
                  </span>
                  <span className="f1-z1-tag">{doc.shortTag}</span>
                  <UiTag id={doc.uiId} />
                </div>
                <strong className="f1-z1-booklet-title">{doc.title}</strong>
                <span className="f1-z1-booklet-foot">第 {idx + 1} 册</span>
              </article>
            );
          })}
        </div>

        {benchOutRefs.length > 0 && (
          <div className="f1-z1-out-list" data-testid="f1-z1-out-list">
            {benchOutRefs.map((doc) => (
              <div
                key={doc.id}
                role="button"
                tabIndex={0}
                className="f1-z1-empty-slot"
                data-testid={`f1-z1-empty-${doc.id}`}
                data-ui-id={doc.uiId}
                onClick={() => onReturnRefToRack(doc.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onReturnRefToRack(doc.id);
                  }
                }}
              >
                <UiTag id={doc.uiId} />
                <span className="f1-z1-empty-title">{doc.title}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={ghostRef}
            className="placeholder-white-box f1-drag-ghost"
            data-testid="f1-z1-drag-ghost"
            style={{ visibility: 'hidden' }}
            aria-hidden="true"
          />,
          document.body,
        )}
    </div>
  );
};
