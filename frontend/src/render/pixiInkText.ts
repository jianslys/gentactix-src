// GenTactix V2 frontend · PixiJS 画布铅印/打字机字体栈与 WebGL2 节点烘焙贴图精灵

import { Sprite, Texture, type TextStyleOptions } from 'pixi.js';
import { bakeInkBitmap, subscribeInkBaker } from '../ui/inkBaker';

export const PIXI_FONT_PRINT =
  '"Huiwen-mincho", "Noto Serif SC", "Songti SC", "STSong", Georgia, serif';

export const PIXI_FONT_TYPEWRITER =
  '"Special Elite", "Courier Prime", "Huiwen-mincho", monospace';

export const PIXI_GROUND_LABEL_STYLE: TextStyleOptions = {
  fontFamily: PIXI_FONT_PRINT,
  fontSize: 10.5,
  fill: '#f2ead6',
  stroke: { color: '#141916', width: 1.4 },
};

export const PIXI_UNIT_ECHELON_STYLE: TextStyleOptions = {
  fontFamily: PIXI_FONT_TYPEWRITER,
  fontSize: 9.5,
  fontWeight: 'bold',
  fill: '#f3ecd8',
  stroke: { color: '#141916', width: 1.2 },
};

export const PIXI_UNIT_NAME_STYLE: TextStyleOptions = {
  fontFamily: PIXI_FONT_PRINT,
  fontSize: 11,
  fontWeight: 'normal',
  fill: '#f5f0e3',
  stroke: { color: '#141916', width: 1.4 },
};

export const PIXI_UNIT_SUB_STYLE: TextStyleOptions = {
  fontFamily: PIXI_FONT_TYPEWRITER,
  fontSize: 8.5,
  fill: '#dce0da',
  stroke: { color: '#141916', width: 1.1 },
};

const BAKED_CACHE = new Map<string, Texture>();
const MAX_BAKED_CACHE = 256;

export function onArchivalFontsLoaded(callback: () => void): () => void {
  return subscribeInkBaker(callback);
}

export function clearBakedInkTextCache(): void {
  for (const tex of BAKED_CACHE.values()) {
    try {
      tex.destroy(true);
    } catch {
      // ignore cleanup race
    }
  }
  BAKED_CACHE.clear();
}

export function createInkBakedLabelSprite(
  text: string,
  opts: {
    fontFamily?: string;
    fontSize?: number;
    fill?: string;
    seed?: number;
  } = {},
): Sprite | null {
  const fontFamily = opts.fontFamily ?? PIXI_FONT_PRINT;
  const fontSize = opts.fontSize ?? 11;
  const fill = opts.fill ?? '#1e1a15';
  const seed = opts.seed ?? 17;
  const key = `${text}|${fontFamily}|${fontSize}|${fill}|${seed}`;

  let tex = BAKED_CACHE.get(key);
  if (!tex) {
    const baked = bakeInkBitmap({
      text,
      role: 'title',
      fontCss: `700 ${fontSize}px ${fontFamily}`,
      fontSizePx: fontSize,
      lineHeightPx: Math.round(fontSize * 1.35),
      color: fill,
      maxWidthPx: Math.max(88, text.length * fontSize + 16),
      align: 'center',
      seedKey: key,
    });
    if (!baked?.canvas) return null;
    if (BAKED_CACHE.size >= MAX_BAKED_CACHE) clearBakedInkTextCache();
    tex = Texture.from(baked.canvas);
    BAKED_CACHE.set(key, tex);
  }

  const sp = new Sprite(tex);
  sp.anchor.set(0.5);
  sp.scale.set(1 / 3);
  return sp;
}
