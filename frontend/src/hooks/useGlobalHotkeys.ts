// GenTactix V2 frontend · 全局鼠标坐标追踪与战区快捷键 Hook

import { useEffect, useRef } from 'react';
import type React from 'react';
import type { TickPlayback, Vec2 } from '../engine/types';
import type { MapViewMode } from '../render/canvasLayers';
import type { FreehandTool } from '../store/layerStore';
import type { CommanderWaveDraft } from '../store/waveStore';
import type { ConfrontationMode } from '../ui/InspectionConfrontationOverlay';

export interface UseGlobalHotkeysParams {
  activePlayback: TickPlayback | null;
  confrontationModeRef: React.MutableRefObject<ConfrontationMode | null>;
  winMgrRef: React.MutableRefObject<{
    windows: { O1: { open: boolean; minimized: boolean } };
    openWindow: (id: 'O1') => void;
    closeWindow: (id: 'O1') => void;
    toggleMinimizeWindow: (id: 'O1') => void;
    focusWindow: (id: 'O1') => void;
  }>;
  handleEnterConfrontation: (mode: ConfrontationMode) => void;
  setPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPickingTarget: React.Dispatch<React.SetStateAction<boolean>>;
  setPickingDraftId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setPickingMultiPoint: React.Dispatch<React.SetStateAction<boolean>>;
  setPickingPoints: React.Dispatch<React.SetStateAction<Vec2[]>>;
  setFreehandTool: React.Dispatch<React.SetStateAction<FreehandTool>>;
  setWaveDraft: React.Dispatch<React.SetStateAction<CommanderWaveDraft>>;
  setShowUiIds: React.Dispatch<React.SetStateAction<boolean>>;
  setMapViewMode: React.Dispatch<React.SetStateAction<MapViewMode>>;
}

export function useGlobalHotkeys(params: UseGlobalHotkeysParams): void {
  const {
    activePlayback,
    confrontationModeRef,
    winMgrRef,
    handleEnterConfrontation,
    setPlaying,
    setIsPickingTarget,
    setPickingDraftId,
    setPickingMultiPoint,
    setPickingPoints,
    setFreehandTool,
    setWaveDraft,
    setShowUiIds,
    setMapViewMode,
  } = params;

  const mousePosRef = useRef<{ x: number; y: number }>({ x: 720, y: 360 });

  useEffect(() => {
    const handlePointerMove = (ev: PointerEvent) => {
      mousePosRef.current = { x: ev.clientX, y: ev.clientY };
    };
    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    return () => window.removeEventListener('pointermove', handlePointerMove);
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      const tag = (ev.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

      const noMod = !ev.shiftKey && !ev.ctrlKey && !ev.altKey && !ev.metaKey;
      const inConfrontation = confrontationModeRef.current !== null;

      if (noMod && (ev.code === 'KeyP' || ev.key === 'p' || ev.key === 'P')) {
        ev.preventDefault();
        handleEnterConfrontation('Q1');
        return;
      }
      if (noMod && (ev.code === 'KeyO' || ev.key === 'o' || ev.key === 'O')) {
        ev.preventDefault();
        handleEnterConfrontation('Q2');
        return;
      }
      if (noMod && (ev.code === 'KeyA' || ev.key === 'a' || ev.key === 'A')) {
        ev.preventDefault();
        const mgr = winMgrRef.current;
        if (mgr.windows.O1.open) {
          mgr.closeWindow('O1');
        } else {
          mgr.openWindow('O1');
          if (mgr.windows.O1.minimized) mgr.toggleMinimizeWindow('O1');
          mgr.focusWindow('O1');
        }
        return;
      }

      if (inConfrontation) return;

      if (ev.code === 'Space' && activePlayback !== null) {
        ev.preventDefault();
        setPlaying((p) => !p);
      } else if (ev.code === 'Escape') {
        setIsPickingTarget(false);
        setPickingDraftId(undefined);
        setPickingMultiPoint(false);
        setPickingPoints([]);
        setFreehandTool('none');
        setWaveDraft((d) => ({ ...d, tool: 'none', pendingPoints: [] }));
      } else if (noMod && (ev.code === 'KeyI' || ev.key === 'i' || ev.key === 'I')) {
        ev.preventDefault();
        setShowUiIds((v) => !v);
      } else if (noMod && (ev.code === 'KeyM' || ev.key === 'm' || ev.key === 'M')) {
        ev.preventDefault();
        setMapViewMode((m) => (m === 'field' ? 'tactical' : 'field'));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activePlayback,
    confrontationModeRef,
    handleEnterConfrontation,
    setFreehandTool,
    setIsPickingTarget,
    setMapViewMode,
    setPickingDraftId,
    setPickingMultiPoint,
    setPickingPoints,
    setPlaying,
    setShowUiIds,
    setWaveDraft,
    winMgrRef,
  ]);
}
