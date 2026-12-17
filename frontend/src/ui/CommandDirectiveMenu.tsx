// GenTactix V2 frontend · 选中草稿或已有指挥图例原位弹出属性菜单（支持创建/原地编辑/选部队/选波次/退回草稿，零 <select>）

import React, { useEffect, useMemo, useState } from 'react';
import type { DraftSelectionState } from '../drawing/cadIntersectionSplit';
import type { TacticalWave } from '../drawing/cadTypes';
import {
  AREA_DIRECTIVE_OPTIONS,
  LINE_DIRECTIVE_OPTIONS,
  POINT_DIRECTIVE_OPTIONS,
  directiveLabel,
  type DirectiveOptionMeta,
  type PromotedCommandGraphic,
} from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';
import { UiTag } from './UiTag';

export interface CommandDirectiveMenuProps {
  open: boolean;
  anchorPx: { x: number; y: number };
  selection: DraftSelectionState;
  editingCommand?: PromotedCommandGraphic | null;
  cablePickActive: boolean;
  units?: UnitState[];
  waves?: TacticalWave[];
  defaultUnitIds?: number[];
  defaultWaveId?: string;
  onSelectDirective: (opt: DirectiveOptionMeta, unitIds?: number[], waveId?: string) => void;
  onToggleEditingUnit?: (cmdId: string, unitId: number) => void;
  onChangeEditingWave?: (cmdId: string, waveId: string) => void;
  onOpenMenuAtDefault?: () => void;
  onRevertToDraft?: (cmdId: string) => void;
  onClearSelection: () => void;
  onClose: () => void;
}

const EMPTY_UNITS: UnitState[] = [];
const EMPTY_WAVES: TacticalWave[] = [];
const EMPTY_UNIT_IDS: number[] = [];

export const CommandDirectiveMenu: React.FC<CommandDirectiveMenuProps> = ({
  open,
  anchorPx,
  selection,
  editingCommand = null,
  cablePickActive,
  units = EMPTY_UNITS,
  waves = EMPTY_WAVES,
  defaultUnitIds = EMPTY_UNIT_IDS,
  defaultWaveId = '',
  onSelectDirective,
  onToggleEditingUnit,
  onChangeEditingWave,
  onOpenMenuAtDefault,
  onRevertToDraft,
  onClearSelection,
  onClose,
}) => {
  const friendlyUnits = useMemo(() => units.filter((u) => u.team === 'red'), [units]);
  const unlockedWaves = useMemo(() => waves.filter((w) => !w.locked), [waves]);

  const [checkedUnitIds, setCheckedUnitIds] = useState<number[]>(defaultUnitIds);
  const [selectedWaveId, setSelectedWaveId] = useState<string>(defaultWaveId);

  const editingId = editingCommand?.id ?? '';
  const editingUnitsKey = editingCommand ? editingCommand.unitIds.join(',') : '';
  const defaultUnitsKey = defaultUnitIds.join(',');
  const unlockedWavesKey = unlockedWaves.map((w) => w.id).join(',');

  useEffect(() => {
    if (editingCommand) {
      setCheckedUnitIds([...editingCommand.unitIds]);
      setSelectedWaveId(editingCommand.waveId ?? unlockedWaves[0]?.id ?? '');
    } else {
      setCheckedUnitIds([...defaultUnitIds]);
      setSelectedWaveId(
        defaultWaveId && unlockedWaves.some((w) => w.id === defaultWaveId)
          ? defaultWaveId
          : (unlockedWaves[unlockedWaves.length - 1]?.id ?? ''),
      );
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingId, editingUnitsKey, defaultUnitsKey, defaultWaveId, unlockedWavesKey]);

  if (!open && selection.category === 'none' && !editingCommand && !cablePickActive) return null;

  const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;

  if (!open) {
    return (
      <div
        className="cmd-selection-banner"
        data-testid="cmd-selection-banner"
        data-ui-id="M.SELECTION.BAR"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <UiTag id="M.SELECTION.BAR" />
        {cablePickActive ? (
          <span>⚡ 拉电缆拾取中：请点击另一处己方单位 / 设施 / 待建实例 B 确认连线（Esc 取消）</span>
        ) : editingCommand ? (
          <>
            <span>
              已选中图例：{directiveLabel(editingCommand.directiveKind, editingCommand.buildInstanceTemplate, editingCommand.weaponClass)}
            </span>
            {onOpenMenuAtDefault && (
              <button
                type="button"
                className="paper-inline-btn mini"
                data-testid="open-edit-menu-btn"
                onClick={onOpenMenuAtDefault}
              >
                修改属性/部队 [F]
              </button>
            )}
            {onRevertToDraft && (
              <button
                type="button"
                className="paper-inline-btn mini danger-ink"
                data-testid="banner-revert-draft-btn"
                onClick={() => onRevertToDraft(editingCommand.id)}
              >
                退回草稿
              </button>
            )}
            <button
              type="button"
              className="paper-inline-btn mini"
              data-testid="clear-draft-selection-btn"
              onClick={onClearSelection}
            >
              清选 [Esc]
            </button>
          </>
        ) : (
          <>
            <span>
              已选{selection.category === 'line' ? `连通线段 (${selection.segments.length}截)` : selection.category === 'point' ? '单点' : '单块面'}
            </span>
            <button
              type="button"
              className="paper-inline-btn mini"
              data-testid="open-directive-menu-btn"
              onClick={() => {
                if (onOpenMenuAtDefault) {
                  onOpenMenuAtDefault();
                } else {
                  onSelectDirective(
                    selection.category === 'line'
                      ? LINE_DIRECTIVE_OPTIONS[0]!
                      : selection.category === 'point'
                        ? POINT_DIRECTIVE_OPTIONS[0]!
                        : AREA_DIRECTIVE_OPTIONS[0]!,
                    checkedUnitIds,
                    selectedWaveId,
                  );
                }
              }}
              title="打开指挥图例转正菜单 [F]"
            >
              转指挥图例 [F]
            </button>
            <button
              type="button"
              className="paper-inline-btn mini"
              data-testid="clear-draft-selection-btn"
              onClick={onClearSelection}
            >
              清选 [Esc]
            </button>
          </>
        )}
      </div>
    );
  }

  const effectiveCat: 'line' | 'point' | 'area' | 'none' = editingCommand
    ? editingCommand.geometryKind === 'polyline'
      ? 'line'
      : editingCommand.geometryKind === 'point' || editingCommand.geometryKind === 'cable_link'
        ? 'point'
        : editingCommand.geometryKind === 'polygon'
          ? 'area'
          : 'none'
    : selection.category;

  const options =
    editingCommand?.geometryKind === 'cable_link'
      ? POINT_DIRECTIVE_OPTIONS.filter((o) => o.kind === 'lay_cable')
      : effectiveCat === 'line'
        ? LINE_DIRECTIVE_OPTIONS
        : effectiveCat === 'point'
          ? POINT_DIRECTIVE_OPTIONS
          : effectiveCat === 'area'
            ? AREA_DIRECTIVE_OPTIONS
            : [];

  if (options.length === 0) return null;

  const hasWaveDest = options.some((o) => o.targetTable === 'wave_ledger');
  const left = Math.max(16, Math.min(vw - 296, anchorPx.x));
  const top = Math.max(58, Math.min(vh - 420, anchorPx.y));

  const toggleUnit = (uid: number) => {
    if (editingCommand && onToggleEditingUnit) {
      onToggleEditingUnit(editingCommand.id, uid);
      return;
    }
    setCheckedUnitIds((prev) => (prev.includes(uid) ? prev.filter((id) => id !== uid) : [...prev, uid]));
  };

  return (
    <div
      className="cad-directive-menu"
      data-testid="cad-directive-menu"
      data-ui-id="M.DIRECTIVE_MENU"
      data-edit-mode={String(Boolean(editingCommand))}
      style={{ left: `${left}px`, top: `${top}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="cad-dir-hdr">
        <UiTag id="M.DIRECTIVE_MENU" />
        <strong>
          {editingCommand ? '原地修改图例' : '转正指挥图例'} ·{' '}
          {effectiveCat === 'line'
            ? editingCommand
              ? '折线'
              : `连通折线 (${selection.segments.length}截)`
            : effectiveCat === 'point'
              ? '单点'
              : '局部面'}
        </strong>
        <button type="button" className="cad-dir-close" onClick={onClose}>
          ✕
        </button>
      </div>

      {friendlyUnits.length > 0 && (
        <div className="cad-dir-section">
          <div className="cad-dir-sub">执行部队（不勾也可先转正再拖 P1 名牌）：</div>
          <div className="cad-dir-pills">
            {friendlyUnits.map((u) => {
              const active = checkedUnitIds.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  className={`doc-pill ${active ? 'active' : ''}`}
                  data-testid={`dir-menu-unit-${u.id}`}
                  onClick={() => toggleUnit(u.id)}
                >
                  {u.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {hasWaveDest && unlockedWaves.length > 0 && (
        <div className="cad-dir-section">
          <div className="cad-dir-sub">归属波次：</div>
          <div className="cad-dir-pills">
            {unlockedWaves.map((w) => (
              <button
                key={w.id}
                type="button"
                className={`doc-pill ${selectedWaveId === w.id ? 'active' : ''}`}
                data-testid={`dir-menu-wave-${w.id}`}
                onClick={() => {
                  if (editingCommand && onChangeEditingWave) {
                    onChangeEditingWave(editingCommand.id, w.id);
                  } else {
                    setSelectedWaveId(w.id);
                  }
                }}
              >
                第{w.index}波次
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="cad-dir-list">
        {options.map((opt, idx) => {
          const isCurrent =
            editingCommand &&
            editingCommand.directiveKind === opt.kind &&
            editingCommand.buildInstanceTemplate === opt.buildTemplate &&
            editingCommand.weaponClass === opt.weaponClass;
          return (
            <button
              key={`${opt.kind}-${opt.buildTemplate ?? opt.weaponClass ?? idx}`}
              type="button"
              className={`cad-dir-item table-${opt.targetTable} ${isCurrent ? 'current' : ''}`}
              data-testid={`dir-opt-${opt.kind}${opt.buildTemplate ? `-${opt.buildTemplate}` : opt.weaponClass ? `-${opt.weaponClass}` : ''}`}
              onClick={() => onSelectDirective(opt, checkedUnitIds, selectedWaveId)}
            >
              <span className="cad-dir-sym">{opt.badgeSymbol}</span>
              <span className="cad-dir-lbl">{opt.label}</span>
              <span className="cad-dir-dest">
                {opt.targetTable === 'wave_ledger' ? '→ 波次表' : '→ 附属表'}
              </span>
            </button>
          );
        })}
      </div>

      {editingCommand && onRevertToDraft && (
        <div className="cad-dir-footer">
          <button
            type="button"
            className="paper-inline-btn mini danger-ink"
            data-testid="revert-cmd-to-draft-btn"
            onClick={() => onRevertToDraft(editingCommand.id)}
          >
            退回草稿层
          </button>
        </div>
      )}
    </div>
  );
};
