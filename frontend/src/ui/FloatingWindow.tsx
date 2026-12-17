import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import type { ManagedWindowId, WindowState } from '../store/windowStore';
import { UiTag } from './UiTag';

export interface FloatingWindowProps {
  id: ManagedWindowId;
  title?: string;
  sourceFile?: string;
  testId?: string;
  className?: string;
  winState: WindowState;
  onFocus: (id: ManagedWindowId) => void;
  onMove: (id: ManagedWindowId, x: number, y: number) => void;
  onToggleMinimize: (id: ManagedWindowId) => void;
  onOpen?: (id: ManagedWindowId) => void;
  onClose: (id: ManagedWindowId) => void;
  children: React.ReactNode;
}

const canAnimate = (): boolean =>
  typeof window !== 'undefined' && typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent || '');

/**
 * 物理手写板外壳（常态停驻右桌边露边角 + GSAP 顺滑推拉 + 铁夹直接拖移，零网页黑条标题栏）
 */
export const FloatingWindow: React.FC<FloatingWindowProps> = ({
  id,
  title,
  sourceFile,
  testId,
  className,
  winState,
  onFocus,
  onMove,
  onToggleMinimize,
  onOpen,
  onClose,
  children,
}) => {
  const winRef = useRef<HTMLElement | null>(null);
  const pendingClearTransformRef = useRef<boolean>(false);
  const prevOpenRef = useRef<boolean>(winState.open);
  const [edgeHovered, setEdgeHovered] = useState(false);
  const dragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  const isStowed = !winState.open;
  const stowRestX = Math.max(220, winState.width - 36);
  const stowHoverX = Math.max(196, winState.width - 56);

  useLayoutEffect(() => {
    const el = winRef.current;
    if (!el) return;

    if (pendingClearTransformRef.current) {
      pendingClearTransformRef.current = false;
      gsap.set(el, { clearProps: 'x,y,rotation' });
      el.style.zIndex = '';
    }

    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = winState.open;

    if (!winState.open) {
      setEdgeHovered(false);
      if (canAnimate()) {
        if (wasOpen) {
          gsap.fromTo(
            el,
            { x: 0, rotation: 0 },
            { x: stowRestX, rotation: 1.5, duration: 0.22, ease: 'power2.inOut', overwrite: 'auto' },
          );
        } else {
          gsap.set(el, { x: stowRestX, y: 0, rotation: 1.5 });
        }
      }
      return;
    }

    if (canAnimate()) {
      if (!wasOpen) {
        gsap.fromTo(
          el,
          { x: stowRestX, y: 0, rotation: 1.5 },
          { x: 0, y: 0, rotation: 0, duration: 0.26, ease: 'power3.out', overwrite: 'auto', clearProps: 'x,y,rotation' },
        );
      } else {
        gsap.set(el, { x: 0, y: 0, rotation: 0 });
      }
    }
  }, [winState.open, winState.x, winState.y, winState.floating, winState.anchorRight, winState.zIndex, stowRestX]);

  useEffect(() => {
    if (!isStowed || !canAnimate() || !winRef.current) return;
    gsap.to(winRef.current, {
      x: edgeHovered ? stowHoverX : stowRestX,
      rotation: edgeHovered ? 0.45 : 1.5,
      duration: edgeHovered ? 0.14 : 0.18,
      ease: 'power2.out',
      overwrite: 'auto',
    });
  }, [edgeHovered, isStowed, stowHoverX, stowRestX]);

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const el = winRef.current;
      if (!drag || !el) return;
      const vw = typeof window !== 'undefined' && window.innerWidth > 0 ? window.innerWidth : 1280;
      const vh = typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerHeight : 800;
      const rawX = drag.origX + (e.clientX - drag.startClientX);
      const rawY = drag.origY + (e.clientY - drag.startClientY);
      const clampedX = Math.max(0, Math.min(Math.max(0, vw - 140), rawX));
      const clampedY = Math.max(42, Math.min(Math.max(42, vh - 36), rawY));
      drag.lastX = clampedX;
      drag.lastY = clampedY;
      drag.moved = true;
      el.style.zIndex = '65';
      gsap.set(el, {
        x: clampedX - drag.origX,
        y: clampedY - drag.origY,
        rotation: 0,
      });
    };
    const handlePointerUp = () => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (!drag) return;
      const el = winRef.current;
      if (drag.moved) {
        const coordsChanged = drag.lastX !== drag.origX || drag.lastY !== drag.origY || !winState.floating;
        if (coordsChanged) {
          pendingClearTransformRef.current = true;
          onMove(id, drag.lastX, drag.lastY);
        } else if (el) {
          gsap.set(el, { clearProps: 'x,y,rotation' });
          el.style.zIndex = '';
        }
        onFocus(id);
      } else {
        if (el) el.style.zIndex = '';
        onFocus(id);
      }
    };
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [id, onFocus, onMove, winState.floating]);

  const resolvedTitle = title ?? winState.title;
  const resolvedSource = sourceFile ?? winState.sourceFile;

  const placedStyle: React.CSSProperties = isStowed
    ? {
        position: 'fixed',
        zIndex: 25,
        width: winState.width,
        right: 12,
        top: Math.max(158, winState.y),
      }
    : winState.anchorRight || !winState.floating
      ? {
          position: 'fixed',
          zIndex: winState.zIndex,
          width: winState.width,
          right: 12,
          top: Math.max(158, winState.y),
        }
      : {
          position: 'fixed',
          zIndex: winState.zIndex,
          width: winState.width,
          left: winState.x,
          top: winState.y,
        };

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (isStowed) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.floating-win-actions')) return;
    e.stopPropagation();

    const el = winRef.current;
    let origX = winState.x;
    let origY = winState.y;
    if (el) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        origX = rect.left;
        origY = rect.top;
      }
    }
    dragRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX,
      origY,
      lastX: origX,
      lastY: origY,
      moved: false,
    };
    (e.currentTarget as HTMLElement & { setPointerCapture?: (pid: number) => void }).setPointerCapture?.(
      e.pointerId,
    );
  };

  return (
    <section
      ref={winRef}
      className={`floating-window o1-physical-shell ${isStowed ? 'o1-stowed' : 'o1-open'} ${
        winState.floating ? 'floating-detached' : 'floating-docked'
      } ${winState.minimized ? 'floating-window-min' : ''} ${className ?? ''}`}
      style={placedStyle}
      data-ui-id={id}
      data-testid={testId}
      data-window-id={id}
      data-o1-state={isStowed ? 'stowed' : 'open'}
      data-window-minimized={winState.minimized ? 'true' : 'false'}
      onPointerDown={() => {
        if (!isStowed) onFocus(id);
      }}
      onMouseEnter={() => {
        if (isStowed) setEdgeHovered(true);
      }}
      onMouseLeave={() => {
        if (isStowed) setEdgeHovered(false);
      }}
    >
      {/* 透明铁夹拖拽手柄（无黑条网页标题栏，按住上方金属弹簧夹即可拖移） */}
      {!isStowed && (
        <>
          <header
            className="o1-clamp-grip-bar"
            data-testid={`win-drag-${id}`}
            onPointerDown={handleHeaderPointerDown}
            onDoubleClick={() => onToggleMinimize(id)}
            title={`按住铁夹拖移 · 双击折起（${resolvedTitle} / ${resolvedSource}）`}
          >
            <span className="o1-clamp-tag">
              <UiTag id={id} kind="win" source={resolvedSource} />
            </span>
          </header>
          <div className="floating-win-actions o1-brass-edge-ops">
            <button
              type="button"
              className="o1-edge-tab-btn"
              data-ui-id={`${id}.btn_min`}
              data-testid={`win-min-${id}`}
              title={winState.minimized ? '摊开纸页' : '折合板面'}
              onClick={() => onToggleMinimize(id)}
            >
              <UiTag id={`${id}.btn_min`} kind="ctl" />
              {winState.minimized ? '展' : '折'}
            </button>
            <button
              type="button"
              className="o1-edge-tab-btn stow"
              data-ui-id={`${id}.btn_close`}
              data-testid={`win-close-${id}`}
              title="推回右侧桌边 [A]"
              onClick={() => onClose(id)}
            >
              <UiTag id={`${id}.btn_close`} kind="ctl" />
              收
            </button>
          </div>
        </>
      )}

      {isStowed && (
        <button
          type="button"
          className="o1-stowed-edge-hit"
          data-testid="clipboard-edge-anchor"
          data-ui-id="O1.ANCHOR"
          aria-label="拉出野战手写板 [A]"
          title="拉出野战手写板 [A]"
          onClick={(e) => {
            e.stopPropagation();
            onOpen?.(id);
          }}
        >
          <UiTag id="O1.ANCHOR" />
          <span className="o1-stowed-edge-mark">板</span>
        </button>
      )}

      {!winState.minimized ? <div className="floating-win-body">{children}</div> : null}
    </section>
  );
};
