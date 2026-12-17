// GenTactix V2 frontend · PixiBattlefieldStage 脏层冲刷辅助

import type { Container, Graphics, Sprite, Texture } from 'pixi.js';
import type { PixiL4EntityLayer } from './pixiEntityLayer';
import type { PixiFieldTerrainLayer } from './pixiFieldTerrain';
import {
  bakeL1TerrainTexture,
  rebuildL2Destruction,
  rebuildL3AmbientOcclusion,
  rebuildL7Weather,
  updateL9AtmosphereRig,
  updateViewportBackground,
  type L9AtmosphereRig,
} from './pixiStaticLayers';
import type { InteractivePreviewState, PixiSceneState } from './pixiStageTypes';
import type { PixiL5OverlayLayer, PixiL6TacticalLayer } from './pixiTacticalLayers';

export interface PixiDirtyFlags {
  dirtyBg: boolean;
  dirtyL1: boolean;
  dirtyL2: boolean;
  dirtyL3: boolean;
  dirtyL4: boolean;
  dirtyL5Static: boolean;
  dirtyL5Preview: boolean;
  dirtyL6Committed: boolean;
  dirtyL6Preview: boolean;
  dirtyL7: boolean;
  dirtyL9: boolean;
}

export function markDirtyForSceneChange(
  dirty: PixiDirtyFlags,
  prev: PixiSceneState | null,
  next: PixiSceneState,
  resized: boolean,
): void {
  if (resized || !prev || prev.mapViewMode !== next.mapViewMode) {
    dirty.dirtyBg = true;
    dirty.dirtyL9 = true;
  }
  if (!prev || prev.terrain !== next.terrain || prev.mapViewMode !== next.mapViewMode || prev.artVersion !== next.artVersion) {
    dirty.dirtyL1 = true;
    dirty.dirtyL3 = true;
  }
  if (!prev || prev.snapshot.destruction !== next.snapshot.destruction || prev.artVersion !== next.artVersion) {
    dirty.dirtyL2 = true;
  }
  if (
    !prev ||
    prev.snapshot !== next.snapshot ||
    prev.selectedUnitId !== next.selectedUnitId ||
    prev.selectedGroundObjectId !== next.selectedGroundObjectId ||
    prev.showUnits !== next.showUnits ||
    prev.showGroundObjects !== next.showGroundObjects ||
    prev.mapViewMode !== next.mapViewMode ||
    prev.iField !== next.iField ||
    prev.activePlayback !== next.activePlayback ||
    prev.elapsedMs !== next.elapsedMs ||
    prev.artVersion !== next.artVersion
  ) {
    dirty.dirtyL4 = true;
  }
  if (
    !prev ||
    prev.snapshot.units !== next.snapshot.units ||
    prev.snapshot.objectives !== next.snapshot.objectives ||
    prev.snapshot.cableLinks !== next.snapshot.cableLinks ||
    prev.fieldOverlayMode !== next.fieldOverlayMode ||
    prev.gField !== next.gField ||
    prev.lField !== next.lField ||
    prev.hqUnitId !== next.hqUnitId ||
    prev.directRadiusM !== next.directRadiusM ||
    prev.radioRadiusM !== next.radioRadiusM ||
    prev.activeWave !== next.activeWave ||
    prev.waveDraftGeometry !== next.waveDraftGeometry ||
    prev.draftTarget !== next.draftTarget ||
    prev.plannedRoutes !== next.plannedRoutes ||
    prev.hoveredDirectiveId !== next.hoveredDirectiveId ||
    prev.showPlannedRoutes !== next.showPlannedRoutes ||
    prev.scheduledDetonations !== next.scheduledDetonations ||
    prev.iField !== next.iField ||
    prev.showThreatOverlay !== next.showThreatOverlay ||
    prev.showCommandRings !== next.showCommandRings ||
    prev.showWavesAndDetonations !== next.showWavesAndDetonations ||
    prev.tacticalPlan !== next.tacticalPlan ||
    prev.highlightedCommandId !== next.highlightedCommandId ||
    prev.lockedShake !== next.lockedShake ||
    prev.mapViewMode !== next.mapViewMode
  ) {
    dirty.dirtyL5Static = true;
  }
  if (!prev || prev.pickingPoints !== next.pickingPoints) dirty.dirtyL5Preview = true;
  if (
    !prev ||
    prev.strokes !== next.strokes ||
    prev.tacticalPlan !== next.tacticalPlan ||
    prev.tacticalSelectedGraphicId !== next.tacticalSelectedGraphicId ||
    prev.lockedShake !== next.lockedShake ||
    prev.highlightedGraphicIds !== next.highlightedGraphicIds ||
    prev.snapshot.units !== next.snapshot.units ||
    prev.snapshot.objectives !== next.snapshot.objectives ||
    prev.mapViewMode !== next.mapViewMode
  ) {
    dirty.dirtyL6Committed = true;
  }
  if (resized || !prev || prev.l7Enabled !== next.l7Enabled || prev.l7Weather !== next.l7Weather || prev.snapshot.night !== next.snapshot.night) {
    dirty.dirtyL7 = true;
  }
  if (!prev || prev.l9Enabled !== next.l9Enabled) dirty.dirtyL9 = true;
}

export interface PixiFlushContext {
  scene: PixiSceneState;
  preview: InteractivePreviewState;
  invScale: number;
  boilFrame: number;
  bgGraphics: Graphics;
  l1TerrainSprite: Sprite;
  l1FieldTerrain?: PixiFieldTerrainLayer;
  getL1Texture: () => Texture | null;
  setL1Texture: (tex: Texture) => void;
  l2Sprites: Container;
  l2Graphics: Graphics;
  l3Sprites: Container;
  l3Graphics: Graphics;
  l4Layer: PixiL4EntityLayer;
  l5Layer: PixiL5OverlayLayer;
  l6Layer: PixiL6TacticalLayer;
  l7WeatherGraphics: Graphics;
  l9Rig: L9AtmosphereRig | null;
  flags: PixiDirtyFlags;
  incPreviewFlush: () => void;
}

export function flushPixiScene(ctx: PixiFlushContext): void {
  const { scene: s, preview, invScale, flags } = ctx;

  if (flags.dirtyBg) {
    flags.dirtyBg = false;
    updateViewportBackground(ctx.bgGraphics, s.widthPx, s.heightPx, s.mapViewMode);
  }

  if (flags.dirtyL1) {
    flags.dirtyL1 = false;
    const useFieldShader =
      s.mapViewMode === 'field' && Boolean(ctx.l1FieldTerrain?.rebuild(s.terrain));
    if (ctx.l1FieldTerrain) {
      ctx.l1FieldTerrain.container.visible = useFieldShader;
    }
    ctx.l1TerrainSprite.visible = !useFieldShader;
    if (!useFieldShader) {
      const nextTex = bakeL1TerrainTexture(s.terrain, s.mapViewMode);
      if (nextTex) {
        const oldTex = ctx.getL1Texture();
        ctx.setL1Texture(nextTex);
        ctx.l1TerrainSprite.texture = nextTex;
        ctx.l1TerrainSprite.position.set(0, 0);
        ctx.l1TerrainSprite.width = s.terrain.widthM;
        ctx.l1TerrainSprite.height = s.terrain.heightM;
        oldTex?.destroy(true);
      }
    }
  }

  if (flags.dirtyL2) {
    flags.dirtyL2 = false;
    rebuildL2Destruction(ctx.l2Sprites, ctx.l2Graphics, s.snapshot);
  }

  if (flags.dirtyL3) {
    flags.dirtyL3 = false;
    rebuildL3AmbientOcclusion(ctx.l3Sprites, ctx.l3Graphics, s.terrain);
  }

  if (flags.dirtyL4) {
    flags.dirtyL4 = false;
    ctx.l4Layer.sync({
      snapshot: s.snapshot,
      hqUnitId: s.hqUnitId,
      selectedUnitId: s.selectedUnitId,
      selectedGroundObjectId: s.selectedGroundObjectId,
      showUnits: s.showUnits,
      showGroundObjects: s.showGroundObjects,
      mapViewMode: s.mapViewMode,
      iField: s.iField,
      activePlayback: s.activePlayback,
      elapsedMs: s.elapsedMs,
      worldWidthM: s.terrain.widthM,
      worldHeightM: s.terrain.heightM,
      terrain: s.terrain,
      invScale,
    });
  }

  if (flags.dirtyL5Static) {
    flags.dirtyL5Static = false;
    const hq = s.snapshot.units.find((u) => u.id === s.hqUnitId);
    ctx.l5Layer.syncStatic({
      hq,
      units: s.snapshot.units,
      objectives: s.snapshot.objectives,
      cableLinks: s.snapshot.cableLinks,
      fieldOverlayMode: s.fieldOverlayMode,
      gField: s.gField,
      lField: s.lField,
      directRadiusM: s.directRadiusM,
      radioRadiusM: s.radioRadiusM,
      activeWave: s.activeWave,
      waveDraftGeometry: s.waveDraftGeometry,
      draftTarget: s.draftTarget,
      plannedRoutes: s.plannedRoutes,
      hoveredDirectiveId: s.hoveredDirectiveId,
      showPlannedRoutes: s.showPlannedRoutes,
      scheduledDetonations: s.scheduledDetonations,
      iField: s.iField,
      showThreatOverlay: s.showThreatOverlay,
      showCommandRings: s.showCommandRings,
      showWavesAndDetonations: s.showWavesAndDetonations,
      mapViewMode: s.mapViewMode,
      tacticalPlan: s.tacticalPlan,
      highlightedCommandId: s.highlightedCommandId,
      lockedShake: s.lockedShake,
      boilFrame: ctx.boilFrame,
      invScale,
    });
  }

  if (flags.dirtyL5Preview) {
    flags.dirtyL5Preview = false;
    ctx.incPreviewFlush();
    ctx.l5Layer.syncPreview({
      pickingPoints: s.pickingPoints,
      cursorWorld: preview.cursorWorld,
      circleDrag: preview.circleDrag,
      invScale,
    });
  }

  if (flags.dirtyL6Committed) {
    flags.dirtyL6Committed = false;
    ctx.l6Layer.syncCommitted({
      strokes: s.strokes,
      mapViewMode: s.mapViewMode,
      tacticalPlan: s.tacticalPlan,
      units: s.snapshot.units,
      boilFrame: ctx.boilFrame,
      selectedGraphicId: s.tacticalSelectedGraphicId ?? null,
      lockedShake: s.lockedShake ?? null,
      highlightedGraphicIds: s.highlightedGraphicIds,
      invScale,
    });
  }

  if (flags.dirtyL6Preview) {
    flags.dirtyL6Preview = false;
    ctx.incPreviewFlush();
    ctx.l6Layer.syncPreview({
      activeStroke: preview.activeStroke,
      tacticalPreview: preview.tacticalPreview,
      mapViewMode: s.mapViewMode,
      invScale,
    });
  }

  if (flags.dirtyL7) {
    flags.dirtyL7 = false;
    rebuildL7Weather(ctx.l7WeatherGraphics, s.widthPx, s.heightPx, s.l7Enabled, s.l7Weather, s.snapshot.night);
  }

  if (flags.dirtyL9 && ctx.l9Rig) {
    flags.dirtyL9 = false;
    updateL9AtmosphereRig(ctx.l9Rig, s.widthPx, s.heightPx, s.l9Enabled, s.mapViewMode);
  }
}
