// GenTactix V2 frontend · Layer 5 战术范围圈 / Layer 6 手绘草稿线 / Layer 7 世界特效 A 层

import type {
  DirectiveTarget,
  IFieldTriplet,
  UnitState,
  Vec2,
  WaveDirective,
  WaveGeometry,
} from '../../engine/types';
import type { FreehandStroke, WeatherMode } from '../../store/layerStore';
import { scaleM, worldToPx, type PlannedRouteOverlay, type RenderTransform } from './transform';

function drawArrow(ctx: CanvasRenderingContext2D, pts: Vec2[], tf: RenderTransform, color: string): void {
  if (pts.length < 2) return;
  ctx.save();
  ctx.beginPath();
  pts.forEach((pt, idx) => {
    const p = worldToPx(pt, tf);
    if (idx === 0) ctx.moveTo(p.x, p.y);
    else ctx.lineTo(p.x, p.y);
  });
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.stroke();

  const tail = worldToPx(pts[pts.length - 2]!, tf);
  const head = worldToPx(pts[pts.length - 1]!, tf);
  const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(head.x, head.y);
  ctx.lineTo(head.x - 12 * Math.cos(ang - 0.42), head.y - 12 * Math.sin(ang - 0.42));
  ctx.lineTo(head.x - 12 * Math.cos(ang + 0.42), head.y - 12 * Math.sin(ang + 0.42));
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawWaveGeometry(
  ctx: CanvasRenderingContext2D,
  geom: WaveGeometry,
  tf: RenderTransform,
  isDraft: boolean,
): void {
  const alpha = isDraft ? 0.6 : 0.9;
  for (const ao of geom.aos) {
    const p1 = worldToPx(ao.min, tf);
    const p2 = worldToPx(ao.max, tf);
    ctx.save();
    ctx.strokeStyle = `rgba(37, 99, 235, ${alpha})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
    ctx.fillStyle = 'rgba(37, 99, 235, 0.06)';
    ctx.fillRect(p1.x, p1.y, p2.x - p1.x, p2.y - p1.y);
    ctx.fillStyle = `rgba(30, 64, 175, ${alpha})`;
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText('许可 AO', p1.x + 6, p1.y + 14);
    ctx.restore();
  }

  for (const b of geom.barrages) {
    ctx.save();
    ctx.strokeStyle = `rgba(220, 38, 38, ${alpha})`;
    ctx.fillStyle = 'rgba(220, 38, 38, 0.18)';
    ctx.lineWidth = 2;
    if (b.type === 'circle') {
      const c = worldToPx(b.center, tf);
      const r = scaleM(b.radiusM, tf);
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#991b1b';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('预定炮击区', c.x - 26, c.y + 4);
    } else if (b.points.length >= 2) {
      ctx.beginPath();
      b.points.forEach((pt, idx) => {
        const p = worldToPx(pt, tf);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      if (b.points.length >= 3) ctx.closePath();
      ctx.fill();
      ctx.stroke();
      const p0 = worldToPx(b.points[0]!, tf);
      ctx.fillStyle = '#991b1b';
      ctx.font = 'bold 11px sans-serif';
      ctx.fillText('预定炮击区', p0.x + 4, p0.y - 4);
    }
    ctx.restore();
  }

  for (const arr of geom.assaultArrows) {
    drawArrow(ctx, arr, tf, `rgba(21, 128, 61, ${alpha})`);
  }
}

/** Layer 5: 战术范围圈层（直接指挥圈、队内航路、波次投影、橡皮筋实时绘制预览）。 */
export function renderLayer5Rings(
  ctx: CanvasRenderingContext2D,
  opts: {
    hq?: UnitState;
    selectedUnit?: UnitState;
    units?: UnitState[];
    directRadiusM: number;
    radioRadiusM: number;
    activeWave?: WaveDirective;
    waveDraftGeometry?: WaveGeometry;
    draftTarget?: DirectiveTarget;
    plannedRoutes?: PlannedRouteOverlay[];
    hoveredDirectiveId?: string;
    showPlannedRoutes?: boolean;
    pickingPoints?: Vec2[];
    cursorWorldPos?: Vec2;
    circleDragPreview?: { center: Vec2; radiusM: number } | null;
    scheduledDetonations?: Vec2[];
    iField?: IFieldTriplet | null;
    showThreatOverlay?: boolean;
    showCommandRings?: boolean;
    showWavesAndDetonations?: boolean;
    tf: RenderTransform;
  },
): void {
  const { tf } = opts;
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);

  if (opts.showThreatOverlay && opts.iField) {
    const { rows, cols, cell_m, i_threat } = opts.iField;
    const cellW = Math.ceil(scaleM(cell_m, tf)) + 1;
    const cellH = Math.ceil(scaleM(cell_m, tf)) + 1;
    const step = rows * cols > 6400 ? 2 : 1;
    for (let r = 0; r < rows; r += step) {
      for (let c = 0; c < cols; c += step) {
        const threat = i_threat[r * cols + c] ?? 0;
        if (threat <= 0.05) continue;
        const pos = worldToPx({ x: c * cell_m, y: r * cell_m }, tf);
        ctx.fillStyle = `rgba(220, 38, 38, ${Math.min(0.42, threat * 0.45).toFixed(3)})`;
        ctx.fillRect(pos.x, pos.y, cellW * step, cellH * step);
      }
    }
  }

  if (opts.showCommandRings !== false && opts.hq) {
    const c = worldToPx(opts.hq.pos, tf);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, scaleM(opts.directRadiusM, tf), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(180, 83, 9, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 4]);
    ctx.stroke();
    ctx.fillStyle = 'rgba(146, 64, 14, 0.8)';
    ctx.font = '10px sans-serif';
    ctx.fillText(`直接指挥圈 ${opts.directRadiusM}m`, c.x + 8, c.y - scaleM(opts.directRadiusM, tf) + 12);

    ctx.beginPath();
    ctx.arc(c.x, c.y, scaleM(opts.radioRadiusM, tf), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.25)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 6]);
    ctx.stroke();
    ctx.restore();
  }

  if (opts.showCommandRings !== false && opts.selectedUnit) {
    const su = worldToPx(opts.selectedUnit.pos, tf);
    ctx.save();
    ctx.beginPath();
    ctx.arc(su.x, su.y, scaleM(45, tf), -0.6, 0.6);
    ctx.strokeStyle = 'rgba(234, 179, 8, 0.6)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  if (opts.showPlannedRoutes !== false && opts.plannedRoutes && opts.units) {
    for (const route of opts.plannedRoutes) {
      const u = opts.units.find((x) => x.id === route.unitId);
      if (!u || !route.target) continue;
      const isHovered = route.id === opts.hoveredDirectiveId;
      const pts: Vec2[] = [];
      if (route.target.type === 'point') {
        pts.push(u.pos, route.target.pos);
      } else if (route.target.type === 'polyline') {
        pts.push(u.pos, ...route.target.points);
      } else {
        const targetUnitId = route.target.unitId;
        const tgt = opts.units.find((x) => x.id === targetUnitId);
        if (tgt) pts.push(u.pos, tgt.pos);
      }
      if (pts.length < 2) continue;

      ctx.save();
      ctx.strokeStyle = isHovered
        ? '#facc15'
        : route.locked
          ? 'rgba(34, 197, 94, 0.85)'
          : 'rgba(245, 158, 11, 0.85)';
      ctx.lineWidth = isHovered ? 3.5 : 2;
      if (!route.locked) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      pts.forEach((pt, idx) => {
        const p = worldToPx(pt, tf);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();

      const endPx = worldToPx(pts[pts.length - 1]!, tf);
      ctx.fillStyle = isHovered ? '#fef08a' : route.locked ? '#15803d' : '#b45309';
      ctx.beginPath();
      ctx.arc(endPx.x, endPx.y, isHovered ? 6 : 4, 0, Math.PI * 2);
      ctx.fill();
      if (isHovered) {
        ctx.fillStyle = '#1c1917';
        ctx.font = 'bold 11px sans-serif';
        ctx.fillText(route.label, endPx.x + 8, endPx.y - 6);
      }
      ctx.restore();
    }
  }

  if (opts.showWavesAndDetonations !== false && opts.activeWave) {
    drawWaveGeometry(ctx, opts.activeWave.geometry, tf, false);
    const b0 = opts.activeWave.geometry.barrages[0];
    const anchor = b0?.type === 'circle' ? b0.center : b0?.type === 'polygon' ? b0.points[0] : opts.activeWave.geometry.assaultArrows[0]?.[0];
    if (anchor) {
      const ap = worldToPx(anchor, tf);
      ctx.save();
      ctx.fillStyle = 'rgba(28, 25, 22, 0.86)';
      ctx.fillRect(ap.x - 40, ap.y - 28, 128, 18);
      ctx.fillStyle = '#fde68a';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText(`波次 G场 #${opts.activeWave.effectiveTick} 生效`, ap.x - 35, ap.y - 15);
      ctx.restore();
    }
  }
  if (opts.showWavesAndDetonations !== false && opts.waveDraftGeometry) {
    drawWaveGeometry(ctx, opts.waveDraftGeometry, tf, true);
  }

  if (opts.circleDragPreview) {
    const c = worldToPx(opts.circleDragPreview.center, tf);
    const r = scaleM(opts.circleDragPreview.radiusM, tf);
    ctx.save();
    ctx.strokeStyle = 'rgba(220, 38, 38, 0.9)';
    ctx.fillStyle = 'rgba(220, 38, 38, 0.16)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#991b1b';
    ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`R=${Math.round(opts.circleDragPreview.radiusM)}m`, c.x + 8, c.y - 8);
    ctx.restore();
  }

  if (opts.pickingPoints && opts.pickingPoints.length > 0) {
    const previewPts = opts.cursorWorldPos ? [...opts.pickingPoints, opts.cursorWorldPos] : opts.pickingPoints;
    ctx.save();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    previewPts.forEach((pt, idx) => {
      const p = worldToPx(pt, tf);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.stroke();
    for (const pt of opts.pickingPoints) {
      const p = worldToPx(pt, tf);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  if (opts.draftTarget) {
    ctx.save();
    ctx.strokeStyle = '#d97706';
    ctx.fillStyle = '#f59e0b';
    ctx.lineWidth = 2;
    if (opts.draftTarget.type === 'point') {
      const p = worldToPx(opts.draftTarget.pos, tf);
      ctx.beginPath();
      ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(p.x - 10, p.y);
      ctx.lineTo(p.x + 10, p.y);
      ctx.moveTo(p.x, p.y - 10);
      ctx.lineTo(p.x, p.y + 10);
      ctx.stroke();
    } else if (opts.draftTarget.type === 'polyline' && opts.draftTarget.points.length > 0) {
      ctx.beginPath();
      opts.draftTarget.points.forEach((pt, idx) => {
        const p = worldToPx(pt, tf);
        if (idx === 0) ctx.moveTo(p.x, p.y);
        else ctx.lineTo(p.x, p.y);
      });
      ctx.stroke();
    }
    ctx.restore();
  }

  if (opts.showWavesAndDetonations !== false && opts.scheduledDetonations) {
    for (const pos of opts.scheduledDetonations) {
      const p = worldToPx(pos, tf);
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 9, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#dc2626';
      ctx.font = 'bold 10px sans-serif';
      ctx.fillText('炸药', p.x + 11, p.y + 3);
      ctx.restore();
    }
  }
}

/** Layer 6: 玩家手绘辅助线层（100% 本地持久化，绝不发往后端）。 */
export function renderLayer6Freehand(
  ctx: CanvasRenderingContext2D,
  strokes: FreehandStroke[],
  activeStroke: FreehandStroke | null,
  tf: RenderTransform,
): void {
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  const drawOne = (st: FreehandStroke) => {
    if (st.points.length === 0) return;
    ctx.save();
    ctx.strokeStyle = st.color;
    ctx.lineWidth = st.width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    st.points.forEach((pt, idx) => {
      const p = worldToPx(pt, tf);
      if (idx === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    if (st.points.length === 1) {
      const p = worldToPx(st.points[0]!, tf);
      ctx.lineTo(p.x + 0.5, p.y + 0.5);
    }
    ctx.stroke();
    ctx.restore();
  };
  for (const st of strokes) drawOne(st);
  if (activeStroke) drawOne(activeStroke);
}

/** Layer 7: 世界特效 A 层（雨雪雾/日照阴影/照明弹），位于 L8 HUD 之下。 */
export function renderLayer7VfxA(
  ctx: CanvasRenderingContext2D,
  opts: { enabled: boolean; weather: WeatherMode; night: boolean; tf: RenderTransform },
): void {
  const { tf } = opts;
  ctx.clearRect(0, 0, tf.widthPx, tf.heightPx);
  if (!opts.enabled) return;

  if (opts.night) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.34)';
    ctx.fillRect(0, 0, tf.widthPx, tf.heightPx);
  }

  if (opts.weather === 'fog') {
    const g = ctx.createLinearGradient(0, 0, tf.widthPx, tf.heightPx);
    g.addColorStop(0, 'rgba(226, 232, 240, 0.28)');
    g.addColorStop(0.5, 'rgba(241, 245, 249, 0.14)');
    g.addColorStop(1, 'rgba(203, 213, 225, 0.28)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, tf.widthPx, tf.heightPx);
  } else if (opts.weather === 'rain') {
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1;
    for (let x = 20; x < tf.widthPx; x += 36) {
      for (let y = 16; y < tf.heightPx; y += 44) {
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 6, y + 16);
        ctx.stroke();
      }
    }
    ctx.restore();
  } else {
    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.6)';
    for (let x = 24; x < tf.widthPx; x += 48) {
      for (let y = 20; y < tf.heightPx; y += 46) {
        ctx.beginPath();
        ctx.arc(x + ((y * 7) % 19), y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  const flareX = Number.isFinite(tf.widthPx) && tf.widthPx > 0 ? tf.widthPx * 0.65 : 400;
  const flareY = Number.isFinite(tf.heightPx) && tf.heightPx > 0 ? tf.heightPx * 0.35 : 200;
  try {
    const flare = ctx.createRadialGradient(flareX, flareY, 10, flareX, flareY, 160);
    flare.addColorStop(0, 'rgba(254, 240, 138, 0.22)');
    flare.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = flare;
    ctx.fillRect(0, 0, tf.widthPx, tf.heightPx);
  } catch {
    // ignore
  }
}
