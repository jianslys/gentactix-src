// GenTactix V2 frontend · 唯一 BackendAdapter 接口层
// 前端状态机、手写板队列与 9 层渲染器严禁散落 fetch；一切引擎交互只经此接口。
// 第一阶段挂载 LocalMockSandboxAdapter；第二阶段切换 HttpEngineAdapter，UI 代码无需重写。

import type {
  BackendConfrontationRequest,
  BackendConfrontationSettlement,
  BackendDecreeDocument,
  BackendDecreesPayload,
  BackendFieldSlip,
  CommandDelayInfo,
  CommandOutcomeJson,
  GFieldSnapshot,
  IFieldTriplet,
  InitialWorld,
  IssueQueueReceipt,
  IssueQueueRequest,
  IssueWaveRequest,
  LFieldSnapshot,
  ScheduledStepEvent,
  Team,
  TickPlayback,
  UnitDetailView,
  WaveDirective,
  WorldLoadReceipt,
  WorldSnapshot,
} from './types';
import type { TacticalPlanState } from '../drawing/cadTypes';

export type BackendKind = 'local-mock' | 'http';

export interface BackendAdapter {
  readonly kind: BackendKind;
  /** 载入初始世界（实体、预置波次纸条、预渲染地形描述、指挥半径）。 */
  loadInitial(observer: Team): Promise<InitialWorld>;
  /** 当前已结算完毕的回合号。 */
  getCurrentTick(): number;
  /** 回合末权威快照（经阵营迷雾裁剪）。 */
  getSnapshot(observer: Team): Promise<WorldSnapshot>;
  /** 直接/远程指挥判定（纸条卡片实时明牌偏移提示）。 */
  previewCommandDelay(unitId: number): CommandDelayInfo | undefined;
  /**
   * 【签发任务队列】：提交已展开的原子指令包。
   * 时间混淆 + 远程偏移只在此处由后端（或第一阶段本地沙盒）唯一执行一次。
   */
  issueQueue(request: IssueQueueRequest): Promise<IssueQueueReceipt>;
  /** 【签发波次】：按直接/远程通联计算 G 场真实生效回合并写入步长缓存。 */
  issueWave(request: IssueWaveRequest): Promise<WaveDirective>;
  /** 推进一个 16s 步长：回合初锁定 [0..16000ms] 剧本并结算回合末权威态。 */
  advanceTick(observer: Team): Promise<TickPlayback>;
  /** 快进至目标回合（逐拍结算，空白回合稀疏跳跃）。 */
  fastForwardTo(targetTick: number, observer: Team): Promise<TickPlayback[]>;
  /** 前向窥视 StepCache[targetTick]：仅返回己方事件。 */
  lookahead(targetTick: number, observer: Team): Promise<ScheduledStepEvent[]>;
  /** 己方全部未来预约事件（迷雾过滤）。 */
  listScheduled(observer: Team): Promise<ScheduledStepEvent[]>;
  /** 按迷雾裁剪查询单兵 4 部位 / 坦克 8 子系统详情。 */
  getUnitDetail?(unitId: number, observer: Team): Promise<UnitDetailView | undefined>;
  /** 查询正交 I 场三元组（i_intel / i_vis_tier / h_blast / i_threat）。 */
  getIField?(observer: Team): Promise<IFieldTriplet | undefined>;
  /** 查询稀疏 G 场任务/施工网格。 */
  getGField?(observer: Team): Promise<GFieldSnapshot | undefined>;
  /** 查询 33×33 紧凑生活场（L 场）补丁。 */
  getLField?(observer: Team): Promise<LFieldSnapshot | undefined>;
  /** 检测后端 HTTP 健康状态。 */
  checkHealth?(): Promise<{ ok: boolean; version?: string; cell_m?: number; tick_s?: number }>;
  /** 直接提交底层原始指令（仅供便捷面板或自定义按钮调用）。 */
  submitRawCommand?(cmd: Record<string, unknown>, cmdSecInTick?: number): Promise<CommandOutcomeJson>;
  /** 单兵微操直控（D2-C：POST /api/command `issue_soldier_order`）。 */
  issueSoldierOrder?(
    soldierId: number,
    order: Record<string, unknown>,
    cmdSecInTick?: number,
  ): Promise<CommandOutcomeJson>;
  /** 同步 O1/O1A/F1 战地纸条至权威后端。 */
  upsertFieldSlip?(slip: BackendFieldSlip): Promise<BackendFieldSlip | undefined>;
  /** 结算 Q1/Q2 盘查对峙并更新合法性累计分。 */
  settleConfrontation?(
    req: BackendConfrontationRequest,
  ): Promise<BackendConfrontationSettlement | undefined>;
  /** 读取 F1.Z1 动态战地法令集。 */
  getDecrees?(): Promise<BackendDecreesPayload | undefined>;
  /** 更新 F1.Z1 动态战地法令并实时覆盖 SimRuleset。 */
  putDecrees?(
    decrees: BackendDecreeDocument[],
  ): Promise<{ ok: boolean; version: number; count: number } | undefined>;
  /** 同步 M 族战术规划与 PR 波次大表至权威后端。 */
  syncTacticalPlan?(plan: TacticalPlanState): Promise<void>;
  /** 签发波次（由真后端编译为 G 场赋值并按纯通信延迟写入 StepCache）。 */
  signTacticalWave?(waveId: string, signer?: string, hqUnitId?: number): Promise<void>;
  /** 附属指挥命令表：下达或撤销命令。 */
  actAuxCommand?(commandId: string, action: 'dispatch' | 'revoke', hqUnitId?: number): Promise<void>;
  /** 导出当前世界权威 JSON 存档（GET /api/world/save）。 */
  saveWorldJson?(): Promise<string>;
  /** 载入权威 JSON 存档并校验确定性 SHA-256（POST /api/world/load）。 */
  loadWorldJson?(json: string): Promise<WorldLoadReceipt>;
}
