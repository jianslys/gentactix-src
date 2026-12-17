// GenTactix V2 frontend · A1 波次协同大表底边 GSAP 拉手控制器（体验 1:1 对齐 F1 木卷帘）
// 1. 无级拖拽全程走 Ref + gsap.set(y)，零 React 重渲染；
// 2. 松手平滑三档吸附（0 收底 / 0.5 半幅 / 1 贴齐 W1 下沿）；
// 3. 单击拉手直接切换 收起(0) <-> 全开(1)；跨 M 键视图切换记忆开合比例。

import { useEffect, useLayoutEffect, useRef } from 'react';
import type React from 'react';
import gsap from 'gsap';
import { applyShutterDragLag, pulseA1Accessories } from './secondaryMotion';

export const A1_HANDLE_HEIGHT_PX = 34;
export const A1_DEFAULT_W1_HEIGHT_PX = 53;

function measureTopBoundPx(): number {
  if (typeof document === 'undefined') return A1_DEFAULT_W1_HEIGHT_PX;
  const w1 = document.querySelector<HTMLElement>('[data-testid="top-control-bar"]');
  if (w1) {
    const bottom = Math.round(w1.getBoundingClientRect().bottom);
    if (bottom > 0) return bottom;
  }
  return A1_DEFAULT_W1_HEIGHT_PX;
}

function measureViewportHeightPx(): number {
  if (typeof window === 'undefined') return 720;
  return window.innerHeight > 0 ? window.innerHeight : 720;
}

export function useA1Shutter(savedOpenRatioRef?: React.MutableRefObject<number>) {
  const clipRef = useRef<HTMLDivElement | null>(null);
  const boardRef = useRef<HTMLElement | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);
  const hintRef = useRef<HTMLSpanElement | null>(null);

  const metricsRef = useRef<{ topBoundPx: number; boardHeightPx: number; maxY: number }>({
    topBoundPx: A1_DEFAULT_W1_HEIGHT_PX,
    boardHeightPx: 720 - A1_DEFAULT_W1_HEIGHT_PX,
    maxY: 720 - A1_DEFAULT_W1_HEIGHT_PX - A1_HANDLE_HEIGHT_PX,
  });

  const currentYRef = useRef<number>(metricsRef.current.maxY);
  const dragRef = useRef<{ startClientY: number; lastClientY: number; startY: number; moved: boolean } | null>(null);
  const ignoreNextClickRef = useRef<boolean>(false);

  const writeRatioAttrs = (y: number, maxY: number, ratio: number) => {
    const roundedY = Math.round(y);
    const board = boardRef.current;
    if (board) {
      board.setAttribute('data-shutter-y', String(roundedY));
      board.setAttribute('data-shutter-max-y', String(maxY));
      board.setAttribute('data-shutter-open-ratio', String(Number(ratio.toFixed(4))));
      board.setAttribute('data-open', ratio > 0 ? 'true' : 'false');
    }
    if (handleRef.current) {
      handleRef.current.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
    }
    if (hintRef.current) {
      hintRef.current.textContent = ratio >= 0.5 ? '▼' : '▲';
    }
  };

  const applyShutterY = (rawY: number, exactRatio?: number) => {
    const { maxY } = metricsRef.current;
    const clampedY = Math.max(0, Math.min(maxY, Math.round(rawY)));
    currentYRef.current = clampedY;
    const ratio =
      exactRatio !== undefined
        ? Math.max(0, Math.min(1, Number(exactRatio.toFixed(4))))
        : maxY > 0
          ? Number(((maxY - clampedY) / maxY).toFixed(4))
          : 0;
    if (savedOpenRatioRef) savedOpenRatioRef.current = ratio;
    const board = boardRef.current;
    if (board) gsap.set(board, { y: clampedY });
    writeRatioAttrs(clampedY, maxY, ratio);
  };

  const animateShutterToRatio = (rawRatio: number) => {
    const { maxY } = metricsRef.current;
    const ratio = Math.max(0, Math.min(1, rawRatio));
    const targetY = Math.round(maxY * (1 - ratio));
    const dir: -1 | 1 = targetY < currentYRef.current ? -1 : 1;
    currentYRef.current = targetY;
    if (savedOpenRatioRef) savedOpenRatioRef.current = ratio;
    writeRatioAttrs(targetY, maxY, ratio);
    const board = boardRef.current;
    if (board) {
      gsap.to(board, {
        y: targetY,
        duration: 0.14,
        ease: 'power3.out',
        overwrite: 'auto',
      });
      pulseA1Accessories(board, dir);
    }
  };

  const toggleOpen = () => {
    const { maxY } = metricsRef.current;
    const curRatio = maxY > 0 ? (maxY - currentYRef.current) / maxY : 0;
    animateShutterToRatio(curRatio < 0.5 ? 1 : 0);
  };

  const syncLayoutBounds = (preserveRatio: boolean) => {
    const topBoundPx = measureTopBoundPx();
    const vh = measureViewportHeightPx();
    const boardHeightPx = Math.max(A1_HANDLE_HEIGHT_PX, vh - topBoundPx);
    const maxY = Math.max(0, boardHeightPx - A1_HANDLE_HEIGHT_PX);

    const prevMaxY = metricsRef.current.maxY;
    const prevRatio =
      preserveRatio && prevMaxY > 0
        ? Math.max(0, Math.min(1, (prevMaxY - currentYRef.current) / prevMaxY))
        : (savedOpenRatioRef?.current ?? 0);

    metricsRef.current = { topBoundPx, boardHeightPx, maxY };

    if (clipRef.current) {
      clipRef.current.style.top = `${topBoundPx}px`;
    }
    applyShutterY(maxY * (1 - prevRatio), prevRatio);
  };

  useLayoutEffect(() => {
    syncLayoutBounds(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onResize = () => syncLayoutBounds(true);

    const onPointerMove = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const dy = ev.clientY - drag.startClientY;
      const stepVy = ev.clientY - drag.lastClientY;
      drag.lastClientY = ev.clientY;
      if (!drag.moved && Math.abs(dy) >= 6) drag.moved = true;
      if (drag.moved) {
        applyShutterY(drag.startY + dy);
        applyShutterDragLag(boardRef.current, -stepVy);
      }
    };

    const onPointerUp = () => {
      const drag = dragRef.current;
      if (!drag) return;
      dragRef.current = null;
      boardRef.current?.classList.remove('dragging');
      const { maxY } = metricsRef.current;
      const curRatio = maxY > 0 ? (maxY - currentYRef.current) / maxY : 0;
      if (!drag.moved) {
        animateShutterToRatio(curRatio < 0.5 ? 1 : 0);
        return;
      }
      const snapped = curRatio < 0.25 ? 0 : curRatio < 0.75 ? 0.5 : 1;
      animateShutterToRatio(snapped);
    };

    window.addEventListener('resize', onResize);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    ignoreNextClickRef.current = true;
    if (boardRef.current) gsap.killTweensOf(boardRef.current);
    dragRef.current = {
      startClientY: e.clientY,
      lastClientY: e.clientY,
      startY: currentYRef.current,
      moved: false,
    };
    boardRef.current?.classList.add('dragging');
  };

  const handleClick = () => {
    if (ignoreNextClickRef.current) {
      ignoreNextClickRef.current = false;
      return;
    }
    toggleOpen();
  };

  return {
    clipRef,
    boardRef,
    handleRef,
    hintRef,
    handlePointerDown,
    handleClick,
  };
}
