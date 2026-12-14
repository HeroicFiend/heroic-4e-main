<script setup lang="ts">
/**
 * CharacterDrawer — the player's own side of the table: a rail down the left edge and ONE panel beside it.
 *
 * 0.8.363 (JJfdA6mY, sUgDlbBY, 6QNxTJV0): the player's panels were reached four ways — Skills, Gear and Stats
 * from this rail, the powers from a bar that docked at the bottom or in a column (and collapsing the column left an
 * empty one), hit points / surges / Second Wind / action points from a pop-up over the map's corner clipped to half its
 * width, and the full sheet from a rail button that opened a new tab like a panel. Now every one of them is a panel of
 * this drawer, opened the same way from the same rail (components/vtt/PanelTabs.vue standing on its end, as the
 * right-hand panels' rail is):
 *   Powers — the power list and the card of the one picked (the page hands it in: slot `powers`)
 *   Vitals — hit points, temporary hit points, surges, Second Wind, action points, death saves (slot `vitals`), and
 *            under them the stats: abilities, defenses, speed, attack and saving throw modifiers (0.8.365,
 *            brDdpwux: "Vitals and Stats can really just be one panel … make sure Vitals is at the top")
 *   Skills — all 17 skills with computed bonuses (trained highlighted), click to roll
 *   Gear   — equipment with equipped-slot badges, hands, item uses
 * One panel at a time; pressing the open one closes it and the map takes the width back. Which one is open is the
 * page's (`panel`, remembered per browser). The full sheet is the top strip's "Sheet ↗" (a link that says it leaves).
 * On a phone the rail gives way to the bottom tab bar and the panel is the same bottom sheet as the right-hand panels.
 *
 * Reads any payload generation through normalizeBuild; prefers final
 * cached abilities (racial mods included) when provided.
 */
import { computed, ref, watch } from 'vue';
import PanelTabs from './PanelTabs.vue';
import type { PanelTabDef } from '../../utils/panelTabs.js';
import { normalizeBuild } from '../../utils/normalizeBuild.js';
import type { SavedBuild } from '../../composables/useSaveLoad.js';
import type { VttPower } from '../../composables/usePowerUsage.js';
import { computeSkillBonuses } from '../../utils/skillBonuses.js';
import { gripToggleFor } from '@heroic4e/shared/rules/versatileGrip.js';
import { deriveWeaponRowProps, rowsMissingWeaponProps, withDerivedWeaponProps, type DerivedWeaponProps } from '../../utils/weaponRowProps.js';
import { fetchFields } from '../../composables/usePowerMath.js';
import { switchForRow, switchLabel, switchTitle, type RetypeSwitch } from '../../utils/retypeSwitch.js';
import { gearRowLabel, gearRowTitle } from '../../utils/gearRowLabel1106.js';
import { DEFENSE_SHORT, numberWithParts, signedNumber, type CurrentDefenses, type CurrentNumber, type DefenseKey } from '../../utils/currentDefenses.js';

const props = defineProps<{
  build: SavedBuild | null;
  /** Final abilities (racial mods included) — cachedStats.abilities. */
  abilities?: Record<string, number>;
  /** All trained skills (incl. class auto-training) — cachedStats
   *  .trainedSkills; absent on pre-stamp saves (payload-picks fallback). */
  trainedSkills?: string[];
  /** Per-skill TOTAL bonuses — cachedStats.skillMods (Wave 5: item/feat
   *  Misc bonuses, ability substitutions, armor penalty included). Wins
   *  over the local ability+level+training estimate when present. */
  skillMods?: Record<string, number>;
  stats?: {
    speed: number;
    defenses?: { ac: number; fortitude: number; reflex: number; will: number };
  } | null;
  /** 0.8.365 (8wBCayud): the hero NOW (VttPage seatCurrentStats — the numbers an attack is compared against),
   *  with what changed them; null in a delve (the sheet's numbers, as before). */
  currentStats?: { defenses: Partial<CurrentDefenses> | null; speed: CurrentNumber | null; attack?: CurrentNumber; save?: CurrentNumber } | null;
  currentHp: number;
  maxHp: number;
  surgesRemaining: number;
  surgesPerDay: number;
  atWillPowers: VttPower[];
  encounterPowers: VttPower[];
  dailyPowers: VttPower[];
  utilityPowers: VttPower[];
  usedPowerIds: Set<string>;
  /** Items granted/looted this campaign (live doc). */
  grantedItems?: Array<{ name: string; note?: string }>;
  /** Gold awarded (live doc). */
  gold?: number;
  /** Saved character doc id — enables the "full sheet" link-out. */
  charId?: string | null;
  /** Owner (or DM with the char selected) may switch weapon hands. */
  canEditGear?: boolean;
  /**
   * 0.8.314 (ugzhPd2EA9UordDzSrB6): what the TABLE has in the two hands (`ViewCombatant.hands`),
   * in a delve. The rows below are the SHEET, and a swap the engine refuses — no action left, not your turn —
   * leaves the two disagreeing while every wielding requirement is read against the table's copy. Absent
   * outside a delve, where there is no second copy to disagree with.
   */
  tableHands?: { main: string | null; off: string | null; mainTwoHanded?: boolean; twoHandGrip?: boolean } | null;
  /** S9 (C1): a delve names the verb on each card from the engine's view (Choose targets / Use / Place
   *  template / Used); absent, the table's Roll. */
  buttonLabelFor?: (p: VttPower) => { label: string; enabled: boolean; hint: string };
  /** 0.8.344: per inventory row, the item's limited-use powers — a Use button each (a play session). */
  itemUses?: Record<string, Array<{ cardId: string; label: string; used: boolean; left: number | null }>>;
  /** 0.8.353 (O-ITEMS2 — lIaMPYTE): the magic item daily allowance line (utils/itemDailyBudgetView); null = no item daily. */
  itemDailyBudget?: { text: string; spent: boolean } | null;
  /** 0.8.351 (O-WEAPONS): the delve's damage-type switches (an item's own card that switches its damage type). */
  retypeSwitches?: RetypeSwitch[];
  /** 0.8.345 (7OjgjPQfgSzpwecgc9pS): every character this seat may play at the table; a picker shows when
   *  there is more than one (a DM running several, a player with two). */
  characters?: Array<{ id: string; name: string }>;
  selectedCharId?: string | null;
  /** 0.8.363: the panel that is open (null = none: the rail alone). */
  panel?: SeatPanel | null;
  /** The page hands in the powers (slot `powers`) — the rail offers Powers only then. */
  hasPowers?: boolean;
  /** The page hands in the vitals (slot `vitals`) — a seat with a character to keep the hit points of. */
  hasVitals?: boolean;
}>();

const emit = defineEmits<{
  (e: 'use-power', power: VttPower): void;
  /** 0.8.345: the drawer's own character picker. */
  (e: 'select-character', charId: string): void;
  /** 0.8.345 (Usu7acuhdnfvekrfgvqT): mark a healing surge spent, or give one back, by hand. */
  (e: 'adjust-surges', delta: number): void;
  (e: 'roll-skill', payload: { name: string; bonus: number }): void;
  /** Reassign a weapon's hand — parent recomputes + saves the character. */
  (e: 'set-slot', payload: { itemId: string; slot: 'mainHand' | 'offHand' | null }): void;
  /** 0.8.348 (D-WEAPONS): hold the main-hand versatile weapon in one hand or both — parent saves + re-seats. */
  (e: 'set-grip', payload: { itemId: string; grip: '1h' | '2h' }): void;
  /** Open the FULL power card ("how would I know the finer details?"). */
  (e: 'view-power', power: VttPower): void;
  /** Open an item's full description from the gear tab. */
  (e: 'view-gear', payload: { id: string | null; name: string }): void;
  /** 0.8.344: use an item's power (or take back a spent one's last use) — by its bar card id. */
  (e: 'toggle-item-use', cardId: string): void;
  /** 0.8.351 (O-WEAPONS): press an item's damage-type switch (its own card). */
  (e: 'switch-damage-type', cardId: string): void;
  /** 0.8.363: open a panel, or close the open one (null). */
  (e: 'update:panel', panel: SeatPanel | null): void;
}>();

// One-line PHB-flavor summaries for hover (clicking rolls, so the
// what-does-this-skill-do answer has to live on mouseover).
const SKILL_BLURBS: Record<string, string> = {
  Acrobatics: 'Balance, tumble, escape a grab, land softly.',
  Arcana: 'Magic knowledge — spells, rituals, magical creatures.',
  Athletics: 'Climb, jump, swim, break grabs by force.',
  Bluff: 'Lie convincingly, feint in combat, create diversions.',
  Diplomacy: 'Persuade, negotiate, make a good impression.',
  Dungeoneering: 'Underground lore — hazards, aberrants, finding your way.',
  Endurance: 'Resist disease, weather, hunger; hold your breath.',
  Heal: 'First aid — stabilize the dying, grant saves, treat disease.',
  History: 'Lore of the past — kingdoms, wars, legends.',
  Insight: 'Read intentions, sense lies, get a hunch.',
  Intimidate: 'Frighten, coerce, force a bloodied foe to surrender.',
  Nature: 'Wilderness lore — beasts, plants, weather, tracking.',
  Perception: 'Spot, listen, search — notice what hides.',
  Religion: 'Divine lore — gods, rites, undead, holy symbols.',
  Stealth: 'Sneak, hide, stay unseen and unheard.',
  Streetwise: 'City lore — rumors, contacts, finding anything for sale.',
  Thievery: 'Pick locks, disable traps, palm objects, pick pockets.',
};

// 0.8.363: the rail's buttons, in the order a turn needs them. (06nbmB45nFn8sdPZFevE removed a Powers tab that copied
// the power bar card for card; the Powers panel now IS the power bar, handed in by the page.)
// 0.8.365 (brDdpwux): Stats is part of Vitals (under the hit points), so one button opens both.
export type SeatPanel = 'powers' | 'vitals' | 'skills' | 'gear';
const SEAT_TABS: ReadonlyArray<PanelTabDef & { id: SeatPanel }> = [
  { id: 'powers', label: 'Powers', icon: 'powers', group: 'run', hint: 'Your powers and features — pick one for its card and its roll' },
  { id: 'vitals', label: 'Vitals', icon: 'vitals', group: 'run', hint: 'Hit points, surges, Second Wind, action points; abilities, defenses and speed' },
  { id: 'skills', label: 'Skills', icon: 'skills', group: 'run', hint: 'Every skill with its bonus — click one to roll it' },
  { id: 'gear', label: 'Gear', icon: 'gear', group: 'run', hint: 'Equipment, what is in your hands, item powers' },
];
const railTabs = computed(() => SEAT_TABS.filter(t =>
  t.id === 'powers' ? !!props.hasPowers : t.id === 'vitals' ? !!props.hasVitals || !!props.build : !!props.build));
const PANEL_TITLE: Record<SeatPanel, string> = { powers: 'Powers', vitals: 'Vitals', skills: 'Skills', gear: 'Gear' };
const tab = computed<SeatPanel | null>(() => props.panel ?? null);
function onRail(id: string): void {
  emit('update:panel', tab.value === id ? null : id as SeatPanel);
}

const normalized = computed(() => normalizeBuild(props.build));


const abilityScores = computed<Record<string, number>>(() => ({
  Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10,
  ...(props.abilities ?? normalized.value?.baseAbilities ?? {}),
}));

const skills = computed(() => {
  const base = computeSkillBonuses(
    props.trainedSkills ?? normalized.value?.trainedSkills ?? [],
    abilityScores.value,
    normalized.value?.level ?? 1,
  );
  // Stamped totals win (Wave 5): the estimate misses item/feat bonuses,
  // ability substitutions, and armor check penalties.
  const stamped = props.skillMods;
  if (!stamped) return base;
  return base.map(s => typeof stamped[s.name] === 'number' ? { ...s, bonus: stamped[s.name] } : s);
});

// 0.8.351 (O-WEAPONS): a save from before the builder stored a row's Properties / Hands Required gets them derived on
// load from the row's compendium entry (utils/weaponRowProps.ts), so the "Two hands" button is offered without a re-save.
const derivedWeaponProps = ref<Record<string, DerivedWeaponProps>>({});
const gear = computed(() => withDerivedWeaponProps(normalized.value?.equipment ?? [], derivedWeaponProps.value));
watch(() => normalized.value?.equipment ?? [], async rows => {
  const need = rowsMissingWeaponProps(rows).filter(r => !(r.id! in derivedWeaponProps.value));
  if (!need.length) return;
  const found = await deriveWeaponRowProps(need, fetchFields);
  if (Object.keys(found).length) derivedWeaponProps.value = { ...derivedWeaponProps.value, ...found };
}, { immediate: true });

// 0.8.348 (D-WEAPONS): the "Two hands" button on a versatile main-hand weapon while the off hand is empty.
const gripToggle = computed(() => gripToggleFor(gear.value as Parameters<typeof gripToggleFor>[0]));
function rowSwitch(g: { name: string; enchantment?: { name?: string } }): RetypeSwitch | null {
  return props.retypeSwitches?.length ? switchForRow(g, props.retypeSwitches) : null;
}
function isGripRow(g: { id?: string; name: string; equippedSlot?: string }): boolean {
  const t = gripToggle.value;
  return !!t && g.equippedSlot === 'mainHand' && (g.id ?? g.name) === t.itemKey;
}

// 0.8.314: the table's own copy of the two hands, and whether the sheet below it says something else.
const tableHandsLabel = computed(() => {
  const h = props.tableHands;
  if (!h) return '';
  const held = [h.main, h.off].filter(Boolean).join(' and ');
  return held ? `${held}${h.mainTwoHanded || h.twoHandGrip ? ' (both hands)' : ''}` : 'nothing';
});
const handsDisagree = computed(() => {
  const h = props.tableHands;
  if (!h) return false;
  const sheet = (slot: 'mainHand' | 'offHand') =>
    gear.value.find(g => (g as { equippedSlot?: string | null }).equippedSlot === slot)?.name ?? null;
  // The engine drops the off hand a two-handed weapon fills, which is the rules, not a disagreement.
  return sheet('mainHand') !== h.main || (!h.mainTwoHanded && sheet('offHand') !== h.off);
});


function fmtBonus(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

// ── "Why is this number?" breakdowns ──────────────────────────
const DEF_ABILITIES: Record<string, [string, string]> = {
  fortitude: ['Str', 'Con'], reflex: ['Dex', 'Int'], will: ['Wis', 'Cha'],
};

function defenseBreakdown(name: 'ac' | 'fortitude' | 'reflex' | 'will', total: number): string {
  const halfLevel = Math.floor((normalized.value?.level ?? 1) / 2);
  const lines = [`${name.toUpperCase()} ${total}`, `  10 base`, `  +${halfLevel} half level`];
  if (name === 'ac') {
    lines.push(`  +${total - 10 - halfLevel} armor / ability / class / enhancement`);
  } else {
    const [a, b] = DEF_ABILITIES[name];
    const mod = Math.max(
      Math.floor(((abilityScores.value[a] ?? 10) - 10) / 2),
      Math.floor(((abilityScores.value[b] ?? 10) - 10) / 2),
    );
    const best = Math.floor(((abilityScores.value[a] ?? 10) - 10) / 2) >= Math.floor(((abilityScores.value[b] ?? 10) - 10) / 2) ? a : b;
    lines.push(`  ${fmtBonus(mod)} ability (${best})`);
    const rest = total - 10 - halfLevel - mod;
    if (rest !== 0) lines.push(`  ${fmtBonus(rest)} class / feats / enhancement`);
  }
  return lines.join('\n');
}

// 0.8.365 (8wBCayud): the Stats panel shows the hero's numbers NOW (the ones an attack is compared against);
// hovering one gives the sheet's breakdown and then what changed it, and the line under the grid says it for a tap.
const NOW_KEYS: DefenseKey[] = ['ac', 'fortitude', 'reflex', 'will'];
function defNow(k: DefenseKey): number | undefined {
  return props.currentStats?.defenses?.[k]?.total ?? props.stats?.defenses?.[k];
}
function defTitle(k: DefenseKey): string {
  const sheet = defenseBreakdown(k, props.stats?.defenses?.[k] ?? 0);
  const now = props.currentStats?.defenses?.[k];
  return now?.parts.length ? `${sheet}\nNow ${DEFENSE_SHORT[k]} ${numberWithParts(now)}` : sheet;
}
const nowLines = computed<string[]>(() => {
  const out: string[] = [];
  for (const k of NOW_KEYS) {
    const n = props.currentStats?.defenses?.[k];
    if (n?.parts.length) out.push(`${DEFENSE_SHORT[k]} ${numberWithParts(n)}`);
  }
  const sp = props.currentStats?.speed;
  if (sp?.parts.length) out.push(`Speed ${numberWithParts(sp)}`);
  return out;
});
/** The attack / saving throw line: what each effect adds ("Attack rolls −2 Executioner's Call"). */
function rollTitle(n: CurrentNumber, what: string): string {
  return n.parts.length ? `${what} ${n.parts.map(p => `${signedNumber(p.value)} ${p.label}`).join(' ')} (effects on you)` : `${what}: nothing on you changes them now`;
}
const rollLines = computed<string[]>(() => {
  const out: string[] = [];
  const a = props.currentStats?.attack, sv = props.currentStats?.save;
  if (a?.parts.length) out.push(`Attack rolls ${a.parts.map(p => `${signedNumber(p.value)} ${p.label}`).join(' ')}`);
  if (sv?.parts.length) out.push(`Saving throws ${sv.parts.map(p => `${signedNumber(p.value)} ${p.label}`).join(' ')}`);
  return out;
});
const speedTitle = computed(() => {
  const sp = props.currentStats?.speed;
  return sp?.parts.length ? `Speed ${numberWithParts(sp)}` : undefined;
});
</script>

<template>
  <div class="char-drawer" :class="{ 'char-drawer--open': !!tab }">
    <!-- The rail: the same buttons as the right edge's, standing on the left edge. No link in it (6QNxTJV0): the full
         sheet is the top strip's "Sheet ↗", which says it opens a new tab. -->
    <PanelTabs
      class="drawer-rail"
      vertical
      :tabs="railTabs"
      :open="tab ? [tab] : []"
      label="Your character"
      id-prefix="seat"
      @toggle="onRail"
    />

    <!-- Panel -->
    <section v-if="tab" class="drawer-panel" :class="`drawer-panel--${tab}`" :data-panel="tab" :aria-label="PANEL_TITLE[tab]">
      <header class="drawer-head">
        <span class="drawer-title">{{ PANEL_TITLE[tab] }}</span>
        <button type="button" class="drawer-close" :aria-label="`Close ${PANEL_TITLE[tab]}`" :title="`Close ${PANEL_TITLE[tab]} — the map takes the room`" @click="emit('update:panel', null)"><UiGlyph name="x" /></button>
      </header>
      <!-- Powers: the page's power list (vtt/PowerBar.vue, docked), filling the panel's height. -->
      <div v-if="tab === 'powers'" class="drawer-body drawer-body--flush"><slot name="powers" /></div>
      <div v-else class="drawer-body">
      <!-- 0.8.345 (7OjgjPQfgSzpwecgc9pS): which of this seat's characters the drawer, the cards and the
           vitals show. A DM running several characters had no way to change it; players also have the status strip's. -->
      <label v-if="(characters?.length ?? 0) > 1" class="drawer-pick">
        <span>Character</span>
        <select :value="selectedCharId ?? ''" @change="emit('select-character', ($event.target as HTMLSelectElement).value)">
          <option v-for="c in characters" :key="c.id" :value="c.id">{{ c.name }}</option>
        </select>
      </label>
      <!-- Vitals: hit points, temporary hit points, surges, Second Wind, action points, death saves (the page's HpTracker). -->
      <template v-if="tab === 'vitals'">
        <slot v-if="hasVitals" name="vitals" />
        <template v-if="build">
        <div class="stat-section">
          <div class="stat-label">Abilities</div>
          <div class="ability-grid">
            <div v-for="ab in ['Str','Con','Dex','Int','Wis','Cha']" :key="ab" class="ability-cell">
              <span class="ability-name">{{ ab }}</span>
              <span class="ability-score">{{ abilityScores[ab] }}</span>
              <span class="ability-mod">{{ fmtBonus(Math.floor((abilityScores[ab] - 10) / 2)) }}</span>
            </div>
          </div>
        </div>
        <div v-if="stats?.defenses" class="stat-section">
          <div class="stat-label">Defenses</div>
          <div class="def-grid">
            <div
              v-for="k in NOW_KEYS"
              :key="k"
              class="def-cell"
              :class="{ 'def-cell--now': !!currentStats?.defenses?.[k]?.parts.length }"
              :title="defTitle(k)"
              :data-testid="`stats-def-${k}`"
            ><span>{{ DEFENSE_SHORT[k] }}</span><b>{{ defNow(k) }}</b></div>
          </div>
          <p v-if="nowLines.length" class="drawer-note" data-testid="stats-now">Now: {{ nowLines.join(' · ') }}</p>
          <p v-else class="drawer-note">Hover a defense for its breakdown.</p>
        </div>
        <div class="stat-section">
          <div class="vital-row" :title="speedTitle"><span>Speed</span><b>{{ currentStats?.speed?.total ?? stats?.speed ?? '—' }}</b></div>
          <!-- 0.8.365 (lane TB): what the effects on the hero add to its attack rolls and saving throws, named. -->
          <div v-if="currentStats?.attack" class="vital-row" :title="rollTitle(currentStats.attack, 'Attack rolls')" data-testid="stats-attack">
            <span>Attack rolls</span><b>{{ signedNumber(currentStats.attack.total) }}</b>
          </div>
          <div v-if="currentStats?.save" class="vital-row" :title="rollTitle(currentStats.save, 'Saving throws')" data-testid="stats-save">
            <span>Saving throws</span><b>{{ signedNumber(currentStats.save.total) }}</b>
          </div>
          <p v-if="rollLines.length" class="drawer-note" data-testid="stats-rolls-now">{{ rollLines.join(' · ') }}</p>
        </div>
        <p v-if="!abilities" class="drawer-note">
          Ability scores exclude racial bonuses until this character is re-saved in the Builder.
        </p>
        </template>
      </template>

      <!-- Skills -->
      <template v-else-if="tab === 'skills'">
        <div class="skill-row skill-row--head">
          <span>Skill</span><span>Bonus</span>
        </div>
        <button
          v-for="s in skills"
          :key="s.name"
          class="skill-row skill-row--rollable"
          :class="{ 'skill-row--trained': s.trained }"
          :title="`${SKILL_BLURBS[s.name] ?? ''} Click to roll 1d20${fmtBonus(s.bonus)}.`"
          @click="emit('roll-skill', { name: s.name, bonus: s.bonus })"
        >
          <span>{{ s.name }} <em class="skill-ab">{{ s.ability }}</em></span>
          <span class="skill-bonus">{{ fmtBonus(s.bonus) }} <UiGlyph name="dices" /></span>
        </button>
        <p class="drawer-note">Click a skill to roll it. Base bonuses (armor/feat modifiers on the full sheet).</p>
      </template>

      <!-- Gear -->
      <template v-else-if="tab === 'gear'">
        <!-- 0.8.314: the rows below are the SHEET; this is what the table is holding. They disagree whenever a
             swap was refused, and the cards' requirements read the table's copy, not this list. -->
        <div v-if="tableHands" class="gear-row gear-row--hands" :class="{ 'gear-row--mismatch': handsDisagree }">
          <span class="gear-name"><UiGlyph name="hand" /> At the table</span>
          <span class="gear-slot">{{ tableHandsLabel }}</span>
        </div>
        <div v-if="tableHands && handsDisagree" class="drawer-empty gear-hands-note">
          The table has not taken this change yet — changing hands costs a minor action on your turn.
        </div>
        <!-- 0.8.353 (O-ITEMS2 — lIaMPYTE): the magic item daily allowance (heroic 1, paragon 2, epic 3, +1 per milestone). -->
        <div v-if="itemDailyBudget" class="gear-row gear-row--item-dailies" :class="{ 'gear-row--mismatch': itemDailyBudget.spent }" data-testid="gear-item-dailies">
          <span class="gear-name">✦ {{ itemDailyBudget.text }}</span>
        </div>
        <div v-if="gold" class="gear-row gear-row--gold">
          <span class="gear-name"><UiGlyph name="coins" /> Gold</span>
          <span class="skill-bonus">{{ gold }} gp</span>
        </div>
        <template v-if="(grantedItems?.length ?? 0) > 0">
          <div class="pg-label" style="margin-top: 6px;">Acquired this campaign</div>
          <div v-for="(g, i) in grantedItems" :key="'g' + i" class="gear-row">
            <button class="gear-name gear-name--link" title="View item details" @click="emit('view-gear', { id: null, name: g.name })">{{ g.name }}</button>
            <span class="gear-slot">new</span>
          </div>
        </template>
        <div v-if="gear.length === 0 && (grantedItems?.length ?? 0) === 0 && !gold" class="drawer-empty">No equipment recorded on this character.</div>
        <div v-for="(g, i) in gear" :key="i" class="gear-row">
          <!-- 0.8.353 (T-FIGHTER15 — nUlO4Gq0): the row's enchantment is part of its name ("Magic Glaive +4"), as on the sheet. -->
          <button class="gear-name gear-name--link" :title="gearRowTitle(g)" data-testid="gear-row-name" @click="emit('view-gear', { id: (g as any).id ?? null, name: g.name })">{{ gearRowLabel(g) }}</button>
          <!-- Hand switcher for weapons — feats keyed to a hand (Initiate
               of the Basic Kata needs Unarmed Strike in the MAIN hand)
               were unreachable from the table. Recomputes the
               sheet and saves the character. -->
          <span v-if="(g as any).weaponGroup && canEditGear" class="gear-hands">
            <button
              v-for="opt in ([['mainHand','Main'],['offHand','Off'],[null,'—']] as const)"
              :key="opt[1]"
              class="gear-hand-btn"
              :class="{ on: (g.equippedSlot ?? null) === opt[0] }"
              :title="opt[0] ? `Equip in ${opt[1].toLowerCase()} hand` : 'Unequip'"
              @click="emit('set-slot', { itemId: (g as any).id ?? g.name, slot: opt[0] })"
            >{{ opt[1] }}</button>
            <!-- 0.8.348 (D-WEAPONS): a versatile weapon held in both hands deals +1 damage (PH p.218). -->
            <button
              v-if="isGripRow(g as any)"
              class="gear-hand-btn gear-grip-btn"
              :class="{ on: gripToggle!.on }"
              :title="gripToggle!.title"
              :aria-pressed="gripToggle!.on"
              @click="emit('set-grip', { itemId: gripToggle!.itemKey, grip: gripToggle!.on ? '1h' : '2h' })"
            >Two hands</button>
          </span>
          <span v-else-if="g.equippedSlot" class="gear-slot">{{ g.equippedSlot }}</span>
          <!-- 0.8.351 (O-WEAPONS): the item's damage-type switch (Lightning Weapon, an elemental ki focus …) — its own card. -->
          <button
            v-if="rowSwitch(g as any)"
            class="gear-use-btn gear-retype-btn"
            :class="{ on: rowSwitch(g as any)!.on }"
            :aria-pressed="rowSwitch(g as any)!.on"
            :title="switchTitle(rowSwitch(g as any)!)"
            data-testid="gear-retype"
            @click="emit('switch-damage-type', rowSwitch(g as any)!.cardId)"
          >{{ switchLabel(rowSwitch(g as any)!) }}</button>
          <!-- 0.8.344: a potion or any item with a consumable, daily or encounter power — use it here or
               from its card on the bar; a spent one says so and a click takes the last use back. -->
          <button
            v-for="u in (itemUses?.[(g as any).id] ?? [])"
            :key="u.cardId"
            class="gear-use-btn"
            :class="{ used: u.used }"
            :title="u.used ? 'Used this session — click to take the last use back' : `Use this item's ${u.label.toLowerCase()} power`"
            @click="emit('toggle-item-use', u.cardId)"
          >{{ u.used ? 'Used' : 'Use' }}<template v-if="u.left !== null"> · {{ u.left }} left</template></button>
        </div>
      </template>

      </div>
    </section>
  </div>
</template>

<style scoped>
.char-drawer {
  display: flex;
  flex-shrink: 0;
  height: 100%;
  min-height: 0;
  background: var(--bg-card, #1c1c1c);
  border-right: 1px solid var(--border-color, #2e2e2e);
}
/* 0.8.363: the rail is PanelTabs standing on its end (its own sheet styles the buttons); here only its place. */
.drawer-rail { height: 100%; }

/* One panel beside the rail. Powers gets the width a card needs; the others the width of their rows. */
.drawer-panel {
  display: flex;
  flex-direction: column;
  width: 300px;
  min-height: 0;
  border-left: 1px solid var(--border-color, #2e2e2e);
}
.drawer-panel--powers { width: clamp(268px, 22vw, 340px); }
/* A tablet: the panel gives way with the window (the map would be ~300px wide at 820 otherwise). */
@media (max-width: 1100px) {
  .drawer-panel, .drawer-panel--powers { width: clamp(220px, 26vw, 268px); }
}
.drawer-head {
  display: flex; align-items: center; gap: 6px; flex: none;
  height: 32px; padding: 0 4px 0 10px;
  border-bottom: 1px solid var(--border-color, #2e2e2e);
}
.drawer-title {
  flex: 1; min-width: 0;
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-secondary, #cbcbc9);
}
.drawer-close {
  display: inline-flex; align-items: center; justify-content: center;
  width: 28px; height: 28px; padding: 0;
  background: none; border: 1px solid transparent; border-radius: var(--border-radius);
  color: var(--text-muted, #a2a2a0); cursor: pointer;
}
.drawer-close:hover { background: var(--bg-hover, #2a2a2a); color: var(--text-primary, #e8e6e1); }
.drawer-close:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.drawer-body { flex: 1 1 auto; min-height: 0; overflow-x: hidden; overflow-y: auto; padding: 10px; }
.drawer-body--flush { display: flex; flex-direction: column; padding: 0; overflow: hidden; }
/* Update 2 (W1-PHONE) took the drawer off the map's height on a phone (it had been a full-height column that left the
   map 0 px, then a row of buttons above the map). 0.8.363: on a phone the bottom tab bar is the rail, and an open
   panel is the same bottom sheet as the right-hand panels — over the map, above the tab bar, closed by its tab or ×. */
@media (max-width: 767px) {
  .char-drawer {
    flex-direction: column;
    width: 100%;
    height: auto;
    border-right: none;
    border-bottom: none;
  }
  .drawer-rail { display: none; }
  .drawer-panel {
    position: fixed;
    left: 0; right: 0; top: auto;
    bottom: calc(52px + env(safe-area-inset-bottom, 0px));
    width: 100%;
    height: min(62vh, 480px);
    max-height: 62dvh;
    z-index: 90;
    background: var(--bg-card, #1c1c1c);
    border-left: none;
    border-top: 2px solid var(--border-color, #333);
    border-radius: var(--border-radius-lg) var(--border-radius-lg) 0 0;
    box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.55);
  }
  .drawer-panel, .drawer-panel--powers { width: 100%; }
  .drawer-close { width: 40px; height: 40px; }
  .drawer-head { height: 44px; }
}
.drawer-empty { font-size: var(--text-sm); color: var(--text-muted, #a2a2a0); padding: 8px 2px; }
.drawer-note { font-size: var(--text-2xs); color: var(--text-muted, #a2a2a0); margin: 10px 2px 0; }

/* A heading inside a tab ("Acquired this campaign"). The Powers tab and its card styles are gone (06nbmB45): the
   character's powers are the Powers panel (vtt/PowerBar.vue), whose dailies read the --power-daily token. */
.pg-label {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; margin-bottom: 4px; color: var(--text-secondary, #cbcbc9);
}

/* Skills */
.skill-row {
  display: flex; justify-content: space-between; align-items: center;
  width: 100%; padding: 5px 8px;
  background: none; border: none; border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #cbcbc9); font-size: var(--text-sm); cursor: default;
}
.skill-row--head {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--text-muted, #a2a2a0); font-weight: 700;
}
.skill-row--rollable { cursor: pointer; }
.skill-row--rollable:hover { background: var(--bg-hover, #2a2a2a); }
.skill-row--trained { color: var(--text-primary, #e8e6e1); font-weight: 600; }
.skill-row--trained .skill-bonus { color: var(--accent, #c4a35a); }
.skill-ab { font-style: normal; font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); }
.skill-bonus { font-weight: 700; }

/* Gear */
.gear-row {
  display: flex; justify-content: space-between; align-items: center;
  padding: 6px 8px; border-bottom: 1px solid var(--border-subtle, #242424);
  font-size: var(--text-sm);
}
.gear-name { color: var(--text-primary, #e8e6e1); }
.gear-name--link {
  background: none; border: none; padding: 0; font: inherit; text-align: left;
  cursor: pointer;
}
.gear-name--link:hover { color: var(--accent-gold, #c4a35a); text-decoration: underline; }
.gear-slot {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--accent, #c4a35a); border: 1px solid var(--accent, #c4a35a);
  border-radius: var(--border-radius-sm); padding: 1px 5px;
}
/* 0.8.314: the table's own hands, above the sheet's list. */
.gear-row--hands .gear-slot { text-transform: none; letter-spacing: 0; font-size: var(--text-2xs); }
.gear-row--mismatch .gear-slot { color: var(--accent-amber); border-color: var(--accent-amber); }
.gear-hands-note { padding-top: 2px; padding-bottom: 6px; color: var(--accent-amber); }
.gear-hands { display: flex; gap: 2px; }
.gear-use-btn {
  margin-left: 6px; padding: 1px 8px; font-size: var(--text-2xs); border-radius: var(--border-radius-sm); cursor: pointer;
  background: transparent; color: var(--accent-gold, #c4a35a); border: 1px solid var(--accent-gold, #c4a35a);
}
.gear-use-btn:hover { background: rgba(196, 163, 90, 0.15); }
.gear-use-btn.used { color: var(--text-muted, #8b90a0); border-color: var(--border-color, #444); }
.gear-retype-btn.on { background: rgba(196, 163, 90, 0.22); }
.gear-hand-btn {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.03em;
  padding: 1px 5px; border-radius: var(--border-radius-sm); cursor: pointer;
  background: none; color: var(--text-muted, #888);
  border: 1px solid var(--border-color, #3a3a44);
}
.gear-hand-btn.on {
  color: var(--accent, #c4a35a); border-color: var(--accent, #c4a35a);
}
.gear-hand-btn:hover { color: var(--text-primary, #eee); }

/* Stats */
.stat-section { margin-bottom: 14px; }
.stat-label {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; margin-bottom: 6px; color: var(--text-secondary, #cbcbc9);
}
.ability-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.ability-cell {
  display: flex; flex-direction: column; align-items: center;
  padding: 6px 2px; border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
}
.ability-name { font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); text-transform: uppercase; }
.ability-score { font-size: var(--text-lg); font-weight: 700; color: var(--text-primary, #e8e6e1); }
.ability-mod { font-size: var(--text-2xs); color: var(--accent, #c4a35a); font-weight: 600; }
.def-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
.def-cell {
  display: flex; flex-direction: column; align-items: center;
  padding: 6px 2px; border: 1px solid var(--border-color, #2e2e2e); border-radius: var(--border-radius);
  font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0);
}
.def-cell b { font-size: var(--text-lg); color: var(--text-primary, #e8e6e1); }
/* 0.8.365 (8wBCayud): an effect changes this number now (the line under the grid says what). */
.def-cell--now { border-color: var(--accent-gold, #c9a227); }
.def-cell--now b { color: var(--accent-gold, #c9a227); }
.vital-row {
  display: flex; justify-content: space-between; padding: 4px 2px;
  font-size: var(--text-sm); color: var(--text-secondary, #cbcbc9);
}
.vital-row b { color: var(--text-primary, #e8e6e1); }
/* 0.8.345: surges by hand, and the seat's character picker. */
.vital-row--surges { gap: 8px; }
.vital-adjust { display: inline-flex; gap: 4px; margin-left: auto; }
.vital-adjust button {
  min-width: 26px; height: 24px; padding: 0 6px; border-radius: var(--border-radius); cursor: pointer; font-weight: 700;
  border: 1px solid var(--border-color, #444); background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #bbb);
}
.vital-adjust button:hover:not(:disabled) { background: var(--bg-active, #333); color: var(--text-primary, #e8e6e1); }
.vital-adjust button:disabled { opacity: 0.35; cursor: not-allowed; }
.drawer-pick { display: flex; align-items: center; gap: 8px; padding: 6px 8px; font-size: var(--text-xs); color: var(--text-muted, #999); border-bottom: 1px solid var(--border-color, #333); }
.drawer-pick select {
  flex: 1; min-width: 0; background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius); padding: 4px 6px; font-size: var(--text-sm);
}
</style>
