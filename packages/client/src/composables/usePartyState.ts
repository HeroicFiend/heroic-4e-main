/**
 * usePartyState — watches all party characters' live states in real time.
 *
 * For each member in the campaign, subscribes to their shared characters'
 * /characters/{charId}/live/current documents via onSnapshot.
 * Also reads character metadata (name, class, level) from character docs.
 */

import { ref, readonly, computed, toRaw } from 'vue';
import type { DeepReadonly } from 'vue';
import type {
  FirestoreCampaignMember, CharacterLiveState,
} from '@heroic4e/shared';
import {
  doc, onSnapshot, getDoc, type Unsubscribe,
} from 'firebase/firestore';
import { getDb } from '../firebase.js';
import type { FirestoreCharacter, CachedCharacterStats } from '../firebase.js';
import { roleForClassName } from '../data/classRoles.js';
import { visibleRoster } from '../utils/campaignRoster.js';
import { displayStampFor } from '../utils/viewerStamp.js';
import { foreignStampAdvisory } from '../utils/stampAdvisory.js';

export interface PartyCharacter {
  charId: string;
  ownerUid: string;
  ownerUsername: string;
  name: string;
  level: number | null;
  raceName: string | null;
  className: string | null;
  liveState: CharacterLiveState | null;
  /** Builder-stamped stats snapshot (defenses/HP/surges); null on stale saves. */
  cachedStats: CachedCharacterStats | null;
  /** Party role: cachedStats stamp first, static class map for older saves. */
  role: string | null;
  /** Trained skills: cachedStats stamp first (all sources), payload picks
   *  for older saves (user selections only — no class auto-training). */
  trainedSkills: string[];
  /** DM-only: the DM has hidden this character from the players
   *  (a user's private NPC). Never true in a player's list — hidden
   *  characters are dropped from it entirely. */
  hidden: boolean;
  /** 0.8.325: the DM has benched this character — on the campaign's roster, not in the party. Only
   *  `rosterChars` carries benched rows; `partyChars` leaves them out. */
  benched: boolean;
  /** 0.8.353 (B-RULES4): for a viewer who does not own the character, why its numbers may differ from the saved ones
   *  (utils/stampAdvisory); null for the owner and for a current stamp. */
  stampNote?: string | null;
  /** 0.8.363 (98srOdwm): the character's framed portrait (characters/{id}.portraitUrl), for the
   *  campaign summary's member avatar. */
  portraitUrl?: string | null;
}

/** Who is looking, what the DM has hidden (campaign.hiddenCharacterIds) and benched (campaign.benchedCharacterIds). */
export interface RosterView {
  hidden?: ReadonlySet<string>;
  isDm?: boolean;
  benched?: ReadonlySet<string>;
  /** 0.8.353 (B-RULES4): the signed-in viewer — a character they do not own gets the outdated-stamp note. */
  viewerUid?: string | null;
}

export function usePartyState() {
  /** Every character on the roster this viewer may see, benched ones flagged. */
  const rosterChars = ref<PartyCharacter[]>([]);
  const rosterView = readonly(rosterChars);
  /** 0.8.325 ("characters to be in campaign, but not in party"): the PARTY — the roster less the benched.
   *  Every downstream panel (party bar, readiness, treasury, XP, initiative) reads this one. */
  const partyChars = computed(() => rosterView.value.filter(c => !c.benched));
  const liveUnsubscribers = ref<Unsubscribe[]>([]);

  function stop() {
    liveUnsubscribers.value.forEach(u => u());
    liveUnsubscribers.value = [];
    rosterChars.value = [];
  }

  async function watchMembers(
    members: readonly DeepReadonly<FirestoreCampaignMember>[],
    view: RosterView = {},
  ) {
    stop();

    const db = getDb();
    // Characters the DM has hidden are dropped here, at the source: every
    // downstream panel (party bar, readiness, treasury, XP, initiative)
    // reads partyChars, so one filter covers them all. The DM's own list
    // keeps them, flagged.
    const allCharIds = visibleRoster(
      members.map(m => ({
        uid: m.uid, username: m.username, role: m.role,
        characterIds: [...m.characterIds],
      })),
      view.hidden ?? new Set<string>(),
      view.isDm ?? false,
    );

    if (allCharIds.length === 0) {
      rosterChars.value = [];
      return;
    }
    const benched = view.benched ?? new Set<string>();

    // Load character metadata for all shared characters
    const charMeta = new Map<string, FirestoreCharacter>();
    await Promise.all(
      allCharIds.map(async ({ charId }) => {
        try {
          const snap = await getDoc(doc(db, 'characters', charId));
          // 0.8.365: a member row can still list a character deleted before 0.8.363 (deleteCharacter now unlinks it
          // first; scripts/cleanup-stale-campaign-members-1206.mjs clears the old rows). The rules answer a missing
          // character with "not found" (characters `allow get` when resource == null), so it is skipped here quietly
          // instead of logging a permission error on every campaign open.
          if (snap.exists()) {
            charMeta.set(charId, { id: snap.id, ...snap.data() } as FirestoreCharacter);
          }
        } catch (e) {
          // Character may not be readable (private) — skip, but log: a
          // rules regression here silently empties the party panel.
          console.error(`Party state: failed to read character ${charId}:`, e);
        }
      }),
    );

    // Initialize the roster from metadata
    rosterChars.value = allCharIds
      .filter(({ charId }) => charMeta.has(charId))
      .map(({ charId, uid, username, hidden }) => {
        const meta = charMeta.get(charId)!;
        const cachedStats = (meta as { cachedStats?: CachedCharacterStats }).cachedStats ?? null;
        const payload = meta.payload as { trainedSkills?: unknown } | null;
        return {
          charId,
          ownerUid: uid,
          ownerUsername: username,
          name: meta.name,
          level: meta.level ?? null,
          raceName: meta.raceName ?? null,
          className: meta.className ?? null,
          liveState: null,
          cachedStats,
          role: cachedStats?.role ?? roleForClassName(meta.className),
          // cachedStats first: the engine-stamped list includes class
          // auto-training (Rogue Stealth/Thievery), feats, backgrounds.
          // Payload picks are user selections only — older-save fallback.
          trainedSkills: cachedStats?.trainedSkills
            ?? (Array.isArray(payload?.trainedSkills)
              ? (payload.trainedSkills as string[]) : []),
          hidden,
          benched: benched.has(charId),
          stampNote: foreignStampAdvisory(cachedStats, meta.ownerUid ?? uid, view.viewerUid, false),
          portraitUrl: typeof meta.portraitUrl === 'string' && meta.portraitUrl ? meta.portraitUrl : null,
        };
      });

    // 0.8.351 (B-RULES3): a stamp an older version derived is re-derived in memory (utils/viewerStamp — never written)
    // and replaces the saved numbers on the panel once it lands, so the party reads today's numbers without each
    // owner opening their character first.
    for (const [charId, meta] of charMeta) {
      const saved = (meta as { cachedStats?: CachedCharacterStats }).cachedStats ?? null;
      if (!saved) continue;
      void displayStampFor(meta as unknown as { id: string; payload?: unknown; cachedStats?: unknown; updatedAt?: unknown }).then((fresh) => {
        if (!fresh) return;
        const idx = rosterChars.value.findIndex(c => c.charId === charId);
        if (idx < 0 || toRaw(rosterChars.value[idx].cachedStats) !== saved) return;
        const cs = fresh as unknown as CachedCharacterStats;
        rosterChars.value[idx] = {
          ...rosterChars.value[idx], cachedStats: cs,
          role: cs.role ?? rosterChars.value[idx].role,
          trainedSkills: cs.trainedSkills ?? rosterChars.value[idx].trainedSkills,
          stampNote: foreignStampAdvisory(saved, meta.ownerUid ?? rosterChars.value[idx].ownerUid, view.viewerUid, true),
        };
      });
    }

    // Subscribe to each READABLE character's live state. Skipping unreadable
    // ones (private/unshared) matters: an onSnapshot without an error handler
    // throws an uncaught permission-denied into the console for every one.
    const unsubs = allCharIds
      .filter(({ charId }) => charMeta.has(charId))
      .map(({ charId }) =>
        onSnapshot(
          doc(db, 'characters', charId, 'live', 'current'),
          (snap) => {
            const liveState = snap.exists() ? snap.data() as CharacterLiveState : null;
            const idx = rosterChars.value.findIndex(c => c.charId === charId);
            if (idx >= 0) {
              rosterChars.value[idx] = { ...rosterChars.value[idx], liveState };
            }
          },
          () => { /* lost access mid-session — keep the last known state */ },
        ),
      );

    liveUnsubscribers.value = unsubs;
  }

  return {
    partyChars,
    rosterChars: rosterView,
    watchMembers,
    stop,
  };
}
