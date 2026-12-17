// GenTactix V2 frontend · L5 G/L 场叠加与有线野战电话缆线渲染辅助（独立小模块，控制 pixiTacticalLayers <= 480 行）

import { Container, Graphics, Text } from 'pixi.js';
import type {
  CableLink,
  GFieldSnapshot,
  LFieldSnapshot,
  LifeChannelKind,
} from '../engine/types';
import { drawDashedPolyline } from './pixiDrawingHelpers';

export type FieldOverlayMode = 'off' | 'g' | 'l';

const LIFE_CHANNEL_COLOR: Record<LifeChannelKind, number> = {
  latrine: 0x854d0e,
  food: 0xd97706,
  sleep: 0x4f46e5,
  medic: 0xdc2626,
  work: 0x4d7c0f,
  sentry: 0x0f766e,
};

export function drawFieldAndCableOverlays(
  g: Graphics,
  labelLayer: Container,
  opts: {
    cableLinks?: CableLink[];
    fieldOverlayMode?: FieldOverlayMode;
    gField?: GFieldSnapshot | null;
    lField?: LFieldSnapshot | null;
    isTactical: boolean;
    invScale: number;
  },
): void {
  const { cableLinks, fieldOverlayMode = 'off', gField, lField, isTactical, invScale: inv } = opts;

  // 1. Active engineer-laid field telephone cables (always visible when friendly/referee)
  if (cableLinks && cableLinks.length > 0) {
    for (const link of cableLinks) {
      if (!link.active) continue;
      const pts = [link.endpointA, link.endpointB];
      drawDashedPolyline(g, pts, 5 * inv, 3 * inv);
      g.stroke({ width: (isTactical ? 2.1 : 1.6) * inv, color: 0x92400e, alpha: 0.9 });
      g.circle(link.endpointA.x, link.endpointA.y, 3.2 * inv).fill({ color: 0xd97706, alpha: 0.92 });
      g.circle(link.endpointB.x, link.endpointB.y, 3.2 * inv).fill({ color: 0xd97706, alpha: 0.92 });
      if (isTactical) {
        const midX = (link.endpointA.x + link.endpointB.x) * 0.5;
        const midY = (link.endpointA.y + link.endpointB.y) * 0.5;
        const txt = new Text({
          text: `有线 #${link.linkId}`,
          style: {
            fontFamily: '"Huiwen-mincho", "Noto Serif SC", serif',
            fontSize: 9.5,
            fontWeight: 'bold',
            fill: '#78350f',
          },
        });
        txt.anchor.set(0.5, 1.1);
        txt.position.set(midX, midY);
        txt.scale.set(inv);
        labelLayer.addChild(txt);
      }
    }
  }

  // 2. Sparse G-Field overlay (State = tactical cyan, Work = engineering amber)
  if (fieldOverlayMode === 'g' && gField) {
    const cols = Math.max(1, gField.cols);
    const cellW = gField.cell_m || 8;
    for (const [idxStr, cell] of Object.entries(gField.cells ?? {})) {
      const idx = Number(idxStr);
      if (!Number.isFinite(idx)) continue;
      const residual = Math.max(0, cell.g0 - cell.actual_on_site - cell.committed_en_route);
      if (cell.g0 <= 0.01 && residual <= 0.01) continue;
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const col = cell.kind === 'Work' ? 0xd97706 : 0x0284c7;
      const strength = Math.min(1, Math.max(cell.g0, residual) / 4);
      g.rect(c * cellW, r * cellW, cellW, cellW)
        .fill({ color: col, alpha: 0.14 + strength * 0.34 })
        .stroke({ width: 0.9 * inv, color: col, alpha: 0.65 });
    }
  }

  // 3. Bounded 33x33 L-Field (LifeFieldPatch) overlay & camp facility slots
  if (fieldOverlayMode === 'l' && lField) {
    const cellW = lField.cell_m || 8;
    const spanM = 33 * cellW;
    const halfM = spanM * 0.5;
    for (const patch of Object.values(lField.life_fields ?? {})) {
      const cx = patch.center_pos.x;
      const cy = patch.center_pos.y;
      g.rect(cx - halfM, cy - halfM, spanM, spanM)
        .fill({ color: 0x0f766e, alpha: 0.05 })
        .stroke({ width: 1.4 * inv, color: 0x0f766e, alpha: 0.6 });

      for (const slot of Object.values(patch.slots ?? {})) {
        const sx = (slot.cell.c + 0.5) * cellW;
        const sy = (slot.cell.r + 0.5) * cellW;
        const col = LIFE_CHANNEL_COLOR[slot.channel] ?? 0x0f766e;
        const rad = Math.max(2.6, Math.min(5.5, 2.2 + slot.potential * 1.5)) * inv;
        g.circle(sx, sy, rad).fill({ color: col, alpha: 0.72 });
      }

      const txt = new Text({
        text: `L#${patch.l_field_id} (班#${patch.owner_squad_id})`,
        style: {
          fontFamily: '"Huiwen-mincho", "Noto Serif SC", serif',
          fontSize: 9.5,
          fontWeight: 'bold',
          fill: '#115e59',
        },
      });
      txt.anchor.set(0, 1);
      txt.position.set(cx - halfM + 4 * inv, cy - halfM - 2 * inv);
      txt.scale.set(inv);
      labelLayer.addChild(txt);
    }
  }
}
