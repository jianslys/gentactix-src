// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

describe('Phase 1 · O / O1A 族收小右驻、统一翻页、去按钮化与物理销毁槽/撕纸本', () => {
  it('1) O1 默认收小为 320px 且贴右停靠；旧版 412px 缓存自动夹窄到 320px', async () => {
    localStorage.setItem(
      'gentactix_window_layout_v4',
      JSON.stringify({ O1: { open: true, floating: true, width: 412, anchorRight: true, x: 910, y: 108 } }),
    );
    render(<App />);
    const drawer = await screen.findByTestId('right-drawer');
    expect(drawer.style.width).toBe('320px');
    expect(drawer.style.right).toBe('12px');
  });

  it('2) 鼠标滚轮上下翻页、折角翻页与右键分级退回正常闭环', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    const o1 = await screen.findByTestId('uio-panel');
    const sheet = within(o1).getByTestId('o1-clipped-sheet');

    let fakeNow = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => {
      fakeNow += 200;
      return fakeNow;
    });

    expect(within(o1).getByTestId('clipboard-page-1')).toBeTruthy();
    fireEvent.wheel(sheet, { deltaY: 120 });
    expect(within(o1).getByTestId('clipboard-page-2')).toBeTruthy();
    fireEvent.wheel(sheet, { deltaY: 120 });
    expect(within(o1).getByTestId('clipboard-page-3')).toBeTruthy();
    fireEvent.wheel(sheet, { deltaY: -120 });
    expect(within(o1).getByTestId('clipboard-page-2')).toBeTruthy();

    // 跳进单兵页后再右键 -> 精准退回第 2 页名册
    fireEvent.click(within(o1).getByTestId('roster-soldier-1'));
    expect(within(o1).getByTestId('clipboard-page-soldier-1')).toBeTruthy();
    fireEvent.contextMenu(o1);
    expect(within(o1).getByTestId('clipboard-page-2')).toBeTruthy();
  });

  it('3) DeskSlipLayer 彻底清除网页胶囊按钮与底部撕毁按钮，仅留右上角物理回形针', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    fireEvent.click(screen.getByTestId('slip-stub-init-pass'));

    expect(screen.getByTestId('desk-slip-init-pass')).toBeTruthy();
    expect(screen.getByTestId('desk-slip-clip-init-pass')).toBeTruthy();
    expect(screen.queryByTestId('desk-slip-transfer-init-pass')).toBeNull();
    expect(screen.queryByTestId('desk-slip-to-z2-init-pass')).toBeNull();
    expect(screen.queryByTestId('desk-slip-shred-init-pass')).toBeNull();
  });

  it('4) O1.P1.SHRED 销毁槽：未签草稿直毁，已签正式单弹出二次确认且 Esc/取消保留、确认即毁', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });

    const shredEl = screen.getByTestId('p1-shred-slot');
    mockRect(shredEl, 1080, 480, 90, 28);

    // 4a. 拖未签草稿 init-req 进销毁槽 -> 直接销毁
    const reqStub = screen.getByTestId('slip-stub-init-req');
    fireEvent.pointerDown(reqStub, { button: 0, clientX: 980, clientY: 220 });
    fireEvent.pointerMove(window, { clientX: 1120, clientY: 492 });
    expect(shredEl.className).toContain('shred-hot');
    fireEvent.pointerUp(window, { clientX: 1120, clientY: 492 });
    expect(screen.queryByTestId('slip-stub-init-req')).toBeNull();

    // 4b. 签发 init-pass 后拖进销毁槽 -> 弹出二次确认
    fireEvent.click(screen.getByTestId('slip-stub-init-pass'));
    fireEvent.click(screen.getByTestId('desk-slip-sign-init-pass'));
    const deskPass = screen.getByTestId('desk-slip-init-pass');

    fireEvent.pointerDown(deskPass, { button: 0, clientX: 520, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 1110, clientY: 492 });
    fireEvent.pointerUp(window, { clientX: 1110, clientY: 492 });

    expect(screen.getByTestId('shred-confirm-popover')).toBeTruthy();
    fireEvent.click(screen.getByTestId('shred-confirm-no'));
    expect(screen.queryByTestId('shred-confirm-popover')).toBeNull();
    expect(screen.getByTestId('desk-slip-init-pass')).toBeTruthy();

    // 再次拖入并点确认销毁
    fireEvent.pointerDown(screen.getByTestId('desk-slip-init-pass'), { button: 0, clientX: 520, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 1110, clientY: 492 });
    fireEvent.pointerUp(window, { clientX: 1110, clientY: 492 });
    fireEvent.click(screen.getByTestId('shred-confirm-yes'));
    expect(screen.queryByTestId('desk-slip-init-pass')).toBeNull();
    expect(screen.queryByTestId('slip-stub-init-pass')).toBeNull();
  });

  it('5) 已删除 O1.P1.TEAR_PAD + 单据直拖盖章钱包与私物拖出至 Z2 并半开 F1', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });

    // 5a. O1.P1.TEAR_PAD 通用撕纸本已彻底删除
    expect(screen.queryByTestId('p1-tear-quick-pad')).toBeNull();

    // 5b. 摊开单据并直接拖到闭合态的 O1A 钱包盖上 -> 直接存入钱包
    fireEvent.click(screen.getByTestId('slip-stub-init-pass'));
    const deskPass = screen.getByTestId('desk-slip-init-pass');
    const walletToggle = screen.getByTestId('o1a-wallet-toggle');
    mockRect(walletToggle, 950, 48, 280, 44);
    fireEvent.pointerDown(deskPass, { button: 0, clientX: 290, clientY: 160 });
    fireEvent.pointerMove(window, { clientX: 1020, clientY: 66 });
    fireEvent.pointerUp(window, { clientX: 1020, clientY: 66 });
    expect(screen.queryByTestId('desk-slip-init-pass')).toBeNull();
    expect(screen.getByTestId('o1a-wallet-count').textContent).toContain('4 张');

    // 5c. 展开 O1A 钱包，将旧银怀表拖往 Z2 工作台 -> 自动滑开 F1 至半幅并落入 Z2
    fireEvent.click(walletToggle);
    const z2Canvas = screen.getByTestId('f1-z2-canvas');
    mockRect(z2Canvas, 200, 400, 680, 260);
    const watchChip = screen.getByTestId('o1a-misc-wallet-item-watch');
    fireEvent.pointerDown(watchChip, { button: 0, clientX: 720, clientY: 310 });
    fireEvent.pointerMove(window, { clientX: 420, clientY: 460 });
    expect(screen.getByTestId('o1a-misc-drag-ghost')).toBeTruthy();
    fireEvent.pointerUp(window, { clientX: 420, clientY: 460 });
    expect(screen.getByTestId('f1-bench-item-wallet-item-watch')).toBeTruthy();
    expect(screen.getByTestId('f1-wood-shutter').getAttribute('data-shutter-open-ratio')).toBe('0.55');
  });
});
