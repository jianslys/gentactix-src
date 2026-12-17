// GenTactix V2 frontend · M 族 CAD 实时标绘尺规 HUD（准星、米制坐标、距/角/半径虚线、橡皮范围环）

import { Container, Graphics } from 'pixi.js';
import type { Vec2 } from '../engine/types';
import { drawDashedPolyline, hexToPixiColor } from '../render/pixiDrawingHelpers';
import type { TacticalDragPreview } from '../render/tacticalPlanRenderer';
import { appendRoughPixiBadge } from './cadHandInk';
import { PEN_COLOR_META } from './cadTypes';

function drawHudPill(
  labelLayer: Container,
  worldPos: Vec2,
  textStr: string,
  borderHex: number,
  inv: number,
  offsetPx: Vec2 = { x: 14, y: -14 },
): void {
  appendRoughPixiBadge(
    labelLayer,
    { x: worldPos.x + offsetPx.x * inv, y: worldPos.y + offsetPx.y * inv },
    textStr,
    borderHex,
    inv,
    1,
    0xf2e9d2,
    Math.round(worldPos.x * 3 + worldPos.y * 7),
  );
}

function compassDeg(from: Vec2, to: Vec2): number {
  const rad = Math.atan2(to.x - from.x, -(to.y - from.y));
  return Math.round(((rad * 180) / Math.PI + 360) % 360);
}

function drawCrosshair(g: Graphics, p: Vec2, col: number, inv: number): void {
  const r = 7 * inv;
  const gap = 2.5 * inv;
  g.moveTo(p.x - r, p.y).lineTo(p.x - gap, p.y);
  g.moveTo(p.x + gap, p.y).lineTo(p.x + r, p.y);
  g.moveTo(p.x, p.y - r).lineTo(p.x, p.y - gap);
  g.moveTo(p.x, p.y + gap).lineTo(p.x, p.y + r);
  g.stroke({ width: 1.3 * inv, color: col, alpha: 0.9 });
}

/** 在 L6 预览层叠加军用工程尺规读数与实时半径/方位指示 */
export function drawCadCursorAndMetricsHud(
  g: Graphics,
  labelLayer: Container,
  preview: TacticalDragPreview,
  inv: number,
): void {
  const rawHex = hexToPixiColor(PEN_COLOR_META[preview.color].stroke);
  const inkHex = PEN_COLOR_META[preview.color].stroke === '#f4f1e6' ? 0x2c261f : rawHex;
  const cursor = preview.cursorWorld;

  if (preview.toolMode === 'eraser' && cursor) {
    const r = preview.eraserRadiusM ?? 22;
    const steps = 32;
    const ring: Vec2[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      ring.push({ x: cursor.x + Math.cos(a) * r, y: cursor.y + Math.sin(a) * r });
    }
    drawDashedPolyline(g, ring, 4 * inv, 3 * inv);
    g.stroke({ width: 1.5 * inv, color: 0x8c2620, alpha: 0.88 });
    drawCrosshair(g, cursor, 0x8c2620, inv);
    drawHudPill(labelLayer, cursor, '橡皮', 0x8c2620, inv, { x: 16, y: 14 });
    return;
  }

  if (preview.geometry) {
    switch (preview.geometry.kind) {
      case 'line': {
        const { start, end } = preview.geometry;
        const len = Math.round(Math.hypot(end.x - start.x, end.y - start.y));
        const deg = compassDeg(start, end);
        const mid = { x: (start.x + end.x) * 0.5, y: (start.y + end.y) * 0.5 };
        drawHudPill(labelLayer, mid, `${len}m · ${deg}°`, inkHex, inv, { x: 0, y: -16 });
        break;
      }
      case 'circle':
      case 'ellipse': {
        const geo = preview.geometry;
        if (geo.kind === 'circle' && cursor) {
          drawDashedPolyline(g, [geo.center, cursor], 4 * inv, 3 * inv);
          g.stroke({ width: 1.2 * inv, color: inkHex, alpha: 0.78 });
          const mid = { x: (geo.center.x + cursor.x) * 0.5, y: (geo.center.y + cursor.y) * 0.5 };
          drawHudPill(labelLayer, mid, `R=${Math.round(geo.radiusM)}m`, inkHex, inv, { x: 0, y: -14 });
        } else if (geo.kind === 'ellipse') {
          drawHudPill(
            labelLayer,
            geo.center,
            `W=${Math.round(geo.rx * 2)} × H=${Math.round(geo.ry * 2)}m`,
            inkHex,
            inv,
            { x: 0, y: -16 },
          );
        }
        break;
      }
      case 'sector': {
        const geo = preview.geometry;
        if (cursor) {
          drawDashedPolyline(g, [geo.origin, cursor], 4 * inv, 3 * inv);
          g.stroke({ width: 1.2 * inv, color: inkHex, alpha: 0.78 });
        }
        const spread = Math.round((geo.spreadRad * 180) / Math.PI);
        drawHudPill(
          labelLayer,
          cursor ?? geo.origin,
          `R=${Math.round(geo.radiusM)}m · ${spread}°`,
          inkHex,
          inv,
          { x: 16, y: -16 },
        );
        break;
      }
      default:
        break;
    }
  } else if (preview.polygonPoints && preview.polygonPoints.length > 0 && cursor) {
    const pts = preview.polygonPoints;
    const prev = pts[pts.length - 1]!;
    const segLen = Math.round(Math.hypot(cursor.x - prev.x, cursor.y - prev.y));
    drawHudPill(labelLayer, cursor, `${pts.length + 1}点 · +${segLen}m`, inkHex, inv, { x: 16, y: -16 });
  } else if (preview.selectedEllipse) {
    const e = preview.selectedEllipse;
    drawHudPill(
      labelLayer,
      e.center,
      `rx=${Math.round(e.rx)}m · ry=${Math.round(e.ry)}m`,
      0x8c2620,
      inv,
      { x: 0, y: -18 },
    );
  }

  if (preview.toolMode === 'draw' && cursor) {
    drawCrosshair(g, cursor, inkHex, inv);
    if (!preview.geometry && !(preview.polygonPoints && preview.polygonPoints.length > 0)) {
      drawHudPill(
        labelLayer,
        cursor,
        `(${Math.round(cursor.x)}, ${Math.round(cursor.y)})`,
        inkHex,
        inv,
        { x: 24, y: 16 },
      );
    }
  }
}
