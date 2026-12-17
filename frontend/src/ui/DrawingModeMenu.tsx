// GenTactix V2 frontend · M 族 CAD 点/线/面模式快捷菜单（M.MENU，选中任意笔后按 Shift+A 呼出）

import React from 'react';
import {
  CAD_DRAW_MODE_META,
  CAD_MODE_MENU_GROUPS,
  PEN_COLOR_META,
  type CadDrawMode,
  type PenColor,
} from '../store/tacticalPlanStore';
import { UiTag } from './UiTag';

export interface DrawingModeMenuProps {
  open: boolean;
  anchorPx: { x: number; y: number };
  activeMode: CadDrawMode;
  penColor: PenColor;
  dashGap: number;
  onSelectMode: (mode: CadDrawMode) => void;
  onClose: () => void;
}

export const DrawingModeMenu: React.FC<DrawingModeMenuProps> = ({
  open,
  anchorPx,
  activeMode,
  penColor,
  dashGap,
  onSelectMode,
  onClose,
}) => {
  if (!open) return null;

  const vw = typeof window !== 'undefined' && window.innerWidth > 380 ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' && window.innerHeight > 300 ? window.innerHeight : 720;
  const left = Math.max(216, Math.min(vw - 320, Math.round(anchorPx.x)));
  const top = Math.max(60, Math.min(vh - 280, Math.round(anchorPx.y)));
  const penMeta = PEN_COLOR_META[penColor];

  return (
    <div
      className="cad-mode-menu"
      data-testid="cad-mode-menu"
      data-ui-id="M.MENU"
      role="menu"
      aria-label="CAD 点线面绘图模式菜单"
      style={{ left: `${left}px`, top: `${top}px` }}
      onPointerDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <header className="cad-mode-menu-hdr">
        <span className="cad-mode-menu-title">
          <UiTag id="M.MENU" />
          <span
            className="cad-menu-pen-dot"
            style={{
              backgroundColor: penMeta.stroke,
              borderColor: penColor === 'white' ? '#3a3228' : penMeta.stroke,
            }}
          />
          <strong>绘图模式 · {penMeta.label}</strong>
        </span>
        <span className="cad-mode-menu-dash">
          {dashGap === 0 ? '实线' : `虚线 ${dashGap}`}
        </span>
      </header>

      <div className="cad-mode-menu-groups">
        {CAD_MODE_MENU_GROUPS.map((group) => (
          <section
            key={group.category}
            className="cad-mode-group"
            data-testid={`cad-group-${group.category}`}
          >
            <div className="cad-mode-group-hdr">{group.label}</div>
            <div className="cad-mode-group-list">
              {group.modes.map((mode) => {
                const meta = CAD_DRAW_MODE_META[mode];
                const isActive = activeMode === mode;
                return (
                  <button
                    key={mode}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    className={`cad-mode-item ${isActive ? 'active' : ''}`}
                    data-testid={`cad-mode-${mode}`}
                    data-cad-mode={mode}
                    onClick={() => onSelectMode(mode)}
                  >
                    <span className="cad-mode-item-name">{meta.label}</span>
                    <span className="cad-mode-item-hint">{meta.hint}</span>
                  </button>
                );
              })}
            </div>
          </section>
        ))}
      </div>

      <footer className="cad-mode-menu-foot">
        <span>Shift+A 开关 · Ctrl+滚轮调虚线 · Esc 取消</span>
      </footer>
    </div>
  );
};
