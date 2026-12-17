// GenTactix V2 frontend · 文书流转、签字、盘查结算与快条生成动作

import { SLIP_BY_ID, type BlankSlipId, type ExternalStampDept } from '../../ui/FieldSlipCatalog';
import {
  clampDeskPos,
  clampF1BenchPos,
  defaultDeskPos,
  scatterStackPos,
} from './clipboardInitial';
import type {
  FieldClipboardStoreState,
  FieldSlipInstance,
  SlipStowContainer,
} from './clipboardTypes';

export function openSlipInstance(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const openCount = state.slips.filter((s) => s.state === 'open').length;
  const nextZ = state.topZIndex + 1;
  return {
    ...state,
    topZIndex: nextZ,
    slips: state.slips.map((s) => {
      if (s.instanceId !== instanceId) return s;
      const alreadyOpen = s.state === 'open';
      return {
        ...s,
        state: 'open',
        slottedId: undefined,
        returning: false,
        zIndex: nextZ,
        deskPos: alreadyOpen ? s.deskPos : defaultDeskPos(openCount),
      };
    }),
  };
}

export function moveStowedSlip(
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
      s.instanceId === instanceId
        ? { ...s, stackPos: { x: Math.round(x), y: Math.round(y) }, stackZ: nextStackZ }
        : s,
    ),
  };
}

export function raiseStowedSlip(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) => (s.instanceId === instanceId ? { ...s, stackZ: nextStackZ } : s)),
  };
}

export function startReturningSlip(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  return {
    ...state,
    slips: state.slips.map((s) => (s.instanceId === instanceId ? { ...s, returning: true } : s)),
  };
}

export function stowSlipInstance(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId
        ? { ...s, state: 'stowed', slottedId: undefined, returning: false, stackZ: nextStackZ }
        : s,
    ),
  };
}

export function focusSlipInstance(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const nextZ = state.topZIndex + 1;
  return {
    ...state,
    topZIndex: nextZ,
    slips: state.slips.map((s) => (s.instanceId === instanceId ? { ...s, zIndex: nextZ } : s)),
  };
}

export function moveSlipInstance(
  state: FieldClipboardStoreState,
  instanceId: string,
  x: number,
  y: number,
): FieldClipboardStoreState {
  const clamped = clampDeskPos(x, y);
  return {
    ...state,
    slips: state.slips.map((s) => (s.instanceId === instanceId ? { ...s, deskPos: clamped } : s)),
  };
}

export function updateSlipField(
  state: FieldClipboardStoreState,
  instanceId: string,
  fieldId: string,
  value: string,
): FieldClipboardStoreState {
  return {
    ...state,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId ? { ...s, fields: { ...s.fields, [fieldId]: value } } : s,
    ),
  };
}

export function updateSlipBody(
  state: FieldClipboardStoreState,
  instanceId: string,
  bodyText: string,
): FieldClipboardStoreState {
  return {
    ...state,
    slips: state.slips.map((s) => (s.instanceId === instanceId ? { ...s, bodyText } : s)),
  };
}

export function signSlipInstance(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  return {
    ...state,
    slips: state.slips.map((s) => {
      if (s.instanceId !== instanceId || s.oneWayMeasure) return s;
      const scatter = scatterStackPos(s.stackZ + 1, true);
      return {
        ...s,
        signed: true,
        stowContainer: s.state === 'stowed' && s.stowContainer === 'f1_z2' ? 'f1_z2' : 'o1a_wallet',
        stackPos: scatter.pos,
        stackRot: scatter.rot,
      };
    }),
  };
}

export function transferSlipContainer(
  state: FieldClipboardStoreState,
  instanceId: string,
  targetContainer: SlipStowContainer,
  benchPos?: { x: number; y: number },
): FieldClipboardStoreState {
  const nextStackZ = state.topStackZ + 1;
  const scatter = scatterStackPos(nextStackZ, targetContainer === 'o1a_wallet');
  return {
    ...state,
    topStackZ: nextStackZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId
        ? {
            ...s,
            state: 'stowed',
            stowContainer: targetContainer,
            archivedOnP1: targetContainer === 'o1_p1' ? s.archivedOnP1 : false,
            slottedId: undefined,
            returning: false,
            stackPos: scatter.pos,
            stackRot: scatter.rot,
            stackZ: nextStackZ,
            benchPos:
              targetContainer === 'f1_z2'
                ? benchPos
                  ? clampF1BenchPos(benchPos.x, benchPos.y)
                  : s.benchPos
                : s.benchPos,
            benchZ: targetContainer === 'f1_z2' ? nextStackZ : s.benchZ,
            folded: targetContainer === 'f1_z2' ? false : s.folded,
          }
        : s,
    ),
  };
}

export function shredSlipInstance(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  return {
    ...state,
    slips: state.slips.filter((s) => s.instanceId !== instanceId),
  };
}

export function assignSlipToQSlot(
  state: FieldClipboardStoreState,
  slotId: string,
  instanceId: string,
): FieldClipboardStoreState {
  const nextZ = state.topZIndex + 1;
  return {
    ...state,
    topZIndex: nextZ,
    slips: state.slips.map((s) => {
      if (s.instanceId === instanceId) {
        return { ...s, state: 'slotted', slottedId: slotId, returning: false };
      }
      if (s.state === 'slotted' && s.slottedId === slotId) {
        return { ...s, state: 'open', slottedId: undefined, zIndex: nextZ };
      }
      return s;
    }),
  };
}

export function detachSlipFromQSlot(state: FieldClipboardStoreState, instanceId: string): FieldClipboardStoreState {
  const nextZ = state.topZIndex + 1;
  const openCount = state.slips.filter((s) => s.state === 'open').length;
  return {
    ...state,
    topZIndex: nextZ,
    slips: state.slips.map((s) =>
      s.instanceId === instanceId
        ? { ...s, state: 'open', slottedId: undefined, zIndex: nextZ, deskPos: defaultDeskPos(openCount) }
        : s,
    ),
  };
}

export function settleConfrontationSlips(
  state: FieldClipboardStoreState,
  slottedIds: string[],
  measurePayload: {
    issuer: string;
    checklistRef: string;
    verdict: string;
    measure: string;
    dept: ExternalStampDept;
    bodyNote: string;
  },
): { nextState: FieldClipboardStoreState; receiptInstanceId: string } {
  const slottedSet = new Set(slottedIds);
  const nextStackZ = state.topStackZ + 2;
  const seq = state.nextSeq;
  const receiptId = `measure-${seq}`;
  const scatter = scatterStackPos(seq + 1, false);

  const remainingSlips = state.slips
    .filter((s) => !(slottedSet.has(s.instanceId) && s.settlementMode === 'consume'))
    .map((s) =>
      slottedSet.has(s.instanceId)
        ? { ...s, state: 'stowed' as const, slottedId: undefined, stackZ: nextStackZ - 1 }
        : s,
    );

  const measureReceipt: FieldSlipInstance = {
    instanceId: receiptId,
    slipTypeId: 'O1.SLIP.MEASURE',
    state: 'stowed',
    stowContainer: 'o1_p1',
    signed: true,
    requiredStamps: [measurePayload.dept],
    appliedStamps: [measurePayload.dept],
    settlementMode: 'return',
    oneWayMeasure: true,
    archivedOnP1: true,
    boundLabel: `${measurePayload.checklistRef}回执`,
    fields: {
      'O1.SLIP.MEASURE.F1': measurePayload.issuer,
      'O1.SLIP.MEASURE.F2': measurePayload.checklistRef,
      'O1.SLIP.MEASURE.F3': measurePayload.verdict,
      'O1.SLIP.MEASURE.F4': measurePayload.measure,
    },
    bodyText: measurePayload.bodyNote,
    stackPos: scatter.pos,
    stackRot: scatter.rot,
    stackZ: nextStackZ,
    benchPos: { x: 180, y: 60 },
    benchZ: nextStackZ,
    folded: false,
    deskPos: defaultDeskPos(0),
    zIndex: state.topZIndex + 1,
  };

  return {
    receiptInstanceId: receiptId,
    nextState: {
      ...state,
      nextSeq: seq + 1,
      topZIndex: state.topZIndex + 1,
      topStackZ: nextStackZ,
      slips: [measureReceipt, ...remainingSlips],
    },
  };
}

export function tearQuickSlip(
  state: FieldClipboardStoreState,
  customDeskPos?: { x: number; y: number },
): FieldClipboardStoreState {
  const seq = state.nextSeq;
  const nextZ = state.topZIndex + 1;
  const nextStackZ = state.topStackZ + 1;
  const openCount = state.slips.filter((s) => s.state === 'open').length;
  const scatter = scatterStackPos(seq + 2, false);
  const tpl = SLIP_BY_ID['O1.SLIP.PASS'];
  const created: FieldSlipInstance = {
    instanceId: `quick-${seq}`,
    slipTypeId: 'O1.SLIP.PASS',
    state: 'open',
    stowContainer: 'o1_p1',
    signed: false,
    requiredStamps: [...tpl.requiredStamps],
    appliedStamps: [],
    settlementMode: tpl.settlementMode,
    boundLabel: `通用快条 #${seq}`,
    fields: {},
    bodyText: '',
    stackPos: scatter.pos,
    stackRot: scatter.rot,
    stackZ: nextStackZ,
    benchPos: { x: 140 + (seq % 4) * 40, y: 40 + (seq % 3) * 40 },
    benchZ: nextStackZ,
    folded: false,
    deskPos: customDeskPos ? clampDeskPos(customDeskPos.x, customDeskPos.y) : defaultDeskPos(openCount),
    zIndex: nextZ,
  };
  return {
    ...state,
    nextSeq: seq + 1,
    topZIndex: nextZ,
    topStackZ: nextStackZ,
    slips: [created, ...state.slips],
  };
}

export function createBusinessSlip(
  state: FieldClipboardStoreState,
  slipTypeId: BlankSlipId,
  boundLabel: string,
  prefillFields: Record<string, string> = {},
): FieldClipboardStoreState {
  const seq = state.nextSeq;
  const nextStackZ = state.topStackZ + 1;
  const scatter = scatterStackPos(seq + 3, false);
  const tpl = SLIP_BY_ID[slipTypeId];
  const created: FieldSlipInstance = {
    instanceId: `biz-${seq}`,
    slipTypeId,
    state: 'stowed',
    stowContainer: 'o1_p1',
    signed: false,
    requiredStamps: [...tpl.requiredStamps],
    appliedStamps: [],
    settlementMode: tpl.settlementMode,
    boundLabel,
    fields: prefillFields,
    bodyText: '',
    stackPos: scatter.pos,
    stackRot: scatter.rot,
    stackZ: nextStackZ,
    benchPos: { x: 160 + (seq % 4) * 40, y: 56 + (seq % 3) * 40 },
    benchZ: nextStackZ,
    folded: false,
    deskPos: defaultDeskPos(seq),
    zIndex: state.topZIndex,
  };
  return {
    ...state,
    nextSeq: seq + 1,
    topStackZ: nextStackZ,
    unseenPendingCount: state.unseenPendingCount + 1,
    slips: [created, ...state.slips],
  };
}

export function clearUnseenPendingBadge(state: FieldClipboardStoreState): FieldClipboardStoreState {
  if (state.unseenPendingCount === 0) return state;
  return { ...state, unseenPendingCount: 0 };
}

/**
 * §5.1.3 签发波次后向 O1 第一页投递一份只读调度确认回执单（oneWayMeasure: true / signed: true）
 * 作为单向留痕存根，不触发未处理红点警告
 */
export function createSignedWaveReceiptSlip(
  state: FieldClipboardStoreState,
  opts: {
    waveTitle: string;
    commandCount: number;
    unitLabels: string[];
    timeLabel: string;
    summaryText: string;
  },
): FieldClipboardStoreState {
  const seq = state.nextSeq;
  const nextStackZ = state.topStackZ + 1;
  const scatter = scatterStackPos(seq + 5, false);
  const tpl = SLIP_BY_ID['O1.SLIP.ORDER'];
  const unitText = opts.unitLabels.length > 0 ? opts.unitLabels.join('、') : '待分配编制';
  const created: FieldSlipInstance = {
    instanceId: `wave-rcpt-${seq}`,
    slipTypeId: 'O1.SLIP.ORDER',
    state: 'stowed',
    stowContainer: 'o1_p1',
    signed: true,
    requiredStamps: [...tpl.requiredStamps],
    appliedStamps: [...tpl.requiredStamps],
    settlementMode: tpl.settlementMode,
    oneWayMeasure: true,
    boundLabel: `签发回执 · ${opts.waveTitle}`,
    fields: {
      'O1.SLIP.ORDER.F1': `${opts.waveTitle}（已签字锁死 ${opts.commandCount} 项命令）`,
      'O1.SLIP.ORDER.F2': unitText,
      'O1.SLIP.ORDER.F3': '全战役受令区 · 已投递战术图板',
      'O1.SLIP.ORDER.F4': opts.timeLabel || '即时生效',
    },
    bodyText: opts.summaryText,
    stackPos: scatter.pos,
    stackRot: scatter.rot,
    stackZ: nextStackZ,
    benchPos: { x: 180 + (seq % 4) * 32, y: 68 + (seq % 3) * 32 },
    benchZ: nextStackZ,
    folded: false,
    deskPos: defaultDeskPos(seq),
    zIndex: state.topZIndex,
  };
  return {
    ...state,
    nextSeq: seq + 1,
    topStackZ: nextStackZ,
    slips: [created, ...state.slips],
  };
}
