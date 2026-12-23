import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { FullScreenLoader } from '@/components/ui';
import { useAuthStore } from '@/features/auth/authStore';

/** Protected routes. While the session is unknown, render a loader instead of the page (no flash). */
export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader label="Checking your session" />;
  if (status === 'unauthenticated') {
    return <Navigate to="/login" replace state={{ from: `${location.pathname}${location.search}` }} />;
  }
  return <>{children}</>;
}

/** Auth pages. Signed-in users are sent to the page they asked for, or the dashboard. */
export function GuestOnly({ children }: { children: ReactNode }) {
  const status = useAuthStore((state) => state.status);
  const location = useLocation();
  if (status === 'loading') return <FullScreenLoader label="Checking your session" />;
  if (status === 'authenticated') {
    const from = (location.state as { from?: unknown } | null)?.from;
    const target = typeof from === 'string' && from.startsWith('/') && from !== '/login' ? from : '/';
    return <Navigate to={target} replace />;
  }
  return <>{children}</>;
}
