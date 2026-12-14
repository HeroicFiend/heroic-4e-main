/**
 * Firebase Admin SDK initialization.
 *
 * In production (Cloud Run), uses Application Default Credentials.
 * In development, uses FIREBASE_SERVICE_ACCOUNT_KEY env var or
 * falls back to disabled mode (auth middleware passes through).
 */

import admin from 'firebase-admin';

let initialized = false;
let disabled = false;

export function initFirebase(): boolean {
  if (initialized) return !disabled;

  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  const projectId = process.env.FIREBASE_PROJECT_ID;

  if (keyJson) {
    // Service account key provided as JSON string
    try {
      const serviceAccount = JSON.parse(keyJson);
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
      initialized = true;
      console.log('Firebase Admin initialized with service account key.');
      return true;
    } catch (err) {
      console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT_KEY:', err);
    }
  }

  if (projectId) {
    // Application Default Credentials (Cloud Run)
    try {
      admin.initializeApp({ projectId });
      initialized = true;
      console.log(`Firebase Admin initialized with project ID: ${projectId}`);
      return true;
    } catch (err) {
      console.error('Failed to initialize Firebase with project ID:', err);
    }
  }

  // No Firebase credentials — run in auth-disabled mode
  console.log('Firebase Admin not configured. Auth disabled (local dev mode).');
  disabled = true;
  initialized = true;
  return false;
}

export function isFirebaseEnabled(): boolean {
  return initialized && !disabled;
}

export async function verifyToken(token: string): Promise<admin.auth.DecodedIdToken | null> {
  if (!initialized || disabled) return null;
  try {
    return await admin.auth().verifyIdToken(token);
  } catch {
    return null;
  }
}
