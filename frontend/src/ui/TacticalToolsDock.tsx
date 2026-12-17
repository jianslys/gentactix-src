// GenTactix V2 frontend · 战术地图 M 族工具（纯净 M1 五色笔 / M3 橡皮 / 常驻复古画图说明 M.GUIDE）+ P1 单位名牌栏

import React, { useEffect, useRef } from 'react';
import gsap from 'gsap';
import type { UnitState } from '../engine/types';
import {
  CAD_DRAW_MODE_META,
  PEN_COLOR_META,
  type CadDrawMode,
  type PenColor,
  type TacticalToolMode,
} from '../store/tacticalPlanStore';
import { uiAssetUrl, useUiSkin } from '../store/uiSkinStore';
import { UiTag } from './UiTag';

export interface TacticalToolsDockProps {
  penColor: PenColor;
  toolMode: TacticalToolMode;
  cadDrawMode: CadDrawMode;
  dashGap: number;
  selectedUnitId: number | null;
  units: UnitState[];
  sectorSpreadDeg: number;
  onSelectColor: (c: PenColor) => void;
  onToggleEraser: () => void;
  onSelectUnitPlaque: (unitId: number | null) => void;
  onDropUnitPlaque: (unitId: number, clientX: number, clientY: number) => void;
}

const PEN_ORDER: PenColor[] = ['red', 'blue', 'yellow', 'black', 'white'];

export const TacticalToolsDock: React.FC<TacticalToolsDockProps> = ({
  penColor,
  toolMode,
  cadDrawMode,
  dashGap,
  selectedUnitId,
  units,
  sectorSpreadDeg,
  onSelectColor,
  onToggleEraser,
  onSelectUnitPlaque,
  onDropUnitPlaque,
}) => {
  const [uiSkin] = useUiSkin();
  const dockRef = useRef<HTMLElement | null>(null);
  const penTrayRef = useRef<HTMLElement | null>(null);
  const plaqueGhostRef = useRef<HTMLDivElement | null>(null);
  const plaqueDragRef = useRef<{
    unitId: number;
    label: string;
    sx: number;
    sy: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const onMove = (ev: PointerEvent) => {
      const pDrag = plaqueDragRef.current;
      if (!pDrag) return;
      const moved = pDrag.moved || Math.hypot(ev.clientX - pDrag.sx, ev.clientY - pDrag.sy) >= 6;
      if (moved) {
        pDrag.moved = true;
        const ghost = plaqueGhostRef.current;
        if (ghost) {
          ghost.textContent = `贴名牌：${pDrag.label}`;
          ghost.style.visibility = 'visible';
          gsap.set(ghost, { x: ev.clientX + 10, y: ev.clientY + 10 });
        }
      }
    };

    const onUp = (ev: PointerEvent) => {
      const pDrag = plaqueDragRef.current;
      if (!pDrag) return;
      plaqueDragRef.current = null;
      if (plaqueGhostRef.current) {
        plaqueGhostRef.current.style.visibility = 'hidden';
      }
      if (pDrag.moved) {
        onDropUnitPlaque(pDrag.unitId, ev.clientX, ev.clientY);
      } else {
        onSelectUnitPlaque(selectedUnitId === pDrag.unitId ? null : pDrag.unitId);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [onDropUnitPlaque, onSelectUnitPlaque, selectedUnitId]);

  const friendlyUnits = units.filter((u) => u.team === 'red');
  const penMeta = PEN_COLOR_META[penColor];
  const modeMeta = CAD_DRAW_MODE_META[cadDrawMode];
  const activeToolText =
    toolMode === 'none'
      ? '平移查看'
      : toolMode === 'eraser'
        ? '橡皮'
        : penMeta.label;

  return (
    <>
      <aside ref={dockRef} className="tactical-left-desk" data-testid="tactical-tools-dock" data-ui-id="M.DOCK">
        <section ref={penTrayRef} className="placeholder-white-box m1-pen-tray" data-testid="m1-pen-tray" data-ui-id="M1">
          <div className="tactical-box-hdr">
            <UiTag id="M1" kind="win" /> 五色战术笔
          </div>
          <div className="m1-pen-list">
            {PEN_ORDER.map((c, idx) => {
              const meta = PEN_COLOR_META[c];
              const active = toolMode === 'draw' && penColor === c;
              return (
                <button
                  key={c}
                  type="button"
                  className={`m1-pen-btn pen-color-${c} ${active ? 'active' : ''}`}
                  data-testid={`pen-color-${c}`}
                  data-ui-id={meta.id}
                  aria-label={`${meta.label} [${idx + 1}]`}
                  aria-pressed={active}
                  onClick={() => onSelectColor(c)}
                >
                  <img
                    className="m1-pencil-sprite"
                    src={uiAssetUrl(uiSkin, `m1_pencil_${c}.png`)}
                    alt=""
                    aria-hidden="true"
                  />
                </button>
              );
            })}
          </div>
        </section>

        <button
          type="button"
          className={`placeholder-white-box m3-eraser-btn ${toolMode === 'eraser' ? 'active' : ''}`}
          data-testid="m3-eraser-btn"
          data-ui-id="M3"
          aria-pressed={toolMode === 'eraser'}
          onClick={onToggleEraser}
        >
          <UiTag id="M3" kind="win" />
          <span>橡皮</span>
        </button>

        <section className="placeholder-white-box p1-plaque-rack" data-testid="p1-plaque-rack" data-ui-id="P1">
          <div className="tactical-box-hdr">
            <UiTag id="P1" kind="win" /> 单位名牌
          </div>
          <div className="p1-plaque-list">
            {friendlyUnits.map((u) => {
              const active = selectedUnitId === u.id;
              const tagId = `P1.U.${u.id}`;
              return (
                <div
                  key={u.id}
                  role="button"
                  tabIndex={0}
                  className={`placeholder-white-box p1-unit-plaque ${active ? 'active' : ''}`}
                  data-testid={`unit-plaque-${u.id}`}
                  data-ui-id={tagId}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.stopPropagation();
                    plaqueDragRef.current = {
                      unitId: u.id,
                      label: u.name,
                      sx: e.clientX,
                      sy: e.clientY,
                      moved: false,
                    };
                  }}
                  title="轻点选中（先点名牌再画图）· 按住拖到已有草稿上盖番号"
                >
                  <UiTag id={tagId} />
                  <strong>{u.name}</strong>
                  <span className="p1-plaque-role">{u.name.includes('排部') ? '排部' : '班组'}</span>
                </div>
              );
            })}
          </div>
        </section>
      </aside>

      {/* M.GUIDE：常驻复古「画图说明」卡片（替代旧 M2 赛璐珞标图尺） */}
      <section
        className="m-drawing-guide"
        data-testid="m-drawing-guide"
        data-ui-id="M.GUIDE"
        data-tool-mode={toolMode}
        data-cad-mode={cadDrawMode}
        data-dash-gap={String(dashGap)}
        data-sector-deg={String(sectorSpreadDeg)}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="m-guide-hdr">
          <UiTag id="M.GUIDE" />
          <strong>画图说明</strong>
          <span className="m-guide-state" data-testid="m-guide-tool">
            {toolMode === 'draw' && (
              <span
                className="m-guide-swatch"
                style={{
                  backgroundColor: penMeta.stroke,
                  borderColor: penColor === 'white' ? '#3a3228' : penMeta.stroke,
                }}
              />
            )}
            {activeToolText}
          </span>
        </div>

        <div className="m-guide-metrics">
          <span className="m-guide-chip" data-testid="m-guide-mode">
            模式：{modeMeta.label}
          </span>
          <span className="m-guide-chip" data-testid="m-guide-dash">
            线型：{dashGap === 0 ? '实线 (0)' : `虚线 ${dashGap}`}
          </span>
          <span className="m-guide-chip" data-testid="m-guide-sector">
            扇角：{sectorSpreadDeg}°
          </span>
        </div>

        <div className="m-guide-cheatsheet">
          <span>[1~5]选笔</span>
          <span>[Shift+A]点/线/面</span>
          <span>[F]转指挥图例</span>
          <span>[拖名牌]挂部队</span>
          <span>[Ctrl+滚轮]虚线</span>
          <span>[滚轮]扇角</span>
          <span>[右键]取消/菜单</span>
          <span>[Shift+右键]闭合多边形</span>
          <span>[E]橡皮</span>
          <span>[V]平移</span>
          <span>[Esc]退回</span>
        </div>
      </section>

      {/* 方案一名牌拖拽幽灵跟随件（始终挂载并隐藏，拖拽时由 GSAP 直接驱动位移） */}
      <div
        ref={plaqueGhostRef}
        className="placeholder-white-box p1-drag-ghost"
        style={{ left: 0, top: 0, visibility: 'hidden', pointerEvents: 'none' }}
      />
    </>
  );
};
