// GenTactix V2 frontend · 参谋副地图印刷角标 chrome（折痕扫光 / 地区图名 / 作战用图印 / 指北针）

import React from 'react';
import { BakedInkText } from '../ui/BakedInkText';

export interface TacticalMapChromeProps {
  mapTransition: 'idle' | 'unfolding' | 'folding';
  isTactical: boolean;
  titleCompact: boolean;
  onToggleTitleCompact: () => void;
  leftInsetPx: number;
  rightInsetPx: number;
  theaterLabel?: string;
  sheetSubtitle?: string;
}

export const TacticalMapChrome: React.FC<TacticalMapChromeProps> = ({
  mapTransition,
  isTactical,
  titleCompact,
  onToggleTitleCompact,
  leftInsetPx,
  rightInsetPx,
  theaterLabel,
  sheetSubtitle,
}) => {
  const headingText = theaterLabel && theaterLabel.trim().length > 0 ? theaterLabel : '测试沙盘';
  const subtitleText = sheetSubtitle && sheetSubtitle.trim().length > 0 ? sheetSubtitle : 'SANDBOX · 8m GRID';
  return (
  <>
    {mapTransition === 'unfolding' && <div className="tactical-crease-sweep" aria-hidden="true" />}
    {mapTransition === 'folding' && <div className="tactical-fold-ghost" aria-hidden="true" />}

    {isTactical && (
      <>
        <div
          className={`tactical-map-title ${titleCompact ? 'compact' : ''}`}
          data-testid="tactical-map-title"
          style={{ left: `${leftInsetPx + 12}px` }}
        >
          <button
            type="button"
            className="tactical-title-btn"
            onClick={onToggleTitleCompact}
            title="点击收为地区名；再次点击展开"
          >
            <span className="tactical-title-heading">
              <BakedInkText text={headingText} role="title" seedKey="tac-map-title" />
            </span>
            <span className="tactical-title-details">
              <span>{subtitleText}</span>
              <span>比例尺 1:25,000 · 军用地形图</span>
            </span>
          </button>
        </div>

        <div
          className="tactical-map-stamp"
          data-testid="tactical-map-stamp"
          style={{ right: `${rightInsetPx + 8}px` }}
        >
          <span>作战用图</span>
        </div>

        <div
          className="tactical-compass"
          data-testid="tactical-compass"
          style={{ right: `${rightInsetPx + 14}px` }}
          aria-label="指北针"
        >
          <svg viewBox="0 0 50 70" width="46" height="64" aria-hidden="true">
            <text x="25" y="10" textAnchor="middle" fill="currentColor" fontSize="9" fontFamily='"Noto Serif SC", "Songti SC", serif'>
              北
            </text>
            <path d="m25 17-8.6 31.2 8.2-6.6 9.1 7.1Z" fill="none" stroke="currentColor" strokeWidth="1.25" />
            <path d="m25.2 17.5-8.6 31 8.5-6.9Z" fill="currentColor" opacity="0.88" />
            <path d="M25.2 41v19.5M10.5 41.8l29-.4" stroke="currentColor" strokeWidth="0.75" strokeDasharray="7 1.5 11 1" />
            <circle cx="25" cy="42" r="18" fill="none" stroke="currentColor" strokeWidth="0.6" strokeDasharray="9 1.5 14 2" />
          </svg>
        </div>
      </>
    )}
  </>
  );
};
