// GenTactix V2 frontend · 野战手写板 O1、钱包 O1A 与 Q 盘查对质共用文书实例池统一出口

export type {
  FieldClipboardStoreState,
  FieldSlipInstance,
  SlipFlowState,
  SlipStowContainer,
  WalletMiscItem,
  WalletMiscKind,
} from './clipboard/clipboardTypes';

export { clampDeskPos, createInitialFieldClipboardState } from './clipboard/clipboardInitial';

export {
  assignSlipToQSlot,
  clearUnseenPendingBadge,
  createBusinessSlip,
  createSignedWaveReceiptSlip,
  detachSlipFromQSlot,
  focusSlipInstance,
  moveSlipInstance,
  moveStowedSlip,
  openSlipInstance,
  raiseStowedSlip,
  settleConfrontationSlips,
  shredSlipInstance,
  signSlipInstance,
  startReturningSlip,
  stowSlipInstance,
  tearQuickSlip,
  transferSlipContainer,
  updateSlipBody,
  updateSlipField,
} from './clipboard/clipboardActions';

export {
  moveBenchMisc,
  moveBenchSlip,
  placeMiscOnBench,
  placeSlipOnBench,
  returnMiscToWallet,
  toggleBenchMiscFolded,
  toggleBenchSlipFolded,
} from './clipboard/clipboardBenchActions';
