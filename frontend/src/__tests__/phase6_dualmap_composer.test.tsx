// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { ART_ASSET_MANIFEST } from '../art/assetManifest';
import { applyThemeTokensToRoot, THEME_TOKENS } from '../art/themeTokens';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('Phase 6 · 单壳双地图视图 + 纯四区手写板 W5 / 独立指令编写器 W12 + 美术与主题变量闭环', () => {
  it('1) 默认全屏主地图(field)且 W5/W12 收起，按 [M]/按钮展开参谋副地图(tactical)带 unfolding 动画与纸质边饰再折回', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('nine-layer-viewport')).toBeTruthy());

    const viewport = screen.getByTestId('nine-layer-viewport');
    expect(viewport.getAttribute('data-map-view')).toBe('field');
    expect(viewport.getAttribute('data-map-transition')).toBe('idle');
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    expect(screen.queryByTestId('directive-composer')).toBeNull();
    expect(screen.queryByTestId('tactical-map-title')).toBeNull();
    expect(screen.queryByTestId('tactical-map-stamp')).toBeNull();
    expect(screen.queryByTestId('tactical-compass')).toBeNull();
    expect(screen.queryByTestId('tactical-scale-bar')).toBeNull();

    fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    expect(viewport.getAttribute('data-map-view')).toBe('tactical');
    expect(viewport.getAttribute('data-map-transition')).toBe('unfolding');
    expect(screen.getByTestId('tactical-map-title')).toBeTruthy();
    expect(screen.getByTestId('tactical-map-stamp')).toBeTruthy();
    expect(screen.getByTestId('tactical-compass')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'M', code: 'KeyM' });
    expect(viewport.getAttribute('data-map-view')).toBe('field');
    expect(viewport.getAttribute('data-map-transition')).toBe('folding');
    expect(screen.queryByTestId('tactical-map-title')).toBeNull();
  });

  it('2) 野战手写板 O1 + 钱包 O1A 闭环：无 O1.TAB 族、自由拖拽堆叠、悬停半抽书签、折角翻页、静默起草提示与右键返回', async () => {
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    // 收起态右侧板边锚点存在；B/C 键无弹窗
    expect(screen.getByTestId('clipboard-edge-anchor')).toBeTruthy();
    fireEvent.keyDown(window, { code: 'KeyB', key: 'b' });
    fireEvent.keyDown(window, { code: 'KeyC', key: 'c' });
    expect(screen.queryByTestId('order-slip-ui')).toBeNull();
    expect(screen.queryByTestId('directive-composer')).toBeNull();

    // A 打开野战手写板 O1（O1A 随身钱包独立常驻右侧、不会随手写板强绑一起弹出；零 O1.TAB 族）
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    const o1Panel = await waitFor(() => screen.getByTestId('uio-panel'));
    expect(o1Panel.getAttribute('data-o1-state')).toBe('open');
    const o1aDock = screen.getByTestId('o1a-desk-dock');
    expect(o1aDock.getAttribute('data-o1a-state')).toBe('stowed');
    expect(within(o1Panel).getByTestId('clipboard-page-1')).toBeTruthy();
    expect(within(o1Panel).queryByTestId('o1a-wallet-toggle')).toBeNull();
    expect(screen.getByTestId('o1a-wallet-toggle')).toBeTruthy();
    expect(within(o1Panel).queryByTestId('p1-tear-quick-pad')).toBeNull();
    expect(within(o1Panel).queryByTestId('index-tab-1')).toBeNull();

    // 第 1 页待签纸条按住拖动 (>=5px) 仅自由移动堆叠坐标，不误弹出桌面层
    const passStub = within(o1Panel).getByTestId('slip-stub-init-pass');
    const leftBefore = passStub.style.left;
    fireEvent.pointerDown(passStub, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 60, clientY: 50 });
    fireEvent.pointerUp(window);
    expect(passStub.style.left).not.toBe(leftBefore);
    expect(screen.queryByTestId('desk-slip-init-pass')).toBeNull();

    // 手动单独点击右侧露出的一角打开 O1A 随身皮钱包：能看到单据堆 + 钱袋/私物夹层，且支持存入未签单据
    fireEvent.click(screen.getByTestId('o1a-wallet-toggle'));
    expect(o1aDock.getAttribute('data-o1a-state')).toBe('open');
    const walletBody = screen.getByTestId('o1a-wallet-body');
    expect(within(walletBody).getByTestId('slip-stub-init-receipt')).toBeTruthy();
    expect(within(walletBody).getByTestId('o1a-misc-wallet-cash-1')).toBeTruthy();
    expect(within(walletBody).getByTestId('o1a-misc-wallet-item-watch')).toBeTruthy();
    // 打开一张未签公函并物理拖入 O1A 随身钱包（不限已签，无顶栏网页按钮）
    fireEvent.click(within(o1Panel).getByTestId('slip-stub-init-letter'));
    const deskLetter = screen.getByTestId('desk-slip-init-letter');
    vi.spyOn(walletBody, 'getBoundingClientRect').mockReturnValue({
      left: 620,
      top: 80,
      right: 916,
      bottom: 368,
      width: 296,
      height: 288,
      x: 620,
      y: 80,
      toJSON: () => ({}),
    } as DOMRect);
    fireEvent.pointerDown(deskLetter, { button: 0, clientX: 480, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 740, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 740, clientY: 200 });
    expect(within(screen.getByTestId('o1a-wallet-stack')).getByTestId('slip-stub-init-letter')).toBeTruthy();
    fireEvent.click(screen.getByTestId('o1a-wallet-close'));
    expect(o1aDock.getAttribute('data-o1a-state')).toBe('stowed');
    expect(o1Panel.getAttribute('data-o1-state')).toBe('open');

    // 左侧常驻指挥书签：悬停抽出半截(peek) -> 移开缩回(stowed) -> 点击锁定全抽(locked) -> 再点收回
    const cmdBookmark = within(o1Panel).getByTestId('cmd-bookmark');
    expect(cmdBookmark.getAttribute('data-cmd-state')).toBe('stowed');
    fireEvent.mouseEnter(cmdBookmark);
    expect(cmdBookmark.getAttribute('data-cmd-state')).toBe('peek');
    fireEvent.mouseLeave(cmdBookmark);
    expect(cmdBookmark.getAttribute('data-cmd-state')).toBe('stowed');
    fireEvent.click(within(o1Panel).getByTestId('cmd-bookmark-card'));
    expect(cmdBookmark.getAttribute('data-cmd-state')).toBe('locked');
    fireEvent.click(within(o1Panel).getByTestId('cmd-bookmark-card'));
    expect(cmdBookmark.getAttribute('data-cmd-state')).toBe('stowed');

    // O1 已删除原邮件箱页：折角翻至第 2 页直接是班组名册（无 p2-btn-write）
    fireEvent.click(within(o1Panel).getByTestId('btn-page-next'));
    expect(within(o1Panel).getByTestId('clipboard-page-2')).toBeTruthy();
    expect(within(o1Panel).queryByTestId('p2-btn-write')).toBeNull();
    fireEvent.click(within(o1Panel).getByTestId('roster-soldier-1'));
    expect(within(o1Panel).getByTestId('clipboard-page-soldier-1')).toBeTruthy();
    fireEvent.click(within(o1Panel).getByTestId('p5-btn-pass'));
    expect(within(o1Panel).getByTestId('p1-pending-hint').textContent).toContain('+1');
    fireEvent.contextMenu(o1Panel);
    expect(within(o1Panel).getByTestId('clipboard-page-2')).toBeTruthy();

    // 折角翻至第 3 页（物资名册）-> 点击 1 号装备跳至末尾军械手册附页 -> 左上角折角返回第 3 页
    fireEvent.click(within(o1Panel).getByTestId('btn-page-next'));
    expect(within(o1Panel).getByTestId('clipboard-page-3')).toBeTruthy();
    fireEvent.click(within(o1Panel).getByTestId('roster-equip-1'));
    expect(within(o1Panel).getByTestId('clipboard-page-equip-1')).toBeTruthy();
    fireEvent.click(within(o1Panel).getByTestId('equip-back-roster'));
    expect(within(o1Panel).getByTestId('clipboard-page-3')).toBeTruthy();

    // 点击待签角标 O1.P1.HINT 一键回第 1 页 -> 提示清零且出现 biz-1 待签纸条
    fireEvent.click(within(o1Panel).getByTestId('p1-pending-hint'));
    expect(within(o1Panel).getByTestId('clipboard-page-1')).toBeTruthy();
    expect(within(o1Panel).queryByTestId('p1-pending-hint')).toBeNull();
    expect(within(o1Panel).getByTestId('slip-stub-biz-1')).toBeTruthy();

    // 确认页面内不存在 display: none 的隐藏假控件兜底区
    const allEls = Array.from(container.querySelectorAll<HTMLElement>('*'));
    const hiddenInlineEls = allEls.filter((el) => el.style.display === 'none');
    expect(hiddenInlineEls).toHaveLength(0);
  });

  it('3) Layer 2 多段工兵工事贴图按邻接线段逐段旋转平铺 drawImage（3 顶点调用 2 次）', async () => {
    vi.resetModules();
    const fakeTrenchImg = { complete: true, naturalWidth: 64, naturalHeight: 32 } as unknown as HTMLImageElement;
    vi.doMock('../art/assetLoader', () => ({
      getArtImage: (key: string) => (key === 'decal.trench' ? fakeTrenchImg : null),
    }));

    try {
      const { renderLayer2Destruction } = await import('../render/canvasLayers');
      const drawImageSpy = vi.fn();
      const noop = () => {};
      const mockCtx = {
        clearRect: noop,
        save: noop,
        restore: noop,
        translate: noop,
        rotate: noop,
        drawImage: drawImageSpy,
        beginPath: noop,
        moveTo: noop,
        lineTo: noop,
        stroke: noop,
        arc: noop,
        fill: noop,
        createRadialGradient: () => ({ addColorStop: noop }),
        setLineDash: noop,
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        lineCap: 'round',
        lineJoin: 'round',
      } as unknown as CanvasRenderingContext2D;

      renderLayer2Destruction(
        mockCtx,
        {
          tick: 1,
          elapsedMs: 16000,
          observer: 'red',
          units: [],
          groundObjects: [],
          destruction: [
            {
              id: 'trench-multi-1',
              kind: 'trench',
              pos: { x: 100, y: 100 },
              radiusM: 6,
              points: [
                { x: 100, y: 100 },
                { x: 140, y: 120 },
                { x: 190, y: 115 },
              ],
              createdTick: 1,
            },
          ],
          smoke: [],
          night: false,
        },
        { widthPx: 800, heightPx: 600, worldWidthM: 640, worldHeightM: 480 },
      );

      expect(drawImageSpy).toHaveBeenCalledTimes(2);
      expect(drawImageSpy.mock.calls[0]?.[0]).toBe(fakeTrenchImg);
      expect(drawImageSpy.mock.calls[1]?.[0]).toBe(fakeTrenchImg);
    } finally {
      vi.doUnmock('../art/assetLoader');
      vi.resetModules();
    }
  });

  it('4) 美术 Manifest 新增参谋纸底图与纸张纹理槽位，且 styles.css 消费 --gtx-* 主题变量', () => {
    expect(ART_ASSET_MANIFEST['map.tactical_paper']).toBeTruthy();
    expect(ART_ASSET_MANIFEST['map.tactical_paper'].layer).toBe('L1');
    expect(ART_ASSET_MANIFEST['fx.paper_grain']).toBeTruthy();
    expect(ART_ASSET_MANIFEST['fx.paper_grain'].layer).toBe('L9');

    applyThemeTokensToRoot();
    expect(document.documentElement.style.getPropertyValue('--gtx-bg-app')).toBe(THEME_TOKENS.bgApp);
    expect(document.documentElement.style.getPropertyValue('--gtx-text-primary')).toBe(THEME_TOKENS.textPrimary);

    const cssPath = path.resolve(process.cwd(), 'src/styles.css');
    const cssText = fs.readFileSync(cssPath, 'utf8');
    expect(cssText).toContain('var(--gtx-bg-app');
    expect(cssText).toContain('var(--gtx-text-primary');
  });

  it('5) 小纸条不限范围拖动板外回弹 + 外部空章/实章 + P 键直进 Q1 / O 键直进 Q2 对峙与单向回执归入第 1 页', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    // 1) 按 P 键进 Q1 盘查对峙：不再强行把 O1 与 O1A 一并拉出，玩家按需分别打开手写板与钱包
    fireEvent.keyDown(window, { code: 'KeyP', key: 'p' });
    const q1Panel = screen.getByTestId('q-panel-Q1');
    expect(q1Panel).toBeTruthy();
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('stowed');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    expect(screen.getByTestId('f1-wood-shutter')).toBeTruthy();

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(screen.getByTestId('uio-panel').getAttribute('data-o1-state')).toBe('open');
    expect(screen.getByTestId('o1a-desk-dock').getAttribute('data-o1a-state')).toBe('stowed');
    fireEvent.click(screen.getByTestId('o1a-wallet-toggle'));
    expect(screen.getByTestId('o1a-wallet-body')).toBeTruthy();

    // 拖动 Q1 盘查清单顶栏向右移位，让出左侧 F1.Z1 法令/编制视野
    fireEvent.pointerDown(screen.getByTestId('q-drag-hdr-Q1'), { button: 0, clientX: 100, clientY: 80 });
    fireEvent.pointerMove(window, { clientX: 340, clientY: 110 });
    fireEvent.pointerUp(window, { clientX: 340, clientY: 110 });
    expect(Number(q1Panel.getAttribute('data-drag-x'))).toBeGreaterThan(150);

    const viewport = screen.getByTestId('nine-layer-viewport');
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(viewport.getAttribute('data-map-view')).toBe('field');

    // 2) 小纸条拖到远在手写板之外松手 -> 自动跳回起拖前原位
    const passStub = screen.getByTestId('slip-stub-init-pass');
    const origLeft = passStub.style.left;
    fireEvent.pointerDown(passStub, { button: 0, clientX: 20, clientY: 20 });
    fireEvent.pointerMove(window, { clientX: 900, clientY: 700 });
    fireEvent.pointerUp(window, { clientX: 900, clientY: 700 });
    expect(passStub.style.left).toBe(origLeft);

    // 3) 验证外部核准空框 vs 钱包外部实章：公函 init-letter 缺红章(false)，钱包 init-order 有红章(true)
    fireEvent.click(screen.getByTestId('slip-stub-init-letter'));
    expect(screen.getByTestId('ext-stamp-init-letter-hq_red').getAttribute('data-stamp-applied')).toBe('false');
    fireEvent.click(screen.getByTestId('slip-stub-init-order'));
    expect(screen.getByTestId('ext-stamp-init-order-hq_red').getAttribute('data-stamp-applied')).toBe('true');

    // 4) Q1 无防呆直接空置签字结案 -> 出现红蓝铅笔批注 Q1.MARK + 拍出无玩家签字线的单向措施回执 Q1.RECEIPT
    fireEvent.click(screen.getByTestId('q-sign-btn'));
    expect(screen.getByTestId('q-mark-Q1.SLOT.1')).toBeTruthy();
    const receipt = screen.getByTestId('q-measure-receipt');
    expect(receipt.getAttribute('data-ui-id')).toBe('Q1.RECEIPT');
    expect(screen.getByTestId('q-receipt-stamp')).toBeTruthy();

    // 5) 点击回执回形针 -> 回执作为已生效归档直接放回手写板第 1 页，关闭对峙并交还地图 M 键控制权
    fireEvent.click(screen.getByTestId('q-receipt-clip-btn'));
    expect(screen.queryByTestId('q-panel-Q1')).toBeNull();
    expect(screen.getByTestId('slip-stub-measure-1')).toBeTruthy();
    expect(screen.queryByTestId('p1-pending-hint')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(viewport.getAttribute('data-map-view')).toBe('tactical');

    // 6) 按 O 键直进 Q2 物资需求单对峙 -> 模拟收纳态小纸条直拖入 Q2.SLOT.1 槽位吸附、撤回再签字结案
    fireEvent.keyDown(window, { code: 'KeyO', key: 'o' });
    expect(screen.getByTestId('q-panel-Q2')).toBeTruthy();
    const q2Slot1 = screen.getByTestId('q-slot-Q2.SLOT.1');
    vi.spyOn(q2Slot1, 'getBoundingClientRect').mockReturnValue({
      left: 50,
      top: 150,
      right: 350,
      bottom: 240,
      width: 300,
      height: 90,
      x: 50,
      y: 150,
      toJSON: () => ({}),
    } as DOMRect);

    const supplyStub = screen.getByTestId('slip-stub-init-supply');
    fireEvent.pointerDown(supplyStub, { button: 0, clientX: 600, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 160, clientY: 190 });
    fireEvent.pointerUp(window, { clientX: 160, clientY: 190 });
    expect(screen.getByTestId('q-slotted-init-supply')).toBeTruthy();

    // 签字前可撤回桌面，再点签字拍出 Q2.RECEIPT 并收归第 1 页
    fireEvent.click(screen.getByTestId('q-detach-Q2.SLOT.1'));
    expect(screen.getByTestId('desk-slip-init-supply')).toBeTruthy();
    fireEvent.click(screen.getByTestId('q-sign-btn'));
    expect(screen.getByTestId('q-measure-receipt').getAttribute('data-ui-id')).toBe('Q2.RECEIPT');
    fireEvent.click(screen.getByTestId('q-receipt-clip-btn'));
    expect(screen.queryByTestId('q-panel-Q2')).toBeNull();
    expect(screen.getByTestId('slip-stub-measure-2')).toBeTruthy();
  });
});
