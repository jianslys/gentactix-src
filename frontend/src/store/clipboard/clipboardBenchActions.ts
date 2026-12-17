// GenTactix V2 frontend · F1.Z2 工作台与 O1A 钱包私物搬移/折叠动作

import { clampF1BenchPos } from './clipboardInitial';
import type { FieldClipboardStoreState } from './clipboardTypes';

/** 将文书放到 F1.Z2 工作台（默认展开态，支持指定落点） */
export function placeSlipOnBench(
  state: FieldClipboardStoreState,
  instanceId: string,
  pos?: { x: number; y: number },
): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId
        ? {
            ...s,
            state: 'stowed',
            stowContainer: 'f1_z2',
            slottedId: undefined,
            returning: false,
            benchPos: pos ? clampF1BenchPos(pos.x, pos.y) : s.benchPos,
            benchZ: nextStackZ,
            folded: false,
          }
        : s,
    ),
  };
}

export function moveBenchSlip(
  state: FieldClipboardStoreState,
  instanceId: string,
  x: number,
  y: number,
): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId ? { ...s, benchPos: clampF1BenchPos(x, y), benchZ: nextStackZ } : s,
    ),
  };
}

export function toggleBenchSlipFolded(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId ? { ...s, folded: !s.folded, benchZ: nextStackZ } : s,
    ),
  };
}

/** 将 O1A 钱包内的钱或个人私物移至 F1.Z2 工作台（真搬走） */
export function placeMiscOnBench(
  state: FieldClipboardStoreState,
  itemId: string,
  pos?: { x: number; y: number },
): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    walletMiscItems: state.walletMiscItems.map((m) =>
      m.id === itemId
        ? {
            ...m,
            location: 'f1_z2',
            benchPos: pos ? clampF1BenchPos(pos.x, pos.y) : m.benchPos,
            benchZ: nextStackZ,
          }
        : m,
    ),
  };
}

export function returnMiscToWallet(state: FieldClipboardStoreState, itemId: string): FieldClipboardStoreState {
  return {
    ...state,
    walletMiscItems: state.walletMiscItems.map((m) =>
      m.id === itemId ? { ...m, location: 'o1a_wallet' } : m,
    ),
  };
}

export function moveBenchMisc(
  state: FieldClipboardStoreState,
  itemId: string,
  x: number,
  y: number,
): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    walletMiscItems: state.walletMiscItems.map((m) =>
      m.id === itemId ? { ...m, benchPos: clampF1BenchPos(x, y), benchZ: nextStackZ } : m,
    ),
  };
}

export function toggleBenchMiscFolded(state: FieldClipboardStoreState, itemId: string): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    walletMiscItems: state.walletMiscItems.map((m) =>
      m.id === itemId ? { ...m, folded: !m.folded, benchZ: nextStackZ } : m,
    ),
  };
}
