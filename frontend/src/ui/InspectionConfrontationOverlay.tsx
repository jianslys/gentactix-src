// GenTactix V2 frontend · Q 族盘查对质强弹界面（Q1 盘查文书清单 [P 键] / Q2 物资需求单 [O 键]）
// 规范约束：
// 1. 强弹半透明暗幕锁死底层战区地图；手写板 O1、钱包 O1A 与桌面滞留层 O1.DESK_LAYER 保持全功能可用。
// 2. 支持摊开态文书或收纳态小纸条直接拖入槽位吸附（空白占位卡），签字前可随时撤回或换槽。
// 3. 底部玩家签字区严禁防呆拦截；签字后瞬间锁定槽位、叠印红蓝铅笔批注，并拍出无玩家签字线的单向措施回执。
// 4. 点击措施回执回形针后，直接以“已生效归档态”放回手写板第 1 页（不触发待签角标）并结束对峙交还地图。

import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import type { FieldSlipInstance } from '../store/fieldClipboardStore';
import { BakedInkText } from './BakedInkText';
import {
  EXTERNAL_STAMP_META,
  SLIP_BY_ID,
  type BlankSlipId,
  type ExternalStampDept,
} from './FieldSlipCatalog';
import { UiTag } from './UiTag';

export type ConfrontationMode = 'Q1' | 'Q2';

export interface ConfrontationSlotSpec {
  slotId: string;
  rowId?: string;
  label: string;
  requirement: string;
  qtySpec?: string;
  acceptedTypes: BlankSlipId[];
  requiredDept?: ExternalStampDept;
}

export const Q1_SLOTS: ConfrontationSlotSpec[] = [
  {
    slotId: 'Q1.SLOT.1',
    label: '一、班组人员外出通行证',
    requirement: '须出示已签字的《外出通行条》（自签可救急）',
    acceptedTypes: ['O1.SLIP.PASS'],
  },
  {
    slotId: 'Q1.SLOT.2',
    label: '二、上级行动授权凭证',
    requirement: '须出示带【上级红章】的《任务交接单》或《正式公函》',
    acceptedTypes: ['O1.SLIP.ORDER', 'O1.SLIP.LETTER'],
    requiredDept: 'hq_red',
  },
  {
    slotId: 'Q1.SLOT.3',
    label: '三、前站哨卡核验留底联',
    requirement: '须出示带【宪兵黑章】的《哨卡核验回执联》',
    acceptedTypes: ['O1.SLIP.RECEIPT'],
    requiredDept: 'mp_black',
  },
];

export const Q2_SLOTS: ConfrontationSlotSpec[] = [
  {
    slotId: 'Q2.SLOT.1',
    rowId: 'Q2.ROW.1',
    label: '7.62mm 制式步枪弹药',
    qtySpec: '需求：120 发',
    requirement: '须递交带【军需紫章】的《物资调拨单》',
    acceptedTypes: ['O1.SLIP.SUPPLY'],
    requiredDept: 'supply_purple',
  },
  {
    slotId: 'Q2.SLOT.2',
    rowId: 'Q2.ROW.2',
    label: '野战医疗急救包',
    qtySpec: '需求：6 组',
    requirement: '须递交《物资调拨单》或《请示/调动单》',
    acceptedTypes: ['O1.SLIP.SUPPLY', 'O1.SLIP.REQ'],
  },
  {
    slotId: 'Q2.SLOT.3',
    rowId: 'Q2.ROW.3',
    label: '野战口粮与燃油配额',
    qtySpec: '需求：2 日份',
    requirement: '须递交带章《任务交接单》或《物资调拨单》',
    acceptedTypes: ['O1.SLIP.ORDER', 'O1.SLIP.SUPPLY'],
    requiredDept: 'hq_red',
  },
];

export interface SlotAuditResult {
  slotId: string;
  ok: boolean;
  markText: string;
}

export interface ConfrontationReceiptData {
  mode: ConfrontationMode;
  issuer: string;
  checklistRef: string;
  dept: ExternalStampDept;
  verdict: string;
  measure: string;
  bodyNote: string;
  slotAudits: SlotAuditResult[];
}

export interface InspectionConfrontationOverlayProps {
  mode: ConfrontationMode;
  slips: FieldSlipInstance[];
  settledReceipt: ConfrontationReceiptData | null;
  onDetachSlotSlip: (instanceId: string) => void;
  onSignChecklist: (slots: ConfrontationSlotSpec[]) => void;
  onArchiveReceiptAndClose: () => void;
}

export function evaluateConfrontationSlots(
  mode: ConfrontationMode,
  slots: ConfrontationSlotSpec[],
  slips: FieldSlipInstance[],
): ConfrontationReceiptData {
  const audits: SlotAuditResult[] = slots.map((spec) => {
    const placed = slips.find((s) => s.state === 'slotted' && s.slottedId === spec.slotId);
    if (!placed) {
      return { slotId: spec.slotId, ok: false, markText: '✕ 空置缺件' };
    }
    if (!spec.acceptedTypes.includes(placed.slipTypeId)) {
      return { slotId: spec.slotId, ok: false, markText: '✕ 文书不符' };
    }
    if (!placed.signed) {
      return { slotId: spec.slotId, ok: false, markText: '◯ 缺指挥官签字' };
    }
    if (spec.requiredDept && !placed.appliedStamps.includes(spec.requiredDept)) {
      const deptName = EXTERNAL_STAMP_META[spec.requiredDept].shortLabel;
      return { slotId: spec.slotId, ok: false, markText: `✕ 缺${deptName}` };
    }
    return { slotId: spec.slotId, ok: true, markText: '核验无误' };
  });

  const failedCount = audits.filter((a) => !a.ok).length;
  const isQ1 = mode === 'Q1';
  const dept: ExternalStampDept = isQ1 ? 'mp_black' : 'supply_purple';

  return {
    mode,
    issuer: isQ1 ? '前线第 4 哨卡宪兵督战组' : '战区军需与后勤调拨站',
    checklistRef: isQ1 ? 'Q1 盘查文书清单' : 'Q2 物资需求清单',
    dept,
    verdict: failedCount === 0 ? '全部条目核验无误' : `存在 ${failedCount} 项缺漏/无章/不符`,
    measure:
      failedCount === 0
        ? isQ1
          ? '准予放行 · 已登记过站记录'
          : '核准按单调拨 · 物资交付生效'
        : isQ1
          ? '当场扣留违禁/缺章单据 · 强制改道并记违纪通报'
          : '按缺漏项扣减补给配额 · 强制滞留待补正',
    bodyNote:
      failedCount === 0
        ? '本处理措施回执由查验机关单向签发并即时生效，请直接收归手写板第 1 页留底备查。'
        : '上述缺失与违规均已由受检人签字认账，本措施单向即时生效，不征求受检方同意。',
    slotAudits: audits,
  };
}

export const InspectionConfrontationOverlay: React.FC<InspectionConfrontationOverlayProps> = ({
  mode,
  slips,
  settledReceipt,
  onDetachSlotSlip,
  onSignChecklist,
  onArchiveReceiptAndClose,
}) => {
  const slots = mode === 'Q1' ? Q1_SLOTS : Q2_SLOTS;
  const isLocked = settledReceipt !== null;
  const auditBySlot = new Map(settledReceipt?.slotAudits.map((a) => [a.slotId, a]) ?? []);

  // Q1/Q2 盘查清单支持按住顶栏拖动让位（Ref + GSAP 零重渲染，方便拉起 F1 查看左栏 Z1 法令与编制）
  const panelRef = useRef<HTMLElement | null>(null);
  const posRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragRef = useRef<{ sx: number; sy: number; ox: number; oy: number } | null>(null);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      const el = panelRef.current;
      if (!drag || !el) return;
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 720;
      const nextX = Math.max(-16, Math.min(Math.max(0, vw - 220), Math.round(drag.ox + (ev.clientX - drag.sx))));
      const nextY = Math.max(-6, Math.min(Math.max(0, vh - 140), Math.round(drag.oy + (ev.clientY - drag.sy))));
      posRef.current = { x: nextX, y: nextY };
      gsap.set(el, { x: nextX, y: nextY });
      el.setAttribute('data-drag-x', String(nextX));
      el.setAttribute('data-drag-y', String(nextY));
    };
    const onUp = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      panelRef.current?.classList.remove('dragging');
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, []);

  return (
    <>
      {/* 强制半透明暗幕 (z=18)：拦截底层战区地图交互，放行上方 F1 木板 (19) / O1 (24+) / Q 清单 (30) / 桌面纸条 (40) */}
      <div
        className="q-confrontation-backdrop"
        data-testid="q-confrontation-backdrop"
        data-ui-id="Q.BACKDROP"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
      />

      {/* 对面盘查清单 (Q1) 或 物资需求单 (Q2)（白框占位 · 按住顶栏可拖动让位查看 F1.Z1） */}
      <section
        ref={panelRef}
        className={`placeholder-white-box q-checklist-panel mode-${mode.toLowerCase()} ${isLocked ? 'locked' : ''}`}
        data-testid={`q-panel-${mode}`}
        data-q-mode={mode}
        data-ui-id={mode}
        data-drag-x="0"
        data-drag-y="0"
      >
        <header
          className="q-checklist-hdr"
          data-testid={`q-drag-hdr-${mode}`}
          data-ui-id={`${mode}.HEADER`}
          title="按住拖动可挪开让位（查看底边木板 F1 左栏法令与编制）"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            e.preventDefault();
            dragRef.current = {
              sx: e.clientX,
              sy: e.clientY,
              ox: posRef.current.x,
              oy: posRef.current.y,
            };
            panelRef.current?.classList.add('dragging');
          }}
        >
          <div className="q-checklist-title-row">
            <UiTag id={mode} kind="win" />
            <strong>
              <BakedInkText
                text={mode === 'Q1' ? '对面盘查文书清单（可拖移）' : '战地物资需求查验单（可拖移）'}
                role="title"
                seedKey={`qhdr-${mode}`}
              />
            </strong>
          </div>
          <div className="q-checklist-sub">
            <UiTag id={`${mode}.HEADER`} />
            {mode === 'Q1'
              ? '检查机关：前线哨卡宪兵组 · 将摊开文书或小纸条直接拖入下方槽位'
              : '调拨机关：战区军需后勤站 · 核对物资需求数量并将对应单据拖入槽位'}
          </div>
        </header>

        {/* 条目与文书放置槽位列表 */}
        <div className="q-slots-list">
          {slots.map((spec) => {
            const placed = slips.find((s) => s.state === 'slotted' && s.slottedId === spec.slotId);
            const placedTpl = placed ? SLIP_BY_ID[placed.slipTypeId] : null;
            const audit = auditBySlot.get(spec.slotId);

            return (
              <div
                key={spec.slotId}
                className={`q-slot-row ${placed ? 'filled' : 'empty'}`}
                data-ui-id={spec.rowId ?? spec.slotId}
              >
                <div className="q-slot-meta">
                  <div className="q-slot-title">
                    {spec.rowId && <UiTag id={spec.rowId} />}
                    <strong>{spec.label}</strong>
                    {spec.qtySpec && <span className="q-qty-pill">{spec.qtySpec}</span>}
                  </div>
                  <div className="q-slot-req">{spec.requirement}</div>
                </div>

                {/* 纯纸面虚线定位槽位（禁止现代发光框） */}
                <div
                  className={`placeholder-white-box q-drop-slot ${placed ? 'has-slip' : ''}`}
                  data-testid={`q-slot-${spec.slotId}`}
                  data-q-slot-id={spec.slotId}
                  data-ui-id={spec.slotId}
                >
                  <div className="q-slot-id-bar">
                    <UiTag id={spec.slotId} />
                    <span>{placed ? '已贴附核验单' : '拖放文书至此栏'}</span>
                  </div>

                  {placed && placedTpl ? (
                    <div
                      className="q-slotted-card"
                      data-testid={`q-slotted-${placed.instanceId}`}
                      data-ui-id={placedTpl.id}
                    >
                      <div className="q-slotted-card-info">
                        <strong>{placedTpl.title}</strong>
                        <span className="q-slotted-status">
                          {placed.signed ? '已自签' : '未自签'} ·{' '}
                          {placed.requiredStamps.length === 0
                            ? '自签件'
                            : placed.requiredStamps.every((d) => placed.appliedStamps.includes(d))
                              ? '外部章齐全'
                              : '缺外部章'}
                        </span>
                      </div>
                      {!isLocked && (
                        <button
                          type="button"
                          className="paper-inline-btn mini"
                          data-testid={`q-detach-${spec.slotId}`}
                          onClick={() => onDetachSlotSlip(placed.instanceId)}
                        >
                          撤回桌面
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="q-slot-empty-guide">待贴附单据（可空缺递交）</div>
                  )}

                  {/* 签字结案后的红蓝铅笔批注占位 */}
                  {audit && (
                    <div
                      className={`q-pencil-mark ${audit.ok ? 'mark-ok' : 'mark-fail'}`}
                      data-testid={`q-mark-${spec.slotId}`}
                      data-ui-id={`${mode}.MARK`}
                    >
                      <UiTag id={`${mode}.MARK`} />{' '}
                      <BakedInkText text={audit.markText} role="brush" seedKey={`qm-${spec.slotId}-${audit.markText}`} />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* 底部玩家签字区：始终允许点击落笔，绝无防呆拦截弹窗 */}
        <footer className="q-sign-footer" data-ui-id={`${mode}.SIGN`}>
          <div className="q-sign-hint">
            受检方落笔签字认账（无论是否放满、是否缺章均允许直接提交）：
          </div>
          <button
            type="button"
            className={`placeholder-white-box q-sign-btn ${isLocked ? 'signed' : ''}`}
            data-testid="q-sign-btn"
            data-ui-id={`${mode}.SIGN`}
            disabled={isLocked}
            onClick={() => onSignChecklist(slots)}
          >
            <UiTag id={`${mode}.SIGN`} />
            <span>{isLocked ? '已落笔签字 · 槽位已锁定' : '受检人落笔签字结案'}</span>
          </button>
        </footer>
      </section>

      {/* 签字完成后即时拍到面前的“单向措施回执”：带对方浓重公章、严禁出现玩家签字线，点回形针放回手写板第 1 页 */}
      {settledReceipt && (() => {
        const deptMeta = EXTERNAL_STAMP_META[settledReceipt.dept];
        const receiptId = `${mode}.RECEIPT`;
        return (
          <article
            className="placeholder-white-box q-measure-receipt"
            data-testid="q-measure-receipt"
            data-ui-id={receiptId}
          >
            <button
              type="button"
              className="placeholder-white-box desk-clip-btn q-receipt-clip"
              data-testid="q-receipt-clip-btn"
              data-ui-id={`${receiptId}.CLIP`}
              onClick={onArchiveReceiptAndClose}
              title="点击回形针：将该单向回执直接放回手写板第 1 页并结束本次盘查"
            >
              <UiTag id={`${receiptId}.CLIP`} />
              <span>回形针 · 收归第 1 页</span>
            </button>

            <div className="q-receipt-hdr">
              <UiTag id={receiptId} kind="win" />
              <strong>
                <BakedInkText text="单向处理措施回执" role="title" seedKey={`qr-${mode}`} />
              </strong>
            </div>

            <div className="q-receipt-body">
              <div>签发机关：{settledReceipt.issuer}</div>
              <div>关联清单：{settledReceipt.checklistRef}</div>
              <div>核验结论：{settledReceipt.verdict}</div>
              <div className="q-receipt-measure">执行措施：{settledReceipt.measure}</div>
              <p className="q-receipt-note">{settledReceipt.bodyNote}</p>
            </div>

            <div className="q-receipt-footer">
              <div
                className={`placeholder-white-box ext-stamp-box shape-${deptMeta.shape} applied`}
                data-testid="q-receipt-stamp"
                data-ui-id={`${receiptId}.STAMP`}
                style={{ borderColor: deptMeta.color, color: deptMeta.color }}
              >
                <UiTag id={`${receiptId}.STAMP`} />
                <strong>
                  <BakedInkText text={`【${deptMeta.shortLabel} · 浓重公章】`} role="stamp" seedKey={`qrs-${mode}`} />
                </strong>
                <small>单向签发 · 即时生效</small>
              </div>
            </div>
          </article>
        );
      })()}
    </>
  );
};
