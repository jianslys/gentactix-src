// GenTactix V2 frontend · R-Entity 空单位与物理场物检视卡（SPEC_SOLDIER_SUBINSTANCE_ART.md §5.2 (3)）
// 严格执行 5m I 场门：> 5m 仅显外部大类，接近 ≤ 5.0m 解锁容器/铭牌/余弹/设施库存。

import React from 'react';
import type { GroundObject } from '../engine/types';

export interface REntityCardProps {
  obj: GroundObject;
  x: number;
  y: number;
  onClose: () => void;
}

const ENTITY_KIND_LABEL: Record<GroundObject['kind'], string> = {
  corpse: '阵亡单兵遗体',
  weapon: '地面遗落武器',
  item: '地面物资/容器',
  charge: '定时爆破装药',
  mine: '布设雷区/地雷',
};

export const REntityCard: React.FC<REntityCardProps> = ({ obj, x, y, onClose }) => {
  const unlocked = Boolean(obj.within5mGate);
  const inv = obj.inventory ?? [];

  return (
    <section
      className="basic-ui-win"
      data-testid="r-entity-card"
      data-r-card="R-Entity"
      data-within-5m={String(unlocked)}
      style={{
        position: 'fixed',
        left: `${x}px`,
        top: `${y}px`,
        width: '300px',
        zIndex: 62,
      }}
    >
      <header className="basic-ui-header">
        <div className="basic-ui-title">
          <strong>R-Entity · {ENTITY_KIND_LABEL[obj.kind] ?? obj.kind}</strong>
        </div>
        <button type="button" className="basic-ui-btn" data-testid="r-entity-close" onClick={onClose}>
          ×
        </button>
      </header>
      <div className="basic-ui-body" style={{ fontSize: '11px' }}>
        <div className="basic-ui-kv-row">
          <span>标识：{obj.label}</span>
          <span>坐标：({Math.round(obj.pos.x)}, {Math.round(obj.pos.y)}) m</span>
        </div>
        <div className="basic-ui-kv-row">
          <span>5m I 场门：{unlocked ? '已解锁（≤ 5.0m 贴近搜检）' : '未解锁（> 5.0m 仅外部大类）'}</span>
          {obj.facilityChannel && <span>营地通道：{obj.facilityChannel}</span>}
        </div>
        {unlocked ? (
          inv.length > 0 ? (
            <table className="basic-ui-table" data-testid="r-entity-inventory">
              <thead>
                <tr>
                  <th>物品/铭牌</th>
                  <th>数量</th>
                  <th>标注</th>
                </tr>
              </thead>
              <tbody>
                {inv.map((it, idx) => (
                  <tr key={`${it.item_id}-${idx}`}>
                    <td>{it.item_id}</td>
                    <td>{it.quantity}</td>
                    <td>{it.meta_tag ?? '可搜取'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div style={{ padding: '4px 0', color: '#57534e' }}>该实体容器内当前无可搜取物品。</div>
          )
        ) : (
          <div
            data-testid="r-entity-locked"
            style={{
              marginTop: '4px',
              padding: '5px 7px',
              border: '1px dashed #78716c',
              background: 'rgba(120, 113, 108, 0.1)',
              color: '#44403c',
            }}
          >
            距离超过 5.0m：容器明细、身份铭牌（Erkennungsmarke）与武器余弹已由后端 I 场门裁剪隐藏；派友军靠近至 5.0m 内自动解锁。
          </div>
        )}
      </div>
    </section>
  );
};
