// GenTactix V2 frontend · 顶部占位栏（仅保留 W1 占位）

import React from 'react';
import { useUiSkin } from '../store/uiSkinStore';
import { UiTag } from './UiTag';

export interface TopControlBarProps {
  [key: string]: unknown;
}

export const TopControlBar: React.FC<TopControlBarProps> = () => {
  const [uiSkin, toggleUiSkin] = useUiSkin();
  return (
    <div className="top-hud-bar" data-testid="top-control-bar" data-ui-id="W1">
      <div className="top-tier1">
        <div className="top-brand-group">
          <UiTag id="W1" kind="win" />
          <svg width="22" height="26" viewBox="0 0 30 34" fill="none" style={{ flexShrink: 0, color: '#c5aa70' }}>
            <path d="M3 5h24v19L15 31 3 24Z" stroke="currentColor" strokeWidth="1.35" />
            <path d="m8 12 14 10M22 12 8 22M8 10h14v14H8Z" stroke="currentColor" strokeWidth="1.25" />
            <path d="M12 2h6" stroke="currentColor" strokeWidth="1.35" />
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <span className="top-brand-title" style={{ fontSize: '15px', lineHeight: 1.05, letterSpacing: '0.18em' }}>
              前线指挥台
            </span>
            <span
              className="top-brand-subtitle"
              style={{ fontSize: '8.5px', lineHeight: 1, letterSpacing: '0.16em', marginTop: '3px' }}
            >
              测试沙盘 · Sandbox
            </span>
          </div>
        </div>
        <div
          style={{
            marginLeft: 'auto',
            display: 'flex',
            alignItems: 'center',
            gap: '10px',
          }}
        >
          <button
            type="button"
            className="top-skin-toggle"
            data-testid="ui-skin-toggle"
            data-ui-skin={uiSkin}
            onClick={toggleUiSkin}
            title="切换全盘材质皮肤：战地旧化 / 制图原底"
          >
            纸面：{uiSkin === 'field' ? '战地旧化' : '制图原底'}
          </button>
          <button
            type="button"
            className="top-dbg-pill"
            data-testid="cadence-debug-toggle"
            onClick={() => window.dispatchEvent(new CustomEvent('gt:toggle-cadence-debug'))}
            title="打开/收起统一节奏表演出调试浮窗 (快捷键 F9)"
          >
            F9 节奏调试
          </button>
          <span
            style={{
              fontSize: '9.5px',
              letterSpacing: '0.06em',
              color: '#9f947c',
              pointerEvents: 'none',
            }}
          >
            [M] 切图 · [A] 手写板
          </span>
        </div>
      </div>
    </div>
  );
};
