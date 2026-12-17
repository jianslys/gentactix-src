// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import {
  INITIAL_CAD_DRAFT,
  buildCadDraftPreview,
  cadPointerDown,
  cadPointerMove,
  cadRightClick,
  isCadDraftActive,
  tryBeginEllipseHandleDrag,
  type CadDraftState,
  type CadPointerContext,
} from '../drawing/cadPointerController';
import {
  addTacticalGraphic,
  createInitialTacticalPlanState,
  updateGraphicGeometry,
  type CadDrawMode,
  type TacticalGeometry,
} from '../store/tacticalPlanStore';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

function mockStageRect(stage: HTMLElement): void {
  vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue({
    left: 0,
    top: 0,
    right: 1280,
    bottom: 720,
    width: 1280,
    height: 720,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

describe('Phase 3B · M 族 CAD 绘图系统端到端（纯净 M1 / M.GUIDE / Shift+A 菜单 / 9 种模式 / Ctrl+滚轮虚线 / 橡皮抖动 / 固定时间卡）', () => {
  it('1) 删除 M2 换常驻 M.GUIDE、纯净 M1 无 .m1-pen-tag、M3 改名橡皮、1~5/E/V/Esc 快捷键与平移无笔高亮', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });

    // M2 赛璐珞标图尺彻底删除，常驻复古画图说明卡片就位
    expect(screen.queryByTestId('m2-celluloid-ruler')).toBeNull();
    const guide = screen.getByTestId('m-drawing-guide');
    expect(guide.getAttribute('data-ui-id')).toBe('M.GUIDE');
    expect(guide.getAttribute('data-tool-mode')).toBe('none');

    // 纯净 M1 五色笔：无遮挡笔身的 .m1-pen-tag，且平移态 5 支笔全不高亮
    expect(container.querySelector('.m1-pen-tag')).toBeNull();
    for (const c of ['red', 'blue', 'yellow', 'black', 'white']) {
      expect(screen.getByTestId(`pen-color-${c}`).className).not.toContain('active');
    }

    // M3 改名为「橡皮」
    const eraserBtn = screen.getByTestId('m3-eraser-btn');
    expect(eraserBtn.textContent).toContain('橡皮');
    expect(eraserBtn.textContent).not.toContain('硬质橡皮');

    // 按 2 选蓝笔 -> 自动切入绘图态并仅蓝笔高亮
    fireEvent.keyDown(window, { code: 'Digit2', key: '2' });
    expect(guide.getAttribute('data-tool-mode')).toBe('draw');
    expect(screen.getByTestId('pen-color-blue').className).toContain('active');
    expect(screen.getByTestId('pen-color-red').className).not.toContain('active');
    expect(screen.getByTestId('m-guide-tool').textContent).toContain('蓝笔');

    // 按 E 切换橡皮（五笔全灭）-> 再按 E 回平移
    fireEvent.keyDown(window, { code: 'KeyE', key: 'e' });
    expect(guide.getAttribute('data-tool-mode')).toBe('eraser');
    expect(eraserBtn.className).toContain('active');
    expect(screen.getByTestId('pen-color-blue').className).not.toContain('active');

    fireEvent.keyDown(window, { code: 'KeyE', key: 'e' });
    expect(guide.getAttribute('data-tool-mode')).toBe('none');

    // 按 3 选黄笔 -> Shift+A 开菜单 -> Esc 先关菜单 -> 再按 Esc 退回平移
    fireEvent.keyDown(window, { code: 'Digit3', key: '3' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    expect(screen.getByTestId('cad-mode-menu')).toBeTruthy();

    fireEvent.keyDown(window, { code: 'Escape', key: 'Escape' });
    expect(screen.queryByTestId('cad-mode-menu')).toBeNull();
    expect(guide.getAttribute('data-tool-mode')).toBe('draw');

    fireEvent.keyDown(window, { code: 'Escape', key: 'Escape' });
    expect(guide.getAttribute('data-tool-mode')).toBe('none');
    expect(screen.getByTestId('pen-color-yellow').className).not.toContain('active');
  });

  it('2) Shift+A 仅在选笔绘图态呼出 M.MENU 点/线/面菜单，且绝不与裸 A 键开关 O1 冲突', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });

    // 平移态未选笔时按 Shift+A 不呼出菜单，也不误开 O1
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    expect(screen.queryByTestId('cad-mode-menu')).toBeNull();
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');

    // 选红笔后按 Shift+A 呼出点/线/面菜单，O1 保持收起露角态
    fireEvent.click(screen.getByTestId('pen-color-red'));
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    const menu = screen.getByTestId('cad-mode-menu');
    expect(menu.getAttribute('data-ui-id')).toBe('M.MENU');
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');

    for (const mode of [
      'point',
      'line_segment',
      'line_circle',
      'line_angle',
      'line_polygon',
      'area_circle',
      'area_quad',
      'area_polygon',
      'area_sector',
    ]) {
      expect(screen.getByTestId(`cad-mode-${mode}`)).toBeTruthy();
    }

    // 选定空心多边形后菜单收起并更新 M.GUIDE
    fireEvent.click(screen.getByTestId('cad-mode-line_polygon'));
    expect(screen.queryByTestId('cad-mode-menu')).toBeNull();
    expect(screen.getByTestId('m-drawing-guide').getAttribute('data-cad-mode')).toBe('line_polygon');

    // 裸 A 键仍正常开关 O1 野战手写板，且不联动弹出 O1A
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('open');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');
  });

  it('3) CAD 指针状态机完整闭环：9 种点/线/面模式步进、连画、夹角象限无连画、Shift+右键闭合多边形与椭圆 rx 手柄变形', () => {
    let plan = createInitialTacticalPlanState();
    let draft: CadDraftState = INITIAL_CAD_DRAFT;

    const makeCtx = (
      mode: CadDrawMode,
      opts?: { dashGap?: number; sectorSpreadDeg?: number; selectedGraphicId?: string | null },
    ): CadPointerContext => ({
      plan,
      mode,
      penColor: 'red',
      dashGap: opts?.dashGap ?? 0,
      sectorSpreadDeg: opts?.sectorSpreadDeg ?? 60,
      selectedUnitId: null,
      selectedGraphicId: opts?.selectedGraphicId ?? null,
      onCommit: (payload) => {
        plan = addTacticalGraphic(plan, payload).state;
      },
      onUpdateGeometry: (id, geo: TacticalGeometry) => {
        plan = updateGraphicGeometry(plan, id, geo);
      },
    });

    // 1) point：单击落点
    draft = cadPointerDown(draft, { x: 20, y: 20 }, makeCtx('point'));
    expect(plan.graphics).toHaveLength(1);
    expect(plan.graphics[0]?.geometry.kind).toBe('point');
    expect(isCadDraftActive(draft)).toBe(false);

    // 2) line_segment：点起点 -> 点第 2 点提交并推进起点连画 -> 点第 3 点连画 -> 右键取消
    draft = cadPointerDown(draft, { x: 0, y: 0 }, makeCtx('line_segment'));
    draft = cadPointerDown(draft, { x: 100, y: 0 }, makeCtx('line_segment'));
    expect(plan.graphics).toHaveLength(2);
    expect(plan.graphics[1]?.geometry).toEqual({ kind: 'line', start: { x: 0, y: 0 }, end: { x: 100, y: 0 } });
    expect(draft.kind).toBe('line_segment');
    if (draft.kind === 'line_segment') expect(draft.anchor).toEqual({ x: 100, y: 0 });

    draft = cadPointerDown(draft, { x: 100, y: 100 }, makeCtx('line_segment'));
    expect(plan.graphics).toHaveLength(3);
    expect(plan.graphics[2]?.geometry).toEqual({ kind: 'line', start: { x: 100, y: 0 }, end: { x: 100, y: 100 } });
    draft = cadRightClick(draft, false, makeCtx('line_segment'));
    expect(isCadDraftActive(draft)).toBe(false);

    // 3) line_angle：选 2 条线段 -> 鼠标象限定内/外/邻角且半径随光标 -> 提交后无连画
    draft = cadPointerDown(draft, { x: 50, y: 0 }, makeCtx('line_angle'));
    draft = cadPointerDown(draft, { x: 100, y: 50 }, makeCtx('line_angle'));
    draft = cadPointerMove(draft, { x: 70, y: 30 }, makeCtx('line_angle'));
    const anglePreview = buildCadDraftPreview(draft, { plan, penColor: 'red', dashGap: 8, sectorSpreadDeg: 60 });
    expect(anglePreview?.geometry?.kind).toBe('angle_arc');
    draft = cadPointerDown(draft, { x: 70, y: 30 }, makeCtx('line_angle'));
    expect(isCadDraftActive(draft)).toBe(false); // 无连画
    const angleGraphic = plan.graphics[plan.graphics.length - 1]!;
    expect(angleGraphic.geometry.kind).toBe('angle_arc');
    if (angleGraphic.geometry.kind === 'angle_arc') {
      expect(angleGraphic.geometry.angleDeg).toBeCloseTo(90, 1);
      expect(angleGraphic.geometry.radiusM).toBeCloseTo(Math.hypot(30, 30), 2);
    }

    // 4) line_circle：点圆心 -> 点第 2 点提交空心圆并推进圆心连画 -> 右键取消
    draft = cadPointerDown(draft, { x: 200, y: 200 }, makeCtx('line_circle'));
    draft = cadPointerDown(draft, { x: 240, y: 200 }, makeCtx('line_circle'));
    const hollowCircle = plan.graphics[plan.graphics.length - 1]!;
    expect(hollowCircle.geometry).toEqual({ kind: 'circle', center: { x: 200, y: 200 }, radiusM: 40 });
    expect(draft.kind).toBe('line_circle');
    if (draft.kind === 'line_circle') expect(draft.center).toEqual({ x: 240, y: 200 });
    draft = cadRightClick(draft, false, makeCtx('line_circle'));
    expect(isCadDraftActive(draft)).toBe(false);

    // 5) line_polygon：右键取消不提交；Shift+右键闭合提交空心多边形 (filled: false)
    draft = cadPointerDown(draft, { x: 10, y: 10 }, makeCtx('line_polygon'));
    draft = cadPointerDown(draft, { x: 50, y: 10 }, makeCtx('line_polygon'));
    draft = cadPointerDown(draft, { x: 30, y: 50 }, makeCtx('line_polygon'));
    const beforeCancel = plan.graphics.length;
    draft = cadRightClick(draft, false, makeCtx('line_polygon'));
    expect(plan.graphics).toHaveLength(beforeCancel);

    draft = cadPointerDown(draft, { x: 10, y: 10 }, makeCtx('line_polygon'));
    draft = cadPointerDown(draft, { x: 50, y: 10 }, makeCtx('line_polygon'));
    draft = cadPointerDown(draft, { x: 30, y: 50 }, makeCtx('line_polygon'));
    draft = cadRightClick(draft, true, makeCtx('line_polygon'));
    const hollowPoly = plan.graphics[plan.graphics.length - 1]!;
    expect(hollowPoly.geometry.kind).toBe('polygon');
    if (hollowPoly.geometry.kind === 'polygon') {
      expect(hollowPoly.geometry.filled).toBe(false);
      expect(hollowPoly.geometry.points).toHaveLength(3);
    }

    // 6) area_circle：照抄 line_circle 存为 ellipse (rx=ry=r)，选中后拖 rx 手柄可拉成椭圆
    draft = cadPointerDown(draft, { x: 300, y: 300 }, makeCtx('area_circle'));
    draft = cadPointerDown(draft, { x: 350, y: 300 }, makeCtx('area_circle'));
    const areaCircle = plan.graphics[plan.graphics.length - 1]!;
    expect(areaCircle.geometry).toEqual({
      kind: 'ellipse',
      center: { x: 300, y: 300 },
      rx: 50,
      ry: 50,
      rotationRad: 0,
    });
    draft = cadRightClick(draft, false, makeCtx('area_circle'));

    const handleDrag = tryBeginEllipseHandleDrag(plan, areaCircle.id, { x: 350, y: 300 }, 14);
    expect(handleDrag?.kind).toBe('ellipse_handle');
    cadPointerMove(handleDrag!, { x: 390, y: 300 }, makeCtx('area_circle', { selectedGraphicId: areaCircle.id }));
    const reshaped = plan.graphics.find((g) => g.id === areaCircle.id)!;
    expect(reshaped.geometry.kind).toBe('ellipse');
    if (reshaped.geometry.kind === 'ellipse') {
      expect(reshaped.geometry.rx).toBeCloseTo(90, 4);
      expect(reshaped.geometry.ry).toBeCloseTo(50, 4);
    }

    // 7) area_quad & area_polygon (Shift+右键 filled: true) & area_sector
    draft = cadPointerDown(draft, { x: 400, y: 100 }, makeCtx('area_quad'));
    draft = cadPointerDown(draft, { x: 480, y: 160 }, makeCtx('area_quad'));
    const quad = plan.graphics[plan.graphics.length - 1]!;
    expect(quad.geometry.kind).toBe('polygon');
    if (quad.geometry.kind === 'polygon') {
      expect(quad.geometry.filled).toBe(true);
      expect(quad.geometry.points).toHaveLength(4);
    }

    draft = cadPointerDown(draft, { x: 400, y: 200 }, makeCtx('area_polygon'));
    draft = cadPointerDown(draft, { x: 460, y: 200 }, makeCtx('area_polygon'));
    draft = cadPointerDown(draft, { x: 430, y: 260 }, makeCtx('area_polygon'));
    draft = cadRightClick(draft, true, makeCtx('area_polygon'));
    const solidPoly = plan.graphics[plan.graphics.length - 1]!;
    expect(solidPoly.geometry.kind).toBe('polygon');
    if (solidPoly.geometry.kind === 'polygon') {
      expect(solidPoly.geometry.filled).toBe(true);
    }

    draft = cadPointerDown(draft, { x: 500, y: 300 }, makeCtx('area_sector', { sectorSpreadDeg: 90, dashGap: 12 }));
    draft = cadPointerDown(draft, { x: 560, y: 300 }, makeCtx('area_sector', { sectorSpreadDeg: 90, dashGap: 12 }));
    const sector = plan.graphics[plan.graphics.length - 1]!;
    expect(sector.dashGap).toBe(12);
    expect(sector.geometry.kind).toBe('sector');
    if (sector.geometry.kind === 'sector') {
      expect((sector.geometry.spreadRad * 180) / Math.PI).toBeCloseTo(90, 1);
    }
  });

  it('4) Ctrl+滚轮跨模式调虚线间隙（阻止浏览器缩放）+ 扇形普通滚轮调张角 + 橡皮单击/拖擦与锁定抖动 + M.CMD.TIME 固定右上角', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    mockStageRect(stage);
    const guide = screen.getByTestId('m-drawing-guide');

    // Ctrl+滚轮步进虚线间隙：0 -> 4 -> 8，且触发 preventDefault 阻止浏览器缩放
    expect(guide.getAttribute('data-dash-gap')).toBe('0');
    const wheelEv1 = new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true, bubbles: true });
    stage.dispatchEvent(wheelEv1);
    expect(wheelEv1.defaultPrevented).toBe(true);
    await waitFor(() => expect(guide.getAttribute('data-dash-gap')).toBe('4'));

    const wheelEv2 = new WheelEvent('wheel', { deltaY: -120, ctrlKey: true, cancelable: true, bubbles: true });
    stage.dispatchEvent(wheelEv2);
    await waitFor(() => expect(guide.getAttribute('data-dash-gap')).toBe('8'));

    // 切扇形模式后普通滚轮（不按 Ctrl）实时调扇形张角 60° -> 70°
    fireEvent.click(screen.getByTestId('pen-color-red'));
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-area_sector'));
    const sectorWheel = new WheelEvent('wheel', { deltaY: -120, ctrlKey: false, cancelable: true, bubbles: true });
    stage.dispatchEvent(sectorWheel);
    expect(sectorWheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(guide.getAttribute('data-sector-deg')).toBe('70'));

    // 选点模式画两个未绑定草稿点（用于测试橡皮拖擦）
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-point'));
    fireEvent.pointerDown(stage, { button: 0, clientX: 300, clientY: 220 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 300, clientY: 220 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 360, clientY: 220 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 360, clientY: 220 });

    // 选中 2 号名牌再画一个点草稿 -> 按 V 点中该草稿 -> [F] 转正为指挥图例 -> 签发锁死 pcmd-1
    fireEvent.pointerDown(screen.getByTestId('unit-plaque-2'), { button: 0, clientX: 40, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 40, clientY: 200 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 520, clientY: 420 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 520, clientY: 420 });

    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 520, clientY: 420 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 520, clientY: 420 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    // 签发锁死 pcmd-1
    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    fireEvent.click(screen.getByTestId('a1-sign-btn'));
    expect(screen.getByTestId('pr-clip-pcmd-1-2').getAttribute('data-card-locked')).toBe('true');

    // 按 E 切入橡皮：按住从第一个草稿点拖过第二个草稿点 -> 两个未锁定草稿均被擦除
    fireEvent.keyDown(window, { code: 'KeyE', key: 'e' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 300, clientY: 220 });
    fireEvent.pointerMove(stage, { buttons: 1, clientX: 360, clientY: 220 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 360, clientY: 220 });

    // 验证两草稿点已不在地图上（切回 V 点原位无选中）
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 360, clientY: 220 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 360, clientY: 220 });
    expect(stage.getAttribute('data-selected-graphic-id')).toBe('');

    // 再切橡皮碰触已签发锁死的 pcmd-1 -> 拒绝擦除并触发短暂抖动反馈
    fireEvent.keyDown(window, { code: 'KeyE', key: 'e' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 520, clientY: 420 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 520, clientY: 420 });
    expect(stage.getAttribute('data-locked-shake-id')).toBe('pcmd-1');
    expect(screen.getByTestId('pr-clip-pcmd-1-2')).toBeTruthy();
  });
});
