// GenTactix V2 frontend · F1.Z2 工作台直填直签纸条卡（无顶部网页按钮 · 双击折叠 · 右键归 Z3）

import React from 'react';
import type { FieldSlipInstance } from '../store/fieldClipboardStore';
import { BakedInkInput, BakedInkText, BakedInkTextarea } from './BakedInkText';
import { EXTERNAL_STAMP_META, SLIP_BY_ID } from './FieldSlipCatalog';

export interface FieldZ2SlipCardProps {
  inst: FieldSlipInstance;
  cardRef: (el: HTMLElement | null) => void;
  onBeginDrag: (e: React.PointerEvent) => void;
  onToggleFolded: (instanceId: string) => void;
  onReturnToZ3: (instanceId: string) => void;
  onChangeField: (instanceId: string, fieldId: string, value: string) => void;
  onChangeBody: (instanceId: string, bodyText: string) => void;
  onSignSlip: (instanceId: string) => void;
}

export const FieldZ2SlipCard: React.FC<FieldZ2SlipCardProps> = ({
  inst,
  cardRef,
  onBeginDrag,
  onToggleFolded,
  onReturnToZ3,
  onChangeField,
  onChangeBody,
  onSignSlip,
}) => {
  const tpl = SLIP_BY_ID[inst.slipTypeId];
  const isLocked = Boolean(inst.oneWayMeasure);

  return (
    <article
      ref={cardRef}
      className={`placeholder-white-box f1-bench-card kind-slip style-${tpl.paperStyle} ${inst.folded ? 'folded' : 'expanded'}`}
      data-testid={`f1-bench-item-${inst.instanceId}`}
      data-slip-id={tpl.id}
      data-folded={String(inst.folded)}
      data-slip-signed={String(inst.signed)}
      data-ui-id={`F1.Z2.${inst.instanceId}`}
      style={{ left: `${inst.benchPos.x}px`, top: `${inst.benchPos.y}px`, zIndex: inst.benchZ }}
      onPointerDown={onBeginDrag}
      onContextMenu={(e) => {
        if ((e.target as HTMLElement).closest('input, textarea')) return;
        e.preventDefault();
        e.stopPropagation();
        onReturnToZ3(inst.instanceId);
      }}
      title="直接填写与落笔签字 · 双击折叠 · 右键归摞 Z3 · 拖至 O1 / O1A / Q 槽 / 碎纸槽"
    >
      <header
        className="f1-bench-card-hdr"
        data-testid={`f1-bench-hdr-${inst.instanceId}`}
        onDoubleClick={(e) => {
          e.stopPropagation();
          onToggleFolded(inst.instanceId);
        }}
      >
        <strong className="f1-bench-title">
          <BakedInkText text={tpl.title} role="title" seedKey={`f1t-${inst.instanceId}`} />
        </strong>
        {inst.boundLabel && <span className="f1-z1-badge">{inst.boundLabel}</span>}
        <span className="f1-bench-formno">{tpl.formNo}</span>
      </header>

      {!inst.folded && (
        <div className="f1-bench-card-body">
          <div className="f1-bench-slip-meta">
            <span>{tpl.subtitle}</span>
            <span className={inst.signed || isLocked ? 'f1-meta-signed' : 'f1-meta-draft'}>
              {isLocked ? '单向即时生效' : inst.signed ? '已自签' : '未签字草稿'}
            </span>
          </div>

          {inst.requiredStamps.length > 0 && (
            <div className="f1-z3-pop-stamps">
              {inst.requiredStamps.map((dept) => {
                const meta = EXTERNAL_STAMP_META[dept];
                const ok = inst.appliedStamps.includes(dept);
                return (
                  <span
                    key={dept}
                    className={`f1-stamp-chip ${ok ? 'ok' : 'miss'}`}
                    style={{ borderColor: meta.color, color: meta.color }}
                  >
                    {ok ? `✓${meta.shortLabel}` : `缺${meta.shortLabel}`}
                  </span>
                );
              })}
            </div>
          )}

          <div className="f1-bench-slip-fields" data-no-drag="true">
            {tpl.fields.slice(0, 4).map((f) => (
              <label key={f.id} className="f1-bench-slip-row">
                <span className="f1-bench-field-label">{f.label}：</span>
                <BakedInkInput
                  type="text"
                  className="desk-slip-input f1-bench-slip-input"
                  testId={`f1-bench-field-${inst.instanceId}-${f.id}`}
                  value={inst.fields[f.id] ?? ''}
                  readOnly={isLocked}
                  placeholder=""
                  onChange={(e) => onChangeField(inst.instanceId, f.id, e.target.value)}
                />
              </label>
            ))}
          </div>

          <BakedInkTextarea
            className="f1-bench-slip-textarea"
            testId={`f1-bench-body-${inst.instanceId}`}
            data-no-drag="true"
            rows={2}
            value={inst.bodyText}
            readOnly={isLocked}
            placeholder="填写事由、批注或查扣清单…"
            onChange={(e) => onChangeBody(inst.instanceId, e.target.value)}
          />

          <div className="f1-bench-slip-footer" data-no-drag="true">
            {!inst.signed && !isLocked ? (
              <button
                type="button"
                className="desk-ink-btn primary f1-bench-sign-btn"
                data-testid={`f1-bench-sign-${inst.instanceId}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSignSlip(inst.instanceId);
                }}
              >
                落笔签字
              </button>
            ) : (
              <span className="f1-bench-signed-stamp" data-testid={`f1-bench-signed-${inst.instanceId}`}>
                <BakedInkText
                  text={isLocked ? '单向措施 · 已生效' : '排长已自签'}
                  role={isLocked ? 'stamp' : 'brush'}
                  seedKey={`z2s-${inst.instanceId}`}
                />
              </span>
            )}
            <span className="f1-bench-tip">拖移流转 · 右键归置</span>
          </div>
        </div>
      )}
    </article>
  );
};
