// GenTactix V2 frontend · Layer 4 实例兵牌层

import type { TickPlayback, Vec2, WorldSnapshot } from '../../engine/types';
import { getArtImage } from '../../art/assetLoader';
import type { ArtSlotKey } from '../../art/assetManifest';
import { THEME_TOKENS } from '../../art/themeTokens';
import {
  drawHaloText,
  scaleM,
  strokeBoxPath,
  worldToPx,
  type MapViewMode,
  type RenderTransform,
} from './transform';

/** Layer 4: 实例兵牌层（作战单位、地面散落物品、散落武器、阵亡尸体、烟幕、走表瞬时演出特效 + 主地图近距现场视野遮罩）。 */
export function renderLayer4Entities(
  ctx: CanvasRenderingContext2D,
  snap: WorldSnapshot,
  selectedUnitId: number | undefined,
  tf: RenderTransform,
  playbackEffects?: { elapsedMs: number; playback: TickPlayback | null },
  visibility?: {
    showUnits?: boolean;
    showGroundObjects?: boolean;
    selectedGroundObjectId?: string;
    mapViewMode?: MapViewMode;
    hqPos?: Vec2;
    fieldVisionRadiusM?: number;
  },
): void {
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  const showUnits = visibility?.showUnits !== false;
  const showGroundObjects = visibility?.showGroundObjects !== false;
  const mapViewMode: MapViewMode = visibility?.mapViewMode ?? 'tactical';
  const hqPos = visibility?.hqPos;
  const fieldVisionRadiusM = visibility?.fieldVisionRadiusM ?? 220;
  const inLocalField = (pos: Vec2): boolean => {
    if (mapViewMode !== 'field' || !hqPos) return true;
    return Math.hypot(pos.x - hqPos.x, pos.y - hqPos.y) <= fieldVisionRadiusM;
  };

  if (showGroundObjects) {
    for (const obj of snap.groundObjects) {
      if (!inLocalField(obj.pos)) continue;
      const p = worldToPx(obj.pos, tf);
      const isObjSelected = obj.id === visibility?.selectedGroundObjectId;
      ctx.save();
      if (isObjSelected) {
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
        ctx.stroke();
      }
      const objImg = getArtImage(`obj.${obj.kind}` as ArtSlotKey);
      if (objImg) {
        ctx.drawImage(objImg, p.x - 9, p.y - 9, 18, 18);
      } else if (obj.kind === 'item') {
        ctx.fillStyle = '#c89b3c';
        ctx.strokeStyle = '#3b2e13';
        ctx.lineWidth = 1.2;
        ctx.fillRect(p.x - 5, p.y - 4, 10, 8);
        ctx.strokeRect(p.x - 5, p.y - 4, 10, 8);
      } else if (obj.kind === 'weapon') {
        ctx.strokeStyle = '#2d3138';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(p.x - 7, p.y + 3);
        ctx.lineTo(p.x + 7, p.y - 3);
        ctx.stroke();
      } else if (obj.kind === 'charge') {
        ctx.fillStyle = '#dc2626';
        ctx.strokeStyle = '#450a0a';
        ctx.lineWidth = 1.4;
        ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
        ctx.strokeRect(p.x - 5, p.y - 5, 10, 10);
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(p.x, p.y, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (obj.kind === 'mine') {
        ctx.fillStyle = '#7f1d1d';
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.strokeStyle = '#6f2424';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x - 4, p.y - 4);
        ctx.lineTo(p.x + 4, p.y + 4);
        ctx.moveTo(p.x + 4, p.y - 4);
        ctx.lineTo(p.x - 4, p.y + 4);
        ctx.stroke();
      }
      const isDangerObj = obj.kind === 'charge' || obj.kind === 'mine';
      ctx.font = '10px "Noto Serif SC", "Songti SC", "SimSun", serif';
      drawHaloText(
        ctx,
        obj.label,
        p.x + 8,
        p.y + 3,
        isDangerObj
          ? mapViewMode === 'tactical'
            ? '#984a3f'
            : '#f8b4a8'
          : mapViewMode === 'tactical'
            ? '#3e4b43'
            : '#ece7d5',
        mapViewMode === 'tactical' ? '#e5dfc6' : '#1b2428',
        2.5,
      );
      ctx.restore();
    }
  }

  const smokeImg = getArtImage('fx.smoke');
  for (const s of snap.smoke) {
    const p = worldToPx(s.pos, tf);
    const r = scaleM(s.radiusM, tf);
    if (smokeImg) {
      ctx.save();
      ctx.globalAlpha = 0.72;
      ctx.drawImage(smokeImg, p.x - r, p.y - r, r * 2, r * 2);
      ctx.restore();
    } else {
      const g = ctx.createRadialGradient(p.x, p.y, r * 0.1, p.x, p.y, r);
      g.addColorStop(0, 'rgba(232, 236, 238, 0.72)');
      g.addColorStop(1, 'rgba(220, 224, 228, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const isTacticalMap = mapViewMode === 'tactical';
  if (showUnits) {
    for (const u of snap.units) {
      if (!inLocalField(u.pos)) continue;
      const p = worldToPx(u.pos, tf);
      const isSelected = u.id === selectedUnitId;
      const isHq = u.role === 'platoon_hq';
      const isVeh = Boolean(u.isVehicle || u.role === 'armored_vehicle');
      const isEnemy = u.team === 'blue';
      const w = isVeh ? 34 : isHq ? 30 : 28;
      const h = isVeh ? 21 : isHq ? 20 : 18;

      ctx.save();
      if (isSelected) {
        ctx.save();
        ctx.strokeStyle = isTacticalMap ? '#455d62' : '#c5aa70';
        ctx.lineWidth = isTacticalMap ? 1.5 : 2;
        ctx.setLineDash(isTacticalMap ? [3, 3] : [4, 2]);
        strokeBoxPath(ctx, p.x - w / 2 - 5, p.y - h / 2 - 5, w + 10, h + 10);
        ctx.restore();
      }

      const slotKey: ArtSlotKey = isVeh
        ? u.team === 'blue'
          ? 'unit.armored_vehicle_blue'
          : 'unit.armored_vehicle_red'
        : isHq
          ? 'unit.platoon_hq_red'
          : u.team === 'blue'
            ? 'unit.enemy_squad_blue'
            : 'unit.rifle_squad_red';
      const unitImg = getArtImage(slotKey);

      if (unitImg) {
        ctx.save();
        ctx.translate(p.x, p.y);
        if (!u.alive) ctx.globalAlpha = 0.45;
        if (isVeh && u.facingDeg !== undefined) {
          ctx.rotate((u.facingDeg * Math.PI) / 180);
        }
        const size = isVeh ? 34 : 28;
        ctx.drawImage(unitImg, -size / 2, -size / 2, size, size);
        if (isVeh) {
          const turretImg = getArtImage(u.team === 'blue' ? 'unit.turret_blue' : 'unit.turret_red');
          if (turretImg) {
            ctx.drawImage(turretImg, -size * 0.42, -size * 0.42, size * 0.84, size * 0.84);
          }
        }
        ctx.restore();
      } else if (isTacticalMap && isEnemy) {
        ctx.fillStyle = !u.alive ? '#c4b8aa' : '#e8c7b3';
        ctx.strokeStyle = '#984d42';
        ctx.lineWidth = 1.6;
        const rx = w * 0.62;
        const ry = h * 0.72;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y - ry);
        ctx.lineTo(p.x + rx, p.y);
        ctx.lineTo(p.x, p.y + ry);
        ctx.lineTo(p.x - rx, p.y);
        ctx.lineTo(p.x, p.y - ry);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#984a3f';
        ctx.font = 'bold 8px Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.fillText('II ?', p.x, p.y - ry - 3);

        ctx.strokeStyle = '#984d42';
        ctx.lineWidth = 1.3;
        if (isVeh) {
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, rx * 0.45, ry * 0.36, 0, 0, Math.PI * 2);
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.moveTo(p.x - rx * 0.45, p.y - ry * 0.38);
          ctx.lineTo(p.x + rx * 0.45, p.y + ry * 0.38);
          ctx.moveTo(p.x + rx * 0.45, p.y - ry * 0.38);
          ctx.lineTo(p.x - rx * 0.45, p.y + ry * 0.38);
          ctx.stroke();
        }
      } else {
        const fill = !u.alive
          ? '#57534e'
          : isTacticalMap
            ? '#b7cbd0'
            : u.team === 'red'
              ? '#436779'
              : '#a94f43';
        const rim = isTacticalMap ? '#3a5969' : '#1b2428';
        const innerStroke = isTacticalMap ? '#3a5969' : '#f4efe1';

        ctx.fillStyle = fill;
        ctx.strokeStyle = rim;
        ctx.lineWidth = 1.65;
        ctx.fillRect(p.x - w / 2, p.y - h / 2, w, h);
        ctx.strokeRect(p.x - w / 2, p.y - h / 2, w, h);

        const echelon = isHq ? 'III' : isVeh ? 'I' : 'II';
        ctx.font = 'bold 9px Consolas, monospace';
        ctx.textAlign = 'center';
        if (isTacticalMap) {
          drawHaloText(ctx, echelon, p.x, p.y - h / 2 - 3, '#344c59', '#e5dfc6', 2.2);
        } else {
          drawHaloText(ctx, echelon, p.x, p.y - h / 2 - 3, '#f0e9d2', '#1b2428', 2.5);
        }

        ctx.strokeStyle = innerStroke;
        ctx.lineWidth = 1.4;
        if (isVeh) {
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, w * 0.28, h * 0.26, 0, 0, Math.PI * 2);
          ctx.stroke();
          const rad = ((u.facingDeg ?? 0) * Math.PI) / 180;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x + Math.cos(rad) * 14, p.y + Math.sin(rad) * 14);
          ctx.stroke();
        } else if (isHq) {
          ctx.beginPath();
          ctx.moveTo(p.x - w / 2, p.y + h / 2);
          ctx.lineTo(p.x - w / 2, p.y + h / 2 + 6);
          ctx.stroke();
          ctx.fillStyle = innerStroke;
          ctx.font = 'bold 9px Consolas, monospace';
          ctx.textAlign = 'center';
          ctx.fillText('HQ', p.x, p.y + 3);
        } else {
          ctx.beginPath();
          ctx.moveTo(p.x - w / 2 + 2, p.y - h / 2 + 2);
          ctx.lineTo(p.x + w / 2 - 2, p.y + h / 2 - 2);
          ctx.moveTo(p.x + w / 2 - 2, p.y - h / 2 + 2);
          ctx.lineTo(p.x - w / 2 + 2, p.y + h / 2 - 2);
          ctx.stroke();
        }
      }

      const captionFill = isTacticalMap ? (isEnemy ? '#984a3f' : '#3e4b43') : '#f2ede0';
      const subFill = isTacticalMap ? (isEnemy ? '#984a3f' : '#626b5c') : '#d6d9d4';
      const halo = isTacticalMap ? '#e5dfc6' : '#1b2428';
      ctx.font = 'bold 10.5px "Noto Serif SC", "Songti SC", "SimSun", serif';
      ctx.textAlign = 'center';
      drawHaloText(ctx, `${u.name}`, p.x, p.y + h / 2 + 12, captionFill, halo, 2.4);
      ctx.font = '9px "Noto Serif SC", "Songti SC", "SimSun", serif';
      const strengthLabel = isEnemy ? '推定 · II-?' : `${u.soldiers} 人`;
      drawHaloText(ctx, strengthLabel, p.x, p.y + h / 2 + 22, subFill, halo, 2.2);

      if (u.activity.type === 'build') {
        ctx.fillStyle = THEME_TOKENS.accentGreen;
        ctx.fillRect(p.x - w / 2, p.y + h / 2 + 25, w * u.workProgress, 3);
      }

      const targetPos: Vec2 | undefined =
        u.activity.type === 'move' && u.activity.path.length > 0
          ? u.activity.path[u.activity.path.length - 1]
          : u.activity.type === 'fire' || u.activity.type === 'smoke'
            ? u.activity.target
            : undefined;

      if (isSelected && targetPos) {
        const tgtP = worldToPx(targetPos, tf);
        ctx.save();
        ctx.strokeStyle = '#c89f55';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(tgtP.x, tgtP.y);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.arc(tgtP.x, tgtP.y, 5, 0, Math.PI * 2);
        ctx.moveTo(tgtP.x - 8, tgtP.y);
        ctx.lineTo(tgtP.x + 8, tgtP.y);
        ctx.moveTo(tgtP.x, tgtP.y - 8);
        ctx.lineTo(tgtP.x, tgtP.y + 8);
        ctx.stroke();

        const midX = (p.x + tgtP.x) / 2;
        const midY = (p.y + tgtP.y) / 2;
        ctx.fillStyle = 'rgba(235, 230, 215, 0.92)';
        ctx.fillRect(midX - 32, midY - 7, 64, 14);
        ctx.strokeStyle = '#c89f55';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.rect(midX - 32, midY - 7, 64, 14);
        ctx.stroke();
        if (typeof ctx.fillText === 'function') {
          ctx.fillStyle = '#1c1917';
          ctx.font = 'bold 9px monospace';
          ctx.fillText('PHASE 01', midX, midY + 4);
        }
        ctx.restore();
      }
      ctx.restore();
    }
  }

  if (playbackEffects?.playback) {
    const { elapsedMs, playback } = playbackEffects;
    for (const ch of playback.changes) {
      if (ch.type === 'destruction' && ch.ms <= elapsedMs && elapsedMs - ch.ms <= 1600) {
        const age = (elapsedMs - ch.ms) / 1600;
        const c = worldToPx(ch.item.pos, tf);
        const r = scaleM(ch.item.radiusM * (0.4 + age * 1.9), tf);
        ctx.save();
        ctx.strokeStyle = `rgba(249, 115, 22, ${1 - age})`;
        ctx.lineWidth = 3 * (1 - age * 0.6);
        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = `rgba(254, 240, 138, ${0.45 * (1 - age)})`;
        ctx.beginPath();
        ctx.arc(c.x, c.y, r * 0.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      if (ch.type === 'unit' && ch.ms <= elapsedMs && elapsedMs - ch.ms <= 1800) {
        const u = snap.units.find((x) => x.id === ch.unitId);
        if (!u) continue;
        const age = (elapsedMs - ch.ms) / 1800;
        const p = worldToPx(u.pos, tf);
        const label =
          ch.field === 'soldiers'
            ? `人数→${ch.value}`
            : ch.field === 'ammo'
              ? `弹药 ${ch.value}`
              : `压制 ${ch.value}%`;
        ctx.save();
        ctx.fillStyle =
          ch.field === 'soldiers'
            ? `rgba(220, 38, 38, ${1 - age})`
            : ch.field === 'suppression'
              ? `rgba(234, 88, 12, ${1 - age})`
              : `rgba(245, 158, 11, ${1 - age})`;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(label, p.x, p.y - 22 - age * 18);
        ctx.restore();
      }
    }

    for (const u of snap.units) {
      if (!inLocalField(u.pos)) continue;
      if (u.activity.type === 'fire') {
        const from = worldToPx(u.pos, tf);
        const to = worldToPx(u.activity.target, tf);
        ctx.save();
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.78)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  if (mapViewMode === 'field' && hqPos) {
    const hqPx = worldToPx(hqPos, tf);
    const rPx = Math.max(24, scaleM(fieldVisionRadiusM, tf));
    if (Number.isFinite(hqPx.x) && Number.isFinite(hqPx.y) && Number.isFinite(rPx)) {
      try {
        ctx.save();
        const fog = ctx.createRadialGradient(hqPx.x, hqPx.y, rPx * 0.75, hqPx.x, hqPx.y, rPx * 1.15);
        fog.addColorStop(0, 'rgba(13, 20, 25, 0)');
        fog.addColorStop(1, 'rgba(13, 20, 25, 0.76)');
        ctx.fillStyle = fog;
        ctx.fillRect(0, 0, tf.widthPx, tf.heightPx);

        ctx.strokeStyle = 'rgba(200, 159, 85, 0.35)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        ctx.arc(hqPx.x, hqPx.y, rPx, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      } catch {
        // ignore mock canvas gradient limits
      }
    }
  }
}
