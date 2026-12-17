// GenTactix V2 frontend · 单条指令起止时间设定卡（指令子内容 M.CMD.TIME）
// 固定右上角停靠（top: 60px; right: 16px;）；留空默认即时执行；严格零时间校验；已签发锁死指令只读

import React from 'react';
import {
  GEOMETRY_KIND_META,
  PEN_COLOR_META,
  type TacticalGraphic,
} from '../store/tacticalPlanStore';
import { UiTag } from './UiTag';

export interface CommandTimeCardProps {
  graphic: TacticalGraphic;
  unitName: string;
  onChangeTimes: (graphicId: string, start: string, end: string) => void;
  onClose: () => void;
}

export const CommandTimeCard: React.FC<CommandTimeCardProps> = ({
  graphic,
  unitName,
  onChangeTimes,
  onClose,
}) => {
  const colorMeta = PEN_COLOR_META[graphic.color];
  const shapeMeta = GEOMETRY_KIND_META[graphic.geometry.kind];

  return (
    <div
      className="placeholder-white-box cmd-time-card"
      data-testid="cmd-time-card"
      data-graphic-id={graphic.id}
      data-anchor-corner="top-right"
      data-ui-id="M.CMD.TIME"
      style={{ top: '60px', right: '16px' }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <header className="cmd-time-hdr">
        <span>
          <UiTag id="M.CMD.TIME" /> <strong>指令起止时间卡</strong>
        </span>
        <button
          type="button"
          className="paper-inline-btn mini"
          data-testid="cmd-time-close"
          onClick={onClose}
        >
          ×
        </button>
      </header>

      <div className="cmd-time-meta">
        <span>
          {unitName} · {shapeMeta.short} · {colorMeta.label}
        </span>
        {graphic.locked && <span className="cmd-locked-pill">已签发锁死</span>}
      </div>

      <div className="cmd-time-inputs">
        <label className="cmd-time-row" data-ui-id="M.CMD.TIME.START">
          <UiTag id="M.CMD.TIME.START" />
          <span>开始：</span>
          <input
            type="text"
            className="desk-slip-input"
            data-testid="cmd-time-start"
            value={graphic.startTimeText}
            disabled={graphic.locked}
            placeholder="留空=即时"
            onChange={(e) => onChangeTimes(graphic.id, e.target.value, graphic.endTimeText)}
          />
        </label>
        <label className="cmd-time-row" data-ui-id="M.CMD.TIME.END">
          <UiTag id="M.CMD.TIME.END" />
          <span>结束：</span>
          <input
            type="text"
            className="desk-slip-input"
            data-testid="cmd-time-end"
            value={graphic.endTimeText}
            disabled={graphic.locked}
            placeholder="留空=不限"
            onChange={(e) => onChangeTimes(graphic.id, graphic.startTimeText, e.target.value)}
          />
        </label>
      </div>

      <div className="cmd-time-note">起止时窗留空则即时执行，不受时刻限制。</div>
    </div>
  );
};
