<script setup lang="ts">
import type { DeepReadonly } from 'vue';
import type { FirestoreCampaignMember } from '@heroic4e/shared';
import type { PartyCharacter } from '../../composables/usePartyState.js';
import { memberPortrait } from '../../utils/memberPortrait.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  members: readonly DeepReadonly<FirestoreCampaignMember>[];
  dmUid: string;
  partyChars: readonly DeepReadonly<PartyCharacter>[];
  /** 0.8.292 (Discord): campaign.controlGrants — charId → the member who runs that character at this
   *  table. The DM links their own characters and hands each to a player from here; the VTT already honoured
   *  the grant (token control, deck, live vitals), but the only place to set it was the table's party panel. */
  controlGrants?: Readonly<Record<string, string>> | null;
  canGrant?: boolean;
  /** (Discord): characters the DM has hidden from the players.
   *  Only the DM is handed these — a player's `partyChars` never contains
   *  a hidden character, so the badge below can only ever show to the DM. */
  hiddenCharIds?: ReadonlySet<string> | null;
  canHide?: boolean;
  /** (4e Discord, 0.8.317): the DM / co-DM may take a character off
   *  the campaign (it leaves its owner's member row — the same end state as
   *  the owner unticking it in "Share a Character"). */
  canRemove?: boolean;
  /** The viewer owns the campaign (dmUid). A co-DM may not take characters off the OWNER's row — the owner's
   *  private NPCs — so the button is not offered there (firestore.rules refuses it). */
  viewerIsOwner?: boolean;
  /** 0.8.325 (Discord: "the ability for characters to be in campaign, but not in party"): characters the DM
   *  has benched. `partyChars` here is the whole ROSTER (benched rows included) so they stay listed, badged. */
  benchedCharIds?: ReadonlySet<string> | null;
  /** The campaign's owner benches (the campaign doc is theirs to write, as with hiding). */
  canBench?: boolean;
}>();
/** "Remove from campaign" on this member's characters: the DM and co-DMs, but never a co-DM on the owner's row. */
const canRemoveFrom = (memberUid: string): boolean =>
  !!props.canRemove && (!!props.viewerIsOwner || memberUid !== props.dmUid);
const emit = defineEmits<{
  (e: 'grant-control', charId: string, uid: string | null): void;
  (e: 'toggle-hidden', charId: string, hidden: boolean): void;
  (e: 'remove-character', charId: string, memberUid: string): void;
  (e: 'toggle-benched', charId: string, benched: boolean): void;
}>();

const isHidden = (charId: string): boolean => !!props.hiddenCharIds?.has(charId);
const isBenched = (charId: string): boolean => !!props.benchedCharIds?.has(charId);

const memberName = (uid: string): string => props.members.find(m => m.uid === uid)?.username || 'a player';
/** Characters other members' rows hand to THIS member (the DM's pregens, an absent player's hero). */
function grantedTo(member: DeepReadonly<FirestoreCampaignMember>) {
  const grants = props.controlGrants ?? {};
  return Object.entries(grants).filter(([, uid]) => uid === member.uid)
    .map(([charId]) => props.partyChars.find(c => c.charId === charId)).filter(Boolean)
    .filter(c => !member.characterIds.includes(c!.charId));
}

const ROLE_COLORS: Record<string, string> = {
  dm: '#e6a817',
  'co-dm': '#7b5ea7',
  player: '#4a8',
  spectator: '#888',
};

function getMemberChars(member: DeepReadonly<FirestoreCampaignMember>) {
  return member.characterIds
    .map(id => props.partyChars.find(c => c.charId === id))
    .filter(Boolean);
}

/** The member's one character's portrait, or null for the initials (utils/memberPortrait). */
function portraitOf(member: DeepReadonly<FirestoreCampaignMember>) {
  return memberPortrait(member.characterIds, props.partyChars);
}

function getInitials(name: string): string {
  return name.split(' ').map(w => w[0]).join('').toUpperCase().slice(0, 2);
}
</script>

<template>
  <div class="party-overview">
    <div v-for="member in members" :key="member.uid" class="member-card">
      <div
        v-if="portraitOf(member)"
        class="member-avatar member-avatar--portrait"
        :style="{ borderColor: ROLE_COLORS[member.role] ?? '#666' }"
        :title="`${portraitOf(member)!.name}, played by ${member.username || 'a player'}`"
      >
        <img :src="safeImageUrl(portraitOf(member)!.url) ?? undefined" :alt="portraitOf(member)!.name" loading="lazy" />
      </div>
      <div v-else class="member-avatar" :style="{ background: ROLE_COLORS[member.role] ?? '#666' }">
        {{ getInitials(member.username || '??') }}
      </div>
      <div class="member-info">
        <div class="member-name">{{ member.username || 'Unknown' }}</div>
        <span class="role-badge" :style="{ color: ROLE_COLORS[member.role] }">
          {{ member.role.toUpperCase() }}
        </span>
      </div>
      <div v-if="getMemberChars(member).length > 0" class="member-chars">
        <div
          v-for="char in getMemberChars(member)"
          :key="char!.charId"
          class="char-mini"
          :class="{ 'char-mini--hidden': isHidden(char!.charId), 'char-mini--benched': isBenched(char!.charId) }"
        >
          <span class="char-name">
            {{ char!.name }}
            <span v-if="isHidden(char!.charId)" class="char-hidden-badge" title="Hidden from the players — only you see this row">Hidden</span>
            <span v-if="isBenched(char!.charId)" class="char-benched-badge" title="In the campaign, not in the party: left out of the party bar, XP awards, the treasury, initiative and the table's party list">Not in the party</span>
          </span>
          <span class="char-detail">{{ char!.raceName ?? '' }} {{ char!.className ?? '' }} Lv{{ char!.level ?? '?' }}</span>
          <button
            v-if="canHide"
            type="button"
            class="char-hide-btn"
            :aria-pressed="isHidden(char!.charId)"
            :title="isHidden(char!.charId)
              ? 'Hidden from players — show this character on their roster'
              : 'Hide this character from the players (a private NPC)'"
            @click="emit('toggle-hidden', char!.charId, !isHidden(char!.charId))"
          >
            <span aria-hidden="true"><UiGlyph :name="isHidden(char!.charId) ? 'eye-off' : 'eye'" /></span>
            <span class="char-hide-label">{{ isHidden(char!.charId) ? 'Hidden from players' : 'Hide from players' }}</span>
          </button>
          <button
            v-if="canBench"
            type="button"
            class="char-hide-btn char-bench-btn"
            :aria-pressed="isBenched(char!.charId)"
            :title="isBenched(char!.charId)
              ? 'Bring this character back into the party'
              : 'Keep this character in the campaign but out of the party (a retired PC, a spare, an ally left in town)'"
            @click="emit('toggle-benched', char!.charId, !isBenched(char!.charId))"
          >
            <span aria-hidden="true"><UiGlyph :name="isBenched(char!.charId) ? 'undo-2' : 'pause'" /></span>
            <span class="char-hide-label">{{ isBenched(char!.charId) ? 'Back in the party' : 'Bench (not in party)' }}</span>
          </button>
          <button
            v-if="canRemoveFrom(member.uid)"
            type="button"
            class="char-hide-btn char-remove-btn"
            :title="`Take ${char!.name} off this campaign — the character itself is not deleted`"
            @click="emit('remove-character', char!.charId, member.uid)"
          >
            <span aria-hidden="true">✕</span>
            <span class="char-hide-label">Remove from campaign</span>
          </button>
          <label v-if="canGrant" class="char-grant">
            <span>Played by</span>
            <select
              class="char-grant-select"
              :value="controlGrants?.[char!.charId] ?? ''"
              :title="controlGrants?.[char!.charId] ? 'Handed to a player for this campaign — pick the owner to take it back' : 'Hand this character to a player for this campaign (they run it at the table; the sheet stays yours)'"
              @change="emit('grant-control', char!.charId, ($event.target as HTMLSelectElement).value || null)"
            >
              <option value="">{{ member.uid === dmUid ? 'the DM (owner)' : 'its owner' }}</option>
              <option v-for="mem in members.filter(m => m.uid !== member.uid && m.role !== 'spectator')" :key="mem.uid" :value="mem.uid">{{ mem.username || mem.uid }}</option>
            </select>
          </label>
          <span v-else-if="controlGrants?.[char!.charId]" class="char-detail">played by {{ memberName(controlGrants![char!.charId]) }}</span>
        </div>
      </div>
      <div v-else class="no-chars">Spectator — no character shared</div>
      <div v-if="grantedTo(member).length > 0" class="member-chars member-chars--granted">
        <div v-for="char in grantedTo(member)" :key="'g-' + char!.charId" class="char-mini">
          <span class="char-name">{{ char!.name }} <span class="char-detail">(handed over by {{ char!.ownerUsername || memberName(char!.ownerUid) }})</span></span>
          <span class="char-detail">{{ char!.raceName ?? '' }} {{ char!.className ?? '' }} Lv{{ char!.level ?? '?' }}</span>
        </div>
      </div>
    </div>

    <div v-if="members.length === 0" class="empty-state">
      No members yet. Share the invite code to get players to join.
    </div>
  </div>
</template>

<style scoped>
.party-overview {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
}
.member-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  background: var(--bg-secondary, #1a1d24);
  border: 1px solid var(--border-primary, #2a2d35);
  border-radius: var(--border-radius-md);
}
.member-avatar {
  width: 40px; height: 40px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-sm); font-weight: 700; color: #fff;
}
/* 98srOdwm: the character's own portrait, ringed in the member's role colour. */
.member-avatar--portrait { border: 2px solid; overflow: hidden; background: var(--bg-primary, #0f1115); flex-shrink: 0; }
.member-avatar--portrait img { width: 100%; height: 100%; object-fit: cover; display: block; }
.member-info { display: flex; align-items: center; gap: 8px; }
.member-name { font-weight: 600; font-size: var(--text-base); }
.role-badge { font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.05em; }
.member-chars { display: flex; flex-direction: column; gap: 2px; }
.char-mini { display: flex; flex-direction: column; }
.char-name { font-size: var(--text-sm); font-weight: 500; }
.char-detail { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.no-chars { font-size: var(--text-xs); color: var(--text-muted, #666); font-style: italic; }
.member-chars--granted { border-top: 1px dashed var(--border-primary, #2a2d35); padding-top: 6px; }
.char-grant { display: flex; align-items: center; gap: 6px; font-size: var(--text-2xs); color: var(--text-muted, #888); margin-top: 2px; }
.char-grant-select { font-size: var(--text-2xs); padding: 2px 4px; background: var(--bg-primary, #0f1115); color: var(--text-primary, #e8e8e8); border: 1px solid var(--border-primary, #2a2d35); border-radius: var(--border-radius-sm); max-width: 160px; }

/* Hidden-from-players rows are the DM's alone — dimmed so the roster still
   reads as "what the table sees" at a glance. */
.char-mini--hidden { opacity: 0.72; }
/* 0.8.325: benched — in the campaign, not in the party. */
.char-mini--benched { opacity: 0.8; border-style: dashed; }
.char-benched-badge {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.06em;
  padding: 1px 5px; margin-left: 5px; border-radius: var(--border-radius-sm);
  background: var(--bg-primary, #0f1115);
  border: 1px dashed var(--border-primary, #2a2d35);
  color: var(--text-secondary, #aaa);
  vertical-align: middle;
}
.char-hidden-badge {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.06em;
  padding: 1px 5px; margin-left: 5px; border-radius: var(--border-radius-sm);
  background: var(--bg-primary, #0f1115);
  border: 1px solid var(--border-primary, #2a2d35);
  color: var(--text-muted, #888);
  vertical-align: middle;
}
.char-hide-btn {
  display: inline-flex; align-items: center; gap: 5px;
  margin-top: 3px; padding: 3px 6px;
  font-size: var(--text-2xs); line-height: 1.2;
  background: none; border: 1px solid transparent; border-radius: var(--border-radius-sm);
  color: var(--text-muted, #888); cursor: pointer;
  align-self: flex-start;
}
.char-hide-btn:hover { border-color: var(--border-primary, #2a2d35); color: var(--text-primary, #e8e8e8); }
.char-hide-btn[aria-pressed="true"] { color: var(--accent-gold, #e6a817); }
.char-hide-label { white-space: nowrap; }
.char-remove-btn:hover { color: var(--accent-red, #d9534f); }
.empty-state { grid-column: 1 / -1; text-align: center; padding: 30px; color: var(--text-muted, #888); }
</style>
