import { Graphics } from 'pixi.js';
import { describe, expect, it } from 'vitest';
import { drawDashedPolyline } from '../render/pixiDrawingHelpers';
import {
  CAD_DRAW_MODE_META,
  CAD_MODE_MENU_GROUPS,
  DASH_GAP_STEPS,
  GEOMETRY_KIND_META,
  type TacticalGeometry,
  type TacticalGeometryKind,
} from '../drawing/cadTypes';
import {
  angleArcLabelPosition,
  buildAreaCircleGeometry,
  buildAreaQuadGeometry,
  buildAreaSectorGeometry,
  buildHollowCircleGeometry,
  buildLineSegmentGeometry,
  buildPointGeometry,
  buildPolygonGeometry,
  computeInfiniteLineIntersection,
  computeLineAngleArc,
  computeLockedShakeOffset,
  geometryBoundaryRadius,
  geometryCentroid,
  getEllipseHandlePoints,
  hitTestEllipseHandle,
  hitTestGeometry,
  hitTestLineSegmentGraphic,
  hitTestTacticalGraphic,
  resizeEllipseByHandle,
  stepDashGap,
} from '../drawing/cadGeometry';
import { formatAngleDegrees } from '../drawing/cadPixiRenderer';
import { buildCadDraftPreview } from '../drawing/cadDraftPreview';
import { PixiL6TacticalLayer } from '../render/pixiTacticalLayers';
import {
  addTacticalGraphic,
  createInitialTacticalPlanState,
  signAndLockDraftWaves,
  tryEraseGraphicById,
  updateGraphicDashGap,
} from '../store/tacticalPlanStore';

describe('Phase 3A · M 族 CAD 几何内核、虚线间隙、夹角象限、椭圆手柄与 Pixi L6 渲染', () => {
  it('1) 元数据表与虚线间隙档位：7 类几何全覆盖，9 种绘图模式全覆盖，dashGap 正确步进与持久化', () => {
    const expectedKinds: TacticalGeometryKind[] = [
      'point',
      'line',
      'circle',
      'angle_arc',
      'ellipse',
      'polygon',
      'sector',
    ];
    for (const k of expectedKinds) {
      expect(GEOMETRY_KIND_META[k].label.length).toBeGreaterThan(0);
      expect(GEOMETRY_KIND_META[k].short.length).toBeGreaterThan(0);
    }

    const groupedModes = CAD_MODE_MENU_GROUPS.flatMap((g) => g.modes);
    expect(groupedModes).toHaveLength(9);
    for (const m of groupedModes) {
      expect(CAD_DRAW_MODE_META[m].mode).toBe(m);
    }

    expect([...DASH_GAP_STEPS]).toEqual([0, 4, 8, 12, 18, 26]);
    expect(stepDashGap(0, -1)).toBe(0);
    expect(stepDashGap(0, 1)).toBe(4);
    expect(stepDashGap(12, 1)).toBe(18);
    expect(stepDashGap(26, 1)).toBe(26);
    expect(stepDashGap(26, -1)).toBe(18);

    let plan = createInitialTacticalPlanState();
    const g1 = addTacticalGraphic(plan, {
      color: 'red',
      geometry: buildPointGeometry({ x: 100, y: 120 }),
    });
    expect(g1.created.dashGap).toBe(0);

    const g2 = addTacticalGraphic(g1.state, {
      color: 'blue',
      geometry: buildLineSegmentGeometry({ x: 0, y: 0 }, { x: 80, y: 0 }),
      dashGap: 12,
      unitId: 2,
    });
    plan = g2.state;
    expect(g2.created.dashGap).toBe(12);

    // 未锁定图形可更新 dashGap，锁死后不可再改
    plan = updateGraphicDashGap(plan, g2.created.id, 26);
    expect(plan.graphics.find((x) => x.id === g2.created.id)?.dashGap).toBe(26);

    plan = signAndLockDraftWaves(plan);
    plan = updateGraphicDashGap(plan, g2.created.id, 4);
    expect(plan.graphics.find((x) => x.id === g2.created.id)?.dashGap).toBe(26);
  });

  it('2) 7 类几何构造、质心、包围半径与精准命中检测（含空心圆/空心多边形中空不误命中）', () => {
    const pt = buildPointGeometry({ x: 50, y: 60 });
    expect(geometryCentroid(pt)).toEqual({ x: 50, y: 60 });
    expect(hitTestGeometry(pt, { x: 58, y: 60 }, 15)).toBe(true);
    expect(hitTestGeometry(pt, { x: 95, y: 60 }, 15)).toBe(false);

    const line = buildLineSegmentGeometry({ x: 0, y: 0 }, { x: 100, y: 0 });
    expect(geometryCentroid(line)).toEqual({ x: 50, y: 0 });
    expect(hitTestGeometry(line, { x: 50, y: 10 }, 14)).toBe(true);
    expect(hitTestGeometry(line, { x: 50, y: 30 }, 14)).toBe(false);

    // 空心圆：仅圆周附近命中，大圆空心正中央不命中
    const circle = buildHollowCircleGeometry({ x: 200, y: 200 }, { x: 280, y: 200 });
    expect(circle.radiusM).toBeCloseTo(80, 4);
    expect(geometryCentroid(circle)).toEqual({ x: 200, y: 200 });
    expect(geometryBoundaryRadius(circle)).toBeCloseTo(80, 4);
    expect(hitTestGeometry(circle, { x: 280, y: 200 }, 12)).toBe(true);
    expect(hitTestGeometry(circle, { x: 200, y: 200 }, 12)).toBe(false);

    // 实心圆存为 ellipse (rx = ry = r)
    const solidCircle = buildAreaCircleGeometry({ x: 100, y: 100 }, { x: 150, y: 100 });
    expect(solidCircle.kind).toBe('ellipse');
    expect(solidCircle.rx).toBeCloseTo(50, 4);
    expect(solidCircle.ry).toBeCloseTo(50, 4);
    expect(hitTestGeometry(solidCircle, { x: 100, y: 100 }, 10)).toBe(true);

    // 空心多边形仅命中边线，不命中内部空心；实心四边形内部与边线均可命中
    const hollowPoly = buildPolygonGeometry(
      [
        { x: 0, y: 0 },
        { x: 200, y: 0 },
        { x: 200, y: 200 },
        { x: 0, y: 200 },
      ],
      false,
    );
    expect(hitTestGeometry(hollowPoly, { x: 100, y: 100 }, 12)).toBe(false);
    expect(hitTestGeometry(hollowPoly, { x: 100, y: 5 }, 12)).toBe(true);

    const solidQuad = buildAreaQuadGeometry({ x: 10, y: 20 }, { x: 110, y: 120 });
    expect(solidQuad.filled).toBe(true);
    expect(solidQuad.points).toHaveLength(4);
    expect(hitTestGeometry(solidQuad, { x: 60, y: 70 }, 10)).toBe(true);
    expect(hitTestGeometry(solidQuad, { x: 200, y: 200 }, 10)).toBe(false);

    // 扇区命中与非命中
    const sector = buildAreaSectorGeometry({ x: 0, y: 0 }, { x: 80, y: 0 }, 60);
    expect(hitTestGeometry(sector, { x: 50, y: 5 }, 10)).toBe(true);
    expect(hitTestGeometry(sector, { x: -50, y: 0 }, 10)).toBe(false);

    // line_angle 专用线段拾取器仅命中 line 类型且支持排除已选首线
    let plan = createInitialTacticalPlanState();
    const r1 = addTacticalGraphic(plan, { color: 'red', geometry: solidQuad });
    const r2 = addTacticalGraphic(r1.state, { color: 'blue', geometry: line });
    const r3 = addTacticalGraphic(r2.state, {
      color: 'black',
      geometry: buildLineSegmentGeometry({ x: 50, y: -40 }, { x: 50, y: 40 }),
    });
    plan = r3.state;

    const firstHit = hitTestLineSegmentGraphic(plan.graphics, { x: 50, y: 0 }, 'all', 15);
    expect(firstHit?.id).toBe(r3.created.id);
    const secondHit = hitTestLineSegmentGraphic(plan.graphics, { x: 50, y: 0 }, 'all', 15, r3.created.id);
    expect(secondHit?.id).toBe(r2.created.id);
    expect(hitTestTacticalGraphic(plan.graphics, { x: 60, y: 70 }, 'all', 10)?.id).toBe(r1.created.id);
  });

  it('3) 两线夹角象限判定（内角/邻角/外角）与随光标动态弧径及平行线容错', () => {
    const segA = { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } };
    const segB = { start: { x: 0, y: 0 }, end: { x: 50, y: 50 * Math.sqrt(3) } }; // 60°

    // 象限 1：两主射线夹缝 -> 内角 60°
    const interior = computeLineAngleArc(segA, segB, { x: 40, y: 20 });
    expect(interior).not.toBeNull();
    expect(interior!.angleKind).toBe('interior');
    expect(interior!.angleDeg).toBeCloseTo(60, 1);
    expect(interior!.radiusM).toBeCloseTo(Math.hypot(40, 20), 3);
    expect(hitTestGeometry(interior!, { x: 40, y: 20 }, 8)).toBe(true);

    // 象限 2：上左邻域 -> 邻角 120°
    const adj1 = computeLineAngleArc(segA, segB, { x: -25, y: 50 });
    expect(adj1).not.toBeNull();
    expect(adj1!.angleKind).toBe('adjacent');
    expect(adj1!.angleDeg).toBeCloseTo(120, 1);
    expect(adj1!.radiusM).toBeCloseTo(Math.hypot(25, 50), 3);

    // 象限 4：下右邻域 -> 邻角 120°
    const adj2 = computeLineAngleArc(segA, segB, { x: 25, y: -50 });
    expect(adj2).not.toBeNull();
    expect(adj2!.angleKind).toBe('adjacent');
    expect(adj2!.angleDeg).toBeCloseTo(120, 1);

    // 象限 3：对顶外侧 -> 外角（优角）300°
    const exterior = computeLineAngleArc(segA, segB, { x: -50, y: -25 });
    expect(exterior).not.toBeNull();
    expect(exterior!.angleKind).toBe('exterior');
    expect(exterior!.angleDeg).toBeCloseTo(300, 1);
    expect(hitTestGeometry(exterior!, { x: -50, y: -25 }, 8)).toBe(true);

    // 不相交延长线段：正确求得延长交点并计算夹角
    const ext1 = { start: { x: 20, y: 0 }, end: { x: 80, y: 0 } };
    const ext2 = { start: { x: 0, y: 20 }, end: { x: 0, y: 80 } };
    const vtx = computeInfiniteLineIntersection(ext1.start, ext1.end, ext2.start, ext2.end);
    expect(vtx?.x).toBeCloseTo(0, 4);
    expect(vtx?.y).toBeCloseTo(0, 4);
    const rightArc = computeLineAngleArc(ext1, ext2, { x: 30, y: 30 });
    expect(rightArc?.angleDeg).toBeCloseTo(90, 1);
    const lblPos = angleArcLabelPosition(rightArc!, 14);
    expect(lblPos.x).toBeGreaterThan(30);
    expect(lblPos.y).toBeGreaterThan(30);

    // 平行线段安全返回 null
    const parallel = computeLineAngleArc(
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { start: { x: 0, y: 40 }, end: { x: 100, y: 40 } },
      { x: 50, y: 20 },
    );
    expect(parallel).toBeNull();
  });

  it('4) 未锁定实心圆/椭圆 rx/ry 手柄命中与拉伸，锁定后彻底屏蔽手柄', () => {
    let plan = createInitialTacticalPlanState();
    const added = addTacticalGraphic(plan, {
      color: 'yellow',
      geometry: buildAreaCircleGeometry({ x: 100, y: 100 }, { x: 140, y: 100 }),
      unitId: 2,
    });
    plan = added.state;
    const graphic = added.created;
    const geo = graphic.geometry as Extract<TacticalGeometry, { kind: 'ellipse' }>;

    const handles = getEllipseHandlePoints(geo);
    expect(handles).toHaveLength(4);
    expect(handles.find((h) => h.axis === 'rx+')?.pos).toEqual({ x: 140, y: 100 });
    expect(handles.find((h) => h.axis === 'ry+')?.pos).toEqual({ x: 100, y: 140 });

    const hitRx = hitTestEllipseHandle(graphic, { x: 142, y: 98 }, 10);
    expect(hitRx?.kind).toBe('rx');

    // 拉 rx 手柄将正圆拉成椭圆，ry 保持不变
    const stretchedX = resizeEllipseByHandle(geo, 'rx', { x: 185, y: 104 });
    expect(stretchedX.rx).toBeCloseTo(85, 4);
    expect(stretchedX.ry).toBeCloseTo(40, 4);

    // 拉 ry 手柄调整短半轴并验证最小半径保护
    const stretchedY = resizeEllipseByHandle(stretchedX, 'ry', { x: 100, y: 102 }, 8);
    expect(stretchedY.rx).toBeCloseTo(85, 4);
    expect(stretchedY.ry).toBe(8);

    // 旋转椭圆手柄拉伸
    const rotated = { kind: 'ellipse' as const, center: { x: 0, y: 0 }, rx: 40, ry: 20, rotationRad: Math.PI / 2 };
    const rotHandles = getEllipseHandlePoints(rotated);
    expect(rotHandles.find((h) => h.axis === 'rx+')?.pos.x).toBeCloseTo(0, 4);
    expect(rotHandles.find((h) => h.axis === 'rx+')?.pos.y).toBeCloseTo(40, 4);
    const rotResized = resizeEllipseByHandle(rotated, 'rx', { x: 0, y: 70 });
    expect(rotResized.rx).toBeCloseTo(70, 4);
    expect(rotResized.ry).toBeCloseTo(20, 4);

    // 签发锁定后手柄必须返回 null
    const lockedPlan = signAndLockDraftWaves(plan);
    const lockedGraphic = lockedPlan.graphics[0]!;
    expect(lockedGraphic.locked).toBe(true);
    expect(hitTestEllipseHandle(lockedGraphic, { x: 140, y: 100 }, 20)).toBeNull();
  });

  it('5) 橡皮擦除拒绝锁定图形反馈与阻尼抖动位移计算', () => {
    let plan = createInitialTacticalPlanState();
    const draft = addTacticalGraphic(plan, {
      color: 'red',
      geometry: buildPointGeometry({ x: 10, y: 10 }),
    });
    const order = addTacticalGraphic(draft.state, {
      color: 'blue',
      geometry: buildLineSegmentGeometry({ x: 20, y: 20 }, { x: 80, y: 20 }),
      unitId: 2,
    });
    plan = signAndLockDraftWaves(order.state);

    // 未锁定个人草稿仍可被橡皮擦除并留痕
    const rDraft = tryEraseGraphicById(plan, draft.created.id);
    expect(rDraft.outcome).toBe('erased');
    expect(rDraft.state.smudges).toHaveLength(1);

    // 已锁定指令拒绝擦除，返回 locked 供触发短暂抖动
    const rLocked = tryEraseGraphicById(rDraft.state, order.created.id);
    expect(rLocked.outcome).toBe('locked');
    expect(rLocked.state.graphics.some((g) => g.id === order.created.id)).toBe(true);

    const feedback = { graphicId: order.created.id, startedAtMs: 1000, durationMs: 360 };
    const midOffset = computeLockedShakeOffset(feedback, order.created.id, 1030, 1);
    expect(Math.hypot(midOffset.x, midOffset.y)).toBeGreaterThan(0);

    // 非目标图形与过期后抖动均为 0
    expect(computeLockedShakeOffset(feedback, 'other-id', 1030, 1)).toEqual({ x: 0, y: 0 });
    expect(computeLockedShakeOffset(feedback, order.created.id, 1400, 1)).toEqual({ x: 0, y: 0 });
  });

  it('6) PixiL6TacticalLayer 完整渲染冒烟：7 类几何 + 虚线 + 夹角度数标签 + 椭圆手柄 + 锁定抖动生命周期', () => {
    expect(formatAngleDegrees(60)).toBe('60°');
    expect(formatAngleDegrees(45.54)).toBe('45.5°');

    let plan = createInitialTacticalPlanState();
    const arc = computeLineAngleArc(
      { start: { x: 0, y: 0 }, end: { x: 100, y: 0 } },
      { start: { x: 0, y: 0 }, end: { x: 0, y: 100 } },
      { x: 40, y: 40 },
    )!;
    const geometries: TacticalGeometry[] = [
      buildPointGeometry({ x: 40, y: 40 }),
      buildLineSegmentGeometry({ x: 10, y: 10 }, { x: 90, y: 10 }),
      buildHollowCircleGeometry({ x: 150, y: 150 }, { x: 190, y: 150 }),
      arc,
      buildAreaCircleGeometry({ x: 250, y: 150 }, { x: 290, y: 150 }),
      buildPolygonGeometry(
        [
          { x: 300, y: 50 },
          { x: 360, y: 50 },
          { x: 340, y: 110 },
        ],
        false,
      ),
      buildAreaSectorGeometry({ x: 400, y: 200 }, { x: 460, y: 200 }, 75),
    ];

    const ids: string[] = [];
    geometries.forEach((geo, idx) => {
      const res = addTacticalGraphic(plan, {
        color: idx % 2 === 0 ? 'white' : 'red',
        geometry: geo,
        dashGap: DASH_GAP_STEPS[idx % DASH_GAP_STEPS.length],
        unitId: idx === 1 ? 2 : undefined,
      });
      plan = res.state;
      ids.push(res.created.id);
    });
    plan = signAndLockDraftWaves(plan);

    const layer = new PixiL6TacticalLayer();
    layer.triggerLockedShake(ids[1]!, 300, 1000);
    expect(layer.hasActiveShake(1120)).toBe(true);

    expect(() =>
      layer.syncCommitted({
        strokes: [],
        mapViewMode: 'tactical',
        tacticalPlan: plan,
        units: [],
        boilFrame: 1,
        selectedGraphicId: ids[4]!,
        highlightedGraphicIds: [ids[1]!],
        nowMs: 1120,
        invScale: 1,
      }),
    ).not.toThrow();

    expect(() =>
      layer.syncPreview({
        activeStroke: null,
        mapViewMode: 'tactical',
        invScale: 1,
        tacticalPreview: {
          color: 'blue',
          dashGap: 8,
          geometry: arc,
          polygonPoints: [
            { x: 10, y: 10 },
            { x: 50, y: 10 },
          ],
          polygonClosed: true,
          polygonFilled: true,
          anchorPoint: { x: 10, y: 10 },
          cursorWorld: { x: 30, y: 60 },
        },
      }),
    ).not.toThrow();

    expect(() => layer.setInverseScale(0.75)).not.toThrow();
    expect(layer.hasActiveShake(1400)).toBe(false);
  });

  it('7) drawDashedPolyline 在 200+ 组非整数浮点 invScale 缩放比及极端入参下零死循环', () => {
    const g = new Graphics();
    const poly = [
      { x: 0, y: 0 },
      { x: 350, y: 120 },
      { x: 640, y: 480 },
    ];
    let tested = 0;
    for (let s = 0.45; s <= 3.1; s += 0.013) {
      const inv = 1 / s;
      g.clear();
      drawDashedPolyline(g, poly, 6 * inv, 4 * inv, 0);
      drawDashedPolyline(g, poly, 10 * inv, 12 * inv, 3.7 * inv);
      tested++;
    }
    expect(tested).toBeGreaterThanOrEqual(200);

    // 极端边界：实线(gap=0)、NaN/Infinity/零长线段均安全早退
    expect(() => drawDashedPolyline(g, poly, 8, 0)).not.toThrow();
    expect(() => drawDashedPolyline(g, poly, Number.NaN, 4)).not.toThrow();
    expect(() => drawDashedPolyline(g, poly, 8, Number.POSITIVE_INFINITY)).not.toThrow();
    expect(() => drawDashedPolyline(g, [{ x: 10, y: 10 }, { x: 10, y: 10 }], 6, 4)).not.toThrow();
  });

  it('8) CAD 实时光标准星、橡皮环与距离/半径虚线标尺 HUD 预览生成', () => {
    let plan = createInitialTacticalPlanState();
    const circleRes = addTacticalGraphic(plan, {
      color: 'red',
      geometry: buildAreaCircleGeometry({ x: 100, y: 100 }, { x: 140, y: 100 }),
    });
    plan = circleRes.state;

    const drawIdlePreview = buildCadDraftPreview(
      { kind: 'idle' },
      {
        plan,
        penColor: 'red',
        dashGap: 0,
        sectorSpreadDeg: 60,
        cursorWorld: { x: 210, y: 185 },
        toolMode: 'draw',
        drawMode: 'line_segment',
      },
    );
    expect(drawIdlePreview).not.toBeNull();
    expect(drawIdlePreview?.cursorWorld).toEqual({ x: 210, y: 185 });
    expect(drawIdlePreview?.toolMode).toBe('draw');

    const eraserPreview = buildCadDraftPreview(
      { kind: 'idle' },
      {
        plan,
        penColor: 'black',
        dashGap: 0,
        sectorSpreadDeg: 60,
        cursorWorld: { x: 120, y: 130 },
        toolMode: 'eraser',
      },
    );
    expect(eraserPreview?.toolMode).toBe('eraser');
    expect(eraserPreview?.eraserRadiusM).toBe(22);

    const layer = new PixiL6TacticalLayer();
    expect(() =>
      layer.syncPreview({
        activeStroke: null,
        mapViewMode: 'tactical',
        invScale: 1,
        tacticalPreview: eraserPreview,
      }),
    ).not.toThrow();
    expect(() =>
      layer.syncPreview({
        activeStroke: null,
        mapViewMode: 'tactical',
        invScale: 1,
        tacticalPreview: buildCadDraftPreview(
          { kind: 'area_circle', center: { x: 100, y: 100 }, cursor: { x: 160, y: 100 }, dragged: true },
          { plan, penColor: 'blue', dashGap: 4, sectorSpreadDeg: 60, toolMode: 'draw' },
        ),
      }),
    ).not.toThrow();
  });
});
