// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

function mockRect(el: HTMLElement, left: number, top: number, width: number, height: number): void {
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe('Phase 2 · F 族木卷帘（避让 O1 + 纯纸册子翻页 + Z2 直填直签 + Z3 左侧非阻塞弹出）', () => {
  it('1) F1 动态避让右驻 O1，且拉手单击切换 0/1 与拖拽三档吸附 0/0.5/1', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    const clip = screen.getByTestId('f1-shutter-clip');
    const board = screen.getByTestId('f1-wood-shutter');
    const handle = screen.getByTestId('f1-shutter-handle');

    expect(clip.getAttribute('data-avoid-o1')).toBe('false');
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(clip.getAttribute('data-avoid-o1')).toBe('true');
    expect(clip.className).toContain('avoid-o1');

    // 关闭 O1 后恢复全宽
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(clip.getAttribute('data-avoid-o1')).toBe('false');

    // 单击拉手：0 -> 1 -> 0
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerUp(window, { clientY: 700 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('1');
    fireEvent.pointerDown(handle, { button: 0, clientY: 55 });
    fireEvent.pointerUp(window, { clientY: 55 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('0');

    // 小幅拖拽 (< 0.25) 回吸 0；中幅拖拽 ([0.25, 0.75)) 吸附 0.5
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerMove(window, { clientY: 640 });
    fireEvent.pointerUp(window, { clientY: 640 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('0');

    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerMove(window, { clientY: 360 });
    fireEvent.pointerUp(window, { clientY: 360 });
    expect(board.getAttribute('data-shutter-open-ratio')).toBe('0.5');
  });

  it('2) F1.Z1 4 本统一纯纸册子支持拖入 Z2 落点及点击空架位归架', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    const z2Canvas = screen.getByTestId('f1-z2-canvas');
    mockRect(z2Canvas, 220, 200, 620, 420);

    const regCard = screen.getByTestId('f1-z1-item-ref-regulations');
    expect(regCard.getAttribute('data-booklet-uniform')).toBe('pure-paper');

    // 拖入 Z2 指定坐标
    fireEvent.pointerDown(regCard, { button: 0, clientX: 80, clientY: 260 });
    fireEvent.pointerMove(window, { clientX: 380, clientY: 290 });
    expect(screen.getByTestId('f1-z1-drag-ghost')).toBeTruthy();
    fireEvent.pointerUp(window, { clientX: 380, clientY: 290 });

    const benchReg = screen.getByTestId('f1-bench-item-ref-regulations');
    expect(benchReg.style.left).toBe('80px');
    expect(benchReg.style.top).toBe('66px');
    expect(benchReg.getAttribute('data-folded')).toBe('false');

    // 点击 Z1 借出空位收回原架
    fireEvent.click(screen.getByTestId('f1-z1-empty-ref-regulations'));
    expect(screen.queryByTestId('f1-bench-item-ref-regulations')).toBeNull();
    expect(screen.getByTestId('f1-z1-item-ref-regulations')).toBeTruthy();
  });

  it('3) F1.Z2 册子同 O1 零滚动条翻页：滚轮、折角、编制目录直跳、右键逐级退回与拖回 Z1', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    let fakeNow = 2000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      fakeNow += 200;
      return fakeNow;
    });

    fireEvent.click(screen.getByTestId('f1-z1-item-ref-orbat'));
    const benchOrbat = screen.getByTestId('f1-bench-item-ref-orbat');
    expect(benchOrbat.getAttribute('data-booklet-uniform')).toBe('pure-paper');
    expect(benchOrbat.getAttribute('data-page')).toBe('1');
    expect(benchOrbat.getAttribute('data-total-pages')).toBe('4');

    // 点击第 1 页目录直达第 4 页（orb-5 第5项 -> page = 2 + Math.floor(4/2) = 4）
    fireEvent.click(screen.getByTestId('f1-orbat-index-orb-5'));
    expect(benchOrbat.getAttribute('data-page')).toBe('4');

    // 折角上翻 + 滚轮下翻
    fireEvent.click(screen.getByTestId('f1-booklet-prev-ref-orbat'));
    expect(benchOrbat.getAttribute('data-page')).toBe('3');
    fireEvent.wheel(benchOrbat, { deltaY: 120 });
    expect(benchOrbat.getAttribute('data-page')).toBe('4');

    // 内页右键先退回第 1 页目录，第 1 页再次右键归架 Z1
    fireEvent.contextMenu(benchOrbat);
    expect(benchOrbat.getAttribute('data-page')).toBe('1');
    expect(screen.getByTestId('f1-bench-item-ref-orbat')).toBeTruthy();

    fireEvent.contextMenu(benchOrbat);
    expect(screen.queryByTestId('f1-bench-item-ref-orbat')).toBeNull();

    // 再次拿出来并拖进 Z1 左栏归架
    fireEvent.click(screen.getByTestId('f1-z1-item-ref-orbat'));
    const leftSlot = screen.getByTestId('f1-slot-left');
    mockRect(leftSlot, 0, 100, 180, 500);
    const benchAgain = screen.getByTestId('f1-bench-item-ref-orbat');
    fireEvent.pointerDown(benchAgain, { button: 0, clientX: 350, clientY: 220 });
    fireEvent.pointerMove(window, { clientX: 90, clientY: 260 });
    fireEvent.pointerUp(window, { clientX: 90, clientY: 260 });
    expect(screen.queryByTestId('f1-bench-item-ref-orbat')).toBeNull();
    expect(screen.getByTestId('f1-z1-item-ref-orbat')).toBeTruthy();
  });

  it('4) F1.Z2 文书去按钮化且支持原地直填直签 + 直拖 O1A 盖与 O1.P1.SHRED 碎纸槽', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    fireEvent.click(screen.getByTestId('f1-z3-sheet-z3-dossier-letter'));
    const z2Slip = screen.getByTestId('f1-bench-item-z3-dossier-letter');

    // 确认无顶部多余网页按钮
    expect(screen.queryByTestId('f1-bench-open-z3-dossier-letter')).toBeNull();
    expect(screen.queryByTestId('f1-bench-to-o1-z3-dossier-letter')).toBeNull();
    expect(screen.queryByTestId('f1-bench-return-z3-dossier-letter')).toBeNull();

    // 原地编辑正文并落笔自签
    const bodyEl = screen.getByTestId('f1-bench-body-z3-dossier-letter') as HTMLTextAreaElement;
    fireEvent.change(bodyEl, { target: { value: 'Z2现场核对并签发回函' } });
    expect(bodyEl.value).toBe('Z2现场核对并签发回函');
    fireEvent.click(screen.getByTestId('f1-bench-sign-z3-dossier-letter'));
    expect(z2Slip.getAttribute('data-slip-signed')).toBe('true');
    expect(screen.getByTestId('f1-bench-signed-z3-dossier-letter')).toBeTruthy();

    // 拖入碎纸槽（已签单据应触发确认弹窗；取消保留后再拖入闭合态 O1A 钱包）
    const shredEl = screen.getByTestId('p1-shred-slot');
    mockRect(shredEl, 1080, 480, 90, 28);
    fireEvent.pointerDown(z2Slip, { button: 0, clientX: 300, clientY: 260 });
    fireEvent.pointerMove(window, { clientX: 1110, clientY: 492 });
    expect(shredEl.className).toContain('shred-hot');
    fireEvent.pointerUp(window, { clientX: 1110, clientY: 492 });
    expect(screen.getByTestId('shred-confirm-popover')).toBeTruthy();
    fireEvent.click(screen.getByTestId('shred-confirm-no'));

    const walletToggle = screen.getByTestId('o1a-wallet-toggle');
    mockRect(walletToggle, 950, 48, 280, 44);
    fireEvent.pointerDown(screen.getByTestId('f1-bench-item-z3-dossier-letter'), {
      button: 0,
      clientX: 300,
      clientY: 260,
    });
    fireEvent.pointerMove(window, { clientX: 1030, clientY: 66 });
    fireEvent.pointerUp(window, { clientX: 1030, clientY: 66 });
    expect(screen.queryByTestId('f1-bench-item-z3-dossier-letter')).toBeNull();
    expect(screen.getByTestId('o1a-wallet-count').textContent).toContain('4 张');
  });

  it('5) F1.Z3 紧凑纸摞悬停实体自身向左纯平移滑出（与 Z1 同构、无展开/独立浮窗），并支持拖入 Z2 指定位置', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    const sheet = screen.getByTestId('f1-z3-sheet-init-telegraph');
    expect(sheet.getAttribute('data-slide-side')).toBe('left');
    fireEvent.mouseEnter(sheet);
    expect(sheet.getAttribute('data-popped')).toBe('true');
    expect(sheet.querySelector('[data-testid="f1-z3-reveal-init-telegraph"]')).toBeNull();
    expect(screen.queryByTestId('f1-z3-preview-init-telegraph')).toBeNull();

    const z2Canvas = screen.getByTestId('f1-z2-canvas');
    mockRect(z2Canvas, 180, 200, 660, 420);

    fireEvent.pointerDown(sheet, { button: 0, clientX: 900, clientY: 280 });
    fireEvent.pointerMove(window, { clientX: 460, clientY: 310 });
    expect(screen.getByTestId('f1-z3-drag-ghost')).toBeTruthy();
    fireEvent.pointerUp(window, { clientX: 460, clientY: 310 });

    const benchTele = screen.getByTestId('f1-bench-item-init-telegraph');
    expect(benchTele.style.left).toBe('160px');
    expect(benchTele.style.top).toBe('86px');
  });

  it('6) O/F 优先级与遮挡守卫：O1 盖在 F1 上时 O1 内拖动不被底层 F1 抢吸，且 F1.Z2/Z3 可跨界拖入 O1 任意页', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    // 同时展开 O1 与模拟 F1 展开态并重叠矩形
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    const f1Shutter = screen.getByTestId('f1-wood-shutter');
    f1Shutter.setAttribute('data-shutter-open-ratio', '0.6');
    mockRect(f1Shutter, 0, 200, 960, 520);
    const z2Canvas = screen.getByTestId('f1-z2-canvas');
    mockRect(z2Canvas, 180, 240, 660, 420);
    const o1Board = screen.getByTestId('uio-panel');
    mockRect(o1Board, 400, 100, 320, 500);
    const p1Zone = screen.getByTestId('p1-pending-zone');
    mockRect(p1Zone, 420, 220, 260, 200);

    // 1) 在 O1 内拖动纸条到 O1 下半区（已出 p1-pending-zone、落在重叠的 f1-z2-canvas 坐标上，但仍在 O1.BOARD 内）
    const o1Slip = screen.getByTestId('slip-stub-init-pass');
    fireEvent.pointerDown(o1Slip, { button: 0, clientX: 500, clientY: 280 });
    fireEvent.pointerMove(window, { clientX: 500, clientY: 480 });
    fireEvent.pointerUp(window, { clientX: 500, clientY: 480 });
    expect(screen.getByTestId('slip-stub-init-pass')).toBeTruthy();
    expect(screen.queryByTestId('f1-bench-item-init-pass')).toBeNull();

    // 2) 将 O1 翻到第 2 页（此时 DOM 无 p1-pending-zone），从 F1.Z3 直接拖单据到 O1.BOARD
    fireEvent.click(screen.getByTestId('btn-page-next'));
    expect(screen.queryByTestId('p1-pending-zone')).toBeNull();
    const z3Supply = screen.getByTestId('f1-z3-sheet-z3-dossier-supply');
    fireEvent.pointerDown(z3Supply, { button: 0, clientX: 880, clientY: 320 });
    fireEvent.pointerMove(window, { clientX: 520, clientY: 300 });
    const z3Ghost = screen.getByTestId('f1-z3-drag-ghost');
    expect(z3Ghost.parentElement).toBe(document.body);
    fireEvent.pointerUp(window, { clientX: 520, clientY: 300 });
    expect(screen.queryByTestId('f1-z3-sheet-z3-dossier-supply')).toBeNull();

    // 3) 从 F1.Z2 工作台拖出单据到第 2 页状态的 O1.BOARD（验证 portal 幽灵不裁切且整板接纳）
    fireEvent.click(screen.getByTestId('f1-z3-sheet-z3-dossier-letter'));
    const z2Letter = screen.getByTestId('f1-bench-item-z3-dossier-letter');
    fireEvent.pointerDown(z2Letter, { button: 0, clientX: 240, clientY: 320 });
    fireEvent.pointerMove(window, { clientX: 520, clientY: 300 });
    const z2Ghost = screen.getByTestId('f1-z2-drag-ghost');
    expect(z2Ghost.parentElement).toBe(document.body);
    expect(z2Ghost.style.visibility).toBe('visible');
    fireEvent.pointerUp(window, { clientX: 520, clientY: 300 });
    expect(screen.queryByTestId('f1-bench-item-z3-dossier-letter')).toBeNull();

    // 翻回 O1 第 1 页，两份从 F1 拖入的卷宗均已归入 O1
    fireEvent.click(screen.getByTestId('btn-page-prev'));
    expect(screen.getByTestId('slip-stub-z3-dossier-supply')).toBeTruthy();
    expect(screen.getByTestId('slip-stub-z3-dossier-letter')).toBeTruthy();
  });
});
