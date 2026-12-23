import { create } from 'zustand';
import { onAuthStateChanged } from 'firebase/auth';
import { getFirebase } from '@/lib/firebase/client';
import { logError } from '@/lib/logger';
import { startSession, stopSession } from '@/lib/session';
import { ensureAccountDoc, toSessionUser, type SessionUser } from './authService';

export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated';

interface AuthState {
  /** 'loading' until Firebase reports the persisted session, so protected pages never flash. */
  status: AuthStatus;
  user: SessionUser | null;
  refreshUser: () => void;
  init: () => () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'loading',
  user: null,
  refreshUser: () => {
    const current = getFirebase().auth.currentUser;
    if (current) set({ user: toSessionUser(current) });
  },
  init: () => {
    const { auth } = getFirebase();
    return onAuthStateChanged(auth, (user) => {
      if (user) {
        startSession(user.uid);
        set({ status: 'authenticated', user: toSessionUser(user) });
        ensureAccountDoc(user.uid, user.email ?? '').catch((error: unknown) =>
          logError('Could not confirm the account document; it will be retried at next sign-in', error),
        );
      } else {
        stopSession();
        set({ status: 'unauthenticated', user: null });
      }
    });
  },
}));
