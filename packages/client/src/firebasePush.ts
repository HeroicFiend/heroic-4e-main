/**
 * Web push for campaign messages (0.8.349): this device's opt-in.
 *
 *   - turning alerts on asks the browser's permission (only ever from a click), gets an FCM registration token for
 *     the site's own service worker (public/sw.js shows the alerts) and stores it at users/{uid}/pushTokens/{token}
 *   - the token is remembered in localStorage per account, which is how this device knows it is "on"
 *   - opening Messages refreshes it (FCM rotates tokens; a dead one the server deleted is written back)
 *   - turning alerts off, or signing out, deletes the token doc
 *
 * firebase/messaging is imported on demand, so pages that never touch the opt-in don't download it.
 */
import { doc, getDoc, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { getDb, getFirebaseApp } from './firebase.js';
import {
  pushStateOf, pushTokenStorageKey, pushTokenFields, isUsableToken, pushHideTextUpdate, readsPushHideText, type PushState,
} from './utils/pushNotifications.js';

const VAPID_KEY: string | undefined = import.meta.env.VITE_FIREBASE_VAPID_KEY || undefined;

function storedToken(uid: string): string | null {
  try { return localStorage.getItem(pushTokenStorageKey(uid)); } catch { return null; }
}
function storeToken(uid: string, token: string | null): void {
  try {
    if (token) localStorage.setItem(pushTokenStorageKey(uid), token);
    else localStorage.removeItem(pushTokenStorageKey(uid));
  } catch { /* private mode: the device simply reads as off next time */ }
}

async function siteWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
  try { return (await navigator.serviceWorker.getRegistration('/')) ?? null; } catch { return null; }
}

/** Where this device stands for `uid` (no prompt, no network). */
export async function pushState(uid: string | null | undefined): Promise<PushState> {
  const w = typeof window === 'undefined' ? null : window;
  const hasNotification = !!w && 'Notification' in w;
  const state = pushStateOf({
    hasNotification,
    hasServiceWorker: !!w && 'serviceWorker' in navigator,
    hasPushManager: !!w && 'PushManager' in w,
    permission: hasNotification ? Notification.permission : null,
    vapidKey: VAPID_KEY,
    hasApp: !!getFirebaseApp(),
    hasWorker: !!(await siteWorker()),
    storedToken: uid ? storedToken(uid) : null,
  });
  if (state === 'off' || state === 'on') {
    // Safari before 16 and some embedded browsers have the APIs but no FCM support
    const { isSupported } = await import('firebase/messaging');
    if (!(await isSupported().catch(() => false))) return 'unsupported';
  }
  return state;
}

async function currentToken(): Promise<string> {
  const app = getFirebaseApp();
  const reg = await siteWorker();
  if (!app || !reg || !VAPID_KEY) throw new Error('Alerts are not available in this build.');
  const { getMessaging, getToken } = await import('firebase/messaging');
  const token = await getToken(getMessaging(app), { vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
  if (!isUsableToken(token)) throw new Error('The browser did not hand out a push token.');
  return token;
}

async function writeToken(uid: string, token: string): Promise<void> {
  await setDoc(doc(getDb(), 'users', uid, 'pushTokens', token), {
    ...pushTokenFields(token, typeof navigator === 'undefined' ? '' : navigator.userAgent),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
}

async function deleteTokenDoc(uid: string, token: string): Promise<void> {
  if (!isUsableToken(token)) return;
  await deleteDoc(doc(getDb(), 'users', uid, 'pushTokens', token));
}

/** Turn alerts on for this device. Call ONLY from a click: it may show the browser's permission prompt. */
export async function enablePush(uid: string): Promise<PushState> {
  if (typeof Notification === 'undefined') return 'unsupported';
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';
  const token = await currentToken();
  const old = storedToken(uid);
  await writeToken(uid, token);
  if (old && old !== token) await deleteTokenDoc(uid, old).catch(() => { /* already gone */ });
  storeToken(uid, token);
  return 'on';
}

/** Turn alerts off for this device: the token doc goes, and the browser's subscription with it. */
export async function disablePush(uid: string): Promise<PushState> {
  const token = storedToken(uid);
  storeToken(uid, null);
  if (token) await deleteTokenDoc(uid, token).catch(() => { /* already gone */ });
  try {
    const app = getFirebaseApp();
    if (app) {
      const { getMessaging, deleteToken } = await import('firebase/messaging');
      await deleteToken(getMessaging(app));
    }
  } catch { /* the doc is gone, which is what stops the alerts */ }
  return 'off';
}

/**
 * Opening Messages on a device that is on: make sure the server still has this device's CURRENT token (FCM rotates
 * them, and the server deletes one FCM calls dead). Writes only when something changed.
 */
export async function refreshPush(uid: string): Promise<void> {
  const old = storedToken(uid);
  if (!old || typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const token = await currentToken();
  if (token !== old) {
    await writeToken(uid, token);
    await deleteTokenDoc(uid, old).catch(() => { /* already gone */ });
    storeToken(uid, token);
    return;
  }
  const snap = await getDoc(doc(getDb(), 'users', uid, 'pushTokens', token));
  if (!snap.exists()) await writeToken(uid, token);
}

/**
 * Signing out: this device stops alerting the account (main.ts registers this with onBeforeSignOut). The browser
 * subscription stays; the next account to turn alerts on here reuses it under its own uid.
 */
export async function forgetPushOnSignOut(uid: string): Promise<void> {
  const token = storedToken(uid);
  if (!token) return;
  storeToken(uid, null);
  await deleteTokenDoc(uid, token);
}

/** 0.8.351: does this account hide the message text in its alerts (every device)? false when unreadable. */
export async function pushHidesText(uid: string): Promise<boolean> {
  try {
    const snap = await getDoc(doc(getDb(), 'users', uid));
    return readsPushHideText(snap.exists() ? snap.data() : null);
  } catch { return false; }
}

/** 0.8.351: alerts say only who wrote and "New message" (true), or the first 100 characters as before (false). */
export async function setPushHidesText(uid: string, hide: boolean): Promise<void> {
  await setDoc(doc(getDb(), 'users', uid), pushHideTextUpdate(hide), { merge: true });
}
