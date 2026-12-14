/**
 * VTT Session types — shared between client and server.
 *
 * A session represents an active or recently completed VTT play session
 * within a campaign. It tracks the state machine, connected users,
 * and references to the active map.
 */

// ── Session State Machine ───────────────────────────────────────────────────
//
//  idle → preparing → active ↔ paused → ended
//                       ↑                  │
//                       └──────────────────┘ (resume)

export type SessionState = 'idle' | 'preparing' | 'active' | 'paused' | 'ended';

/** Valid state transitions. Key = current state, value = allowed next states. */
export const SESSION_TRANSITIONS: Record<SessionState, SessionState[]> = {
  idle:      ['preparing'],
  preparing: ['active', 'idle'],     // Can cancel back to idle
  active:    ['paused', 'ended'],
  paused:    ['active', 'ended'],
  // 'preparing' included directly: the toolbar's "New Session" button
  // emits prepare from the ended state, and the missing edge made the
  // button silently do nothing (2026-08-12).
  ended:     ['idle', 'preparing'],
};

export function canTransition(from: SessionState, to: SessionState): boolean {
  // Legacy/corrupt session docs can carry a missing or unknown state —
  // SESSION_TRANSITIONS[undefined].includes threw and bricked the Start
  // Session button PERMANENTLY (a user's table, live game). An
  // unrecognized state self-heals: allow the recovery transitions.
  const allowed = SESSION_TRANSITIONS[from];
  if (!allowed) return to === 'preparing' || to === 'idle';
  return allowed.includes(to);
}

// ── Session Data ────────────────────────────────────────────────────────────

export interface VttSession {
  /** Current session state */
  state: SessionState;
  /** ID of the map loaded into the session (from campaign's sharedMapIds) */
  mapId: string | null;
  /** Map name (cached for display without loading the full map) */
  mapName: string | null;
  /** Session start timestamp (ms since epoch) */
  startedAt: number;
  /** When the session was last paused (null if never paused) */
  pausedAt: number | null;
  /** When the session ended (null if still active) */
  endedAt: number | null;
  /** UIDs of currently connected users (updated via presence heartbeat) */
  connectedUsers: string[];
  /** The DM's UID (who controls the session) */
  dmUid: string;
  /** Current encounter round (0 = no encounter running) */
  encounterRound: number;
  /** Whether an encounter is active */
  encounterActive: boolean;
  /** Whether lighting overlay is visible to all players (DM can toggle) */
  lightingEnabled: boolean;
  /** Floating token nameplates (DM-configured, synced to all clients).
   *  Players only see nameplates of tokens they can see; the DM always
   *  sees them. Defaults on with a parchment-gold color. */
  nameplatesEnabled?: boolean;
  /** Nameplate text color (hex, e.g. "#ffd88a"). */
  nameplateColor?: string;
}

/** Default session state for a new/reset session. */
export function createDefaultSession(dmUid: string): VttSession {
  return {
    state: 'idle',
    mapId: null,
    mapName: null,
    startedAt: 0,
    pausedAt: null,
    endedAt: null,
    connectedUsers: [],
    dmUid,
    encounterRound: 0,
    encounterActive: false,
    lightingEnabled: true,
    nameplatesEnabled: true,
    nameplateColor: '#ffd88a',
  };
}

// ── Presence ────────────────────────────────────────────────────────────────

export interface UserPresence {
  uid: string;
  username: string;
  lastSeen: number;       // ms since epoch
  role: string;           // CampaignRole
  isOnline: boolean;      // computed: lastSeen within 60s
}

/** How often clients send heartbeats (ms) */
export const PRESENCE_HEARTBEAT_MS = 30_000;

/** How long before a user is considered offline (ms) */
export const PRESENCE_TIMEOUT_MS = 60_000;
