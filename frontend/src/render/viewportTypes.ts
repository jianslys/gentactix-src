// GenTactix V2 frontend · NineLayerViewport 类型定义

import type React from 'react';
import type {
  DirectiveTarget,
  GFieldSnapshot,
  GroundObject,
  IFieldTriplet,
  LFieldSnapshot,
  ObservedSoldier,
  TerrainModel,
  TickPlayback,
  UnitState,
  Vec2,
  WaveDirective,
  WaveGeometry,
  WorldSnapshot,
} from '../engine/types';
import type { FieldOverlayMode } from './pixiFieldOverlays';
import type { CadDraftControlHandle } from '../hooks/useTacticalWorkspace';
import type { FreehandStroke, FreehandTool, WeatherMode } from '../store/layerStore';
import type {
  CadDrawMode,
  LockedShakeFeedback,
  PenColor,
  TacticalGeometry,
  TacticalPlanState,
  TacticalToolMode,
} from '../store/tacticalPlanStore';
import type {
  DraftSelectablePart,
  DraftSelectionState,
} from '../drawing/cadIntersectionSplit';
import type { MapViewMode, PlannedRouteOverlay } from './canvasLayers';

export interface TacticalDirectiveViewportBridge {
  highlightedCommandId: string | null;
  getSelectionSnapshot: () => DraftSelectionState;
  getCableOriginPos: () => Vec2 | null;
  onHoverWorld: (worldPos: Vec2 | undefined, worldPerPx?: number) => DraftSelectablePart | null;
  onPickDraftOrCommand: (worldPos: Vec2, clientPt: { x: number; y: number }, worldPerPx?: number) => boolean;
  onOpenDirectiveMenu: (clientPt: { x: number; y: number }) => boolean;
}

export const DEFAULT_W = 1280;
export const DEFAULT_H = 720;

export interface NineLayerViewportProps {
  widthPx?: number;
  heightPx?: number;
  terrain: TerrainModel;
  snapshot: WorldSnapshot;
  hqUnitId: number;
  directRadiusM: number;
  radioRadiusM: number;
  selectedUnitId?: number;
  activeWave?: WaveDirective;
  waveDraftGeometry?: WaveGeometry;
  draftTarget?: DirectiveTarget;
  plannedRoutes?: PlannedRouteOverlay[];
  hoveredDirectiveId?: string;
  showPlannedRoutes?: boolean;
  pickingPoints?: Vec2[];
  circleDragMode?: boolean;
  onCircleDraw?: (center: Vec2, radiusM: number) => void;
  onFinishPolyline?: () => void;
  onCursorWorldMove?: (pos: Vec2 | undefined) => void;
  activePlayback?: TickPlayback | null;
  elapsedMs?: number;
  scheduledDetonations?: Vec2[];
  strokes: FreehandStroke[];
  freehandTool: FreehandTool;
  freehandColor: string;
  onStrokesChange: (next: FreehandStroke[]) => void;
  l7Enabled: boolean;
  l7Weather: WeatherMode;
  l9Enabled: boolean;
  shaking?: boolean;
  mapPickHint?: string;
  leftInsetPx?: number;
  rightInsetPx?: number;
  iField?: IFieldTriplet | null;
  fieldOverlayMode?: FieldOverlayMode;
  gField?: GFieldSnapshot | null;
  lField?: LFieldSnapshot | null;
  showThreatOverlay?: boolean;
  showUnits?: boolean;
  showGroundObjects?: boolean;
  showDestruction?: boolean;
  showAo?: boolean;
  showCommandRings?: boolean;
  showWavesAndDetonations?: boolean;
  showFreehand?: boolean;
  selectedGroundObjectId?: string;
  artVersion?: number;
  mapViewMode?: MapViewMode;
  onToggleMapView?: () => void;
  tacticalPlan?: TacticalPlanState;
  tacticalToolMode?: TacticalToolMode;
  tacticalPenColor?: PenColor;
  tacticalCadDrawMode?: CadDrawMode;
  tacticalDashGap?: number;
  tacticalCadMenuOpen?: boolean;
  onCloseTacticalCadMenu?: () => void;
  tacticalSelectedUnitId?: number | null;
  tacticalSectorSpreadDeg?: number;
  tacticalSelectedGraphicId?: string | null;
  tacticalLockedShake?: LockedShakeFeedback | null;
  cadDraftControlRef?: React.MutableRefObject<CadDraftControlHandle | null>;
  lockedShakeTriggerRef?: React.MutableRefObject<((graphicId: string, durationMs?: number) => void) | null>;
  onStepDashGap?: (direction: -1 | 1) => void;
  onChangeSectorSpreadDeg?: (deg: number) => void;
  onCommitTacticalGraphic?: (params: {
    color: PenColor;
    geometry: TacticalGeometry;
    dashGap?: number;
    unitId?: number;
    parentGraphicId?: string;
  }) => void;
  onUpdateTacticalGraphicGeometry?: (graphicId: string, geometry: TacticalGeometry) => void;
  onSelectTacticalGraphic?: (graphicId: string | null) => void;
  onEraseTacticalGraphic?: (graphicId: string) => void;
  directiveCtrl?: TacticalDirectiveViewportBridge;
  onZoomChange?: (zoom: number) => void;
  zoomSubscribeRef?: React.MutableRefObject<((listener: (zoom: number) => void) => () => void) | null>;
  onTacticalAudioTransition?: (mode: MapViewMode) => void;
  stageClientToWorldRef?: React.MutableRefObject<((clientX: number, clientY: number) => Vec2 | null) | null>;
  stagePlaybackPushRef?: React.MutableRefObject<
    ((snapshot: WorldSnapshot, playback: TickPlayback | null, elapsedMs: number) => void) | null
  >;
  onMapClick?: (
    worldPos: Vec2,
    hitUnit?: UnitState,
    hitGroundObject?: GroundObject,
    clientPt?: { x: number; y: number },
    hitSoldier?: ObservedSoldier,
  ) => void;
  hudChildren?: React.ReactNode;
}
