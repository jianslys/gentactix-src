// GenTactix V2 frontend · 单 PixiJS v8 WebGL2 底层战场画布总装引擎
import { AnimatedSprite, Application, Container, Graphics, Sprite, Texture } from 'pixi.js';
import { preloadFieldHdAssets, subscribeFieldHdAssets } from '../art/fieldHdAssets';
import type { Vec2 } from '../engine/types';
import { pxToWorld, type CameraView, type RenderTransform } from './canvasLayers';
import { PixiL4EntityLayer } from './pixiEntityLayer';
import { PixiFieldTerrainLayer } from './pixiFieldTerrain';
import { clearBakedInkTextCache, onArchivalFontsLoaded } from './pixiInkText';
import { flushPixiScene, markDirtyForSceneChange, type PixiDirtyFlags } from './pixiStageFlush';
import type { InteractivePreviewState, LayerStackEntry, PixiSceneState, SpriteSequenceOptions, StagePerformanceTelemetry } from './pixiStageTypes';
import { createL9AtmosphereRig, destroyL9AtmosphereRig, type L9AtmosphereRig } from './pixiStaticLayers';
import { PixiL5OverlayLayer, PixiL6TacticalLayer } from './pixiTacticalLayers';
import { WorldSpaceVfxPool } from './worldSpaceVfxPool';

export type { InteractivePreviewState, LayerStackEntry, PixiSceneState, SpriteSequenceOptions, StagePerformanceTelemetry } from './pixiStageTypes';

export class PixiBattlefieldStage {
  private hostEl: HTMLElement;
  private app: Application | null = null;
  private pixiReady = false;
  private destroyed = false;

  private readonly bgGraphics = new Graphics();
  private readonly worldContainer = new Container();
  private readonly l1TerrainSprite = new Sprite();
  private readonly l1FieldTerrain = new PixiFieldTerrainLayer();
  private l1Texture: Texture | null = null;

  private readonly l2Container = new Container();
  private readonly l2Sprites = new Container();
  private readonly l2Graphics = new Graphics();

  private readonly l3Container = new Container();
  private readonly l3Sprites = new Container();
  private readonly l3Graphics = new Graphics();

  private readonly vfxSequenceContainer = new Container();
  private readonly l4Layer = new PixiL4EntityLayer();
  private readonly vfxPool = new WorldSpaceVfxPool();
  private readonly l5Layer = new PixiL5OverlayLayer();
  private readonly l6Layer = new PixiL6TacticalLayer();

  private readonly l7WeatherGraphics = new Graphics();
  private l9Rig: L9AtmosphereRig | null = null;

  private camera: CameraView = { zoom: 1, panX: 0, panY: 0 };
  private hasAutoFramed = false;
  private zoomListeners = new Set<(zoom: number) => void>();

  private scene: PixiSceneState | null = null;
  private preview: InteractivePreviewState = {
    cursorWorld: undefined,
    circleDrag: null,
    activeStroke: null,
    tacticalPreview: null,
  };
  private hadActiveL5Preview = false;
  private hadActiveL6Preview = false;

  private dirty: PixiDirtyFlags = {
    dirtyBg: false,
    dirtyL1: false,
    dirtyL2: false,
    dirtyL3: false,
    dirtyL4: false,
    dirtyL5Static: false,
    dirtyL5Preview: false,
    dirtyL6Committed: false,
    dirtyL6Preview: false,
    dirtyL7: false,
    dirtyL9: false,
  };
  private rafId: number | null = null;
  private boilFrame = 0;
  private boilTimerId: number | null = null;
  private fontUnsub: (() => void) | null = null;
  private hdAssetUnsub: (() => void) | null = null;

  private panRedrawCount = 0;
  private textureUploadsOnPan = 0;
  private previewFlushCount = 0;

  constructor(hostEl: HTMLElement) {
    this.hostEl = hostEl;
    this.l2Container.addChild(this.l2Graphics, this.l2Sprites);
    this.l3Container.addChild(this.l3Graphics, this.l3Sprites);
    this.worldContainer.addChild(
      this.l1TerrainSprite, this.l1FieldTerrain.container, this.l2Container, this.l3Container,
      this.vfxSequenceContainer, this.l4Layer.root, this.vfxPool.container, this.l5Layer.root, this.l6Layer.root,
    );
    this.initPixi();
  }

  private async initPixi(): Promise<void> {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
    if (isJsdom) return;

    try {
      const app = new Application();
      const w = Math.max(1, this.hostEl.clientWidth || 1280);
      const h = Math.max(1, this.hostEl.clientHeight || 720);
      await app.init({
        width: w,
        height: h,
        backgroundAlpha: 0,
        antialias: true,
        preference: 'webgl',
        autoDensity: true,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
      });
      if (this.destroyed) {
        app.destroy(true, { children: true });
        return;
      }

      this.app = app;
      const canvas = app.canvas;
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      canvas.style.display = 'block';
      canvas.setAttribute('data-testid', 'pixi-webgl2-canvas');
      this.hostEl.appendChild(canvas);

      this.l9Rig = createL9AtmosphereRig(w, h);
      app.stage.addChild(this.bgGraphics, this.worldContainer, this.l7WeatherGraphics, this.l9Rig.container);

      this.pixiReady = true;
      preloadFieldHdAssets();
      this.l1FieldTerrain.setOnReady(() => { if (!this.destroyed) { this.dirty.dirtyL1 = true; this.scheduleFlush(); } });
      this.l1FieldTerrain.preloadAtlas();
      this.hdAssetUnsub = subscribeFieldHdAssets(() => {
        if (this.destroyed) return;
        this.dirty.dirtyL4 = true;
        this.scheduleFlush();
      });
      app.ticker.add((tk) => { if (!this.destroyed) this.vfxPool.tick(tk.deltaMS); });
      this.fontUnsub = onArchivalFontsLoaded(() => {
        if (this.destroyed) return;
        clearBakedInkTextCache();
        this.l4Layer.refreshTypography();
        this.dirty.dirtyL4 = true;
        this.dirty.dirtyL6Committed = true;
        this.scheduleFlush();
      });
      this.syncWorldTransform();
      this.markAllDirty();
      this.scheduleFlush();
    } catch {
      this.pixiReady = false;
    }
  }

  public getCamera(): CameraView {
    return { ...this.camera };
  }

  public getPerformanceTelemetry(): StagePerformanceTelemetry {
    return {
      pixiReady: this.pixiReady,
      offscreenCanvasCount: this.l1Texture ? 1 : 0,
      panRedrawCount: this.panRedrawCount,
      textureUploadsOnPan: this.textureUploadsOnPan,
      previewFlushCount: this.previewFlushCount,
    };
  }

  public subscribeZoom(listener: (zoom: number) => void): () => void {
    this.zoomListeners.add(listener);
    listener(this.camera.zoom);
    return () => {
      this.zoomListeners.delete(listener);
    };
  }

  /** 平移/缩放核心入口：仅更新 worldContainer 矩阵与逆缩放，0 次重绘、0 字节纹理上传 */
  public setCamera(next: CameraView): void {
    const prevZoom = this.camera.zoom;
    this.camera = {
      zoom: Number.isFinite(next.zoom) ? Math.max(0.6, Math.min(36, next.zoom)) : 1,
      panX: Number.isFinite(next.panX) ? next.panX : 0,
      panY: Number.isFinite(next.panY) ? next.panY : 0,
    };
    if (this.camera.zoom !== prevZoom) {
      for (const fn of this.zoomListeners) fn(this.camera.zoom);
    }
    this.syncWorldTransform();
  }

  public zoomAt(nextZoomRaw: number, anchorPx?: Vec2): void {
    if (!this.scene) {
      this.setCamera({ ...this.camera, zoom: nextZoomRaw });
      return;
    }
    const raw = Number.isFinite(nextZoomRaw) ? nextZoomRaw : 1;
    const nextZoom = Math.max(0.6, Math.min(36, Math.round(raw * 100) / 100));
    const curZoom = Number.isFinite(this.camera.zoom) && this.camera.zoom > 0 ? this.camera.zoom : 1;
    const curPanX = Number.isFinite(this.camera.panX) ? this.camera.panX : 0;
    const curPanY = Number.isFinite(this.camera.panY) ? this.camera.panY : 0;

    if (!anchorPx || !Number.isFinite(anchorPx.x) || !Number.isFinite(anchorPx.y)) {
      this.setCamera({ zoom: nextZoom, panX: curPanX, panY: curPanY });
      return;
    }

    const stageW = this.scene.widthPx;
    const stageH = this.scene.heightPx;
    const wM = Math.max(1, this.scene.terrain.widthM);
    const hM = Math.max(1, this.scene.terrain.heightM);
    const baseScale = Math.min(stageW / wM, stageH / hM);
    if (!Number.isFinite(baseScale) || baseScale <= 0) {
      this.setCamera({ zoom: nextZoom, panX: curPanX, panY: curPanY });
      return;
    }

    const baseOriginX = (stageW - wM * baseScale) / 2;
    const baseOriginY = (stageH - hM * baseScale) / 2;
    const worldX = (anchorPx.x - (baseOriginX + curPanX)) / (baseScale * curZoom);
    const worldY = (anchorPx.y - (baseOriginY + curPanY)) / (baseScale * curZoom);
    const nextPanX = anchorPx.x - baseOriginX - worldX * baseScale * nextZoom;
    const nextPanY = anchorPx.y - baseOriginY - worldY * baseScale * nextZoom;
    const panMult = Math.max(1.5, nextZoom * 1.25);
    const maxPanX = stageW * panMult;
    const maxPanY = stageH * panMult;

    this.setCamera({
      zoom: nextZoom,
      panX: Number.isFinite(nextPanX) ? Math.max(-maxPanX, Math.min(maxPanX, nextPanX)) : 0,
      panY: Number.isFinite(nextPanY) ? Math.max(-maxPanY, Math.min(maxPanY, nextPanY)) : 0,
    });
  }

  public clientToWorld(clientX: number, clientY: number): Vec2 | null {
    if (!this.scene) return null;
    const rect = this.hostEl.getBoundingClientRect();
    const px = {
      x: ((clientX - rect.left) / Math.max(1, rect.width)) * this.scene.widthPx,
      y: ((clientY - rect.top) / Math.max(1, rect.height)) * this.scene.heightPx,
    };
    return pxToWorld(px, this.getRenderTransform());
  }

  public getVfxContainer(): Container {
    return this.vfxSequenceContainer;
  }

  public playSpriteSequence(
    frames: Texture[],
    worldPos: Vec2,
    opts?: SpriteSequenceOptions,
  ): AnimatedSprite | null {
    if (!this.pixiReady || frames.length === 0) return null;
    const anim = new AnimatedSprite(frames);
    anim.anchor.set(opts?.anchor ?? 0.5);
    anim.position.set(worldPos.x, worldPos.y);
    anim.scale.set(opts?.scale ?? 1);
    anim.animationSpeed = (opts?.fps ?? 12) / 60;
    anim.loop = opts?.loop ?? false;
    anim.onComplete = () => {
      if (!anim.loop) {
        anim.removeFromParent();
        anim.destroy();
      }
    };
    this.vfxSequenceContainer.addChild(anim);
    anim.play();
    return anim;
  }

  public triggerLockedGraphicShake(graphicId: string, durationMs = 360): void {
    this.l6Layer.triggerLockedShake(graphicId, durationMs);
    this.dirty.dirtyL6Committed = true;
    this.scheduleFlush();
  }

  public setInteractivePreview(next: Partial<InteractivePreviewState>): void {
    if ('cursorWorld' in next) this.preview.cursorWorld = next.cursorWorld;
    if ('circleDrag' in next) this.preview.circleDrag = next.circleDrag ?? null;
    if ('activeStroke' in next) this.preview.activeStroke = next.activeStroke ?? null;
    if ('tacticalPreview' in next) this.preview.tacticalPreview = next.tacticalPreview ?? null;

    const hasL5 = Boolean(this.preview.circleDrag || (this.scene?.pickingPoints && this.scene.pickingPoints.length > 0));
    const hasL6 = Boolean(this.preview.activeStroke || this.preview.tacticalPreview);

    let needFlush = false;
    if (hasL5 || this.hadActiveL5Preview) {
      this.dirty.dirtyL5Preview = true;
      this.hadActiveL5Preview = hasL5;
      needFlush = true;
    }
    if (hasL6 || this.hadActiveL6Preview) {
      this.dirty.dirtyL6Preview = true;
      this.hadActiveL6Preview = hasL6;
      needFlush = true;
    }

    if (needFlush) {
      this.scheduleFlush();
    }
  }

  /** 60 FPS 零 React 重渲染走表帧直推：仅同步 L4（与按需 L2 破坏），不触发 React setState */
  public pushLivePlaybackFrame(snapshot: PixiSceneState['snapshot'], playback: PixiSceneState['activePlayback'], elapsedMs: number): void {
    if (!this.pixiReady || this.destroyed || !this.scene) return;
    const prevDestrLen = this.scene.snapshot.destruction.length;
    this.scene = { ...this.scene, snapshot, activePlayback: playback, elapsedMs };
    this.vfxPool.ingestPlayback(playback, snapshot, elapsedMs);
    this.dirty.dirtyL4 = true;
    if (snapshot.destruction.length !== prevDestrLen) this.dirty.dirtyL2 = true;
    this.scheduleFlush();
  }

  public updateScene(next: PixiSceneState): void {
    const prev = this.scene;
    this.scene = next;

    const resized = !prev || prev.widthPx !== next.widthPx || prev.heightPx !== next.heightPx;
    if (resized && this.app) {
      this.app.renderer.resize(Math.max(1, next.widthPx), Math.max(1, next.heightPx));
    }

    markDirtyForSceneChange(this.dirty, prev, next, resized);

    this.syncVisibility();
    if (!this.hasAutoFramed && next.mapViewMode === 'field' && next.snapshot.units.length > 0 && next.widthPx > 100) {
      this.hasAutoFramed = true;
      const units = next.snapshot.units;
      if (units.length <= 4) {
        const cx = units.reduce((acc, u) => acc + u.pos.x, 0) / units.length;
        const cy = units.reduce((acc, u) => acc + u.pos.y, 0) / units.length;
        const wM = Math.max(1, next.terrain.widthM);
        const hM = Math.max(1, next.terrain.heightM);
        const baseScale = Math.min(next.widthPx / wM, next.heightPx / hM);
        const targetZoom = 5.0;
        const baseOriginX = (next.widthPx - wM * baseScale) / 2;
        const baseOriginY = (next.heightPx - hM * baseScale) / 2;
        this.camera = {
          zoom: targetZoom,
          panX: next.widthPx / 2 - baseOriginX - cx * baseScale * targetZoom,
          panY: next.heightPx / 2 - baseOriginY - cy * baseScale * targetZoom,
        };
      }
    }
    this.syncWorldTransform();
    this.syncBoilTimer();
    this.scheduleFlush();
  }

  public getLayerStackSnapshot(): LayerStackEntry[] {
    const s = this.scene;
    const l6Visible = Boolean(s && s.showFreehand && (s.mapViewMode === 'tactical' || s.freehandToolActive));
    return [
      { id: '1', name: 'base-map-color', zIndex: 1, visible: true },
      { id: '2', name: 'terrain-destruction', zIndex: 2, visible: s?.showDestruction ?? true },
      { id: '3', name: 'ambient-occlusion', zIndex: 3, visible: s?.showAo ?? true },
      { id: 'vfx-seq', name: 'vfx-sprite-sequence', zIndex: 3.5, visible: true },
      { id: '4', name: 'entity-tokens', zIndex: 4, visible: true },
      { id: '5', name: 'range-area-rings', zIndex: 5, visible: true },
      { id: '6', name: 'freehand-overlay', zIndex: 6, visible: l6Visible },
      { id: '7', name: 'world-vfx-a', zIndex: 7, visible: s?.l7Enabled ?? false },
      { id: '9', name: 'atmosphere-vfx-b', zIndex: 9, visible: s?.l9Enabled ?? true },
    ];
  }

  private getCurrentWorldScale(): number {
    if (!this.scene) return 1;
    const wM = Math.max(1, this.scene.terrain.widthM);
    const hM = Math.max(1, this.scene.terrain.heightM);
    const baseScale = Math.min(this.scene.widthPx / wM, this.scene.heightPx / hM);
    return Math.max(0.05, baseScale * this.camera.zoom);
  }

  private getRenderTransform(): RenderTransform {
    const s = this.scene!;
    return {
      widthPx: s.widthPx,
      heightPx: s.heightPx,
      worldWidthM: s.terrain.widthM,
      worldHeightM: s.terrain.heightM,
      camera: this.camera,
    };
  }

  private syncWorldTransform(): void {
    if (!this.scene) return;
    const wM = Math.max(1, this.scene.terrain.widthM);
    const hM = Math.max(1, this.scene.terrain.heightM);
    const baseScale = Math.min(this.scene.widthPx / wM, this.scene.heightPx / hM);
    const worldScale = Math.max(0.05, baseScale * this.camera.zoom);
    const originX = (this.scene.widthPx - wM * baseScale) / 2 + this.camera.panX;
    const originY = (this.scene.heightPx - hM * baseScale) / 2 + this.camera.panY;

    this.worldContainer.position.set(originX, originY);
    this.worldContainer.scale.set(worldScale);

    const invScale = 1 / worldScale;
    this.l4Layer.setInverseScale(invScale);
    this.l5Layer.setInverseScale(invScale);
    this.l6Layer.setInverseScale(invScale);
  }

  private syncVisibility(): void {
    if (!this.scene) return;
    this.l2Container.visible = this.scene.showDestruction;
    this.l3Container.visible = this.scene.showAo;
    this.l6Layer.root.visible =
      this.scene.showFreehand && (this.scene.mapViewMode === 'tactical' || this.scene.freehandToolActive);
    this.l7WeatherGraphics.visible = this.scene.l7Enabled;
    if (this.l9Rig) this.l9Rig.container.visible = this.scene.l9Enabled;
  }

  private syncBoilTimer(): void {
    // Phase 1 Exit 硬门禁：彻底移除 200ms 全量重建 L6 Graphics 与文本徽章的定时风暴；
    // L6 仅在战术图元增删、选中/高亮变更或主动触发 lockedShake 时按脏标记重绘。
    if (this.boilTimerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.boilTimerId);
      this.boilTimerId = null;
    }
  }

  private markAllDirty(): void {
    (Object.keys(this.dirty) as Array<keyof PixiDirtyFlags>).forEach((k) => {
      this.dirty[k] = true;
    });
  }

  private scheduleFlush(): void {
    if (!this.pixiReady || this.destroyed || this.rafId !== null) return;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      this.flush();
      return;
    }
    this.rafId = window.requestAnimationFrame(() => {
      this.rafId = null;
      this.flush();
    });
  }

  private flush(): void {
    if (!this.pixiReady || this.destroyed || !this.scene) return;
    try {
      this.vfxPool.ingestPlayback(this.scene.activePlayback, this.scene.snapshot, this.scene.elapsedMs);
      flushPixiScene({
        scene: this.scene, preview: this.preview, invScale: 1 / this.getCurrentWorldScale(), boilFrame: this.boilFrame,
        bgGraphics: this.bgGraphics, l1TerrainSprite: this.l1TerrainSprite, l1FieldTerrain: this.l1FieldTerrain,
        getL1Texture: () => this.l1Texture, setL1Texture: (tex) => { this.l1Texture = tex; },
        l2Sprites: this.l2Sprites, l2Graphics: this.l2Graphics, l3Sprites: this.l3Sprites, l3Graphics: this.l3Graphics,
        l4Layer: this.l4Layer, l5Layer: this.l5Layer, l6Layer: this.l6Layer,
        l7WeatherGraphics: this.l7WeatherGraphics, l9Rig: this.l9Rig,
        flags: this.dirty, incPreviewFlush: () => { this.previewFlushCount += 1; },
      });
      if (this.l6Layer.hasActiveShake()) { this.dirty.dirtyL6Committed = true; this.scheduleFlush(); }
    } catch (err) {
      console.error('[PixiBattlefieldStage Flush Error]', err);
    }
  }

  public destroy(): void {
    this.destroyed = true;
    this.fontUnsub?.(); this.fontUnsub = null;
    this.hdAssetUnsub?.(); this.hdAssetUnsub = null;
    if (this.rafId !== null && typeof window !== 'undefined') { window.cancelAnimationFrame(this.rafId); this.rafId = null; }
    if (this.boilTimerId !== null && typeof window !== 'undefined') { window.clearInterval(this.boilTimerId); this.boilTimerId = null; }
    this.zoomListeners.clear();
    this.l1Texture?.destroy(true); this.l1Texture = null;
    this.l1FieldTerrain.destroy();
    this.vfxPool.destroy();
    this.l4Layer.destroy();
    if (this.l9Rig) { destroyL9AtmosphereRig(this.l9Rig); this.l9Rig = null; }
    if (this.app) {
      try { this.app.destroy(true, { children: true, texture: false }); } catch { /* ignore */ }
      this.app = null;
    }
  }
}
