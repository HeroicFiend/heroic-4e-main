/**
 * Composable for managing a VTT session's lifecycle.
 *
 * Provides reactive session state, DM actions (start, pause, resume, end),
 * player actions (join, leave), and a presence heartbeat.
 */

import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { VttSession, SessionState } from '@heroic4e/shared';
import { PRESENCE_HEARTBEAT_MS } from '@heroic4e/shared';
import {
  getOrCreateSession,
  updateSessionState,
  setSessionMap,
  addConnectedUser,
  removeConnectedUser,
  addOwnPresence,
  removeOwnPresence,
  watchSession,
  watchCampaign,
  getCampaign,
  watchCampaignMembers,
} from '../firebaseCampaigns.js';
import { useFirebaseAuth } from '../firebase.js';
import { provingTrack } from '../proving/telemetry.js';

// How long a player waits for the DM to open the session before the join
// gives up, and how often it re-checks in the meantime.
const JOIN_RETRY_INTERVAL_MS = 3_000;
const JOIN_RETRY_WINDOW_MS = 60_000;

function connectedUserCount(session: VttSession | null): number {
  if (!session) return 0;

  // Firestore session documents created before presence initialization can be
  // visible in the lobby without this field. Only that absent-field shape is
  // compatible; keep malformed values observable instead of coercing them.
  const users = session.connectedUsers;
  if (users === undefined) return 0;
  if (!Array.isArray(users)) {
    throw new TypeError('Invalid VTT session: connectedUsers must be an array');
  }
  return users.length;
}

export function useVttSession(campaignId: string) {
  const session = ref<VttSession | null>(null);
  const isConnected = ref(false);
  const error = ref<string | null>(null);

  const { currentUser } = useFirebaseAuth();
  const memberRole = ref<string | null>(null);
  // The CAMPAIGN document's dmUid. Authority for "may this user drive the
  // session", and deliberately separate from the session document's dmUid.
  const campaignDmUid = ref<string | null>(null);
  let unsubscribe: (() => void) | null = null;
  let membersUnsub: (() => void) | null = null;
  let campaignUnsub: (() => void) | null = null;
  let heartbeatInterval: ReturnType<typeof setInterval> | null = null;
  // A player who opens the VTT before the DM starts the session has no
  // document to write presence into. That is a wait, not a failure, so the
  // join retries quietly while the live subscription watches for the doc.
  let joinRetryInterval: ReturnType<typeof setInterval> | null = null;
  let joinRetryDeadline = 0;
  let lastJoinErrorCode = '';

  // ── Computed ──────────────────────────────────────────────────────────────

  const uid = computed(() => currentUser.value?.uid ?? null);
  // isDM = the session owner (the DM who created it). isOwner is an alias used
  // by callers gating owner-only actions (start/end session).
  const isDM = computed(() => session.value?.dmUid === uid.value);
  const isOwner = isDM;
  // Co-DM: the current user's campaign member role is 'co-dm'. Watched live so a
  // mid-session promotion takes effect immediately.
  const isCoDM = computed(() => memberRole.value === 'co-dm');
  // The campaign's owner, read from the CAMPAIGN document.
  const isCampaignDm = computed(() => !!uid.value && campaignDmUid.value === uid.value);
  // Who may drive the session. This mirrors the rules' isDMorCoDM() exactly:
  // campaigns/{id}.dmUid, or a 'dm'/'co-dm' role on the member document.
  //
  // It must NOT be derived from the session document. session/current is
  // created by startPreparing() (CampaignDashboardPage) and by the proving
  // afterStart hook — never by joinSession() — so before a session exists a
  // session-derived check calls the real DM a player, routes their presence
  // down the members-only write path, and leaves them absent until the retry
  // loop happens to catch a session that may never be started within its
  // window. isDM/isOwner stay session-derived on purpose: they answer "owns
  // the session that exists", which is what the session controls want.
  // (2026-09-11 review.)
  const canControl = computed(() =>
    isCampaignDm.value || isDM.value || memberRole.value === 'dm' || isCoDM.value);
  const isLive = computed(() => session.value?.state === 'active');
  const isPreparing = computed(() => session.value?.state === 'preparing');
  const isPaused = computed(() => session.value?.state === 'paused');
  const isEnded = computed(() => session.value?.state === 'ended');
  const isIdle = computed(() => !session.value || session.value.state === 'idle');

  const connectedCount = computed(() => connectedUserCount(session.value));

  // ── Real-time listener ────────────────────────────────────────────────────

  function connect(): void {
    if (unsubscribe) return;
    unsubscribe = watchSession(campaignId, (s) => {
      session.value = s;
    });
    // Watch the campaign members to resolve the current user's role (→ isCoDM).
    membersUnsub = watchCampaignMembers(campaignId, (members) => {
      memberRole.value = members.find(m => m.uid === uid.value)?.role ?? null;
    });
    // Watch the campaign document for dmUid (→ isCampaignDm). Live, so a
    // hand-over of the campaign takes effect without a reload.
    campaignUnsub = watchCampaign(campaignId, (c) => {
      campaignDmUid.value = c?.dmUid ?? null;
    }, (e) => console.warn('[vtt-session] campaign listener ended:', e?.code ?? e.message));
    isConnected.value = true;
  }

  function disconnect(): void {
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
    if (membersUnsub) {
      membersUnsub();
      membersUnsub = null;
    }
    if (campaignUnsub) {
      campaignUnsub();
      campaignUnsub = null;
    }
    stopHeartbeat();
    cancelJoinRetry();
    isConnected.value = false;
  }

  // ── DM Actions ────────────────────────────────────────────────────────────

  async function startPreparing(): Promise<void> {
    if (!uid.value) return;
    try {
      await getOrCreateSession(campaignId, uid.value);
      await updateSessionState(campaignId, 'preparing');
      error.value = null;
    } catch (err) {
      error.value = `Failed to start session: ${err}`;
    }
  }

  async function goLive(): Promise<void> {
    try {
      await updateSessionState(campaignId, 'active');
      error.value = null;
    } catch (err) {
      error.value = `Failed to go live: ${err}`;
    }
  }

  async function pause(): Promise<void> {
    try {
      await updateSessionState(campaignId, 'paused');
      error.value = null;
    } catch (err) {
      error.value = `Failed to pause: ${err}`;
    }
  }

  async function resume(): Promise<void> {
    try {
      await updateSessionState(campaignId, 'active');
      error.value = null;
    } catch (err) {
      error.value = `Failed to resume: ${err}`;
    }
  }

  async function endSession(): Promise<void> {
    try {
      await updateSessionState(campaignId, 'ended');
      error.value = null;
    } catch (err) {
      error.value = `Failed to end session: ${err}`;
    }
  }

  async function resetToIdle(): Promise<void> {
    try {
      await updateSessionState(campaignId, 'idle');
      error.value = null;
    } catch (err) {
      error.value = `Failed to reset: ${err}`;
    }
  }

  async function loadMap(mapId: string, mapName: string): Promise<void> {
    try {
      await setSessionMap(campaignId, mapId, mapName);
      error.value = null;
    } catch (err) {
      error.value = `Failed to load map: ${err}`;
    }
  }

  // ── Player Actions ────────────────────────────────────────────────────────

  // The DM/Co-DM own the session document and may create it, so their
  // presence keeps the setDoc-merge path. Everyone else takes the
  // update-only path, which the rules allow on an existing document and
  // which can never create one.
  function writePresence(present: boolean): Promise<void> {
    const me = uid.value;
    if (!me) return Promise.resolve();
    if (canControl.value) {
      return present ? addConnectedUser(campaignId, me) : removeConnectedUser(campaignId, me);
    }
    return present ? addOwnPresence(campaignId, me) : removeOwnPresence(campaignId, me);
  }

  // Not every failed presence write deserves a red toast. `not-found` is the
  // player who arrived before the DM opened the session; `permission-denied`
  // is that same arrival against rules not yet deployed. Both are worth
  // waiting out — anything else is a real failure.
  function isWaitingForSession(err: unknown): boolean {
    const code = (err as { code?: unknown } | null | undefined)?.code;
    if (code === 'not-found') return true;
    return code === 'permission-denied' && !canControl.value;
  }

  // The campaign watcher may not have delivered its first snapshot by the
  // time the page joins on mount, and getting the routing wrong costs the DM
  // their presence for a whole retry cycle. One document read settles it
  // before the first write, so the DM takes the setDoc-merge path on the
  // first attempt exactly as they did before this change.
  async function ensureCampaignDmKnown(): Promise<void> {
    if (campaignDmUid.value !== null) return;
    try {
      const c = await getCampaign(campaignId);
      if (c?.dmUid) campaignDmUid.value = c.dmUid;
    } catch { /* the live watcher will fill this in */ }
  }

  async function joinSession(): Promise<void> {
    if (!uid.value) return;
    await ensureCampaignDmKnown();
    try {
      await writePresence(true);
      cancelJoinRetry();
      startHeartbeat();
      error.value = null;
    } catch (err) {
      lastJoinErrorCode = String((err as { code?: unknown } | null)?.code ?? 'unknown');
      if (isWaitingForSession(err)) {
        scheduleJoinRetry();
        return;
      }
      error.value = `Failed to join: ${err}`;
    }
  }

  async function leaveSession(): Promise<void> {
    if (!uid.value) return;
    cancelJoinRetry();
    try {
      await writePresence(false);
      stopHeartbeat();
      error.value = null;
    } catch (err) {
      // Ignore leave errors — user may be navigating away
    }
  }

  // Deferred join: the presence write the player could not land yet, tried
  // again every few seconds for about a minute, and only once the session
  // document has actually shown up on the live subscription.
  function scheduleJoinRetry(): void {
    if (joinRetryInterval) return;
    joinRetryDeadline = Date.now() + JOIN_RETRY_WINDOW_MS;
    joinRetryInterval = setInterval(() => { void attemptJoinRetry(); }, JOIN_RETRY_INTERVAL_MS);
  }

  function cancelJoinRetry(): void {
    if (joinRetryInterval) {
      clearInterval(joinRetryInterval);
      joinRetryInterval = null;
    }
  }

  // The retry window closed without presence landing. No toast — a player
  // waiting on the DM should not see a red error — but silence is exactly
  // what hid the original permission defect, so leave a breadcrumb in the
  // console and one capped telemetry event.
  function giveUpOnJoin(): void {
    const detail = { campaignId, code: lastJoinErrorCode || 'unknown' };
    console.warn('[vtt-session] presence join gave up after 60 s', detail);
    provingTrack('vtt_presence_join_gave_up', detail);
  }

  async function attemptJoinRetry(): Promise<void> {
    if (!uid.value) {
      cancelJoinRetry();
      return;
    }
    if (Date.now() > joinRetryDeadline) {
      cancelJoinRetry();
      giveUpOnJoin();
      return;
    }
    // The live session subscription IS the existence check — until the DM's
    // document arrives there is nothing to update, so spend no write on it.
    if (!session.value) return;
    try {
      await writePresence(true);
      cancelJoinRetry();
      startHeartbeat();
      error.value = null;
    } catch (err) {
      lastJoinErrorCode = String((err as { code?: unknown } | null)?.code ?? 'unknown');
      if (isWaitingForSession(err)) return;
      cancelJoinRetry();
      error.value = `Failed to join: ${err}`;
    }
  }

  // ── Presence Heartbeat ────────────────────────────────────────────────────

  function startHeartbeat(): void {
    if (heartbeatInterval) return;
    heartbeatInterval = setInterval(async () => {
      if (uid.value) {
        try {
          await writePresence(true);
        } catch {
          // Silent — presence is best-effort
        }
      }
    }, PRESENCE_HEARTBEAT_MS);
  }

  function stopHeartbeat(): void {
    if (heartbeatInterval) {
      clearInterval(heartbeatInterval);
      heartbeatInterval = null;
    }
  }

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  onMounted(() => {
    connect();
  });

  onUnmounted(() => {
    void leaveSession();
    disconnect();
  });

  return {
    // State
    session,
    isConnected,
    error,

    // Computed
    uid,
    /** The viewer's role on their member row ('dm' / 'co-dm' / 'player' / 'spectator'), null until it arrives. */
    memberRole,
    isDM,
    isOwner,
    isCoDM,
    isCampaignDm,
    canControl,
    isLive,
    isPreparing,
    isPaused,
    isEnded,
    isIdle,
    connectedCount,

    // DM actions
    startPreparing,
    goLive,
    pause,
    resume,
    endSession,
    resetToIdle,
    loadMap,

    // Player actions
    joinSession,
    leaveSession,

    // Connection
    connect,
    disconnect,
  };
}
