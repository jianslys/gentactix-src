// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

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

function makeDataTransfer() {
  const store: Record<string, string> = {};
  return {
    effectAllowed: 'move',
    setData: (k: string, v: string) => {
      store[k] = v;
    },
    getData: (k: string) => store[k] ?? '',
  };
}

function dragAndDrop(source: HTMLElement, target: HTMLElement, payloadOverride?: string): void {
  const dt = makeDataTransfer();
  if (payloadOverride !== undefined) {
    dt.setData('text/plain', payloadOverride);
  }
  fireEvent.dragStart(source, { dataTransfer: dt });
  fireEvent.dragOver(target, { dataTransfer: dt });
  fireEvent.drop(target, { dataTransfer: dt });
  fireEvent.dragEnd(source, { dataTransfer: dt });
}

describe('Phase 4 · A 族 A1 波次协同大表（仅收地图指令 / GSAP F1 对齐拉手 / 复古顶部页签 / 零 select 拖拽优先）', () => {
  it('1) A1 底边 GSAP 拉手体验对齐 F1：避让右驻 O1、单击 0/1 切换、拖拽三档吸附 0/0.5/1、跨 M 切换记忆开合', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const clip = screen.getByTestId('a1-shutter-clip');
    const book = screen.getByTestId('a1-wave-book');
    const handle = screen.getByTestId('a1-bottom-handle');

    expect(clip.style.top).toBe('53px');
    expect(book.getAttribute('data-shutter-open-ratio')).toBe('0');
    expect(book.getAttribute('data-open')).toBe('false');
    expect(clip.getAttribute('data-avoid-o1')).toBe('false');

    // 按 A 打开 O1 -> A1 自动避让右侧 O1 栏位；再按 A 关闭恢复
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(clip.getAttribute('data-avoid-o1')).toBe('true');
    expect(clip.className).toContain('avoid-o1');
    fireEvent.keyDown(window, { code: 'KeyA', key: 'a' });
    expect(clip.getAttribute('data-avoid-o1')).toBe('false');

    // 单击拉手切换 0 -> 1 -> 0
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerUp(window, { clientY: 700 });
    expect(book.getAttribute('data-shutter-open-ratio')).toBe('1');
    expect(book.getAttribute('data-open')).toBe('true');

    fireEvent.pointerDown(handle, { button: 0, clientY: 60 });
    fireEvent.pointerUp(window, { clientY: 60 });
    expect(book.getAttribute('data-shutter-open-ratio')).toBe('0');
    expect(book.getAttribute('data-open')).toBe('false');

    // 拖拽小幅 (< 0.25) 回吸 0；中幅 ([0.25, 0.75)) 吸附 0.5
    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerMove(window, { clientY: 640 });
    fireEvent.pointerUp(window, { clientY: 640 });
    expect(book.getAttribute('data-shutter-open-ratio')).toBe('0');

    fireEvent.pointerDown(handle, { button: 0, clientY: 700 });
    fireEvent.pointerMove(window, { clientY: 360 });
    fireEvent.pointerUp(window, { clientY: 360 });
    expect(book.getAttribute('data-shutter-open-ratio')).toBe('0.5');

    // 切回 field 再切回 tactical -> 记忆先前 0.5 开合比例
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.queryByTestId('a1-wave-book')).toBeNull();
    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    expect(screen.getByTestId('a1-wave-book').getAttribute('data-shutter-open-ratio')).toBe('0.5');
  });

  it('2) 严格仅收地图转正指挥指令：未转正铅笔草稿与 O1/F1 业务文书绝不进入 A1，且支持 P1 拖名牌挂入轨开头', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    mockStageRect(stage);

    const book = screen.getByTestId('a1-wave-book');
    expect(book.getAttribute('data-a1-scope')).toBe('map-bound-only');

    // 1) 即便先点了名牌，直接画出的红笔点仍是纯净草稿 -> 绝不进 A1
    fireEvent.pointerDown(screen.getByTestId('unit-plaque-2'), { button: 0, clientX: 40, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 40, clientY: 200 });
    fireEvent.keyDown(window, { code: 'Digit1', key: '1' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-point'));
    fireEvent.pointerDown(stage, { button: 0, clientX: 300, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 300, clientY: 260 });

    expect(screen.getByTestId('a1-bottom-handle').textContent).toContain('0 项');
    expect(screen.queryByTestId('pr-clip-pcmd-1-2')).toBeNull();
    // O1/F1 业务文书绝不出现在 A1 中
    expect(screen.queryByTestId('a1-card-init-pass')).toBeNull();
    expect(screen.queryByTestId('a1-card-init-telegraph')).toBeNull();

    // 2) 切平移态点草稿并按 [F] 转正，菜单默认预勾已选 2 号单位 -> 立即进 A1 计为 1 项并出现在 2 号轨开头
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 300, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 300, clientY: 260 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    expect(screen.getByTestId('a1-bottom-handle').textContent).toContain('1 项');
    const track2 = screen.getByTestId('pr-track-2');
    expect(within(track2).getByTestId('pr-clip-pcmd-1-2')).toBeTruthy();
  });

  it('3) 复古账本顶部页签 + 彻底删除 HTML <select> + PR 多轨拖握把至波次页签 + 签发锁死', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('top-control-bar')).toBeTruthy());

    fireEvent.keyDown(window, { code: 'KeyM', key: 'm' });
    const stage = screen.getByTestId('map-stage');
    mockStageRect(stage);

    // 选笔 + 点模式画 2 个点草稿
    fireEvent.keyDown(window, { code: 'Digit2', key: '2' });
    fireEvent.keyDown(window, { code: 'KeyA', key: 'A', shiftKey: true });
    fireEvent.click(screen.getByTestId('cad-mode-point'));
    fireEvent.pointerDown(screen.getByTestId('unit-plaque-2'), { button: 0, clientX: 40, clientY: 200 });
    fireEvent.pointerUp(window, { clientX: 40, clientY: 200 });

    fireEvent.pointerDown(stage, { button: 0, clientX: 340, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 340, clientY: 260 });
    fireEvent.pointerDown(stage, { button: 0, clientX: 460, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 460, clientY: 260 });

    // 平移态逐个点选按 [F] 转正入表
    fireEvent.keyDown(window, { code: 'KeyV', key: 'v' });
    fireEvent.pointerDown(stage, { button: 0, clientX: 340, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 340, clientY: 260 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-move'));

    fireEvent.pointerDown(stage, { button: 0, clientX: 460, clientY: 260 });
    fireEvent.pointerUp(stage, { button: 0, clientX: 460, clientY: 260 });
    fireEvent.keyDown(window, { code: 'KeyF', key: 'f' });
    fireEvent.click(screen.getByTestId('dir-opt-overwatch'));

    // 拉起大表并新建第 2 波次
    fireEvent.click(screen.getByTestId('a1-bottom-handle'));
    fireEvent.click(screen.getByTestId('a1-add-wave'));

    const book = screen.getByTestId('a1-wave-book');
    const tabs = screen.getByTestId('a1-ledger-tabs');
    expect(tabs.getAttribute('data-ledger-tabs')).toBe('top-vintage');
    expect(tabs.getAttribute('role')).toBe('tablist');

    // 严格核验：大表内彻底零 HTML <select>
    expect(book.querySelectorAll('select')).toHaveLength(0);

    // 拖 pcmd-1 的 W1 握把到顶部「第2波次」复古页签跨波次转移
    dragAndDrop(screen.getByTestId('pr-clip-wave-grip-pcmd-1-2'), screen.getByTestId('a1-page-wave-2'));

    // 切到第 1 波次单页确认只剩 pcmd-2，并拖 pcmd-2 到第 2 波次页签
    fireEvent.click(screen.getByTestId('a1-page-wave-1'));
    expect(screen.getByTestId('a1-single-wave-1')).toBeTruthy();
    expect(screen.queryByTestId('pr-clip-pcmd-1-2')).toBeNull();
    expect(screen.getByTestId('pr-clip-pcmd-2-2')).toBeTruthy();
    expect(book.querySelectorAll('select')).toHaveLength(0);
    dragAndDrop(screen.getByTestId('pr-clip-wave-grip-pcmd-2-2'), screen.getByTestId('a1-page-wave-2'));

    // 切到第 2 波次单页 -> 两条指令均已归入第 2 波次，回总表签发后永久锁死
    fireEvent.click(screen.getByTestId('a1-page-wave-2'));
    expect(screen.getByTestId('pr-clip-pcmd-1-2')).toBeTruthy();
    expect(screen.getByTestId('pr-clip-pcmd-2-2')).toBeTruthy();

    fireEvent.click(screen.getByTestId('a1-page-sign'));
    fireEvent.click(screen.getByTestId('a1-sign-btn'));
    expect(screen.getByTestId('pr-clip-pcmd-1-2').getAttribute('data-card-locked')).toBe('true');
    expect(screen.getByTestId('a1-locked-stamp-pcmd-1')).toBeTruthy();
  });
});
