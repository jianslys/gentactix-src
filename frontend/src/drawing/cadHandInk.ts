// GenTactix V2 frontend · M 族 CAD 与战场标绘干铅笔/断墨粗糙边缘算法（确定性零闪烁）

import { Container, Graphics, Text } from 'pixi.js';
import type { Vec2 } from '../engine/types';
import { hexToPixiColor } from '../render/pixiDrawingHelpers';
import { createInkBakedLabelSprite, PIXI_FONT_PRINT } from '../render/pixiInkText';

/** 空间确定性噪声：基于世界坐标/累积弧长映射，缩放平移零闪烁，细微打散直线矢量边缘 */
function spatialJitter(dist: number, seed: number): number {
  return (
    Math.sin(dist * 0.47 + seed * 3.17) * 0.62 +
    Math.sin(dist * 1.19 + seed * 7.41) * 0.38
  );
}

/** 将直折线细分为带干铅笔微幅锯齿的有机折线（世界米制坐标） */
export function buildRoughInkPolyline(
  pts: Vec2[],
  seed: number,
  ampM: number,
  stepM: number,
): Vec2[] {
  if (pts.length < 2 || ampM <= 1e-4 || stepM <= 1e-4) return pts;
  const out: Vec2[] = [{ ...pts[0]! }];
  let accDist = 0;

  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (!Number.isFinite(len) || len < 1e-4) continue;

    const nx = -dy / len;
    const ny = dx / len;
    const steps = Math.max(1, Math.min(96, Math.ceil(len / stepM)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const distHere = accDist + len * t;
      // 端点处轻收拢以免多段连接撕裂
      const endTaper = s === steps ? 0.35 : 1;
      const off = spatialJitter(distHere, seed + i * 1.3) * ampM * endTaper;
      out.push({
        x: a.x + dx * t + nx * off,
        y: a.y + dy * t + ny * off,
      });
    }
    accDist += len;
  }
  return out;
}

/** 用粗糙蜡笔/铅笔双遍描边描绘世界折线（带实线底墨与微偏干粉擦痕） */
export function tracePolylineToGraphics(g: Graphics, pts: Vec2[]): void {
  if (pts.length < 2) return;
  g.moveTo(pts[0]!.x, pts[0]!.y);
  for (let i = 1; i < pts.length; i++) g.lineTo(pts[i]!.x, pts[i]!.y);
}

/** 绘制带不规则撕裂纸边的纸片底标（替代平滑的 g.rect()） */
export function drawRoughPaperTagBox(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  fillHex: number,
  fillAlpha: number,
  borderHex: number,
  seed: number,
): void {
  const stepX = Math.max(8, w / 5);
  const stepY = Math.max(5, h / 2);
  const pts: Vec2[] = [];

  for (let xx = x; xx <= x + w; xx += stepX) {
    pts.push({ x: xx, y: y + spatialJitter(xx + seed, seed) * 0.75 });
  }
  for (let yy = y; yy <= y + h; yy += stepY) {
    pts.push({ x: x + w + spatialJitter(yy + seed * 2, seed + 5) * 0.85, y: yy });
  }
  for (let xx = x + w; xx >= x; xx -= stepX) {
    pts.push({ x: xx, y: y + h + spatialJitter(xx + seed * 3, seed + 11) * 0.75 });
  }
  for (let yy = y + h; yy >= y; yy -= stepY) {
    pts.push({ x: x + spatialJitter(yy + seed * 4, seed + 17) * 0.85, y: yy });
  }

  g.poly(pts.flatMap((p) => [p.x, p.y]), true)
    .fill({ color: fillHex, alpha: fillAlpha })
    .stroke({ width: 1.25, color: borderHex, alpha: 0.92, join: 'bevel' });
}

/** 生成带有锯齿边与衬底铅字风味的轻量 Pixi 纸签徽章 */
export function appendRoughPixiBadge(
  labelLayer: Container,
  worldPos: Vec2,
  textStr: string,
  borderHexOrCss: number | string,
  inv: number,
  alpha = 1,
  fillHex = 0xeee6cf,
  seed = 19,
): void {
  const borderHex = typeof borderHexOrCss === 'string' ? hexToPixiColor(borderHexOrCss, 0x2c261f) : borderHexOrCss;
  const badge = new Container();
  badge.position.set(worldPos.x, worldPos.y);
  badge.scale.set(inv);
  badge.alpha = alpha;

  const baked = createInkBakedLabelSprite(textStr, {
    fontFamily: PIXI_FONT_PRINT,
    fontSize: 10,
    fill: '#1e1a15',
    seed,
  });
  const labelNode =
    baked ??
    (() => {
      const txt = new Text({
        text: textStr,
        style: {
          fontFamily: PIXI_FONT_PRINT,
          fontSize: 10,
          fontWeight: 'bold',
          fill: '#1e1a15',
        },
      });
      txt.anchor.set(0.5);
      return txt;
    })();
  const bw = Math.max(42, textStr.length * 6.8 + 12);
  const bg = new Graphics();
  drawRoughPaperTagBox(bg, -bw / 2, -8.5, bw, 17, fillHex, 0.96, borderHex, seed);
  badge.addChild(bg, labelNode);
  labelLayer.addChild(badge);
}
