// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../App';
import { SQUAD1_ID } from '../engine/scenario';
import {
  addDraftDirective,
  createInitialUioState,
  moveDraftToQueue,
  queueConflicts,
  updateQueueDirectiveTime,
} from '../store/uioStore';
import {
  addWaveCircle,
  addWaveMapPoint,
  createEmptyWaveDraft,
  previewWaveGeometry,
  undoWavePoint,
} from '../store/waveStore';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Phase 4 · UI ID 标牌系统 + P0/P1 交互升级', () => {
  it('界面仅保留 W1 顶栏占位，快捷键 A 呼出野战手写板 O1（O1A 钱包独立常驻、需手动单点打开），且彻底清除 O1.TAB/O1.P1.SIGNED/O2/O3/W2..W13/T1..T13', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    await waitFor(() => expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('open'));
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    expect(screen.getByTestId('cmd-bookmark')).toBeTruthy();

    // 默认不渲染 [ID] 调试浮标；按 I 键后按需显示（零占位脱离文档流）
    expect(container.querySelector('[data-ui-tag]')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyI', key: 'i' });

    // 手动单独点击右上角 O1A 钱包角标展开，一并核验钱包内部已签纸条 ID
    fireEvent.click(screen.getByTestId('o1a-wallet-toggle'));

    for (const id of [
      'W1', 'O1', 'O1.BOARD', 'O1A', 'O1A.BODY', 'O1.CMD', 'O1.CMD.TAB',
      'O1.P1', 'O1.P1.PENDING', 'O1.P1.SHRED',
      'O1.SLIP.PASS', 'O1.SLIP.LETTER', 'O1.SLIP.REQ',
      'O1.SLIP.RECEIPT', 'O1.SLIP.ORDER', 'O1.SLIP.SUPPLY',
    ]) {
      expect(container.querySelector(`[data-ui-tag="${id}"]`)).not.toBeNull();
    }
    for (const removed of [
      'O1.P1.TEAR_PAD',
      'O1.TABS', 'O1.TAB.1', 'O1.TAB.2', 'O1.TAB.3', 'O1.TAB.4', 'O1.TAB.1.HINT', 'O1.P1.SIGNED',
      'O2', 'O3', 'O3.PANEL',
      'W2', 'W3', 'W4', 'W5', 'W5A', 'W6', 'W7', 'W8', 'W9', 'W10', 'W11', 'W12', 'W12A', 'W13',
      'T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10', 'T11', 'T12', 'T13',
    ]) {
      expect(container.querySelector(`[data-ui-id="${removed}"]`)).toBeNull();
    }
  });

  it('手写板快捷键 A 开关 O1 正常工作', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    await waitFor(() => expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('open'));
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('open');
  });

  it('waveStore 支持自定义圆半径、橡皮筋光标实时预览与单步撤销', () => {
    let draft = createEmptyWaveDraft();
    draft = addWaveCircle(draft, { x: 400, y: 200 }, 65);
    expect(draft.geometry.barrages[0]).toEqual({ type: 'circle', center: { x: 400, y: 200 }, radiusM: 65 });

    draft = { ...draft, tool: 'ao_box', pendingPoints: [] };
    draft = addWaveMapPoint(draft, { x: 100, y: 120 });
    const rubberAo = previewWaveGeometry(draft, { x: 260, y: 280 });
    expect(rubberAo?.aos).toHaveLength(1);
    expect(rubberAo?.aos[0]).toEqual({ min: { x: 100, y: 120 }, max: { x: 260, y: 280 } });

    draft = undoWavePoint(draft);
    expect(draft.pendingPoints).toHaveLength(0);
    draft = undoWavePoint(draft);
    expect(draft.geometry.barrages).toHaveLength(0);
  });

  it('uioStore 内联修改队列纸条起止时间可实时消除互斥冲突', () => {
    let uio = createInitialUioState();
    const d1 = addDraftDirective(uio, {
      unitId: SQUAD1_ID,
      target: { type: 'point', pos: { x: 250, y: 240 } },
      startSec: 0,
      endSec: 10,
    });
    uio = moveDraftToQueue(d1.state, d1.created.id).state;
    const d2 = addDraftDirective(uio, {
      unitId: SQUAD1_ID,
      target: { type: 'point', pos: { x: 280, y: 240 } },
      startSec: 5,
      endSec: 14,
    });
    uio = moveDraftToQueue(d2.state, d2.created.id).state;
    expect(queueConflicts(uio).size).toBe(2);

    uio = updateQueueDirectiveTime(uio, d2.created.id, 10, 16);
    expect(queueConflicts(uio).size).toBe(0);
  });
});
