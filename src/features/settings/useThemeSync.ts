import { useEffect } from 'react';
import { useLocalRecord } from '@/lib/hooks/useLocalData';
import { DEFAULT_ACCENT, DEFAULT_PREFERENCES, PREFERENCES_ID, type ThemeMode } from '@/types/records';

export const THEME_MODE_KEY = 'rx-office:theme-mode';
export const ACCENT_KEY = 'rx-office:accent';

/** Black or white text, whichever reads better on the accent colour. */
export function readableTextOn(hex: string): string {
  const value = parseInt(hex.slice(1), 16);
  const r = (value >> 16) & 255;
  const g = (value >> 8) & 255;
  const b = value & 255;
  const luminance = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return luminance > 0.6 ? '#0f172a' : '#ffffff';
}

function readCache(): { mode: ThemeMode; accent: string } {
  try {
    const mode = localStorage.getItem(THEME_MODE_KEY);
    const accent = localStorage.getItem(ACCENT_KEY);
    return {
      mode: mode === 'light' || mode === 'dark' ? mode : 'system',
      accent: accent && /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : DEFAULT_ACCENT,
    };
  } catch {
    return { mode: 'system', accent: DEFAULT_ACCENT };
  }
}

export function applyTheme(mode: ThemeMode, accent: string): void {
  const root = document.documentElement;
  const prefersDark = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-color-scheme: dark)').matches;
  root.classList.toggle('dark', mode === 'dark' || (mode === 'system' && prefersDark));
  root.style.setProperty('--accent', accent);
  root.style.setProperty('--accent-fg', readableTextOn(accent));
  try {
    localStorage.setItem(THEME_MODE_KEY, mode);
    localStorage.setItem(ACCENT_KEY, accent);
  } catch {
    // Storage can be unavailable (private mode); the theme still applies for this page.
  }
}

/**
 * Applies the synced theme. Until the settings record is available (or while signed out),
 * the cached device value is used so the page does not flash to defaults.
 */
export function useThemeSync(): void {
  const preferences = useLocalRecord('settings', PREFERENCES_ID);
  const cached = readCache();
  const mode = preferences?.theme ?? cached.mode ?? DEFAULT_PREFERENCES.theme;
  const accent = preferences?.accentColor ?? cached.accent;

  useEffect(() => {
    applyTheme(mode, accent);
  }, [mode, accent]);

  useEffect(() => {
    if (mode !== 'system' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => applyTheme(mode, accent);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [mode, accent]);
}
