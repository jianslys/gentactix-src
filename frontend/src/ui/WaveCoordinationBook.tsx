// GenTactix V2 frontend · A 族多页 PR 多轨波次协同大表（A1）
// 1. 第 1 页（正式签字总表）：全波次时间线叠合对照总轨 + 未锁波次可现场拖拽微调 + 落笔签发锁死；
// 2. 第 2..N 页（单波次分表）：独立子序列时间轨；'aux' 页签：可随时撤销的附属指挥命令表；
// 3. 底边 GSAP 拉手体验 1:1 对齐 F1；彻底零 HTML <select>。

import React, { useState } from 'react';
import type { CombatDoctrine, PromotedCommandGraphic } from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';
import type { TacticalPlanState, TacticalWave } from '../store/tacticalPlanStore';
import { AuxCommandLedger } from './AuxCommandLedger';
import { pulseStampConfirm } from './secondaryMotion';
import { UiTag } from './UiTag';
import { A1_DEFAULT_W1_HEIGHT_PX, useA1Shutter } from './useA1Shutter';
import { WaveTimelineTrackView } from './WaveTimelineTrackView';

export interface WaveBookPromotedCtrl {
  auxActiveCount: number;
  highlightedCommandId: string | null;
  onHighlightCommand: (cmdId: string | null) => void;
  onFlipFrontSide: (cmdId: string) => void;
  onToggleUnit: (cmdId: string, unitId: number) => void;
  onAttachUnitAtStart: (cmdId: string, unitId: number) => void;
  onUpdateDoctrine: (cmdId: string, patch: Partial<CombatDoctrine>) => void;
  onUpdateSchedule: (
    cmdId: string,
    patch: { startTimeText?: string; endTimeText?: string; heavyFireRounds?: number; unitId?: number },
  ) => void;
  onMoveUnitClip: (
    cmdId: string,
    unitId: number,
    nextStartSec: number,
    nextEndSec: number | undefined,
    soloAltMode: boolean,
  ) => void;
  onMoveToWave: (cmdId: string, waveId: string) => void;
  onUpdateMasterTimes: (start: string, end: string) => void;
  onRevertToDraft: (cmdId: string) => void;
  onDispatchAux: (cmdId: string) => void;
  onRevokeAux: (cmdId: string) => void;
}

export interface WaveCoordinationBookProps {
  plan: TacticalPlanState;
  units: UnitState[];
  currentClockSec?: number;
  savedOpenRatioRef?: React.MutableRefObject<number>;
  avoidRightRail?: boolean;
  onAddWave: () => void;
  onUpdateWaveTimes: (waveId: string, start: string, end: string) => void;
  onFocusWave: (waveId: string | 'all') => void;
  onSignDraftWaves: () => void;
  promotedCtrl?: WaveBookPromotedCtrl;
}

export const WaveCoordinationBook: React.FC<WaveCoordinationBookProps> = ({
  plan,
  units,
  currentClockSec,
  savedOpenRatioRef,
  avoidRightRail = false,
  onAddWave,
  onUpdateWaveTimes,
  onFocusWave,
  onSignDraftWaves,
  promotedCtrl,
}) => {
  const [pageIdx, setPageIdx] = useState<number | 'aux'>(0);
  const [draggingCmdId, setDraggingCmdId] = useState<string | null>(null);
  const [hotDropKey, setHotDropKey] = useState<string | null>(null);

  const shutter = useA1Shutter(savedOpenRatioRef);

  const waveCommands: PromotedCommandGraphic[] = (plan.promotedCommands ?? []).filter(
    (c) => c.targetTable === 'wave_ledger',
  );
  const unlockedWaveCount = plan.waves.filter((w) => !w.locked).length;
  const activeWavePage: TacticalWave | null =
    typeof pageIdx === 'number' && pageIdx > 0 ? (plan.waves[pageIdx - 1] ?? null) : null;

  const switchToPage = (nextPage: number | 'aux') => {
    setPageIdx(nextPage);
    if (nextPage === 0 || nextPage === 'aux') {
      onFocusWave('all');
    } else {
      const w = plan.waves[nextPage - 1];
      if (w) onFocusWave(w.id);
    }
  };

  return (
    <div
      ref={shutter.clipRef}
      className={`a1-shutter-clip-frame ${avoidRightRail ? 'avoid-o1' : ''}`}
      data-testid="a1-shutter-clip"
      data-avoid-o1={String(Boolean(avoidRightRail))}
      style={{ top: `${A1_DEFAULT_W1_HEIGHT_PX}px` }}
    >
      <section
        ref={shutter.boardRef}
        className="a1-wave-book"
        data-testid="a1-wave-book"
        data-ui-id="A1"
        data-a1-scope="map-bound-only"
        onPointerDown={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div
          ref={shutter.handleRef}
          className="a1-bottom-handle"
          data-testid="a1-bottom-handle"
          data-ui-id="A1.HANDLE"
          role="slider"
          aria-label="波次协同大表底边拉手"
          aria-orientation="vertical"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={0}
          tabIndex={0}
          onPointerDown={shutter.handlePointerDown}
          onClick={shutter.handleClick}
        >
          <UiTag id="A1" kind="win" />
          <UiTag id="A1.HANDLE" />
          <strong>
            波次协同大表（{plan.waves.length} 波次 · {waveCommands.length} 项）
          </strong>
          <span ref={shutter.hintRef} className="a1-handle-hint">
            ▲
          </span>
        </div>

        <div className="a1-book-sheet" data-testid="a1-book-sheet">
          <nav
            className="a1-page-nav"
            data-testid="a1-ledger-tabs"
            data-ledger-tabs="top-vintage"
            data-ui-id="A1.NAV"
            role="tablist"
            aria-label="波次协同账本页签"
          >
            <button
              type="button"
              role="tab"
              aria-selected={pageIdx === 0}
              className={`a1-page-btn a1-ledger-tab ${pageIdx === 0 ? 'active' : ''}`}
              data-testid="a1-page-sign"
              data-ui-id="A1.SIGN_PAGE"
              onClick={() => switchToPage(0)}
            >
              <UiTag id="A1.SIGN_PAGE" /> 第1页 · 正式签字总表
            </button>

            {plan.waves.map((w, idx) => {
              const tabKey = `tab-${w.id}`;
              return (
                <button
                  key={w.id}
                  type="button"
                  role="tab"
                  aria-selected={pageIdx === idx + 1}
                  className={`a1-page-btn a1-ledger-tab ${pageIdx === idx + 1 ? 'active' : ''} ${w.locked ? 'locked' : ''} ${hotDropKey === tabKey ? 'drop-hot' : ''}`}
                  data-testid={`a1-page-wave-${w.index}`}
                  data-ui-id={`A1.WAVE.${w.index}`}
                  data-drop-hot={String(hotDropKey === tabKey)}
                  onClick={() => switchToPage(idx + 1)}
                  onDragOver={(e) => {
                    if (!w.locked) {
                      e.preventDefault();
                      setHotDropKey(tabKey);
                    }
                  }}
                  onDragLeave={() => {
                    if (hotDropKey === tabKey) setHotDropKey(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    setHotDropKey(null);
                    if (w.locked || !promotedCtrl) return;
                    const cid = e.dataTransfer?.getData('text/plain') || draggingCmdId;
                    if (cid) promotedCtrl.onMoveToWave(cid, w.id);
                    setDraggingCmdId(null);
                  }}
                >
                  <UiTag id={`A1.WAVE.${w.index}`} /> 第{w.index}波次{w.locked ? ' [锁]' : ''}
                </button>
              );
            })}

            <button
              type="button"
              role="tab"
              aria-selected={pageIdx === 'aux'}
              className={`a1-page-btn a1-ledger-tab ${pageIdx === 'aux' ? 'active' : ''}`}
              data-testid="a1-page-aux"
              data-ui-id="A1.AUX_TAB"
              onClick={() => switchToPage('aux')}
            >
              <UiTag id="A1.AUX_TAB" /> 附属指挥命令表
              {promotedCtrl && promotedCtrl.auxActiveCount > 0 ? ` (${promotedCtrl.auxActiveCount})` : ''}
            </button>

            <button
              type="button"
              className="a1-add-wave-btn"
              data-testid="a1-add-wave"
              data-ui-id="A1.ADD_WAVE"
              onClick={onAddWave}
            >
              <UiTag id="A1.ADD_WAVE" /> + 新建波次
            </button>

            <button
              type="button"
              className={`a1-focus-all-btn ${plan.focusedWaveId === 'all' ? 'active' : ''}`}
              data-testid="a1-focus-all"
              data-ui-id="A1.FOCUS_ALL"
              onClick={() => onFocusWave('all')}
              title="恢复地图全波次 100% 清晰总览"
            >
              <UiTag id="A1.FOCUS_ALL" /> 全波次总览
            </button>
          </nav>

          {pageIdx === 0 && promotedCtrl && (
            <div className="a1-sign-page-body" data-testid="a1-sign-page-body">
              <WaveTimelineTrackView
                mode="master"
                plan={plan}
                units={units}
                currentClockSec={currentClockSec}
                highlightedCommandId={promotedCtrl.highlightedCommandId}
                onHighlightCommand={promotedCtrl.onHighlightCommand}
                onFocusWave={onFocusWave}
                onUpdateWaveTimes={onUpdateWaveTimes}
                onUpdateMasterTimes={promotedCtrl.onUpdateMasterTimes}
                onFlipFrontSide={promotedCtrl.onFlipFrontSide}
                onToggleUnit={promotedCtrl.onToggleUnit}
                onAttachUnitAtStart={promotedCtrl.onAttachUnitAtStart}
                onUpdateDoctrine={promotedCtrl.onUpdateDoctrine}
                onUpdateSchedule={promotedCtrl.onUpdateSchedule}
                onMoveUnitClip={promotedCtrl.onMoveUnitClip}
                onMoveToWave={promotedCtrl.onMoveToWave}
                onRevertToDraft={promotedCtrl.onRevertToDraft}
                onDragClipToTabStart={setDraggingCmdId}
                onDragClipToTabEnd={() => {
                  setDraggingCmdId(null);
                  setHotDropKey(null);
                }}
              />

              <footer className="a1-sign-footer" data-ui-id="A1.SIGN">
                <span className="a1-sign-desc">
                  <UiTag id="A1.SIGN" /> 第1页合轨校时后落笔签发（签发后本批波次永久锁死不可撤）
                </span>
                <button
                  type="button"
                  className={`placeholder-white-box a1-sign-btn ${unlockedWaveCount === 0 ? 'all-locked' : ''}`}
                  data-testid="a1-sign-btn"
                  data-ui-id="A1.SIGN.BTN"
                  disabled={unlockedWaveCount === 0}
                  onClick={(e) => {
                    pulseStampConfirm(e.currentTarget);
                    onSignDraftWaves();
                  }}
                >
                  <UiTag id="A1.SIGN.BTN" />
                  <span>
                    {unlockedWaveCount === 0
                      ? '均已签发'
                      : `落笔签发（${unlockedWaveCount} 波次）`}
                  </span>
                </button>
              </footer>
            </div>
          )}

          {activeWavePage && promotedCtrl && (
            <div
              className="a1-single-wave-page"
              data-testid={`a1-single-wave-${activeWavePage.index}`}
              data-ui-id={`A1.WAVE.${activeWavePage.index}.PAGE`}
            >
              <WaveTimelineTrackView
                mode="single_wave"
                plan={plan}
                activeWave={activeWavePage}
                units={units}
                currentClockSec={currentClockSec}
                highlightedCommandId={promotedCtrl.highlightedCommandId}
                onHighlightCommand={promotedCtrl.onHighlightCommand}
                onFocusWave={onFocusWave}
                onUpdateWaveTimes={onUpdateWaveTimes}
                onUpdateMasterTimes={promotedCtrl.onUpdateMasterTimes}
                onFlipFrontSide={promotedCtrl.onFlipFrontSide}
                onToggleUnit={promotedCtrl.onToggleUnit}
                onAttachUnitAtStart={promotedCtrl.onAttachUnitAtStart}
                onUpdateDoctrine={promotedCtrl.onUpdateDoctrine}
                onUpdateSchedule={promotedCtrl.onUpdateSchedule}
                onMoveUnitClip={promotedCtrl.onMoveUnitClip}
                onMoveToWave={promotedCtrl.onMoveToWave}
                onRevertToDraft={promotedCtrl.onRevertToDraft}
                onDragClipToTabStart={setDraggingCmdId}
                onDragClipToTabEnd={() => {
                  setDraggingCmdId(null);
                  setHotDropKey(null);
                }}
              />
            </div>
          )}

          {pageIdx === 'aux' && promotedCtrl && (
            <AuxCommandLedger
              commands={plan.promotedCommands ?? []}
              units={units}
              highlightedCommandId={promotedCtrl.highlightedCommandId}
              onHighlightCommand={promotedCtrl.onHighlightCommand}
              onToggleUnit={promotedCtrl.onToggleUnit}
              onUpdateDoctrine={promotedCtrl.onUpdateDoctrine}
              onDispatchCommand={promotedCtrl.onDispatchAux}
              onRevokeCommand={promotedCtrl.onRevokeAux}
            />
          )}
        </div>
      </section>
    </div>
  );
};
