/**
 * Web push for campaign messages (0.8.349) — the pure pieces: what this browser can do, the token doc, the
 * local "this device is on" marker, and which links a notification may open. The Firebase calls live in
 * firebasePush.ts; the Cloud Function that sends is functions/messagingJobs.js; public/sw.js shows the alert.
 */
import { isSameSitePath } from './safeUrl.js';

/** Where this device stands. 'unconfigured' = the build has no VAPID key (the opt-in is hidden). */
export type PushState =
  | 'unsupported'   // no Notification / service worker / PushManager (iPhone/iPad: only from the Home Screen)
  | 'unconfigured'  // no VAPID key or no Firebase app in this build
  | 'no-worker'     // the site's service worker isn't registered (dev builds, or it failed to install)
  | 'denied'        // the browser's permission is blocked for the site
  | 'off'
  | 'on';

export interface PushEnvironment {
  hasNotification: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  permission: 'default' | 'granted' | 'denied' | null;
  vapidKey: string | null | undefined;
  hasApp: boolean;
  hasWorker: boolean;
  /** The token this device registered for the signed-in account (localStorage), if any. */
  storedToken: string | null;
}

export function pushStateOf(env: PushEnvironment): PushState {
  if (!env.hasNotification || !env.hasServiceWorker || !env.hasPushManager) return 'unsupported';
  if (!env.vapidKey || !env.hasApp) return 'unconfigured';
  if (env.permission === 'denied') return 'denied';
  if (!env.hasWorker) return 'no-worker';
  return env.permission === 'granted' && env.storedToken ? 'on' : 'off';
}

/** FCM needs the sender id (the project number); the web app id carries it: "1:<number>:web:<hash>". */
export function messagingSenderIdFrom(appId: string | null | undefined): string | undefined {
  const parts = String(appId ?? '').split(':');
  return parts.length >= 3 && /^\d+$/.test(parts[1]) ? parts[1] : undefined;
}

/** localStorage key of the token this device registered for `uid`. */
export function pushTokenStorageKey(uid: string): string {
  return `h4e.push.token.${uid}`;
}

/** The fields of users/{uid}/pushTokens/{token} besides the two server timestamps (firestore.rules pins this shape). */
export function pushTokenFields(token: string, userAgent: string | null | undefined): { token: string; userAgent: string } {
  return { token, userAgent: String(userAgent ?? '').slice(0, 200) };
}

/** A token Firestore can use as a document id (FCM tokens are ~160 characters of [A-Za-z0-9_:-]). */
export function isUsableToken(token: unknown): token is string {
  return typeof token === 'string' && token.length > 0 && token.length <= 4096 && !token.includes('/')
    && token !== '.' && token !== '..' && !/^__.*__$/.test(token);
}

/** A link a notification click may route to inside the app: a same-site path, never another origin. */
export function isSafeInAppLink(link: unknown): link is string {
  return isSameSitePath(link);
}

/** The one line the opt-in shows for each state (null = show nothing). */
export function pushStateText(state: PushState, iosLike = false): string | null {
  switch (state) {
    case 'on': return 'New messages alert this device, even with the site closed.';
    case 'off': return 'Get an alert on this device when a message arrives.';
    case 'denied': return 'Alerts are blocked for this site in your browser settings.';
    case 'no-worker': return 'Alerts need the installed site; reload the page and try again.';
    case 'unsupported': return iosLike
      ? 'On iPhone and iPad, add Heroic 4e to your Home Screen first, then turn alerts on from there.'
      : null;
    case 'unconfigured': return null;
    default: return null;
  }
}

// ── 0.8.351: hide message text; the VTT's push-state chip ───────────────────────────────

/** The users/{uid} field the Cloud Function reads (functions/messagingPushCore.js PUSH_HIDE_TEXT_FIELD). */
export const PUSH_HIDE_TEXT_FIELD = 'pushHideText';

/** The merge-write that turns "hide message text in alerts" on or off for the account (every device). */
export function pushHideTextUpdate(hide: boolean): { pushHideText: boolean } {
  return { [PUSH_HIDE_TEXT_FIELD]: hide === true } as { pushHideText: boolean };
}

/** Whether the account's profile doc asks for alerts without the message text. */
export function readsPushHideText(profile: Record<string, unknown> | null | undefined): boolean {
  return profile?.[PUSH_HIDE_TEXT_FIELD] === true;
}

export interface PushStateChip {
  /** 'On' | 'Off' | 'Blocked' */
  label: string;
  tone: 'on' | 'off' | 'blocked';
  /** The chip's tooltip / screen-reader sentence. */
  hint: string;
}

/**
 * The compact Messages panel at the table shows where this device stands in one chip: on, off or blocked.
 * Nothing for a build or browser without web push (the full opt-in on the Messages page says why).
 */
export function pushStateChip(state: PushState | null): PushStateChip | null {
  switch (state) {
    case 'on': return { label: 'On', tone: 'on', hint: 'Message alerts are on for this device.' };
    case 'off': return { label: 'Off', tone: 'off', hint: 'Message alerts are off for this device.' };
    case 'denied': return { label: 'Blocked', tone: 'blocked', hint: 'Alerts are blocked for this site in your browser settings.' };
    case 'no-worker': return { label: 'Off', tone: 'off', hint: 'Alerts need the installed site; reload the page and try again.' };
    default: return null;
  }
}
