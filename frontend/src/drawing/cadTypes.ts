// GenTactix V2 frontend · M 族 CAD 标绘核心类型、模式元数据与虚线步进常量
// 硬规则：五色仅作纯视觉属性，严禁任何系统逻辑绑定。

import type { Vec2 } from '../engine/types';
import type { PromotedCommandGraphic } from './commandDirectiveTypes';

export * from './commandDirectiveTypes';

export type PenColor = 'red' | 'blue' | 'yellow' | 'black' | 'white';
export type TemplateShape = 'line' | 'ellipse' | 'polygon' | 'sector';
export type TacticalToolMode = 'none' | 'template' | 'draw' | 'eraser';

export type CadDrawCategory = 'point' | 'line' | 'area';
export type CadDrawMode =
  | 'point'
  | 'line_segment'
  | 'line_circle'
  | 'line_angle'
  | 'line_polygon'
  | 'area_circle'
  | 'area_quad'
  | 'area_polygon'
  | 'area_sector';

export const DASH_GAP_STEPS = [0, 4, 8, 12, 18, 26] as const;
export type DashGapStep = (typeof DASH_GAP_STEPS)[number];

export const PEN_COLOR_META: Record<PenColor, { label: string; stroke: string; fill: string; id: string }> = {
  red: { label: '红笔', stroke: '#b82924', fill: 'rgba(184, 41, 36, 0.16)', id: 'M1.RED' },
  blue: { label: '蓝笔', stroke: '#1f4b8f', fill: 'rgba(31, 75, 143, 0.16)', id: 'M1.BLUE' },
  yellow: { label: '黄笔', stroke: '#c89a14', fill: 'rgba(200, 154, 20, 0.18)', id: 'M1.YELLOW' },
  black: { label: '黑笔', stroke: '#1c1d20', fill: 'rgba(28, 29, 32, 0.14)', id: 'M1.BLACK' },
  white: { label: '白笔', stroke: '#f4f1e6', fill: 'rgba(244, 241, 230, 0.24)', id: 'M1.WHITE' },
};

export const TEMPLATE_SHAPE_META: Record<TemplateShape, { label: string; short: string; id: string }> = {
  line: { label: '线段模板', short: '线段', id: 'M2.LINE' },
  ellipse: { label: '椭圆区域模板', short: '椭圆', id: 'M2.ELLIPSE' },
  polygon: { label: '多边形区域模板', short: '多边形', id: 'M2.POLY' },
  sector: { label: '扇区模板', short: '扇区', id: 'M2.SECTOR' },
};

export type AngleArcKind = 'interior' | 'adjacent' | 'exterior';

export type TacticalGeometry =
  | { kind: 'point'; pos: Vec2; radiusM?: number }
  | { kind: 'line'; start: Vec2; end: Vec2 }
  | { kind: 'circle'; center: Vec2; radiusM: number }
  | {
      kind: 'angle_arc';
      vertex: Vec2;
      /** 起始射线角（弧度，[0, 2π)） */
      startAngleRad: number;
      /** 逆时针扫角（弧度，(0, 2π)） */
      sweepRad: number;
      /** 夹角弧线半径（米，由鼠标距顶点距离决定） */
      radiusM: number;
      /** 夹角度数（保留至多 1 位小数） */
      angleDeg: number;
      angleKind?: AngleArcKind;
      ray1Tip?: Vec2;
      ray2Tip?: Vec2;
    }
  | { kind: 'ellipse'; center: Vec2; rx: number; ry: number; rotationRad: number }
  | { kind: 'polygon'; points: Vec2[]; filled?: boolean; closed?: boolean }
  | { kind: 'sector'; origin: Vec2; radiusM: number; angleRad: number; spreadRad: number };

export type TacticalGeometryKind = TacticalGeometry['kind'];

export const GEOMETRY_KIND_META: Record<TacticalGeometryKind, { label: string; short: string }> = {
  point: { label: '标绘点', short: '点' },
  line: { label: '线段', short: '线段' },
  circle: { label: '空心圆', short: '圆' },
  angle_arc: { label: '两线夹角', short: '夹角' },
  ellipse: { label: '椭圆区域', short: '椭圆' },
  polygon: { label: '多边形区域', short: '多边形' },
  sector: { label: '扇区区域', short: '扇区' },
};

export interface CadDrawModeMeta {
  mode: CadDrawMode;
  category: CadDrawCategory;
  label: string;
  short: string;
  hint: string;
  continuous: boolean;
}

export const CAD_DRAW_MODE_META: Record<CadDrawMode, CadDrawModeMeta> = {
  point: {
    mode: 'point',
    category: 'point',
    label: '落点',
    short: '点',
    hint: '左键单击落点',
    continuous: false,
  },
  line_segment: {
    mode: 'line_segment',
    category: 'line',
    label: '连续线段',
    short: '线段',
    hint: '定点连画 · 右键断笔',
    continuous: true,
  },
  line_circle: {
    mode: 'line_circle',
    category: 'line',
    label: '空心圆',
    short: '空心圆',
    hint: '定圆心拉半径连画 · 右键断笔',
    continuous: true,
  },
  line_angle: {
    mode: 'line_angle',
    category: 'line',
    label: '两线夹角',
    short: '夹角',
    hint: '选两条线段，光标象限定内/外/邻角与弧径 · 右键取消',
    continuous: false,
  },
  line_polygon: {
    mode: 'line_polygon',
    category: 'line',
    label: '空心多边形',
    short: '空心多边形',
    hint: '连续点选 · Shift+右键闭合 · 右键取消',
    continuous: false,
  },
  area_circle: {
    mode: 'area_circle',
    category: 'area',
    label: '实心圆/椭圆',
    short: '实心圆',
    hint: '同空心圆连画，选中后可拖手柄调成椭圆',
    continuous: true,
  },
  area_quad: {
    mode: 'area_quad',
    category: 'area',
    label: '实心四边形',
    short: '四边形',
    hint: '两点对角框选实心四边形',
    continuous: false,
  },
  area_polygon: {
    mode: 'area_polygon',
    category: 'area',
    label: '实心多边形',
    short: '实心多边形',
    hint: '连续点选 · Shift+右键闭合 · 右键取消',
    continuous: false,
  },
  area_sector: {
    mode: 'area_sector',
    category: 'area',
    label: '实心扇形',
    short: '扇形',
    hint: '拉出扇形 · 普通滚轮实时调张角',
    continuous: false,
  },
};

export const CAD_MODE_MENU_GROUPS: ReadonlyArray<{
  category: CadDrawCategory;
  label: string;
  modes: readonly CadDrawMode[];
}> = [
  { category: 'point', label: '点', modes: ['point'] },
  { category: 'line', label: '线', modes: ['line_segment', 'line_circle', 'line_angle', 'line_polygon'] },
  { category: 'area', label: '面', modes: ['area_circle', 'area_quad', 'area_polygon', 'area_sector'] },
];

export type EllipseHandleAxis = 'rx+' | 'rx-' | 'ry+' | 'ry-';

export interface EllipseHandlePoint {
  axis: EllipseHandleAxis;
  kind: 'rx' | 'ry';
  pos: Vec2;
}

export interface LockedShakeFeedback {
  graphicId: string;
  startedAtMs: number;
  durationMs: number;
}

export interface TacticalGraphic {
  id: string;
  color: PenColor;
  geometry: TacticalGeometry;
  /** 虚线间隙（0 = 实线，对应 DASH_GAP_STEPS） */
  dashGap: number;
  /** 未分配单位时为静态个人草稿（无番号、无箭头）；分配单位后自动生成箭头并入波次表 */
  unitId?: number;
  /** 指令串联：前置指令 ID（自动拉出旧指令指向新指令的衔接箭头） */
  parentGraphicId?: string;
  waveId?: string;
  orderInCell: number;
  startTimeText: string;
  endTimeText: string;
  locked: boolean;
}

export interface TacticalWave {
  id: string;
  index: number;
  startTimeText: string;
  endTimeText: string;
  locked: boolean;
}

export interface EraserSmudge {
  id: string;
  pos: Vec2;
  radiusM: number;
}

export interface TacticalPlanState {
  waves: TacticalWave[];
  graphics: TacticalGraphic[];
  promotedCommands?: PromotedCommandGraphic[];
  smudges: EraserSmudge[];
  focusedWaveId: string | 'all';
  masterStartTimeText?: string;
  masterEndTimeText?: string;
  nextGraphicSeq: number;
  nextWaveSeq: number;
  nextSmudgeSeq: number;
  nextCommandSeq?: number;
}
