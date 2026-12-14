<script setup lang="ts">
/**
 * The custom print sheet (0.8.317, 4e Discord #feature-ideas): the offline Character Builder's customizable
 * printout. "Put stat info across the top and list powers, feats, traits in a separate thing below those. Also
 * edit how much info is displayed, showing basic attack stats as a one-line thing, showing specified equipment
 * to show multiple weapons and each bonus." A band of numbers across the top, then the sections the player
 * picks — basic attacks, powers, skills, feats, traits and class features, equipment — in their order, each at
 * the detail they choose (names only, one line each, full text). The layout is remembered per character in this
 * browser. The WORDS come from utils/customSheet.ts and utils/mm3Block.ts; this page loads the sheet and lays
 * them out.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { keepParentheticals as kp } from '../utils/keepParentheticals.js';
import { useSheetData } from '../composables/useSheetData.js';
import HomebrewRuleNotes from '../components/sheet/HomebrewRuleNotes.vue';
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { useStatBlockPowers } from '../composables/useStatBlockPowers.js';
import { usePowerMath } from '../composables/usePowerMath.js';
import { useWeaponRows, type BasicPowerArg } from '../composables/useWeaponRows.js';
import { weaponFlagsFromTexts } from '../utils/weaponRangeFlags.js';
import { usePrintRunningHead } from '../composables/usePrintRunningHead.js';
import { siteLabel, siteName } from '../site.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useToast } from '../composables/useToast.js';
import { baseEntryId } from '../utils/entryId.js';
import { itemPowerField } from '../utils/itemFields.js';
import { slotWord, weaponItemOf } from '../utils/weaponRows.js';
import { basicOf, powerLines, type Mm3Context, type StatBlockPower } from '../utils/mm3Block.js';
import { needsExplicitPrintColumns, splitIndex, textLines } from '../utils/mm3Columns.js';
import {
  DEFAULT_SETTINGS_KEY, DETAIL_LABELS, DETAIL_LEVELS, SECTION_LABELS, STAT_KEYS, STAT_LABELS,
  adoptLayout, basicAttackLine, biographyBlocks, entryText, isGenericBasic, moveSection, numbersFromCard, oneLine, powerGroups, powerHead,
  powerSummary, readSettings, settingsKey, toggleWeapon, tracksUse, trainedSkillsLine, updateSection,
  visibleWeapons, weaponLine,
  type CustomSheetSettings, type DetailLevel, type SettingsSource, type SheetSectionKey, type StatKey,
} from '../utils/customSheet.js';

const sheet = useSheetData();
const store = useBuilderV3Store();
const cards = useSheetPowerCards({ manualLoad: true });
const powerMath = usePowerMath();
const toast = useToast();
const ready = ref(false);
const loadError = ref<string | null>(null);

// ── Entry text (feats, traits, features, item properties) ──────────────────────
// The sheet's own entry-details load covers feats, gear, granted features and racial traits; a class-feature
// OPTION the player chose lives in resolvedChoices, not grantedIds, so it is fetched here with anything else
// still missing (the MM3 page reads the same endpoint the same way).
const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
type Detail = { fields: Record<string, string>; description: string };
const extraDetails = ref(new Map<string, Detail>());
function detailOf(id: string | null | undefined): Detail | null {
  if (!id) return null;
  const m = cards.entryDetailMap.value;
  return m.get(id) ?? m.get(baseEntryId(id)) ?? extraDetails.value.get(id) ?? null;
}
async function loadExtraDetails(): Promise<void> {
  const ids = [...new Set([sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value, sheet.feats.value]
    .flatMap(s => s?.items ?? []).map(i => i.id)
    .filter((id): id is string => !!id && /^ID_/.test(id) && !detailOf(id)))];
  if (!ids.length) return;
  const res = await fetch(`${API_BASE}/api/builder/entry-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
  if (!res.ok) throw new Error(`entry-details ${res.status}`);
  const data = await res.json() as { entries?: Array<{ id: string; internalId: string | null; fields: Record<string, string>; description: string }> };
  const map = new Map<string, Detail>();
  for (const e of data.entries ?? []) {
    const d = { fields: e.fields ?? {}, description: e.description ?? '' };
    map.set(e.id, d);
    if (e.internalId) map.set(e.internalId, d);
  }
  extraDetails.value = map;
}

onMounted(async () => {
  try { await cards.loadPowerDetails(); } catch (e) { loadError.value = String(e); }
  try { await cards.loadEntryDetails(); } catch { /* names alone */ }
  try { await loadExtraDetails(); } catch { /* names alone */ }
  ready.value = true;
});

// ── The layout, remembered per character ───────────────────────────────────────
const storage = (): Storage | null => { try { return window.localStorage; } catch { return null; } };
const charKey = computed(() => settingsKey(store.charId, store.draftId));
/** The layout for this key — a layout made before the character's first save comes along with it (by its draft id,
 *  never by its name: adoptLayout). */
function layoutFor(key: string) {
  adoptLayout(storage(), { charId: store.charId, draftId: store.draftId, name: store.characterName });
  return readSettings(storage(), key);
}
const initial = layoutFor(charKey.value);
const settings = ref<CustomSheetSettings>(initial.settings);
const source = ref<SettingsSource>(initial.source);
watch(charKey, (key) => { const r = layoutFor(key); settings.value = r.settings; source.value = r.source; });
function commit(next: CustomSheetSettings): void {
  settings.value = next;
  try { storage()?.setItem(charKey.value, JSON.stringify(next)); source.value = 'character'; } catch { /* this visit only */ }
}
const sourceNote = computed(() => (source.value === 'character'
  ? 'Layout saved for this character in this browser.'
  : source.value === 'default' ? 'Using your default layout — change anything to keep a layout for this character.'
    : 'The standard layout — change anything and it is kept for this character in this browser.'));
function saveAsDefault(): void {
  try {
    storage()?.setItem(DEFAULT_SETTINGS_KEY, JSON.stringify({ ...settings.value, hiddenWeapons: [] }));
    toast.success('Saved as your default layout — characters without their own layout start from it.');
  } catch { toast.error('This browser would not store the layout.'); }
}
function resetLayout(): void {
  try { storage()?.removeItem(charKey.value); } catch { /* nothing stored */ }
  const r = readSettings(storage(), charKey.value);
  settings.value = r.settings; source.value = r.source;
  toast.success(r.source === 'default' ? 'Back to your default layout.' : 'Back to the standard layout.');
}
const detailOfSection = (key: SheetSectionKey): DetailLevel => settings.value.sections.find(s => s.key === key)?.detail ?? 'summary';
const onShown = (key: SheetSectionKey, ev: Event) => commit(updateSection(settings.value, key, { shown: (ev.target as HTMLInputElement).checked }));
const onDetail = (key: SheetSectionKey, ev: Event) => commit(updateSection(settings.value, key, { detail: (ev.target as HTMLSelectElement).value as DetailLevel }));
const onMove = (key: SheetSectionKey, dir: -1 | 1) => commit(moveSection(settings.value, key, dir));
const onStat = (key: StatKey, ev: Event) => commit({ ...settings.value, stats: { ...settings.value.stats, [key]: (ev.target as HTMLInputElement).checked } });
const onWeapon = (key: string, ev: Event) => commit(toggleWeapon(settings.value, key, (ev.target as HTMLInputElement).checked));
const onColumns = (ev: Event) => commit({ ...settings.value, columns: (ev.target as HTMLInputElement).checked ? 2 : 1 });
const onCompact = (ev: Event) => commit({ ...settings.value, compact: (ev.target as HTMLInputElement).checked });

// ── The sheet's numbers ────────────────────────────────────────────────────────
const identity = computed(() => sheet.identity.value);
const combat = computed(() => sheet.combat.value);
const hasCharacter = computed(() => !!(identity.value.race || identity.value.class));
const st = computed(() => settings.value.stats);
const senses = computed(() => sheet.racialTraits.value.items.map(i => i.name).filter(n => /vision\b/i.test(n)));
const resists = computed(() => sheet.resistances.value.filter(r => r.kind === 'resist'));
const vulns = computed(() => sheet.resistances.value.filter(r => r.kind === 'vulnerable'));
const surgeBoxes = computed(() => Math.max(0, Math.min(30, combat.value.surges || 0)));
const identityLine = computed(() => [
  `Level ${identity.value.level}`,
  [identity.value.race, identity.value.class].filter(Boolean).join(' '),
  identity.value.paragonPath, identity.value.epicDestiny,
].filter(Boolean).join(' · '));
// 0.8.353 (P-PRINT3): the name and identity line repeat at the top of every printed page as the sheet's table header
// group (.cps-thead — Chrome and Firefox repeat it), so the page margin carries only "Page N of M" (Chrome and Edge draw
// page-margin boxes); the margin's own copy of the name printed it twice in Chrome.
usePrintRunningHead(() => null);
const subLine = computed(() => [
  identity.value.theme, identity.value.background, identity.value.deity,
  identity.value.alignment ? `Alignment ${identity.value.alignment}` : null,
  identity.value.languages?.length ? `Languages ${identity.value.languages.join(', ')}` : null,
].filter(Boolean).join(' · '));

// ── Powers ─────────────────────────────────────────────────────────────────────
const sbPowers = useStatBlockPowers(sheet, cards, ready);
const mm3Ctx = computed((): Mm3Context => ({
  level: identity.value.level,
  investment: [
    ...sheet.feats.value.items.map(f => f.name),
    ...sheet.equipment.value.map(e => e.name),
    ...[sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value].flatMap(s => s?.items.map(i => i.name) ?? []),
  ],
}));
const groups = computed(() => powerGroups(sbPowers.value, mm3Ctx.value));
const linesOf = (p: StatBlockPower) => powerLines(p, mm3Ctx.value);
const summaryOf = (p: StatBlockPower) => powerSummary(p, mm3Ctx.value);

// ── Weapons: every one the character owns, each with its own numbers ────────────
/** The character's Melee/Ranged Basic Attack exactly as the sheet's card hands it to the workup
 *  (useSheetPowerCards.computedLines), so a weapon row and the card compute the same thing. */
const basicPower = (kind: 'melee' | 'ranged'): BasicPowerArg | null => {
  const re = kind === 'melee' ? /^melee basic attack$/i : /^ranged basic attack$/i;
  const p = sheet.powers.value.find(x => re.test(x.name));
  const d = p ? cards.powerDetailMap.value.get(p.id) : undefined;
  if (!p || !d) return null;
  return {
    id: p.id, name: p.name,
    keywords: p.keywords?.length ? p.keywords : (d.keywords ?? []),
    attackType: p.attackType ?? d.fields?.['Attack Type'] ?? null,
    fields: d.fields, className: p.className ?? null, usage: p.usage ?? d.powerUsage ?? null,
  };
};
// 0.8.351 (O-WEAPONS): the build's weapon flags, read from its features' own text (Crossbow Savant's +5/+10 range).
const weaponFlags = computed(() => weaponFlagsFromTexts([sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value, sheet.feats.value]
  .flatMap(s => s?.items ?? []).map(i => detailOf(i.id)?.description ?? '')));
const weapons = useWeaponRows({
  powerMath,
  basicPower,
  itemFields: (id) => detailOf(id)?.fields ?? null,
  weaponFlags: () => weaponFlags.value,
  deps: () => [cards.powerDetailMap.value, cards.entryDetailMap.value, weaponFlags.value.join('|')],
  // 0.8.351 (O-TRAITS): a feature that gives a weapon reach prints on its row.
  grants: () => cards.weaponGrants(),
});
const shownWeapons = computed(() => visibleWeapons(weapons.rows.value, settings.value.hiddenWeapons));

/** "Melee Basic: Longsword +9 vs AC, 1d8+5" — one line per weapon in hand (every weapon, when none is, and then the
 *  card's own unarmed line), then any power the character can use as a basic attack. */
const basicLines = computed((): string[] => {
  const detail = detailOfSection('basics');
  const out: string[] = [];
  const held = (w: { where: string | null; name: string }) => w.where !== null || /unarmed strike/i.test(w.name);
  const inHand = shownWeapons.value.filter(held);
  const attackers = inHand.length ? inHand : shownWeapons.value;
  for (const w of attackers) {
    if (w.melee) out.push(basicAttackLine('melee', w.name, w.melee, detail, [w.reach && w.reach > 1 ? `reach ${w.reach}` : null, w.notes].filter(Boolean).join(' · ') || null));
    if (w.ranged) out.push(basicAttackLine('ranged', w.name, w.ranged, detail, [w.range ? `range ${w.range}` : null, w.notes].filter(Boolean).join(' · ') || null));
  }
  if (!weapons.rows.value.some(held)) {
    // Nothing in hand (an empty hand, or a wand or an orb, which is no weapon): the sheet's own Melee Basic Attack
    // card is an unarmed attack — its numbers if it has them, else its words.
    const mba = sbPowers.value.find(p => /^melee basic attack$/i.test(p.card.name));
    if (mba) out.push(basicAttackLine('melee', 'unarmed', numbersFromCard(mba.card), detail, oneLine(powerSummary(mba, mm3Ctx.value), 120)));
  }
  for (const p of sbPowers.value) {
    if (isGenericBasic(p)) continue;
    const kind = basicOf(p);
    if (!kind) continue;
    out.push(basicAttackLine(kind, p.card.name, numbersFromCard(p.card), detail, detail === 'full' ? summaryOf(p) : oneLine(summaryOf(p), 120)));
  }
  return out;
});

// ── Equipment ──────────────────────────────────────────────────────────────────
const gear = computed(() => {
  // An item with a weapon row lists under Weapons and nowhere else; a stand-in the sheet attacks with (Feral Armor's
  // claws, an Iron Wand as a mace, a staff as a quarterstaff) has a weapon row AND stays in the worn or carried list —
  // it is still armour or an implement. The rows decide (weaponItemOf), not the stored weapon group: an imported
  // weapon often has none, and printed twice.
  const weaponIds = new Set(weapons.rows.value.map(weaponItemOf).filter((id): id is string => !!id));
  const hiddenIds = new Set(weapons.rows.value.filter(w => settings.value.hiddenWeapons.includes(w.key)).map(weaponItemOf).filter((id): id is string => !!id));
  const rest = sheet.equipment.value.filter(e => !weaponIds.has(e.id));
  const named = (e: (typeof rest)[number]) => `${e.name}${(e.quantity ?? 1) > 1 ? ` ×${e.quantity}` : ''}`;
  return {
    worn: rest.filter(e => !!e.slot).map(e => {
      const d = detailOf(e.enchantUuid ?? e.id) ?? detailOf(e.id);
      const power = itemPowerField(d?.fields);
      const property = (d?.fields?.['Property'] ?? '').replace(/\s+/g, ' ').trim();
      return { id: e.id, name: named(e), slot: slotWord(e.slot) ?? '', text: [property ? `Property: ${property}` : '', power ? `${power.label}: ${power.text.replace(/\s+/g, ' ').trim()}` : ''].filter(Boolean).join(' ') };
    }),
    carried: rest.filter(e => !e.slot).map(named),
    allNames: sheet.equipment.value.filter(e => !hiddenIds.has(e.id)).map(named),
  };
});

// ── Feats, traits, skills ──────────────────────────────────────────────────────
const textFor = (detail: DetailLevel, id?: string, fallback?: string): string => {
  const d = detailOf(id);
  return entryText(detail, d?.fields, d?.description) || (detail === 'names' ? '' : fallback ?? '');
};
const featRows = computed(() => {
  const detail = detailOfSection('feats');
  return sheet.feats.value.items.map(f => ({ name: f.name, text: textFor(detail, f.id) }));
});
const traitGroups = computed(() => {
  const detail = detailOfSection('traits');
  return [sheet.racialTraits.value, sheet.classFeatures.value, sheet.paragonPath.value, sheet.epicDestiny.value]
    .filter((s): s is NonNullable<typeof s> => !!s && s.items.length > 0)
    .map(s => ({ label: s.label, items: s.items.map(i => ({ name: i.name, text: textFor(detail, i.id, i.detail) })) }));
});
const skills = computed(() => sheet.skills.value);
const skillBreakdown = (s: (typeof skills.value)[number]): string => [
  `½ level ${s.halfLevel >= 0 ? '+' : ''}${s.halfLevel}`,
  `${s.abilityUsed ?? s.ability} ${s.abilityMod >= 0 ? '+' : ''}${s.abilityMod}`,
  s.trainedBonus ? `trained +${s.trainedBonus}` : '',
  s.racialBonus ? `misc ${s.racialBonus > 0 ? '+' : ''}${s.racialBonus}` : '',
  s.armorPenalty ? `armor ${s.armorPenalty}` : '',
].filter(Boolean).join(' · ');

// ── The sections as print blocks ───────────────────────────────────────────────
// Every section prints as a run of blocks, and a block is ONE entry together with any heading right above it (the
// section title on the first block, a group title on a group's first). Blocks never split across a page or
// column, so an entry is never cut in half and a heading never ends a page on its own. `break-after: avoid` on a
// heading would say the second part — Firefox ignores it (0.8.317, seen in a real Firefox print).
type Body =
  | { kind: 'line'; text: string }
  | { kind: 'entry'; name: string; text: string; extra?: string; sep?: string }
  | { kind: 'power'; p: StatBlockPower; withUsage: boolean }
  | { kind: 'names'; items: Array<{ text: string; box: boolean }> }
  | { kind: 'skills-grid' }
  | { kind: 'skills-table' }
  | { kind: 'note'; text: string };
interface Block { key: string; sub?: string | null; subClass?: string; body: Body }

const sectionBlocks = computed((): Record<SheetSectionKey, Block[]> => {
  // basics — one line per basic attack
  const basics = basicLines.value.map((text, i): Block => ({ key: `b${i}`, body: { kind: 'line', text } }));

  // powers — names only: one block per usage group (its names flow inline); otherwise one block per power
  const pd = detailOfSection('powers');
  const withUsage = (k: string) => k === 'utility' || k === 'other';
  const powers: Block[] = !ready.value
    ? [{ key: 'loading', body: { kind: 'note', text: 'Loading the powers…' } }]
    : pd === 'names'
      ? groups.value.map((g): Block => ({
        key: g.key, sub: g.label, subClass: `cps-u-${g.key}`,
        body: { kind: 'names', items: g.powers.map(p => ({ text: powerHead(p, withUsage(g.key)), box: tracksUse(p) })) },
      }))
      : groups.value.flatMap(g => g.powers.map((p, i): Block => ({
        key: `${g.key}:${p.card.powerId ?? ''}|${p.card.name}`,
        sub: i === 0 ? g.label : null, subClass: `cps-u-${g.key}`,
        body: { kind: 'power', p, withUsage: withUsage(g.key) },
      })));

  // skills — short, so the title and the whole list are one block
  const sd = detailOfSection('skills');
  const skillBody: Body = sd === 'names'
    ? { kind: 'line', text: trainedSkillsLine(skills.value) || 'No trained skills.' }
    : sd === 'summary' ? { kind: 'skills-grid' } : { kind: 'skills-table' };

  // feats — names only: one line; otherwise one block per feat
  const feats: Block[] = !featRows.value.length ? []
    : detailOfSection('feats') === 'names'
      ? [{ key: 'feats', body: { kind: 'line', text: featRows.value.map(f => f.name).join(', ') } }]
      : featRows.value.map((f, i): Block => ({ key: `f${i}`, body: { kind: 'entry', name: f.name, text: f.text } }));

  // traits and features by source — names only: one line per source; otherwise one block per entry
  const traits: Block[] = detailOfSection('traits') === 'names'
    ? traitGroups.value.map((g): Block => ({ key: g.label, body: { kind: 'entry', name: `${g.label}:`, text: g.items.map(t => t.name).join(', '), sep: ' ' } }))
    : traitGroups.value.flatMap(g => g.items.map((t, i): Block => ({ key: `${g.label}:${t.name}:${i}`, sub: i === 0 ? g.label : null, body: { kind: 'entry', name: t.name, text: t.text } })));

  // equipment — each weapon with its own numbers, then what is worn and what is carried
  const ed = detailOfSection('equipment');
  const equipment: Block[] = [];
  if (ed === 'names') {
    if (gear.value.allNames.length) equipment.push({ key: 'names', body: { kind: 'line', text: gear.value.allNames.join(', ') } });
  } else {
    shownWeapons.value.forEach((w, i) => equipment.push({ key: `w:${w.key}`, sub: i === 0 ? 'Weapons' : null, body: { kind: 'line', text: weaponLine(w, ed) } }));
    if (ed === 'summary') {
      if (gear.value.worn.length) equipment.push({ key: 'worn', sub: 'Worn and held', body: { kind: 'line', text: gear.value.worn.map(g => `${g.name} (${g.slot})`).join(', ') } });
    } else {
      gear.value.worn.forEach((g, i) => equipment.push({ key: `g:${g.id}`, sub: i === 0 ? 'Worn and held' : null, body: { kind: 'entry', name: g.name, extra: g.slot, text: g.text } }));
    }
    if (gear.value.carried.length) equipment.push({ key: 'carried', sub: 'Carried', body: { kind: 'line', text: gear.value.carried.join(', ') } });
  }

  // biography (0.8.363, qfGa8GHw) — the facts on one line, then the written blocks at the section's detail
  const biography: Block[] = biographyBlocks(sheet.biography.value, detailOfSection('biography'));

  return { basics, powers, skills: [{ key: 'skills', body: skillBody }], feats, traits, equipment, biography };
});
const visibleSections = computed(() => settings.value.sections.filter(s => s.shown && sectionBlocks.value[s.key].length > 0));

// ── Two columns on paper (0.8.348, P-PRINT) ─────────────────────────────────────
// `.cps--two` was CSS columns, which WebKit (Safari, every iPad and iPhone browser) cannot carry from page to page —
// the fault 0.8.319 fixed on the MM3 block (utils/mm3Columns.ts). Same cure: the blocks, in reading order, are split
// into two column boxes where the columns come out closest in height. On screen, and in the print of a browser that
// carries CSS columns (Chrome, Firefox), the CSS columns flow straight through both boxes as before; where the
// browser can't, the boxes print side by side as floats, which every print engine pages line by line.
type Unit = { key: string; s: (typeof visibleSections.value)[number]; b: Block; bi: number; last: boolean; cont: boolean };
/** Characters on one printed line of half a letter page at the sheet's print size (10.5px sans; compact 9.5px). */
const CPS_PER_LINE = 64;
const CPS_PER_LINE_COMPACT = 72;
function blockLines(u: Unit, per: number): number {
  const b = u.b.body;
  let n = (u.bi === 0 ? 1.4 : 0) + (u.b.sub ? 1.1 : 0);
  switch (b.kind) {
    case 'line': case 'note': n += textLines(b.text, per); break;
    case 'entry': n += textLines(`${b.name} ${b.extra ?? ''} ${b.text}`, per); break;
    case 'names': n += textLines(b.items.map(i => `[] ${i.text}`).join('    '), per); break;
    case 'skills-grid': n += Math.ceil(skills.value.length / 2); break;
    case 'skills-table': n += skills.value.length + 1; break;
    case 'power': {
      const head = powerHead(b.p, b.withUsage);
      if (u.s.detail === 'full') n += textLines(head, per) + linesOf(b.p).reduce((t, l) => t + textLines(`${l.label}: ${l.text}`, per - 3), 0);
      else n += textLines(`${head} — ${u.s.detail === 'summary' ? summaryOf(b.p) ?? '' : ''}`, per);
      break;
    }
  }
  return n + 0.2;
}
const units = computed((): Unit[] => visibleSections.value.flatMap(s => {
  const list = sectionBlocks.value[s.key];
  return list.map((b, bi): Unit => ({ key: `${s.key}:${b.key}`, s, b, bi, last: bi === list.length - 1, cont: false }));
}));
/** The column boxes: one in one-column mode; two in two-column mode, the right one opening with its section's title
 *  again ("(continued)") when the split falls inside a section. */
const columnUnits = computed((): Unit[][] => {
  const all = units.value;
  if (settings.value.columns !== 2) return [all];
  const per = settings.value.compact ? CPS_PER_LINE_COMPACT : CPS_PER_LINE;
  const k = splitIndex(all.map(u => blockLines(u, per)));
  const right = all.slice(k).map((u, i) => (i === 0 && u.bi > 0 ? { ...u, cont: true } : u));
  return [all.slice(0, k), right];
});
/** Decided in the browser after mount (a one-off layout test; see needsExplicitPrintColumns). */
const explicitPrint = ref(false);
onMounted(() => { explicitPrint.value = needsExplicitPrintColumns(); });

// ── Print ──────────────────────────────────────────────────────────────────────
// Same as the MM3 page: say "Preparing…" at once, let that paint, then open the dialog.
const printing = ref(false);
function print(): void {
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
    <router-link to="/sheet/statblock" class="back-link">MM3 stat block</router-link>
    <button class="print-btn" :disabled="printing || !hasCharacter" :aria-busy="printing" @click="print">{{ printing ? 'Preparing…' : 'Print / Save PDF' }}</button>
  </div>

  <div v-if="!hasCharacter" class="cps-empty">Load a character in the builder first — the custom sheet reads the sheet.</div>
  <template v-else>
    <!-- The layout controls (screen only) -->
    <section class="cps-settings" aria-label="Sheet layout">
      <div class="cps-set-block">
        <div class="cps-set-title">Across the top</div>
        <div class="cps-set-wrap">
          <label v-for="k in STAT_KEYS" :key="k" class="cps-ctl"><input type="checkbox" :checked="st[k]" @change="onStat(k, $event)"> {{ STAT_LABELS[k] }}</label>
        </div>
      </div>
      <div class="cps-set-block">
        <div class="cps-set-title">Sections, top to bottom</div>
        <ol class="cps-set-list">
          <li v-for="(s, i) in settings.sections" :key="s.key" class="cps-set-row" :class="{ 'cps-set-row--off': !s.shown }">
            <label class="cps-ctl cps-set-name"><input type="checkbox" :checked="s.shown" @change="onShown(s.key, $event)"> {{ SECTION_LABELS[s.key] }}</label>
            <select class="cps-select" :value="s.detail" :aria-label="`${SECTION_LABELS[s.key]}: how much to print`" :disabled="!s.shown" @change="onDetail(s.key, $event)">
              <option v-for="d in DETAIL_LEVELS" :key="d" :value="d">{{ DETAIL_LABELS[d] }}</option>
            </select>
            <span class="cps-move">
              <button type="button" class="cps-mini" :disabled="i === 0" :aria-label="`Move ${SECTION_LABELS[s.key]} up`" title="Move up" @click="onMove(s.key, -1)">↑</button>
              <button type="button" class="cps-mini" :disabled="i === settings.sections.length - 1" :aria-label="`Move ${SECTION_LABELS[s.key]} down`" title="Move down" @click="onMove(s.key, 1)">↓</button>
            </span>
          </li>
        </ol>
      </div>
      <div v-if="weapons.rows.value.length" class="cps-set-block">
        <div class="cps-set-title">Weapons to print</div>
        <div class="cps-set-wrap">
          <label v-for="w in weapons.rows.value" :key="w.key" class="cps-ctl"><input type="checkbox" :checked="!settings.hiddenWeapons.includes(w.key)" @change="onWeapon(w.key, $event)"> {{ w.name }}<template v-if="w.where"> ({{ w.where }})</template></label>
        </div>
      </div>
      <div class="cps-set-block cps-set-wrap">
        <label class="cps-ctl"><input type="checkbox" :checked="settings.columns === 2" @change="onColumns"> Two columns</label>
        <label class="cps-ctl"><input type="checkbox" :checked="settings.compact" @change="onCompact"> Compact type</label>
        <button type="button" class="print-btn print-btn--alt" title="Characters with no layout of their own start from this one" @click="saveAsDefault">Use as my default</button>
        <button type="button" class="print-btn print-btn--alt" title="Forget this character's layout" @click="resetLayout">Reset</button>
        <span class="cps-note">{{ sourceNote }}</span>
      </div>
      <p v-if="loadError" class="cps-note">Power details did not load ({{ loadError }}); powers print by name.</p>
    </section>

    <!-- The sheet -->
    <article class="cps-sheet" :class="{ 'cps--two': settings.columns === 2, 'cps--split': settings.columns === 2 && explicitPrint, 'cps--compact': settings.compact }">
      <!-- 0.8.353 (P-PRINT3): on paper the name and identity line are the table's header group (repeated on every page
           the sheet runs onto in Chrome and Firefox); the sub line and the rule under it open the body. -->
      <div class="cps-thead">
        <div class="cps-runhead">
          <div class="cps-name">{{ identity.name }}</div>
          <div class="cps-id">{{ identityLine }}</div>
        </div>
      </div>
      <div class="cps-rest">
      <header class="cps-head">
        <div v-if="subLine" class="cps-sub">{{ subLine }}</div>
      </header>

      <!-- The stat band across the top -->
      <div class="cps-band">
        <div v-if="st.defenses" class="cps-stat">
          <div class="cps-k">Defenses</div>
          <div class="cps-cells">
            <span class="cps-cell"><b>{{ combat.ac }}</b><small>AC</small></span>
            <span class="cps-cell"><b>{{ combat.fort }}</b><small>Fort</small></span>
            <span class="cps-cell"><b>{{ combat.ref }}</b><small>Ref</small></span>
            <span class="cps-cell"><b>{{ combat.will }}</b><small>Will</small></span>
          </div>
          <div v-if="resists.length || vulns.length" class="cps-small">
            <template v-if="resists.length">Resist {{ resists.map(r => `${r.value} ${r.type}`).join(', ') }}</template>
            <template v-if="resists.length && vulns.length"> · </template>
            <template v-if="vulns.length">Vulnerable {{ vulns.map(r => `${r.value} ${r.type}`).join(', ') }}</template>
          </div>
        </div>
        <div v-if="st.hp" class="cps-stat">
          <div class="cps-k">Hit points</div>
          <div class="cps-cells">
            <span class="cps-cell"><b>{{ combat.hp }}</b><small>Max HP</small></span>
            <span class="cps-cell"><b>{{ combat.bloodied }}</b><small>Bloodied</small></span>
            <span class="cps-cell"><b>{{ combat.surges }}</b><small>Surges</small></span>
            <span class="cps-cell"><b>{{ combat.surgeValue }}</b><small>Surge value</small></span>
            <span v-if="combat.powerPoints" class="cps-cell"><b>{{ combat.powerPoints }}</b><small>Power pts</small></span>
          </div>
        </div>
        <div v-if="st.speed" class="cps-stat">
          <div class="cps-k">Speed</div>
          <div class="cps-cells"><span class="cps-cell"><b>{{ combat.speed }}</b><small>squares</small></span></div>
        </div>
        <div v-if="st.initiative" class="cps-stat">
          <div class="cps-k">Initiative</div>
          <div class="cps-cells"><span class="cps-cell"><b>{{ combat.initiativeStr }}</b><small>&nbsp;</small></span></div>
        </div>
        <div v-if="st.abilities" class="cps-stat">
          <div class="cps-k">Abilities</div>
          <div class="cps-cells">
            <span v-for="a in sheet.abilities.value" :key="a.key" class="cps-cell"><b>{{ a.total }}</b><small>{{ a.key }} {{ a.modStr }}</small></span>
          </div>
        </div>
        <div v-if="st.senses" class="cps-stat">
          <div class="cps-k">Passive senses</div>
          <div class="cps-cells">
            <span class="cps-cell"><b>{{ sheet.passivePerception.value }}</b><small>Perception</small></span>
            <span class="cps-cell"><b>{{ sheet.passiveInsight.value }}</b><small>Insight</small></span>
          </div>
          <div v-if="senses.length" class="cps-small">{{ senses.join(', ') }}</div>
        </div>
        <div v-if="st.trackers" class="cps-stat cps-stat--wide">
          <div class="cps-k">At the table</div>
          <div class="cps-track">
            <span class="cps-track-item">HP now <span class="cps-write"></span></span>
            <span class="cps-track-item">Temp HP <span class="cps-write cps-write--sm"></span></span>
            <span class="cps-track-item">Surges used <span class="cps-boxes"><span v-for="n in surgeBoxes" :key="n" class="cps-box"></span></span></span>
            <span class="cps-track-item">Action point <span class="cps-box"></span></span>
            <span class="cps-track-item">Second wind <span class="cps-box"></span></span>
            <span class="cps-track-item">Death saves <span class="cps-boxes"><span class="cps-box"></span><span class="cps-box"></span><span class="cps-box"></span></span></span>
          </div>
        </div>
      </div>

      <!-- The sections, in the player's order. Each block is one entry with the heading(s) right above it, and a
           block never splits across a page or column (see sectionBlocks). -->
      <!-- 0.8.348: in column boxes (one, or two in two-column mode — see columnUnits); a section's last block carries
           the gap under it, and a section cut between the boxes names itself again at the top of the right one. -->
      <div class="cps-sections">
        <div v-for="(col, ci) in columnUnits" :key="ci" class="cps-colbox">
          <div v-for="u in col" :key="u.key" class="cps-keep" :class="{ 'cps-keep--end': u.last }">
            <template v-for="b in [u.b]" :key="b.key"><template v-for="s in [u.s]" :key="s.key">
            <h2 v-if="u.bi === 0" class="cps-title">{{ SECTION_LABELS[s.key] }}</h2>
            <h2 v-else-if="u.cont" class="cps-title cps-title--cont">{{ SECTION_LABELS[s.key] }} (continued)</h2>
            <h3 v-if="b.sub" class="cps-subtitle" :class="b.subClass">{{ b.sub }}</h3>

            <div v-if="b.body.kind === 'line'" class="cps-line">{{ kp(b.body.text) }}</div>

            <div v-else-if="b.body.kind === 'entry'" class="cps-entry"><b>{{ b.body.name }}</b><template v-if="b.body.extra"> ({{ b.body.extra }})</template><template v-if="b.body.text">{{ b.body.sep ?? ' — ' }}{{ kp(b.body.text) }}</template></div>

            <div v-else-if="b.body.kind === 'power'" class="cps-power">
              <div class="cps-power-head"><span class="cps-box" :class="{ 'cps-box--none': !tracksUse(b.body.p) }" aria-hidden="true"></span><b class="cps-power-name">{{ powerHead(b.body.p, b.body.withUsage) }}</b><span v-if="s.detail === 'full' && b.body.p.card.keywords?.length" class="cps-kw"> ({{ b.body.p.card.keywords.join(', ') }})</span><template v-if="s.detail === 'summary' && summaryOf(b.body.p)"><span class="cps-dash"> — </span><span class="cps-summary">{{ kp(summaryOf(b.body.p)) }}</span></template></div>
              <template v-if="s.detail === 'full'">
                <div v-for="(line, li) in linesOf(b.body.p)" :key="li" class="cps-power-line"><i>{{ line.label }}:</i> {{ kp(line.text) }}</div>
              </template>
            </div>

            <div v-else-if="b.body.kind === 'names'" class="cps-names">
              <span v-for="(n, ni) in b.body.items" :key="ni" class="cps-name-item"><span v-if="n.box" class="cps-box" aria-hidden="true"></span>{{ n.text }}</span>
            </div>

            <div v-else-if="b.body.kind === 'skills-grid'" class="cps-skill-grid">
              <span v-for="k in skills" :key="k.name" class="cps-skill" :class="{ 'cps-skill--trained': k.trained }">{{ k.name }} <b>{{ k.totalStr }}</b></span>
            </div>

            <table v-else-if="b.body.kind === 'skills-table'" class="cps-skill-table">
              <thead><tr><th>Skill</th><th>Total</th><th>Trained</th><th>Made of</th></tr></thead>
              <tbody>
                <tr v-for="k in skills" :key="k.name" :class="{ 'cps-skill--trained': k.trained }">
                  <td>{{ k.name }}</td><td class="cps-num">{{ k.totalStr }}</td><td class="cps-num">{{ k.trained ? '●' : '' }}</td><td class="cps-muted">{{ skillBreakdown(k) }}</td>
                </tr>
              </tbody>
            </table>

            <p v-else-if="b.body.kind === 'note'" class="cps-note">{{ b.body.text }}</p>
            </template></template>
          </div>
        </div>
      </div>
      <!-- 0.8.351 (B-HBW2): homebrew rules the builder does not apply by itself — always printed when there are any
           (not a section the layout controls can hide: a rule left off the paper would be silently ignored). -->
      <HomebrewRuleNotes variant="print" :notes="sheet.homebrewRuleNotes.value" :refresh="sheet.homebrewRefreshNotes.value" />
      <footer class="cps-foot">{{ siteName() }} · {{ siteLabel() }}</footer>
      </div>
    </article>
  </template>
</template>

<style scoped>
.print-controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
.back-link { color: var(--accent-gold); font-size: var(--text-sm); }
.print-btn { background: var(--accent-gold); color: #1a1a1a; border: none; border-radius: var(--border-radius-sm); padding: 6px 12px; font-weight: 600; cursor: pointer; }
.print-btn:disabled { opacity: 0.7; cursor: progress; }
.print-btn--alt { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); border: 1px solid var(--border-primary, #444); font-weight: 500; }
.cps-empty { padding: var(--space-4); color: var(--text-secondary); }

/* ── The layout controls (screen only) ── */
.cps-settings { display: flex; flex-wrap: wrap; gap: var(--space-3) var(--space-5); padding: var(--space-3) var(--space-4); margin: 0 var(--space-4) var(--space-4); border: 1px solid var(--border-primary, #444); border-radius: var(--border-radius-sm, 4px); background: var(--bg-card, #1f2127); max-width: 1100px; }
.cps-set-block { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.cps-set-title { font-size: var(--text-xs, 12px); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-secondary); }
.cps-set-wrap { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; }
.cps-set-block.cps-set-wrap { flex-direction: row; align-self: flex-end; }
.cps-set-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.cps-set-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.cps-set-row--off .cps-set-name { opacity: 0.6; }
.cps-set-name { min-width: 11.5em; }
.cps-ctl { display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--text-secondary); }
.cps-select { background: var(--bg-surface, #15171c); color: var(--text-primary); border: 1px solid var(--border-primary, #444); border-radius: var(--border-radius-sm, 4px); padding: 3px 6px; font-size: var(--text-sm); min-height: 30px; }
.cps-move { display: inline-flex; gap: 4px; }
.cps-mini { min-width: 30px; min-height: 30px; border-radius: var(--border-radius-sm, 4px); border: 1px solid var(--border-primary, #444); background: var(--bg-hover, #2a2d35); color: var(--text-primary); cursor: pointer; }
.cps-mini:disabled { opacity: 0.35; cursor: default; }
.cps-note { font-size: var(--text-xs, 12px); color: var(--text-muted); margin: 0; }

/* ── The sheet: paper on screen and on paper ── */
.cps-sheet { background: #fff; color: #111; max-width: 8.5in; margin: 0 var(--space-4) var(--space-6); padding: 14px 16px 10px; font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 12px; line-height: 1.38; border-radius: 3px; box-shadow: 0 1px 6px rgba(0, 0, 0, 0.35); }
.cps--compact { font-size: 10.5px; line-height: 1.3; }
.cps-head { border-bottom: 2px solid #111; padding-bottom: 4px; margin-bottom: 8px; break-after: avoid; }
.cps-name { font-size: 1.6em; font-weight: 800; line-height: 1.1; }
.cps-id { font-size: 1em; font-weight: 600; color: #333; }
.cps-sub { font-size: 0.9em; color: #555; }

.cps-band { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; break-inside: avoid; }
.cps-stat { border: 1px solid #999; border-radius: 3px; padding: 3px 6px 4px; flex: 0 1 auto; }
.cps-stat--wide { flex: 1 1 100%; }
.cps-k { font-size: 0.72em; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #555; }
.cps-cells { display: flex; gap: 8px; }
.cps-cell { display: inline-flex; flex-direction: column; align-items: center; min-width: 2.4em; }
.cps-cell b { font-size: 1.35em; line-height: 1.15; }
.cps-cell small { font-size: 0.7em; color: #555; white-space: nowrap; }
.cps-small { font-size: 0.8em; color: #333; margin-top: 1px; }
.cps-track { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; padding-top: 3px; font-size: 0.9em; }
.cps-track-item { display: inline-flex; align-items: center; gap: 5px; }
.cps-write { display: inline-block; width: 4.5em; height: 1.3em; border-bottom: 1px solid #111; }
.cps-write--sm { width: 3em; }
.cps-boxes { display: inline-flex; flex-wrap: wrap; gap: 2px; }
.cps-box { display: inline-block; box-sizing: border-box; width: 0.85em; height: 0.85em; border: 1px solid #222; border-radius: 1px; flex: none; vertical-align: -0.1em; }

.cps-sections { display: block; }
.cps--two .cps-sections { column-count: 2; column-gap: 16px; column-rule: 1px solid #ccc; }
.cps-keep--end { margin-bottom: 8px; }
.cps-title { font-size: 0.95em; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; margin: 0 0 3px; padding: 2px 6px; background: #e9e6df; border-top: 1px solid #999; border-bottom: 1px solid #999; break-after: avoid; break-inside: avoid; }
.cps-subtitle { font-size: 0.82em; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: #444; margin: 4px 0 1px; break-after: avoid; break-inside: avoid; }
.cps-u-at-will { color: #2c6e21; }
.cps-u-encounter { color: #9c2a23; }
.cps-u-daily { color: var(--power-daily-ink); }
.cps-u-utility { color: #2f5f8f; }
/* A page or column may break BETWEEN blocks, never inside one — a block is one entry plus the heading(s) above
 * it, so an entry never splits and a heading never ends a page alone (Firefox ignores break-after: avoid). */
.cps-keep { break-inside: avoid; }
.cps-line { padding: 1px 0; }
.cps-entry { padding: 1px 0 2px; }
.cps-power { padding: 1px 0 2px; }
/* One flowing line: the used box, the name, then the summary; a wrapped line hangs under the name. */
.cps-power-head { padding-left: 1.35em; text-indent: -1.35em; }
.cps-power-head .cps-box { margin-right: 0.5em; text-indent: 0; }
.cps-box--none { visibility: hidden; }
.cps-power-name { font-weight: 700; }
.cps-kw { font-style: italic; color: #333; }
.cps-dash { color: #777; }
.cps-power-line { padding-left: 1.35em; }
.cps-power-line i { font-style: normal; font-weight: 700; }
/* Names only: a group's powers flow inline, each with its used box. */
.cps-names { display: flex; flex-wrap: wrap; gap: 1px 16px; padding: 1px 0 2px; }
.cps-name-item { display: inline-flex; align-items: center; gap: 5px; font-weight: 600; }
.cps-skill-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(10.5em, 1fr)); gap: 1px 12px; }
.cps-skill { break-inside: avoid; }
.cps-skill--trained { font-weight: 700; }
.cps-skill-table { width: 100%; border-collapse: collapse; }
.cps-skill-table th { text-align: left; font-size: 0.78em; text-transform: uppercase; color: #555; border-bottom: 1px solid #999; padding: 1px 4px; }
.cps-skill-table td { padding: 1px 4px; border-bottom: 1px solid #e3e3e3; }
.cps-skill-table tr { break-inside: avoid; }
.cps-num { text-align: center; white-space: nowrap; }
.cps-muted { color: #555; font-size: 0.9em; }
.cps-foot { margin-top: 6px; padding-top: 3px; border-top: 1px solid #ccc; font-size: 0.72em; color: #888; text-align: center; }

@media (max-width: 640px) {
  .cps-settings { margin: 0 var(--space-2) var(--space-3); padding: var(--space-3); }
  .cps-sheet { margin: 0 var(--space-2) var(--space-4); padding: 10px; }
  .cps-set-name { min-width: 0; flex: 1 1 100%; }
}

@media print {
  .print-controls, .cps-settings { display: none !important; }
  .cps-sheet { max-width: none; margin: 0; padding: 0; box-shadow: none; border-radius: 0; font-size: 10.5px; }
  .cps--compact { font-size: 9.5px; }
  .cps-title { background: #e9e6df !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .cps-foot { display: none; }
  /* The page's own inset on paper: the printer already has a margin. Only while this sheet is on the page. */
  :global(.page-content:has(.cps-sheet)) { padding: 0 !important; }
  /* 0.8.348 (Safari): a browser that can't carry CSS columns across pages prints the two column boxes side by side as
   * floats (the MM3 block's 0.8.319 cure); each box runs down every page, the left one read first. */
  .cps--split .cps-sections { column-count: auto !important; column-rule: none; }
  .cps--split .cps-sections::after { content: ''; display: block; clear: both; }
  .cps--split .cps-colbox { float: left; width: 50%; box-sizing: border-box; }
  .cps--split .cps-colbox:first-child { padding-right: 8px; border-right: 1px solid #ccc; }
  .cps--split .cps-colbox + .cps-colbox { padding-left: 8px; border-left: 1px solid #ccc; margin-left: -1px; }
  /* Under CSS columns the continuation follows straight on in the same flow — only the float boxes re-title it. */
  .cps--two:not(.cps--split) .cps-title--cont { display: none; }
  /* 0.8.353 (P-PRINT3): the running head — a one-column table whose header group is the name and identity line (Chrome
     repeats it when it cannot break inside; Firefox always; WebKit never, measured — Safari keeps page 1 only). */
  .cps-sheet { display: table; width: 100%; table-layout: fixed; border-collapse: separate; border-spacing: 0; }
  .cps-thead { display: table-header-group; break-inside: avoid; }
  .cps-rest { display: table-row-group; }
}
/* On screen the continuation title never shows: the columns flow through both boxes. */
@media screen { .cps-title--cont { display: none; } }
</style>
