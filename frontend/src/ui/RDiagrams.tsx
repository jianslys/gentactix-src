// GenTactix V2 frontend · R 族高精烘焙检视图（单兵骨骼透视 + 四号 G 3D 正交俯视线框 + 精准透明分件损管着色层）

import React from 'react';
import type { BodyRegionState, VehicleDamageDetail } from '../engine/types';

export type IFieldVisualTier = 'high' | 'medium' | 'low';

const R_CARDS_BASE = '/assets/ui/r_cards';
const SOLDIER_ASSET_VER = 'v3';

const SOLDIER_MASK_LAYERS = [
  { idx: 0 as const, key: 'head', label: '头部', file: `${R_CARDS_BASE}/r_soldier_mask_0_head.png?${SOLDIER_ASSET_VER}` },
  { idx: 1 as const, key: 'torso', label: '躯干', file: `${R_CARDS_BASE}/r_soldier_mask_1_torso.png?${SOLDIER_ASSET_VER}` },
  { idx: 2 as const, key: 'upper_limbs', label: '上肢', file: `${R_CARDS_BASE}/r_soldier_mask_2_upper_limbs.png?${SOLDIER_ASSET_VER}` },
  { idx: 3 as const, key: 'lower_limbs', label: '下肢', file: `${R_CARDS_BASE}/r_soldier_mask_3_lower_limbs.png?${SOLDIER_ASSET_VER}` },
];

const VEHICLE_MASK_LAYERS = [
  { idx: 1, key: 'tracks', label: '履带', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_1_tracks.png`, external: true },
  { idx: 7, key: 'fuel', label: '油箱', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_7_fuel.png`, external: false },
  { idx: 0, key: 'engine', label: '发动机', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_0_engine.png`, external: false },
  { idx: 6, key: 'ammo_rack', label: '弹药架', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_6_ammo_rack.png`, external: false },
  { idx: 3, key: 'turret_ring', label: '座圈', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_3_turret_ring.png`, external: false },
  { idx: 2, key: 'main_gun', label: '主炮', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_2_main_gun.png`, external: true },
  { idx: 4, key: 'optics', label: '观瞄', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_4_optics.png`, external: false },
  { idx: 5, key: 'radio', label: '电台', file: `${R_CARDS_BASE}/r_veh_pz4g_mask_5_radio.png`, external: false },
];

export function damageFillColor(
  integrity: number,
  tier: IFieldVisualTier,
  redacted: boolean,
): string {
  if (redacted) return 'rgba(116, 108, 96, 0.14)';
  if (tier === 'low') return 'rgba(122, 115, 104, 0.32)';
  if (integrity >= 0.85) return 'rgba(78, 114, 92, 0.44)';
  if (integrity >= 0.55) return 'rgba(182, 138, 62, 0.52)';
  if (integrity >= 0.2) return 'rgba(174, 86, 56, 0.58)';
  return 'rgba(136, 48, 44, 0.64)';
}

export interface SoldierAnatomySvgProps {
  /** [0]=头, [1]=躯干, [2]=上肢, [3]=下肢 */
  regions: [BodyRegionState, BodyRegionState, BodyRegionState, BodyRegionState];
  tier: IFieldVisualTier;
  redacted: boolean;
  alive: boolean;
}

/** 烘焙高精人体骨骼透视图 + 4 部位透明对位着色遮罩 */
export const SoldierAnatomySvg: React.FC<SoldierAnatomySvgProps> = ({
  regions,
  tier,
  redacted,
  alive,
}) => {
  const eff = (idx: 0 | 1 | 2 | 3) => (alive ? regions[idx].integrity : 0);

  return (
    <div className="r-diagram-frame r-diagram-soldier" data-testid="r-soldier-anatomy-svg">
      <div className="r-baked-stage r-baked-soldier-stage" role="img" aria-label="单兵人体骨骼透视图">
        {SOLDIER_MASK_LAYERS.map((layer) => {
          const val = eff(layer.idx);
          const bg = damageFillColor(val, tier, redacted);
          return (
            <div
              key={layer.key}
              className="r-baked-mask"
              data-region={layer.key}
              title={redacted ? `${layer.label}（外部观察）` : `${layer.label}：${Math.round(val * 100)}%`}
              style={{
                backgroundColor: bg,
                WebkitMaskImage: `url(${layer.file})`,
                maskImage: `url(${layer.file})`,
              }}
            />
          );
        })}
        <img
          src={`${R_CARDS_BASE}/r_soldier_anatomy_base.png?${SOLDIER_ASSET_VER}`}
          alt="单兵人体轮廓透视底图"
          className="r-baked-base"
          draggable={false}
        />
      </div>

      {!redacted && (
        <div className="r-diagram-legend" aria-hidden="true">
          <span><i className="dot ok" />完好</span>
          <span><i className="dot warn" />轻伤</span>
          <span><i className="dot heavy" />重伤</span>
          <span><i className="dot crit" />失能</span>
        </div>
      )}
    </div>
  );
};

export interface VehicleWireframeSvgProps {
  damage?: VehicleDamageDetail;
  tier: IFieldVisualTier;
  redacted: boolean;
  externalHints?: string[];
}

/** 烘焙四号 G 3D 正交俯视线框图 + 8 大子系统透明对位着色遮罩 */
export const VehicleWireframeSvg: React.FC<VehicleWireframeSvgProps> = ({
  damage,
  tier,
  redacted,
  externalHints = [],
}) => {
  const subs = damage?.subsystems ?? [1, 1, 1, 1, 1, 1, 1, 1];
  const trackDamagedHint = externalHints.some((h) => h.includes('履带'));
  const gunDamagedHint = externalHints.some((h) => h.includes('炮'));

  const baseSrc = redacted
    ? `${R_CARDS_BASE}/r_veh_pz4g_wireframe_outer.png`
    : `${R_CARDS_BASE}/r_veh_pz4g_wireframe_base.png`;

  return (
    <div className="r-diagram-frame r-diagram-vehicle" data-testid="r-vehicle-wireframe-svg">
      <div className="r-baked-stage r-baked-vehicle-stage" role="img" aria-label="载具正交俯视线框图">
        {VEHICLE_MASK_LAYERS.map((layer) => {
          if (redacted && !layer.external) return null;
          const val = subs[layer.idx] ?? 1;
          let bg = damageFillColor(val, tier, redacted);
          if (redacted && layer.key === 'tracks' && trackDamagedHint) {
            bg = 'rgba(196, 78, 42, 0.56)';
          } else if (redacted && layer.key === 'main_gun' && gunDamagedHint) {
            bg = 'rgba(196, 78, 42, 0.56)';
          }
          return (
            <div
              key={layer.key}
              className="r-baked-mask"
              data-subsystem={layer.key}
              title={redacted ? `${layer.label}（外部观察）` : `${layer.label}：${Math.round(val * 100)}%`}
              style={{
                backgroundColor: bg,
                WebkitMaskImage: `url(${layer.file})`,
                maskImage: `url(${layer.file})`,
              }}
            />
          );
        })}
        <img
          src={baseSrc}
          alt="载具正交俯视线框底图"
          className="r-baked-base"
          draggable={false}
        />
      </div>

      {!redacted && (
        <div className="r-diagram-legend" aria-hidden="true">
          <span><i className="dot ok" />完好</span>
          <span><i className="dot warn" />受损</span>
          <span><i className="dot heavy" />重损</span>
          <span><i className="dot crit" />瘫痪</span>
        </div>
      )}
    </div>
  );
};
