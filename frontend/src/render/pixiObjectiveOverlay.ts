// GenTactix V2 frontend · L5 战略要点（ObjectiveSpec）占领圈与争夺状态渲染模块

import { type Container, type Graphics, Text } from 'pixi.js';
import type { ObjectivePoint } from '../engine/types';
import { drawDashedCircle } from './pixiDrawingHelpers';
import { PIXI_FONT_PRINT } from './pixiInkText';

export function drawObjectivesOverlay(
  g: Graphics,
  labelLayer: Container,
  objectives: ObjectivePoint[] | undefined,
  isTactical: boolean,
  inv: number,
): void {
  if (!objectives || objectives.length === 0) return;

  for (const obj of objectives) {
    const color =
      obj.owner === 'red'
        ? 0xb8342b
        : obj.owner === 'blue'
          ? 0x2b6cb0
          : 0xc89f55;
    const fillAlpha = obj.contested ? 0.16 : 0.10;

    g.circle(obj.center.x, obj.center.y, obj.radiusM).fill({ color, alpha: fillAlpha });
    if (obj.contested) {
      drawDashedCircle(g, obj.center.x, obj.center.y, obj.radiusM, 44);
      g.stroke({ width: 2.2 * inv, color: 0xf59e0b, alpha: 0.92 });
    } else {
      g.circle(obj.center.x, obj.center.y, obj.radiusM).stroke({ width: 1.6 * inv, color, alpha: 0.78 });
    }

    // 中心旗标菱形
    const s = 5.5 * inv;
    g.poly(
      [
        obj.center.x, obj.center.y - s,
        obj.center.x + s, obj.center.y,
        obj.center.x, obj.center.y + s,
        obj.center.x - s, obj.center.y,
      ],
      true,
    )
      .fill({ color, alpha: 0.9 })
      .stroke({ width: 1 * inv, color: isTactical ? 0x2b241c : 0xf4efe1 });

    const ownerTag = obj.contested
      ? '争夺中'
      : obj.owner === 'red'
        ? '红控'
        : obj.owner === 'blue'
          ? '蓝控'
          : '中立';
    const txt = new Text({
      text: `${obj.name} · ${ownerTag}`,
      style: {
        fontFamily: PIXI_FONT_PRINT,
        fontSize: 10.5,
        fontWeight: 'bold',
        fill: isTactical ? '#362e24' : '#f4eedc',
      },
    });
    txt.anchor.set(0.5, 1);
    txt.position.set(obj.center.x, obj.center.y - obj.radiusM - 4 * inv);
    txt.scale.set(inv);
    labelLayer.addChild(txt);
  }
}
