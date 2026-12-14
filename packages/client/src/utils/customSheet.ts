/**
 * The custom print sheet (0.8.317, 4e Discord #feature-ideas): "The offline CB had some cool features for this
 * like being able to put stat info across the top and list powers, feats, traits in a separate thing below
 * those. Also edit how much info is displayed, showing basic attack stats as a one-line thing, showing specified
 * equipment to show multiple weapons and each bonus … would be a cool addition for physical printing of sheets."
 *
 * This file is the page's MODEL: the player's layout (which numbers sit in the band across the top, which
 * sections print below it, in what order and at what detail), how it is remembered per character, and every
 * piece of wording the page prints that is not a straight copy of the sheet. No Vue in here, so the page and the
 * unit tests (tests/unit/custom-sheet.test.ts) read the same rules. Power lines reuse the MM3 block's model
 * (utils/mm3Block.ts) — one grammar for a power's Attack/Hit/Effect wherever the site prints one.
 */
import { actionWord, attackLine, effectHead, effectLine, hitLine, powerLeftOut, traitDetailFrom, usageWord, type Mm3Context, type StatBlockPower } from './mm3Block.js';

// ── Layout settings ─────────────────────────────────────────────────────────

export type SheetSectionKey = 'basics' | 'powers' | 'skills' | 'feats' | 'traits' | 'equipment' | 'biography';
/** How much of each entry prints: its name, one line, or the whole text. */
export type DetailLevel = 'names' | 'summary' | 'full';
/** The pieces of the stat band across the top of the page. */
export type StatKey = 'defenses' | 'hp' | 'speed' | 'initiative' | 'abilities' | 'senses' | 'trackers';

export const SECTION_KEYS: readonly SheetSectionKey[] = ['basics', 'powers', 'skills', 'feats', 'traits', 'equipment', 'biography'];
/**
 * Sections added after players had saved layouts (0.8.363: Biography, qfGa8GHw). A saved layout or default
 * template that has never seen one keeps its own arrangement of the others and gets the new section appended at the
 * end, switched OFF — the sheet a player had laid out prints as it did, and the new section is in the list to turn on.
 * A first visit (no saved layout) prints it like every other section.
 */
export const SECTIONS_ADDED_LATER: ReadonlySet<SheetSectionKey> = new Set<SheetSectionKey>(['biography']);
export const DETAIL_LEVELS: readonly DetailLevel[] = ['names', 'summary', 'full'];
export const STAT_KEYS: readonly StatKey[] = ['defenses', 'hp', 'speed', 'initiative', 'abilities', 'senses', 'trackers'];

export const SECTION_LABELS: Record<SheetSectionKey, string> = {
  basics: 'Basic attacks',
  powers: 'Powers',
  skills: 'Skills',
  feats: 'Feats',
  traits: 'Traits & class features',
  equipment: 'Equipment',
  biography: 'Biography',
};
export const DETAIL_LABELS: Record<DetailLevel, string> = { names: 'Names only', summary: 'One line each', full: 'Full text' };
export const STAT_LABELS: Record<StatKey, string> = {
  defenses: 'Defenses',
  hp: 'Hit points & surges',
  speed: 'Speed',
  initiative: 'Initiative',
  abilities: 'Ability scores',
  senses: 'Passive senses',
  trackers: 'Write-in boxes',
};

export interface SheetSectionSetting { key: SheetSectionKey; shown: boolean; detail: DetailLevel }
export interface CustomSheetSettings {
  v: 1;
  /** Print order, top to bottom (left column first when there are two). */
  sections: SheetSectionSetting[];
  stats: Record<StatKey, boolean>;
  columns: 1 | 2;
  compact: boolean;
  /** Weapons the player left off the page (stored item ids) — off both Basic attacks and Equipment. */
  hiddenWeapons: string[];
}

/** What a first visit prints: everything, one line per entry, in the order a player reaches for at the table —
 *  the attacks, the powers, the skills, then the reference sections. The write-in boxes are off: a sheet that
 *  is read on a screen or handed to a DM does not want them. */
export function defaultSettings(): CustomSheetSettings {
  return {
    v: 1,
    sections: SECTION_KEYS.map(key => ({ key, shown: true, detail: 'summary' as DetailLevel })),
    stats: { defenses: true, hp: true, speed: true, initiative: true, abilities: true, senses: true, trackers: false },
    columns: 1,
    compact: false,
    hiddenWeapons: [],
  };
}

const isDetail = (v: unknown): v is DetailLevel => typeof v === 'string' && (DETAIL_LEVELS as readonly string[]).includes(v);
const isSection = (v: unknown): v is SheetSectionKey => typeof v === 'string' && (SECTION_KEYS as readonly string[]).includes(v);

/** Whatever came out of storage (an older shape, a hand-edited value, garbage) as a complete, valid layout,
 *  filled in from `base` (the player's default template, else the built-in one). Unknown sections are dropped,
 *  a duplicate keeps its first place, and a section this build knows but the saved layout does not (one added
 *  in a later release) joins at the end, shown — never silently missing. Hidden weapons come only from the
 *  layout itself: item ids mean nothing to another character. */
export function normalizeSettings(raw: unknown, base?: CustomSheetSettings | null): CustomSheetSettings {
  const d = wholeBase(base);
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Record<keyof CustomSheetSettings, unknown>>;
  const seen = new Set<SheetSectionKey>();
  const sections: SheetSectionSetting[] = [];
  for (const s of Array.isArray(r.sections) ? r.sections : []) {
    const key = (s as { key?: unknown } | null)?.key;
    if (!isSection(key) || seen.has(key)) continue;
    seen.add(key);
    const detail = (s as { detail?: unknown }).detail;
    sections.push({
      key,
      shown: (s as { shown?: unknown }).shown !== false,
      detail: isDetail(detail) ? detail : d.sections.find(x => x.key === key)!.detail,
    });
  }
  // A layout that names sections of its own predates any it lacks: one added later joins it switched off.
  const saved = sections.length > 0;
  for (const s of d.sections) if (!seen.has(s.key)) sections.push({ ...s, shown: saved && SECTIONS_ADDED_LATER.has(s.key) ? false : s.shown });
  const stats = { ...d.stats };
  const rs = r.stats && typeof r.stats === 'object' ? r.stats as Record<string, unknown> : {};
  for (const k of STAT_KEYS) if (typeof rs[k] === 'boolean') stats[k] = rs[k] as boolean;
  const hidden = Array.isArray(r.hiddenWeapons)
    ? [...new Set(r.hiddenWeapons.filter((x): x is string => typeof x === 'string' && x.length > 0))]
    : [];
  return {
    v: 1,
    sections,
    stats,
    columns: r.columns === 2 ? 2 : r.columns === 1 ? 1 : d.columns,
    compact: typeof r.compact === 'boolean' ? r.compact : d.compact,
    hiddenWeapons: hidden,
  };
}

/** The layout a saved one is merged over, made whole (a stored template can be anything) and with no hidden
 *  weapons of its own. */
function wholeBase(base: CustomSheetSettings | null | undefined): CustomSheetSettings {
  const d = defaultSettings();
  if (!base || !Array.isArray(base.sections)) return d;
  // The template's own sections, in its order (unknown keys and repeats dropped). It used to have to hold exactly this
  // build's keys, so adding a section threw every saved template away; now one it has never seen is appended (off when
  // it was added later — SECTIONS_ADDED_LATER), and an empty or unreadable template is the built-in one.
  const seen = new Set<SheetSectionKey>();
  const own: SheetSectionSetting[] = [];
  for (const s of base.sections) {
    const key = (s as { key?: unknown } | null)?.key;
    if (!isSection(key) || seen.has(key)) continue;
    seen.add(key);
    own.push({ key, shown: s.shown !== false, detail: isDetail(s.detail) ? s.detail : 'summary' });
  }
  if (!own.length) return d;
  for (const s of d.sections) if (!seen.has(s.key)) own.push({ ...s, shown: SECTIONS_ADDED_LATER.has(s.key) ? false : s.shown });
  return {
    v: 1,
    sections: own,
    stats: { ...d.stats, ...(base.stats ?? {}) },
    columns: base.columns === 2 ? 2 : 1,
    compact: base.compact === true,
    hiddenWeapons: [],
  };
}

/** One place up (-1) or down (+1); a section already at the edge stays put. */
export function moveSection(s: CustomSheetSettings, key: SheetSectionKey, dir: -1 | 1): CustomSheetSettings {
  const i = s.sections.findIndex(x => x.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= s.sections.length) return s;
  const sections = s.sections.map(x => ({ ...x }));
  [sections[i], sections[j]] = [sections[j], sections[i]];
  return { ...s, sections };
}

export function updateSection(s: CustomSheetSettings, key: SheetSectionKey, patch: Partial<Pick<SheetSectionSetting, 'shown' | 'detail'>>): CustomSheetSettings {
  return { ...s, sections: s.sections.map(x => (x.key === key ? { ...x, ...patch } : { ...x })) };
}

export function toggleWeapon(s: CustomSheetSettings, weaponKey: string, shown: boolean): CustomSheetSettings {
  const hidden = new Set(s.hiddenWeapons);
  if (shown) hidden.delete(weaponKey); else hidden.add(weaponKey);
  return { ...s, hiddenWeapons: [...hidden] };
}

// ── Where a layout is remembered ─────────────────────────────────────────────
// Per character, in this browser's localStorage. A saved character is keyed by its cloud id; one that was never
// saved by its draft id — the builder store's local id for THIS unsaved character (`draftId`: it rides in the
// autosave and outlives the first save) — so two characters that share a name never share a layout. "Use as my
// default" writes the template a character with no layout of its own starts from.

export const SETTINGS_PREFIX = 'heroic4e_custom_sheet:';
export const DEFAULT_SETTINGS_KEY = `${SETTINGS_PREFIX}default`;

export function settingsKey(charId: string | null | undefined, draftId: string | null | undefined): string {
  if (charId) return `${SETTINGS_PREFIX}char:${charId}`;
  return `${SETTINGS_PREFIX}draft:${(draftId ?? '').trim() || 'none'}`;
}

/** Where 0.8.317's first builds filed an unsaved character's layout: under its NAME, which a saved character of the
 *  same name then took (review, round 3). Read once, by `adoptLayout`, and freed. */
export function legacyNameKey(name: string | null | undefined): string {
  return `${SETTINGS_PREFIX}unsaved:${(name ?? '').trim().toLowerCase() || 'unnamed'}`;
}

export type SettingsSource = 'character' | 'default' | 'built-in';
type Reader = { getItem(key: string): string | null } | null | undefined;
type ReadWriter = { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void } | null | undefined;

/** The character opened on the sheet, as the layout key needs it. */
export interface LayoutOwner { charId: string | null | undefined; draftId: string | null | undefined; name: string | null | undefined }

/** Before the page reads `settingsKey(owner)`, bring along a layout the character left under an older key; true when
 *  one moved (and the old key is freed, so nothing is taken twice).
 *   - A SAVED character with no layout of its own takes the one its draft left: the store keeps the draft id through
 *     the first save, so this is the character that was laid out before it was saved — never another one that only
 *     shares its name (a different character loaded from the cloud comes with a new draft id).
 *   - An UNSAVED character with no layout takes a layout filed under its name by 0.8.317's first builds — but only
 *     when that is unambiguous: this browser holds one unsaved draft at a time, and a name slot is read once. A
 *     saved character never takes a name-keyed layout: it cannot tell its own from another's. */
export function adoptLayout(storage: ReadWriter, owner: LayoutOwner): boolean {
  if (!storage) return false;
  try {
    const key = settingsKey(owner.charId, owner.draftId);
    if (storage.getItem(key)) return false;
    const from = owner.charId
      ? (owner.draftId ? settingsKey(null, owner.draftId) : null)
      : legacyNameKey(owner.name);
    if (!from || from === key) return false;
    const layout = storage.getItem(from);
    if (!layout) return false;
    storage.setItem(key, layout);
    storage.removeItem(from);
    return true;
  } catch {
    return false;
  }
}

/** The character's own layout, else the player's default template, else the built-in one. */
export function readSettings(storage: Reader, key: string): { settings: CustomSheetSettings; source: SettingsSource } {
  const parse = (k: string): unknown => {
    try { const v = storage?.getItem(k); return v ? JSON.parse(v) : null; } catch { return null; }
  };
  const template = parse(DEFAULT_SETTINGS_KEY);
  const base = template ? normalizeSettings(template) : defaultSettings();
  const own = parse(key);
  if (own) return { settings: normalizeSettings(own, base), source: 'character' };
  return { settings: { ...base, hiddenWeapons: [] }, source: template ? 'default' : 'built-in' };
}

// ── Wording ──────────────────────────────────────────────────────────────────

export const fmtBonus = (n: number): string => (n >= 0 ? `+${n}` : `${n}`);

/** One attack's numbers: the total bonus, the defense, the damage expression (null when nothing computed). */
export interface AttackNumbers { attack: number; defense: string; damage: string | null }

/** "+9 vs AC, 1d8+5" */
export function attackNumbersText(a: AttackNumbers): string {
  return `${fmtBonus(a.attack)} vs ${a.defense}${a.damage ? `, ${a.damage}` : ''}`;
}

/** The numbers a computed card line already carries: "Strength (+9) vs. AC" and "1d8+5 damage …". */
export function numbersFromCard(card: { computedAttack?: string | null; computedHit?: string | null }): AttackNumbers | null {
  const m = /\(([+\-−]?\d+)\)\s*vs\.?\s*(AC|Fortitude|Reflex|Will)\b/i.exec(card.computedAttack ?? '');
  if (!m) return null;
  const dmg = /^\s*(\d+d\d+(?:\s*[+-]\s*\d+)*|\d+)\s+(?:[a-z]+\s+){0,3}?damage\b/i.exec(card.computedHit ?? '');
  return { attack: Number(m[1].replace('−', '-')), defense: m[2], damage: dmg ? dmg[1].replace(/\s+/g, '') : null };
}

/** The one-line basic attack: "Melee Basic: Longsword +9 vs AC, 1d8+5". Names only drops the numbers; full text
 *  adds what the page knows beyond them (a range, the rest of the Hit line). With no computed numbers the
 *  `extra` words (the card's own) stand in for them. */
export function basicAttackLine(kind: 'melee' | 'ranged', label: string, nums: AttackNumbers | null, detail: DetailLevel = 'summary', extra?: string | null): string {
  const head = `${kind === 'melee' ? 'Melee' : 'Ranged'} Basic: ${label}`;
  if (detail === 'names') return head;
  if (!nums) return extra ? `${head} — ${extra}` : head;
  const line = `${head} ${attackNumbersText(nums)}`;
  return detail === 'full' && extra ? `${line} — ${extra}` : line;
}

const flatten = (text: string | null | undefined): string => (text ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
/** Cut at a word, with an ellipsis. */
function clip(flat: string, max: number): string {
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max).replace(/\s+\S*$/, '').replace(/[\s,;:]+$/, '');
  return `${cut || flat.slice(0, max)}…`;
}
/** Where the first sentence ends: a stop followed by a space or the end — but "vs." ("Strength vs. AC") is an
 *  abbreviation. A loop, not a lookbehind: a lookbehind in a regex literal is a parse-time SyntaxError on
 *  Safari 16.3, which would take the whole page down (see utils/companionBlock.ts). */
function firstSentenceEnd(flat: string): number {
  const stop = /[.!?](?=\s|$)/g;
  for (let m = stop.exec(flat); m; m = stop.exec(flat)) {
    if (flat[m.index] === '.' && /\bvs$/i.test(flat.slice(0, m.index))) continue;
    return m.index + 1;
  }
  return -1;
}
/** The first sentence of a text, as one line, cut at `max`. */
export function firstSentence(text: string | null | undefined, max = 150): string {
  const flat = flatten(text);
  const end = firstSentenceEnd(flat);
  return clip(end > 0 ? flat.slice(0, end) : flat, max);
}
/** A text as one line: tags out, whitespace collapsed (the compendium separates lines with a bare \r); a text
 *  longer than `max` is cut to its first sentence, else at a word, with an ellipsis. */
export function oneLine(text: string | null | undefined, max = 150): string {
  const flat = flatten(text);
  return flat.length <= max ? flat : firstSentence(flat, max);
}

/** The whole text of a compendium entry as one paragraph: its Benefit field when it has one, else the
 *  description, else the short description. */
export function fullText(fields: Record<string, string> | null | undefined, description: string | null | undefined): string {
  const flat = (s: string | null | undefined) => (s ?? '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return flat(fields?.['Benefit']) || flat(description) || flat(fields?.['Short Description']);
}

/** A feat's, trait's or feature's text at the chosen detail: nothing, the compendium's short description (else
 *  the first sentence or two), or all of it. */
export function entryText(detail: DetailLevel, fields: Record<string, string> | null | undefined, description: string | null | undefined): string {
  if (detail === 'names') return '';
  if (detail === 'summary') return traitDetailFrom(fields ?? {}, description ?? '', 160);
  return fullText(fields, description);
}

// ── Powers ───────────────────────────────────────────────────────────────────

const GENERIC_BASIC_RE = /^(?:melee|ranged) basic attack$/i;
/** The generic Melee/Ranged Basic Attack cards — the Basic attacks section prints them, one line per weapon. */
export const isGenericBasic = (p: StatBlockPower): boolean => GENERIC_BASIC_RE.test(p.card.name.trim());

export type PowerGroupKey = 'at-will' | 'encounter' | 'daily' | 'utility' | 'other';
export const POWER_GROUP_LABELS: Record<PowerGroupKey, string> = {
  'at-will': 'At-Will', encounter: 'Encounter', daily: 'Daily', utility: 'Utility', other: 'Other',
};

/** The Powers section: the character's powers by usage (at-will, encounter, daily, then utility), each group in
 *  name order. The generic basic attacks are left to the Basic attacks section; Bull Rush, Grab and the
 *  opportunity attack stay off unless the character spent a feat or an item on them — the MM3 block's rule. */
export function powerGroups(powers: StatBlockPower[], ctx: Mm3Context = {}): Array<{ key: PowerGroupKey; label: string; powers: StatBlockPower[] }> {
  const kept = powers.filter(p => !isGenericBasic(p) && powerLeftOut(p, powers, ctx) === null);
  const order: PowerGroupKey[] = ['at-will', 'encounter', 'daily', 'utility', 'other'];
  return order
    .map(key => ({ key, label: POWER_GROUP_LABELS[key], powers: kept.filter(p => p.usage === key).sort((a, b) => a.card.name.localeCompare(b.card.name)) }))
    .filter(g => g.powers.length > 0);
}

/** Encounter and daily powers (and a utility or item power that recharges that way) get a box to tick. */
export function tracksUse(p: StatBlockPower): boolean {
  return /^(?:encounter|daily)|consumable/i.test(usageWord(p));
}

/** What the power costs: "Standard", "Minor", "Immediate Reaction", "No action" — the MM3 block's own word
 *  (`actionWord`), so the two print pages cannot disagree, capitalised for the head of a line. */
export function actionShort(p: StatBlockPower): string {
  const w = actionWord(p);
  return w ? w.charAt(0).toUpperCase() + w.slice(1) : '';
}

/** The power's line head: "Cleave · Standard"; a utility also says how it recharges ("Encounter"). */
export function powerHead(p: StatBlockPower, withUsage = false): string {
  return [p.card.name, withUsage ? usageWord(p) : null, actionShort(p) || null].filter(Boolean).join(' · ');
}

/** One line per power: the range and the number to hit, then the FIRST sentence of the Hit line — or, for a
 *  power that makes no attack, of its Effect — with a triggered power's trigger in front. Full text carries the
 *  rest (a second sentence is most often a rider, or the tier scaling a computed number already includes). */
export function powerSummary(p: StatBlockPower, ctx: Mm3Context = {}): string {
  const parts: string[] = [];
  if (p.card.trigger) parts.push(`Trigger: ${firstSentence(p.card.trigger, 100)}`);
  const atk = attackLine(p, ctx);
  if (atk) {
    parts.push(atk.replace(/ vs\. /, ' vs '));
    const hit = hitLine(p, ctx);
    if (hit) parts.push(`Hit: ${firstSentence(hit, 140)}`);
  } else {
    // effectLine leads with the range ("Close burst 1. The burst …"); the sentence cut applies to the Effect
    // itself, or a burst would print as "Close burst 1." and nothing else.
    const head = effectHead(p, ctx);
    const eff = effectLine(p, ctx) ?? '';
    const body = head && eff.startsWith(`${head}. `) ? eff.slice(head.length + 2) : eff;
    const line = [head, firstSentence(body, 150)].filter(Boolean).join('. ');
    if (line) parts.push(line);
  }
  return parts.join(' · ');
}

// ── Skills ───────────────────────────────────────────────────────────────────

export interface SkillLike { name: string; totalStr: string; trained: boolean }
/** Names only: the trained skills with their totals. One line each and full text print every skill. */
export function trainedSkillsLine(skills: SkillLike[]): string {
  return skills.filter(s => s.trained).map(s => `${s.name} ${s.totalStr}`).join(', ');
}

// ── Equipment ────────────────────────────────────────────────────────────────

/** One weapon the character owns, with its own numbers: a melee basic attack with it, and a ranged one where it
 *  shoots or is thrown. */
export interface WeaponRow {
  /** The stored item id — what the "print this weapon" box keys on (a double weapon's other end: "<id>#secondary"). */
  key: string;
  /** The stored item the row is (null for a double weapon's other end or an unmatched variant). */
  itemId?: string | null;
  /** The item is not a weapon of its own but is swung as one — Feral Armor's claws, an Iron Wand as a mace, a staff
   *  as a quarterstaff: it stays in the worn and carried lists too (utils/weaponRows.ts `weaponItemOf`). */
  standIn?: boolean;
  name: string;
  /** Where it is held or worn — "main hand", "off hand", or the slot of a stand-in the sheet attacks with
   *  ("armor" for Feral Armor's claws); null when it is only carried. */
  where: string | null;
  melee: AttackNumbers | null;
  ranged: AttackNumbers | null;
  /** "20/40" — the weapon's range when it has one. */
  range: string | null;
  /** 0.8.351 (O-TRAITS): the melee reach when it is more than 1 — the weapon's Reach property or a feature that gives it
   *  (utils/weaponReach.ts). Absent/null: 1. */
  reach?: number | null;
  /** "Military melee · heavy blade · versatile" */
  notes: string | null;
}

/** "Longsword +1 (main hand) — melee +9 vs AC, 1d8+5 · ranged 5/10 +8 vs AC, 1d4+4" */
export function weaponLine(w: WeaponRow, detail: DetailLevel = 'summary'): string {
  const head = `${w.name}${w.where ? ` (${w.where})` : ''}`;
  if (detail === 'names') return head;
  const parts: string[] = [];
  if (w.melee) parts.push(`melee${w.reach && w.reach > 1 ? ` reach ${w.reach}` : ''} ${attackNumbersText(w.melee)}`);
  if (w.ranged) parts.push(`ranged${w.range ? ` ${w.range}` : ''} ${attackNumbersText(w.ranged)}`);
  if (detail === 'full' && w.notes) parts.push(w.notes);
  return parts.length ? `${head} — ${parts.join(' · ')}` : head;
}

/** The weapons that print: the player's hidden ones out, the wielded ones first (main hand, then the rest held or
 *  worn), then the rest in the order the character carries them. */
export function visibleWeapons(rows: WeaponRow[], hidden: string[]): WeaponRow[] {
  const off = new Set(hidden);
  const rank = (w: WeaponRow) => (w.where === 'main hand' ? 0 : w.where ? 1 : 2);
  return rows.filter(w => !off.has(w.key)).map((w, i) => ({ w, i })).sort((a, b) => rank(a.w) - rank(b.w) || a.i - b.i).map(x => x.w);
}

// ── Biography (0.8.363, qfGa8GHw) ──────────────────────────────────────
export interface BiographyFacts {
  age?: string; gender?: string; size?: string | null; height?: string; weight?: string;
  traits?: string; appearance?: string; companions?: string; backstory?: string;
  backgroundElements?: Array<{ label: string; value: string }>;
}
export type BiographyBlock =
  | { key: string; body: { kind: 'line'; text: string } }
  | { key: string; body: { kind: 'entry'; name: string; text: string } };

/** The Biography section as print blocks, at the section's detail: names = the facts on one line; one line each = the
 *  facts, then each written block in one line (its first sentence when it is long); full text = every block whole. Background elements are
 *  short and print whole at either text level. Empty when the character has no biography. */
export function biographyBlocks(bio: BiographyFacts | null | undefined, detail: DetailLevel): BiographyBlock[] {
  if (!bio) return [];
  const t = (v: string | null | undefined): string => String(v ?? '').trim();
  const facts = ([['Age', bio.age], ['Gender', bio.gender], ['Size', bio.size], ['Height', bio.height], ['Weight', bio.weight]] as const)
    .filter(([, v]) => t(v)).map(([k, v]) => `${k} ${t(v)}`);
  const out: BiographyBlock[] = [];
  if (facts.length) out.push({ key: 'facts', body: { kind: 'line', text: facts.join(' · ') } });
  if (detail === 'names') return out;
  const texts = ([['Personality traits', bio.traits], ['Mannerisms and appearance', bio.appearance], ['Companions and allies', bio.companions], ['Backstory', bio.backstory]] as const)
    .filter(([, v]) => t(v));
  for (const [name, v] of texts) out.push({ key: name, body: { kind: 'entry', name, text: detail === 'full' ? t(v) : oneLine(t(v), 150) } });
  for (const [i, e] of (bio.backgroundElements ?? []).entries()) {
    if (t(e.value)) out.push({ key: `bg${i}`, body: { kind: 'entry', name: t(e.label) || 'Background', text: t(e.value) } });
  }
  return out;
}
