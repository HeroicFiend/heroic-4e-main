/**
 * 0.8.363 (ItSEXW7T, LRvHIAVI, WnFIAblZ, Discord Dec 1): what a viewer is shown of a
 * creature at the campaign table — one answer, read by the token's nameplate, the initiative list, the token popup,
 * targeting, banners and the log.
 *
 * Before: three switches that did not agree. Every monster row went into the tracker flagged `isHidden` (VttPage, the
 * encounter-roll paths, `newEncounterRows`), and the tracker printed a hidden row as "???" for every player whatever the
 * campaign said; the map's nameplates read the token's true name and the engine's `maskMonsterNames` was set once and
 * never read; turning "Show Monster Names" on mid-fight changed nothing for the players and there was no control at the
 * table. Players saw "???" in the list beside named tokens on the map and could not tell which creature was acting.
 *
 * Now:
 * - A creature on the party's side (a hero, a companion, an ally) is always named.
 * - Any other creature's TRUE NAME is shown when the DM has said so for that creature (`reveal.name`), else by the
 *   campaign's "Show Monster Names" (read live — changing it changes every creature the DM has not set by hand).
 * - An unnamed creature is shown as the DM's alias for it ("Hooded figure") or else its stable neutral label
 *   ("Creature A", given once by the DM's screen and kept), never "???": players can always tell which one is acting.
 * - The rest of what players know is in steps the DM ticks per creature (WnFIAblZ): origin, type and keywords; level and
 *   role; resistances, vulnerabilities and immunities; powers and traits. The monster-knowledge DCs (Rules Compendium:
 *   a moderate DC of the creature's level for name, type and keywords; hard for powers, resistances and vulnerabilities)
 *   are shown to the DM beside the boxes.
 *
 * What this is not: the token document (name, stat block) is still readable by every member's client, as it always was
 * — this decides what the table SHOWS. A player's screen replaces an unnamed creature's name with its shown name as the
 * token arrives (useTokenSync `viewToken`), so every surface that prints a token's name prints the shown one.
 */
import { dcsForLevel } from '../data/skillChallengeDCs.js';

/** The parts of a creature the DM can let the players know (WnFIAblZ). Absent = not shown, except `name` (the campaign
 *  setting decides when absent). */
export interface CreatureReveal {
  name?: boolean;
  origin?: boolean;
  levelRole?: boolean;
  defenses?: boolean;
  powers?: boolean;
}
export type RevealPart = Exclude<keyof CreatureReveal, 'name'>;
export const REVEAL_PARTS: ReadonlyArray<{ key: RevealPart; label: string }> = [
  { key: 'origin', label: 'Origin, type and keywords' },
  { key: 'levelRole', label: 'Level and role' },
  { key: 'defenses', label: 'Resistances, vulnerabilities and immunities' },
  { key: 'powers', label: 'Powers and traits' },
];

/** A token's reveal steps, booleans only — null when there are none (explicit: the token store merges). */
export function cleanRevealSteps(v: unknown): CreatureReveal | null {
  if (!v || typeof v !== 'object') return null;
  const out: CreatureReveal = {};
  for (const k of ['name', 'origin', 'levelRole', 'defenses', 'powers'] as const) {
    const b = (v as Record<string, unknown>)[k];
    if (typeof b === 'boolean') out[k] = b;
  }
  return Object.keys(out).length ? out : null;
}

/** What the view reads of a token. */
export interface CreatureSubject {
  id: string;
  name: string;
  isPlayerControlled?: boolean;
  characterId?: string | null;
  alignment?: string | null;
  trapData?: string | null;
  reveal?: CreatureReveal | null;
  alias?: string | null;
  label?: string | null;
}

export interface CreatureViewer {
  /** The viewer runs the table (DM / co-DM) and sees everything. */
  isDm: boolean;
}

export interface CreatureNaming {
  /** The campaign's "Show Monster Names" (absent in the settings = shown, as the panel's default). */
  showMonsterNames: boolean;
}

/** A creature on the party's side: always named, its sheet is its own business. */
export function onPartySide(t: Pick<CreatureSubject, 'isPlayerControlled' | 'characterId' | 'alignment'>): boolean {
  return !!(t.isPlayerControlled || t.characterId || t.alignment === 'ally');
}

/** A token this model speaks for: a creature not on the party's side (a trap or hazard keeps its own reveal path). */
export function isSecretKeeper(t: CreatureSubject): boolean {
  return !onPartySide(t) && !t.trapData;
}

/** Whether players are shown this creature's true name. */
export function nameShown(t: CreatureSubject, naming: CreatureNaming): boolean {
  if (!isSecretKeeper(t)) return true;
  return typeof t.reveal?.name === 'boolean' ? t.reveal.name : naming.showMonsterNames;
}

/** The name players are shown: the true name, the DM's alias, the stable label, or (before the DM's screen has given
 *  it a label) "Unknown creature". */
export function shownName(t: CreatureSubject, naming: CreatureNaming): string {
  if (nameShown(t, naming)) return t.name;
  const alias = (t.alias ?? '').trim();
  if (alias) return alias;
  const label = (t.label ?? '').trim();
  return label || 'Unknown creature';
}

/** Initials for a token drawn without art: an unnamed creature's come from its shown name ("Creature A" → "A"). */
export function shownInitials(t: CreatureSubject, naming: CreatureNaming, initials: string): string {
  if (nameShown(t, naming)) return initials;
  const alias = (t.alias ?? '').trim();
  if (alias) return alias.split(/\s+/).map(w => w[0] ?? '').join('').slice(0, 2).toUpperCase();
  const m = /^Creature ([A-Z]+)$/.exec((t.label ?? '').trim());
  return m ? m[1] : '?';
}

export interface CreatureView {
  /** The name this viewer reads. */
  name: string;
  /** The name players read (the DM's screen shows it beside the true one). */
  playersSee: string;
  /** Players are shown the true name. */
  named: boolean;
  /** Which of the steps this viewer may read. */
  parts: Record<RevealPart, boolean>;
}

/** The one question: what does this viewer see of this creature. */
export function creatureView(viewer: CreatureViewer, t: CreatureSubject, naming: CreatureNaming): CreatureView {
  const named = nameShown(t, naming);
  const playersSee = shownName(t, naming);
  const all = viewer.isDm || !isSecretKeeper(t);
  const parts = {
    origin: all || t.reveal?.origin === true,
    levelRole: all || t.reveal?.levelRole === true,
    defenses: all || t.reveal?.defenses === true,
    powers: all || t.reveal?.powers === true,
  };
  return { name: viewer.isDm ? t.name : playersSee, playersSee, named, parts };
}

/** The next free neutral label: "Creature A" … "Creature Z", "Creature AA" … */
export function nextCreatureLabel(used: Iterable<string>): string {
  const taken = new Set(used);
  for (let n = 0; n < 18278; n++) {
    let k = n;
    let s = '';
    do { s = String.fromCharCode(65 + (k % 26)) + s; k = Math.floor(k / 26) - 1; } while (k >= 0);
    const label = `Creature ${s}`;
    if (!taken.has(label)) return label;
  }
  return 'Creature';
}

/** Labels for the creatures that have none yet, in token-id order (two DM screens give the same answer). */
export function labelsToGive(tokens: ReadonlyArray<CreatureSubject>): Array<{ id: string; label: string }> {
  const used = new Set(tokens.map(t => (t.label ?? '').trim()).filter(Boolean));
  const out: Array<{ id: string; label: string }> = [];
  for (const t of [...tokens].filter(x => isSecretKeeper(x) && !(x.label ?? '').trim()).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const label = nextCreatureLabel(used);
    used.add(label);
    out.push({ id: t.id, label });
  }
  return out;
}

/** "All of this kind": the stat block's id when it has one, else the name without a placement number ("Orc 3" → "Orc"). */
export function creatureKind(t: { name: string; monsterData?: string | null }): string {
  if (t.monsterData) {
    try {
      const m = JSON.parse(t.monsterData) as { id?: unknown; name?: unknown };
      if (typeof m.id === 'string' && m.id) return `id:${m.id}`;
      if (typeof m.name === 'string' && m.name) return `name:${m.name.trim().toLowerCase()}`;
    } catch { /* fall through to the name */ }
  }
  return `name:${t.name.replace(/\s+\d+$/, '').trim().toLowerCase()}`;
}

// ── What the steps show (the stat block parsed for the popup and the initiative row) ─────────────────────────────────

export interface CreatureFacts {
  originType: string | null;
  keywords: string[];
  level: number | null;
  role: string | null;
  defenses: string[];
  powers: string[];
  traits: string[];
  /** Rules Compendium monster knowledge, by the creature's level. */
  knowledge: { moderate: number; hard: number } | null;
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** The facts the steps reveal, from the token's stat block (null when the token carries none). */
export function creatureFacts(monsterData: string | null | undefined): CreatureFacts | null {
  if (!monsterData) return null;
  let m: Record<string, unknown>;
  try { m = JSON.parse(monsterData) as Record<string, unknown>; } catch { return null; }
  if (!m || typeof m !== 'object') return null;
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const size = str(m.size);
  const origin = str(m.origin);
  const type = str(m.type);
  const originType = [size, origin, type].filter(Boolean).map(cap).join(' ') || null;
  const keywords = Array.isArray(m.keywords) ? m.keywords.filter((k): k is string => typeof k === 'string' && !!k.trim()) : [];
  const level = typeof m.level === 'number' && Number.isFinite(m.level) ? m.level : null;
  const group = str(m.groupRole);
  const role = [group && group !== 'standard' ? cap(group) : '', cap(str(m.role))].filter(Boolean).join(' ') || null;
  const res = (list: unknown, word: string) => (Array.isArray(list) ? list : [])
    .map((r: unknown) => {
      const o = (r ?? {}) as { type?: unknown; value?: unknown };
      return typeof o.type === 'string' ? `${word} ${typeof o.value === 'number' && o.value ? `${o.value} ` : ''}${o.type}` : '';
    }).filter(Boolean);
  const immune = Array.isArray(m.immunities) ? m.immunities.filter((x): x is string => typeof x === 'string').map(x => `Immune ${x}`) : [];
  const defenses = [...res(m.resistances, 'Resist'), ...res(m.vulnerabilities, 'Vulnerable'), ...immune];
  const names = (list: unknown) => (Array.isArray(list) ? list : [])
    .map((p: unknown) => str((p as { name?: unknown } | null)?.name)).filter(Boolean);
  return {
    originType, keywords, level, role, defenses,
    powers: names(m.powers), traits: names(m.traits),
    knowledge: level != null ? { moderate: dcsForLevel(level).moderate, hard: dcsForLevel(level).hard } : null,
  };
}

/** The one-line hint beside the DM's boxes. */
export function knowledgeHint(f: CreatureFacts | null): string {
  if (!f?.knowledge) return 'Monster knowledge: a moderate DC of the creature\'s level tells its name, type and keywords; a hard DC its powers, resistances and vulnerabilities.';
  return `Monster knowledge (level ${f.level}): DC ${f.knowledge.moderate} tells its name, type and keywords; DC ${f.knowledge.hard} its powers, resistances and vulnerabilities.`;
}

/** The lines a viewer may read of a creature's steps (the token popup and the initiative row's tooltip). */
export function shownFacts(f: CreatureFacts | null, parts: Record<RevealPart, boolean>): Array<{ key: RevealPart; text: string }> {
  if (!f) return [];
  const out: Array<{ key: RevealPart; text: string }> = [];
  if (parts.origin && (f.originType || f.keywords.length)) out.push({ key: 'origin', text: [f.originType, f.keywords.length ? `(${f.keywords.join(', ')})` : ''].filter(Boolean).join(' ') });
  if (parts.levelRole && (f.level != null || f.role)) out.push({ key: 'levelRole', text: [f.level != null ? `Level ${f.level}` : '', f.role ?? ''].filter(Boolean).join(' ') });
  if (parts.defenses) out.push({ key: 'defenses', text: f.defenses.length ? f.defenses.join(', ') : 'No resistances, vulnerabilities or immunities' });
  if (parts.powers && (f.powers.length || f.traits.length)) out.push({ key: 'powers', text: [...f.traits, ...f.powers].join(', ') });
  return out;
}

// ── The log: a line about a creature as players may read it ───────────────────────────────────────────────────────────

export interface MaskedLine {
  /** The line with every unnamed creature's true name replaced by its shown name. */
  text: string;
  /** The line names a creature hidden from the players (a token they are not shown at all): the DM's eyes only. */
  aboutHidden: boolean;
  /** Something was replaced. */
  changed: boolean;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A line as players may read it. Names are matched whole, longest first, so "Goblin Archer" is not read as "Goblin".
 * A token hidden from the players makes the line the DM's only — unless a creature they can see bears the same name (a
 * Roll20 ambush twin). Two unnamed creatures sharing a true name read as "Unnamed creature" unless the writer said which
 * one the line is about (`about`, token ids).
 */
export function maskLine(
  text: string,
  tokens: ReadonlyArray<CreatureSubject & { hidden?: boolean }>,
  naming: CreatureNaming,
  about: readonly string[] = [],
  /** Put a hidden creature's name as this instead of keeping it (the line is still about a hidden creature). */
  hiddenAs: string | null = null,
): MaskedLine {
  const byName = new Map<string, { shown: Set<string>; named: boolean; preferred: string | null; hidden: boolean; visible: boolean }>();
  for (const t of tokens) {
    const name = (t.name ?? '').trim();
    if (name.length < 2) continue;
    const cur = byName.get(name) ?? { shown: new Set<string>(), named: false, preferred: null, hidden: false, visible: false };
    if (t.hidden && isSecretKeeper(t)) {
      cur.hidden = true;
      if (about.includes(t.id)) cur.preferred = null;
    } else {
      cur.visible = true;
      if (nameShown(t, naming)) cur.named = true; // one named twin: the name is no secret
      else {
        const s = shownName(t, naming);
        cur.shown.add(s);
        if (about.includes(t.id)) cur.preferred = s;
      }
    }
    byName.set(name, cur);
  }
  const names = [...byName.keys()].sort((a, b) => b.length - a.length);
  if (names.length === 0) return { text, aboutHidden: false, changed: false };
  // No lookbehind (Safari 16.0-16.3 cannot parse one): the character before a name is matched and put back.
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${names.map(escapeRe).join('|')})(?![\\p{L}\\p{N}])`, 'gu');
  let aboutHidden = false;
  let changed = false;
  const out = text.replace(re, (_m: string, lead: string, name: string) => lead + swap(name));
  function swap(whole: string): string {
    const e = byName.get(whole);
    if (!e) return whole;
    if (e.hidden && !e.visible) {
      aboutHidden = true;
      if (hiddenAs) { changed = true; return hiddenAs; }
      return whole;
    }
    if (e.named || e.shown.size === 0) return whole;
    const to = e.preferred ?? (e.shown.size === 1 ? [...e.shown][0] : 'Unnamed creature');
    if (to === whole) return whole;
    changed = true;
    return to;
  }
  return { text: out, aboutHidden, changed };
}
