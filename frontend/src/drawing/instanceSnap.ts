// GenTactix V2 frontend · 两实例拉电缆严格实例吸附与地图实景实体解析

import type { GroundObject, UnitState, Vec2 } from '../engine/types';
import { directiveLabel, type PromotedCommandGraphic } from './commandDirectiveTypes';

export interface SnapMapInstance {
  id: string;
  label: string;
  kind: 'unit' | 'ground_object' | 'pending_build';
  pos: Vec2;
}

export function resolveSnapInstanceAt(
  worldPos: Vec2,
  units: UnitState[],
  groundObjects: GroundObject[],
  promotedCommands: PromotedCommandGraphic[],
  radiusM = 24,
): SnapMapInstance | null {
  let best: SnapMapInstance | null = null;
  let bestDist = radiusM;

  for (const u of units) {
    if (!u.alive || u.team !== 'red') continue;
    const d = Math.hypot(worldPos.x - u.pos.x, worldPos.y - u.pos.y);
    if (d <= bestDist) {
      bestDist = d;
      best = { id: `unit:${u.id}`, label: u.name, kind: 'unit', pos: { ...u.pos } };
    }
  }

  for (const obj of groundObjects) {
    const d = Math.hypot(worldPos.x - obj.pos.x, worldPos.y - obj.pos.y);
    if (d <= bestDist) {
      bestDist = d;
      best = {
        id: `obj:${obj.id}`,
        label: obj.label || obj.kind,
        kind: 'ground_object',
        pos: { ...obj.pos },
      };
    }
  }

  for (const cmd of promotedCommands) {
    if (cmd.status === 'revoked' || cmd.directiveKind !== 'build_instance' || cmd.points.length === 0) {
      continue;
    }
    const pt = cmd.points[0]!;
    const d = Math.hypot(worldPos.x - pt.x, worldPos.y - pt.y);
    if (d <= bestDist) {
      bestDist = d;
      best = {
        id: `build:${cmd.id}`,
        label: directiveLabel(cmd.directiveKind, cmd.buildInstanceTemplate),
        kind: 'pending_build',
        pos: { ...pt },
      };
    }
  }

  return best;
}
