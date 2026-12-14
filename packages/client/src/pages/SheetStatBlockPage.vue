<script setup lang="ts">
/**
 * SB1 (4e Discord): "a styled stat block for a character using the builder, or something for easy to read
 * at a glance blocks for Companions" — the loaded character in the Monster Manual's shape, and the delve's
 * companion characters at any level, on one printable page.
 */
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { useSheetData } from '../composables/useSheetData.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useAuthStore } from '../stores/auth.js';
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { useStatBlockPowers } from '../composables/useStatBlockPowers.js';
import { usePrintRunningHead } from '../composables/usePrintRunningHead.js';
import CharacterStatBlock, { type CharacterStatBlockData, type StatBlockPower } from '../components/sheet/CharacterStatBlock.vue';
import MonsterStatBlock from '../components/monster/MonsterStatBlock.vue';
import { COMPANIONS } from '../proving/companions.js';
import { beastCompanionFrom } from '../proving/heroSetup.js';
import { statBlockText, traitDetailFrom } from '../utils/mm3Block.js';
import { useToast } from '../composables/useToast.js';
import { copyText as copyToClipboard } from '../utils/clipboard.js';

const sheet = useSheetData();
const store = useBuilderV3Store();
const auth = useAuthStore();
const cards = useSheetPowerCards({ manualLoad: true });
const toast = useToast();
const ready = ref(false);
const loadError = ref<string | null>(null);
// 0.8.313: the block's Traits carry their rules text — the compendium's Short Description (else the
// first sentence of the description) for every racial trait, class feature, path and destiny feature on the
// sheet, from the same batch endpoint the delve seat reads.
const traitText = ref<Map<string, string>>(new Map());
const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
async function loadTraitText(): Promise<void> {
  const ids = [...new Set([sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value]
    .flatMap(s => s?.items ?? []).map(i => i.id).filter((id): id is string => !!id && /^ID_/.test(id)))];
  if (!ids.length) return;
  const res = await fetch(`${API_BASE}/api/builder/entry-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
  if (!res.ok) throw new Error(`entry-details ${res.status}`);
  const data = await res.json() as { entries: Array<{ id: string; internalId: string | null; fields: Record<string, string>; description: string }> };
  const map = new Map<string, string>();
  for (const e of data.entries ?? []) {
    const text = traitDetailFrom(e.fields, e.description);
    if (text && e.internalId) map.set(e.internalId, text);
  }
  traitText.value = map;
}

onMounted(async () => {
  try { await cards.loadPowerDetails(); } catch (e) { loadError.value = String(e); }
  try { await loadTraitText(); } catch { /* names alone, as before */ }
  ready.value = true;
});

// 0.8.313: how the page lays the block out — one column like the book, or two for a long sheet on one landscape
// page; a smaller type; the footer's Feats line. Remembered per browser.
const columns = ref<1 | 2>(1);
const compact = ref(false);
const showFeats = ref(true);
try {
  const saved = JSON.parse(localStorage.getItem('heroic4e_mm3_layout') ?? '{}') as { columns?: number; compact?: boolean; showFeats?: boolean };
  if (saved.columns === 2) columns.value = 2;
  if (saved.compact) compact.value = true;
  if (saved.showFeats === false) showFeats.value = false;
} catch { /* defaults */ }
watch([columns, compact, showFeats], ([c, d, f]) => {
  try { localStorage.setItem('heroic4e_mm3_layout', JSON.stringify({ columns: c, compact: d, showFeats: f })); } catch { /* ignore */ }
});

// 0.8.314: "It might be easier to give the player edit options to change what the output says or to
// eliminate choices from the sheet." Customize mode turns every trait and power into a show/hide box with an
// editable text field; the edits live on the character document (`statBlockOverrides`), so the printed page,
// the plain-text copy and the next session all agree. Nothing here touches the character's rules.
const customize = ref(false);
const overrides = computed(() => store.statBlockOverrides);
const dirty = ref(false);
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** Someone else's character opened read-only takes edits for THIS visit and writes nothing — the store's own
 *  write paths are inert in that mode (SheetPage.vue does the same check). */
const canSave = () => auth.isSignedIn && !!store.charId && !store.viewingReadOnly;
function flushSave(): void {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!canSave()) { dirty.value = false; return; }
  void store.save().then(() => { dirty.value = false; }).catch(() => {
    dirty.value = false;
    toast.error('Could not save the stat block edits — they are still on the page.');
  });
}
function queueSave(): void {
  // `dirty` drives the "saving…" note, so it is only true when a save is actually coming. Signed out, or on
  // a character with no cloud document, the edits live for this visit and nothing is pending.
  if (!canSave()) { dirty.value = false; return; }
  dirty.value = true;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 1200);
}
// Leaving the page mid-debounce used to throw the edit away; flush it instead.
onUnmounted(() => { if (saveTimer) flushSave(); });

function onSetShown(key: string, shown: boolean, autoDropped: boolean): void {
  const o = overrides.value;
  const hidden = new Set(o.hidden); const shownSet = new Set(o.shown);
  if (shown) { hidden.delete(key); if (autoDropped) shownSet.add(key); }
  else { shownSet.delete(key); if (!autoDropped) hidden.add(key); }
  store.statBlockOverrides = { hidden: [...hidden], shown: [...shownSet], text: { ...o.text } };
  queueSave();
}
function onSetText(key: string, text: string | null): void {
  const o = overrides.value;
  const next = { ...o.text };
  // Never store `undefined` — Firestore rejects it; an empty edit drops the key and the generated text returns.
  if (text == null) delete next[key]; else next[key] = text;
  store.statBlockOverrides = { hidden: [...o.hidden], shown: [...o.shown], text: next };
  queueSave();
}
function resetOverrides(): void {
  store.statBlockOverrides = { hidden: [], shown: [], text: {} };
  queueSave();
  toast.success('Stat block back to what the sheet generates.');
}

/** The block as plain text on the clipboard — for a Roll20 note, a Discord message, a text file. */
async function copyText(): Promise<void> {
  if (!block.value) return;
  const text = statBlockText(block.value, { feats: showFeats.value });
  await copyToClipboard(text, { success: 'Stat block copied as text.', failure: 'Copy failed — tap the page and try again, or select the block and copy it by hand.' });
}

// The powers with their cards, usage words and basic-attack circles — shared with the custom print sheet.
const statBlockPowers = useStatBlockPowers(sheet, cards, ready);

const block = computed((): CharacterStatBlockData | null => {
  const id = sheet.identity.value;
  if (!id.race && !id.class) return null;
  const c = sheet.combat.value;
  const powers: StatBlockPower[] = statBlockPowers.value;
  const sections = [sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value]
    .filter((s): s is NonNullable<typeof s> => !!s)
    .map(s => ({ label: s.label, items: s.items.map(i => { const detail = i.detail ?? (i.id ? traitText.value.get(i.id) : undefined); return { name: i.name, ...(detail ? { detail } : {}) }; }) }));
  // The book's senses column: the racial vision traits by name (Low-light Vision, Darkvision).
  const senses = sheet.racialTraits.value.items.map(i => i.name).filter(n => /vision\b/i.test(n));
  return {
    name: id.name, level: id.level, tier: id.tier, race: id.race, className: id.class, size: id.size ?? null,
    theme: id.theme, paragonPath: id.paragonPath, epicDestiny: id.epicDestiny, alignment: id.alignment,
    languages: id.languages ?? [],
    hp: c.hp, bloodied: c.bloodied, surges: c.surges, surgeValue: c.surgeValue, powerPoints: c.powerPoints,
    ac: c.ac, fort: c.fort, ref: c.ref, will: c.will, speed: c.speed, initiativeStr: c.initiativeStr,
    passivePerception: sheet.passivePerception.value, passiveInsight: sheet.passiveInsight.value,
    resistances: sheet.resistances.value.map(r => ({ type: r.type, value: r.value, kind: r.kind })),
    abilities: sheet.abilities.value.map(a => ({ name: a.name, total: a.total, modStr: a.modStr })),
    skills: sheet.skills.value.map(s => ({ name: s.name, totalStr: s.totalStr, trained: s.trained })),
    traits: sections,
    feats: sheet.feats.value.items.map(f => ({ name: f.name })),
    equipment: sheet.equipment.value.map(e => ({ name: e.name, slot: e.slot })),
    powers,
    senses,
    // Every character starts an encounter with one action point (PHB 259); milestones add more at the table.
    actionPoints: 1,
    overrides: { hidden: [...overrides.value.hidden], shown: [...overrides.value.shown], text: { ...overrides.value.text } },
    // "No Bull Rush or Grab unless the character has spent resources on them via feats or items." What
    // the character SPENT something on, as a list of NAMES. Feature TEXT is deliberately not in here: half the
    // compendium says "you make a melee basic attack against it", and matching on that printed a second melee
    // basic line for most martial classes and re-enabled Bull Rush for everyone.
    investment: [
      ...sheet.feats.value.items.map(f => f.name),
      ...sheet.equipment.value.map(e => e.name),
      ...sections.flatMap(s => s.items.map(i => i.name)),
    ],
  };
});

// 0.8.317: a long block runs to a second and third page — each one carried the character's name at the top and
// "Page N of M" at the foot where the browser draws page-margin boxes (Chrome, Edge). 0.8.351 (P-PRINT2): the block's
// own name band now repeats at the top of every page it runs onto (a table header group, CharacterStatBlock.vue) in
// Chrome and in Firefox, so the margin's copy of the name went (it printed the name twice in Chrome); the page
// counter stays — 0.8.353 (P-PRINT3): at the top right, beside the band (utils/printRunningHead).
usePrintRunningHead(() => null);

// SB1: the character's OWN beast or animal companion — the card the builder's Companion pick grants
// ("Companion: Wolf" — Defenses, Hit Points, Statistics, the six abilities) — printed as its own block, the
// same reading the delve seats it from (`beastCompanionFrom`). Nothing is invented: the card names the attack
// bonus instead of printing it, so the attack prints as the card's own words.
const ABILITY_NAMES = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'] as const;
const mod = (v: number) => Math.floor((v - 10) / 2);
const fmt = (v: number) => (v >= 0 ? `+${v}` : `${v}`);
const beastBlocks = computed((): CharacterStatBlockData[] => {
  if (!ready.value) return [];
  const level = sheet.identity.value.level || 1;
  const half = Math.floor(level / 2);
  const out: CharacterStatBlockData[] = [];
  for (const p of sheet.powers.value) {
    const fields = cards.powerDetailMap.value.get(p.id)?.fields;
    if (!fields) continue;
    const beast = beastCompanionFrom(fields, p.name, { id: 'sheet', controller: 'host', pos: { x: 0, y: 0, elev: 0 } }, level);
    if (!beast) continue;
    const st = beast.setup;
    const ab = st.abilities ?? { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 };
    const abilities = ABILITY_NAMES.map(n => { const k = n.slice(0, 3).toLowerCase() as keyof typeof ab; return { name: n, total: ab[k], modStr: fmt(mod(ab[k])) }; });
    const trainedNames = (fields['Trained Skills'] ?? '').split(/,\s*/).map(x => x.trim()).filter(Boolean);
    const surge = /(\d+)\s*\((\d+)\s*surges?/i.exec(fields['Healing Surge Value'] ?? '');
    const stats = fields['Statistics'] ?? '';
    const traits: CharacterStatBlockData['traits'] = [{
      label: 'Beast',
      items: [
        ...(fields['Attack'] ? [{ name: fields['Display'] || 'Beast Basic Attack', detail: [fields['Attack'] ? `Attack: ${fields['Attack']}` : '', fields['Target'] ? `Target: ${fields['Target']}` : '', fields['Hit'] ? `Hit: ${fields['Hit']}` : ''].filter(Boolean).join(' · ') }] : []),
        ...(fields['Special'] ? [{ name: 'Special', detail: fields['Special'] }] : []),
      ],
    }];
    out.push({
      name: st.name, level, tier: level >= 21 ? 'epic' : level >= 11 ? 'paragon' : 'heroic', race: null, className: `${sheet.identity.value.name}'s ${fields['Companion']?.replace(/\s+\d+(?:st|nd|rd|th)\s+level$/i, '') ?? 'companion'}`,
      size: st.size ?? null, languages: [],
      typeLine: stats.split(/,\s*Speed/i)[0] || `${st.size ?? 'medium'} natural beast`,
      kindLine: "beast companion · acts on its owner's turn",
      hp: st.maxHp, bloodied: Math.floor(st.maxHp / 2), surges: surge ? Number(surge[2]) : 0, surgeValue: surge ? Number(surge[1]) : Math.floor(st.maxHp / 4),
      ac: st.defenses.ac, fort: st.defenses.fort, ref: st.defenses.ref, will: st.defenses.will,
      speed: st.speed, initiativeStr: fmt(mod(ab.dex) + half),
      passivePerception: 10 + mod(ab.wis) + half + (trainedNames.includes('Perception') ? 5 : 0),
      passiveInsight: 10 + mod(ab.wis) + half + (trainedNames.includes('Insight') ? 5 : 0),
      resistances: [], abilities,
      skills: trainedNames.map(n => ({ name: n, totalStr: '(trained)', trained: true })),
      traits, feats: [], equipment: [], powers: [],
    });
  }
  return out;
});

// Companions: the delve's hired companion characters, built at a level of your choosing (the character's by
// default) — the same blocks the delve seats them with.
const showCompanions = ref(true);
const companionLevel = ref<number>(Math.max(1, Math.min(30, sheet.identity.value.level || 1)));
const companionBlocks = computed(() => COMPANIONS.map(def => ({ key: def.key, blurb: def.blurb, monster: def.build(Math.max(1, Math.min(30, companionLevel.value || 1))) })));

// (0.8.317): the browser takes seconds to lay the page out for the print dialog, and the button sat
// there looking unpressed. Say so at once, let that paint land, then open the dialog; window.print() blocks
// until the dialog closes (Chrome, Firefox) — afterprint and a timeout cover the browsers where it does not.
const printing = ref(false);
function print() {
  if (printing.value) return;
  printing.value = true;
  const done = () => { printing.value = false; window.removeEventListener('afterprint', done); };
  window.addEventListener('afterprint', done);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    try { window.print(); } finally { setTimeout(done, 1500); }
  }));
}
</script>

<template>
  <div class="print-controls">
    <router-link to="/sheet" class="back-link">Back to Sheet</router-link>
    <router-link to="/sheet/print" class="back-link">Full sheet</router-link>
    <router-link to="/sheet/custom" class="back-link" title="Your own layout: the numbers across the top, then the sections you pick, in your order, at the detail you choose">Custom sheet</router-link>
    <button class="print-btn" :disabled="printing" :aria-busy="printing" @click="print">{{ printing ? 'Preparing…' : 'Print / Save PDF' }}</button>
    <button class="print-btn print-btn--alt" title="Copies the block as plain text — for a Roll20 note, a Discord message or a text file" @click="copyText">Copy as text</button>
    <span class="ctl ctl--group" title="The Monster Manual 3 shape: name band, the two-column stat table, then Traits and the action bands with one line per power">
      <label class="ctl"><input v-model="compact" type="checkbox"> Compact type</label>
      <label class="ctl"><input v-model="columns" type="checkbox" :true-value="2" :false-value="1"> Two columns</label>
      <label class="ctl"><input v-model="showFeats" type="checkbox"> Feats line</label>
    </span>
    <span class="ctl ctl--group">
      <label class="ctl" title="Switch lines off, put back a line the MM3 filter left out, or reword a trait, Hit or Effect. The edits are saved with the character and the printed page and the text copy both use them."><input v-model="customize" type="checkbox"> Customize</label>
      <button v-if="customize" class="print-btn print-btn--alt" title="Throw away the edits and print what the sheet generates" @click="resetOverrides">Reset</button>
      <span v-if="customize && dirty" class="ctl">saving…</span>
    </span>
    <label class="ctl" title="The four companion characters the Proving Grounds delves seat beside you — templates for a table's NPC companions"><input v-model="showCompanions" type="checkbox"> Delve companion characters</label>
    <label v-if="showCompanions" class="ctl">at level <input v-model.number="companionLevel" type="number" min="1" max="30" class="lvl"></label>
  </div>

  <div v-if="!block" class="empty">Load a character in the builder first — the stat block reads the sheet.</div>
  <div v-else class="page" :class="{ 'page--wide': columns === 2 }">
    <p v-if="loadError" class="warn">Power details did not load ({{ loadError }}); the cards show the book text.</p>
    <div class="col">
      <p v-if="customize" class="warn">Customize: untick a line to leave it off the block, or reword a trait, Hit or Effect. Greyed lines are the ones the MM3 filter left out because the number, the power or the choice is already somewhere else — tick one to print it anyway. None of this changes the character.</p>
      <CharacterStatBlock :data="block" :compact="compact" :columns="columns" :show-feats="showFeats" :customize="customize" @set-shown="onSetShown" @set-text="onSetText" />
      <CharacterStatBlock v-for="(b, i) in beastBlocks" :key="'beast-' + i" :data="b" :compact="true" />
    </div>
    <div v-if="showCompanions" class="col">
      <div v-for="cb in companionBlocks" :key="cb.key" class="companion">
        <MonsterStatBlock :monster="cb.monster" :compact="true" />
        <p class="blurb">{{ cb.blurb }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.print-controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
.back-link { color: var(--accent-gold); font-size: var(--text-sm); }
.print-btn { background: var(--accent-gold); color: #1a1a1a; border: none; border-radius: var(--border-radius-sm); padding: 6px 12px; font-weight: 600; cursor: pointer; }
.print-btn:disabled { opacity: 0.7; cursor: progress; }
.print-btn--alt { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); border: 1px solid var(--border-primary, #444); }
.ctl { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--text-secondary); }
.ctl--group { gap: 12px; padding-left: 6px; border-left: 1px solid var(--border-primary, #444); }
/* Two columns: the character's block takes the whole width; the companions flow below it. */
.page--wide { grid-template-columns: 1fr; max-width: 1400px; }
.lvl { width: 3.5rem; background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: 2px 4px; }
.empty, .warn { padding: var(--space-4); color: var(--text-secondary); }
.page { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: var(--space-4); padding: 0 var(--space-4) var(--space-6); max-width: 1100px; }
.col { display: flex; flex-direction: column; gap: var(--space-4); }
.companion { break-inside: avoid; }
.blurb { font-size: var(--text-xs); color: var(--text-muted); margin: 4px 0 0; }
@media print {
  .print-controls { display: none; }
  .page { display: block; max-width: none; padding: 0; }
  .col { display: block; }
  .col > * { margin-bottom: 14px; }
  .blurb { color: #555; }
}
</style>
