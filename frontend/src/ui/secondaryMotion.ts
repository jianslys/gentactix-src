// GenTactix V2 frontend · 四族“父动子颠”物理惯性跟随引擎 (GSAP Secondary Motion)
// 原则：大件保持干脆沉重，大件加速/急停/落位瞬间由 GSAP 对子配件施加极轻量一次性 transform 微颠，
// 跑完即止（0 常驻帧消耗）、不触碰外层拖拽定位坐标、不触碰 data-shutter-* 状态属性。

import gsap from 'gsap';

function canAnimate(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return !/jsdom/i.test(navigator.userAgent || '');
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 拖拽 F1 / A1 卷帘时，根据实时垂直速度 vy 给架内散件施加极轻跟速惯性滞后 */
export function applyShutterDragLag(boardEl: HTMLElement | null, vyPx: number): void {
  if (!boardEl || !canAnimate()) return;
  const lagY = clamp(vyPx * 0.12, -3, 3);
  const targets = boardEl.querySelectorAll<HTMLElement>(
    '.f1-z1-booklet, .f1-z3-slot, .a1-ledger-tab, .a1-ledger-card',
  );
  if (targets.length === 0) return;
  gsap.to(targets, {
    y: lagY,
    duration: 0.06,
    ease: 'power1.out',
    overwrite: 'auto',
  });
}

/**
 * F1 木卷帘滑动同步惯性跟随：
 * 严格嵌入卷帘自身的 150ms 行程内部（绝不在卷帘停稳后补抖）——
 * 起步瞬间因惯性略微滞后于移动方向，随卷帘减速同步归零落位。
 */
export function pulseF1Accessories(boardEl: HTMLElement | null, direction: -1 | 1): void {
  if (!boardEl || !canAnimate()) return;
  const lagDir = -direction;

  const booklets = boardEl.querySelectorAll<HTMLElement>('.f1-z1-booklet');
  if (booklets.length > 0) {
    gsap.killTweensOf(booklets);
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(booklets, {
        y: lagDir * 2.5,
        duration: 0.05,
        stagger: 0.008,
        ease: 'power1.out',
      })
      .to(booklets, {
        y: 0,
        duration: 0.095,
        stagger: 0.008,
        ease: 'power2.out',
        clearProps: 'y',
      });
  }

  const z3Slots = boardEl.querySelectorAll<HTMLElement>('.f1-z3-slot');
  if (z3Slots.length > 0) {
    gsap.killTweensOf(z3Slots);
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(z3Slots, {
        y: lagDir * 2.2,
        duration: 0.05,
        stagger: 0.007,
        ease: 'power1.out',
      })
      .to(z3Slots, {
        y: 0,
        duration: 0.095,
        stagger: 0.007,
        ease: 'power2.out',
        clearProps: 'y',
      });
  }

  const benchCards = boardEl.querySelectorAll<HTMLElement>('.f1-bench-card:not(.dragging) > header');
  if (benchCards.length > 0) {
    gsap.killTweensOf(benchCards);
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(benchCards, { y: lagDir * 1.5, duration: 0.05, ease: 'power1.out' })
      .to(benchCards, { y: 0, duration: 0.09, ease: 'power2.out', clearProps: 'y' });
  }
}

/** A1 波次协同大表滑动同步惯性跟随（嵌入 140ms 行程内，与卷帘同步收住） */
export function pulseA1Accessories(boardEl: HTMLElement | null, direction: -1 | 1): void {
  if (!boardEl || !canAnimate()) return;
  const lagDir = -direction;

  const tabs = boardEl.querySelectorAll<HTMLElement>('.a1-ledger-tab');
  if (tabs.length > 0) {
    gsap.killTweensOf(tabs);
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(tabs, { y: lagDir * 2, duration: 0.045, stagger: 0.008, ease: 'power1.out' })
      .to(tabs, { y: 0, duration: 0.09, stagger: 0.008, ease: 'power2.out', clearProps: 'y' });
  }

  const cards = boardEl.querySelectorAll<HTMLElement>('.a1-ledger-card');
  if (cards.length > 0) {
    gsap.killTweensOf(cards);
    gsap
      .timeline({ defaults: { overwrite: 'auto' } })
      .to(cards, { y: lagDir * 1.8, duration: 0.045, stagger: 0.006, ease: 'power1.out' })
      .to(cards, { y: 0, duration: 0.09, stagger: 0.006, ease: 'power2.out', clearProps: 'y' });
  }
}

/** 签字/签发落笔瞬间的干脆按压反馈（90ms，无晃动旋转） */
export function pulseStampConfirm(el: HTMLElement | null): void {
  if (!el || !canAnimate()) return;
  gsap.fromTo(
    el,
    { scale: 1.04 },
    { scale: 1, duration: 0.09, ease: 'power2.out', clearProps: 'scale' },
  );
}
