// GenTactix V2 frontend · 手写板 O1 第 2–11 页（班组名册 / 物资名册 / 单兵档案 / 军械手册）

import React from 'react';
import { BakedInkText } from './BakedInkText';
import {
  EQUIPMENT_ROSTER_SLOTS,
  SQUAD_ROSTER_SLOTS,
  type BlankSlipId,
} from './FieldSlipCatalog';
import { UiTag } from './UiTag';

export interface ClipboardRosterPagesProps {
  page: number;
  setPage: React.Dispatch<React.SetStateAction<number>>;
  onCreateBusinessSlip: (slipTypeId: BlankSlipId, boundLabel: string, prefill?: Record<string, string>) => void;
}

export const ClipboardRosterPages: React.FC<ClipboardRosterPagesProps> = ({
  page,
  setPage,
  onCreateBusinessSlip,
}) => {
  const soldierIdx = page >= 4 && page <= 3 + SQUAD_ROSTER_SLOTS.length ? page - 4 : -1;
  const equipIdx = page > 3 + SQUAD_ROSTER_SLOTS.length ? page - (4 + SQUAD_ROSTER_SLOTS.length) : -1;

  if (page === 2) {
    return (
      <div className="field-page-wrap" data-testid="clipboard-page-2" data-ui-id="O1.P2">
        <header className="field-page-hdr">
          <span className="field-page-title">
            <UiTag id="O1.P2" /> 第 2 页 · 班组名册（检索表）
          </span>
          <span className="field-page-meta">点击直跳单兵档案</span>
        </header>

        <table className="field-ink-table" data-ui-id="O1.P2.TABLE">
          <thead>
            <tr>
              <th>编号</th>
              <th>姓名</th>
              <th>军衔/职位</th>
              <th>页码</th>
            </tr>
          </thead>
          <tbody>
            {SQUAD_ROSTER_SLOTS.map((m) => (
              <tr
                key={m.rowId}
                className="field-ink-row-link"
                data-testid={`roster-soldier-${m.slotIndex}`}
                data-ui-id={m.rowId}
                onClick={() => setPage(3 + m.slotIndex)}
              >
                <td>
                  <UiTag id={m.rowId} /> {m.serial}
                </td>
                <td>{m.name}</td>
                <td>
                  {m.rank} · {m.role}
                </td>
                <td>P.{3 + m.slotIndex} ▸</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="field-ruled-note">
          注：滚轮或折角翻页；点击条目直跳对应单兵页，详细页折角或右键退回。
        </div>
      </div>
    );
  }

  if (page === 3) {
    return (
      <div className="field-page-wrap" data-testid="clipboard-page-3" data-ui-id="O1.P3">
        <header className="field-page-hdr">
          <span className="field-page-title">
            <UiTag id="O1.P3" /> 第 3 页 · 物资与装备名册
          </span>
          <span className="field-page-meta">点击查军械手册</span>
        </header>

        <table className="field-ink-table" data-ui-id="O1.P3.TABLE">
          <thead>
            <tr>
              <th>条目</th>
              <th>品名</th>
              <th>数额</th>
              <th>手册</th>
            </tr>
          </thead>
          <tbody>
            {EQUIPMENT_ROSTER_SLOTS.map((eq) => (
              <tr
                key={eq.rowId}
                className="field-ink-row-link"
                data-testid={`roster-equip-${eq.slotIndex}`}
                data-ui-id={eq.rowId}
                onClick={() => setPage(3 + SQUAD_ROSTER_SLOTS.length + eq.slotIndex)}
              >
                <td>
                  <UiTag id={eq.rowId} /> {eq.code}
                </td>
                <td>{eq.name}</td>
                <td>{eq.qtyPlaceholder}</td>
                <td>P.{3 + SQUAD_ROSTER_SLOTS.length + eq.slotIndex} ▸</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="field-ruled-note">
          注：点击装备跳转军械手册规格页，详细页折角或右键退回。
        </div>
      </div>
    );
  }

  if (soldierIdx >= 0) {
    const member = SQUAD_ROSTER_SLOTS[soldierIdx]!;
    return (
      <div
        className="field-page-wrap"
        data-testid={`clipboard-page-soldier-${member.slotIndex}`}
        data-ui-id={member.pageId}
      >
        <header className="field-page-hdr">
          <button
            type="button"
            className="corner-back-fold"
            data-testid="soldier-back-roster"
            data-ui-id="O1.P4.BACK"
            onClick={() => setPage(2)}
          >
            <UiTag id="O1.P4.BACK" /> ↶ 名册
          </button>
          <span className="field-page-title">
            <UiTag id={member.pageId} /> 第 {page} 页 · 单兵档案（{member.serial}）
          </span>
        </header>

        <div className="p5-profile-top" data-ui-id="O1.P5.HEADER">
          <div className="p5-photo-box" data-ui-id="O1.P5.PHOTO">
            <UiTag id="O1.P5.PHOTO" />
            <span>暂无免冠像</span>
          </div>
          <div className="p5-meta-lines">
            <div>姓名：{member.name}</div>
            <div>军衔 / 职务：{member.rank} · {member.role}</div>
            <div>籍贯 / 入伍：{member.origin}</div>
            <div className="p5-stamp-placeholder" data-ui-id="O1.P5.STAMP">
              <UiTag id="O1.P5.STAMP" /> 状态戳记（{member.status}）
            </div>
          </div>
        </div>

        <div className="p5-block" data-ui-id="O1.P5.BIO">
          <div className="p1-section-label">
            <UiTag id="O1.P5.BIO" /> 履历与战伤档案记录
          </div>
          <div className="p5-blank-rules">
            <span className="p5-hand-entry">
              <BakedInkText text={member.bioNote} role="hand" multiline seedKey={`bio-${member.slotIndex}`} />
            </span>
          </div>
        </div>

        <div className="p5-block" data-ui-id="O1.P5.GEAR">
          <div className="p1-section-label">
            <UiTag id="O1.P5.GEAR" /> 随身枪械编号与携带证件
          </div>
          <div className="p5-blank-rules short">
            <span className="p5-hand-entry">
              <BakedInkText text={member.weaponNote} role="hand" multiline seedKey={`gear-${member.slotIndex}`} />
            </span>
          </div>
        </div>

        <div className="p5-actions" data-ui-id="O1.P5.ACTIONS">
          <button
            type="button"
            className="paper-inline-btn"
            data-testid="p5-btn-pass"
            data-ui-id="O1.P5.BTN_PASS"
            onClick={() =>
              onCreateBusinessSlip('O1.SLIP.PASS', `${member.serial} ${member.role}`, {
                'O1.SLIP.PASS.F2': member.serial,
              })
            }
          >
            <UiTag id="O1.P5.BTN_PASS" /> 起草外出通行条 → 第 1 页
          </button>
          <button
            type="button"
            className="paper-inline-btn"
            data-testid="p5-btn-req"
            data-ui-id="O1.P5.BTN_REQ"
            onClick={() =>
              onCreateBusinessSlip('O1.SLIP.REQ', `${member.serial} 调动请示`, {
                'O1.SLIP.REQ.F2': `${member.serial} ${member.role}`,
              })
            }
          >
            <UiTag id="O1.P5.BTN_REQ" /> 起草请示/调动单 → 第 1 页
          </button>
        </div>
      </div>
    );
  }

  if (equipIdx >= 0) {
    const equip = EQUIPMENT_ROSTER_SLOTS[equipIdx]!;
    return (
      <div
        className="field-page-wrap"
        data-testid={`clipboard-page-equip-${equip.slotIndex}`}
        data-ui-id={equip.pageId}
      >
        <header className="field-page-hdr">
          <button
            type="button"
            className="corner-back-fold"
            data-testid="equip-back-roster"
            data-ui-id="O1.P5.BACK"
            onClick={() => setPage(3)}
          >
            <UiTag id="O1.P5.BACK" /> ↶ 物资表
          </button>
          <span className="field-page-title" data-ui-id="O1.P6.TITLE">
            <UiTag id={equip.pageId} /> 附页 · {equip.name}
          </span>
        </header>

        <div className="p6-sketch-frame" data-ui-id="O1.P6.SKETCH">
          <UiTag id="O1.P6.SKETCH" />
          <span>军械简图附页（{equip.code}）</span>
        </div>

        <table className="field-ink-table compact" data-ui-id="O1.P6.SPECS">
          <tbody>
            <tr>
              <th>口径 / 规格</th>
              <td>{equip.caliberSpec}</td>
            </tr>
            <tr>
              <th>有效射程 / 容量</th>
              <td>{equip.rangeSpec}</td>
            </tr>
            <tr>
              <th>配发标准</th>
              <td>{equip.allocationSpec}</td>
            </tr>
          </tbody>
        </table>

        <div className="p5-block" data-ui-id="O1.P6.NOTES">
          <div className="p1-section-label">
            <UiTag id="O1.P6.NOTES" /> 战地保养与勤务注记
          </div>
          <div className="p5-blank-rules short">
            <span className="p5-hand-entry">
              <BakedInkText text={equip.maintenanceNote} role="hand" multiline seedKey={`eq-${equip.slotIndex}`} />
            </span>
          </div>
        </div>
      </div>
    );
  }

  return null;
};
