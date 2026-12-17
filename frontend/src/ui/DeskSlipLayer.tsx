// GenTactix V2 frontend · 独立桌面滞留文书层（O1.DESK_LAYER）
// 纯物理化交互：右上角实拍金属回形针唯一收回入口（零顶边网页胶囊）；所有跨容器流转（O1/O1A/Z2/Z3/Q槽/销毁槽）100% 物理拖拽。

import React, { useEffect, useLayoutEffect, useRef } from 'react';
import gsap from 'gsap';
import type { FieldSlipInstance, SlipStowContainer } from '../store/fieldClipboardStore';
import { uiAssetUrl, useUiSkin } from '../store/uiSkinStore';
import { EXTERNAL_STAMP_META, SLIP_BY_ID } from './FieldSlipCatalog';
import {
  findQSlotAtPoint,
  findShredSlotAtPoint,
  findTransferContainerAtPoint,
  setShredSlotHot,
} from './FreeStackSlipZone';
import { pulseStampConfirm } from './secondaryMotion';
import { BakedInkInput, BakedInkText, BakedInkTextarea } from './BakedInkText';
import { UiTag } from './UiTag';

export interface DeskSlipLayerProps {
  openSlips: FieldSlipInstance[];
  clipboardOpen: boolean;
  onFocusSlip: (instanceId: string) => void;
  onMoveSlip: (instanceId: string, x: number, y: number) => void;
  onChangeField: (instanceId: string, fieldId: string, value: string) => void;
  onChangeBody: (instanceId: string, bodyText: string) => void;
  onSignSlip: (instanceId: string) => void;
  onRequestShredSlip: (instanceId: string) => void;
  onClipStowSlip: (instanceId: string) => void;
  onTransferContainer?: (instanceId: string, target: SlipStowContainer, benchPos?: { x: number; y: number }) => void;
  onDropOnQSlot?: (slotId: string, instanceId: string) => void;
}

const RedStarCrest: React.FC = () => (
  <svg width="30" height="30" viewBox="0 0 64 64" className="desk-slip-crest" aria-hidden="true">
    <circle cx="32" cy="32" r="22" fill="none" stroke="#8c3b32" strokeWidth="3.2" strokeDasharray="5 3" />
    <circle cx="32" cy="32" r="16" fill="none" stroke="#8c3b32" strokeWidth="1.4" />
    <polygon
      points="32,12 37.5,25.5 52,26.5 40.8,35.8 44.5,50 32,42 19.5,50 23.2,35.8 12,26.5 26.5,25.5"
      fill="#8c3b32"
      fillOpacity="0.82"
    />
  </svg>
);

export const DeskSlipLayer: React.FC<DeskSlipLayerProps> = ({
  openSlips,
  clipboardOpen,
  onFocusSlip,
  onMoveSlip,
  onChangeField,
  onChangeBody,
  onSignSlip,
  onRequestShredSlip,
  onClipStowSlip,
  onTransferContainer,
  onDropOnQSlot,
}) => {
  const [uiSkin] = useUiSkin();
  const slipElMapRef = useRef<Map<string, HTMLElement>>(new Map());
  const pendingClearIdsRef = useRef<Set<string>>(new Set());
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
    moved: boolean;
  } | null>(null);

  useLayoutEffect(() => {
    if (pendingClearIdsRef.current.size === 0) return;
    for (const id of Array.from(pendingClearIdsRef.current)) {
      const el = slipElMapRef.current.get(id);
      if (el) {
        gsap.set(el, { clearProps: 'x,y' });
        el.classList.remove('dragging');
        el.style.zIndex = '';
      }
      pendingClearIdsRef.current.delete(id);
    }
  }, [openSlips]);

  useEffect(() => {
    const resetDragEl = (el: HTMLElement | undefined) => {
      if (!el) return;
      gsap.set(el, { clearProps: 'x,y' });
      el.classList.remove('dragging');
      el.style.zIndex = '';
    };

    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dx = ev.clientX - drag.sx;
      const dy = ev.clientY - drag.sy;
      drag.dx = dx;
      drag.dy = dy;
      drag.moved = true;
      const el = slipElMapRef.current.get(drag.instanceId);
      if (el) {
        el.classList.add('dragging');
        el.style.zIndex = '95';
        gsap.set(el, { x: dx, y: dy });
      }
      const sr = shredRectRef.current;
      const hot = Boolean(
        sr && sr.width > 0 && sr.height > 0 && ev.clientX >= sr.left && ev.clientX <= sr.right && ev.clientY >= sr.top && ev.clientY <= sr.bottom,
      );
      if (hot !== shredHotRef.current) {
        shredHotRef.current = hot;
        setShredSlotHot(hot);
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
      const el = slipElMapRef.current.get(drag.instanceId);

      if (drag.moved && findShredSlotAtPoint(ev.clientX, ev.clientY)) {
        resetDragEl(el);
        onRequestShredSlip(drag.instanceId);
        return;
      }

      const hitSlotId = onDropOnQSlot ? findQSlotAtPoint(ev.clientX, ev.clientY) : null;
      if (hitSlotId && onDropOnQSlot) {
        resetDragEl(el);
        onDropOnQSlot(hitSlotId, drag.instanceId);
        return;
      }

      const hitTransfer =
        drag.moved && onTransferContainer ? findTransferContainerAtPoint(ev.clientX, ev.clientY) : null;
      if (hitTransfer && onTransferContainer) {
        resetDragEl(el);
        onTransferContainer(drag.instanceId, hitTransfer.container, hitTransfer.benchPos);
        return;
      }

      if (drag.moved && (drag.dx !== 0 || drag.dy !== 0)) {
        pendingClearIdsRef.current.add(drag.instanceId);
        onFocusSlip(drag.instanceId);
        onMoveSlip(drag.instanceId, drag.ox + drag.dx, drag.oy + drag.dy);
      } else {
        resetDragEl(el);
        onFocusSlip(drag.instanceId);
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
  }, [onDropOnQSlot, onFocusSlip, onMoveSlip, onRequestShredSlip, onTransferContainer]);

  if (openSlips.length === 0) return null;

  return (
    <div className="desk-slip-layer" data-testid="desk-slip-layer" data-ui-id="O1.DESK_LAYER">
      {openSlips.map((inst) => {
        const tpl = SLIP_BY_ID[inst.slipTypeId];
        const returnClass = inst.returning
          ? clipboardOpen
            ? 'returning-to-board'
            : 'returning-to-anchor'
          : '';
        const isOneWay = Boolean(inst.oneWayMeasure);

        return (
          <article
            key={inst.instanceId}
            ref={(node) => {
              if (node) slipElMapRef.current.set(inst.instanceId, node);
              else slipElMapRef.current.delete(inst.instanceId);
            }}
            className={`desk-floating-slip paper-style-${tpl.paperStyle} ${isOneWay ? 'one-way-measure-card' : ''} ${returnClass}`}
            data-testid={`desk-slip-${inst.instanceId}`}
            data-slip-id={tpl.id}
            data-slip-signed={String(inst.signed)}
            data-ui-id="O1.DESK_SLIP"
            style={{
              left: `${inst.deskPos.x}px`,
              top: `${inst.deskPos.y}px`,
              zIndex: inst.zIndex,
            }}
            onPointerDown={(e) => {
              const target = e.target as HTMLElement;
              if (target.closest('input, textarea, button, [data-no-drag="true"]')) {
                onFocusSlip(inst.instanceId);
                return;
              }
              e.currentTarget.style.zIndex = String(Math.max(95, inst.zIndex + 10));
              const shredEl = document.querySelector<HTMLElement>('[data-testid="p1-shred-slot"]');
              shredRectRef.current = shredEl ? shredEl.getBoundingClientRect() : null;
              dragRef.current = {
                instanceId: inst.instanceId,
                sx: e.clientX,
                sy: e.clientY,
                ox: inst.deskPos.x,
                oy: inst.deskPos.y,
                dx: 0,
                dy: 0,
                moved: false,
              };
            }}
          >
            {/* 右上角实体金属回形针：唯一快捷收回入口（零白框、零多余网页按钮） */}
            <button
              type="button"
              className="desk-clip-btn"
              data-no-drag="true"
              data-testid={`desk-slip-clip-${inst.instanceId}`}
              data-ui-id="O1.DESK_SLIP.CLIP"
              aria-label="回形针夹回手写板"
              title={
                isOneWay
                  ? '点击金属回形针：将单向措施回执收归手写板第 1 页留底'
                  : '点击金属回形针：夹回收纳至手写板 / 随身钱包 O1A'
              }
              onClick={(e) => {
                e.stopPropagation();
                onClipStowSlip(inst.instanceId);
              }}
            >
              <img
                className="desk-clip-pin-img"
                src={uiAssetUrl(uiSkin, 'o1_clip_pin.png')}
                alt=""
                aria-hidden="true"
              />
              <UiTag id="O1.DESK_SLIP.CLIP" />
            </button>

            <div className="desk-slip-paper" data-ui-id={tpl.id}>
              <div className="desk-slip-hdr">
                <div className="desk-slip-hdr-left">
                  <div>
                    <UiTag id={tpl.id} kind="win" />
                    {inst.boundLabel && <span className="desk-bound-pill">{inst.boundLabel}</span>}
                  </div>
                  <div className="desk-slip-formno">{tpl.formNo}</div>
                  <div className="desk-slip-tag">
                    {isOneWay
                      ? '单向措施（生效）'
                      : inst.signed
                        ? '指挥官已签'
                        : '未签字草稿'}
                  </div>
                </div>
                <RedStarCrest />
                <div className="desk-slip-hdr-right">
                  <div className="txt-typewriter">1943 年 10 月 14 日</div>
                  <div className="txt-typewriter">档案 #{inst.instanceId}</div>
                </div>
              </div>

              <div className="desk-slip-title-block">
                <div className="desk-slip-title">
                  <BakedInkText text={tpl.title} role="title" align="center" seedKey={`t-${inst.instanceId}`} />
                </div>
                <div className="desk-slip-sub">{tpl.subtitle}</div>
              </div>

              <div className="desk-slip-fields">
                {tpl.fields.map((f) => (
                  <label key={f.id} className="desk-slip-field-row" data-ui-id={f.id} data-no-drag="true">
                    <UiTag id={f.id} />
                    <span className="desk-slip-field-label">{f.label}：</span>
                    <BakedInkInput
                      type="text"
                      className="desk-slip-input"
                      testId={`slip-field-${inst.instanceId}-${f.id}`}
                      value={inst.fields[f.id] ?? ''}
                      readOnly={isOneWay}
                      placeholder=""
                      onChange={(e) => onChangeField(inst.instanceId, f.id, e.target.value)}
                    />
                  </label>
                ))}
              </div>

              <div className="desk-slip-body-lines" data-ui-id={`${tpl.id}.BODY`} data-no-drag="true">
                <UiTag id={`${tpl.id}.BODY`} />
                <BakedInkTextarea
                  className="desk-slip-textarea"
                  rows={Math.max(2, Math.min(3, tpl.bodyLines))}
                  testId={`slip-body-${inst.instanceId}`}
                  value={inst.bodyText}
                  readOnly={isOneWay}
                  placeholder="正文记事栏……"
                  onChange={(e) => onChangeBody(inst.instanceId, e.target.value)}
                />
              </div>

              <div className="desk-stamps-grid" data-no-drag="true">
                {!isOneWay && (
                  <div
                    className={`desk-self-sign-box ${inst.signed ? 'signed-ink' : ''}`}
                    data-ui-id={tpl.stampId}
                  >
                    <UiTag id={tpl.stampId} />
                    <span>
                      {inst.signed ? (
                        <BakedInkText text="指挥官签押：已落笔" role="brush" seedKey={`sign-${inst.instanceId}`} />
                      ) : (
                        tpl.stampLabel
                      )}
                      {inst.signed && (
                        <svg className="desk-sign-flourish" width="54" height="16" viewBox="0 0 54 16" aria-hidden="true">
                          <path
                            d="M2 12 C8 3, 12 14, 17 7 C21 2, 23 13, 29 8 C34 4, 37 12, 43 9 L52 7"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      )}
                    </span>
                  </div>
                )}

                {inst.requiredStamps.map((dept) => {
                  const meta = EXTERNAL_STAMP_META[dept];
                  const applied = inst.appliedStamps.includes(dept);
                  return (
                    <div
                      key={dept}
                      className={`placeholder-white-box ext-stamp-box shape-${meta.shape} ${applied ? 'applied' : 'missing'}`}
                      data-testid={`ext-stamp-${inst.instanceId}-${dept}`}
                      data-stamp-applied={String(applied)}
                      data-ui-id="O1.DESK_SLIP.EXT_STAMP"
                      style={{
                        borderColor: meta.color,
                        color: meta.color,
                      }}
                    >
                      <UiTag id="O1.DESK_SLIP.EXT_STAMP" />
                      <strong>
                        {applied ? (
                          <BakedInkText text={`【${meta.shortLabel} · 已核章】`} role="stamp" seedKey={`st-${inst.instanceId}-${dept}`} />
                        ) : (
                          `【待核 · 缺${meta.shortLabel}】`
                        )}
                      </strong>
                      <small>{applied ? '核准戳记已压印' : '尚未加盖外部核准章'}</small>
                    </div>
                  );
                })}
              </div>

              {!isOneWay && (
                <div className="desk-slip-actions" data-ui-id="O1.DESK_SLIP.ACTIONS" data-no-drag="true">
                  <button
                    type="button"
                    className="desk-ink-btn primary"
                    data-testid={`desk-slip-sign-${inst.instanceId}`}
                    data-ui-id="O1.DESK_SLIP.BTN_SIGN"
                    onClick={(e) => {
                      const signBox = e.currentTarget
                        .closest('.desk-slip-paper')
                        ?.querySelector<HTMLElement>('.desk-self-sign-box');
                      pulseStampConfirm(signBox ?? e.currentTarget);
                      onSignSlip(inst.instanceId);
                    }}
                  >
                    <UiTag id="O1.DESK_SLIP.BTN_SIGN" /> {inst.signed ? '已落笔签字' : '落笔签字'}
                  </button>
                </div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
};
