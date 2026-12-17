// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  addNewWave,
  addTacticalGraphic,
  assignUnitToDraftGraphic,
  createInitialTacticalPlanState,
  eraseGraphicById,
  moveGraphicToWaveCell,
  signAndLockDraftWaves,
  updateGraphicTimes,
  updateWaveTimes,
} from '../store/tacticalPlanStore';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Phase 7 · 第四批双图分工 + M 绘图工具 + P 单位名牌 + A 多页可滚动波次大表', () => {
  it('1) 状态引擎闭环：方案一贴名牌、串联、橡皮留痕、严格零时间校验与签发永久锁死不可擦除', () => {
    let plan = createInitialTacticalPlanState();
    // 方案一前半步：画静态草稿（未分配单位，无波次归属）
    const d1 = addTacticalGraphic(plan, {
      color: 'yellow',
      geometry: { kind: 'ellipse', center: { x: 240, y: 200 }, rx: 30, ry: 20, rotationRad: 0 },
    });
    plan = d1.state;
    expect(d1.created.unitId).toBeUndefined();
    expect(d1.created.waveId).toBeUndefined();

    // 方案一后半步：贴 2 号单位名牌 -> 自动入 wave-1
    plan = assignUnitToDraftGraphic(plan, d1.created.id, 2);
    expect(plan.graphics[0]?.unitId).toBe(2);
    expect(plan.graphics[0]?.waveId).toBe('wave-1');

    // 指令串联：从 d1 拖出下一阶段扇区指令
    const d2 = addTacticalGraphic(plan, {
      color: 'white',
      geometry: { kind: 'sector', origin: { x: 320, y: 220 }, radiusM: 60, angleRad: 0.2, spreadRad: 1.0 },
      unitId: 2,
      parentGraphicId: d1.created.id,
    });
    plan = d2.state;
    expect(d2.created.parentGraphicId).toBe(d1.created.id);

    // 橡皮擦除未锁死指令 -> 删除并留历史铅笔擦痕
    plan = eraseGraphicById(plan, d2.created.id);
    expect(plan.graphics).toHaveLength(1);
    expect(plan.smudges).toHaveLength(1);

    // 新建第 2 波次，故意把第 2 波次时间设得早于第 1 波次（零时间校验、绝不重排波次列顺序）
    plan = addNewWave(plan);
    plan = updateWaveTimes(plan, 'wave-1', '10:00', '10:30');
    plan = updateWaveTimes(plan, 'wave-2', '08:00', '08:15');
    expect(plan.waves.map((w) => w.index)).toEqual([1, 2]);
    expect(plan.waves[0]?.startTimeText).toBe('10:00');
    expect(plan.waves[1]?.startTimeText).toBe('08:00');

    // 跨波次移动纸条至 wave-2，并设定超出波次时间的单条指令时间（零校验）
    plan = moveGraphicToWaveCell(plan, d1.created.id, 'wave-2');
    plan = updateGraphicTimes(plan, d1.created.id, '06:00', '12:00');
    expect(plan.graphics[0]?.waveId).toBe('wave-2');
    expect(plan.graphics[0]?.startTimeText).toBe('06:00');

    // 正式命令签发锁死 -> 不可擦除、不可改时间、不可再改波次
    plan = signAndLockDraftWaves(plan);
    expect(plan.waves.every((w) => w.locked)).toBe(true);
    expect(plan.graphics[0]?.locked).toBe(true);

    const afterErase = eraseGraphicById(plan, d1.created.id);
    expect(afterErase.graphics).toHaveLength(1);
    const afterTimeEdit = updateGraphicTimes(plan, d1.created.id, '99:99', '99:99');
    expect(afterTimeEdit.graphics[0]?.startTimeText).toBe('06:00');
    const afterWaveEdit = updateWaveTimes(plan, 'wave-2', '00:00', '00:01');
    expect(afterWaveEdit.waves[1]?.startTimeText).toBe('08:00');

    // 锁死后允许继续新建未签发的第 3 波次
    plan = addNewWave(plan);
    expect(plan.waves).toHaveLength(3);
    expect(plan.waves[2]?.locked).toBe(false);
  });

  it('2) UI 端到端闭环：切战术图自动现 M/P/A 族、默认收底边、画图入多页波次大表、二次点击设时间与签字锁死', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    // 真实地图(field)默认不显示战术工具 M/P/A
    expect(screen.queryByTestId('tactical-tools-dock')).toBeNull();
    expect(screen.queryByTestId('a1-wave-book')).toBeNull();

    // 按 M 切入战术地图 -> 自动显示 M1 五色笔、M.GUIDE 画图说明、M3 橡皮、P1 单位名牌与默认收在底边的 A1.HANDLE（M2 已删除）
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.getByTestId('tactical-tools-dock')).toBeTruthy();
    expect(screen.getByTestId('m1-pen-tray')).toBeTruthy();
    expect(screen.queryByTestId('m2-celluloid-ruler')).toBeNull();
    expect(screen.getByTestId('m-drawing-guide')).toBeTruthy();
    expect(screen.getByTestId('m3-eraser-btn')).toBeTruthy();
    expect(screen.getByTestId('p1-plaque-rack')).toBeTruthy();
    expect(screen.getByTestId('a1-bottom-handle')).toBeTruthy();
    expect(screen.getByTestId('a1-wave-book').getAttribute('data-shutter-open-ratio')).toBe('0');

    for (const id of ['M1', 'M1.RED', 'M1.WHITE', 'M.GUIDE', 'M3', 'P1', 'A1', 'A1.HANDLE']) {
      expect(container.querySelector(`[data-ui-id="${id}"]`)).not.toBeNull();
    }

    // 选黄笔 -> Shift+A 呼出 CAD 模式菜单选点模式画草稿点（纯净草稿不自动入 A1）
    fireEvent.click(screen.getByTestId('pen-color-yellow'));
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-point'));
    fireEvent.pointerDown(screen.getByTestId('unit-plaque-2'), { button: 0, clientX: 50, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 50, clientY: 200 });

    const stage = screen.getByTestId('map-stage');
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      right: 1024,
      bottom: 768,
      width: 1024,
      height: 768,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerDown(stage, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 400, clientY: 300 });

    // 按 V 切回平移选择态并点中该草稿点 -> 按 [F] 转正为定点移动（预勾 2 号单位）
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 400, clientY: 300 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    // 拉起底边 A1 PR 多轨波次大表：第 1 页正式签字总表 -> 确认 pcmd-1 在 2 号单位时间轨上
    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    expect(screen.getByTestId('a1-sign-page-body')).toBeTruthy();
    const clip1 = screen.getByTestId('pr-clip-pcmd-1-2');
    expect(clip1).toBeTruthy();

    // 单击时间块打开底部内联检视条改起时 -> 新建第 2 波次并移至 W2 -> 切到第 2 波次单页确认存在
    fireEvent.pointerDown(clip1, { button: 0, clientX: 200, clientY: 420 });
    fireEvent.pointerUp(window, { clientX: 200, clientY: 420 });
    fireEvent.change(screen.getByTestId('cmd-start-pcmd-1'), { target: { value: '06:32:00' } });

    fireEvent.click(screen.getByTestId('a1-add-wave'));
    fireEvent.click(screen.getByTestId('move-wave-pcmd-1-wave-2'));
    fireEvent.click(screen.getByTestId('a1-page-wave-2'));
    expect(screen.getByTestId('a1-single-wave-2')).toBeTruthy();
    expect(screen.getByTestId('pr-clip-pcmd-1-2')).toBeTruthy();

    // 翻回第 1 页正式签字总表 -> 落笔签发正式作战命令 -> 时间块与波次永久锁死
    fireEvent.click(screen.getByTestId('a1-page-sign'));
    fireEvent.click(screen.getByTestId('a1-sign-btn'));
    expect(screen.getByTestId('pr-clip-pcmd-1-2').getAttribute('data-card-locked')).toBe('true');
    expect(screen.getByTestId('a1-locked-stamp-pcmd-1')).toBeTruthy();

    // 切回真实地图 -> 自动隐藏 M/P/A 战术工具与波次大表
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.queryByTestId('tactical-tools-dock')).toBeNull();
    expect(screen.queryByTestId('a1-wave-book')).toBeNull();
  });
});
