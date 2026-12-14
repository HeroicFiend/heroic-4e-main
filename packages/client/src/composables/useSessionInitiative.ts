/**
 * useSessionInitiative — surface the campaign's LIVE initiative order in the
 * character sheet's session mode.
 *
 * One source of truth: reads the SAME /campaigns/{id}/encounter/current doc
 * the VTT initiative tracker writes (turn engine v2 decision: party-shared
 * state lives on the campaign, not CharacterLiveState). The DM/co-DM run the
 * order from the VTT; players see "who's up" (+ their own turn highlighted)
 * at the table without opening the map.
 *
 * Campaign resolution: the sheet has no campaign context, so we find the
 * campaign whose member doc (mine) lists this character. Preference order:
 * a campaign with an ACTIVE encounter, else the first match. Resolved once
 * per character (campaign membership churn is rare); the encounter doc
 * itself is watched live.
 */

import { ref, computed, watch, onUnmounted, type Ref } from 'vue';
import { collection, doc, onSnapshot, query, where, type QuerySnapshot } from 'firebase/firestore';
import type { EncounterState } from '@heroic4e/shared';
import { listMyCampaigns, getMyMember, watchEncounter } from '../firebaseCampaigns.js';
import { getDb, useFirebaseAuth } from '../firebase.js';
import { cleanRevealSteps, isSecretKeeper, shownName, type CreatureSubject } from '../utils/creatureView.js';
import { tokenMapOf } from '../utils/tokenMaps.js';

export function useSessionInitiative(characterId: Ref<string | null>) {
  const { currentUser } = useFirebaseAuth();
  const encounter = ref<EncounterState | null>(null);
  const campaignId = ref<string | null>(null);
  // 0.8.363 (ItSEXW7T, LRvHIAVI; utils/creatureView): the campaign's creatures, so a row reads what the players are
  // shown of its creature (its token's name, alias or "Creature A") — every monster row read "???" here before.
  const tokens = ref<Map<string, CreatureSubject & { hidden?: boolean }>>(new Map());
  const showMonsterNames = ref(true);
  let unsub: (() => void) | null = null;
  let unsubTokens: (() => void) | null = null;
  let resolveToken = 0;

  async function resolve() {
    const token = ++resolveToken;
    unsub?.();
    unsub = null;
    unsubTokens?.();
    unsubTokens = null;
    encounter.value = null;
    campaignId.value = null;
    tokens.value = new Map();

    const uid = currentUser.value?.uid;
    const charId = characterId.value;
    if (!uid || !charId) return;

    try {
      const campaigns = await listMyCampaigns(uid);
      if (token !== resolveToken) return; // superseded
      const mine: string[] = [];
      for (const c of campaigns) {
        const member = await getMyMember(c.id, uid);
        if (token !== resolveToken) return;
        if (member?.characterIds?.includes(charId)) mine.push(c.id);
      }
      if (mine.length === 0) return;

      // Prefer a campaign with an active encounter; else first (most recent).
      let chosen = mine[0];
      if (mine.length > 1) {
        for (const id of mine) {
          const probe = await new Promise<EncounterState | null>((res) => {
            const stop = watchEncounter(id, (s) => { stop(); res(s); });
          });
          if (token !== resolveToken) return;
          if (probe?.active) { chosen = id; break; }
        }
      }

      campaignId.value = chosen;
      showMonsterNames.value = (campaigns.find(c => c.id === chosen)?.settings as { showMonsterNames?: boolean } | undefined)?.showMonsterNames !== false;
      unsub = watchEncounter(chosen, (s) => { encounter.value = s; });
      // 0.8.363 (lane T1): the token documents a member may read (firestore.rules /tokens): the shown ones and their own.
      // A creature the DM has hidden is not sent here at all, and its row is left out (rowName).
      const col = collection(getDb(), 'campaigns', chosen, 'session', 'current', 'tokens');
      const parts: Record<'shown' | 'own', QuerySnapshot | null> = { shown: null, own: null };
      // 0.8.366 (1lD3s05x): a token belongs to one of the campaign's maps — only those on the map the table is on (the
      // session's) are read; a hero's token left on another map is not this table's.
      let sessionMapId: string | null = null;
      const publish = () => {
        const next = new Map<string, CreatureSubject & { hidden?: boolean }>();
        for (const snap of [parts.shown, parts.own]) {
          for (const d of snap?.docs ?? []) {
            const x = d.data() as Record<string, unknown>;
            if (sessionMapId && tokenMapOf({ mapId: typeof x.mapId === 'string' ? x.mapId : null }, sessionMapId) !== sessionMapId) continue;
            next.set(d.id, {
              id: d.id, name: String(x.name ?? ''), hidden: x.hidden === true,
              isPlayerControlled: x.isPlayerControlled === true, characterId: (x.characterId as string | null) ?? null,
              alignment: (x.alignment as string | null) ?? null, trapData: (x.trapData as string | null) ?? null,
              reveal: cleanRevealSteps(x.reveal), alias: (x.alias as string | null) ?? null, label: (x.label as string | null) ?? null,
            });
          }
        }
        tokens.value = next;
      };
      const stops = (['shown', 'own'] as const).map(k => onSnapshot(
        k === 'shown' ? query(col, where('hidden', '==', false)) : query(col, where('ownerId', '==', uid)),
        (snap) => { parts[k] = snap; publish(); },
        () => { /* the strip keeps the rows' own names */ }));
      stops.push(onSnapshot(doc(getDb(), 'campaigns', chosen, 'session', 'current'), (snap) => {
        const m = snap.data()?.mapId;
        sessionMapId = typeof m === 'string' && m ? m : null;
        publish();
      }, () => { /* no session yet */ }));
      unsubTokens = () => stops.forEach(s => s());
    } catch (e) {
      // The strip simply doesn't render without campaign context — but log:
      // a rules regression here silently kills session initiative.
      console.error('Session initiative: campaign resolution failed:', e);
    }
  }

  watch([characterId, () => currentUser.value?.uid], () => { void resolve(); }, { immediate: true });
  onUnmounted(() => { unsub?.(); unsub = null; unsubTokens?.(); unsubTokens = null; });

  /** What the players read for a row: a party member's own name, else its creature's shown name; null = not shown. */
  function rowName(c: EncounterState['combatants'][number]): string | null {
    if (c.type === 'pc') return c.name;
    const t = c.tokenId ? tokens.value.get(c.tokenId) : undefined;
    if (t) return t.hidden && isSecretKeeper(t) ? null : shownName(t, { showMonsterNames: showMonsterNames.value });
    // 0.8.363 (lane T1): a row whose token this member may not read is a creature the DM has hidden — left out, never
    // printed under the true name the encounter row carries.
    if (c.tokenId) return null;
    return c.isHidden ? 'Unknown creature' : c.name;
  }

  /** Visible turn order (players never see hidden monsters' names).
   *  NOTE: turnIndex indexes the FULL combatants array — compute isActive
   *  against the original index BEFORE filtering defeated combatants out. */
  const order = computed(() => {
    const e = encounter.value;
    if (!e?.active) return [];
    return e.combatants
      .map((c, origIndex) => ({ c, origIndex }))
      .filter(({ c }) => !c.isDefeated && rowName(c) !== null)
      .map(({ c, origIndex }) => ({
        id: c.id,
        name: rowName(c) ?? '',
        initiative: c.initiative,
        isActive: origIndex === e.turnIndex || c.id === e.interruptingCombatantId,
        isMe: c.charId != null && c.charId === characterId.value,
        type: c.type,
        isDelayed: c.isDelayed,
        isReadied: c.isReadied,
      }));
  });

  const active = computed(() => !!encounter.value?.active && order.value.length > 0);
  const round = computed(() => encounter.value?.round ?? 0);
  const myTurn = computed(() => order.value.some(c => c.isActive && c.isMe));

  return { active, round, order, myTurn, campaignId };
}
