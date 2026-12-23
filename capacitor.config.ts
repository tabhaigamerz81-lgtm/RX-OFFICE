import type { CapacitorConfig } from '@capacitor/cli';

// appId is a placeholder. Replace it with the final Play Store package name before release.
const config: CapacitorConfig = {
  appId: 'com.rxoffice.app',
  appName: 'RX OFFICE',
  webDir: 'dist',
  server: { androidScheme: 'https' },
  plugins: {
    SplashScreen: {
      launchAutoHide: false,
      backgroundColor: '#2563eb',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#2563eb',
      overlaysWebView: false,
    },
    Keyboard: {
      resize: 'body',
      style: 'DARK',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
