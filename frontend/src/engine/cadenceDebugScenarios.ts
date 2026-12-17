// GenTactix V2 frontend · 统一节奏表 Debug 导演剧本调用器（仅调试演练，零侵入正式业务）

export type CadenceDemoId =
  | 'tank_cold_reverse'
  | 'tank_sharp_turn'
  | 'tank_encounter_fire'
  | 'soldier_prone_sprint'
  | 'soldier_emergency_drop';

export interface CadenceDemoSpec {
  id: CadenceDemoId;
  label: string;
  shortDesc: string;
  autoStepTicks: number;
}

export const CADENCE_DEMOS: CadenceDemoSpec[] = [
  {
    id: 'tank_cold_reverse',
    label: '① 冷启+进退',
    shortDesc: '23.5t 四号 G 冷机点火 → 扭矩曲线逐档提速 → 刹停挂 R 档倒车',
    autoStepTicks: 1,
  },
  {
    id: 'tank_sharp_turn',
    label: '② 90°弧线急转',
    shortDesc: '四号 G 单侧制动转向(无双流)：3档先刹车 → 切1档带前速画弧拐90°(内履带近刹死) → 提速',
    autoStepTicks: 1,
  },
  {
    id: 'tank_encounter_fire',
    label: '③ 遭遇战炮塔开火',
    shortDesc: '敌车冲入射界 → 车长反应 → 炮塔匀速回转 → exact_ms 后坐+炮口焰',
    autoStepTicks: 1,
  },
  {
    id: 'soldier_prone_sprint',
    label: '④ 单兵卧姿起身跑',
    shortDesc: '全班卧姿架枪收到奔跑令：收枪 → 卧→蹲 → 蹲→站 → 起跑',
    autoStepTicks: 1,
  },
  {
    id: 'soldier_emergency_drop',
    label: '⑤ 突发压制急扑倒',
    shortDesc: '行进单兵遭 0.88 压制：截断动作 → EmergencyDrop 卧倒锁死移动',
    autoStepTicks: 1,
  },
];

export interface CadenceDemoResponse {
  ok: boolean;
  demo: string;
  focus_unit_id?: number;
  focus_soldier_id?: number;
  enemy_unit_id?: number;
  summary?: string;
  error?: string;
}

export async function triggerCadenceDemoHttp(
  baseUrl: string,
  demo: CadenceDemoId,
): Promise<CadenceDemoResponse> {
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanBase}/api/debug/cadence_demo`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ demo }),
  });
  const data = (await res.json()) as CadenceDemoResponse;
  if (!res.ok || !data.ok) {
    throw new Error(data.error ?? `HTTP ${res.status}`);
  }
  return data;
}
