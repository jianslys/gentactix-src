// GenTactix V2 frontend · 首批 96 px/m 实景高清资产加载器（四号 G 五层 / Enlisted 德军单兵 / 战雷真烟火图集）
// 零 404 异步按需载入 + PixiJS v8 Mipmap 纹理与序列帧切片缓存；jsdom/单测环境自动静默跳过。

import { Rectangle, Texture } from 'pixi.js';

export type FieldHdAssetKey =
  | 'pz4g.track_l'
  | 'pz4g.track_r'
  | 'pz4g.hull'
  | 'pz4g.turret'
  | 'pz4g.gun_barrel'
  | 'pz4g.hull_tilt73'
  | 'pz4g.turret_tilt73'
  | 'pz4g.mantlet_elev81'
  | 'pz4g.barrel_elev81'
  | 'soldier.stand_aim_k98'
  | 'soldier.stand_march_k98'
  | 'soldier.crouch_aim_k98'
  | 'soldier.prone_aim_k98'
  | 'soldier.prone_mg42'
  | 'soldier.stand_aim_mp40'
  | 'soldier.supine_down'
  | 'soldier.mod.torso_stand'
  | 'soldier.mod.torso_crouch'
  | 'soldier.mod.torso_prone'
  | 'soldier.mod.torso_supine'
  | 'soldier.mod.back_stand'
  | 'soldier.mod.back_kneel'
  | 'soldier.mod.back_prone'
  | 'soldier.mod.back_kar98k_slung7'
  | 'soldier.mod.head_skin'
  | 'soldier.mod.helmet'
  | 'soldier.mod.leg_stand'
  | 'soldier.mod.leg_short_f'
  | 'soldier.mod.leg_short_b'
  | 'soldier.mod.leg_long_f'
  | 'soldier.mod.leg_bent_f'
  | 'soldier.mod.leg_kneel_r'
  | 'soldier.mod.leg_long_b'
  | 'soldier.mod.leg_bent_b'
  | 'soldier.mod.arm_rest'
  | 'soldier.mod.arm_chest'
  | 'soldier.mod.arm_forward'
  | 'soldier.mod.arm_forward_bent'
  | 'soldier.mod.arm_raise'
  | 'soldier.mod.arm_raise_alt'
  | 'soldier.mod.arm_walk_f'
  | 'soldier.mod.arm_walk_b'
  | 'soldier.mod.arm_run_b'
  | 'soldier.mod.wpn_kar98k'
  | 'soldier.mod.wpn_mg42'
  | 'soldier.mod.wpn_mp40'
  | 'soldier.mod.wpn_panzerfaust'
  | 'vfx.muzzle_cone'
  | 'vfx.muzzle_ball'
  | 'vfx.smoke_dense'
  | 'vfx.smoke_wispy'
  | 'vfx.smoke_soot'
  | 'vfx.fire_flames'
  | 'vfx.dust_cloud';

export const FIELD_HD_ASSET_URLS: Record<FieldHdAssetKey, string> = {
  'pz4g.track_l': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_track_l.png',
  'pz4g.track_r': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_track_r.png',
  'pz4g.hull': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_hull.png',
  'pz4g.turret': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_turret.png',
  'pz4g.gun_barrel': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_hd_ost_gun_barrel.png',
  'pz4g.hull_tilt73': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_tilt73_hull_atlas.png',
  'pz4g.turret_tilt73': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_tilt73_turret_atlas.png',
  'pz4g.mantlet_elev81': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_mantlet_elev81_atlas.png',
  'pz4g.barrel_elev81': '/assets/field/vehicles/pz4g_hd_1024/veh_pz4g_barrel_elev81_atlas.png',
  'soldier.stand_aim_k98': '/assets/field/soldiers/ger_1943_hd_256/en_stand_aim_k98_256.png',
  'soldier.stand_march_k98': '/assets/field/soldiers/ger_1943_hd_256/en_stand_march_k98_256.png',
  'soldier.crouch_aim_k98': '/assets/field/soldiers/ger_1943_hd_256/en_crouch_aim_k98_256.png',
  'soldier.prone_aim_k98': '/assets/field/soldiers/ger_1943_hd_256/en_prone_aim_k98_256.png',
  'soldier.prone_mg42': '/assets/field/soldiers/ger_1943_hd_256/en_prone_mg42_256.png',
  'soldier.stand_aim_mp40': '/assets/field/soldiers/ger_1943_hd_256/en_stand_aim_mp40_256.png',
  'soldier.supine_down': '/assets/field/soldiers/ger_1943_hd_256/en_supine_down_256.png',
  'soldier.mod.torso_stand': '/assets/field/soldiers/ger_1943_hd_256/mod_p0_torso_stand_256.png',
  'soldier.mod.torso_crouch': '/assets/field/soldiers/ger_1943_hd_256/mod_p0_torso_crouch_256.png',
  'soldier.mod.torso_prone': '/assets/field/soldiers/ger_1943_hd_256/mod_p0_torso_prone_256.png',
  'soldier.mod.torso_supine': '/assets/field/soldiers/ger_1943_hd_256/mod_p0_torso_supine_256.png',
  'soldier.mod.back_stand': '/assets/field/soldiers/ger_1943_hd_256/mod_p2_back_stand_rig_256.png',
  'soldier.mod.back_kneel': '/assets/field/soldiers/ger_1943_hd_256/mod_p2_back_kneel_rig_256.png',
  'soldier.mod.back_prone': '/assets/field/soldiers/ger_1943_hd_256/mod_p2_back_aframe_gasmask_256.png',
  'soldier.mod.back_kar98k_slung7': '/assets/field/soldiers/ger_1943_hd_256/mod_p2_back_kar98k_slung7_512_atlas.png',
  'soldier.mod.head_skin': '/assets/field/soldiers/ger_1943_hd_256/mod_p1c_head_skin_256.png',
  'soldier.mod.helmet': '/assets/field/soldiers/ger_1943_hd_256/mod_p1c_helmet_m35_256.png',
  'soldier.mod.leg_stand': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_stand_256.png',
  'soldier.mod.leg_short_f': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_short_f_256.png',
  'soldier.mod.leg_short_b': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_short_back_256.png',
  'soldier.mod.leg_long_f': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_long_f_256.png',
  'soldier.mod.leg_bent_f': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_bent_f_256.png',
  'soldier.mod.leg_kneel_r': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_kneel_rear_256.png',
  'soldier.mod.leg_long_b': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_long_back_256.png',
  'soldier.mod.leg_bent_b': '/assets/field/soldiers/ger_1943_hd_256/mod_p1a_leg_bent_back_256.png',
  'soldier.mod.arm_rest': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_rest_256.png',
  'soldier.mod.arm_chest': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_chest_256.png',
  'soldier.mod.arm_forward': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_forward_256.png',
  'soldier.mod.arm_forward_bent': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_forward_bent_256.png',
  'soldier.mod.arm_raise': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_raise_256.png',
  'soldier.mod.arm_raise_alt': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_raise_alt_256.png',
  'soldier.mod.arm_walk_f': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_walk_f_256.png',
  'soldier.mod.arm_walk_b': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_walk_b_256.png',
  'soldier.mod.arm_run_b': '/assets/field/soldiers/ger_1943_hd_256/mod_p1b_arm_run_b_256.png',
  'soldier.mod.wpn_kar98k': '/assets/field/soldiers/ger_1943_hd_256/wpn_en_kar98k_512x128.png',
  'soldier.mod.wpn_mg42': '/assets/field/soldiers/ger_1943_hd_256/wpn_en_mg42_512x128.png',
  'soldier.mod.wpn_mp40': '/assets/field/soldiers/ger_1943_hd_256/wpn_en_mp40_512x128.png',
  'soldier.mod.wpn_panzerfaust': '/assets/field/soldiers/ger_1943_hd_256/wpn_en_panzerfaust_512x128.png',
  'vfx.muzzle_cone': '/assets/field/vfx/fx_muzzle_blast_cone_8x8.png',
  'vfx.muzzle_ball': '/assets/field/vfx/fx_muzzle_blast_ball_8x8.png',
  'vfx.smoke_dense': '/assets/field/vfx/fx_smoke_dense_8x8.png',
  'vfx.smoke_wispy': '/assets/field/vfx/fx_smoke_wispy_8x8.png',
  'vfx.smoke_soot': '/assets/field/vfx/fx_smoke_dark_soot_8x8.png',
  'vfx.fire_flames': '/assets/field/vfx/fx_fire_flames_6x6.png',
  'vfx.dust_cloud': '/assets/field/vfx/fx_dust_cloud_4x4.png',
};

const texCache = new Map<FieldHdAssetKey, Texture>();
const atlasFrameCache = new Map<string, Texture[]>();
const listeners = new Set<() => void>();
let preloadStarted = false;

export function subscribeFieldHdAssets(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function notifyHdReady(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // ignore listener errors
    }
  }
}

export function preloadFieldHdAssets(): void {
  if (preloadStarted) return;
  if (typeof window === 'undefined' || typeof Image === 'undefined') return;
  const isJsdom = typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');
  if (isJsdom) return;
  const isTest = typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, unknown> }).env?.MODE === 'test';
  if (isTest) return;
  if (!window.location?.protocol?.startsWith('http')) return;

  preloadStarted = true;
  for (const [key, url] of Object.entries(FIELD_HD_ASSET_URLS) as Array<[FieldHdAssetKey, string]>) {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        const tex = Texture.from(img);
        if (tex.source) {
          tex.source.autoGenerateMipmaps = true;
          tex.source.scaleMode = 'linear';
        }
        texCache.set(key, tex);
        notifyHdReady();
      }
    };
    img.src = url;
  }
}

export function getFieldHdTexture(key: FieldHdAssetKey): Texture | null {
  return texCache.get(key) ?? null;
}

/** 从网格图集（如 8x8 / 6x6 / 4x4）切片并缓存帧纹理数组 */
export function getFieldAtlasFrames(key: FieldHdAssetKey, cols: number, rows: number): Texture[] {
  const cacheKey = `${key}:${cols}x${rows}`;
  const existing = atlasFrameCache.get(cacheKey);
  if (existing && existing.length > 0) return existing;

  const baseTex = texCache.get(key);
  if (!baseTex || !baseTex.source || baseTex.width <= 0 || baseTex.height <= 0) return [];

  const fw = Math.floor(baseTex.width / cols);
  const fh = Math.floor(baseTex.height / rows);
  if (fw <= 0 || fh <= 0) return [];

  const frames: Texture[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      frames.push(
        new Texture({
          source: baseTex.source,
          frame: new Rectangle(c * fw, r * fh, fw, fh),
        }),
      );
    }
  }
  atlasFrameCache.set(cacheKey, frames);
  return frames;
}
