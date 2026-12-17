// GenTactix V2 frontend · 纹理烘焙文字组件（固定文案直读预烘焙 PNG 材质，动态手填文本失焦后走 WebGL2 节点单次烘焙）
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { PREBAKED_INK_ATLAS } from '../art/bakedTextManifest';
import { bakeInkBitmap, getInkBakeEpoch, subscribeInkBaker, type BakedInkBitmap, type InkBakeRole } from './inkBaker';

export interface BakedInkTextProps {
  text: string;
  role?: InkBakeRole;
  align?: 'left' | 'center' | 'right';
  multiline?: boolean;
  seedKey?: string;
  className?: string;
}

const isJsdomEnv = (): boolean =>
  typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '');

function buildFontCss(cs: CSSStyleDeclaration): { fontCss: string; fontSizePx: number; lineHeightPx: number } {
  const fontSizePx = parseFloat(cs.fontSize) || 14;
  const rawLh = parseFloat(cs.lineHeight);
  const lineHeightPx = Number.isFinite(rawLh) ? rawLh : Math.round(fontSizePx * 1.3);
  const weight = cs.fontWeight || '400';
  const style = cs.fontStyle || 'normal';
  const family = cs.fontFamily || 'serif';
  return {
    fontCss: `${style} ${weight} ${fontSizePx}px ${family}`,
    fontSizePx,
    lineHeightPx,
  };
}

export const BakedInkText: React.FC<BakedInkTextProps> = ({
  text,
  role = 'print',
  align = 'left',
  multiline = false,
  seedKey,
  className,
}) => {
  const hostRef = useRef<HTMLSpanElement | null>(null);
  const prebaked = !isJsdomEnv() ? PREBAKED_INK_ATLAS[`${role}|${text}`] ?? null : null;
  const [dynamicBaked, setDynamicBaked] = useState<BakedInkBitmap | null>(null);
  const [epoch, setEpoch] = useState<number>(() => getInkBakeEpoch());

  useEffect(() => {
    if (prebaked) return;
    return subscribeInkBaker(() => setEpoch(getInkBakeEpoch()));
  }, [prebaked]);

  useLayoutEffect(() => {
    if (prebaked) {
      setDynamicBaked(null);
      return;
    }
    const el = hostRef.current;
    if (!el || !text || isJsdomEnv()) {
      setDynamicBaked(null);
      return;
    }
    const cs = window.getComputedStyle(el);
    const inkColor = cs.color && cs.color !== 'rgba(0, 0, 0, 0)' && cs.color !== 'transparent' ? cs.color : '#211912';
    const { fontCss, fontSizePx, lineHeightPx } = buildFontCss(cs);
    const maxW = multiline ? Math.max(60, el.parentElement?.clientWidth || 240) : 340;
    setDynamicBaked(
      bakeInkBitmap({
        text,
        role,
        fontCss,
        fontSizePx,
        lineHeightPx,
        color: inkColor,
        maxWidthPx: maxW,
        align,
        multiline,
        seedKey,
      }),
    );
  }, [prebaked, text, role, align, multiline, seedKey, epoch]);

  const active = prebaked ?? dynamicBaked;

  return (
    <span className={`ink-bake-wrap ${multiline ? 'multiline' : ''} ${className ?? ''}`}>
      <span ref={hostRef} className={`ink-bake-host ${active ? 'baked-ready' : ''}`}>
        {text}
      </span>
      {active && (
        <img
          src={active.src}
          alt=""
          aria-hidden="true"
          width={active.cssW}
          height={active.cssH}
          className={`ink-baked-img ${multiline ? 'multiline' : ''}`}
        />
      )}
    </span>
  );
};

export interface BakedInkInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  testId?: string;
}

export const BakedInkInput: React.FC<BakedInkInputProps> = ({ testId, className, value, onFocus, onBlur, ...rest }) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [baked, setBaked] = useState<BakedInkBitmap | null>(null);
  const [epoch, setEpoch] = useState<number>(() => getInkBakeEpoch());
  const strVal = typeof value === 'string' ? value : String(value ?? '');

  useEffect(() => subscribeInkBaker(() => setEpoch(getInkBakeEpoch())), []);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el || focused || !strVal || isJsdomEnv()) {
      setBaked(null);
      return;
    }
    const cs = window.getComputedStyle(el);
    const inkColor = cs.color && cs.color !== 'rgba(0, 0, 0, 0)' && cs.color !== 'transparent' ? cs.color : '#142b52';
    const { fontCss, fontSizePx, lineHeightPx } = buildFontCss(cs);
    setBaked(
      bakeInkBitmap({
        text: strVal,
        role: 'hand',
        fontCss,
        fontSizePx,
        lineHeightPx,
        color: inkColor,
        maxWidthPx: Math.max(80, el.clientWidth || 190),
        align: 'left',
        multiline: false,
        seedKey: `inp:${rest.name ?? testId ?? strVal}`,
      }),
    );
  }, [strVal, focused, epoch, rest.name, testId]);

  return (
    <span className="ink-input-shell">
      <input
        {...rest}
        ref={inputRef}
        data-testid={testId}
        value={strVal}
        className={`${className ?? ''} ${baked && !focused ? 'ink-baked-masked' : ''}`}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
      />
      {baked && !focused && (
        <img
          src={baked.src}
          alt=""
          aria-hidden="true"
          width={baked.cssW}
          height={baked.cssH}
          className="ink-baked-input-overlay"
        />
      )}
    </span>
  );
};

export interface BakedInkTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  testId?: string;
}

export const BakedInkTextarea: React.FC<BakedInkTextareaProps> = ({ testId, className, value, onFocus, onBlur, ...rest }) => {
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  const [focused, setFocused] = useState(false);
  const [baked, setBaked] = useState<BakedInkBitmap | null>(null);
  const [epoch, setEpoch] = useState<number>(() => getInkBakeEpoch());
  const strVal = typeof value === 'string' ? value : String(value ?? '');

  useEffect(() => subscribeInkBaker(() => setEpoch(getInkBakeEpoch())), []);

  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el || focused || !strVal || isJsdomEnv()) {
      setBaked(null);
      return;
    }
    const cs = window.getComputedStyle(el);
    const inkColor = cs.color && cs.color !== 'rgba(0, 0, 0, 0)' && cs.color !== 'transparent' ? cs.color : '#142b52';
    const { fontCss, fontSizePx, lineHeightPx } = buildFontCss(cs);
    setBaked(
      bakeInkBitmap({
        text: strVal,
        role: 'hand',
        fontCss,
        fontSizePx,
        lineHeightPx,
        color: inkColor,
        maxWidthPx: Math.max(100, (el.clientWidth || 240) - 4),
        align: 'left',
        multiline: true,
        seedKey: `ta:${testId ?? strVal}`,
      }),
    );
  }, [strVal, focused, epoch, testId]);

  return (
    <span className="ink-textarea-shell">
      <textarea
        {...rest}
        ref={taRef}
        data-testid={testId}
        value={strVal}
        className={`${className ?? ''} ${baked && !focused ? 'ink-baked-masked' : ''}`}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
      />
      {baked && !focused && (
        <img
          src={baked.src}
          alt=""
          aria-hidden="true"
          width={baked.cssW}
          height={baked.cssH}
          className="ink-baked-textarea-overlay"
        />
      )}
    </span>
  );
};
