// GenTactix V2 frontend · 单位态势检视器与 16s 演出日志（W3/W4）

import React from 'react';
import { computeCommandDelay, remoteDelayText } from '../engine/directives';
import type { PlaybackLogEntry, UnitState } from '../engine/types';
import { useGameOptional } from '../store/gameContext';
import { UiTag } from './UiTag';
import { UNIT_ROLE_LABELS } from './UnitCardModal';

export { UnitCardModal, type UnitCardModalProps } from './UnitCardModal';

export interface UnitInspectorBodyProps {
  units: UnitState[];
  hqUnitId: number;
  directRadiusM: number;
  selectedUnitId?: number;
  onSelectUnit: (id: number) => void;
}

const BODY_REGION_NAMES = ['头', '躯干', '上肢', '下肢'] as const;
const SUBSYSTEM_NAMES = ['引擎', '履带', '主炮', '座圈', '观瞄', '电台', '弹药', '油箱'] as const;

function integrityClass(v: number): string {
  if (v >= 0.7) return 'ok';
  if (v >= 0.3) return 'warn';
  return 'crit';
}

export const UnitInspectorBody: React.FC<UnitInspectorBodyProps> = ({
  units,
  hqUnitId,
  directRadiusM,
  selectedUnitId,
  onSelectUnit,
}) => {
  const game = useGameOptional();
  const hq = units.find((u) => u.id === hqUnitId);
  const selected = units.find((u) => u.id === selectedUnitId) ?? hq;
  const delay = selected ? computeCommandDelay(hq, selected, directRadiusM) : undefined;
  const detail = game?.devSampleUnitDetail ?? game?.selectedUnitDetail ?? null;

  const strengthColor = selected?.team === 'red' ? '#436779' : '#a94f43';
  const orgPct = selected ? Math.max(0, 100 - (selected.suppression ?? 0)) : 100;
  const ammoPct = selected && (selected.maxAmmo ?? 0) > 0 ? Math.min(100, Math.round(((selected.ammo ?? 0) / selected.maxAmmo) * 100)) : 100;

  return (
    <div className="inspector-body-root">
      <div className="inspector-heading-row">
        <span className="inspector-eyebrow">编制与损管簿</span>
        <span className="inspector-callsign">F-031{selected?.id ?? 0}</span>
      </div>

      <div className="row" data-ui-id="I1" style={{ gap: '3px', padding: '0 2px' }}>
        <UiTag id="I1" />
        {units.map((u) => (
          <button
            key={u.id}
            type="button"
            data-testid={`select-unit-${u.id}`}
            className={u.id === selected?.id ? 'btn active' : 'btn'}
            style={{ padding: '2px 6px', fontSize: '11px' }}
            onClick={() => onSelectUnit(u.id)}
          >
            {u.name}
          </button>
        ))}
      </div>

      {selected && (
        <div className="inspector-stack">
          <div className="inspector-card inspector-top-card">
            <div className="inspector-unit-display">
              <div
                className="inspector-app6-box"
                style={{
                  background: selected.team === 'red' ? '#4c6875' : '#6c423b',
                  borderColor: selected.team === 'red' ? '#c2d4d9' : '#ddab8f',
                }}
              >
                <span className="inspector-app6-echelon">
                  {selected.role === 'platoon_hq' ? 'III' : selected.isVehicle ? 'I' : 'II'}
                </span>
                <svg width="32" height="22" viewBox="0 0 32 22">
                  {selected.isVehicle ? (
                    <rect x="6" y="5" width="20" height="12" rx="6" fill="none" stroke="#c2d4d9" strokeWidth="1.4" />
                  ) : selected.role === 'platoon_hq' ? (
                    <text x="16" y="15" textAnchor="middle" fill="#c2d4d9" fontSize="10" fontFamily="Consolas, monospace">
                      HQ
                    </text>
                  ) : (
                    <>
                      <line x1="2" y1="2" x2="30" y2="20" stroke="#c2d4d9" strokeWidth="1.4" />
                      <line x1="30" y1="2" x2="2" y2="20" stroke="#c2d4d9" strokeWidth="1.4" />
                    </>
                  )}
                </svg>
              </div>
              <div className="inspector-unit-meta">
                <div className="inspector-unit-name" data-ui-id="I2">
                  <UiTag id="I2" />
                  <span>{selected.name}</span>
                </div>
                <span className="inspector-unit-code">
                  {selected.id} / {UNIT_ROLE_LABELS[selected.role] ?? selected.role}
                </span>
              </div>
            </div>
            <div className="inspector-status-tag" style={{ borderColor: selected.suppression > 40 ? '#a94f43' : '#56695e' }}>
              <i style={{ background: selected.suppression > 40 ? '#c94a3d' : '#a2b89b' }} />
              {selected.activity.type === 'idle' || selected.activity.type === 'hold' ? '待命 · 通信正常' : `执行任务：${selected.activity.type}`}
            </div>
          </div>

          <div className="inspector-card" data-ui-id="I3">
            <div className="inspector-section-title">
              <span>
                <UiTag id="I3" />
                作战实力
              </span>
              <small>COMBAT STRENGTH</small>
            </div>
            <div className="inspector-strength">
              <b data-testid="inspector-soldiers">{selected.soldiers}</b>
              <span>/ {selected.maxSoldiers}</span>
              <label>在位人员</label>
            </div>

            <div className="inspector-metric">
              <div className="inspector-metric-head">
                <span>组织度 / 压制</span>
                <b data-testid="inspector-suppression">
                  {orgPct}% (压制 {selected.suppression}%)
                </b>
              </div>
              <div className="inspector-metric-track">
                <div
                  className="inspector-metric-fill"
                  style={{
                    width: `${orgPct}%`,
                    background:
                      selected.suppression > 50
                        ? 'repeating-linear-gradient(90deg,#a94f43 0,#a94f43 16px,transparent 16px,transparent 19px)'
                        : undefined,
                  }}
                />
              </div>
            </div>

            <div className="inspector-metric amber">
              <div className="inspector-metric-head">
                <span>弹药储备</span>
                <b data-testid="inspector-ammo">
                  {selected.ammo}/{selected.maxAmmo} ({ammoPct}%)
                </b>
              </div>
              <div className="inspector-metric-track">
                <div className="inspector-metric-fill" style={{ width: `${ammoPct}%` }} />
              </div>
            </div>

            <div className="inspector-metric">
              <div className="inspector-metric-head">
                <span>工事 / 作业进度</span>
                <b>{Math.round(selected.workProgress * 100)}%</b>
              </div>
              <div className="inspector-metric-track">
                <div className="inspector-metric-fill" style={{ width: `${Math.round(selected.workProgress * 100)}%` }} />
              </div>
            </div>
          </div>

          <div className="inspector-card">
            <div className="inspector-section-title">
              <span>位置与环境</span>
              <small>POSITION</small>
            </div>
            <div className="inspector-data-grid">
              <div className="inspector-datum">
                <label>战区坐标</label>
                <b data-testid="inspector-pos">
                  ({selected.pos.x.toFixed(1)}, {selected.pos.y.toFixed(1)}) m
                </b>
              </div>
              <div className="inspector-datum">
                <label>交战纪律</label>
                <b>{selected.discipline}</b>
              </div>
              <div className="inspector-datum">
                <label>指挥通联</label>
                <b style={{ color: delay?.remote ? '#d8b46e' : '#b7c8ad' }}>
                  {delay?.remote ? `无线电 +${delay.delayTicks}拍` : '直连 0s'}
                </b>
              </div>
              <div className="inspector-datum">
                <label>阵营识别</label>
                <b style={{ color: strengthColor === '#436779' ? '#a6c4cf' : '#df9b8e' }}>
                  {selected.team === 'red' ? '己方实报' : '敌情推定'}
                </b>
              </div>
            </div>
          </div>

          <div className="inspector-card">
            <div className="inspector-section-title">
              <span>当前意图</span>
              <small>COMMAND INTENT</small>
            </div>
            <div className="inspector-order-card">
              <div className="inspector-order-kind">当前状态：{selected.activity.type}</div>
              <p>点击地图上对应兵牌可调出单兵部位与个人物品清单（W3）；按 M 展开参谋印刷副图。</p>
            </div>
          </div>

          <div className="meta-note" data-ui-id="I4" style={{ fontSize: '10px' }}>
            <UiTag id="I4" />
            动作：{selected.activity.type} · 作业 {Math.round(selected.workProgress * 100)}% · {selected.discipline}
          </div>
          {selected.role === 'platoon_hq' && (
            <div className="meta-note" data-testid="hq-move-rule" data-ui-id="I5">
              <UiTag id="I5" />
              排长指挥官仅能通过 UIO 手写板编写移动纸条执行移动。
            </div>
          )}
          {delay && delay.remote && (
            <div className="remote-banner" data-ui-id="I5">
              <UiTag id="I5" />
              {remoteDelayText(delay)}
            </div>
          )}
        </div>
      )}

      {detail?.soldiers && detail.soldiers.length > 0 && (
        <div className="detail-card" data-testid="unit-detail-soldiers" data-ui-id="W3.I6">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="meta-note">
              <UiTag id="W3.I6" />
              单兵 4 部位（{detail.callsign}）
            </span>
            {game?.devSampleUnitDetail && (
              <button
                type="button"
                className="win-btn"
                onClick={() => game.setDevSampleUnitDetail(null)}
              >
                退出样板
              </button>
            )}
          </div>
          {detail.soldiers.slice(0, 4).map((s) => (
            <div key={s.soldier_id} className="detail-soldier-row">
              <span className="meta-note">
                #{s.soldier_id} HP {Math.round(s.hp)}/{s.max_hp}
                {s.bleed_rate_per_tick > 0 ? ` · 出血${s.bleed_rate_per_tick.toFixed(1)}` : ''}
              </span>
              <div className="region-grid">
                {s.regions.map((r, rIdx) => (
                  <span key={rIdx} className={`region-pill ${integrityClass(r.integrity)}`}>
                    {BODY_REGION_NAMES[rIdx]} {Math.round(r.integrity * 100)}%
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {detail?.vehicle_damage && (
        <div className="detail-card" data-testid="unit-detail-vehicle" data-ui-id="W3.I7">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <span className="meta-note">
              <UiTag id="W3.I7" />
              装甲 8 子系统（{detail.callsign}）
            </span>
            {game?.devSampleUnitDetail && (
              <button
                type="button"
                className="win-btn"
                onClick={() => game.setDevSampleUnitDetail(null)}
              >
                退出样板
              </button>
            )}
          </div>
          <div className="meta-note">
            RHA 前/侧/后/顶：{detail.vehicle_damage.armor_rha.front_mm}/{detail.vehicle_damage.armor_rha.side_mm}/
            {detail.vehicle_damage.armor_rha.rear_mm}/{detail.vehicle_damage.armor_rha.top_mm}mm · 乘员{' '}
            {detail.vehicle_damage.crew_alive}/{detail.vehicle_damage.crew_max}
            {detail.vehicle_damage.burning ? ' · 🔥起火' : ''}
            {detail.vehicle_damage.ammo_cooked_off ? ' · 💥殉爆' : ''}
          </div>
          <div className="subsys-grid">
            {detail.vehicle_damage.subsystems.map((val, idx) => (
              <div key={idx} className={`region-pill ${integrityClass(val)}`}>
                {SUBSYSTEM_NAMES[idx]} {Math.round(val * 100)}%
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export const PlaybackLogBody: React.FC<{ log: PlaybackLogEntry[] }> = ({ log }) => (
  <div data-ui-id="G1" style={{ display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '11px', fontFamily: 'monospace' }}>
    <UiTag id="G1" />
    {log.length === 0 ? (
      <span className="meta-note" style={{ color: '#556877', fontStyle: 'italic' }}>
        等待走表推进 (WAITING FOR TIME STEP)...
      </span>
    ) : (
      log.map((item, idx) => (
        <div key={`${item.ms}-${idx}`} style={{ display: 'flex', gap: '6px', color: '#b0c4d2', borderLeft: '2px solid rgba(82, 108, 124, 0.4)', paddingLeft: '5px' }}>
          <span style={{ color: '#c89f55', fontWeight: 600 }}>+{(item.ms / 1000).toFixed(1)}s</span>
          <span>{item.text}</span>
        </div>
      ))
    )}
  </div>
);

export interface UnitInspectorProps {
  units: UnitState[];
  hqUnitId: number;
  directRadiusM: number;
  selectedUnitId?: number;
  log: PlaybackLogEntry[];
  onSelectUnit: (id: number) => void;
}

export const UnitInspector: React.FC<UnitInspectorProps> = ({
  units,
  hqUnitId,
  directRadiusM,
  selectedUnitId,
  log,
  onSelectUnit,
}) => (
  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
    <div className="panel" data-testid="unit-inspector" data-ui-id="W3">
      <div className="panel-header">
        <span>
          <UiTag id="W3" kind="win" />
          单位态势检视（逐秒防剧透）
        </span>
      </div>
      <UnitInspectorBody
        units={units}
        hqUnitId={hqUnitId}
        directRadiusM={directRadiusM}
        selectedUnitId={selectedUnitId}
        onSelectUnit={onSelectUnit}
      />
    </div>
    <div className="panel" data-testid="playback-log" data-ui-id="W4" style={{ maxHeight: '160px', overflowY: 'auto' }}>
      <div className="panel-header">
        <span>
          <UiTag id="W4" kind="win" />
          16s 演出日志
        </span>
      </div>
      <PlaybackLogBody log={log} />
    </div>
  </div>
);
