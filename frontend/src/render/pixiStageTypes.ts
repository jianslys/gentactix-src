// GenTactix V2 frontend · PixiBattlefieldStage 状态与接口类型定义

import type {
  DirectiveTarget,
  GFieldSnapshot,
  IFieldTriplet,
  LFieldSnapshot,
  TerrainModel,
  TickPlayback,
  Vec2,
  WaveDirective,
  WaveGeometry,
  WorldSnapshot,
} from '../engine/types';
import type { FieldOverlayMode } from './pixiFieldOverlays';
import type { FreehandStroke, WeatherMode } from '../store/layerStore';
import type { LockedShakeFeedback, TacticalPlanState } from '../store/tacticalPlanStore';
import type { MapViewMode, PlannedRouteOverlay } from './canvasLayers';
import type { TacticalDragPreview } from './tacticalPlanRenderer';

export interface PixiSceneState {
  widthPx: number;
  heightPx: number;
  terrain: TerrainModel;
  snapshot: WorldSnapshot;
  hqUnitId: number;
  directRadiusM: number;
  radioRadiusM: number;
  selectedUnitId?: number;
  selectedGroundObjectId?: string;
  activeWave?: WaveDirective;
  waveDraftGeometry?: WaveGeometry;
  draftTarget?: DirectiveTarget;
  plannedRoutes?: PlannedRouteOverlay[];
  hoveredDirectiveId?: string;
  showPlannedRoutes: boolean;
  pickingPoints?: Vec2[];
  scheduledDetonations?: Vec2[];
  strokes: FreehandStroke[];
  l7Enabled: boolean;
  l7Weather: WeatherMode;
  l9Enabled: boolean;
  iField: IFieldTriplet | null;
  fieldOverlayMode?: FieldOverlayMode;
  gField?: GFieldSnapshot | null;
  lField?: LFieldSnapshot | null;
  showThreatOverlay: boolean;
  showUnits: boolean;
  showGroundObjects: boolean;
  showDestruction: boolean;
  showAo: boolean;
  showCommandRings: boolean;
  showWavesAndDetonations: boolean;
  showFreehand: boolean;
  artVersion: number;
  mapViewMode: MapViewMode;
  activePlayback: TickPlayback | null;
  elapsedMs: number;
  tacticalPlan?: TacticalPlanState;
  tacticalSelectedGraphicId?: string | null;
  highlightedCommandId?: string | null;
  lockedShake?: LockedShakeFeedback | null;
  highlightedGraphicIds?: readonly string[];
  freehandToolActive: boolean;
}

export interface InteractivePreviewState {
  cursorWorld?: Vec2;
  circleDrag: { center: Vec2; radiusM: number } | null;
  activeStroke: FreehandStroke | null;
  tacticalPreview: TacticalDragPreview | null;
}

export interface SpriteSequenceOptions {
  fps?: number;
  scale?: number;
  loop?: boolean;
  anchor?: number;
}

export interface LayerStackEntry {
  id: string;
  name: string;
  zIndex: number;
  visible: boolean;
}

export interface StagePerformanceTelemetry {
  pixiReady: boolean;
  offscreenCanvasCount: number;
  panRedrawCount: number;
  textureUploadsOnPan: number;
  previewFlushCount: number;
}
