import {
  confirmPasswordReset,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
  verifyPasswordResetCode,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { getFirebase } from '@/lib/firebase/client';
import { accountPath } from '@/lib/firebase/paths';
import { startSession } from '@/lib/session';
import { saveDisplayName } from '@/features/settings/settingsService';

export interface SessionUser {
  uid: string;
  email: string;
  displayName: string;
  createdAt: string;
}

export function toSessionUser(user: User): SessionUser {
  const created = user.metadata.creationTime ? new Date(user.metadata.creationTime) : new Date();
  return {
    uid: user.uid,
    email: user.email ?? '',
    displayName: user.displayName ?? '',
    createdAt: created.toISOString(),
  };
}

export async function registerAccount(input: { name: string; email: string; password: string }): Promise<void> {
  const { auth } = getFirebase();
  const credential = await createUserWithEmailAndPassword(auth, input.email, input.password);
  await updateProfile(credential.user, { displayName: input.name });
  // Open the local workspace now so the profile is stored before the first sync cycle.
  startSession(credential.user.uid);
  await saveDisplayName(input.name);
}

export async function loginAccount(email: string, password: string): Promise<void> {
  await signInWithEmailAndPassword(getFirebase().auth, email, password);
}

export async function logoutAccount(): Promise<void> {
  await signOut(getFirebase().auth);
}

/** Sends the reset email. The link returns the user to /login; the reset page itself is /reset-password. */
export async function requestPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(getFirebase().auth, email, { url: `${window.location.origin}/login` });
}

/** Checks an out-of-band reset code and returns the account email it belongs to. */
export async function inspectResetCode(oobCode: string): Promise<string> {
  return verifyPasswordResetCode(getFirebase().auth, oobCode);
}

export async function completePasswordReset(oobCode: string, newPassword: string): Promise<void> {
  await confirmPasswordReset(getFirebase().auth, oobCode, newPassword);
}

/** Updates the display name on the Firebase Auth account (needs a connection). */
export async function updateAuthDisplayName(name: string): Promise<void> {
  const { auth } = getFirebase();
  if (!auth.currentUser) throw new Error('No signed-in user');
  await updateProfile(auth.currentUser, { displayName: name });
}

/** Creates users/{uid} once. The rules require ownerId and the base fields on this document. */
export async function ensureAccountDoc(uid: string, email: string): Promise<void> {
  const { db } = getFirebase();
  const ref = doc(db, accountPath(uid));
  const snapshot = await getDoc(ref);
  if (snapshot.exists()) return;
  await setDoc(ref, {
    id: uid,
    ownerId: uid,
    email,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    version: 1,
    deletedAt: null,
  });
}
