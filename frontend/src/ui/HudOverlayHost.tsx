// GenTactix V2 frontend · L8 HUD 浮层总装宿主（W1 / F1 / M+P+A / Q1+Q2 / O1+O1A / DeskSlip / R1）

import React, { useEffect, useState } from 'react';
import type { GroundObject, UnitDetailView, UnitState, WorldSnapshot } from '../engine/types';
import type { TacticalWorkspaceController } from '../hooks/useTacticalWorkspace';
import type { MapViewMode } from '../render/canvasLayers';
import {
  assignSlipToQSlot,
  clearUnseenPendingBadge,
  createBusinessSlip,
  detachSlipFromQSlot,
  focusSlipInstance,
  moveBenchMisc,
  moveBenchSlip,
  moveSlipInstance,
  moveStowedSlip,
  openSlipInstance,
  placeMiscOnBench,
  placeSlipOnBench,
  raiseStowedSlip,
  returnMiscToWallet,
  signSlipInstance,
  toggleBenchMiscFolded,
  toggleBenchSlipFolded,
  transferSlipContainer,
  updateSlipBody,
  updateSlipField,
  type FieldClipboardStoreState,
  type FieldSlipInstance,
} from '../store/fieldClipboardStore';
import type { useWindowManager } from '../store/gameContext';
import {
  moveBenchRefPos,
  moveRefToBench,
  returnRefToRack,
  toggleBenchRefFolded,
  type WoodShutterState,
} from '../store/woodShutterStore';
import { CommandDirectiveMenu } from './CommandDirectiveMenu';
import { CommandTimeCard } from './CommandTimeCard';
import { DeskSlipLayer } from './DeskSlipLayer';
import { DrawingModeMenu } from './DrawingModeMenu';
import { SLIP_BY_ID } from './FieldSlipCatalog';
import { FieldWoodShutter } from './FieldWoodShutter';
import { FloatingWindow } from './FloatingWindow';
import {
  InspectionConfrontationOverlay,
  type ConfrontationMode,
  type ConfrontationReceiptData,
  type ConfrontationSlotSpec,
} from './InspectionConfrontationOverlay';
import { O1AWalletPanel } from './O1AWalletPanel';
import { DemoShellOverlays } from './DemoShellOverlays';
import { TacticalToolsDock } from './TacticalToolsDock';
import { SvgRoughDefs } from './SvgRoughDefs';
import { TopControlBar } from './TopControlBar';
import { UioClipboardPanel } from './UioClipboardPanel';
import { UnitCardModal } from './UnitInspector';
import { WaveCoordinationBook } from './WaveCoordinationBook';

export interface HudOverlayHostProps {
  mapViewMode: MapViewMode;
  fieldShutterRatioRef: React.MutableRefObject<number>;
  f1RevealToken: number;
  onEnsureF1Visible: () => void;
  pendingShredSlip: FieldSlipInstance | null;
  onRequestShredSlip: (instanceId: string) => void;
  onConfirmShred: () => void;
  onCancelShred: () => void;
  woodShutter: WoodShutterState;
  setWoodShutter: React.Dispatch<React.SetStateAction<WoodShutterState>>;
  onCycleDecreeRule?: (ruleId: string) => void;
  onSyncSignedSlip?: (slip: FieldSlipInstance) => void;
  fieldClipboard: FieldClipboardStoreState;
  setFieldClipboard: React.Dispatch<React.SetStateAction<FieldClipboardStoreState>>;
  confrontationMode: ConfrontationMode | null;
  settledReceipt: ConfrontationReceiptData | null;
  onSignChecklist: (slots: ConfrontationSlotSpec[]) => void;
  onArchiveReceiptAndClose: () => void;
  onClipStowSlip: (instanceId: string) => void;
  tactical: TacticalWorkspaceController;
  displaySnapshot: WorldSnapshot;
  winMgr: ReturnType<typeof useWindowManager>;
  unitCardOpen: boolean; setUnitCardOpen: React.Dispatch<React.SetStateAction<boolean>>;
  selectedUnit: UnitState | null; selectedSoldierId?: number;
  hqUnit: UnitState | undefined; directRadiusM: number; selectedUnitDetail: UnitDetailView | null;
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

export const HudOverlayHost: React.FC<HudOverlayHostProps> = ({
  mapViewMode,
  fieldShutterRatioRef,
  f1RevealToken,
  onEnsureF1Visible,
  pendingShredSlip,
  onRequestShredSlip,
  onConfirmShred,
  onCancelShred,
  woodShutter,
  setWoodShutter,
  onCycleDecreeRule,
  onSyncSignedSlip,
  fieldClipboard,
  setFieldClipboard,
  confrontationMode,
  settledReceipt,
  onSignChecklist,
  onArchiveReceiptAndClose,
  onClipStowSlip,
  tactical,
  displaySnapshot,
  winMgr,
  unitCardOpen, setUnitCardOpen, selectedUnit, selectedSoldierId, hqUnit, directRadiusM, selectedUnitDetail,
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
  const [walletOpen, setWalletOpen] = useState<boolean>(false);

  useEffect(() => {
    if (!pendingShredSlip) return;
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.code === 'Escape') onCancelShred();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [onCancelShred, pendingShredSlip]);

  const o1AvoidRight =
    winMgr.windows.O1.open && winMgr.windows.O1.anchorRight && !winMgr.windows.O1.minimized;
  const stowedSlips = fieldClipboard.slips.filter((s) => s.state === 'stowed');
  const walletSlips = stowedSlips.filter((s) => s.stowContainer === 'o1a_wallet');
  const miscItems = fieldClipboard.walletMiscItems.filter((m) => m.location === 'o1a_wallet');

  return (
    <div className="hud-shell">
      <SvgRoughDefs />
      <div className="hud-top">
        <TopControlBar />
      </div>

      {mapViewMode === 'field' && (
        <FieldWoodShutter
          savedOpenRatioRef={fieldShutterRatioRef}
          ensureHalfOpenToken={f1RevealToken}
          avoidRightRail={o1AvoidRight}
          refs={woodShutter.refs}
          benchSlips={fieldClipboard.slips.filter((s) => s.state === 'stowed' && s.stowContainer === 'f1_z2')}
          z3Slips={fieldClipboard.slips.filter((s) => s.state === 'stowed' && s.stowContainer === 'f1_z3')}
          benchMiscItems={fieldClipboard.walletMiscItems.filter((m) => m.location === 'f1_z2')}
          onMoveRefToBench={(refId, pos) => setWoodShutter((w) => moveRefToBench(w, refId, pos))}
          onReturnRefToRack={(refId) => setWoodShutter((w) => returnRefToRack(w, refId))}
          onMoveBenchRef={(refId, x, y) => setWoodShutter((w) => moveBenchRefPos(w, refId, x, y))}
          onToggleBenchRefFolded={(refId) => setWoodShutter((w) => toggleBenchRefFolded(w, refId))}
          onCycleDecreeRule={onCycleDecreeRule}
          onExtractZ3SlipToBench={(id, pos) => setFieldClipboard((s) => placeSlipOnBench(s, id, pos))}
          onMoveBenchSlip={(id, x, y) => setFieldClipboard((s) => moveBenchSlip(s, id, x, y))}
          onToggleBenchSlipFolded={(id) => setFieldClipboard((s) => toggleBenchSlipFolded(s, id))}
          onReturnSlipToZ3={(id) => setFieldClipboard((s) => transferSlipContainer(s, id, 'f1_z3'))}
          onTransferSlipContainer={(id, target) => setFieldClipboard((s) => transferSlipContainer(s, id, target))}
          onDropSlipOnQSlot={
            confrontationMode && !settledReceipt
              ? (slotId, instId) => setFieldClipboard((s) => assignSlipToQSlot(s, slotId, instId))
              : undefined
          }
          onChangeBenchSlipField={(id, fId, val) => setFieldClipboard((s) => updateSlipField(s, id, fId, val))}
          onChangeBenchSlipBody={(id, body) => setFieldClipboard((s) => updateSlipBody(s, id, body))}
          onSignBenchSlip={(id) => {
            const next = signSlipInstance(fieldClipboard, id);
            setFieldClipboard(next);
            const signed = next.slips.find((sl) => sl.instanceId === id);
            if (signed) onSyncSignedSlip?.(signed);
          }}
          onRequestShredSlip={onRequestShredSlip}
          onMoveBenchMisc={(id, x, y) => setFieldClipboard((s) => moveBenchMisc(s, id, x, y))}
          onToggleBenchMiscFolded={(id) => setFieldClipboard((s) => toggleBenchMiscFolded(s, id))}
          onReturnMiscToWallet={(id) => setFieldClipboard((s) => returnMiscToWallet(s, id))}
        />
      )}

      {mapViewMode === 'tactical' && (
        <>
          <TacticalToolsDock
            penColor={tactical.tacticalPenColor}
            toolMode={tactical.tacticalToolMode}
            cadDrawMode={tactical.cadDrawMode}
            dashGap={tactical.dashGap}
            selectedUnitId={tactical.tacticalSelectedUnitId}
            units={displaySnapshot.units}
            sectorSpreadDeg={tactical.tacticalSectorSpreadDeg}
            onSelectColor={tactical.handleSelectPenColor}
            onToggleEraser={tactical.handleToggleEraser}
            onSelectUnitPlaque={tactical.setTacticalSelectedUnitId}
            onDropUnitPlaque={tactical.handleDropUnitPlaque}
          />

          <DrawingModeMenu
            open={tactical.cadMenuOpen}
            anchorPx={tactical.cadMenuPos}
            activeMode={tactical.cadDrawMode}
            penColor={tactical.tacticalPenColor}
            dashGap={tactical.dashGap}
            onSelectMode={tactical.handleSelectCadMode}
            onClose={() => tactical.setCadMenuOpen(false)}
          />

          <CommandDirectiveMenu
            open={tactical.promoted.directiveMenuOpen}
            anchorPx={tactical.promoted.directiveMenuPos}
            selection={tactical.promoted.draftSelection}
            editingCommand={tactical.promoted.editingCommand}
            cablePickActive={Boolean(tactical.promoted.cablePickOrigin)}
            units={displaySnapshot.units}
            waves={tactical.tacticalPlan.waves}
            defaultUnitIds={
              tactical.promoted.menuDefaultUnitIds.length > 0
                ? tactical.promoted.menuDefaultUnitIds
                : tactical.tacticalSelectedUnitId
                  ? [tactical.tacticalSelectedUnitId]
                  : []
            }
            defaultWaveId={
              tactical.tacticalPlan.focusedWaveId !== 'all'
                ? tactical.tacticalPlan.focusedWaveId
                : (tactical.tacticalPlan.waves.filter((w) => !w.locked).slice(-1)[0]?.id ?? '')
            }
            onSelectDirective={tactical.promoted.handleSelectDirectiveOption}
            onToggleEditingUnit={tactical.promoted.onToggleUnit}
            onChangeEditingWave={tactical.promoted.onMoveToWave}
            onOpenMenuAtDefault={tactical.promoted.openDirectiveMenuNearCursor}
            onRevertToDraft={tactical.promoted.handleRevertCommandToDraft}
            onClearSelection={tactical.promoted.clearSelectionAndMenu}
            onClose={() => tactical.promoted.setDirectiveMenuOpen(false)}
          />

          {tactical.promoted.selectionNotice && (
            <div className="cmd-selection-notice" data-testid="cmd-selection-notice">
              {tactical.promoted.selectionNotice}
            </div>
          )}

          {tactical.timeCardGraphicId && (() => {
            const targetG = tactical.tacticalPlan.graphics.find((g) => g.id === tactical.timeCardGraphicId);
            if (!targetG || targetG.unitId === undefined) return null;
            const uName = displaySnapshot.units.find((u) => u.id === targetG.unitId)?.name ?? `U#${targetG.unitId}`;
            return (
              <CommandTimeCard
                graphic={targetG}
                unitName={uName}
                onChangeTimes={tactical.onUpdateGraphicTimes}
                onClose={() => tactical.setTimeCardGraphicId(null)}
              />
            );
          })()}

          <WaveCoordinationBook
            plan={tactical.tacticalPlan}
            units={displaySnapshot.units}
            savedOpenRatioRef={tactical.a1ShutterRatioRef}
            avoidRightRail={o1AvoidRight}
            onAddWave={tactical.onAddWave}
            onUpdateWaveTimes={tactical.onUpdateWaveTimes}
            onFocusWave={tactical.onFocusWave}
            onSignDraftWaves={tactical.onSignDraftWaves}
            promotedCtrl={{
              auxActiveCount: tactical.promoted.auxActiveCount,
              highlightedCommandId: tactical.promoted.highlightedCommandId,
              onHighlightCommand: tactical.promoted.setHighlightedCommandId,
              onFlipFrontSide: tactical.promoted.onFlipFrontSide,
              onToggleUnit: tactical.promoted.onToggleUnit,
              onAttachUnitAtStart: tactical.promoted.onAttachUnitAtStart,
              onUpdateDoctrine: tactical.promoted.onUpdateDoctrine,
              onUpdateSchedule: tactical.promoted.onUpdateSchedule,
              onMoveUnitClip: tactical.promoted.onMoveUnitClip,
              onMoveToWave: tactical.promoted.onMoveToWave,
              onUpdateMasterTimes: tactical.promoted.onUpdateMasterTimes,
              onRevertToDraft: tactical.promoted.handleRevertCommandToDraft,
              onDispatchAux: tactical.promoted.onDispatchAux,
              onRevokeAux: tactical.promoted.onRevokeAux,
            }}
          />
        </>
      )}

      {confrontationMode && (
        <InspectionConfrontationOverlay
          mode={confrontationMode}
          slips={fieldClipboard.slips}
          settledReceipt={settledReceipt}
          onDetachSlotSlip={(id) => setFieldClipboard((s) => detachSlipFromQSlot(s, id))}
          onSignChecklist={onSignChecklist}
          onArchiveReceiptAndClose={onArchiveReceiptAndClose}
        />
      )}

      <O1AWalletPanel
        walletOpen={walletOpen}
        avoidRightO1={o1AvoidRight}
        onToggleWallet={() => setWalletOpen((v) => !v)}
        onCloseWallet={() => setWalletOpen(false)}
        walletSlips={walletSlips}
        miscItems={miscItems}
        onOpenSlip={(id) => setFieldClipboard((s) => openSlipInstance(s, id))}
        onMoveStowedSlip={(id, x, y) => setFieldClipboard((s) => moveStowedSlip(s, id, x, y))}
        onRaiseStowedSlip={(id) => setFieldClipboard((s) => raiseStowedSlip(s, id))}
        onTransferSlipContainer={(id, target, benchPos) =>
          setFieldClipboard((s) => transferSlipContainer(s, id, target, benchPos))
        }
        onRequestShredSlip={onRequestShredSlip}
        onPlaceMiscOnBench={(itemId, pos) => {
          setFieldClipboard((s) => placeMiscOnBench(s, itemId, pos));
          onEnsureF1Visible();
        }}
        onDropOnQSlot={
          confrontationMode && !settledReceipt
            ? (slotId, instId) => setFieldClipboard((s) => assignSlipToQSlot(s, slotId, instId))
            : undefined
        }
      />

      <div className="hud-main">
        <div className="hud-right-stack">
          <FloatingWindow
            id="O1"
            testId="right-drawer"
            className="hud-right"
            winState={winMgr.windows.O1}
            onFocus={winMgr.focusWindow}
            onMove={winMgr.moveWindow}
            onToggleMinimize={winMgr.toggleMinimizeWindow}
            onOpen={(id) => {
              winMgr.openWindow(id);
              if (winMgr.windows[id].minimized) winMgr.toggleMinimizeWindow(id);
              winMgr.focusWindow(id);
            }}
            onClose={winMgr.closeWindow}
          >
            <UioClipboardPanel
              clipboardState={fieldClipboard}
              isStowed={!winMgr.windows.O1.open}
              onOpenSlip={(id) => setFieldClipboard((s) => openSlipInstance(s, id))}
              onMoveStowedSlip={(id, x, y) => setFieldClipboard((s) => moveStowedSlip(s, id, x, y))}
              onRaiseStowedSlip={(id) => setFieldClipboard((s) => raiseStowedSlip(s, id))}
              onTransferSlipContainer={(id, target, benchPos) =>
                setFieldClipboard((s) => transferSlipContainer(s, id, target, benchPos))
              }
              onRequestShredSlip={onRequestShredSlip}
              onCreateBusinessSlip={(typeId, label, prefill) =>
                setFieldClipboard((s) => createBusinessSlip(s, typeId, label, prefill))
              }
              onClearPendingHint={() => setFieldClipboard((s) => clearUnseenPendingBadge(s))}
              onDropOnQSlot={
                confrontationMode && !settledReceipt
                  ? (slotId, instId) => setFieldClipboard((s) => assignSlipToQSlot(s, slotId, instId))
                  : undefined
              }
            />
          </FloatingWindow>
        </div>
      </div>

      <DeskSlipLayer
        openSlips={fieldClipboard.slips.filter((s) => s.state === 'open')}
        clipboardOpen={winMgr.windows.O1.open}
        onFocusSlip={(id) => setFieldClipboard((s) => focusSlipInstance(s, id))}
        onMoveSlip={(id, x, y) => setFieldClipboard((s) => moveSlipInstance(s, id, x, y))}
        onChangeField={(id, fId, val) => setFieldClipboard((s) => updateSlipField(s, id, fId, val))}
        onChangeBody={(id, body) => setFieldClipboard((s) => updateSlipBody(s, id, body))}
        onSignSlip={(id) => {
          const next = signSlipInstance(fieldClipboard, id);
          setFieldClipboard(next);
          const signed = next.slips.find((sl) => sl.instanceId === id);
          if (signed) onSyncSignedSlip?.(signed);
        }}
        onRequestShredSlip={onRequestShredSlip}
        onClipStowSlip={onClipStowSlip}
        onTransferContainer={(id, target, benchPos) =>
          setFieldClipboard((s) => transferSlipContainer(s, id, target, benchPos))
        }
        onDropOnQSlot={
          confrontationMode && !settledReceipt
            ? (slotId, instId) => setFieldClipboard((s) => assignSlipToQSlot(s, slotId, instId))
            : undefined
        }
      />

      {pendingShredSlip && (
        <div
          className="shred-confirm-backdrop"
          data-testid="shred-confirm-backdrop"
          onClick={onCancelShred}
        >
          <div
            className="shred-confirm-popover"
            data-testid="shred-confirm-popover"
            role="alertdialog"
            aria-label="确认销毁已生效正式单据"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="shred-confirm-title">确认销毁正式单据？</div>
            <div className="shred-confirm-desc">
              单据《{SLIP_BY_ID[pendingShredSlip.slipTypeId].title}》
              {pendingShredSlip.boundLabel ? `（${pendingShredSlip.boundLabel}）` : ''}已签发生效，销毁后不可恢复。
            </div>
            <div className="shred-confirm-actions">
              <button
                type="button"
                className="paper-inline-btn"
                data-testid="shred-confirm-no"
                onClick={onCancelShred}
              >
                保留单据
              </button>
              <button
                type="button"
                className="desk-ink-btn danger"
                data-testid="shred-confirm-yes"
                onClick={onConfirmShred}
              >
                确认撕毁
              </button>
            </div>
          </div>
        </div>
      )}

      {unitCardOpen && selectedUnit && (
        <UnitCardModal
          unit={selectedUnit}
          selectedSoldierId={selectedSoldierId}
          hq={hqUnit}
          directRadiusM={directRadiusM}
          detail={selectedUnitDetail}
          onClose={() => setUnitCardOpen(false)}
        />
      )}

      <DemoShellOverlays
        snapshot={displaySnapshot}
        inspectedObject={inspectedObject}
        onCloseInspectedObject={onCloseInspectedObject}
        saveLoadOpen={saveLoadOpen}
        onCloseSaveLoad={onCloseSaveLoad}
        backendMode={backendMode}
        onSaveWorld={onSaveWorld}
        onLoadWorld={onLoadWorld}
        missionBriefOpen={missionBriefOpen}
        onCloseMissionBrief={onCloseMissionBrief}
        onStartPlay={onStartPlay}
        onRestartScenario={onRestartScenario}
      />
    </div>
  );
};
