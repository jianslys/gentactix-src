// GenTactix V2 frontend · L5 指挥图例制式渲染器 + L6 局部切分选区与拉电缆预览
// 严格遵循 SPEC_COMMAND_DIRECTIVES_UX 第 3.2 节：不靠文字一眼分辨“是什么令、朝哪边、锁没锁”，零霓虹高亮与模糊。

import { Container, Graphics } from 'pixi.js';
import type { DraftSelectablePart, DraftSelectionState } from '../drawing/cadIntersectionSplit';
import { buildRoughInkPolyline, tracePolylineToGraphics, appendRoughPixiBadge } from '../drawing/cadHandInk';
import { pointInPolygon, pointToSegmentDist } from '../drawing/cadHitTest';
import { computeLockedShakeOffset } from '../drawing/cadGeometry';
import type { LockedShakeFeedback } from '../drawing/cadTypes';
import {
  directiveLabel,
  ROE_META,
  type AreaEventKind,
  type BuildInstanceTemplate,
  type PromotedCommandGraphic,
} from '../drawing/commandDirectiveTypes';
import type { UnitState, Vec2 } from '../engine/types';
import { drawDashedPolyline } from './pixiDrawingHelpers';

function commandPalette(cmd: PromotedCommandGraphic): { stroke: number; fill: number; borderCss: number } {
  if (cmd.status === 'revoking' || cmd.status === 'revoked') {
    return { stroke: 0x6e695f, fill: 0x857f74, borderCss: 0x6e695f };
  }
  switch (cmd.directiveKind) {
    case 'move':
    case 'patrol':
      return { stroke: 0x1b467a, fill: 0x285a96, borderCss: 0x1b467a };
    case 'retreat':
      return { stroke: 0x6b3e1b, fill: 0x8c5628, borderCss: 0x6b3e1b };
    case 'overwatch':
    case 'rest':
      return { stroke: 0x26543b, fill: 0x336d4d, borderCss: 0x26543b };
    case 'fire':
    case 'lay_mines':
    case 'demine':
      return { stroke: 0x8f241e, fill: 0xa62f28, borderCss: 0x8f241e };
    case 'medical':
      return { stroke: 0x9b2c24, fill: 0xb8372e, borderCss: 0x9b2c24 };
    case 'build_instance':
    case 'lay_cable':
    case 'construct':
    case 'resupply':
    default:
      return { stroke: 0x3c342b, fill: 0x574b3e, borderCss: 0x3c342b };
  }
}

function polylineMidAndNormal(pts: Vec2[], frontSide: 1 | -1): { mid: Vec2; normal: Vec2 } {
  if (pts.length === 0) return { mid: { x: 0, y: 0 }, normal: { x: 0, y: -1 } };
  if (pts.length === 1) return { mid: { ...pts[0]! }, normal: { x: 0, y: -frontSide } };
  const midIdx = Math.floor((pts.length - 1) * 0.5);
  const a = pts[midIdx]!;
  const b = pts[midIdx + 1] ?? pts[midIdx]!;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.max(1e-3, Math.hypot(dx, dy));
  return {
    mid: { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 },
    normal: { x: (-dy / len) * frontSide, y: (dx / len) * frontSide },
  };
}

function drawFrontTeethAlongPolyline(
  g: Graphics,
  pts: Vec2[],
  kind: 'move' | 'retreat' | 'overwatch',
  frontSide: 1 | -1,
  inv: number,
  color: number,
  alpha: number,
  offset: Vec2,
): void {
  const stepM = 28 * inv;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = { x: pts[i]!.x + offset.x, y: pts[i]!.y + offset.y };
    const b = { x: pts[i + 1]!.x + offset.x, y: pts[i + 1]!.y + offset.y };
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len < 6) continue;
    const tx = dx / len;
    const ty = dy / len;
    const nx = -ty * frontSide;
    const ny = tx * frontSide;
    const count = Math.max(1, Math.floor(len / stepM));

    for (let k = 0; k < count; k++) {
      const f = (k + 0.5) / count;
      const cx = a.x + dx * f;
      const cy = a.y + dy * f;

      if (kind === 'move') {
        // 实心推进冲击尖头指向正面一侧
        const tipX = cx + nx * 10 * inv;
        const tipY = cy + ny * 10 * inv;
        const w = 5.5 * inv;
        g.poly(
          [tipX, tipY, cx - tx * w, cy - ty * w, cx + tx * w, cy + ty * w],
          true,
        ).fill({ color, alpha: 0.92 * alpha });
      } else if (kind === 'retreat') {
        // 空心折返退却齿（指向正面侧但带空心 V 折返钩）
        const tipX = cx + nx * 9 * inv;
        const tipY = cy + ny * 9 * inv;
        const w = 5 * inv;
        g.moveTo(cx - tx * w, cy - ty * w)
          .lineTo(tipX, tipY)
          .lineTo(cx + tx * w, cy + ty * w)
          .lineTo(cx - tx * w, cy - ty * w)
          .stroke({ width: 1.5 * inv, color, alpha });
      } else {
        // 警戒弧形半圆哨齿（向正面凸起）
        const r = 6.5 * inv;
        const ang = Math.atan2(ny, nx);
        const segPts: Vec2[] = [];
        for (let s = 0; s <= 10; s++) {
          const theta = ang - Math.PI * 0.45 + (Math.PI * 0.9 * s) / 10;
          segPts.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
        }
        tracePolylineToGraphics(g, segPts);
        g.stroke({ width: 1.7 * inv, color, alpha });
      }
    }
  }
}

function drawBuildTemplateGhost(
  g: Graphics,
  p: Vec2,
  tpl: BuildInstanceTemplate,
  inv: number,
  color: number,
  alpha: number,
): void {
  const s = 9 * inv;
  if (tpl === 'heavy_weapon') {
    g.circle(p.x, p.y, s * 0.72).stroke({ width: 1.8 * inv, color, alpha });
    g.moveTo(p.x - s * 0.7, p.y + s * 0.65).lineTo(p.x, p.y - s * 0.8).lineTo(p.x + s * 0.7, p.y + s * 0.65);
    g.moveTo(p.x, p.y - s * 0.3).lineTo(p.x, p.y - s * 1.35);
    g.stroke({ width: 1.8 * inv, color, alpha });
  } else if (tpl === 'bunker') {
    const pts = [
      p.x - s, p.y + s * 0.7,
      p.x - s * 1.15, p.y - s * 0.3,
      p.x, p.y - s,
      p.x + s * 1.15, p.y - s * 0.3,
      p.x + s, p.y + s * 0.7,
    ];
    g.poly(pts, true).fill({ color, alpha: 0.14 * alpha }).stroke({ width: 2 * inv, color, alpha });
  } else if (tpl === 'foxhole') {
    g.moveTo(p.x - s, p.y - s * 0.4)
      .lineTo(p.x - s, p.y + s * 0.6)
      .lineTo(p.x + s, p.y + s * 0.6)
      .lineTo(p.x + s, p.y - s * 0.4)
      .stroke({ width: 2.1 * inv, color, alpha });
  } else {
    // radio_post
    g.moveTo(p.x, p.y + s * 0.9).lineTo(p.x, p.y - s * 1.1);
    g.moveTo(p.x - s * 0.6, p.y - s * 0.7).lineTo(p.x + s * 0.6, p.y - s * 0.7);
    g.stroke({ width: 1.8 * inv, color, alpha });
    g.circle(p.x, p.y - s * 1.1, 3 * inv).fill({ color, alpha });
  }
}

function drawPointCommandMark(
  g: Graphics,
  p: Vec2,
  cmd: PromotedCommandGraphic,
  inv: number,
  color: number,
  alpha: number,
): void {
  const r = 8.5 * inv;
  if (cmd.directiveKind === 'build_instance') {
    drawBuildTemplateGhost(g, p, cmd.buildInstanceTemplate ?? 'foxhole', inv, color, alpha);
    return;
  }
  if (cmd.directiveKind === 'fire') {
    const ext = r * 1.45;
    g.circle(p.x, p.y, r).stroke({ width: 1.9 * inv, color, alpha });
    if (cmd.weaponClass === 'heavy') {
      g.circle(p.x, p.y, r * 0.52).stroke({ width: 1.5 * inv, color, alpha });
    }
    g.moveTo(p.x - ext, p.y).lineTo(p.x + ext, p.y);
    g.moveTo(p.x, p.y - ext).lineTo(p.x, p.y + ext);
    g.stroke({ width: 1.5 * inv, color, alpha });
    return;
  }
  if (cmd.directiveKind === 'overwatch') {
    g.poly([p.x, p.y - r, p.x - r * 0.9, p.y + r * 0.75, p.x + r * 0.9, p.y + r * 0.75], true)
      .fill({ color, alpha: 0.14 * alpha })
      .stroke({ width: 1.9 * inv, color, alpha });
    return;
  }
  if (cmd.directiveKind === 'retreat') {
    g.circle(p.x, p.y, r).stroke({ width: 1.7 * inv, color, alpha });
    g.moveTo(p.x + r * 0.5, p.y - r * 0.4)
      .lineTo(p.x - r * 0.45, p.y)
      .lineTo(p.x + r * 0.5, p.y + r * 0.4)
      .stroke({ width: 1.7 * inv, color, alpha });
    return;
  }
  // move 集结双圈点
  g.circle(p.x, p.y, r).stroke({ width: 1.9 * inv, color, alpha });
  g.circle(p.x, p.y, r * 0.42).fill({ color, alpha });
}

function drawAreaHatching(
  g: Graphics,
  poly: Vec2[],
  kind: AreaEventKind,
  inv: number,
  color: number,
  alpha: number,
): void {
  if (poly.length < 3) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of poly) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  const spacing = (kind === 'lay_mines' || kind === 'demine' ? 22 : 18) * inv;
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;

  // 斜纹 / 十字 / 地雷点阵仅采样多边形内部点（零霓虹色）
  for (let y = minY + spacing * 0.5; y < maxY; y += spacing) {
    for (let x = minX + spacing * 0.5; x < maxX; x += spacing) {
      if (!pointInPolygon({ x, y }, poly)) continue;
      const s = 3.5 * inv;
      if (kind === 'medical') {
        g.moveTo(x - s, y).lineTo(x + s, y);
        g.moveTo(x, y - s).lineTo(x, y + s);
      } else if (kind === 'demine') {
        g.moveTo(x - s, y - s).lineTo(x + s, y + s);
        g.moveTo(x - s, y + s).lineTo(x + s, y - s);
      } else if (kind === 'lay_mines') {
        g.poly([x, y - s, x - s * 0.85, y + s * 0.7, x + s * 0.85, y + s * 0.7], true);
      } else if (kind === 'construct' || kind === 'resupply') {
        g.moveTo(x - s, y + s).lineTo(x + s, y - s);
      } else if (kind === 'patrol') {
        g.circle(x, y, 1.8 * inv);
      }
    }
  }
  g.stroke({ width: 1.2 * inv, color, alpha: 0.45 * alpha });
  if (kind === 'patrol') g.fill({ color, alpha: 0.42 * alpha });
  if (kind === 'rest') {
    const r = 7 * inv;
    g.circle(cx, cy, r).stroke({ width: 1.2 * inv, color, alpha: 0.55 * alpha });
  }
}

export function drawPromotedCommandLegends(
  g: Graphics,
  labelLayer: Container,
  commands: PromotedCommandGraphic[],
  units: UnitState[],
  opts: {
    invScale: number;
    focusedWaveId: string | 'all';
    highlightedCommandId?: string | null;
    lockedShake?: LockedShakeFeedback | null;
    nowMs?: number;
  },
): void {
  const inv = opts.invScale;
  const nowMs = opts.nowMs ?? Date.now();
  const unitMap = new Map(units.map((u) => [u.id, u]));

  for (let i = 0; i < commands.length; i++) {
    const cmd = commands[i]!;
    if (cmd.status === 'revoked' || cmd.points.length === 0) continue;

    const pal = commandPalette(cmd);
    const waveMatch =
      opts.focusedWaveId === 'all' ||
      cmd.targetTable === 'aux_command_ledger' ||
      cmd.waveId === opts.focusedWaveId;
    const isRevoking = cmd.status === 'revoking';
    const baseAlpha = isRevoking ? 0.42 : waveMatch ? 0.96 : 0.3;
    const shake = computeLockedShakeOffset(opts.lockedShake ?? null, cmd.id, nowMs, inv);
    const pts = cmd.points.map((p) => ({ x: p.x + shake.x, y: p.y + shake.y }));
    const isHl = opts.highlightedCommandId === cmd.id;
    const isLocked = cmd.status === 'signed_locked';
    const strokeW = (isLocked ? 3.2 : 2.3) * inv;

    if (cmd.geometryKind === 'polyline' && pts.length >= 2) {
      const rough = buildRoughInkPolyline(pts, i * 19 + 5, 0.55 * inv, 10 * inv);
      if (isHl) {
        tracePolylineToGraphics(g, rough);
        g.stroke({ width: strokeW + 4.5 * inv, color: 0xd97706, alpha: 0.48 });
      }
      if (cmd.status === 'draft_promoted') {
        drawDashedPolyline(g, rough, 9 * inv, 5 * inv);
      } else {
        tracePolylineToGraphics(g, rough);
      }
      g.stroke({ width: strokeW, color: pal.stroke, alpha: baseAlpha, cap: 'butt', join: 'bevel' });
      if (cmd.directiveKind === 'move' || cmd.directiveKind === 'retreat' || cmd.directiveKind === 'overwatch') {
        drawFrontTeethAlongPolyline(
          g,
          pts,
          cmd.directiveKind,
          cmd.frontSide ?? 1,
          inv,
          pal.stroke,
          baseAlpha,
          { x: 0, y: 0 },
        );
      }
      const { mid, normal } = polylineMidAndNormal(pts, cmd.frontSide ?? 1);
      const unitNames = cmd.unitIds.map((id) => unitMap.get(id)?.name ?? `U#${id}`).join('/');
      const lbl = `${directiveLabel(cmd.directiveKind, cmd.buildInstanceTemplate, cmd.weaponClass)}${unitNames ? ` · ${unitNames}` : ''}${isLocked ? ' 🔒' : ''} [${ROE_META[cmd.doctrine.roe]}]`;
      appendRoughPixiBadge(labelLayer, { x: mid.x + normal.x * 16 * inv, y: mid.y + normal.y * 16 * inv }, lbl, pal.borderCss, inv, baseAlpha, 0xf2ebd6, i * 13 + 3);
    } else if (cmd.geometryKind === 'cable_link' && pts.length >= 2) {
      const a = pts[0]!;
      const b = pts[1]!;
      drawDashedPolyline(g, [a, b], 8 * inv, 6 * inv);
      g.stroke({ width: 2.2 * inv, color: pal.stroke, alpha: baseAlpha });
      g.circle(a.x, a.y, 4.5 * inv).stroke({ width: 1.8 * inv, color: pal.stroke, alpha: baseAlpha });
      g.circle(b.x, b.y, 4.5 * inv).stroke({ width: 1.8 * inv, color: pal.stroke, alpha: baseAlpha });
      const mid = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
      const s = 6 * inv;
      g.moveTo(mid.x - s, mid.y - s * 0.6)
        .lineTo(mid.x + s * 0.2, mid.y - s * 0.1)
        .lineTo(mid.x - s * 0.2, mid.y + s * 0.3)
        .lineTo(mid.x + s, mid.y + s * 0.8)
        .stroke({ width: 2 * inv, color: 0xb82924, alpha: baseAlpha });
      const lbl = isRevoking ? '⚡拉电缆 [撤除传达中]' : '⚡拉电缆';
      appendRoughPixiBadge(labelLayer, { x: mid.x, y: mid.y - 14 * inv }, lbl, pal.borderCss, inv, baseAlpha, 0xf2ebd6, i * 17 + 7);
    } else if (cmd.geometryKind === 'point') {
      const p = pts[0]!;
      if (isHl) g.circle(p.x, p.y, 15 * inv).stroke({ width: 2.5 * inv, color: 0xd97706, alpha: 0.7 });
      drawPointCommandMark(g, p, cmd, inv, pal.stroke, baseAlpha);
      const unitNames = cmd.unitIds.map((id) => unitMap.get(id)?.name ?? `U#${id}`).join('/');
      const lbl = `${directiveLabel(cmd.directiveKind, cmd.buildInstanceTemplate, cmd.weaponClass)}${unitNames ? ` · ${unitNames}` : ''}${isLocked ? ' 🔒' : isRevoking ? ' [撤除中]' : ''}`;
      appendRoughPixiBadge(labelLayer, { x: p.x, y: p.y + 18 * inv }, lbl, pal.borderCss, inv, baseAlpha, 0xf2ebd6, i * 23 + 9);
    } else if (cmd.geometryKind === 'polygon' && pts.length >= 3) {
      const closed = [...pts, pts[0]!];
      if (isHl) {
        g.poly(pts.flatMap((p) => [p.x, p.y]), true).stroke({ width: strokeW + 4 * inv, color: 0xd97706, alpha: 0.5 });
      }
      g.poly(pts.flatMap((p) => [p.x, p.y]), true).fill({ color: pal.fill, alpha: 0.08 * baseAlpha });
      drawAreaHatching(g, pts, cmd.directiveKind as AreaEventKind, inv, pal.stroke, baseAlpha);
      if (cmd.status === 'draft_promoted' || isRevoking) {
        drawDashedPolyline(g, closed, 8 * inv, 6 * inv);
      } else {
        tracePolylineToGraphics(g, closed);
      }
      g.stroke({ width: strokeW, color: pal.stroke, alpha: baseAlpha, cap: 'butt', join: 'bevel' });
      const cx = pts.reduce((acc, p) => acc + p.x, 0) / pts.length;
      const cy = pts.reduce((acc, p) => acc + p.y, 0) / pts.length;
      const unitNames = cmd.unitIds.map((id) => unitMap.get(id)?.name ?? `U#${id}`).join('/');
      const lbl = `${directiveLabel(cmd.directiveKind)}${unitNames ? ` · ${unitNames}` : ''}${isRevoking ? ' [撤除中]' : ''}`;
      appendRoughPixiBadge(labelLayer, { x: cx, y: cy }, lbl, pal.borderCss, inv, baseAlpha, 0xf2ebd6, i * 31 + 11);
    }
  }
}

export function drawDraftPartHighlights(
  g: Graphics,
  hoveredPart: DraftSelectablePart | null,
  selection: DraftSelectionState,
  cableOrigin: Vec2 | null,
  cursorWorld: Vec2 | undefined,
  inv: number,
): void {
  if (hoveredPart) {
    if (hoveredPart.kind === 'point_part') {
      g.circle(hoveredPart.pos.x, hoveredPart.pos.y, 10 * inv).stroke({ width: 2 * inv, color: 0xd97706, alpha: 0.85 });
    } else if (hoveredPart.kind === 'line_part') {
      const hPts = hoveredPart.points && hoveredPart.points.length >= 2 ? hoveredPart.points : [hoveredPart.start, hoveredPart.end];
      tracePolylineToGraphics(g, hPts);
      g.stroke({ width: 5.5 * inv, color: 0xd97706, alpha: 0.55 });
    } else if (hoveredPart.kind === 'area_part' && hoveredPart.points.length >= 3) {
      g.poly(hoveredPart.points.flatMap((p) => [p.x, p.y]), true)
        .fill({ color: 0xd97706, alpha: 0.14 })
        .stroke({ width: 2.5 * inv, color: 0xd97706, alpha: 0.85 });
    }
  }

  if (selection.category === 'line') {
    for (const seg of selection.segments) {
      const sPts = seg.points && seg.points.length >= 2 ? seg.points : [seg.start, seg.end];
      tracePolylineToGraphics(g, sPts);
      g.stroke({ width: 6 * inv, color: 0xb82924, alpha: 0.65 });
      g.circle(seg.start.x, seg.start.y, 3.8 * inv).fill({ color: 0xb82924, alpha: 0.9 });
      g.circle(seg.end.x, seg.end.y, 3.8 * inv).fill({ color: 0xb82924, alpha: 0.9 });
    }
  } else if (selection.category === 'point' && selection.point) {
    const p = selection.point.pos;
    g.circle(p.x, p.y, 12 * inv).stroke({ width: 2.4 * inv, color: 0xb82924, alpha: 0.9 });
  } else if (selection.category === 'area' && selection.area && selection.area.points.length >= 3) {
    g.poly(selection.area.points.flatMap((p) => [p.x, p.y]), true)
      .fill({ color: 0xb82924, alpha: 0.15 })
      .stroke({ width: 3 * inv, color: 0xb82924, alpha: 0.9 });
  }

  if (cableOrigin && cursorWorld) {
    drawDashedPolyline(g, [cableOrigin, cursorWorld], 8 * inv, 5 * inv);
    g.stroke({ width: 2.2 * inv, color: 0xb82924, alpha: 0.9 });
    g.circle(cableOrigin.x, cableOrigin.y, 7 * inv).stroke({ width: 2 * inv, color: 0xb82924 });
  }
}

export function hitTestPromotedCommand(
  commands: PromotedCommandGraphic[],
  worldPos: Vec2,
  toleranceM = 18,
): PromotedCommandGraphic | null {
  for (let i = commands.length - 1; i >= 0; i--) {
    const cmd = commands[i]!;
    if (cmd.status === 'revoked' || cmd.points.length === 0) continue;
    if (cmd.geometryKind === 'point') {
      if (Math.hypot(worldPos.x - cmd.points[0]!.x, worldPos.y - cmd.points[0]!.y) <= toleranceM) {
        return cmd;
      }
    } else if (cmd.geometryKind === 'cable_link' && cmd.points.length >= 2) {
      if (pointToSegmentDist(worldPos, cmd.points[0]!, cmd.points[1]!) <= toleranceM) return cmd;
    } else if (cmd.geometryKind === 'polyline') {
      for (let k = 0; k < cmd.points.length - 1; k++) {
        if (pointToSegmentDist(worldPos, cmd.points[k]!, cmd.points[k + 1]!) <= toleranceM) return cmd;
      }
    } else if (cmd.geometryKind === 'polygon' && cmd.points.length >= 3) {
      if (pointInPolygon(worldPos, cmd.points)) return cmd;
      for (let k = 0; k < cmd.points.length; k++) {
        const a = cmd.points[k]!;
        const b = cmd.points[(k + 1) % cmd.points.length]!;
        if (pointToSegmentDist(worldPos, a, b) <= toleranceM) return cmd;
      }
    }
  }
  return null;
}
