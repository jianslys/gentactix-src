// GenTactix V2 frontend · A1 并行附属「指挥命令表」（工程实例 / 拉电缆 / 许可边界活动面，支持随时撤销）

import React from 'react';
import {
  directiveLabel,
  type CombatDoctrine,
  type PromotedCommandGraphic,
} from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';
import { CommandDoctrinePills } from './CommandDoctrinePills';
import { UiTag } from './UiTag';

export interface AuxCommandLedgerProps {
  commands: PromotedCommandGraphic[];
  units: UnitState[];
  highlightedCommandId: string | null;
  onHighlightCommand: (cmdId: string | null) => void;
  onToggleUnit: (cmdId: string, unitId: number) => void;
  onUpdateDoctrine: (cmdId: string, patch: Partial<CombatDoctrine>) => void;
  onDispatchCommand: (cmdId: string) => void;
  onRevokeCommand: (cmdId: string) => void;
}

const STATUS_LABEL: Record<PromotedCommandGraphic['status'], string> = {
  draft_promoted: '待下达',
  signed_locked: '已锁',
  in_transit: '传达中',
  active: '生效中',
  revoking: '撤除传达中',
  revoked: '已撤除（已做功保留）',
};

export const AuxCommandLedger: React.FC<AuxCommandLedgerProps> = ({
  commands,
  units,
  highlightedCommandId,
  onHighlightCommand,
  onToggleUnit,
  onUpdateDoctrine,
  onDispatchCommand,
  onRevokeCommand,
}) => {
  const friendlyUnits = units.filter((u) => u.team === 'red');
  const auxList = commands.filter((c) => c.targetTable === 'aux_command_ledger');

  return (
    <div className="aux-ledger-body" data-testid="aux-command-ledger" data-ui-id="A1.AUX">
      <div className="aux-ledger-hint">
        <UiTag id="A1.AUX" /> 工程实例、两实例拉电缆与活动事件面边界（独立于波次表 · 允许随时撤销，已完工程成果永久保留）
      </div>

      {auxList.length === 0 ? (
        <div className="aux-ledger-empty">
          暂无附属命令。在参谋图选中单个草稿面或点，按 [F] 转正为工程建造、拉电缆或巡逻/救护/扫雷等事件边界即可入表。
        </div>
      ) : (
        <div className="aux-card-list">
          {auxList.map((cmd) => {
            const isRevoked = cmd.status === 'revoked';
            const isRevoking = cmd.status === 'revoking';
            const isHl = highlightedCommandId === cmd.id;
            return (
              <div
                key={cmd.id}
                className={`aux-cmd-card status-${cmd.status} ${isHl ? 'highlighted' : ''}`}
                data-testid={`aux-card-${cmd.id}`}
                data-status={cmd.status}
                onClick={() => onHighlightCommand(isHl ? null : cmd.id)}
              >
                <div className="aux-card-top">
                  <strong className="aux-cmd-title">
                    {directiveLabel(cmd.directiveKind, cmd.buildInstanceTemplate, cmd.weaponClass)}
                  </strong>
                  <span className={`aux-status-badge status-${cmd.status}`}>
                    {STATUS_LABEL[cmd.status]}
                  </span>
                  <div className="aux-card-actions">
                    {cmd.status === 'draft_promoted' && (
                      <button
                        type="button"
                        className="paper-inline-btn mini"
                        data-testid={`aux-dispatch-${cmd.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDispatchCommand(cmd.id);
                        }}
                      >
                        下达
                      </button>
                    )}
                    {!isRevoked && !isRevoking && (
                      <button
                        type="button"
                        className="paper-inline-btn mini danger-ink"
                        data-testid={`aux-revoke-${cmd.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRevokeCommand(cmd.id);
                        }}
                      >
                        撤销
                      </button>
                    )}
                  </div>
                </div>

                <div className="aux-unit-pills" onClick={(e) => e.stopPropagation()}>
                  <span className="aux-sub-lbl">适用部队：</span>
                  {friendlyUnits.map((u) => {
                    const active = cmd.unitIds.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        type="button"
                        className={`doc-pill ${active ? 'active' : ''}`}
                        data-testid={`aux-unit-${cmd.id}-${u.id}`}
                        disabled={isRevoked}
                        onClick={() => onToggleUnit(cmd.id, u.id)}
                      >
                        {u.name}
                      </button>
                    );
                  })}
                </div>

                <CommandDoctrinePills
                  cmdId={cmd.id}
                  kind={cmd.directiveKind}
                  doctrine={cmd.doctrine}
                  locked={isRevoked}
                  onChange={onUpdateDoctrine}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
