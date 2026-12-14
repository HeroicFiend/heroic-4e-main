/**
 * Firebase client initialization.
 * Config comes from env vars set at build time.
 * If not configured, auth features are disabled gracefully.
 */

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth, connectAuthEmulator, type Auth,
  GoogleAuthProvider, signInWithPopup,
  createUserWithEmailAndPassword, signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut as fbSignOut, onAuthStateChanged, type User,
} from 'firebase/auth';
import {
  initializeFirestore, getFirestore, connectFirestoreEmulator, memoryLocalCache, persistentLocalCache, persistentMultipleTabManager,
  type Firestore,
  doc, getDoc, setDoc, deleteDoc, collection, query, where, getDocs, orderBy, limit,
  serverTimestamp, updateDoc, addDoc, runTransaction, onSnapshot, arrayRemove,
} from 'firebase/firestore';
import {
  getAnalytics, type Analytics,
  logEvent as fbLogEvent, setUserId as fbSetUserId,
  setAnalyticsCollectionEnabled as fbSetAnalyticsCollectionEnabled,
} from 'firebase/analytics';
import {
  getStorage, connectStorageEmulator, ref as storageRef, uploadBytes, getDownloadURL, deleteObject,
  type FirebaseStorage,
} from 'firebase/storage';
import { ref, readonly } from 'vue';
import { firestoreTransportSettings } from './utils/firestoreTransport.js';
import { messagingSenderIdFrom } from './utils/pushNotifications.js';
import { withoutUnsaveableStats } from './utils/firestoreSafe.js';

let app: FirebaseApp | null = null;
let auth: Auth | null = null;
let db: Firestore | null = null;
let storage: FirebaseStorage | null = null;
let analytics: Analytics | null = null;

const currentUser = ref<User | null>(null);
const isAuthReady = ref(false);
const isAuthEnabled = ref(false);

// Existing builder helpers call getAuth() without an app argument.
const EMULATOR_APP_NAME = '[DEFAULT]';
const EMULATOR_READY = Symbol.for('heroic4e.release-emulator.ready');
const STORAGE_EMULATOR_READY = Symbol.for('heroic4e.release-emulator.storage');
/** The Storage emulator's bucket in emulator mode (the messaging checks upload attachments to it). */
const EMULATOR_STORAGE_BUCKET = 'demo-heroic4e-release-test.appspot.com';

/** The emulator app's Storage, connected to the local emulator once per app (the SDK keeps one instance). */
function emulatorStorage(a: FirebaseApp, host: string, port = 9199): FirebaseStorage {
  const s = getStorage(a);
  if (Reflect.get(a, STORAGE_EMULATOR_READY) !== true) {
    connectStorageEmulator(s, host, port);
    Reflect.set(a, STORAGE_EMULATOR_READY, true);
  }
  return s;
}

/** Explicit opt-in only; invalid local-test configuration fails before SDK setup. */
export function firebaseEmulatorOptions(env: Record<string, unknown>, hostname: string) {
  const flag = env.VITE_FIREBASE_EMULATORS;
  if (flag === undefined || flag === '' || flag === 'false') return null;
  if (flag !== 'true') throw new Error('VITE_FIREBASE_EMULATORS must be true or false.');
  if (env.DEV !== true) throw new Error('Firebase emulators are only available in development.');
  if (!['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname)) throw new Error('Firebase emulator testing requires a loopback page.');
  const projectId = env.VITE_FIREBASE_PROJECT_ID || 'demo-heroic4e-release-test';
  if (projectId !== 'demo-heroic4e-release-test') throw new Error('Firebase emulator testing requires project demo-heroic4e-release-test.');
  // 0.8.353 (V-CTABLE2): a probe may run its own emulator port set beside another lane's (the defaults otherwise).
  const port = (v: unknown, d: number): number => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 65536 ? n : d; };
  return {
    projectId: 'demo-heroic4e-release-test', host: '127.0.0.1',
    ports: { auth: port(env.VITE_FIREBASE_EMULATOR_AUTH_PORT, 9099), firestore: port(env.VITE_FIREBASE_EMULATOR_FIRESTORE_PORT, 8080), storage: port(env.VITE_FIREBASE_EMULATOR_STORAGE_PORT, 9199) },
  };
}

function emulatorOptions() {
  return firebaseEmulatorOptions(import.meta.env, typeof location === 'undefined' ? '' : location.hostname);
}

export function initFirebaseClient() {
  const emulator = emulatorOptions();
  if (emulator) {
    const existing = getApps().find(a => a.name === EMULATOR_APP_NAME);
    if (existing) { adoptExistingApp(); return; }
    app = initializeApp({
      apiKey: 'demo-local-key', projectId: emulator.projectId, authDomain: 'localhost',
      storageBucket: EMULATOR_STORAGE_BUCKET,
    }, EMULATOR_APP_NAME);
    auth = getAuth(app);
    connectAuthEmulator(auth, `http://${emulator.host}:${emulator.ports.auth}`);
    // 0.8.365 (lane TB, qa8hyEIR): a probe may ask for the production cache (IndexedDB, every tab) to see what a device
    // opened later shows before the server answers; the default stays memory-only.
    db = initializeFirestore(app, {
      localCache: import.meta.env.VITE_FIREBASE_EMULATOR_PERSIST === 'true'
        ? persistentLocalCache({ tabManager: persistentMultipleTabManager() }) : memoryLocalCache(),
    });
    connectFirestoreEmulator(db, emulator.host, emulator.ports.firestore);
    // Storage goes to the local emulator (campaign messaging attachments); never the cloud bucket.
    storage = emulatorStorage(app, emulator.host, emulator.ports.storage);
    Reflect.set(app, EMULATOR_READY, true);
    // No analytics in this local-only mode.
    analytics = null;
    isAuthEnabled.value = true;
    onAuthStateChanged(auth, user => { currentUser.value = user; isAuthReady.value = true; });
    return;
  }
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;

  if (!apiKey || !projectId) {
    console.log('Firebase not configured (no VITE_FIREBASE_API_KEY). Auth disabled.');
    isAuthReady.value = true;
    return;
  }

  const messagingSenderId: string | undefined = import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID
    || messagingSenderIdFrom(import.meta.env.VITE_FIREBASE_APP_ID);
  app = initializeApp({
    apiKey,
    authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || `${projectId}.firebaseapp.com`,
    projectId,
    // Storage bucket uses the new Firebase naming format (post-Oct 2024).
    // Without this, getStorage(app) returns a Storage instance bound to no
    // bucket, and uploads (e.g., bug-report screenshots) fail silently.
    storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
    ...(import.meta.env.VITE_FIREBASE_APP_ID ? { appId: import.meta.env.VITE_FIREBASE_APP_ID } : {}),
    // Web push (0.8.349) needs the sender id; the app id carries it ("1:<project number>:web:…").
    ...(messagingSenderId ? { messagingSenderId } : {}),
    ...(import.meta.env.VITE_FIREBASE_MEASUREMENT_ID ? { measurementId: import.meta.env.VITE_FIREBASE_MEASUREMENT_ID } : {}),
  });

  // Analytics: works when GA4 is linked to the Firebase project.
  // measurementId env var is optional — the SDK can detect it from the linked property.
  try { analytics = getAnalytics(app); } catch { /* analytics not available */ }
  applyAnalyticsOptOut(); // sticky internal-traffic exclusion (owner/test browsers)

  auth = getAuth(app);
  // Offline persistence: session mode runs at real tables on venue wifi —
  // writes must queue locally through dropouts and sync on reconnect
  // (hasPendingWrites already surfaces sync state in the session UI).
  // Multi-tab manager keeps sheet + VTT tabs from fighting over the cache.
  // WebKit (Safari, and every browser on iPad/iPhone) gets long polling: its
  // streaming channel could stall seconds after load and leave every later
  // read hanging until an app switch (see utils/firestoreTransport.ts).
  const transport = typeof navigator === 'undefined'
    ? {}
    : firestoreTransportSettings(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  try {
    db = initializeFirestore(app, {
      localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
      ...transport,
    });
  } catch {
    // Private-mode browsers or storage-denied environments fall back to
    // memory-only — same behavior as before this change.
    db = initializeFirestore(app, { ...transport });
  }
  storage = getStorage(app);
  isAuthEnabled.value = true;

  onAuthStateChanged(auth, (user) => {
    currentUser.value = user;
    isAuthReady.value = true;
  });
}

/**
 * Adopt an already-initialized Firebase app when THIS copy of the module
 * never ran initFirebaseClient. Vite can serve two instances of this
 * module in one page — the app's import graph gets version-stamped URLs
 * after a dep-cache bust, while a bare dynamic import('/src/firebase.ts')
 * (our QA probes) gets a fresh copy with null singletons. Firebase itself
 * is a per-page singleton (getApps()), so the second copy can adopt the
 * first's app and get working auth/db handles. No-op when this copy
 * initialized normally; returns false when Firebase never started at all.
 */
function adoptExistingApp(): boolean {
  const emulator = emulatorOptions();
  if (app) {
    if (emulator && (app.name !== EMULATOR_APP_NAME || Reflect.get(app, EMULATOR_READY) !== true)) throw new Error('The local Firebase app is not connected. Reload the page.');
    return true;
  }
  const existing = getApps().find(a => emulator ? a.name === EMULATOR_APP_NAME : Reflect.get(a, EMULATOR_READY) !== true);
  if (!existing) return false;
  if (emulator && (existing.options.projectId !== emulator.projectId || Reflect.get(existing, EMULATOR_READY) !== true)) {
    throw new Error('The local Firebase app was not connected to its emulators. Reload the page.');
  }
  app = existing;
  auth = getAuth(app);
  db = getFirestore(app); // returns the already-initialized instance
  storage = emulator ? emulatorStorage(app, emulator.host, emulator.ports.storage) : getStorage(app);
  isAuthEnabled.value = true;
  onAuthStateChanged(auth, (user) => {
    currentUser.value = user;
    isAuthReady.value = true;
  });
  return true;
}

// ── Auth methods ─────────────────────────────────────────────

export async function signInWithGoogle(): Promise<void> {
  if (!auth && !adoptExistingApp()) return;
  const provider = new GoogleAuthProvider();
  await signInWithPopup(auth!, provider);
}

export async function signInWithEmail(email: string, password: string): Promise<void> {
  if (!auth && !adoptExistingApp()) throw new Error('Auth not initialized');
  await signInWithEmailAndPassword(auth!, email, password);
}

export async function signUpWithEmail(email: string, password: string): Promise<string> {
  if (!auth && !adoptExistingApp()) throw new Error('Auth not initialized');
  const result = await createUserWithEmailAndPassword(auth!, email, password);
  return result.user.uid;
}

export async function resetPassword(email: string): Promise<void> {
  if (!auth) throw new Error('Auth not initialized');
  await sendPasswordResetEmail(auth, email);
}

/**
 * Work that must happen while the account is still signed in (the rules need it): today, forgetting this device's
 * push token so the next account on this browser doesn't get the last one's alerts. Each hook gets
 * SIGN_OUT_HOOK_MS and its failure never blocks the sign-out.
 */
const beforeSignOutHooks = new Set<(uid: string) => Promise<void>>();
const SIGN_OUT_HOOK_MS = 3000;
export function onBeforeSignOut(hook: (uid: string) => Promise<void>): () => void {
  beforeSignOutHooks.add(hook);
  return () => { beforeSignOutHooks.delete(hook); };
}

export async function signOut(): Promise<void> {
  if (!auth) return;
  const uid = auth.currentUser?.uid;
  if (uid && beforeSignOutHooks.size) {
    await Promise.all([...beforeSignOutHooks].map(h => Promise.race([
      h(uid).catch(() => { /* best effort */ }),
      new Promise<void>(resolve => setTimeout(resolve, SIGN_OUT_HOOK_MS)),
    ])));
  }
  await fbSignOut(auth);
}

/** The page's Firebase app (null when Firebase isn't configured). Web push needs it for getMessaging(). */
export function getFirebaseApp(): FirebaseApp | null {
  if (!app) adoptExistingApp();
  return app;
}

export async function getIdToken(): Promise<string | null> {
  if (!auth?.currentUser) return null;
  return auth.currentUser.getIdToken();
}

export function useFirebaseAuth() {
  if (!app) adoptExistingApp(); // second module copy: attach to the page's app
  return {
    currentUser: readonly(currentUser),
    isAuthReady: readonly(isAuthReady),
    isAuthEnabled: readonly(isAuthEnabled),
  };
}

// ── Firestore helpers ────────────────────────────────────────

export function getDb(): Firestore {
  if (!db && !adoptExistingApp()) throw new Error('Firestore not initialized');
  return db!;
}

// ── User profile ─────────────────────────────────────────────

export interface UserProfile {
  username: string;
  displayName: string;
  email: string;
  bio?: string;
  publicProfile?: boolean;
  createdAt: unknown;
  /** Content policy acceptance — version string or null if never accepted */
  acceptedPolicyVersion?: string | null;
  acceptedPolicyAt?: unknown;
  preferences: {
    showHomebrew: boolean;
    theme: string;
  };
}

export async function getUserProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(getDb(), 'users', uid));
  return snap.exists() ? snap.data() as UserProfile : null;
}

export async function createUserProfile(uid: string, data: Partial<UserProfile>): Promise<void> {
  await setDoc(doc(getDb(), 'users', uid), {
    username: data.username || '',
    displayName: data.displayName || '',
    email: data.email || '',
    createdAt: serverTimestamp(),
    preferences: { showHomebrew: false, theme: 'dark' },
    ...data,
  });
}

export async function acceptContentPolicy(uid: string, version: string): Promise<void> {
  await updateDoc(doc(getDb(), 'users', uid), {
    acceptedPolicyVersion: version,
    acceptedPolicyAt: serverTimestamp(),
  });
}

export async function updateUserProfile(uid: string, data: Partial<UserProfile>): Promise<void> {
  await updateDoc(doc(getDb(), 'users', uid), data as Record<string, unknown>);
  // Keep the PUBLIC mirror current. users/{uid} is owner-only (it carries
  // email), so visitor-facing pages read publicProfiles/{uid} instead —
  // without the mirror, public profiles were readable by NOBODY but their
  // owner (telemetry: anon permission-denied on /user/<name>, tagged
  // UserProfilePublicPage by the 0.8.170 enrichment).
  if ('username' in data || 'displayName' in data || 'bio' in data || 'publicProfile' in data) {
    try {
      const fresh = await getDoc(doc(getDb(), 'users', uid));
      if (fresh.exists()) {
        const u = fresh.data();
        await setDoc(doc(getDb(), 'publicProfiles', uid), {
          username: u.username ?? null,
          displayName: u.displayName ?? u.username ?? null,
          bio: u.bio ?? '',
          publicProfile: u.publicProfile === true,
          createdAt: u.createdAt ?? null,
          updatedAt: serverTimestamp(),
        }, { merge: true });
      }
    } catch { /* mirror lag heals on the next profile save */ }
  }
}

// ── Username system ──────────────────────────────────────────

/** Check if a username is taken. If currentUid is provided, returns false if the current user owns it. */
export async function isUsernameTaken(username: string, currentUid?: string): Promise<boolean> {
  const snap = await getDoc(doc(getDb(), 'usernames', username.toLowerCase()));
  if (!snap.exists()) return false;
  // If the current user owns this username, it's not "taken" from their perspective
  if (currentUid && snap.data()?.uid === currentUid) return false;
  return true;
}

export async function claimUsername(uid: string, username: string): Promise<void> {
  const lower = username.toLowerCase();
  const usernameRef = doc(getDb(), 'usernames', lower);
  const userRef = doc(getDb(), 'users', uid);

  // Atomic transaction: check + claim in one operation to prevent race conditions.
  // If two users try to claim the same username simultaneously, only one succeeds.
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(usernameRef);
    if (snap.exists()) {
      const ownerUid = snap.data()?.uid;
      if (ownerUid !== uid) {
        throw new Error('Username already taken');
      }
      // User already owns this username — just update profile
    } else {
      // Claim it — inside the transaction, this is atomic
      tx.set(usernameRef, { uid });
    }
    // Store the handle with the case the user chose (display); the
    // usernames/{lower} index key above keeps uniqueness case-insensitive,
    // and getUserByUsername/isUsernameTaken always lowercase their lookups.
    tx.update(userRef, { username, displayName: username });
  });
}

// ── Character saves (Firestore) ──────────────────────────────

export interface FirestoreCharacter {
  id: string;
  ownerUid: string;
  name: string;
  level: number;
  raceName: string | null;
  className: string | null;
  visibility: 'private' | 'campaign' | 'unlisted' | 'public';
  campaignIds: string[];
  /** Campaigns where the DM has hidden this character from the players
   *  (a user's private NPC). Written by the character's OWNER — which is
   *  the DM in the case this exists for — and read by the character's own
   *  Firestore read rule, so a hidden character stops being fetchable by
   *  id through the campaign link. */
  hiddenInCampaigns?: string[];
  /** UIDs of specific users who can view this character */
  sharedWith?: string[];
  /** Discoverable tags (e.g. "Forgotten Realms", "Striker", "Eladrin") */
  tags?: string[];
  /** Homebrew packs this character draws from (badge for DMs and lists). */
  usedHomebrewPacks?: Array<{ id: string; name: string }>;
  /** Stamped by saveCharacterPortrait; shown on tokens and list rows. Since 0.8.319 it is the square
   *  the player framed; older portraits are the uploaded file as it was. */
  portraitUrl?: string;
  portraitShape?: string;
  /** The uploaded original behind a framed portrait, kept so it can be re-framed without a new upload. */
  portraitSourceUrl?: string;
  /** How portraitSourceUrl was framed (utils/portraitFrame.ts). */
  portraitFrame?: { cx: number; cy: number; zoom: number };
  /** Build guide (roadmap C2-full): owner-written long-form notes shown
   *  on the public page — leveling path, tactics, why the picks. */
  guideText?: string | null;
  createdAt: unknown;
  updatedAt: unknown;
  payload: unknown; // The full SavedBuild object
  /** Builder-stamped derived stats (see `CachedCharacterStats`). `listCharacters`
   *  spreads the whole doc, so this has always been here at runtime — it was
   *  simply undeclared, and every reader re-typed it by hand. Missing on
   *  characters last saved before the snapshot existed. */
  cachedStats?: CachedCharacterStats;
  /** 0.8.351 (H-GIFT2): every campaign gift this character accepted, by gift id — written field by field on accept,
   *  never by a builder save, so it outlives a stale tab (utils/campaignGifts.ts giftsToReapply). */
  acceptedGifts?: Record<string, import('@heroic4e/shared').AcceptedGiftRecord>;
  /** 0.8.353 (B-HYB3): the assassin poisons prepared at the last extended rest — recipe internal ids, one per vial
   *  (utils/poisonPreparation.ts). A TOP-LEVEL field like sheetNotes, so a builder save never clobbers it. */
  preparedPoisons?: string[];
}

export async function listCharacters(uid: string): Promise<FirestoreCharacter[]> {
  const q2 = query(
    collection(getDb(), 'characters'),
    where('ownerUid', '==', uid),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q2);
  // Proving Grounds run clones are internal plumbing — every run minted a
  // duplicate into the pickers ("Tempus — Fighter 1" twice). Runs
  // load clones by id through member docs; lists never show them.
  return snap.docs
    .map(d => ({ id: d.id, ...d.data() } as FirestoreCharacter))
    .filter(c => (c as FirestoreCharacter & { kind?: string }).kind !== 'proving-clone');
}

/** Derived stats cached on the character doc so the VTT (and DM views) can
 *  read them without re-running the full interpreter. Computed at save time. */
export interface CachedCharacterStats {
  /** 0.8.353 (B-HYB3): the assassin poisons the build knows and its vials a day (utils/poisonUseStamp) — the campaign
   *  table's vials and the delve lobby's prompt read it; absent when the build knows none or was saved before 0.8.353. */
  poisonUse?: import('./utils/poisonUseStamp.js').PoisonUseStamp;
  /** 0.8.351 (B-RULES2): the app version that derived this stamp (utils/stampVersion); absent before 0.8.351. */
  stampVersion?: string;
  /** Builder-resolved creature size; optional for older saves. */
  size?: string;
  maxHp: number;
  surgesPerDay: number;
  surgeValue: number;
  speed: number;
  initiative?: number;
  defenses: { ac: number; fortitude: number; reflex: number; will: number };
  /** Final ability scores (racial mods included). */
  abilities?: Record<string, number>;
  /** Builder-computed 'Saving Throws' stat (Human Perseverance etc.). */
  savingThrowBonus?: number;
  /** 0.8.359: the failed death saves that kill the character, when not three ('Death Saves Count'). */
  deathSavesToDie?: number;
  /** Resist/vulnerable entries so the VTT can adjust typed damage. */
  resistances?: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }>;
  /** Party role from the class entry ('Defender' | 'Leader' | 'Striker' |
   *  'Controller') — stamped at save for the party readiness card; older
   *  saves lack it and readers fall back to the static class map. */
  role?: string;
  /** ALL trained skills from the engine's `<Skill> Trained` flags — includes
   *  class auto-training (Rogue Stealth/Thievery), Skill Training feats,
   *  backgrounds, themes. The payload's trainedSkills array holds only the
   *  user's builder picks; older saves lack this and readers fall back. */
  trainedSkills?: string[];
  /** Missing = legacy/unverified; [] = resolved no proficiencies. */
  proficiencies?: string[];
  /** Missing = legacy; [] = resolved no selected companion providers. */
  selectedCompanionProviders?: import('./utils/companionProviders.js').SelectedCompanionProvider[];
  /** Powers GRANTED by features/traits (racial powers, wizard cantrips,
   *  Call Spirit Companion…) — they never pass through the user's power
   *  picks, so the VTT powers tab missed them. Same
   *  grantedIds filter the sheet uses; older saves lack this. */
  grantedPowers?: Array<{ id: string; name: string }>;
}

/** Deep-strip `undefined` values from plain objects/arrays. Firestore
 *  rejects undefined ANYWHERE in a document, and three separate builds
 *  have now shipped a nested undefined into the payload (enchantments and
 *  augments — abilityPicks): per-source
 *  stripping keeps losing. Non-plain objects (Timestamp, FieldValue
 *  sentinels like serverTimestamp()) pass through untouched. */
function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map(v => stripUndefinedDeep(v)) as unknown as T;
  }
  if (value !== null && typeof value === 'object'
      && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, stripUndefinedDeep(v)]),
    ) as T;
  }
  return value;
}

export async function saveCharacter(uid: string, charId: string | null, data: {
  name: string; level: number; raceName: string | null; className: string | null; payload: unknown;
  cachedStats?: CachedCharacterStats;
  /** Homebrew packs this character draws from — shown as a badge to DMs.
   *  Pass [] to clear; omit to leave any existing value untouched. */
  usedHomebrewPacks?: Array<{ id: string; name: string }>;
}): Promise<string> {
  const id = charId || doc(collection(getDb(), 'characters')).id;
  let cachedStats = data.cachedStats;
  if (cachedStats) {
    const { stats, dropped } = withoutUnsaveableStats(cachedStats as unknown as Record<string, unknown>);
    if (dropped.length) {
      console.warn(`[save] cached stats ${dropped.join(', ')} nest an array inside an array, which Firestore refuses — saved without ${dropped.length === 1 ? 'it' : 'them'}`);
      cachedStats = stats as unknown as CachedCharacterStats;
    }
  }
  const docData: Record<string, unknown> = {
    ownerUid: uid,
    name: data.name,
    level: data.level,
    raceName: data.raceName,
    className: data.className,
    payload: data.payload,
    ...(cachedStats ? { cachedStats } : {}),
    ...(data.usedHomebrewPacks ? { usedHomebrewPacks: data.usedHomebrewPacks } : {}),
    updatedAt: serverTimestamp(),
  };
  if (!charId) {
    // Only on create — re-saves must not wipe campaign sharing or visibility.
    docData.createdAt = serverTimestamp();
    docData.visibility = 'private';
    docData.campaignIds = [];
  }
  // 0.8.343 (Discord: "powers come back after a save"): `merge: true` deep-merges nested maps, so a key the
  // new payload no longer has (a power taken out of its slot, a choice cleared, a stale cached-stats bucket) survived in
  // the cloud copy and came back on the next load. Each top-level field this save writes is now replaced whole
  // (`mergeFields`); the fields it does not write (visibility, campaignIds, sharing, portrait, notes, guide) stay as
  // they are. Every save path sends the builder's full serializePayload, so nothing the builder keeps is lost.
  const written = stripUndefinedDeep(docData);
  await setDoc(doc(getDb(), 'characters', id), written, { mergeFields: Object.keys(written) });
  return id;
}

/**
 * 0.8.351 (B-RULES2): write a re-derived stamp over an outdated one (utils/stampVersion) — `cachedStats` only, replaced
 * whole. Not `updatedAt`: the character was not edited, its numbers were re-read under the current rules. Owner only
 * (the characters rule's update arm).
 */
export async function refreshCharacterStamp(charId: string, cachedStats: CachedCharacterStats): Promise<void> {
  const { stats } = withoutUnsaveableStats(cachedStats as unknown as Record<string, unknown>);
  await updateDoc(doc(getDb(), 'characters', charId), { cachedStats: stripUndefinedDeep(stats) });
}

export async function loadCharacter(charId: string): Promise<FirestoreCharacter | null> {
  const snap = await getDoc(doc(getDb(), 'characters', charId));
  return snap.exists() ? { id: snap.id, ...snap.data() } as FirestoreCharacter : null;
}

export async function deleteCharacter(charId: string): Promise<void> {
  // 0.8.363 verify (98srOdwm): take the character off the owner's row in every campaign it is linked to
  // first. A deleted character left on a member row could never be read again (the read rule has no document to
  // judge), so every DM and player opening that campaign logged "Party state: failed to read character …: Missing or
  // insufficient permissions". The owner may write their own row's characterIds (firestore.rules, members); a row
  // that is gone or refuses is skipped and the delete still goes ahead.
  try {
    const snap = await getDoc(doc(getDb(), 'characters', charId));
    const data = snap.exists() ? snap.data() as { ownerUid?: unknown; campaignIds?: unknown } : null;
    const owner = typeof data?.ownerUid === 'string' ? data.ownerUid : null;
    const campaignIds = Array.isArray(data?.campaignIds) ? data.campaignIds.filter((c): c is string => typeof c === 'string') : [];
    if (owner) {
      await Promise.all(campaignIds.map(cid =>
        updateDoc(doc(getDb(), 'campaigns', cid, 'members', owner), { characterIds: arrayRemove(charId) }).catch(() => { /* left, or not allowed */ })));
    }
  } catch { /* unreadable: delete anyway */ }
  await deleteDoc(doc(getDb(), 'characters', charId));
}

// ── Power Card Decks ─────────────────────────────────────────

export interface PowerCardDeck {
  id: string;
  ownerUid: string;
  name: string;
  style: string;
  /** Hide higher-level scaling text on the cards. Absent = false (legacy). */
  hideHigherLevel?: boolean;
  cards: unknown[];
  createdAt: unknown;
  updatedAt: unknown;
}

export async function listDecks(uid: string): Promise<PowerCardDeck[]> {
  const q2 = query(
    collection(getDb(), 'powerCardDecks'),
    where('ownerUid', '==', uid),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q2);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as PowerCardDeck));
}

export async function saveDeck(uid: string, deckId: string | null, data: {
  name: string; style: string; cards: unknown[]; hideHigherLevel?: boolean;
}): Promise<string> {
  const id = deckId || doc(collection(getDb(), 'powerCardDecks')).id;
  const docData: Record<string, unknown> = {
    ownerUid: uid,
    name: data.name,
    style: data.style,
    hideHigherLevel: data.hideHigherLevel ?? false,
    cards: data.cards,
    updatedAt: serverTimestamp(),
  };
  if (!deckId) docData.createdAt = serverTimestamp();
  await setDoc(doc(getDb(), 'powerCardDecks', id), docData, { merge: true });
  return id;
}

export async function deleteDeck(deckId: string): Promise<void> {
  await deleteDoc(doc(getDb(), 'powerCardDecks', deckId));
}

// ── Pinboard (compendium shortlist) ──────────────────────────
// One doc per user, doc id = uid — the pin list is small and always
// read/written whole, so a keyed doc beats a queried collection.

export interface CloudPin {
  id: string;
  name: string;
  category: string;
  level: number | null;
  addedAt: number;
}

export async function loadPinboard(uid: string): Promise<CloudPin[] | null> {
  const snap = await getDoc(doc(getDb(), 'pinboards', uid));
  if (!snap.exists()) return null;
  const data = snap.data() as { pins?: CloudPin[] };
  return Array.isArray(data.pins) ? data.pins : [];
}

export async function savePinboard(uid: string, pins: CloudPin[]): Promise<void> {
  await setDoc(doc(getDb(), 'pinboards', uid), {
    ownerUid: uid,
    pins,
    updatedAt: serverTimestamp(),
  }, { merge: true });
}

// ── Saved encounters & skill challenges (DM prep tools) ─────────────────────
// Same owner-only shape as powerCardDecks. `payload` is the builder's own
// document (roster/skills/notes) — schema stays client-side on purpose.

export interface SavedPrepDoc {
  id: string;
  ownerUid: string;
  name: string;
  kind: 'encounter' | 'skillChallenge' | 'trap';
  payload: Record<string, unknown>;
  createdAt: unknown;
  updatedAt: unknown;
}

function prepCollection(kind: SavedPrepDoc['kind']): string {
  return kind === 'encounter' ? 'encounters'
    : kind === 'trap' ? 'traps'
      : 'skillChallenges';
}

export async function listPrepDocs(uid: string, kind: SavedPrepDoc['kind']): Promise<SavedPrepDoc[]> {
  const q2 = query(
    collection(getDb(), prepCollection(kind)),
    where('ownerUid', '==', uid),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q2);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as SavedPrepDoc));
}

export async function savePrepDoc(
  uid: string,
  kind: SavedPrepDoc['kind'],
  docId: string | null,
  data: { name: string; payload: Record<string, unknown> },
): Promise<string> {
  const id = docId || doc(collection(getDb(), prepCollection(kind))).id;
  const docData: Record<string, unknown> = {
    ownerUid: uid,
    kind,
    name: data.name,
    payload: data.payload,
    updatedAt: serverTimestamp(),
  };
  if (!docId) docData.createdAt = serverTimestamp();
  await setDoc(doc(getDb(), prepCollection(kind), id), docData, { merge: true });
  return id;
}

export async function deletePrepDoc(kind: SavedPrepDoc['kind'], docId: string): Promise<void> {
  await deleteDoc(doc(getDb(), prepCollection(kind), docId));
}

/** Single prep doc by id (adventure-pack export gathers scene refs). */
export async function getPrepDoc(kind: SavedPrepDoc['kind'], docId: string): Promise<SavedPrepDoc | null> {
  const snap = await getDoc(doc(getDb(), prepCollection(kind), docId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as SavedPrepDoc) : null;
}

export async function updateCharacterVisibility(charId: string, visibility: 'private' | 'campaign' | 'unlisted' | 'public'): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), { visibility });
}

export async function shareCharacterWithUsers(charId: string, uids: string[]): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), {
    visibility: 'campaign', // shared implies at least campaign-level
    sharedWith: uids,
  });
}

export async function getPublicCharacter(charId: string): Promise<FirestoreCharacter | null> {
  const snap = await getDoc(doc(getDb(), 'characters', charId));
  if (!snap.exists()) return null;
  const data = snap.data() as FirestoreCharacter;
  if (data.visibility !== 'public' && data.visibility !== 'unlisted') return null;
  // Spread first so the REAL doc id wins over any stale id field in the data.
  return { ...data, id: snap.id };
}

/** Write the owner's build guide (roadmap C2-full). Empty text clears it. */
export async function setCharacterGuide(charId: string, text: string): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), {
    guideText: text.trim() ? text.slice(0, 20000) : null,
    updatedAt: serverTimestamp(),
  });
}

export async function listPublicCharacters(maxResults = 30): Promise<FirestoreCharacter[]> {
  const q = query(
    collection(getDb(), 'characters'),
    where('visibility', '==', 'public'),
    orderBy('updatedAt', 'desc'),
    limit(maxResults),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreCharacter);
}

export async function listPublicCharactersByUser(ownerUid: string): Promise<FirestoreCharacter[]> {
  const q = query(
    collection(getDb(), 'characters'),
    where('ownerUid', '==', ownerUid),
    where('visibility', '==', 'public'),
    orderBy('updatedAt', 'desc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() }) as FirestoreCharacter);
}

export async function getUserByUsername(username: string): Promise<{ uid: string; profile: UserProfile } | null> {
  const usernameSnap = await getDoc(doc(getDb(), 'usernames', username.toLowerCase()));
  if (!usernameSnap.exists()) return null;
  const uid = usernameSnap.data()?.uid as string;
  if (!uid) return null;
  // Visitor-facing lookup: read the PUBLIC mirror, never users/{uid}
  // (owner-only; carries email). Falls back to the owner-readable doc so
  // owners still see their own page before the mirror's first write.
  try {
    const pub = await getDoc(doc(getDb(), 'publicProfiles', uid));
    if (pub.exists()) return { uid, profile: pub.data() as UserProfile };
  } catch { /* fall through to owner read */ }
  // ONLY the owner may take that fallback. A profile with no mirror is one
  // that was never made public, and for everybody else users/{uid} answers
  // permission-denied — /user/HeroicFiend threw it at every visitor, signed
  // in or out, and the page sat on "Loading profile…" (telemetry,
  // UserProfilePublicPage). No mirror = private, to them.
  if (auth?.currentUser?.uid !== uid) return null;
  const profile = await getUserProfile(uid);
  if (!profile) return null;
  return { uid, profile };
}

// ── Content reports (Phase 4) ────────────────────────────────

/**
 * Report something to the admin queue. A reported campaign message (targetType 'message', parentId
 * `${campaignId}/${threadId}`) carries NO copy of the message: the reporter's client could write anything there.
 * A Cloud Function reads the message from the conversation and writes what it says to
 * reports/{id}/private/snapshot, which only the site owner can read (watchReportSnapshot).
 */
export async function submitContentReport(data: {
  reporterUid: string;
  reporterUsername: string;
  targetType: 'pack' | 'entry' | 'user' | 'character' | 'map' | 'campaign' | 'comment' | 'lfg' | 'message';
  targetId: string;
  /** Parent ID (pack ID for entries, campaign ID for campaign content, `${campaignId}/${threadId}` for a message) */
  parentId?: string | null;
  reason: string; // ReportCategory from contentPolicy.ts
  description: string;
  /** URL or path where the content was found */
  contentUrl?: string | null;
}): Promise<void> {
  await addDoc(collection(getDb(), 'reports'), {
    // Lengths firestore.rules accept for a report.
    reporterUid: data.reporterUid,
    reporterUsername: String(data.reporterUsername ?? '').slice(0, 100),
    targetType: data.targetType,
    targetId: data.targetId,
    parentId: data.parentId ?? null,
    reason: data.reason,
    description: data.description.slice(0, 2000),
    contentUrl: data.contentUrl ? data.contentUrl.slice(0, 1000) : null,
    status: 'new',
    createdAt: serverTimestamp(),
  });
}

/** Owner-only (rules): the admin content-report queue. */
export interface ContentReportRow {
  id: string;
  reporterUid: string;
  reporterUsername: string;
  targetType: string;
  targetId: string;
  parentId: string | null;
  reason: string;
  description: string;
  contentUrl: string | null;
  status: 'new' | 'resolved' | 'dismissed';
  createdAt: unknown;
}

/**
 * Site owner only (rules): the copy of a reported message a Cloud Function checked against the conversation,
 * reports/{id}/private/snapshot — { text, senderUid, senderName, attachmentNames, sentAt, deleted, editedAt,
 * verifiedAt } or { error, verifiedAt }. Live, so "Checking…" turns into the copy when the function writes it.
 * `cb(null)` = not written yet; `onError` gets the read error (the QA viewer is refused).
 */
export function watchReportSnapshot(
  reportId: string,
  cb: (data: Record<string, unknown> | null) => void,
  onError?: (e: { code?: string; message: string }) => void,
): () => void {
  return onSnapshot(
    doc(getDb(), 'reports', reportId, 'private', 'snapshot'),
    snap => cb(snap.exists() ? (snap.data() as Record<string, unknown>) : null),
    e => onError?.(e),
  );
}

export async function listContentReports(max = 100): Promise<ContentReportRow[]> {
  const snap = await getDocs(query(
    collection(getDb(), 'reports'),
    orderBy('createdAt', 'desc'),
    limit(max),
  ));
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as ContentReportRow));
}

export async function setContentReportStatus(id: string, status: 'resolved' | 'dismissed'): Promise<void> {
  await updateDoc(doc(getDb(), 'reports', id), { status });
}

// ── Bug reports ──────────────────────────────────────────────

export async function submitBugReport(data: {
  description: string;
  screenshotDataUrl?: string;
  url: string;
  userAgent: string;
  userId: string | null;
}): Promise<void> {
  await addDoc(collection(getDb(), 'bug_reports'), {
    description: data.description,
    screenshotDataUrl: data.screenshotDataUrl ?? null,
    url: data.url,
    userAgent: data.userAgent,
    userId: data.userId,
    status: 'new',
    createdAt: serverTimestamp(),
  });
}

// ── Analytics helpers ────────────────────────────────────────

// Internal-traffic exclusion: once the site owner or the test account signs
// in on a browser, that browser gets a STICKY opt-out — no custom events,
// no SDK auto-collection — so usage data reflects real users, not our own
// testing. Sticky by design (dev browsers stay excluded even when signed
// out or signed into a throwaway account). To re-include a browser:
// localStorage.removeItem('h4e-analytics-optout') in the console.
const ANALYTICS_OPTOUT_KEY = 'h4e-analytics-optout';
/** The site's own accounts (its owner, its test account): sign-in ids from VITE_INTERNAL_UIDS, comma-separated,
 *  set where the site is built (packages/client/.env.production). Unset = no account is excluded. */
let internalUids: Set<string> | null = null;
function isInternalUid(uid: string): boolean {
  if (!internalUids) {
    const raw = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_INTERNAL_UIDS ?? '';
    internalUids = new Set(String(raw).split(',').map(s => s.trim()).filter(Boolean));
  }
  return internalUids.has(uid);
}

function analyticsOptedOut(): boolean {
  try { return localStorage.getItem(ANALYTICS_OPTOUT_KEY) === '1'; } catch { return false; }
}

/** Disable ALL collection (custom + automatic) for this browser. */
function optOutAnalytics(): void {
  try { localStorage.setItem(ANALYTICS_OPTOUT_KEY, '1'); } catch { /* fine */ }
  if (analytics) {
    try { fbSetAnalyticsCollectionEnabled(analytics, false); } catch { /* silent */ }
  }
}

/** Called after analytics init: enforce a previously-set opt-out. */
export function applyAnalyticsOptOut(): void {
  if (analyticsOptedOut()) optOutAnalytics();
}

export function logAnalyticsEvent(name: string, params?: Record<string, unknown>): void {
  if (!analytics || analyticsOptedOut()) return;
  // A/B over (2026-07-29): the power-card builder won the poll and owns
  // /builder. The variant tag stays so GA charts split cleanly across the
  // cutover date instead of mixing pre- and post-promotion numbers.
  const path = typeof window !== 'undefined' ? window.location.pathname : '';
  const tagged = path.startsWith('/builder')
    ? { builder_variant: 'power-cards', ...params }
    : params;
  try { fbLogEvent(analytics, name, tagged as any); } catch { /* silent */ }
}

export function setAnalyticsUserId(uid: string | null): void {
  if (uid && isInternalUid(uid)) { optOutAnalytics(); return; }
  if (!analytics || analyticsOptedOut()) return;
  try { fbSetUserId(analytics, uid); } catch { /* silent */ }
}

export function isAnalyticsEnabled(): boolean {
  return analytics !== null;
}

// ── Issue Tracker ───────────────────────────────────────────

export type IssueStatus = 'reported' | 'acknowledged' | 'needs-info' | 'in-progress' | 'resolved' | 'closed';
export type IssueType = 'bug' | 'feature' | 'layout';
export type IssueCategory = 'class' | 'race' | 'powers' | 'feats' | 'equipment' | 'skills' | 'abilities' | 'defenses' | 'layout' | 'sheet' | 'compendium' | 'homebrew' | 'monsters' | 'maps' | 'account' | 'other';

export interface IssueDoc {
  id: string;
  title: string;
  description: string;
  type: IssueType;
  category: IssueCategory;
  location: string;
  status: IssueStatus;
  resolution: string | null;
  resolvedInVersion: string | null;
  reporterUid: string;
  reporterName: string;
  screenshots: string[];
  votes: number;
  voters: string[];
  createdAt: any;
  updatedAt: any;
  // Diagnostics — auto-captured context for debugging
  diagnostics: IssueDiagnostics | null;
}

export interface IssueDiagnostics {
  appVersion: string;
  buildTimestamp: string;
  userAgent: string;
  viewport: string;
  currentRoute: string;
  // Character context (if on the builder page)
  characterPayload?: Record<string, unknown>;
  computedStats?: Record<string, number>;
  computedDefenses?: Record<string, number>;
  grantedNames?: string[];
  appliedEntriesCount?: number;
  // Error log
  recentErrors?: string[];
  failedRequests?: string[];
}

export interface IssueComment {
  id: string;
  authorUid: string;
  authorName: string;
  isAdmin: boolean;
  text: string;
  screenshots?: string[];
  createdAt: any;
}

/**
 * The extension a stored screenshot gets: the picked file's own when it is a few plain letters or digits, else one
 * from its type. The tracker's rules accept a screenshot address only in a plain shape, and a file named without
 * an extension ("Screenshot (2)") used to put its whole name there.
 */
export function screenshotExt(file: { name?: string; type?: string }): string {
  const name = String(file.name ?? '');
  const fromName = name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
  if (/^[a-z0-9]{1,5}$/.test(fromName)) return fromName;
  const fromType = (String(file.type ?? '').split('/')[1] ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  return fromType.slice(0, 5) || 'png';
}

/**
 * Upload a screenshot file to Firebase Storage.
 * Returns the public download URL.
 */
export async function uploadScreenshot(file: File, issueId: string, index: number): Promise<string> {
  if (!storage) throw new Error('Storage not initialized');
  const ext = screenshotExt(file);
  const path = `issue-screenshots/${issueId}/${index}.${ext}`;
  const fileRef = storageRef(storage, path);
  await uploadBytes(fileRef, file);
  return getDownloadURL(fileRef);
}

/**
 * Upload a base64 data URL screenshot to Firebase Storage.
 */
export async function uploadScreenshotDataUrl(dataUrl: string, issueId: string, index: number): Promise<string> {
  if (!storage) throw new Error('Storage not initialized');
  const [meta, base64] = dataUrl.split(',');
  const mimeMatch = meta.match(/data:([^;]+)/);
  const mime = mimeMatch?.[1] || 'image/png';
  const ext = mime.split('/')[1] || 'png';
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const path = `issue-screenshots/${issueId}/${index}.${ext}`;
  const fileRef = storageRef(storage, path);
  await uploadBytes(fileRef, bytes, { contentType: mime });
  return getDownloadURL(fileRef);
}

/** Firebase Storage instance for other modules (campaign materials, portraits). */
export function getStorageInstance(): FirebaseStorage {
  if (!storage) throw new Error('Storage not initialized');
  return storage;
}

/**
 * Upload a monster portrait (Monster Builder). Owner-scoped path; the URL
 * lives inside the monster JSON, so no doc update here.
 */
export async function uploadMonsterPortrait(uid: string, monsterId: string, file: File): Promise<string> {
  if (!storage) throw new Error('Storage not initialized');
  const ext = (file.name.split('.').pop() || 'png').toLowerCase();
  const path = `monster-portraits/${uid}/${monsterId}.${ext}`;
  const fileRef = storageRef(storage, path);
  await uploadBytes(fileRef, file, { contentType: file.type || 'image/png' });
  return getDownloadURL(fileRef);
}

/**
 * Save a framed character portrait and stamp it on the character doc (tracker
 * BrcMoFC2vhvJuqhNZXtn). The square the player framed is its own image and becomes portraitUrl, so
 * tokens, the party panel and the sheet show it with no frame logic of their own. The original stays
 * as portraitSourceUrl with the frame, so the portrait can be re-framed without uploading it again.
 * Every save writes new object names: nothing is overwritten, so a cached old image can't linger and
 * copies of the old URL (tokens already on a map) keep working.
 */
export async function saveCharacterPortrait(charId: string, input: {
  /** The framed square, rendered by utils/portraitFrame.ts. */
  framed: Blob;
  frame: { cx: number; cy: number; zoom: number };
  /** A newly picked original, uploaded as the new source… */
  sourceFile?: File | null;
  /** …or the stored original being re-framed (nothing uploaded for it). */
  sourceUrl?: string | null;
}): Promise<{ portraitUrl: string; portraitSourceUrl: string | null }> {
  const store = storage;
  if (!store) throw new Error('Storage not initialized');
  const stamp = Date.now().toString(36);
  const put = async (path: string, data: Blob, contentType: string): Promise<string> => {
    const fileRef = storageRef(store, path);
    await uploadBytes(fileRef, data, { contentType });
    return getDownloadURL(fileRef);
  };
  const framedType = input.framed.type || 'image/png';
  const framedExt = framedType === 'image/webp' ? 'webp' : framedType === 'image/jpeg' ? 'jpg' : 'png';
  const source = input.sourceFile;
  const sourceExt = source ? ((source.name.split('.').pop() || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png') : '';
  const [portraitUrl, portraitSourceUrl] = await Promise.all([
    put(`character-portraits/${charId}/framed-${stamp}.${framedExt}`, input.framed, framedType),
    source
      ? put(`character-portraits/${charId}/source-${stamp}.${sourceExt}`, source, source.type || 'image/png')
      : Promise.resolve(input.sourceUrl ?? null),
  ]);
  const { cx, cy, zoom } = input.frame;
  await updateDoc(doc(getDb(), 'characters', charId), {
    portraitUrl,
    portraitFrame: { cx, cy, zoom },
    ...(portraitSourceUrl ? { portraitSourceUrl } : {}),
  });
  return { portraitUrl, portraitSourceUrl };
}

/**
 * Imported map backgrounds live in Storage, not inside the Firestore map
 * doc — a full-quality background plus a wall-heavy map blows the 1MiB
 * document limit and the SAVE fails (the user-proofing concern, not the
 * pennies). Path is uid-scoped; the returned tokened download URL goes in
 * the map doc and works for VTT players without a Storage read grant.
 */
export async function uploadMapBackground(dataUrl: string): Promise<string> {
  if (!storage) throw new Error('Storage not initialized');
  const uid = auth?.currentUser?.uid;
  if (!uid) throw new Error('Must be signed in to upload a map background');
  // Decode manually — fetch('data:…') is blocked by the site CSP's
  // connect-src allowlist.
  const [meta, b64] = dataUrl.split(',');
  const mime = meta.match(/^data:([^;]+)/)?.[1] ?? 'image/jpeg';
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  const ext = blob.type === 'image/png' ? 'png' : 'jpg';
  const path = `map-backgrounds/${uid}/${crypto.randomUUID()}.${ext}`;
  const fileRef = storageRef(storage, path);
  await uploadBytes(fileRef, blob, { contentType: blob.type || 'image/jpeg' });
  return getDownloadURL(fileRef);
}

/** Best-effort delete of a stored map background by its download URL —
 *  used when the owner removes the background. Failures are swallowed:
 *  an orphaned image costs fractions of a cent, a blocked removal flow
 *  costs a user. */
export async function deleteMapBackgroundByUrl(url: string): Promise<void> {
  if (!storage || !url.includes('firebasestorage.googleapis.com')) return;
  try {
    await deleteObject(storageRef(storage, url));
  } catch { /* already gone, or not ours */ }
}

/** Portrait display shape on the sheet. Square is the default — circular
 *  crops lose too much of typical half/full-body character art. */
export type PortraitShape = 'square' | 'circle';

export async function updateCharacterPortraitShape(charId: string, shape: PortraitShape): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), { portraitShape: shape });
}

/** Custom power-card arrangement on the sheet: user-named sections holding
 *  power ids in display order. Unlisted powers stay in the default
 *  At-Will/Encounter/Daily/Utility groups. Stored on the character doc like
 *  the portrait fields. */
export interface PowerLayout {
  sections: Array<{ name: string; powerIds: string[] }>;
}

export async function updateCharacterPowerLayout(charId: string, layout: PowerLayout | null): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), { powerLayout: layout });
}

/** Sheet notes live as a TOP-LEVEL character field (like powerLayout) so
 *  builder saves — which rewrite the payload wholesale — never clobber
 *  table notes written from the sheet (tracker wCNsmf0U). */
/** 0.8.353 (B-HYB3): which assassin poisons the character prepared (recipe internal ids, one per vial). */
export async function updateCharacterPreparedPoisons(charId: string, recipeIds: string[]): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), { preparedPoisons: recipeIds.filter(x => typeof x === 'string' && x).slice(0, 12) });
}

export async function updateCharacterSheetNotes(charId: string, notes: string): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId), { sheetNotes: notes.slice(0, 20_000) });
}

/** Pre-generate an issue id so screenshots can upload to its Storage path
 *  BEFORE the doc exists — a failed upload must never leave a live issue. */
export function newIssueId(): string {
  return doc(collection(getDb(), 'issues')).id;
}

/** Find an issue this user already filed with this exact title.
 *  Server-side duplicate guard: localStorage-based rate limiting silently
 *  disables when storage is unavailable, and a failed submit that retries
 *  used to file a fresh copy every attempt. */
export async function findMyIssueByTitle(uid: string, title: string): Promise<string | null> {
  const q = query(
    collection(getDb(), 'issues'),
    where('reporterUid', '==', uid),
    where('title', '==', title),
    limit(1),
  );
  const snap = await getDocs(q);
  return snap.empty ? null : snap.docs[0].id;
}

/**
 * Create a new issue. Pass `id` (from newIssueId) when screenshots were
 * uploaded ahead of the doc.
 */
export async function createIssue(data: {
  id?: string;
  title: string;
  description: string;
  type: IssueType;
  category: IssueCategory;
  location: string;
  reporterUid: string;
  reporterName: string;
  screenshots: string[];
  diagnostics: IssueDiagnostics | null;
}): Promise<string> {
  // Lengths are the ones firestore.rules accept for a new issue; longer text is cut here so a long paste is
  // filed instead of refused.
  const payload = {
    title: data.title.slice(0, 200),
    description: data.description.slice(0, 20000),
    type: data.type,
    category: data.category,
    location: data.location.slice(0, 200),
    status: 'reported' as IssueStatus,
    resolution: null,
    resolvedInVersion: null,
    reporterUid: data.reporterUid,
    reporterName: data.reporterName.slice(0, 100),
    screenshots: data.screenshots,
    votes: 1,
    voters: [data.reporterUid],
    diagnostics: data.diagnostics,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (data.id) {
    await setDoc(doc(getDb(), 'issues', data.id), payload);
    return data.id;
  }
  const docRef = await addDoc(collection(getDb(), 'issues'), payload);
  return docRef.id;
}

/**
 * List issues with optional filters.
 */
export async function listIssues(opts?: {
  status?: IssueStatus;
  category?: IssueCategory;
  sortBy?: 'votes' | 'newest' | 'updated';
  limitCount?: number;
}): Promise<IssueDoc[]> {
  const constraints: any[] = [];
  if (opts?.status) constraints.push(where('status', '==', opts.status));
  if (opts?.category) constraints.push(where('category', '==', opts.category));

  const sort = opts?.sortBy || 'newest';
  if (sort === 'votes') constraints.push(orderBy('votes', 'desc'));
  else if (sort === 'updated') constraints.push(orderBy('updatedAt', 'desc'));
  else constraints.push(orderBy('createdAt', 'desc'));

  constraints.push(limit(opts?.limitCount || 50));

  const q = query(collection(getDb(), 'issues'), ...constraints);
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as IssueDoc));
}

/**
 * Get a single issue by ID.
 */
export async function getIssue(id: string): Promise<IssueDoc | null> {
  const snap = await getDoc(doc(getDb(), 'issues', id));
  if (!snap.exists()) return null;
  return { id: snap.id, ...snap.data() } as IssueDoc;
}

/**
 * Toggle vote on an issue.
 */
export async function toggleVote(issueId: string, uid: string): Promise<boolean> {
  const ref = doc(getDb(), 'issues', issueId);
  let voted = false;
  await runTransaction(getDb(), async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists()) return;
    const data = snap.data();
    const voters: string[] = data.voters || [];
    if (voters.includes(uid)) {
      tx.update(ref, {
        votes: Math.max(0, (data.votes || 1) - 1),
        voters: voters.filter(v => v !== uid),
      });
      voted = false;
    } else {
      tx.update(ref, {
        votes: (data.votes || 0) + 1,
        voters: [...voters, uid],
      });
      voted = true;
    }
  });
  return voted;
}

/**
 * Update issue status (admin only — enforced by Firestore rules).
 */
export async function updateIssueStatus(
  issueId: string,
  status: IssueStatus,
  resolution?: string,
  resolvedInVersion?: string,
): Promise<void> {
  await updateDoc(doc(getDb(), 'issues', issueId), {
    status,
    resolution: resolution || null,
    resolvedInVersion: resolvedInVersion || null,
    updatedAt: serverTimestamp(),
  });
}

/**
 * Add a comment to an issue.
 */
export async function addIssueComment(
  issueId: string,
  data: {
    authorUid: string; authorName: string; isAdmin: boolean; text: string; screenshots?: string[];
    /** 'reopen' — comment accompanies a status flip back to reported. The
     *  Discord mirror uses this to post ONE "reopened" notice instead of a
     *  detached "new comment on a resolved report" message. */
    action?: 'reopen';
  },
): Promise<string> {
  const docRef = await addDoc(collection(getDb(), 'issues', issueId, 'comments'), {
    authorUid: data.authorUid,
    // Lengths firestore.rules accept for a comment.
    authorName: data.authorName.slice(0, 100),
    isAdmin: data.isAdmin,
    text: data.text.slice(0, 10000),
    screenshots: data.screenshots || [],
    ...(data.action ? { action: data.action } : {}),
    createdAt: serverTimestamp(),
  });
  // Bump the parent issue's updatedAt so it sorts to top
  await updateDoc(doc(getDb(), 'issues', issueId), { updatedAt: serverTimestamp() });
  return docRef.id;
}

/**
 * List comments on an issue.
 */
export async function listIssueComments(issueId: string): Promise<IssueComment[]> {
  const q = query(
    collection(getDb(), 'issues', issueId, 'comments'),
    orderBy('createdAt', 'asc'),
  );
  const snap = await getDocs(q);
  return snap.docs.map(d => ({ id: d.id, ...d.data() } as IssueComment));
}
