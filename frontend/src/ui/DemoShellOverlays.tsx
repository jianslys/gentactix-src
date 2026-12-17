// GenTactix V2 frontend · D11-A 极简头尾壳（可折叠快捷键卡 / 非阻塞任务简报 / 终局战报结算页 / 实体卡与存读档）

import React, { useEffect, useState } from 'react';
import type { GroundObject, WorldSnapshot } from '../engine/types';
import { CadenceDebugDrawer } from './CadenceDebugDrawer';
import { REntityCard } from './REntityCard';
import { SaveLoadModal } from './SaveLoadModal';

export interface DemoShellOverlaysProps {
  snapshot: WorldSnapshot;
  inspectedObject?: { obj: GroundObject; x: number; y: number } | null;
  onCloseInspectedObject?: () => void;
  saveLoadOpen?: boolean;
  onCloseSaveLoad?: () => void;
  backendMode?: 'http' | 'mock';
  onSaveWorld?: () => Promise<{ json: string; sha256: string; tick: number } | null>;
  onLoadWorld?: (json: string) => Promise<{ ok: boolean; tick: number; authoritative_sha256: string } | null>;
  missionBriefOpen?: boolean;
  onCloseMissionBrief?: () => void;
  onStartPlay?: () => void;
  onRestartScenario?: () => Promise<void> | void;
}

function formatLegitimacyGrade(val: number): string {
  if (val >= 1.1) return '甲等（军纪严明）';
  if (val >= 0.95) return '乙等（合规履职）';
  if (val >= 0.8) return '丙等（存在瑕疵）';
  return '警戒（合法性受损）';
}

export const DemoShellOverlays: React.FC<DemoShellOverlaysProps> = ({
  snapshot,
  inspectedObject,
  onCloseInspectedObject,
  saveLoadOpen = false,
  onCloseSaveLoad,
  backendMode = 'mock',
  onSaveWorld,
  onLoadWorld,
  missionBriefOpen = false,
  onCloseMissionBrief,
  onStartPlay,
  onRestartScenario,
}) => {
  const [dismissedOutcome, setDismissedOutcome] = useState<string | null>(null);

  const mission = snapshot.missionStatus;
  const outcome = mission?.outcome ?? 'ongoing';

  useEffect(() => {
    if (outcome === 'ongoing' && dismissedOutcome !== null) {
      setDismissedOutcome(null);
    }
  }, [outcome, dismissedOutcome]);

  const showDebrief = outcome !== 'ongoing' && dismissedOutcome !== outcome;
  const redUnits = snapshot.units.filter((u) => u.team === 'red');
  const blueUnits = snapshot.units.filter((u) => u.team === 'blue');
  const redMen = redUnits.reduce((acc, u) => acc + (u.alive ? u.soldiers : 0), 0);
  const blueMen = blueUnits.reduce((acc, u) => acc + (u.alive ? u.soldiers : 0), 0);
  const scenTitle = snapshot.scenarioMeta?.scenarioTitle || '测试沙盘 · Sandbox';
  const legitimacy = mission?.legitimacy ?? 1.0;

  return (
    <>
      {inspectedObject && onCloseInspectedObject && (
        <REntityCard
          obj={inspectedObject.obj}
          x={inspectedObject.x}
          y={inspectedObject.y}
          onClose={onCloseInspectedObject}
        />
      )}

      {onSaveWorld && onLoadWorld && onCloseSaveLoad && (
        <SaveLoadModal
          open={saveLoadOpen}
          backendMode={backendMode}
          currentTick={snapshot.tick}
          currentSha256={snapshot.authoritativeSha256}
          onSaveWorld={onSaveWorld}
          onLoadWorld={onLoadWorld}
          onClose={onCloseSaveLoad}
        />
      )}

      {/* 非阻塞开局任务简报抽屉（仅在主动开启时渲染） */}
      {missionBriefOpen && onCloseMissionBrief && (
        <div
          data-testid="mission-brief-modal"
          onClick={onCloseMissionBrief}
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 82,
            background: 'rgba(13, 18, 22, 0.62)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'auto',
          }}
        >
          <div
            role="dialog"
            aria-label="作战任务简报"
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '460px',
              maxWidth: '92vw',
              padding: '18px 20px',
              background: '#f3ebd8',
              border: '2px solid #493f32',
              color: '#23201b',
              boxShadow: '0 18px 42px rgba(0, 0, 0, 0.5)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
              <div>
                <div style={{ fontSize: '11px', letterSpacing: '0.16em', color: '#6b5c48' }}>GENTACTIX V2 · 无剧情测试沙盘</div>
                <div style={{ fontSize: '17px', fontWeight: 700, marginTop: '2px' }}>{scenTitle}</div>
              </div>
              <button
                type="button"
                data-testid="mission-brief-close"
                className="paper-inline-btn"
                onClick={onCloseMissionBrief}
              >
                关闭
              </button>
            </div>
            <div style={{ fontSize: '12.5px', lineHeight: 1.65, borderTop: '1px solid #c9bc9f', paddingTop: '10px' }}>
              <p style={{ margin: '0 0 8px' }}>
                <strong>沙盘状态：</strong>
                16s 确定性步长 · 8m 战术网格 · 要点 红方 {mission?.redObjectives ?? 0} / 蓝方{' '}
                {mission?.blueObjectives ?? 0}（共 {mission?.totalObjectives ?? 3} 处）。
              </p>
              <p style={{ margin: '0 0 8px' }}>
                <strong>红方测试编组：</strong>共 {redUnits.length} 支单元（现存 {redMen} 人，含指挥、步兵、重武器与装甲载具）。
              </p>
              <p style={{ margin: '0 0 12px', color: '#584e40' }}>
                操作提示：按 <code>[M]</code> 切换副图手绘标绘；顶栏可切换 <code>视角：裁判全图</code> 与 <code>场图：G场/L场</code> 实时检视物理场。
              </p>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', borderTop: '1px solid #c9bc9f', paddingTop: '10px' }}>
              {onRestartScenario && (
                <button
                  type="button"
                  className="paper-inline-btn"
                  data-testid="mission-brief-restart"
                  onClick={() => {
                    onCloseMissionBrief();
                    void onRestartScenario();
                  }}
                >
                  重置战局
                </button>
              )}
              <button
                type="button"
                className="desk-ink-btn"
                data-testid="mission-brief-start"
                onClick={() => {
                  onCloseMissionBrief();
                  onStartPlay?.();
                }}
              >
                开始推演
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 终局战报结算页（胜负/平局自动弹出，可继续观战或一键重开） */}
      {showDebrief && (
        <div
          data-testid="mission-debrief-modal"
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 88,
            background: 'rgba(11, 15, 19, 0.72)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            pointerEvents: 'auto',
          }}
        >
          <div
            role="dialog"
            aria-label="终局战报结算"
            style={{
              width: '480px',
              maxWidth: '92vw',
              padding: '20px 22px',
              background: '#f5eedc',
              border: '2px solid #3c3329',
              color: '#1e1b16',
              boxShadow: '0 22px 50px rgba(0, 0, 0, 0.58)',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '12px' }}>
              <div>
                <div style={{ fontSize: '11px', letterSpacing: '0.18em', color: '#6b5c48' }}>战地终局结算档案</div>
                <div style={{ fontSize: '20px', fontWeight: 800, marginTop: '3px' }}>
                  {outcome === 'red_victory' ? '红方胜利 · 战区肃清' : outcome === 'blue_victory' ? '蓝方胜利 · 防线失守' : '战局平局 · 双方僵持'}
                </div>
              </div>
              <span
                style={{
                  padding: '3px 9px',
                  border: `2px solid ${outcome === 'red_victory' ? '#2c6e49' : outcome === 'blue_victory' ? '#9e2a2b' : '#7a6337'}`,
                  color: outcome === 'red_victory' ? '#2c6e49' : outcome === 'blue_victory' ? '#9e2a2b' : '#7a6337',
                  fontWeight: 800,
                  fontSize: '12px',
                  letterSpacing: '0.12em',
                }}
              >
                {outcome === 'red_victory' ? '胜 局' : outcome === 'blue_victory' ? '败 局' : '平 局'}
              </span>
            </div>

            <div
              style={{
                padding: '10px 12px',
                background: 'rgba(182, 165, 132, 0.22)',
                border: '1px solid #c9bc9f',
                fontSize: '12.5px',
                lineHeight: 1.6,
                marginBottom: '12px',
              }}
            >
              <div><strong>结案判词：</strong>{mission?.reason || '战役达到终局条件'}</div>
              <div><strong>历经拍数：</strong>T#{snapshot.tick}（{snapshot.tick * 16} 秒）</div>
              <div>
                <strong>要点控制：</strong>红方 {mission?.redObjectives ?? 0} / 蓝方 {mission?.blueObjectives ?? 0}（共 {mission?.totalObjectives ?? 0}）
              </div>
              <div><strong>存活兵力：</strong>我方 {redMen} 人 · 敌方（已观测）{blueMen} 人</div>
              <div>
                <strong>合法性评级：</strong>{legitimacy.toFixed(2)} — {formatLegitimacyGrade(legitimacy)}
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button
                type="button"
                className="paper-inline-btn"
                data-testid="debrief-continue-btn"
                onClick={() => setDismissedOutcome(outcome)}
              >
                继续观战
              </button>
              {onRestartScenario && (
                <button
                  type="button"
                  className="desk-ink-btn"
                  data-testid="debrief-restart-btn"
                  onClick={() => {
                    setDismissedOutcome(null);
                    void onRestartScenario();
                  }}
                >
                  重新开局
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      <CadenceDebugDrawer />
    </>
  );
};
