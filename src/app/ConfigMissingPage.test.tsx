import { render, screen } from '@testing-library/react';
import { SplashScreen } from '@capacitor/splash-screen';
import { describe, expect, it, vi } from 'vitest';
import { ConfigMissingPage } from './ConfigMissingPage';

// Pretend to run inside the Android shell, so hideSplash() reaches the Capacitor splash plugin.
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return { ...actual, Capacitor: { ...actual.Capacitor, isNativePlatform: () => true } };
});

vi.mock('@capacitor/splash-screen', () => ({
  SplashScreen: { hide: vi.fn(() => Promise.resolve()) },
}));

describe('ConfigMissingPage', () => {
  it('hides the native splash screen once when it mounts', () => {
    render(<ConfigMissingPage missing={['VITE_FIREBASE_API_KEY']} />);
    expect(SplashScreen.hide).toHaveBeenCalledTimes(1);
  });

  it('keeps the Firebase configuration warning and the list of missing values', () => {
    render(<ConfigMissingPage missing={['VITE_FIREBASE_API_KEY', 'VITE_FIREBASE_APP_ID']} />);
    expect(screen.getByRole('heading', { name: 'Firebase is not configured' })).toBeInTheDocument();
    expect(screen.getByText('VITE_FIREBASE_API_KEY, VITE_FIREBASE_APP_ID')).toBeInTheDocument();
  });
});
