// GenTactix V2 frontend · M 族 CAD 标绘拖拽与悬停预览类型契约

import type { Vec2 } from '../engine/types';
import type {
  CadDrawMode,
  DraftSelectablePart,
  DraftSelectionState,
  PenColor,
  TacticalGeometry,
  TacticalToolMode,
} from '../store/tacticalPlanStore';

export interface TacticalDragPreview {
  color: PenColor;
  dashGap?: number;
  toolMode?: TacticalToolMode;
  drawMode?: CadDrawMode;
  selectedGraphicId?: string | null;
  selectedEllipse?: Extract<TacticalGeometry, { kind: 'ellipse' }> | null;
  eraserRadiusM?: number;
  geometry?: TacticalGeometry;
  polygonPoints?: Vec2[];
  polygonClosed?: boolean;
  polygonFilled?: boolean;
  anchorPoint?: Vec2;
  highlightedGraphicIds?: string[];
  highlightGeometries?: TacticalGeometry[];
  cursorWorld?: Vec2;
  /** 局部交点切分悬停、已选连通段/点/面与两实例拉电缆起点 */
  hoveredPart?: DraftSelectablePart | null;
  draftSelection?: DraftSelectionState | null;
  cableOrigin?: Vec2 | null;
  /** 方案三或指令串联拖出时的预览箭头起点与目标点 */
  chainFrom?: Vec2;
  chainTo?: Vec2;
}
