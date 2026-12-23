import { initializeApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';
import {
  AUTH_EMULATOR_PORT,
  EMULATOR_HOST,
  FIRESTORE_EMULATOR_PORT,
  readFirebaseEnv,
} from './config';

export interface FirebaseClients {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
}

let clients: FirebaseClients | null = null;

/** Lazily creates the Firebase app. Throws if the environment is not configured. */
export function getFirebase(): FirebaseClients {
  if (clients) return clients;
  const env = readFirebaseEnv();
  if (!env.ok) {
    throw new Error(`Firebase is not configured. Missing: ${env.missing.join(', ')}`);
  }
  const app = initializeApp(env.config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  if (env.useEmulators) {
    connectAuthEmulator(auth, `http://${EMULATOR_HOST}:${AUTH_EMULATOR_PORT}`, { disableWarnings: true });
    connectFirestoreEmulator(db, EMULATOR_HOST, FIRESTORE_EMULATOR_PORT);
  }
  clients = { app, auth, db };
  return clients;
}
