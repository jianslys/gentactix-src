// GenTactix V2 frontend · Layer 1 基础地图色彩层（连续地形、有机等高线、印刷树丛、水系与道路）

import type { ParsedTerrainBinary, TerrainModel } from '../../engine/types';
import { getArtImage } from '../../art/assetLoader';
import { THEME_TOKENS } from '../../art/themeTokens';
import {
  drawHaloText,
  scaleM,
  traceOrganicBlob,
  worldToPx,
  type MapViewMode,
  type RenderTransform,
} from './transform';

const terrainBakeCache = new WeakMap<ParsedTerrainBinary, HTMLCanvasElement>();

function getTerrainKindFill(kind: number, elev: number, isTactical: boolean): string | null {
  switch (kind) {
    case 1: // Forest
      return isTactical ? 'rgba(155, 164, 128, 0.30)' : 'rgba(92, 120, 78, 0.38)';
    case 2: // Urban
      return isTactical ? 'rgba(138, 124, 108, 0.42)' : 'rgba(126, 114, 102, 0.48)';
    case 3: // Water
      return isTactical ? 'rgba(120, 152, 162, 0.48)' : 'rgba(84, 122, 142, 0.54)';
    case 4: // Swamp
      return isTactical ? 'rgba(146, 162, 148, 0.36)' : 'rgba(98, 118, 106, 0.42)';
    case 5: // Mountain
      return isTactical ? 'rgba(132, 118, 96, 0.40)' : 'rgba(116, 104, 86, 0.46)';
    case 6: // Road
      return isTactical ? 'rgba(176, 148, 114, 0.44)' : 'rgba(152, 134, 104, 0.48)';
    case 7: // Bridge
      return isTactical ? 'rgba(118, 106, 94, 0.56)' : 'rgba(104, 96, 86, 0.62)';
    default:
      if (elev > 5) {
        const alpha = Math.min(0.28, (elev - 5) / 120);
        return `rgba(116, 98, 68, ${alpha.toFixed(3)})`;
      }
      return null;
  }
}

function getBakedBinaryTerrain(bin: ParsedTerrainBinary): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const cached = terrainBakeCache.get(bin);
  if (cached) return cached;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, bin.cols * 2);
  canvas.height = Math.max(1, bin.rows * 2);
  const offCtx = canvas.getContext('2d');
  if (!offCtx) return null;
  for (let r = 0; r < bin.rows; r++) {
    for (let c = 0; c < bin.cols; c++) {
      const idx = r * bin.cols + c;
      const fill = getTerrainKindFill(bin.kind[idx] ?? 0, bin.elevationM[idx] ?? 0, false);
      if (!fill) continue;
      offCtx.fillStyle = fill;
      offCtx.fillRect(c * 2, r * 2, 2, 2);
    }
  }
  terrainBakeCache.set(bin, canvas);
  return canvas;
}

/** Layer 1: 基础地图色彩层（连续地形、有机等高线、印刷树丛、双轨水系与道路，严禁渲染 8m 网格线）。 */
export function renderLayer1BaseMap(
  ctx: CanvasRenderingContext2D,
  terrain: TerrainModel,
  tf: RenderTransform,
  mapViewMode: MapViewMode = 'field',
): void {
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  const isTactical = mapViewMode === 'tactical';
  const baseImg = getArtImage(isTactical ? 'map.tactical_paper' : 'map.base');
  if (baseImg) {
    const tl = worldToPx({ x: 0, y: 0 }, tf);
    const br = worldToPx({ x: terrain.widthM, y: terrain.heightM }, tf);
    ctx.drawImage(baseImg, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    return;
  }

  const bg = ctx.createLinearGradient(0, 0, tf.widthPx, tf.heightPx);
  if (isTactical) {
    bg.addColorStop(0, THEME_TOKENS.terrainPaper);
    bg.addColorStop(0.55, '#dad4b9');
    bg.addColorStop(1, '#d3ccb1');
  } else {
    bg.addColorStop(0, '#96a07b');
    bg.addColorStop(0.5, '#8b9571');
    bg.addColorStop(1, '#7f8967');
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, tf.widthPx, tf.heightPx);

  if (terrain.binary) {
    const bin = terrain.binary;
    const baked = getBakedBinaryTerrain(bin);
    if (baked && typeof ctx.drawImage === 'function') {
      const tl = worldToPx({ x: 0, y: 0 }, tf);
      const br = worldToPx({ x: bin.cols * bin.cellM, y: bin.rows * bin.cellM }, tf);
      ctx.save();
      ctx.globalAlpha = isTactical ? 0.36 : 0.72;
      ctx.drawImage(baked, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
      ctx.restore();
    } else {
      const cellW = Math.ceil(scaleM(bin.cellM, tf)) + 1;
      const cellH = Math.ceil(scaleM(bin.cellM, tf)) + 1;
      const step = bin.rows * bin.cols > 6400 ? 2 : 1;
      for (let r = 0; r < bin.rows; r += step) {
        for (let c = 0; c < bin.cols; c += step) {
          const idx = r * bin.cols + c;
          const fill = getTerrainKindFill(bin.kind[idx] ?? 0, bin.elevationM[idx] ?? 0, isTactical);
          if (!fill) continue;
          const pos = worldToPx({ x: c * bin.cellM, y: r * bin.cellM }, tf);
          ctx.fillStyle = fill;
          ctx.fillRect(pos.x, pos.y, cellW * step, cellH * step);
        }
      }
    }
  }

  for (let pIdx = 0; pIdx < terrain.patches.length; pIdx++) {
    const patch = terrain.patches[pIdx]!;
    const c = worldToPx(patch.center, tf);
    const rxPx = Math.max(8, scaleM(patch.rx, tf));
    const ryPx = Math.max(8, scaleM(patch.ry, tf));
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(patch.rotation);

    if (patch.kind === 'field') {
      if (isTactical) {
        ctx.beginPath();
        ctx.moveTo(-rxPx * 0.9, -ryPx * 0.65);
        ctx.lineTo(rxPx * 0.85, -ryPx * 0.78);
        ctx.lineTo(rxPx * 0.95, ryPx * 0.58);
        ctx.lineTo(-rxPx * 0.78, ryPx * 0.72);
        ctx.lineTo(-rxPx * 0.9, -ryPx * 0.65);
        ctx.fillStyle = 'rgba(204, 196, 162, 0.42)';
        ctx.fill();
        if (typeof ctx.clip === 'function') {
          ctx.clip();
          ctx.strokeStyle = 'rgba(168, 163, 128, 0.62)';
          ctx.lineWidth = 0.7;
          ctx.beginPath();
          const span = Math.max(rxPx, ryPx) * 1.6;
          for (let d = -span; d <= span; d += 7) {
            ctx.moveTo(d - span * 0.35, -ryPx);
            ctx.lineTo(d + span * 0.35, ryPx);
          }
          ctx.stroke();
        }
      } else {
        ctx.beginPath();
        ctx.ellipse(0, 0, rxPx * 0.9, ryPx * 0.72, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(154, 150, 108, 0.36)';
        ctx.fill();
      }
    } else if (patch.kind === 'forest') {
      if (isTactical) {
        traceOrganicBlob(ctx, 0, 0, rxPx, ryPx, patch.center.x + pIdx * 13, 56, 0.14, 0.08);
        ctx.fillStyle = 'rgba(155, 164, 128, 0.34)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(104, 114, 82, 0.45)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.ellipse(0, 0, rxPx, ryPx, 0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(78, 100, 68, 0.52)';
        ctx.fill();
      }

      const treeCols = [-0.62, -0.32, 0, 0.32, 0.62];
      const treeRows = [-0.58, -0.25, 0.1, 0.46];
      for (let ix = 0; ix < treeCols.length; ix++) {
        for (let iy = 0; iy < treeRows.length; iy++) {
          const u = treeCols[ix]! + Math.sin(ix * 7.1 + iy * 3.7 + pIdx) * 0.08;
          const v = treeRows[iy]! + Math.cos(iy * 5.3 + ix * 2.9 + pIdx) * 0.08;
          if (u * u + v * v > 0.76) continue;
          const tx = u * rxPx * 0.85;
          const ty = v * ryPx * 0.85;
          const th = 6 + ((ix * 3 + iy * 5 + pIdx) % 4);
          const tw = th * 0.42;
          if (isTactical) {
            ctx.fillStyle = 'rgba(97, 112, 85, 0.72)';
            ctx.beginPath();
            ctx.moveTo(tx, ty - th * 0.65);
            ctx.lineTo(tx - tw, ty + th * 0.15);
            ctx.lineTo(tx + tw, ty + th * 0.15);
            ctx.lineTo(tx, ty - th * 0.65);
            ctx.fill();
            ctx.fillRect(tx - 0.7, ty + th * 0.12, 1.4, th * 0.25);
          } else {
            ctx.fillStyle = 'rgba(54, 72, 46, 0.82)';
            ctx.beginPath();
            ctx.ellipse(tx, ty - th * 0.2, tw * 1.1, th * 0.42, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillRect(tx - 0.8, ty + th * 0.1, 1.6, th * 0.25);
          }
        }
      }
    } else {
      ctx.beginPath();
      ctx.ellipse(0, 0, rxPx, ryPx, 0, 0, Math.PI * 2);
      ctx.fillStyle = isTactical ? 'rgba(168, 182, 174, 0.38)' : 'rgba(116, 134, 120, 0.42)';
      ctx.fill();
    }
    ctx.restore();
  }

  const spotElevations = [184, 216, 172, 205, 193];
  for (let hIdx = 0; hIdx < terrain.hills.length; hIdx++) {
    const hill = terrain.hills[hIdx]!;
    const c = worldToPx(hill.center, tf);
    const rings = isTactical ? [0.96, 0.8, 0.65, 0.5, 0.35, 0.2] : [0.85, 0.56, 0.3];
    for (let rIdx = 0; rIdx < rings.length; rIdx++) {
      const frac = rings[rIdx]!;
      const rx = scaleM(hill.radiusM * frac, tf);
      const ry = scaleM(hill.radiusM * frac * 0.78, tf);
      ctx.save();
      if (isTactical) {
        traceOrganicBlob(ctx, c.x, c.y, rx, ry, hill.center.x + rIdx * 0.65, 64, 0.11, 0.065);
        ctx.fillStyle = 'rgba(196, 186, 148, 0.06)';
        ctx.fill();
        const isIndexContour = rIdx % 3 === 1;
        ctx.strokeStyle = isIndexContour ? 'rgba(118, 110, 82, 0.56)' : 'rgba(146, 140, 108, 0.40)';
        ctx.lineWidth = isIndexContour ? 1.2 : 0.72;
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, rx, ry, 0.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(104, 114, 78, 0.14)';
        ctx.fill();
      }
      ctx.restore();
    }
    if (isTactical && typeof ctx.fillText === 'function') {
      const elev = spotElevations[hIdx % spotElevations.length]!;
      ctx.fillStyle = '#787951';
      ctx.font = '9px Georgia, serif';
      ctx.fillText(`· ${elev}`, c.x + 6, c.y + 3);
    }
  }

  if (terrain.river.length >= 2) {
    ctx.save();
    ctx.beginPath();
    terrain.river.forEach((pt, idx) => {
      const p = worldToPx(pt, tf);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = isTactical ? 'rgba(129, 157, 154, 0.72)' : 'rgba(82, 116, 126, 0.85)';
    ctx.lineWidth = Math.max(10, scaleM(16, tf));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.strokeStyle = isTactical ? THEME_TOKENS.riverFill : '#739ca8';
    ctx.lineWidth = Math.max(5, scaleM(9, tf));
    ctx.stroke();

    if (isTactical) {
      ctx.strokeStyle = 'rgba(225, 228, 203, 0.65)';
      ctx.lineWidth = 0.9;
      ctx.setLineDash([20, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  for (let rIdx = 0; rIdx < terrain.roads.length; rIdx++) {
    const road = terrain.roads[rIdx]!;
    if (road.length < 2) continue;
    ctx.save();
    ctx.beginPath();
    road.forEach((pt, idx) => {
      const p = worldToPx(pt, tf);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    const isPrimary = rIdx === 0;
    if (isTactical) {
      ctx.strokeStyle = isPrimary ? 'rgba(170, 112, 87, 0.82)' : 'rgba(185, 160, 123, 0.88)';
      ctx.lineWidth = isPrimary ? Math.max(4.5, scaleM(6.5, tf)) : Math.max(2.2, scaleM(3, tf));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (isPrimary) {
        ctx.strokeStyle = '#e1c4a0';
        ctx.lineWidth = Math.max(1.8, scaleM(2.4, tf));
        ctx.stroke();
      }
    } else {
      ctx.strokeStyle = isPrimary ? '#8f7d60' : '#7b6d54';
      ctx.lineWidth = isPrimary ? Math.max(4, scaleM(6, tf)) : Math.max(2, scaleM(3, tf));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (isPrimary) {
        ctx.strokeStyle = '#b4a485';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    ctx.fillStyle = isTactical ? 'rgba(119, 122, 103, 0.68)' : 'rgba(78, 72, 62, 0.78)';
    const sampleIndices = [0, Math.floor(road.length / 2), road.length - 1];
    for (const sIdx of sampleIndices) {
      const sp = road[sIdx]!;
      const p = worldToPx(sp, tf);
      for (let k = 0; k < 5; k++) {
        const dx = ((k * 17 + rIdx * 9) % 28) - 14;
        const dy = ((k * 23 + sIdx * 7) % 24) - 12;
        ctx.fillRect(p.x + dx, p.y + dy, 4 + (k % 3), 3 + (k % 2));
      }
    }
    ctx.restore();
  }

  if (isTactical) {
    ctx.save();
    const railPts = [
      worldToPx({ x: 85, y: terrain.heightM * 0.92 }, tf),
      worldToPx({ x: 165, y: terrain.heightM * 0.56 }, tf),
      worldToPx({ x: 195, y: terrain.heightM * 0.24 }, tf),
      worldToPx({ x: 255, y: 0 }, tf),
    ];
    ctx.beginPath();
    railPts.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.strokeStyle = '#6e7565';
    ctx.lineWidth = 3.2;
    ctx.setLineDash([1.2, 6]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const fTop = worldToPx({ x: terrain.widthM * 0.72, y: 0 }, tf);
    const fMid1 = worldToPx({ x: terrain.widthM * 0.68, y: terrain.heightM * 0.35 }, tf);
    const fMid2 = worldToPx({ x: terrain.widthM * 0.73, y: terrain.heightM * 0.68 }, tf);
    const fBot = worldToPx({ x: terrain.widthM * 0.70, y: terrain.heightM }, tf);
    const edgeR = worldToPx({ x: terrain.widthM, y: terrain.heightM }, tf).x;
    ctx.beginPath();
    ctx.moveTo(fTop.x, fTop.y);
    ctx.lineTo(fMid1.x, fMid1.y);
    ctx.lineTo(fMid2.x, fMid2.y);
    ctx.lineTo(fBot.x, fBot.y);
    ctx.lineTo(edgeR, fBot.y);
    ctx.lineTo(edgeR, fTop.y);
    ctx.lineTo(fTop.x, fTop.y);
    ctx.fillStyle = 'rgba(174, 119, 105, 0.085)';
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(fTop.x, fTop.y);
    ctx.lineTo(fMid1.x, fMid1.y);
    ctx.lineTo(fMid2.x, fMid2.y);
    ctx.lineTo(fBot.x, fBot.y);
    ctx.strokeStyle = 'rgba(166, 81, 67, 0.75)';
    ctx.lineWidth = 2;
    ctx.stroke();

    if (typeof ctx.fillText === 'function') {
      ctx.font = 'bold 12px "Noto Serif SC", "Songti SC", "SimSun", serif';
      const dubrovkaP = worldToPx({ x: 180, y: 146 }, tf);
      drawHaloText(ctx, '杜布罗夫卡', dubrovkaP.x, dubrovkaP.y, '#4d574b', '#e3dec5', 2.4);

      const berezinoP = worldToPx({ x: 470, y: 134 }, tf);
      drawHaloText(ctx, '白桦镇', berezinoP.x, berezinoP.y, '#4d574b', '#e3dec5', 2.4);

      ctx.font = '9.5px "Noto Serif SC", "Songti SC", "SimSun", serif';
      drawHaloText(ctx, '推定敌情前沿', fMid2.x - 14, fMid2.y + 24, '#9a5443', '#e5dfc6', 2.4);
    }
    ctx.restore();
  }
}
