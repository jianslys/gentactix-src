// GenTactix V2 frontend · A1 PR 多轨时间线分层分组与车道排布计算

import type { TacticalWave } from '../drawing/cadTypes';
import {
  parseClockSec,
  type PromotedCommandGraphic,
} from '../drawing/commandDirectiveTypes';
import type { UnitState } from '../engine/types';

export interface ClipRenderItem {
  cmd: PromotedCommandGraphic;
  unitId: number;
  waveIndex: number;
  locked: boolean;
  startSec: number;
  endSec?: number;
  leftPct: number;
  widthPct: number;
  lane: number;
}

export interface WaveSubTrackGroup {
  waveId: string;
  waveIndex: number;
  waveLocked: boolean;
  items: ClipRenderItem[];
  laneCount: number;
}

export interface UnitTrackRowGroup {
  unit: UnitState;
  subTracks: WaveSubTrackGroup[];
}

function packLaneItems(items: ClipRenderItem[]): number {
  items.sort((a, b) => a.startSec - b.startSec || a.waveIndex - b.waveIndex);
  const laneRightEdge: number[] = [];
  for (const item of items) {
    const rightEdge = item.leftPct + Math.max(item.widthPct, 14);
    let assigned = laneRightEdge.findIndex((edge) => edge <= item.leftPct + 0.5);
    if (assigned < 0) {
      assigned = laneRightEdge.length;
      laneRightEdge.push(rightEdge);
    } else {
      laneRightEdge[assigned] = rightEdge;
    }
    item.lane = assigned;
  }
  return Math.max(1, laneRightEdge.length);
}

/** 按单位拆行；第1页总表在单位内部严格按 W1在上、W2在下仅显示实际有指令的波次子轨 */
export function buildUnitTrackRowGroups(params: {
  mode: 'master' | 'single_wave';
  friendlyUnits: UnitState[];
  scopedCommands: PromotedCommandGraphic[];
  waves: TacticalWave[];
  waveMap: Map<string, TacticalWave>;
  activeWave: TacticalWave | null;
  rangeStartSec: number;
  rangeEndSec: number;
  spanSec: number;
}): UnitTrackRowGroup[] {
  const {
    mode,
    friendlyUnits,
    scopedCommands,
    waves,
    waveMap,
    activeWave,
    rangeStartSec,
    rangeEndSec,
    spanSec,
  } = params;

  const sortedWaves = [...waves].sort((a, b) => a.index - b.index);

  return friendlyUnits.map((u) => {
    const byWave = new Map<string, { waveIndex: number; waveLocked: boolean; items: ClipRenderItem[] }>();

    for (const cmd of scopedCommands) {
      if (!cmd.unitIds.includes(u.id)) continue;
      const wave = cmd.waveId ? waveMap.get(cmd.waveId) : sortedWaves[0];
      const wId = wave?.id ?? cmd.waveId ?? 'wave-1';
      const wIdx = wave?.index ?? 1;
      const locked = cmd.status === 'signed_locked' || Boolean(wave?.locked);
      const waveDefaultStart = parseClockSec(wave?.startTimeText, rangeStartSec);
      const sched = cmd.unitSchedules?.[u.id];
      const startSec = sched ? sched.startSec : parseClockSec(cmd.startTimeText, waveDefaultStart);
      const isLightFire = cmd.directiveKind === 'fire' && cmd.weaponClass !== 'heavy';
      const endSec = isLightFire ? (sched?.endSec ?? Math.min(rangeEndSec, startSec + 64)) : undefined;
      const clampedStart = Math.max(rangeStartSec, Math.min(rangeEndSec - 16, startSec));
      const leftPct = Math.max(0, Math.min(88, ((clampedStart - rangeStartSec) / spanSec) * 100));
      const widthPct =
        endSec !== undefined
          ? Math.max(10, Math.min(100 - leftPct, ((Math.max(startSec + 16, endSec) - clampedStart) / spanSec) * 100))
          : 14;

      const entry = byWave.get(wId) ?? { waveIndex: wIdx, waveLocked: Boolean(wave?.locked), items: [] };
      entry.items.push({
        cmd,
        unitId: u.id,
        waveIndex: wIdx,
        locked,
        startSec,
        endSec,
        leftPct,
        widthPct,
        lane: 0,
      });
      byWave.set(wId, entry);
    }

    if (mode === 'single_wave' && activeWave) {
      const entry = byWave.get(activeWave.id);
      if (!entry || entry.items.length === 0) return { unit: u, subTracks: [] };
      const laneCount = packLaneItems(entry.items);
      return {
        unit: u,
        subTracks: [
          {
            waveId: activeWave.id,
            waveIndex: activeWave.index,
            waveLocked: activeWave.locked,
            items: entry.items,
            laneCount,
          },
        ],
      };
    }

    const subTracks: WaveSubTrackGroup[] = [];
    const orderedKeys = Array.from(byWave.entries()).sort((a, b) => a[1].waveIndex - b[1].waveIndex);
    for (const [waveId, bucket] of orderedKeys) {
      if (bucket.items.length === 0) continue;
      const laneCount = packLaneItems(bucket.items);
      subTracks.push({
        waveId,
        waveIndex: bucket.waveIndex,
        waveLocked: bucket.waveLocked,
        items: bucket.items,
        laneCount,
      });
    }

    return { unit: u, subTracks };
  });
}
