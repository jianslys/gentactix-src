// GenTactix V2 · 离线 WebGL2 纹理节点预烘焙文字贴图清单（零运行时渲染开销）
export interface PrebakedInkEntry {
  src: string;
  cssW: number;
  cssH: number;
}

export const PREBAKED_INK_ATLAS: Record<string, PrebakedInkEntry> = {
  "title|第 114 步兵营 · 司令部训令": { src: "/assets/ui/baked/o1-cmd-title.png", cssW: 154, cssH: 20 },
  "title|待签单据": { src: "/assets/ui/baked/o1-p1-title.png", cssW: 60, cssH: 22 },
  "brush|手批：先核随身凭据，可疑车辆暂扣": { src: "/assets/ui/baked/o1-cmd-hand.png", cssW: 187, cssH: 44 },
  "title|外出通行条": { src: "/assets/ui/baked/slip-title-pass.png", cssW: 98, cssH: 28 },
  "title|正式公函": { src: "/assets/ui/baked/slip-title-letter.png", cssW: 80, cssH: 28 },
  "title|请示 / 调动单": { src: "/assets/ui/baked/slip-title-req.png", cssW: 119, cssH: 28 },
  "title|哨卡核验回执联": { src: "/assets/ui/baked/slip-title-receipt.png", cssW: 134, cssH: 28 },
  "title|任务交接单": { src: "/assets/ui/baked/slip-title-order.png", cssW: 98, cssH: 28 },
  "title|物资调拨 / 领用单": { src: "/assets/ui/baked/slip-title-supply.png", cssW: 155, cssH: 28 },
  "title|战地来信 / 三角军邮": { src: "/assets/ui/baked/slip-title-mail-in.png", cssW: 173, cssH: 28 },
  "title|战地电报纸": { src: "/assets/ui/baked/slip-title-telegraph.png", cssW: 98, cssH: 28 },
  "title|回信 / 拟写信纸": { src: "/assets/ui/baked/slip-title-mail-out.png", cssW: 137, cssH: 28 },
  "title|处理措施通知回执": { src: "/assets/ui/baked/slip-title-measure.png", cssW: 152, cssH: 28 },
  "title|对面盘查文书清单（可拖移）": { src: "/assets/ui/baked/q1-hdr.png", cssW: 202, cssH: 24 },
  "title|战地物资需求查验单（可拖移）": { src: "/assets/ui/baked/q2-hdr.png", cssW: 218, cssH: 24 },
  "title|单向处理措施回执": { src: "/assets/ui/baked/q-receipt-title.png", cssW: 128, cssH: 24 },
  "stamp|【指挥红章 · 已核章】": { src: "/assets/ui/baked/stamp-hq-applied.png", cssW: 128, cssH: 20 },
  "stamp|【军需紫章 · 已核章】": { src: "/assets/ui/baked/stamp-supply-applied.png", cssW: 128, cssH: 20 },
  "stamp|【宪兵黑章 · 已核章】": { src: "/assets/ui/baked/stamp-mp-applied.png", cssW: 128, cssH: 20 },
  "stamp|【指挥红章 · 浓重公章】": { src: "/assets/ui/baked/stamp-hq-heavy.png", cssW: 140, cssH: 20 },
  "stamp|【军需紫章 · 浓重公章】": { src: "/assets/ui/baked/stamp-supply-heavy.png", cssW: 140, cssH: 20 },
  "stamp|【宪兵黑章 · 浓重公章】": { src: "/assets/ui/baked/stamp-mp-heavy.png", cssW: 140, cssH: 20 },
  "stamp|单向措施 · 已生效": { src: "/assets/ui/baked/stamp-oneway.png", cssW: 100, cssH: 20 },
  "brush|指挥官签押：已落笔": { src: "/assets/ui/baked/sign-cmd-done.png", cssW: 140, cssH: 23 },
  "brush|排长已自签": { src: "/assets/ui/baked/sign-platoon-done.png", cssW: 81, cssH: 23 },
  "hand|1943 年渡河战斗荣立战功一次，无慢性伤病": { src: "/assets/ui/baked/bio-1.png", cssW: 242, cssH: 42 },
  "hand|PPSh-41 冲锋枪 #3814 · 战备通行证在身": { src: "/assets/ui/baked/gear-1.png", cssW: 239, cssH: 42 },
  "hand|左肩旧擦伤已愈，射击考核甲等": { src: "/assets/ui/baked/bio-2.png", cssW: 197, cssH: 23 },
  "hand|DP-27 轻机枪 #1192 · 配 4 弹盘": { src: "/assets/ui/baked/gear-2.png", cssW: 204, cssH: 23 },
  "hand|熟悉丛林侦察与工兵掩体掘进": { src: "/assets/ui/baked/bio-3.png", cssW: 190, cssH: 23 },
  "hand|莫辛-纳甘步枪 #7405 · 工兵锹全": { src: "/assets/ui/baked/gear-3.png", cssW: 215, cssH: 23 },
  "hand|完成野战包扎复训，随队负责无线电中继": { src: "/assets/ui/baked/bio-4.png", cssW: 239, cssH: 42 },
  "hand|纳甘转轮手枪 #2091 · 卫生包及密码本": { src: "/assets/ui/baked/gear-4.png", cssW: 250, cssH: 23 },
  "hand|渡河湿气较重，每日操课后清拭枪机并薄涂防锈油。": { src: "/assets/ui/baked/eq-1.png", cssW: 239, cssH: 42 },
  "hand|弹鼓弹簧忌长时间满压，休整时核验复进簧张力。": { src: "/assets/ui/baked/eq-2.png", cssW: 239, cssH: 42 },
  "hand|交战前再行装入引信，防潮蜡纸破损件不得领用。": { src: "/assets/ui/baked/eq-3.png", cssW: 239, cssH: 42 },
  "hand|印泥盒随钱包保存，重要公函仍须营部红章核准方生效。": { src: "/assets/ui/baked/eq-4.png", cssW: 239, cssH: 42 },
};
