<script setup lang="ts">
/**
 * PartyPanel — the DM's party view (Foundry-style group panel).
 *
 * Live HP/conditions for every player character (onSnapshot on their
 * live-state docs), with per-character DM actions:
 *   damage (with 4e damage type) · heal · temp HP · add/remove conditions
 *
 * Actions write the player's live doc directly (rules allow the campaign
 * DM) and post a campaign log entry so the whole table sees what happened.
 */
import { ref, onUnmounted, computed } from 'vue';
import {
  doc, onSnapshot, updateDoc, serverTimestamp, type Unsubscribe,
} from 'firebase/firestore';
import { getDb, loadCharacter, useFirebaseAuth } from '../../firebase.js';
import { CONDITIONS_4E, POWER_PLACED_CONDITIONS } from '../../data/conditions4e.js';
import GiveItemModal from '../campaign/GiveItemModal.vue';
import { useToast } from '../../composables/useToast.js';
import { surgeAdjustPatch } from '../../utils/tableDmEdits.js';
import { normalizeBuild } from '../../utils/normalizeBuild.js';
import { computeSkillBonuses, passiveValue, SKILL_NAMES } from '../../utils/skillBonuses.js';
import { displayStampFor } from '../../utils/viewerStamp.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  /** Party members: character id + display name + owner. */
  party: Array<{ charId: string; name: string; ownerName: string; portraitUrl?: string | null }>;
  campaignId: string;
  /** Packs the DM attached to this campaign (settings.allowedPackIds). */
  allowedPackIds?: string[];
  /** Campaign homebrew master switch (settings.homebrewAllowed). */
  homebrewAllowed?: boolean;
  /** Campaign members (for the control-grant picker; DM view only). */
  members?: Array<{ uid: string; username: string }>;
  /** Current grants: charId → controlling member uid. */
  controlGrants?: Record<string, string>;
  /** DM table tools (Request checks, Award XP/gp). Default true — the
   *  panel historically only mounted for DMs. Proving runs pass false:
   *  the host is a player and the dungeon does the awarding (a user saw
   *  Request/Award widgets mid-delve, 2026-08-31). */
  showDmTools?: boolean;
  /** Sheet-less allies fighting alongside the party (delve companions).
   *  Read-only rows — the autopilot plays them. */
  companions?: Array<{
    id: string; name: string; label?: string | null;
    currentHp?: number | null; maxHp?: number | null;
  }>;
}>();

const emit = defineEmits<{
  (e: 'log', message: string): void;
  (e: 'request-roll', payload: { skill: string; dc: number | null }): void;
  /** Ask this member's player to spend a healing surge (uses the shared
   *  amount input as the bonus HP, e.g. Healing Word's rolled 1d6). */
  (e: 'prompt-surge', charId: string, bonus: number): void;
  /** Spawn this character's linked token at the center of the view. */
  (e: 'place-token', charId: string): void;
  /** DM grants (uid) or revokes (null) control of a character. */
  (e: 'grant-control', charId: string, uid: string | null): void;
  /** 0.8.351 (V-CTABLE): a surge −1/+1 the DM cannot write (the character is not linked to the campaign yet) —
   *  queued as a prompt its player's screen applies. */
  (e: 'queue-surge-adjust', charId: string, delta: number): void;
}>();

// ── Roll request bar ──────────────────────────────────────────
const requestSkill = ref('Perception');
const requestDc = ref<number | null>(null);
const skillNames = SKILL_NAMES;

// ── Passive senses (per character, computed once from shared docs) ──
const passives = ref<Map<string, { perception: number; insight: number }>>(new Map());
// Homebrew badge: which packs each character draws from (DM visibility)
const homebrewPacks = ref<Map<string, Array<{ id: string; name: string }>>>(new Map());
for (const m of props.party) {
  loadCharacter(m.charId).then((char) => {
    if (!char?.payload) return;
    if (char.usedHomebrewPacks?.length) {
      const next = new Map(homebrewPacks.value);
      next.set(m.charId, char.usedHomebrewPacks.map(p => ({ id: p.id, name: p.name })));
      homebrewPacks.value = next;
    }
    const n = normalizeBuild(char.payload);
    if (!n) return;
    type PassiveStamp = { abilities?: Record<string, number>; trainedSkills?: string[] } | undefined;
    const setPassives = (cached: PassiveStamp) => {
      // Stamped trainedSkills include class auto-training (Rogue Stealth etc.);
      // payload picks miss those — fallback for pre-stamp saves.
      const skills = computeSkillBonuses(
        cached?.trainedSkills ?? n.trainedSkills,
        cached?.abilities ?? n.baseAbilities ?? {},
        n.level,
      );
      const next = new Map(passives.value);
      next.set(m.charId, {
        perception: passiveValue(skills, 'Perception'),
        insight: passiveValue(skills, 'Insight'),
      });
      passives.value = next;
    };
    setPassives((char as unknown as Record<string, unknown>).cachedStats as PassiveStamp);
    // 0.8.353 (B-RULES4): an outdated stamp is re-derived in memory (utils/viewerStamp, shared with the table's other
    // readers, never written) and the passives follow it once it lands.
    void displayStampFor(char as unknown as { id: string; payload?: unknown; cachedStats?: unknown; updatedAt?: unknown })
      .then((fresh) => { if (fresh) setPassives(fresh as PassiveStamp); });
  }).catch(() => { /* not readable — skip */ });
}

/** Packs the character uses that the campaign hasn't approved. */
function unapprovedPacks(charId: string): Array<{ id: string; name: string }> {
  const used = homebrewPacks.value.get(charId) ?? [];
  if (used.length === 0) return [];
  if (props.homebrewAllowed === false) return used;
  const allowed = props.allowedPackIds ?? [];
  // An empty allow-list means "any homebrew is fine" (the default).
  if (allowed.length === 0) return [];
  return used.filter(p => !allowed.includes(p.id));
}

function homebrewWarning(charId: string): boolean {
  return unapprovedPacks(charId).length > 0;
}

function homebrewTitle(charId: string): string {
  const used = homebrewPacks.value.get(charId) ?? [];
  const bad = unapprovedPacks(charId);
  if (bad.length === 0) return `Uses homebrew: ${used.map(p => p.name).join(', ')}`;
  if (props.homebrewAllowed === false) {
    return `Homebrew is turned OFF for this campaign, but this character uses: ${used.map(p => p.name).join(', ')}`;
  }
  return `Uses packs not attached to this campaign: ${bad.map(p => p.name).join(', ')}`;
}

interface LiveVitals {
  currentHp: number; maxHp: number; tempHp: number;
  surgesUsed: number; maxSurges: number;
  conditions: string[];
  ongoingDamage?: Array<{ amount: number; type: string }>;
}

const vitals = ref<Map<string, LiveVitals>>(new Map());
const subs: Unsubscribe[] = [];

// Subscribe to each party member's live doc
for (const m of props.party) {
  const un = onSnapshot(
    doc(getDb(), 'characters', m.charId, 'live', 'current'),
    (snap) => {
      if (snap.exists()) {
        const next = new Map(vitals.value);
        next.set(m.charId, snap.data() as LiveVitals);
        vitals.value = next;
      }
    },
    () => { /* no live session yet — row shows as dormant */ },
  );
  subs.push(un);
}
onUnmounted(() => subs.forEach(u => u()));

// ── DM actions ────────────────────────────────────────────────

const expanded = ref<string | null>(null);
const amount = ref<number>(5);
const damageType = ref('untyped');
const DAMAGE_TYPES = [
  'untyped', 'acid', 'cold', 'fire', 'force', 'lightning',
  'necrotic', 'poison', 'psychic', 'radiant', 'thunder',
];

async function write(charId: string, patch: Record<string, unknown>): Promise<void> {
  await updateDoc(doc(getDb(), 'characters', charId, 'live', 'current'), {
    ...patch,
    updatedAt: serverTimestamp(),
    // The player's live listener skips snapshots whose updatedBy matches
    // THEIR uid (echo suppression). Without stamping ours, the doc kept the
    // player's own uid from their last write — so every DM-applied damage,
    // heal, and condition was silently discarded on the player's screen.
    updatedBy: useFirebaseAuth().currentUser.value?.uid ?? 'dm',
  }).catch((err) => console.warn('Party action failed:', err));
}

function memberName(charId: string): string {
  return props.party.find(m => m.charId === charId)?.name ?? 'character';
}

async function applyDamage(charId: string): Promise<void> {
  const v = vitals.value.get(charId);
  if (!v || amount.value <= 0) return;
  // Temp HP absorbs first (4e rules)
  let dmg = amount.value;
  let tempHp = v.tempHp ?? 0;
  if (tempHp > 0) {
    const absorbed = Math.min(tempHp, dmg);
    tempHp -= absorbed;
    dmg -= absorbed;
  }
  const newHp = Math.max(-999, v.currentHp - dmg);
  const conditions = [...(v.conditions ?? [])];
  const bloodied = newHp <= Math.floor(v.maxHp / 2);
  if (bloodied && !conditions.includes('bloodied')) conditions.push('bloodied');
  if (newHp <= 0 && !conditions.includes('dying')) conditions.push('dying');
  await write(charId, { currentHp: newHp, tempHp, conditions });
  const typeText = damageType.value === 'untyped' ? '' : ` ${damageType.value}`;
  emit('log', `${memberName(charId)} takes ${amount.value}${typeText} damage.`);
}

async function applyHeal(charId: string): Promise<void> {
  const v = vitals.value.get(charId);
  if (!v || amount.value <= 0) return;
  // Healing from below 0 starts at 0 (4e rules)
  const from = Math.max(0, v.currentHp);
  const newHp = Math.min(v.maxHp, from + amount.value);
  const conditions = (v.conditions ?? []).filter(c =>
    c !== 'dying' && (c !== 'bloodied' || newHp <= Math.floor(v.maxHp / 2)));
  await write(charId, { currentHp: newHp, conditions });
  emit('log', `${memberName(charId)} regains ${amount.value} HP.`);
}

async function applyTempHp(charId: string): Promise<void> {
  const v = vitals.value.get(charId);
  if (!v || amount.value <= 0) return;
  // Temp HP doesn't stack — take the higher (4e rules)
  await write(charId, { tempHp: Math.max(v.tempHp ?? 0, amount.value) });
  emit('log', `${memberName(charId)} gains ${amount.value} temporary HP.`);
}

async function applyOngoing(charId: string): Promise<void> {
  const v = vitals.value.get(charId);
  if (!v || amount.value <= 0) return;
  const entry = { amount: amount.value, type: damageType.value };
  await write(charId, { ongoingDamage: [...(v.ongoingDamage ?? []), entry] });
  emit('log', `${memberName(charId)} takes ongoing ${amount.value} ${damageType.value === 'untyped' ? '' : damageType.value + ' '}damage (save ends).`);
}

// ── Awards (whole party) ──────────────────────────────────────
const awardXp = ref<number | null>(null);
const awardGold = ref<number | null>(null);

async function distributeAwards(): Promise<void> {
  const xp = awardXp.value ?? 0;
  const gold = awardGold.value ?? 0;
  if (xp <= 0 && gold <= 0) return;
  const n = props.party.length || 1;
  const goldEach = Math.floor(gold / n);
  const xpEach = Math.floor(xp / n);
  if (gold > 0 || xp > 0) {
    await Promise.all(props.party.map(async (m) => {
      const v = vitals.value.get(m.charId) as (LiveVitals & { gold?: number; xp?: number }) | undefined;
      if (!v) return;
      await write(m.charId, {
        ...(gold > 0 ? { gold: (v.gold ?? 0) + goldEach } : {}),
        // XP accumulates on the live doc — players get a level-up nudge
        // when a threshold is crossed.
        ...(xp > 0 ? { xp: (v.xp ?? 0) + xpEach } : {}),
      });
    }));
  }
  const parts = [];
  if (xp > 0) parts.push(xp + ' XP (' + Math.floor(xp / n) + ' each)');
  if (gold > 0) parts.push(gold + ' gp (' + goldEach + ' each)');
  emit('log', 'The party is awarded ' + parts.join(' and ') + '.');
  awardXp.value = null;
  awardGold.value = null;
}

// ── Item grant (single member) ────────────────────────────────
const grantItemName = ref('');
/** 0.8.349 (NdH8swQOtLS0NNu8FLss): a homebrew item from the DM's packs, as a campaign gift the player
 *  accepts (the item lands on their character, rules and all) — the named grant above stays a note on the live doc. */
const giftFor = ref<string | null>(null);
const giftCharacters = computed(() => props.party.map(m => ({ charId: m.charId, name: m.name, ownerUid: '', ownerUsername: m.ownerName })));

async function grantItem(charId: string): Promise<void> {
  const name = grantItemName.value.trim();
  if (!name) return;
  const v = vitals.value.get(charId) as (LiveVitals & { grantedItems?: Array<{ name: string }> }) | undefined;
  if (!v) return;
  await write(charId, { grantedItems: [...(v.grantedItems ?? []), { name }] });
  emit('log', memberName(charId) + ' receives ' + name + '.');
  grantItemName.value = '';
}

/** 0.8.349 (owed from 0.8.345, Usu7acuhdnfvekrfgvqT): the DM marks a surge spent / gives one back on a
 *  player's character — a potion the table did not apply, a ruling. A direct write: firestore.rules let the DM of a
 *  campaign the character is linked to write its live doc (the same path Damage/Heal above use). */
const toast = useToast();
async function adjustSurges(charId: string, delta: number): Promise<void> {
  const v = vitals.value.get(charId);
  // 0.8.351 (V-CTABLE): no live doc this DM can read — the character is not linked yet. Queue it for its player.
  if (!v) { emit('queue-surge-adjust', charId, delta); return; }
  const patch = surgeAdjustPatch(v, delta);
  if (!patch) return;
  try {
    await updateDoc(doc(getDb(), 'characters', charId, 'live', 'current'), {
      ...patch,
      updatedAt: serverTimestamp(),
      updatedBy: useFirebaseAuth().currentUser.value?.uid ?? 'dm',
    });
  } catch (err) {
    // 0.8.351 (V-CTABLE — C-TABLE's owed item): the write is refused while the character is not linked to the
    // campaign (its player opening the table once links it). Instead of an error, the change is queued as a prompt
    // the player's screen applies when it is open.
    console.warn('Surge adjust failed; queued for the player:', err);
    emit('queue-surge-adjust', charId, delta);
    return;
  }
  const left = patch.maxSurges - patch.surgesUsed;
  emit('log', `${memberName(charId)} ${delta < 0 ? 'marks a healing surge spent' : 'gets a healing surge back'} (${left}/${patch.maxSurges}, by the DM).`);
}

async function clearOngoing(charId: string): Promise<void> {
  await write(charId, { ongoingDamage: [] });
  emit('log', `${memberName(charId)}'s ongoing damage ends.`);
}

async function toggleCondition(charId: string, conditionId: string): Promise<void> {
  const v = vitals.value.get(charId);
  if (!v) return;
  const has = (v.conditions ?? []).includes(conditionId);
  const conditions = has
    ? v.conditions.filter(c => c !== conditionId)
    : [...(v.conditions ?? []), conditionId];
  await write(charId, { conditions });
  const label = CONDITIONS_4E[conditionId]?.label ?? conditionId;
  emit('log', `${memberName(charId)} is ${has ? 'no longer' : 'now'} ${label}.`);
}

const conditionList = computed(() => Object.entries(CONDITIONS_4E)
  .filter(([id]) => id !== 'bloodied' && id !== 'dying' && !POWER_PLACED_CONDITIONS.has(id))
  .map(([id, c]) => ({ id, label: c.label, color: c.color })));

function hpPct(v: LiveVitals): number {
  return v.maxHp > 0 ? Math.max(0, Math.min(100, (v.currentHp / v.maxHp) * 100)) : 100;
}
function hpColor(v: LiveVitals): string {
  if (v.currentHp <= 0) return '#880000';
  if (hpPct(v) <= 50) return '#d97706';
  return '#5bbd72';
}
</script>

<template>
  <div class="party-panel">
    <div class="pp-title">Party</div>

    <!-- Request a check from the table -->
    <div v-if="showDmTools !== false" class="pp-request">
      <select v-model="requestSkill" class="pp-req-skill" aria-label="Skill to request">
        <option v-for="s in skillNames" :key="s" :value="s">{{ s }}</option>
      </select>
      <input
        v-model.number="requestDc"
        type="number"
        class="pp-req-dc"
        placeholder="DC"
        aria-label="DC (optional)"
      />
      <button
        class="pp-btn pp-btn--req"
        title="Ask every player to roll this check — they get a one-click prompt"
        @click="emit('request-roll', { skill: requestSkill, dc: requestDc || null })"
      >Request</button>
    </div>

    <!-- Award XP / gold to the whole party -->
    <div v-if="showDmTools !== false" class="pp-request">
      <input v-model.number="awardXp" type="number" min="0" class="pp-req-dc pp-award" placeholder="XP" aria-label="XP to award" />
      <input v-model.number="awardGold" type="number" min="0" class="pp-req-dc pp-award" placeholder="gp" aria-label="Gold to award" />
      <button class="pp-btn pp-btn--req" title="Split evenly among the party and log it" @click="distributeAwards">Award</button>
    </div>

    <div v-if="party.length === 0" class="pp-empty">
      No player characters shared with this campaign yet. Players share a
      character from the campaign dashboard; then <UiGlyph name="map-pin" /> places their token here.
    </div>

    <div v-for="m in party" :key="m.charId" class="pp-member">
      <button class="pp-head" @click="expanded = expanded === m.charId ? null : m.charId">
        <span class="pp-avatar">
          <img v-if="m.portraitUrl" :src="safeImageUrl(m.portraitUrl) ?? undefined" alt="" class="pp-avatar-img" />
          <template v-else>{{ m.name.charAt(0).toUpperCase() }}</template>
        </span>
        <span
          class="pp-place" role="button" title="Place on map — spawns their token (with portrait art) at the center of your view"
          @click.stop="emit('place-token', m.charId)"
        ><UiGlyph name="map-pin" /></span>
        <div class="pp-names">
          <span class="pp-name">{{ m.name }}</span>
          <span
            v-if="homebrewPacks.get(m.charId)?.length"
            class="pp-homebrew"
            :class="{ 'pp-homebrew--warn': homebrewWarning(m.charId) }"
            :title="homebrewTitle(m.charId)"
          ><UiGlyph v-if="homebrewWarning(m.charId)" name="triangle-alert" /><UiGlyph name="flask-conical" /></span>
          <span class="pp-owner">{{ m.ownerName }}</span>
          <!-- DM hands this character to a member for THIS campaign:
               companions, or covering an absent player. -->
          <select
            v-if="members && members.length > 0"
            class="pp-control"
            :value="controlGrants?.[m.charId] ?? ''"
            :title="controlGrants?.[m.charId] ? 'Controlled by a granted player — clear to return control to the owner' : 'Grant control of this character to a player (this campaign only)'"
            @click.stop
            @change="emit('grant-control', m.charId, ($event.target as HTMLSelectElement).value || null)"
          >
            <option value="">owner controls</option>
            <option v-for="mem in members" :key="mem.uid" :value="mem.uid">→ {{ mem.username }}</option>
          </select>
        </div>
        <template v-if="vitals.get(m.charId)">
          <div class="pp-hp">
            <div class="pp-hp-bar">
              <div
                class="pp-hp-fill"
                :style="{ width: hpPct(vitals.get(m.charId)!) + '%', background: hpColor(vitals.get(m.charId)!) }"
              />
            </div>
            <span class="pp-hp-text">
              {{ vitals.get(m.charId)!.currentHp }}/{{ vitals.get(m.charId)!.maxHp }}
              <template v-if="vitals.get(m.charId)!.tempHp"> (+{{ vitals.get(m.charId)!.tempHp }})</template>
            </span>
          </div>
          <div class="pp-conds">
            <span
              v-for="c in (vitals.get(m.charId)!.conditions ?? []).slice(0, 6)"
              :key="c"
              class="pp-cond-dot"
              :style="{ background: CONDITIONS_4E[c]?.color ?? '#888' }"
              :title="CONDITIONS_4E[c]?.label ?? c"
            />
          </div>
        </template>
        <span v-else class="pp-dormant">no session yet</span>
        <div v-if="passives.get(m.charId)" class="pp-passives" title="Passive Perception · Passive Insight">
          <span><UiGlyph name="eye" /> {{ passives.get(m.charId)!.perception }}</span>
          <span><UiGlyph name="brain" /> {{ passives.get(m.charId)!.insight }}</span>
        </div>
      </button>

      <!-- DM actions -->
      <div v-if="expanded === m.charId && vitals.get(m.charId)" class="pp-actions">
        <div class="pp-row">
          <input v-model.number="amount" type="number" min="1" class="pp-amount" aria-label="Amount" />
          <select v-model="damageType" class="pp-type" aria-label="Damage type">
            <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
          </select>
        </div>
        <div class="pp-row">
          <button class="pp-btn pp-btn--dmg" @click="applyDamage(m.charId)">Damage</button>
          <button class="pp-btn pp-btn--heal" @click="applyHeal(m.charId)">Heal</button>
          <button class="pp-btn" @click="applyTempHp(m.charId)">Temp HP</button>
          <button class="pp-btn pp-btn--dmg" title="Ongoing damage (save ends) — prompts at their turn start" @click="applyOngoing(m.charId)">Ongoing</button>
          <!-- 0.8.354 (0nhOdAXo — "the 'surge' button uses the value that is entered into the 'heal' and
               'damage' section … instead of the surge value"): Surge is a plain healing surge — the character's own surge
               value. The amount box is only ever a BONUS on top (Healing Word's dice), and only on the button that says so. -->
          <button class="pp-btn" data-testid="pp-surge" title="Spend one healing surge: the character regains its own surge value (the amount box above is not used)" @click="emit('prompt-surge', m.charId, 0)"><UiGlyph name="shield" /> Surge</button>
          <button class="pp-btn" data-testid="pp-surge-bonus" :title="`A healing surge PLUS the ${amount || 0} in the amount box as bonus hit points (Healing Word's dice, a feat's extra)`" @click="emit('prompt-surge', m.charId, amount)"><UiGlyph name="shield" /> Surge +{{ amount || 0 }}</button>
        </div>
        <div class="pp-row pp-surges">
          <span class="pp-surges-label" title="Healing surges left today">Surges {{ (vitals.get(m.charId)!.maxSurges ?? 0) - (vitals.get(m.charId)!.surgesUsed ?? 0) }}/{{ vitals.get(m.charId)!.maxSurges ?? 0 }}</span>
          <button class="pp-btn" title="Mark a healing surge spent (no healing) — a potion or ruling the table did not apply" @click="adjustSurges(m.charId, -1)">−1</button>
          <button class="pp-btn" title="Give a healing surge back (a mis-click, a ruling)" @click="adjustSurges(m.charId, 1)">+1</button>
        </div>
        <div v-if="(vitals.get(m.charId)?.ongoingDamage?.length ?? 0) > 0" class="pp-ongoing">
          <span v-for="(o, i) in vitals.get(m.charId)!.ongoingDamage" :key="i" class="pp-ongoing-chip">
            {{ o.amount }} {{ o.type }}
          </span>
          <button class="pp-cond-btn" @click="clearOngoing(m.charId)">clear</button>
        </div>
        <div class="pp-row">
          <input v-model="grantItemName" class="pp-grant-input" placeholder="Item name…" aria-label="Item to give" />
          <button class="pp-btn" title="Give this item — it appears in their Gear tab" @click="grantItem(m.charId)">Give</button>
          <button class="pp-btn" title="Give one of your homebrew items (DM-only ones too) — the player accepts it and it lands on their character" data-testid="pp-gift" @click="giftFor = m.charId"><UiGlyph name="gift" /> Homebrew…</button>
        </div>
        <div class="pp-cond-grid">
          <button
            v-for="c in conditionList"
            :key="c.id"
            class="pp-cond-btn"
            :class="{ active: (vitals.get(m.charId)!.conditions ?? []).includes(c.id) }"
            :style="(vitals.get(m.charId)!.conditions ?? []).includes(c.id) ? { borderColor: c.color, color: c.color } : {}"
            @click="toggleCondition(m.charId, c.id)"
          >{{ c.label }}</button>
        </div>
      </div>
      <!-- 0.8.351 (U-VERIFY-VTT): a character whose play state this DM cannot read (not linked to the campaign yet)
           still gets the surge −1/+1. adjustSurges queues the change as a prompt to its player (V-CTABLE); the actions
           block above needs the live doc, so the queue was out of reach from this panel. -->
      <div v-if="expanded === m.charId && !vitals.get(m.charId)" class="pp-actions" data-testid="pp-unlinked-surges">
        <div class="pp-row pp-surges">
          <span class="pp-surges-label" title="This character's play state is not linked to the campaign yet — a change goes to its player">Surges (not linked yet)</span>
          <button class="pp-btn" title="Mark a healing surge spent — sent to the player, applied when their table is open" @click="adjustSurges(m.charId, -1)">−1</button>
          <button class="pp-btn" title="Give a healing surge back — sent to the player, applied when their table is open" @click="adjustSurges(m.charId, 1)">+1</button>
        </div>
      </div>
    </div>

    <!-- Companions: allies on the party's side that have no character
         sheet (delve companions). Read-only — the autopilot runs them —
         but they belong in the party list (nbqXMVGX). -->
    <div v-if="companions && companions.length > 0" class="pp-companions">
      <div class="pp-companions-label">Companions</div>
      <div v-for="c in companions" :key="c.id" class="pp-companion">
        <span class="pp-avatar pp-avatar--comp">{{ c.name.charAt(0).toUpperCase() }}</span>
        <div class="pp-names">
          <span class="pp-name">{{ c.name }}</span>
          <span class="pp-owner">{{ c.label ?? 'Companion' }}</span>
        </div>
        <span v-if="c.maxHp" class="pp-comp-hp" :class="{ 'pp-comp-hp--bloodied': (c.currentHp ?? 0) > 0 && (c.currentHp ?? 0) <= c.maxHp / 2, 'pp-comp-hp--down': (c.currentHp ?? 0) <= 0 }">
          {{ Math.max(0, c.currentHp ?? 0) }}/{{ c.maxHp }}
        </span>
      </div>
    </div>
    <GiveItemModal v-if="giftFor" :campaign-id="campaignId" :characters="giftCharacters" :initial-char-id="giftFor" @close="giftFor = null" />
  </div>
</template>

<style scoped>
.party-panel { padding: 8px; overflow-y: auto; }
.pp-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-secondary, #cbcbc9); margin-bottom: 6px;
}
.pp-empty { font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); }
.pp-request { display: flex; gap: 4px; margin-bottom: 8px; }
.pp-req-skill {
  flex: 1; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); font-size: var(--text-xs);
}
/* XP and gold awards run to 4–5 digits: room for them beside the stepper column. */
.pp-req-dc.pp-award { width: calc(50px + var(--ns-width)); }
.pp-req-dc {
  width: 46px; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); padding: 3px 5px;
  font-size: var(--text-xs);
}
.pp-btn--req { flex: 0 0 auto; padding: 3px 10px; }
.pp-btn--req:hover { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }
.pp-passives { display: flex; gap: 10px; font-size: var(--text-2xs); color: var(--text-muted, #a2a2a0); }
.pp-ongoing { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; margin-top: 4px; }
.pp-ongoing-chip {
  font-size: var(--text-3xs); color: var(--accent-red); border: 1px solid var(--accent-red);
  border-radius: var(--border-radius-md); padding: 1px 6px;
}
.pp-member {
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-md); margin-bottom: 6px; overflow: hidden;
}
.pp-companions { margin-top: 4px; }
.pp-companions-label {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase;
  color: var(--text-muted, #a2a2a0); margin-bottom: 4px;
}
.pp-companion {
  display: flex; align-items: center; gap: 8px;
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-md);
  padding: 6px 10px; margin-bottom: 6px;
}
.pp-companion .pp-names { flex: 1; flex-direction: column; align-items: flex-start; gap: 0; }
.pp-avatar--comp { background: rgba(63, 143, 95, 0.22); color: #7fc79b; }
.pp-comp-hp { font-size: var(--text-2xs); font-weight: 700; color: var(--text-secondary, #c8c8c4); }
.pp-comp-hp--bloodied { color: var(--accent-amber); }
.pp-comp-hp--down { color: #a33; }
/* 0.8.354: the portrait, the names and the place pin share the card's first row (they were stacked one under the
   other, three rows tall before the hit points); everything else spans the card. */
.pp-head {
  display: grid; grid-template-columns: auto minmax(0, 1fr) auto; column-gap: 6px; row-gap: 4px; align-items: center;
  width: 100%;
  background: none; border: none; padding: 8px 10px;
  cursor: pointer; text-align: left;
}
.pp-head > * { grid-column: 1 / -1; }
.pp-head > .pp-avatar { grid-column: 1; grid-row: 1; margin-right: 0; }
.pp-head > .pp-names { grid-column: 2; grid-row: 1; min-width: 0; }
.pp-head > .pp-place { grid-column: 3; grid-row: 1; align-self: center; margin-left: 0; padding: 2px 4px; }
.pp-head:hover { background: var(--bg-hover, #2a2a2a); }
.pp-names { display: flex; justify-content: space-between; align-items: baseline; }
.pp-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary, #e8e6e1); }
.pp-owner { font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); }
.pp-control {
  margin-left: auto; max-width: 118px;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm); color: var(--text-secondary, #bbb); font-size: var(--text-3xs); padding: 1px 4px;
}
.pp-homebrew { font-size: var(--text-2xs); cursor: help; }
.pp-homebrew--warn { filter: drop-shadow(0 0 2px #e05252); }
.pp-hp { display: flex; align-items: center; gap: 6px; }
.pp-hp-bar { flex: 1; height: 6px; background: var(--bg-active, #333); border-radius: var(--border-radius-sm); overflow: hidden; }
.pp-hp-fill { height: 100%; border-radius: var(--border-radius-sm); transition: width 0.2s; }
.pp-hp-text { font-size: var(--text-2xs); font-weight: 700; color: var(--text-primary, #e8e6e1); white-space: nowrap; }
.pp-conds { display: flex; gap: 3px; }
.pp-cond-dot { width: 8px; height: 8px; border-radius: 50%; }
.pp-dormant { font-size: var(--text-2xs); color: var(--text-muted, #a2a2a0); font-style: italic; }

.pp-actions { padding: 8px 10px; border-top: 1px solid var(--border-subtle, #242424); }
/* flex-wrap: the docked panel is narrow and the Surge button ran off the
   edge — buttons wrap to a second line instead. */
.pp-row { display: flex; gap: 4px; margin-bottom: 6px; flex-wrap: wrap; }
.pp-amount {
  width: 60px; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); padding: 3px 6px;
  font-size: var(--text-sm);
}
.pp-type {
  flex: 1; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); font-size: var(--text-xs);
}
.pp-btn {
  flex: 1; padding: 4px 6px; background: none;
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  color: var(--text-secondary, #cbcbc9); font-size: var(--text-xs); font-weight: 600; cursor: pointer;
}
.pp-btn:hover { border-color: var(--accent, #c4a35a); color: var(--text-primary, #e8e6e1); }
.pp-btn--dmg:hover { border-color: var(--accent-red); color: var(--accent-red); }
.pp-btn--heal:hover { border-color: var(--accent-green); color: var(--accent-green); }
.pp-grant-input {
  flex: 1; background: var(--bg-primary, #111); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-sm); padding: 3px 6px;
  font-size: var(--text-xs);
}
.pp-avatar {
  width: 26px; height: 26px; border-radius: 50%;
  background: var(--bg-primary, #111);
  border: 1px solid var(--border-color, #2e2e2e);
  display: inline-flex; align-items: center; justify-content: center;
  font-size: var(--text-2xs); font-weight: 700; color: var(--text-muted, #888);
  overflow: hidden; flex-shrink: 0; margin-right: 6px;
}
/* 0.8.353 (U-VERIFY-TABLE): flex-start — in the head's column the pin stretched to the panel's full width, so a press
 * anywhere on its line (meant to open the character) spawned a token instead. */
.pp-place { align-self: flex-start; margin-left: 2px; cursor: pointer; opacity: 0.75; font-size: var(--text-base); }
.pp-place:hover { opacity: 1; }
.pp-avatar-img { width: 100%; height: 100%; object-fit: cover; }
.pp-cond-grid { display: flex; flex-wrap: wrap; gap: 3px; }
.pp-cond-btn {
  padding: 2px 7px; background: none;
  border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius-md);
  color: var(--text-muted, #a2a2a0); font-size: var(--text-3xs); cursor: pointer;
}
.pp-cond-btn.active { font-weight: 700; }
.pp-cond-btn:hover { border-color: var(--accent, #c4a35a); }
</style>
