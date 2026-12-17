// GenTactix V2 frontend · Layer 2 地形破坏层 & Layer 3 环境光遮蔽层

import type { TerrainModel, WorldSnapshot } from '../../engine/types';
import { getArtImage } from '../../art/assetLoader';
import { scaleM, worldToPx, type RenderTransform } from './transform';

/** Layer 2: 地形破坏层（弹坑、散兵坑、堑壕、焦土），严格压在 Layer 3 AO 之下。 */
export function renderLayer2Destruction(
  ctx: CanvasRenderingContext2D,
  snap: WorldSnapshot,
  tf: RenderTransform,
): void {
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  for (const d of snap.destruction) {
    const c = worldToPx(d.pos, tf);
    const r = Math.max(5, scaleM(d.radiusM, tf));
    if (d.kind === 'crater' || d.kind === 'scorch') {
      const decalImg = getArtImage(d.kind === 'crater' ? 'decal.crater' : 'decal.scorch');
      if (decalImg) {
        ctx.drawImage(decalImg, c.x - r, c.y - r, r * 2, r * 2);
        continue;
      }
      if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(r) || r <= 0) continue;
      try {
        const g = ctx.createRadialGradient(c.x, c.y, r * 0.15, c.x, c.y, r);
        g.addColorStop(0, 'rgba(38, 28, 22, 0.85)');
        g.addColorStop(0.55, 'rgba(84, 64, 48, 0.65)');
        g.addColorStop(1, 'rgba(90, 74, 58, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fill();

        ctx.strokeStyle = 'rgba(42, 32, 24, 0.72)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r * 0.48, 0, Math.PI * 2);
        ctx.stroke();
      } catch {
        // ignore
      }
    } else if (d.kind === 'foxhole' || d.kind === 'trench') {
      const pts = d.points && d.points.length >= 2 ? d.points : [d.pos, { x: d.pos.x + 14, y: d.pos.y }];
      const segImg = getArtImage(d.kind === 'trench' ? 'decal.trench' : 'decal.foxhole');
      if (segImg && pts.length >= 2) {
        for (let i = 0; i < pts.length - 1; i++) {
          const p0 = worldToPx(pts[i]!, tf);
          const p1 = worldToPx(pts[i + 1]!, tf);
          const len = Math.hypot(p1.x - p0.x, p1.y - p0.y) || r * 2;
          const ang = Math.atan2(p1.y - p0.y, p1.x - p0.x);
          ctx.save();
          ctx.translate((p0.x + p1.x) / 2, (p0.y + p1.y) / 2);
          ctx.rotate(ang);
          ctx.drawImage(segImg, -len / 2, -r * 0.45, len, r * 0.9);
          ctx.restore();
        }
        continue;
      }
      ctx.save();
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const p = worldToPx(pt, tf);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.strokeStyle = '#5c4936';
      ctx.lineWidth = d.kind === 'trench' ? 7 : 5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#31261b';
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }
  }
}

/** Layer 3: 环境光遮蔽层（全局 AO 与地貌明暗，压在 L1/L2 之上）。 */
export function renderLayer3AmbientOcclusion(
  ctx: CanvasRenderingContext2D,
  terrain: TerrainModel,
  tf: RenderTransform,
): void {
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  const aoImg = getArtImage('map.ao');
  if (aoImg) {
    const tl = worldToPx({ x: 0, y: 0 }, tf);
    const br = worldToPx({ x: terrain.widthM, y: terrain.heightM }, tf);
    ctx.save();
    ctx.globalAlpha = 0.45;
    ctx.drawImage(aoImg, tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.restore();
    return;
  }
  for (const hill of terrain.hills) {
    const c = worldToPx({ x: hill.center.x + 16, y: hill.center.y + 18 }, tf);
    const r = Math.max(0.1, scaleM(hill.radiusM * 0.9, tf));
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y) || !Number.isFinite(r) || r <= 0) continue;
    try {
      const g = ctx.createRadialGradient(c.x, c.y, r * 0.1, c.x, c.y, r);
      g.addColorStop(0, 'rgba(32, 36, 28, 0.22)');
      g.addColorStop(1, 'rgba(32, 36, 28, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
    } catch {
      // ignore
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
    ctx.strokeStyle = 'rgba(24, 34, 38, 0.16)';
    ctx.lineWidth = Math.max(14, scaleM(22, tf));
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
}
