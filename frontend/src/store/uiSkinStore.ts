// GenTactix V2 frontend · 双态实装材质皮肤切换状态（field 战地重旧化默认 / drafting 洁净制图室）

import { useEffect, useState } from 'react';

export type UiMaterialSkin = 'field' | 'drafting';

const STORAGE_KEY = 'gentactix.uiMaterialSkin.v1';

function readInitialSkin(): UiMaterialSkin {
  if (typeof window === 'undefined') return 'field';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'drafting' || saved === 'field') return saved;
  } catch {
    // ignore storage quota / privacy mode errors
  }
  return 'field';
}

let currentSkin: UiMaterialSkin = readInitialSkin();
const listeners = new Set<(skin: UiMaterialSkin) => void>();

function applySkinToDom(skin: UiMaterialSkin): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.uiSkin = skin;
}

applySkinToDom(currentSkin);

export function setUiSkin(next: UiMaterialSkin): void {
  if (next === currentSkin) return;
  currentSkin = next;
  applySkinToDom(next);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  }
  for (const fn of listeners) fn(next);
}

export function toggleUiSkin(): void {
  setUiSkin(currentSkin === 'field' ? 'drafting' : 'field');
}

export function uiAssetUrl(skin: UiMaterialSkin, fileName: string): string {
  return `/assets/ui/${skin}/${fileName}`;
}

export function useUiSkin(): [UiMaterialSkin, () => void, (next: UiMaterialSkin) => void] {
  const [skin, setSkinState] = useState<UiMaterialSkin>(() => {
    applySkinToDom(currentSkin);
    return currentSkin;
  });

  useEffect(() => {
    applySkinToDom(currentSkin);
    listeners.add(setSkinState);
    return () => {
      listeners.delete(setSkinState);
    };
  }, []);

  return [skin, toggleUiSkin, setUiSkin];
}
