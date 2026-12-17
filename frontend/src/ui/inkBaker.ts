// GenTactix V2 frontend · 纯 2D Canvas 档案墨水烘焙器（Phase 3 优化：零第二 WebGL2 上下文 + 真 LRU 缓存防抖）
// 仅用于动态手填输入与 Pixi 标牌；固定文案直读预烘焙静态贴图（bakedTextManifest.ts）。

export type InkBakeRole = 'print' | 'title' | 'hand' | 'brush' | 'typewriter' | 'stamp';

export interface BakedInkBitmap {
  src: string;
  canvas?: HTMLCanvasElement;
  cssW: number;
  cssH: number;
}

interface NodeRecipe {
  tooth: number;
  grunge: number;
  opacity: number;
  edgeAlpha: number;
}

const NODE_RECIPES: Record<InkBakeRole, NodeRecipe> = {
  title: { tooth: 0.14, grunge: 0.12, opacity: 0.96, edgeAlpha: 0.24 },
  print: { tooth: 0.08, grunge: 0.06, opacity: 0.96, edgeAlpha: 0.16 },
  typewriter: { tooth: 0.12, grunge: 0.10, opacity: 0.94, edgeAlpha: 0.20 },
  stamp: { tooth: 0.22, grunge: 0.26, opacity: 0.92, edgeAlpha: 0.30 },
  hand: { tooth: 0.06, grunge: 0.02, opacity: 0.90, edgeAlpha: 0.14 },
  brush: { tooth: 0.08, grunge: 0.04, opacity: 0.92, edgeAlpha: 0.18 },
};

const MAX_CACHE = 512;
const BITMAP_CACHE = new Map<string, BakedInkBitmap>();
const LISTENERS = new Set<() => void>();

let bakeEpoch = 0;
let initStarted = false;
let fiberImg: HTMLImageElement | null = null;
let grungeImg: HTMLImageElement | null = null;
let pendingNotifyTimer: number | null = null;
let measureCanvas: HTMLCanvasElement | null = null;
let measureCtx: CanvasRenderingContext2D | null = null;

function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 合并同帧字体/纹理就绪回调，避免连续整表失效抖动 */
function scheduleNotifyAll(): void {
  if (typeof window === 'undefined') {
    BITMAP_CACHE.clear();
    bakeEpoch += 1;
    for (const fn of LISTENERS) fn();
    return;
  }
  if (pendingNotifyTimer !== null) return;
  pendingNotifyTimer = window.setTimeout(() => {
    pendingNotifyTimer = null;
    BITMAP_CACHE.clear();
    bakeEpoch += 1;
    for (const fn of LISTENERS) fn();
  }, 60);
}

function loadTextureImage(url: string, onLoaded: (img: HTMLImageElement) => void): void {
  if (typeof Image === 'undefined') return;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    if (img.naturalWidth > 0) {
      onLoaded(img);
      scheduleNotifyAll();
    }
  };
  img.src = url;
}

export function ensureInkBakerAssets(): void {
  if (initStarted || typeof window === 'undefined' || typeof document === 'undefined') return;
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
  if (isJsdom) return;
  initStarted = true;

  loadTextureImage('/assets/ui/tex/noise_archival_grain.png', (img) => {
    fiberImg = img;
  });
  loadTextureImage('/assets/ui/tex/decal_ink_grunge.png', (img) => {
    grungeImg = img;
  });
  if ('fonts' in document && document.fonts?.ready) {
    void document.fonts.ready.then(() => {
      scheduleNotifyAll();
    });
  }
}

export function subscribeInkBaker(cb: () => void): () => void {
  ensureInkBakerAssets();
  LISTENERS.add(cb);
  return () => {
    LISTENERS.delete(cb);
  };
}

export function getInkBakeEpoch(): number {
  return bakeEpoch;
}

export function getInkBakerCacheStats(): { size: number; max: number; usesWebGL2: boolean } {
  return { size: BITMAP_CACHE.size, max: MAX_CACHE, usesWebGL2: false };
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  if (!text) return [];
  if (!Number.isFinite(maxWidth) || maxWidth <= 12 || text.length <= 2) return [text];
  const rawParagraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of rawParagraphs) {
    if (!para) {
      lines.push('');
      continue;
    }
    let cur = '';
    for (const ch of para) {
      const candidate = cur + ch;
      if (cur.length > 0 && ctx.measureText(candidate).width > maxWidth - 4) {
        lines.push(cur);
        cur = ch;
      } else {
        cur = candidate;
      }
    }
    if (cur) lines.push(cur);
  }
  return lines;
}

export interface BakeInkOptions {
  text: string;
  role: InkBakeRole;
  fontCss: string;
  fontSizePx: number;
  lineHeightPx: number;
  color: string;
  maxWidthPx: number;
  align?: 'left' | 'center' | 'right';
  multiline?: boolean;
  seedKey?: string;
}

export function bakeInkBitmap(opts: BakeInkOptions): BakedInkBitmap | null {
  if (typeof document === 'undefined' || !opts.text) return null;
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
  if (isJsdom) return null;

  ensureInkBakerAssets();
  const safeColor =
    opts.color && opts.color !== 'transparent' && opts.color !== 'rgba(0, 0, 0, 0)' ? opts.color : '#172d55';
  const align = opts.align ?? 'left';
  const maxW = Math.max(24, Math.ceil(opts.maxWidthPx));
  const seed = hashStr(opts.seedKey ?? opts.text);
  const key = `${bakeEpoch}|${opts.role}|${opts.fontCss}|${opts.fontSizePx}|${opts.lineHeightPx}|${safeColor}|${maxW}|${align}|${opts.multiline ? 1 : 0}|${opts.text}`;

  // True LRU promotion on hit (zero full-cache wipe thrash)
  const cached = BITMAP_CACHE.get(key);
  if (cached) {
    BITMAP_CACHE.delete(key);
    BITMAP_CACHE.set(key, cached);
    return cached;
  }

  if (!measureCanvas) {
    measureCanvas = document.createElement('canvas');
    measureCtx = measureCanvas.getContext('2d');
  }
  if (!measureCtx) return null;

  const scale = 2;
  measureCtx.font = opts.fontCss;
  const lines = opts.multiline ? wrapLines(measureCtx, opts.text, maxW) : [opts.text];
  const measuredW = lines.reduce((acc, l) => Math.max(acc, Math.ceil(measureCtx!.measureText(l).width)), 8);
  const cssW = Math.max(12, Math.min(maxW + 8, measuredW + 8));
  const lineH = Math.max(Math.round(opts.fontSizePx * 1.24), Math.round(opts.lineHeightPx || opts.fontSizePx * 1.28));
  const cssH = Math.max(lineH, Math.ceil(lines.length * lineH + 4));
  const pw = cssW * scale;
  const ph = cssH * scale;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = pw;
  outCanvas.height = ph;
  const octx = outCanvas.getContext('2d');
  if (!octx) return null;

  const recipe = NODE_RECIPES[opts.role];
  octx.save();
  octx.scale(scale, scale);
  octx.font = opts.fontCss;
  octx.fillStyle = safeColor;
  octx.globalAlpha = recipe.opacity;
  octx.textBaseline = 'alphabetic';

  for (let li = 0; li < lines.length; li++) {
    const line = lines[li]!;
    if (!line) continue;
    const lw = octx.measureText(line).width;
    const x = align === 'center' ? Math.max(3, (cssW - lw) * 0.5) : align === 'right' ? Math.max(3, cssW - lw - 3) : 3;
    const y = li * lineH + lineH * 0.78;
    octx.fillText(line, x, y);
    if (recipe.edgeAlpha > 0) {
      octx.save();
      octx.globalAlpha = recipe.edgeAlpha;
      octx.fillText(line, x + 0.35, y + 0.25);
      octx.restore();
    }
  }
  octx.restore();

  // Subtle archival fiber/grunge modulation in pure 2D Canvas (no extra WebGL2 context)
  if (fiberImg && recipe.tooth > 0) {
    octx.save();
    octx.globalCompositeOperation = 'destination-out';
    octx.globalAlpha = recipe.tooth;
    const ox = -(seed % Math.max(1, fiberImg.naturalWidth));
    const oy = -((seed >> 8) % Math.max(1, fiberImg.naturalHeight));
    octx.drawImage(fiberImg, ox, oy, Math.max(pw, fiberImg.naturalWidth), Math.max(ph, fiberImg.naturalHeight));
    octx.restore();
  }
  if (grungeImg && recipe.grunge > 0.05) {
    octx.save();
    octx.globalCompositeOperation = 'destination-out';
    octx.globalAlpha = recipe.grunge * 0.65;
    const ox = -((seed >> 4) % Math.max(1, grungeImg.naturalWidth));
    const oy = -((seed >> 12) % Math.max(1, grungeImg.naturalHeight));
    octx.drawImage(grungeImg, ox, oy, Math.max(pw, grungeImg.naturalWidth), Math.max(ph, grungeImg.naturalHeight));
    octx.restore();
  }

  const result: BakedInkBitmap = {
    src: outCanvas.toDataURL('image/png'),
    canvas: outCanvas,
    cssW,
    cssH,
  };

  // True LRU eviction: drop only the single oldest entry
  if (BITMAP_CACHE.size >= MAX_CACHE) {
    const oldestKey = BITMAP_CACHE.keys().next().value;
    if (oldestKey !== undefined) BITMAP_CACHE.delete(oldestKey);
  }
  BITMAP_CACHE.set(key, result);
  return result;
}
