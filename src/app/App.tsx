import { useEffect } from 'react';
import { RouterProvider } from 'react-router';
import { useAuthStore } from '@/features/auth/authStore';
import { useThemeSync } from '@/features/settings/useThemeSync';
import { router } from './router';
import { hideSplash, prepareNativeShell } from './useNativeShell';

export default function App() {
  const status = useAuthStore((state) => state.status);

  // Subscribe to Firebase auth once. The returned function unsubscribes on unmount.
  useEffect(() => useAuthStore.getState().init(), []);

  useEffect(() => {
    void prepareNativeShell();
  }, []);

  // Keep the native splash up until the session state is known.
  useEffect(() => {
    if (status !== 'loading') void hideSplash();
  }, [status]);

  useThemeSync();

  return <RouterProvider router={router} />;
}
