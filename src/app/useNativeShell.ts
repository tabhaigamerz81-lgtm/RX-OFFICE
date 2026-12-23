import { useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { useLocation, useNavigate } from 'react-router';
import { logError } from '@/lib/logger';

/** Status bar styling for the Android shell. A no-op in the browser. */
export async function prepareNativeShell(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    if (Capacitor.getPlatform() === 'android') {
      await StatusBar.setBackgroundColor({ color: '#2563eb' });
    }
  } catch (error) {
    logError('Could not configure the status bar', error);
  }
}

export async function hideSplash(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await SplashScreen.hide();
  } catch (error) {
    logError('Could not hide the splash screen', error);
  }
}

/**
 * Android back button: navigates back within the app. On the dashboard it asks before exiting,
 * via onExitRequested, instead of closing the app immediately.
 */
export function useAndroidBackButton(onExitRequested: () => void): void {
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listener = CapacitorApp.addListener('backButton', () => {
      if (location.pathname === '/') {
        onExitRequested();
        return;
      }
      if (location.key !== 'default') {
        navigate(-1);
      } else {
        navigate('/', { replace: true });
      }
    });
    return () => {
      void listener.then((handle) => handle.remove());
    };
  }, [navigate, location.pathname, location.key, onExitRequested]);
}
