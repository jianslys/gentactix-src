// GenTactix V2 frontend · 紧凑复古作战条令拨片组（零 <select> 原地切换 ROE / 机动 / 撤退条令）

import React from 'react';
import {
  DROP_POLICY_META,
  MOVE_STANCE_META,
  RETREAT_MODE_META,
  ROE_META,
  type AnyDirectiveKind,
  type CombatDoctrine,
  type DropPolicy,
  type FireRoe,
  type MoveDoctrine,
} from '../drawing/commandDirectiveTypes';

const ROE_ORDER: FireRoe[] = ['fire_at_will', 'return_fire', 'hold_fire'];
const MOVE_ORDER: MoveDoctrine[] = ['fast', 'normal', 'stealth'];
const DROP_ORDER: DropPolicy[] = ['none', 'heavy_weapons', 'supplies'];

export interface CommandDoctrinePillsProps {
  cmdId: string;
  kind: AnyDirectiveKind;
  doctrine: CombatDoctrine;
  locked: boolean;
  onChange: (cmdId: string, patch: Partial<CombatDoctrine>) => void;
}

export const CommandDoctrinePills: React.FC<CommandDoctrinePillsProps> = ({
  cmdId,
  kind,
  doctrine,
  locked,
  onChange,
}) => {
  const nextCycle = <T,>(arr: T[], cur: T): T => arr[(arr.indexOf(cur) + 1) % arr.length]!;

  return (
    <div className="cmd-doctrine-pills" data-testid={`doctrine-pills-${cmdId}`} data-ui-id={`CMD.DOC.${cmdId}`}>
      <button
        type="button"
        className={`doc-pill roe-${doctrine.roe}`}
        data-testid={`doc-roe-${cmdId}`}
        disabled={locked}
        onClick={(e) => {
          e.stopPropagation();
          onChange(cmdId, { roe: nextCycle(ROE_ORDER, doctrine.roe) });
        }}
        title="点击切换开火条令 (ROE)"
      >
        {ROE_META[doctrine.roe]}
      </button>

      <button
        type="button"
        className="doc-pill"
        data-testid={`doc-move-${cmdId}`}
        disabled={locked}
        onClick={(e) => {
          e.stopPropagation();
          onChange(cmdId, { moveStance: nextCycle(MOVE_ORDER, doctrine.moveStance) });
        }}
        title="点击切换行进/机动姿态"
      >
        {MOVE_STANCE_META[doctrine.moveStance]}
      </button>

      <button
        type="button"
        className={`doc-pill ${doctrine.conserveAmmo ? 'active' : ''}`}
        data-testid={`doc-ammo-${cmdId}`}
        disabled={locked}
        onClick={(e) => {
          e.stopPropagation();
          onChange(cmdId, { conserveAmmo: !doctrine.conserveAmmo });
        }}
        title="点击开关节约弹药"
      >
        {doctrine.conserveAmmo ? '节弹✓' : '常规弹耗'}
      </button>

      {kind === 'retreat' && (
        <>
          <button
            type="button"
            className={`doc-pill ${doctrine.retreatMode === 'flee' ? 'warn' : ''}`}
            data-testid={`doc-retreat-${cmdId}`}
            disabled={locked}
            onClick={(e) => {
              e.stopPropagation();
              const nextMode = doctrine.retreatMode === 'flee' ? 'orderly' : 'flee';
              onChange(cmdId, { retreatMode: nextMode });
            }}
            title="切换撤退方式：有序撤退 / 直接跑路"
          >
            {RETREAT_MODE_META[doctrine.retreatMode ?? 'orderly']}
          </button>
          {(doctrine.retreatMode ?? 'orderly') === 'orderly' && (
            <button
              type="button"
              className="doc-pill"
              data-testid={`doc-drop-${cmdId}`}
              disabled={locked}
              onClick={(e) => {
                e.stopPropagation();
                onChange(cmdId, { dropPolicy: nextCycle(DROP_ORDER, doctrine.dropPolicy ?? 'none') });
              }}
              title="切换有序撤退抛弃策略"
            >
              {DROP_POLICY_META[doctrine.dropPolicy ?? 'none']}
            </button>
          )}
        </>
      )}
    </div>
  );
};
