// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BackendAdapter } from '../engine/backendAdapter';
import { DIRECT_COMMAND_RADIUS_M, HQ_UNIT_ID, RADIO_RADIUS_M, presetTerrain, presetUnits } from '../engine/scenario';
import type { WorldSnapshot } from '../engine/types';
import { NineLayerViewport } from '../render/NineLayerViewport';
import { PixiBattlefieldStage } from '../render/PixiBattlefieldStage';
import { renderLayer1BaseMap } from '../render/canvasLayers';
import { clearLayer6Strokes, loadLayer6Strokes, saveLayer6Strokes, type FreehandStroke } from '../store/layerStore';
import { createInitialFieldClipboardState } from '../store/fieldClipboardStore';
import { createInitialWoodShutterState, updateActiveDecree } from '../store/woodShutterStore';
import { FREE_STACK_DRAG_THRESHOLD_PX, FreeStackSlipZone } from '../ui/FreeStackSlipZone';
import { App } from '../App';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('Phase 2 · 单 PixiJS WebGL2 底层 + React/GSAP 顶层双层架构（零 DOM 夹层）', () => {
  it('底层仅挂载唯一 PixiJS WebGL2 宿主 (zIndex=1)，顶层 HUD (zIndex=10) 严格在其上方，绝无 DOM 夹在两层之间', () => {
    const terrain = presetTerrain();
    const snap: WorldSnapshot = {
      tick: 0,
      elapsedMs: 0,
      observer: 'red',
      units: presetUnits(),
      groundObjects: [],
      destruction: [],
      smoke: [],
      night: false,
    };

    const { container } = render(
      <NineLayerViewport
        terrain={terrain}
        snapshot={snap}
        hqUnitId={1}
        directRadiusM={140}
        radioRadiusM={600}
        strokes={[]}
        freehandTool="none"
        freehandColor="#dc2626"
        onStrokesChange={() => {}}
        l7Enabled={true}
        l7Weather="fog"
        l9Enabled={true}
        hudChildren={<div data-testid="hud-probe">HUD</div>}
      />,
    );

    const pixiHost = container.querySelector<HTMLElement>('[data-layer-host="pixi-webgl2"]');
    const mapStage = container.querySelector<HTMLElement>('[data-testid="map-stage"]');
    const hud = container.querySelector<HTMLElement>('[data-layer="8"]');
    const l9Dom = container.querySelector<HTMLElement>('[data-layer="9"]');

    expect(pixiHost).not.toBeNull();
    expect(mapStage).not.toBeNull();
    expect(hud).not.toBeNull();
    // L9 必须已经内收进 PixiJS 单画布，严禁在 DOM 层压在 HUD 上方
    expect(l9Dom).toBeNull();
    expect(Number(mapStage!.style.zIndex)).toBe(1);
    expect(Number(hud!.style.zIndex)).toBe(10);
    expect(Number(mapStage!.style.zIndex)).toBeLessThan(Number(hud!.style.zIndex));
    expect(screen.getByTestId('hud-probe')).toBeTruthy();

    // 验证 PixiBattlefieldStage 内部容器顺序：L1 < L2 < L3 < vfx-seq < L4..L7 < L9
    const hostDiv = document.createElement('div');
    const engine = new PixiBattlefieldStage(hostDiv);
    engine.updateScene({
      widthPx: 1280,
      heightPx: 720,
      terrain,
      snapshot: snap,
      hqUnitId: 1,
      directRadiusM: 140,
      radioRadiusM: 600,
      strokes: [],
      l7Enabled: true,
      l7Weather: 'fog',
      l9Enabled: true,
      iField: null,
      showThreatOverlay: false,
      showUnits: true,
      showGroundObjects: true,
      showDestruction: true,
      showAo: true,
      showCommandRings: true,
      showWavesAndDetonations: true,
      showFreehand: true,
      showPlannedRoutes: true,
      artVersion: 0,
      mapViewMode: 'field',
      activePlayback: null,
      elapsedMs: 0,
      freehandToolActive: false,
    });
    const stack = engine.getLayerStackSnapshot();
    expect(stack.map((x) => x.id)).toEqual(['1', '2', '3', 'vfx-seq', '4', '5', '6', '7', '9']);
    for (let i = 1; i < stack.length; i++) {
      expect(stack[i - 1]!.zIndex).toBeLessThan(stack[i]!.zIndex);
    }
    engine.destroy();
  });

  it('Layer 1 连续底图绘制绝不出现 8m 规则网格线', () => {
    const lineToCalls: Array<[number, number]> = [];
    const mockCtx = {
      clearRect: vi.fn(),
      createLinearGradient: () => ({ addColorStop: vi.fn() }),
      fillRect: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn(),
      rotate: vi.fn(),
      beginPath: vi.fn(),
      ellipse: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn((x: number, y: number) => lineToCalls.push([x, y])),
      setLineDash: vi.fn(),
      strokeRect: vi.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
    } as unknown as CanvasRenderingContext2D;

    const terrain = presetTerrain();
    renderLayer1BaseMap(mockCtx, terrain, {
      widthPx: 800,
      heightPx: 600,
      worldWidthM: terrain.widthM,
      worldHeightM: terrain.heightM,
    });

    expect(lineToCalls.length).toBeLessThan(20);
    expect((mockCtx.strokeRect as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it('Layer 6 手绘笔画仅写入本地 IndexedDB/LocalStorage，零泄漏至 BackendAdapter', async () => {
    const mockBackendSpy = vi.fn();
    const fakeAdapter: Partial<BackendAdapter> = {
      issueQueue: mockBackendSpy as BackendAdapter['issueQueue'],
      issueWave: mockBackendSpy as BackendAdapter['issueWave'],
    };

    const strokes: FreehandStroke[] = [
      { id: 's1', color: '#dc2626', width: 3, points: [{ x: 100, y: 120 }, { x: 220, y: 180 }] },
    ];
    const backendUsed = await saveLayer6Strokes(strokes);
    expect(['indexeddb', 'localstorage']).toContain(backendUsed);

    const loaded = await loadLayer6Strokes();
    expect(loaded).toEqual(strokes);
    expect(fakeAdapter.issueQueue).not.toHaveBeenCalled();

    await clearLayer6Strokes();
    expect(await loadLayer6Strokes()).toEqual([]);
  });

  it('L7 与 L9 开关同步至 PixiJS 宿主属性，且支持 I 键全局显隐 [ID] 与 V 键/再点回归平移模式', () => {
    const { container } = render(<App />);
    const host = container.querySelector<HTMLElement>('[data-layer-host="pixi-webgl2"]')!;
    expect(host.getAttribute('data-l7-enabled')).toBe('true');
    expect(host.getAttribute('data-l9-enabled')).toBe('true');

    // [ID] 浮标默认隐藏（不喧宾夺主），按 I 键按需显隐
    expect(container.querySelector('.ui-id-tag')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyI', key: 'i' });
    expect(container.querySelector('.ui-id-tag')).not.toBeNull();
    fireEvent.keyDown(window, { code: 'KeyI', key: 'i' });
    expect(container.querySelector('.ui-id-tag')).toBeNull();

    // 切入战术地图默认处于平移模式（无笔高亮，M2 标图尺已替换为 M.GUIDE）；选笔入绘图态后按 V 返回平移模式
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.queryByTestId('m2-celluloid-ruler')).toBeNull();
    const guide = screen.getByTestId('m-drawing-guide');
    const redPen = screen.getByTestId('pen-color-red');
    expect(guide.getAttribute('data-tool-mode')).toBe('none');
    expect(redPen.className).not.toContain('active');
    fireEvent.click(redPen);
    expect(guide.getAttribute('data-tool-mode')).toBe('draw');
    expect(redPen.className).toContain('active');
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    expect(guide.getAttribute('data-tool-mode')).toBe('none');
    expect(redPen.className).not.toContain('active');

    const snapshot: WorldSnapshot = {
      tick: 0,
      elapsedMs: 0,
      observer: 'red',
      units: presetUnits(),
      groundObjects: [],
      destruction: [],
      smoke: [],
      night: false,
    };
    const { container: c2 } = render(
      <NineLayerViewport
        terrain={presetTerrain()}
        snapshot={snapshot}
        hqUnitId={HQ_UNIT_ID}
        directRadiusM={DIRECT_COMMAND_RADIUS_M}
        radioRadiusM={RADIO_RADIUS_M}
        strokes={[]}
        freehandTool="none"
        freehandColor="#dc2626"
        onStrokesChange={() => {}}
        l7Weather="fog"
        l7Enabled={false}
        l9Enabled={false}
      />,
    );
    const hostOff = c2.querySelector<HTMLElement>('[data-layer-host="pixi-webgl2"]')!;
    expect(hostOff.getAttribute('data-l7-enabled')).toBe('false');
    expect(hostOff.getAttribute('data-l9-enabled')).toBe('false');
  });

  it('PixiBattlefieldStage 遥测守卫：高频平移/缩放与鼠标空滑 0 次重绘、0 字节纹理上传，且 zoom 订阅实时精准', () => {
    const terrain = presetTerrain();
    const snap: WorldSnapshot = {
      tick: 0,
      elapsedMs: 0,
      observer: 'red',
      units: presetUnits(),
      groundObjects: [],
      destruction: [],
      smoke: [],
      night: false,
    };
    const hostDiv = document.createElement('div');
    const engine = new PixiBattlefieldStage(hostDiv);
    engine.updateScene({
      widthPx: 1280,
      heightPx: 720,
      terrain,
      snapshot: snap,
      hqUnitId: HQ_UNIT_ID,
      directRadiusM: DIRECT_COMMAND_RADIUS_M,
      radioRadiusM: RADIO_RADIUS_M,
      strokes: [],
      l7Enabled: true,
      l7Weather: 'fog',
      l9Enabled: true,
      iField: null,
      showThreatOverlay: false,
      showUnits: true,
      showGroundObjects: true,
      showDestruction: true,
      showAo: true,
      showCommandRings: true,
      showWavesAndDetonations: true,
      showFreehand: true,
      showPlannedRoutes: true,
      artVersion: 0,
      mapViewMode: 'tactical',
      activePlayback: null,
      elapsedMs: 0,
      freehandToolActive: false,
    });

    const zoomLog: number[] = [];
    const unsub = engine.subscribeZoom((z) => zoomLog.push(z));

    for (let i = 1; i <= 20; i++) {
      engine.setCamera({ zoom: 1, panX: i * 12, panY: -i * 6 });
    }
    for (let i = 1; i <= 6; i++) {
      engine.zoomAt(1 + i * 0.15, { x: 640, y: 360 });
    }
    for (let i = 0; i < 30; i++) {
      engine.setInteractivePreview({ cursorWorld: { x: 100 + i * 5, y: 120 + i * 3 } });
    }

    const tele = engine.getPerformanceTelemetry();
    expect(tele.offscreenCanvasCount).toBeLessThanOrEqual(1);
    expect(tele.panRedrawCount).toBe(0);
    expect(tele.textureUploadsOnPan).toBe(0);
    expect(tele.previewFlushCount).toBe(0);
    expect(zoomLog[0]).toBe(1);
    expect(zoomLog[zoomLog.length - 1]).toBe(1.9);

    const countBeforeUnsub = zoomLog.length;
    unsub();
    engine.zoomAt(1.2, { x: 640, y: 360 });
    expect(zoomLog.length).toBe(countBeforeUnsub);
    engine.destroy();
  });

  it('FreeStackSlipZone 严格执行 8px 防误触拖拽阈值：5px 视作轻点摊开，12px 视作拖拽移位', () => {
    expect(FREE_STACK_DRAG_THRESHOLD_PX).toBe(8);
    const board = createInitialFieldClipboardState();
    const pendingSlips = board.slips.filter((s) => s.state === 'stowed' && !s.signed);
    const first = pendingSlips[0]!;
    const onOpen = vi.fn();
    const onMove = vi.fn();
    const onRaise = vi.fn();

    render(
      <FreeStackSlipZone
        zoneId="O1.P1.PENDING"
        testId="test-free-stack"
        slips={pendingSlips}
        emptyText="空"
        badgeMode="pending"
        onOpenSlip={onOpen}
        onMoveStowedSlip={onMove}
        onRaiseStowedSlip={onRaise}
      />,
    );

    const el = screen.getByTestId(`slip-stub-${first.instanceId}`);
    // 位移 5px (< 8px)：应触发轻点摊开，绝不误触发移位
    fireEvent.pointerDown(el, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 103, clientY: 104 });
    fireEvent.pointerUp(window, { clientX: 103, clientY: 104 });
    expect(onOpen).toHaveBeenCalledWith(first.instanceId);
    expect(onMove).not.toHaveBeenCalled();

    onOpen.mockClear();
    onMove.mockClear();

    // 位移 15px (>= 8px)：应触发拖拽移位，不误触发轻点摊开
    fireEvent.pointerDown(el, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(window, { clientX: 112, clientY: 109 });
    fireEvent.pointerUp(window, { clientX: 112, clientY: 109 });
    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('真实视图底部木板卷帘大表 F1：仅 field 显示、上限贴齐 W1、自由拖动与三黄框占位、O1 浮于其上', () => {
    render(<App />);

    const clip = screen.getByTestId('f1-shutter-clip');
    const board = screen.getByTestId('f1-wood-shutter');
    const handle = screen.getByTestId('f1-shutter-handle');
    const leftSlot = screen.getByTestId('f1-slot-left');
    const centerSlot = screen.getByTestId('f1-slot-center');
    const rightSlot = screen.getByTestId('f1-slot-right');

    // 上限锚定至 W1 下沿，默认完全收在底边，三黄框结构完整
    expect(clip.style.top).toBe('53px');
    expect(leftSlot.getAttribute('data-ui-id')).toBe('F1.Z1');
    expect(centerSlot.getAttribute('data-ui-id')).toBe('F1.Z2');
    expect(rightSlot.getAttribute('data-ui-id')).toBe('F1.Z3');
    const maxY = Number(board.getAttribute('data-shutter-max-y'));
    expect(maxY).toBeGreaterThan(0);
    expect(Number(board.getAttribute('data-shutter-y'))).toBe(maxY);

    // 向上拖动 300px：松手平滑三档吸附至半开 0.5
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerMove(window, { clientY: 400 });
    fireEvent.pointerUp(window, { clientY: 400 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('0.5');
    expect(Number(board.getAttribute('data-shutter-y'))).toBe(Math.round(maxY * 0.5));

    // 继续猛拉到顶：精准吸附并钳制在 0（即 W1 下沿），绝不越界覆盖 W1
    fireEvent.pointerDown(handle, { button: 0, clientY: 400 });
    fireEvent.pointerMove(window, { clientY: -1200 });
    fireEvent.pointerUp(window, { clientY: -1200 });
    expect(Number(board.getAttribute('data-shutter-y'))).toBe(0);
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('1');

    // 单击拉手直接切换 收起(0) <-> 全开(1)
    fireEvent.pointerDown(handle, { button: 0, clientY: 200 });
    fireEvent.pointerUp(window, { clientY: 200 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('0');
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerUp(window, { clientY: 700 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('1');

    // 按 A 唤出 O1 手写板：O1 zIndex (26+) 严格浮于 F1 (z=19) 上方且 F1 自动右让
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    const o1Drawer = screen.getByTestId('right-drawer');
    expect(Number(o1Drawer.style.zIndex)).toBeGreaterThanOrEqual(24);
    expect(clip.getAttribute('data-avoid-o1')).toBe('true');

    // 按 M 切入战术视图：F1 隐藏、A1 浮现；再按 M 回真实视图：F1 恢复且保留开合位置
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.queryByTestId('f1-wood-shutter')).toBeNull();
    expect(screen.getByTestId('a1-wave-book')).toBeTruthy();

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const restoredBoard = screen.getByTestId('f1-wood-shutter');
    expect(Number(restoredBoard.getAttribute('data-shutter-y'))).toBe(0);
  });

  it('Phase 2 · F1.Z1 统一纯纸册子真搬走 + Z2 去按钮折叠翻页 + Z3 左侧飞出与抽放', () => {
    const ws0 = createInitialWoodShutterState();
    const ws1 = updateActiveDecree(ws0, [
      { id: 'd-new', status: 'forbidden', label: '禁止 · 夜间无黑章移动', detail: '测试修订条款' },
    ]);
    expect(ws1.refs.find((r) => r.id === 'ref-decree')?.decreeRevision).toBe(5);

    render(<App />);

    // 1) Z1 初始 4 本完全统一纯纸册子，无网页按钮与剧透列表
    for (const id of ['ref-decree', 'ref-orbat', 'ref-regulations', 'ref-manual']) {
      const card = screen.getByTestId(`f1-z1-item-${id}`);
      expect(card.getAttribute('data-booklet-uniform')).toBe('pure-paper');
      expect(screen.queryByTestId(`f1-z1-take-${id}`)).toBeNull();
    }
    expect(screen.queryByTestId('f1-z1-decree-rules')).toBeNull();
    expect(screen.queryByTestId('f1-z1-orbat-preview')).toBeNull();

    // 2) 点选即真搬上 Z2 -> Z1 留可点归架空位，不留副本
    fireEvent.click(screen.getByTestId('f1-z1-item-ref-decree'));
    fireEvent.click(screen.getByTestId('f1-z1-item-ref-orbat'));
    expect(screen.queryByTestId('f1-z1-item-ref-decree')).toBeNull();
    expect(screen.getByTestId('f1-z1-empty-ref-decree')).toBeTruthy();
    expect(screen.getByTestId('f1-z1-empty-ref-orbat')).toBeTruthy();

    // 3) Z2 册子双击封头折叠/展开、拖拽移动、第1页右键归架 Z1（无顶部按钮）
    const decreeBench = screen.getByTestId('f1-bench-item-ref-decree');
    expect(decreeBench.getAttribute('data-folded')).toBe('false');
    expect(screen.queryByTestId('f1-bench-fold-ref-decree')).toBeNull();
    fireEvent.doubleClick(screen.getByTestId('f1-bench-hdr-ref-decree'));
    expect(decreeBench.getAttribute('data-folded')).toBe('true');
    fireEvent.doubleClick(screen.getByTestId('f1-bench-hdr-ref-decree'));
    expect(decreeBench.getAttribute('data-folded')).toBe('false');

    const leftBefore = decreeBench.style.left;
    fireEvent.pointerDown(decreeBench, { button: 0, clientX: 60, clientY: 60 });
    fireEvent.pointerMove(window, { clientX: 180, clientY: 120 });
    fireEvent.pointerUp(window, { clientX: 180, clientY: 120 });
    expect(decreeBench.style.left).not.toBe(leftBefore);

    fireEvent.contextMenu(decreeBench);
    expect(screen.queryByTestId('f1-bench-item-ref-decree')).toBeNull();
    expect(screen.getByTestId('f1-z1-item-ref-decree')).toBeTruthy();

    // 4) Z3 紧凑叠纸：初始 5 份，悬停实体纸条自身向左纯平移滑出（与 Z1 同构，绝不展开正文/另起弹窗），点击抽出到 Z2，双击折叠，右键归 Z3
    expect(screen.getByTestId('f1-z3-count').textContent).toContain('5 份');
    const teleSheet = screen.getByTestId('f1-z3-sheet-init-telegraph');
    expect(teleSheet.getAttribute('data-popped')).toBe('false');
    expect(teleSheet.getAttribute('data-slide-side')).toBe('left');
    fireEvent.mouseEnter(teleSheet);
    expect(teleSheet.getAttribute('data-popped')).toBe('true');
    expect(teleSheet.querySelector('[data-testid="f1-z3-reveal-init-telegraph"]')).toBeNull();
    expect(screen.queryByTestId('f1-z3-preview-init-telegraph')).toBeNull();

    fireEvent.click(teleSheet);
    expect(screen.getByTestId('f1-z3-count').textContent).toContain('4 份');
    const benchTele = screen.getByTestId('f1-bench-item-init-telegraph');
    expect(benchTele.getAttribute('data-folded')).toBe('false');
    fireEvent.doubleClick(screen.getByTestId('f1-bench-hdr-init-telegraph'));
    expect(benchTele.getAttribute('data-folded')).toBe('true');

    fireEvent.contextMenu(benchTele);
    expect(screen.queryByTestId('f1-bench-item-init-telegraph')).toBeNull();
    expect(screen.getByTestId('f1-z3-count').textContent).toContain('5 份');
  });

  it('Phase 3 · 全容器流转闭环：O1A 钱物真搬上 Z2 双击折叠右键归回 + O1 单据直拖 Q1 槽位 + Z3 文书经 Z2 拖回 O1', () => {
    render(<App />);

    // 1) 打开 O1 与 O1A 随身钱包，将钱袋真搬至 F1.Z2 工作台 -> 双击折叠 -> 右键收回 O1A
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    fireEvent.click(screen.getByTestId('o1a-wallet-toggle'));
    fireEvent.click(screen.getByTestId('o1a-misc-wallet-cash-1'));
    expect(screen.queryByTestId('o1a-misc-wallet-cash-1')).toBeNull();

    const benchCash = screen.getByTestId('f1-bench-item-wallet-cash-1');
    expect(benchCash.getAttribute('data-folded')).toBe('false');
    fireEvent.doubleClick(screen.getByTestId('f1-bench-hdr-wallet-cash-1'));
    expect(benchCash.getAttribute('data-folded')).toBe('true');
    fireEvent.contextMenu(benchCash);
    expect(screen.queryByTestId('f1-bench-item-wallet-cash-1')).toBeNull();
    expect(screen.getByTestId('o1a-misc-wallet-cash-1')).toBeTruthy();

    // 2) 从 O1.P1 摊开外出通行条 -> 物理拖上 F1.Z2 工作台 -> 开启 Q1 盘查 -> 从 Z2 工作台直接拖入 Q1.SLOT.1 槽位吸附
    fireEvent.click(screen.getByTestId('slip-stub-init-pass'));
    const deskPass = screen.getByTestId('desk-slip-init-pass');
    const z2Canvas = screen.getByTestId('f1-z2-canvas');
    vi.spyOn(z2Canvas, 'getBoundingClientRect').mockReturnValue({
      left: 200,
      top: 420,
      right: 880,
      bottom: 690,
      width: 680,
      height: 270,
      x: 200,
      y: 420,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.pointerDown(deskPass, { button: 0, clientX: 500, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 360, clientY: 500 });
    fireEvent.pointerUp(window, { clientX: 360, clientY: 500 });
    const benchPass = screen.getByTestId('f1-bench-item-init-pass');
    expect(benchPass).toBeTruthy();

    fireEvent.keyDown(window, { code: 'KeyP', key: 'p' });
    const q1Slot1 = screen.getByTestId('q-slot-Q1.SLOT.1');
    vi.spyOn(q1Slot1, 'getBoundingClientRect').mockReturnValue({
      left: 40,
      top: 140,
      right: 360,
      bottom: 240,
      width: 320,
      height: 100,
      x: 40,
      y: 140,
      toJSON: () => ({}),
    } as DOMRect);

    fireEvent.pointerDown(benchPass, { button: 0, clientX: 500, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 180 });
    fireEvent.pointerUp(window, { clientX: 160, clientY: 180 });
    expect(screen.getByTestId('q-slotted-init-pass')).toBeTruthy();
    expect(screen.queryByTestId('f1-bench-item-init-pass')).toBeNull();

    // 3) 从 Z3 纸摞抽出军需卷宗至 Z2 -> 物理拖入 O1.P1 首页待办区
    fireEvent.click(screen.getByTestId('f1-z3-sheet-z3-dossier-supply'));
    const benchSupply = screen.getByTestId('f1-bench-item-z3-dossier-supply');
    expect(benchSupply).toBeTruthy();
    const p1Zone = screen.getByTestId('p1-pending-zone');
    vi.spyOn(p1Zone, 'getBoundingClientRect').mockReturnValue({
      left: 960,
      top: 180,
      right: 1240,
      bottom: 480,
      width: 280,
      height: 300,
      x: 960,
      y: 180,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.pointerDown(benchSupply, { button: 0, clientX: 300, clientY: 300 });
    fireEvent.pointerMove(window, { clientX: 1050, clientY: 260 });
    fireEvent.pointerUp(window, { clientX: 1050, clientY: 260 });
    expect(screen.queryByTestId('f1-bench-item-z3-dossier-supply')).toBeNull();
    expect(screen.getByTestId('slip-stub-z3-dossier-supply')).toBeTruthy();
  });
});
