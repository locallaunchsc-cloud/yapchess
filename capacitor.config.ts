import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.yapchess.app',
  appName: 'YapChess',
  webDir: 'dist/client',
  backgroundColor: '#0e0b12',
  server: {
    // Load the live site so matchmaking, sockets, and voice stay on the same origin.
    url: 'https://yapchess.onrender.com',
    cleartext: false,
  },
  ios: {
    contentInset: 'automatic',
    backgroundColor: '#0e0b12',
    limitsNavigationsToAppBoundDomains: false,
  },
  plugins: {
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#0e0b12',
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0e0b12',
    },
  },
};

export default config;
