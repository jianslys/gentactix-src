// GenTactix V2 frontend · PixiJS v8 L5 战术范围/航路/波次层 & L6 手绘/M 族 CAD 标绘层
// 全原生 Pixi Graphics + Text，挂在 worldContainer 下用米制坐标绘制；零离屏 Canvas、零纹理上传。

import { Container, Graphics, Text } from 'pixi.js';
import gsap from 'gsap';
import { appendRoughPixiBadge, buildRoughInkPolyline, tracePolylineToGraphics } from '../drawing/cadHandInk';
import {
  drawCadPixiGeometry,
  drawCadPreviewOverlay,
  drawCadSelectionOverlay,
} from '../drawing/cadPixiRenderer';
import type {
  CableLink, DirectiveTarget, GFieldSnapshot, IFieldTriplet, LFieldSnapshot,
  ObjectivePoint, UnitState, Vec2, WaveDirective, WaveGeometry,
} from '../engine/types';
import type { FreehandStroke } from '../store/layerStore';
import {
  PEN_COLOR_META,
  computeLockedShakeOffset,
  geometryBoundaryRadius,
  geometryCentroid,
  type LockedShakeFeedback,
  type TacticalPlanState,
} from '../store/tacticalPlanStore';
import type { MapViewMode, PlannedRouteOverlay } from './canvasLayers';
import { drawDraftPartHighlights, drawPromotedCommandLegends } from './commandLegendRenderer';
import {
  drawDashedCircle,
  drawDashedPolyline,
  drawDashedRect,
  drawPixiHandArrow,
  hexToPixiColor,
} from './pixiDrawingHelpers';
import { drawFieldAndCableOverlays, type FieldOverlayMode } from './pixiFieldOverlays';
import { drawObjectivesOverlay } from './pixiObjectiveOverlay';
import type { TacticalDragPreview } from './tacticalPlanRenderer';

export interface L5StaticInput {
  hq?: UnitState;
  units: UnitState[];
  objectives?: ObjectivePoint[];
  cableLinks?: CableLink[];
  fieldOverlayMode?: FieldOverlayMode;
  gField?: GFieldSnapshot | null;
  lField?: LFieldSnapshot | null;
  directRadiusM: number;
  radioRadiusM: number;
  activeWave?: WaveDirective;
  waveDraftGeometry?: WaveGeometry;
  draftTarget?: DirectiveTarget;
  plannedRoutes?: PlannedRouteOverlay[];
  hoveredDirectiveId?: string;
  showPlannedRoutes: boolean;
  scheduledDetonations?: Vec2[];
  iField: IFieldTriplet | null;
  showThreatOverlay: boolean;
  showCommandRings: boolean;
  showWavesAndDetonations: boolean;
  mapViewMode: MapViewMode;
  tacticalPlan?: TacticalPlanState;
  highlightedCommandId?: string | null;
  lockedShake?: LockedShakeFeedback | null;
  boilFrame?: number;
  invScale: number;
}

export interface L5PreviewInput {
  pickingPoints?: Vec2[];
  cursorWorld?: Vec2;
  circleDrag: { center: Vec2; radiusM: number } | null;
  invScale: number;
}

export class PixiL5OverlayLayer {
  public readonly root = new Container();
  private readonly staticG = new Graphics();
  private readonly previewG = new Graphics();
  private readonly labelLayer = new Container();

  constructor() {
    this.root.addChild(this.staticG, this.previewG, this.labelLayer);
  }

  public setInverseScale(invScale: number): void {
    for (const c of this.labelLayer.children) {
      c.scale.set(invScale);
    }
  }

  public syncStatic(input: L5StaticInput): void {
    const g = this.staticG;
    g.clear();
    const removed = this.labelLayer.removeChildren();
    for (const c of removed) c.destroy({ children: true, texture: false });

    const inv = input.invScale;
    const isTactical = input.mapViewMode === 'tactical';

    if (isTactical && input.showThreatOverlay && input.iField) {
      const f = input.iField;
      const cellW = f.cell_m;
      const vals = f.i_threat.length > 0 ? f.i_threat : f.values;
      for (let r = 0; r < f.rows; r++) {
        for (let c = 0; c < f.cols; c++) {
          const val = vals[r * f.cols + c] ?? 0;
          if (val < 0.08) continue;
          const clamped = Math.min(1, val);
          g.rect(c * cellW, r * cellW, cellW, cellW).fill({ color: 0xb91c1c, alpha: 0.08 + clamped * 0.28 });
        }
      }
    }

    if (isTactical && input.showCommandRings && input.hq) {
      drawDashedCircle(g, input.hq.pos.x, input.hq.pos.y, input.directRadiusM, 64);
      g.stroke({ width: 1.5 * inv, color: 0x3a5969, alpha: 0.55 });

      drawDashedCircle(g, input.hq.pos.x, input.hq.pos.y, input.radioRadiusM, 96);
      g.stroke({ width: 1.2 * inv, color: 0x7a6a4a, alpha: 0.38 });
    }

    if (isTactical && input.showPlannedRoutes && input.plannedRoutes) {
      const unitById = new Map(input.units.map((u) => [u.id, u]));
      for (const route of input.plannedRoutes) {
        const u = unitById.get(route.unitId);
        const tgt = route.target;
        if (!u || !tgt) continue;
        const pts: Vec2[] =
          tgt.type === 'point'
            ? [u.pos, tgt.pos]
            : tgt.type === 'polyline'
              ? [u.pos, ...tgt.points]
              : [u.pos];
        if (pts.length < 2) continue;
        const isHover = route.id === input.hoveredDirectiveId;
        const col = route.locked ? 0x2f6f4e : isHover ? 0xd97706 : 0x3b82f6;
        if (route.locked) {
          g.moveTo(pts[0]!.x, pts[0]!.y);
          for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]!.x, pts[i]!.y);
        } else {
          drawDashedPolyline(g, pts, 6 * inv, 4 * inv);
        }
        g.stroke({ width: (isHover ? 2.6 : 1.8) * inv, color: col, alpha: 0.85, cap: 'round', join: 'round' });
      }
    }

    if (isTactical && input.showWavesAndDetonations) {
      if (input.activeWave) this.drawWaveGeom(g, input.activeWave.geometry, false, inv);
      if (input.waveDraftGeometry) this.drawWaveGeom(g, input.waveDraftGeometry, true, inv);
    }

    if (input.draftTarget) {
      if (input.draftTarget.type === 'point') {
        const p = input.draftTarget.pos;
        g.circle(p.x, p.y, 6 * inv)
          .moveTo(p.x - 10 * inv, p.y).lineTo(p.x + 10 * inv, p.y)
          .moveTo(p.x, p.y - 10 * inv).lineTo(p.x, p.y + 10 * inv)
          .stroke({ width: 2 * inv, color: 0xd97706 });
      } else if (input.draftTarget.type === 'polyline' && input.draftTarget.points.length >= 2) {
        g.moveTo(input.draftTarget.points[0]!.x, input.draftTarget.points[0]!.y);
        for (let i = 1; i < input.draftTarget.points.length; i++) {
          g.lineTo(input.draftTarget.points[i]!.x, input.draftTarget.points[i]!.y);
        }
        g.stroke({ width: 2 * inv, color: 0xd97706 });
      }
    }

    if (isTactical && input.showWavesAndDetonations && input.scheduledDetonations) {
      for (const pos of input.scheduledDetonations) {
        g.circle(pos.x, pos.y, 9 * inv).stroke({ width: 1.8 * inv, color: 0xdc2626 });
        const txt = new Text({
          text: '炸药',
          style: { fontFamily: '"Huiwen-mincho", "Noto Serif SC", serif', fontSize: 10, fontWeight: 'bold', fill: '#9f1d18' },
        });
        txt.anchor.set(0, 0.5);
        txt.position.set(pos.x + 11 * inv, pos.y);
        txt.scale.set(inv);
        this.labelLayer.addChild(txt);
      }
    }

    drawObjectivesOverlay(g, this.labelLayer, input.objectives, isTactical, inv);
    drawFieldAndCableOverlays(g, this.labelLayer, { cableLinks: input.cableLinks, fieldOverlayMode: input.fieldOverlayMode, gField: input.gField, lField: input.lField, isTactical, invScale: inv });

    if (isTactical && input.tacticalPlan?.promotedCommands && input.tacticalPlan.promotedCommands.length > 0) {
      drawPromotedCommandLegends(g, this.labelLayer, input.tacticalPlan.promotedCommands, input.units, {
        invScale: inv,
        focusedWaveId: input.tacticalPlan.focusedWaveId,
        highlightedCommandId: input.highlightedCommandId,
        lockedShake: input.lockedShake,
      });
    }
  }

  public syncPreview(input: L5PreviewInput): void {
    const g = this.previewG;
    g.clear();
    const inv = input.invScale;

    if (input.circleDrag) {
      const { center, radiusM } = input.circleDrag;
      g.circle(center.x, center.y, radiusM).fill({ color: 0xdc2626, alpha: 0.14 });
      drawDashedCircle(g, center.x, center.y, radiusM, 48);
      g.stroke({ width: 2 * inv, color: 0xdc2626, alpha: 0.9 });
    }

    if (input.pickingPoints && input.pickingPoints.length > 0) {
      const pts = input.cursorWorld ? [...input.pickingPoints, input.cursorWorld] : input.pickingPoints;
      if (pts.length >= 2) {
        drawDashedPolyline(g, pts, 6 * inv, 4 * inv);
        g.stroke({ width: 2 * inv, color: 0xf59e0b });
      }
      for (const pt of input.pickingPoints) {
        g.circle(pt.x, pt.y, 4 * inv).fill({ color: 0xf59e0b });
      }
    }
  }

  private drawWaveGeom(g: Graphics, geom: WaveGeometry, isDraft: boolean, inv: number): void {
    const alpha = isDraft ? 0.55 : 0.88;
    for (const b of geom.barrages) {
      if (b.type === 'circle') {
        g.circle(b.center.x, b.center.y, b.radiusM).fill({ color: 0xdc2626, alpha: alpha * 0.2 });
        drawDashedCircle(g, b.center.x, b.center.y, b.radiusM, 48);
        g.stroke({ width: 2.2 * inv, color: 0xdc2626, alpha });
      } else if (b.points.length >= 3) {
        const flat = b.points.flatMap((p) => [p.x, p.y]);
        g.poly(flat, true).fill({ color: 0xdc2626, alpha: alpha * 0.2 }).stroke({ width: 2 * inv, color: 0xdc2626, alpha });
      }
    }
    for (const pts of geom.assaultArrows) {
      if (pts.length < 2) continue;
      g.moveTo(pts[0]!.x, pts[0]!.y);
      for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]!.x, pts[i]!.y);
      g.stroke({ width: 3 * inv, color: 0x2563eb, alpha, cap: 'round', join: 'round' });
      const tail = pts[pts.length - 2]!;
      const head = pts[pts.length - 1]!;
      const ang = Math.atan2(head.y - tail.y, head.x - tail.x);
      const len = 11 * inv;
      g.poly([
        head.x, head.y,
        head.x - len * Math.cos(ang - 0.42), head.y - len * Math.sin(ang - 0.42),
        head.x - len * Math.cos(ang + 0.42), head.y - len * Math.sin(ang + 0.42),
      ], true).fill({ color: 0x2563eb, alpha });
    }
    for (const ao of geom.aos) {
      const w = ao.max.x - ao.min.x;
      const h = ao.max.y - ao.min.y;
      g.rect(ao.min.x, ao.min.y, w, h).fill({ color: 0x0284c7, alpha: alpha * 0.14 });
      drawDashedRect(g, ao.min.x, ao.min.y, w, h, 8 * inv, 4 * inv);
      g.stroke({ width: 2 * inv, color: 0x0284c7, alpha });
    }
  }
}

export interface L6CommittedInput {
  strokes: FreehandStroke[];
  mapViewMode: MapViewMode;
  tacticalPlan?: TacticalPlanState;
  units: UnitState[];
  boilFrame: number;
  selectedGraphicId: string | null;
  lockedShake?: LockedShakeFeedback | null;
  highlightedGraphicIds?: readonly string[];
  nowMs?: number;
  invScale: number;
}

export interface L6PreviewInput {
  activeStroke: FreehandStroke | null;
  tacticalPreview: TacticalDragPreview | null;
  mapViewMode: MapViewMode;
  invScale: number;
}

export class PixiL6TacticalLayer {
  public readonly root = new Container();
  private readonly committedG = new Graphics();
  private readonly labelLayer = new Container();
  private readonly previewG = new Graphics();
  private readonly previewLabelLayer = new Container();
  private activeShake: LockedShakeFeedback | null = null;
  private prevGraphicsLen: number | null = null;

  constructor() {
    this.root.addChild(this.committedG, this.labelLayer, this.previewG, this.previewLabelLayer);
  }

  public triggerLockedShake(graphicId: string, durationMs = 360, nowMs = Date.now()): void {
    this.activeShake = { graphicId, startedAtMs: nowMs, durationMs };
  }

  public hasActiveShake(nowMs = Date.now()): boolean {
    if (!this.activeShake) return false;
    if (nowMs - this.activeShake.startedAtMs >= this.activeShake.durationMs) {
      this.activeShake = null;
      return false;
    }
    return true;
  }

  public setInverseScale(invScale: number): void {
    for (const c of this.labelLayer.children) {
      c.scale.set(invScale);
    }
    for (const c of this.previewLabelLayer.children) {
      c.scale.set(invScale);
    }
  }

  public syncCommitted(input: L6CommittedInput): void {
    const g = this.committedG;
    g.clear();
    const removed = this.labelLayer.removeChildren();
    for (const c of removed) c.destroy({ children: true, texture: false });
    const inv = input.invScale;
    const nowMs = input.nowMs ?? Date.now();

    for (const st of input.strokes) {
      this.drawStroke(g, st, inv);
    }

    if (input.mapViewMode !== 'tactical' || !input.tacticalPlan) return;
    const plan = input.tacticalPlan;
    if (
      this.prevGraphicsLen !== null &&
      plan.graphics.length > this.prevGraphicsLen &&
      typeof navigator !== 'undefined' &&
      !/jsdom/i.test(navigator.userAgent || '')
    ) {
      gsap.fromTo(this.committedG, { alpha: 0.62 }, { alpha: 1, duration: 0.11, ease: 'power2.out', overwrite: 'auto' });
    }
    this.prevGraphicsLen = plan.graphics.length;

    if (input.lockedShake && nowMs - input.lockedShake.startedAtMs < input.lockedShake.durationMs) {
      this.activeShake = input.lockedShake;
    }
    const effectiveShake = input.lockedShake ?? this.activeShake;
    if (this.activeShake && nowMs - this.activeShake.startedAtMs >= this.activeShake.durationMs) {
      this.activeShake = null;
    }

    for (const sm of plan.smudges) {
      g.ellipse(sm.pos.x, sm.pos.y, sm.radiusM * 1.15, sm.radiusM * 0.85).fill({ color: 0x484238, alpha: 0.08 });
      g.ellipse(sm.pos.x, sm.pos.y, sm.radiusM * 0.55, sm.radiusM * 0.42).fill({ color: 0x3e3a32, alpha: 0.1 });
    }

    const unitById = new Map(input.units.map((u) => [u.id, u]));
    const graphicById = new Map(plan.graphics.map((x) => [x.id, x]));
    const highlightSet = new Set(input.highlightedGraphicIds ?? []);

    plan.graphics.forEach((item, idx) => {
      const isDraft = item.unitId === undefined;
      const waveMatch = plan.focusedWaveId === 'all' || isDraft || item.waveId === plan.focusedWaveId;
      const alpha = waveMatch ? (isDraft ? 0.72 : 1.0) : 0.28;
      const shakeOffset = computeLockedShakeOffset(effectiveShake, item.id, nowMs, inv);
      const isShaking = shakeOffset.x !== 0 || shakeOffset.y !== 0;

      drawCadPixiGeometry(g, this.labelLayer, item.geometry, item.color, {
        isDraft,
        locked: item.locked,
        dashGap: item.dashGap ?? 0,
        boilFrame: input.boilFrame,
        seed: idx * 17 + 3,
        invScale: inv,
        alpha,
        offset: shakeOffset,
        highlighted: highlightSet.has(item.id),
        shaking: isShaking,
      });

      if (item.unitId !== undefined) {
        const targetCenter = geometryCentroid(item.geometry);
        const shiftedCenter = { x: targetCenter.x + shakeOffset.x, y: targetCenter.y + shakeOffset.y };
        const targetRadius = geometryBoundaryRadius(item.geometry);
        let sourceWorld: Vec2 | null = null;
        let sourceRadius = 14;

        if (item.parentGraphicId && graphicById.has(item.parentGraphicId)) {
          const parent = graphicById.get(item.parentGraphicId)!;
          sourceWorld = geometryCentroid(parent.geometry);
          sourceRadius = geometryBoundaryRadius(parent.geometry);
        } else if (unitById.has(item.unitId)) {
          sourceWorld = unitById.get(item.unitId)!.pos;
          sourceRadius = 15;
        }

        if (sourceWorld) {
          const dx = shiftedCenter.x - sourceWorld.x;
          const dy = shiftedCenter.y - sourceWorld.y;
          const dist = Math.hypot(dx, dy);
          if (dist > sourceRadius + targetRadius * 0.4) {
            const ux = dx / dist;
            const uy = dy / dist;
            const startEdge: Vec2 = { x: sourceWorld.x + ux * sourceRadius, y: sourceWorld.y + uy * sourceRadius };
            const endEdge: Vec2 = {
              x: shiftedCenter.x - ux * Math.min(targetRadius, dist * 0.45),
              y: shiftedCenter.y - uy * Math.min(targetRadius, dist * 0.45),
            };
            drawPixiHandArrow(g, startEdge, endEdge, item.color, item.locked, input.boilFrame, idx * 31, inv, alpha);
          }
        }

        const uName = unitById.get(item.unitId)?.name ?? `U#${item.unitId}`;
        const waveObj = plan.waves.find((w) => w.id === item.waveId);
        const timeLabel = item.startTimeText || item.endTimeText ? `${item.startTimeText || '0'}–${item.endTimeText || '∞'}` : '即时';
        const tagText = `${uName}${waveObj ? ` · W${waveObj.index}` : ''} [${timeLabel}]${item.locked ? ' 🔒' : ''}`;

        const badgeYOffset = item.geometry.kind === 'angle_arc' ? 18 * inv : 0;
        const borderCol =
          PEN_COLOR_META[item.color].stroke === '#f4f1e6' ? 0x2c261f : hexToPixiColor(PEN_COLOR_META[item.color].stroke);
        appendRoughPixiBadge(
          this.labelLayer,
          { x: shiftedCenter.x, y: shiftedCenter.y + badgeYOffset },
          tagText,
          borderCol,
          inv,
          alpha,
          0xeee5ce,
          idx * 29 + 7,
        );
      }

      if (input.selectedGraphicId === item.id && !item.locked) {
        drawCadSelectionOverlay(g, item, inv, alpha);
      }
    });
  }

  public syncPreview(input: L6PreviewInput): void {
    const g = this.previewG;
    g.clear();
    const inv = input.invScale;

    if (input.activeStroke) {
      this.drawStroke(g, input.activeStroke, inv);
    }

    if (input.mapViewMode !== 'tactical' || !input.tacticalPreview) {
      const removed = this.previewLabelLayer.removeChildren();
      for (const c of removed) c.destroy({ children: true, texture: false });
      return;
    }

    drawCadPreviewOverlay(g, this.previewLabelLayer, input.tacticalPreview, inv);
    if (input.tacticalPreview.hoveredPart || input.tacticalPreview.draftSelection || input.tacticalPreview.cableOrigin) {
      drawDraftPartHighlights(
        g,
        input.tacticalPreview.hoveredPart ?? null,
        input.tacticalPreview.draftSelection ?? { category: 'none', segments: [], point: null, area: null },
        input.tacticalPreview.cableOrigin ?? null,
        input.tacticalPreview.cursorWorld,
        inv,
      );
    }
  }

  private drawStroke(g: Graphics, st: FreehandStroke, inv: number): void {
    if (st.points.length === 0) return;
    const col = hexToPixiColor(st.color, 0xdc2626);
    if (st.points.length === 1) {
      g.circle(st.points[0]!.x, st.points[0]!.y, st.width * 0.5 * inv).fill({ color: col });
      return;
    }
    const rough = buildRoughInkPolyline(st.points, Math.round(st.points[0]!.x), 0.55 * inv, 8 * inv);
    tracePolylineToGraphics(g, rough);
    g.stroke({ width: st.width * inv, color: col, cap: 'butt', join: 'bevel' });
  }
}
