/**
 * Companion stat blocks (summoned creatures, elemental companions, fey beast
 * companions) read into a structured shape.
 *
 * Discord #site-help, on "Air Archon Grunt" from a phone: the whole
 * block came out as one paragraph — "AIR ARCHON GRUNT Summoned Creature
 * Medium elemental humanoid (air) HP your bloodied value; Healing Surges
 * none… Defenses… Speed… TRAITS… STANDARD ACTION…". The data is not to
 * blame: the description carries CR (0x0D) line breaks, and HTML collapses a
 * bare CR to a single space, so every line ran together.
 *
 * The monster parser next door reads HTML (`<h1 class="monster">`, bodytable
 * rows); these are plain text with CR separators and a different grammar, so
 * this is its own small reader. It is deliberately conservative: if the text
 * does not carry BOTH a recognisable stat line and at least one action
 * section, `parseCompanionBlock` returns null and the caller keeps showing
 * the original text rather than inventing structure.
 *
 * 54 of the corpus's 104 companion entries use this shape; the other 50 are
 * beast-companion entries whose numbers live in `fields` and already render
 * as a details list.
 */

import { behind, LookbehindFree } from '@heroic4e/shared/rules/lookbehindFree.js';

/** A labelled line inside a power ("Attack:", "Hit:", "Effect:"…). */
export interface CompanionPowerLine {
  /** "Attack" / "Hit" / null for plain prose. */
  label: string | null;
  text: string;
  /** Indented riders ("Level 21: 2d8 …") hang off the line above. */
  indent: boolean;
}

export interface CompanionPower {
  name: string;
  /** Power-type glyph the print shows as an icon; the export flattens it to a letter. */
  icon: 'aura' | 'melee' | 'ranged' | 'close' | 'area' | null;
  /** Keywords carried in the name line: "(teleportation)". */
  keywords: string | null;
  /** "At-Will", "Aura 2", "Encounter", "1/round"… */
  tags: string[];
  lines: CompanionPowerLine[];
}

export interface CompanionSection {
  /** "TRAITS", "STANDARD ACTIONS", "MINOR ACTIONS"… (normalised for display). */
  heading: string;
  powers: CompanionPower[];
}

export interface CompanionStatRow {
  /** "HP", "Defenses", "Speed", "Initiative", "Perception"… */
  label: string | null;
  value: string;
}

export interface CompanionBlock {
  name: string;
  /** "Summoned Creature", "Fey Beast Companion", "Elemental Companion". */
  subtitle: string | null;
  /** "Medium elemental humanoid (air)". */
  typeLine: string | null;
  stats: CompanionStatRow[];
  sections: CompanionSection[];
  /** "Str 14 ✦ Dex 20 ✦ Wis 14" flattened to label/value pairs. */
  abilities: CompanionStatRow[];
}

/** Section headings the print uses, mapped to what we show. */
const SECTION_HEADINGS: Record<string, string> = {
  TRAITS: 'Traits',
  TRAIT: 'Traits',
  STANDARD: 'Standard Actions',
  'STANDARD ACTIONS': 'Standard Actions',
  'STANDARD ACTION': 'Standard Actions',
  MOVE: 'Move Actions',
  'MOVE ACTIONS': 'Move Actions',
  'MOVE ACTION': 'Move Actions',
  MINOR: 'Minor Actions',
  'MINOR ACTIONS': 'Minor Actions',
  'MINOR ACTION': 'Minor Actions',
  FREE: 'Free Actions',
  'FREE ACTIONS': 'Free Actions',
  TRIGGERED: 'Triggered Actions',
  'TRIGGERED ACTIONS': 'Triggered Actions',
  OPPORTUNITY: 'Opportunity Actions',
  'OPPORTUNITY ACTIONS': 'Opportunity Actions',
  'OTHER ACTIONS': 'Other Actions',
};

/** Leading words that start a statistics line rather than prose. */
const STAT_LABELS = [
  'HP', 'Hit Points', 'Initiative', 'Defenses', 'Speed', 'Perception', 'Senses',
  'Immune', 'Resist', 'Vulnerable', 'Regeneration', 'Saving Throws',
  'Action Points', 'Action Point', 'Alignment', 'Languages', 'Skills',
  'Healing Surges', 'Space', 'Reach',
];

/** Labelled lines inside a power body. */
const LINE_LABELS = [
  'Attack', 'Hit', 'Miss', 'Effect', 'Trigger', 'Requirement', 'Requirements',
  'Special', 'Aftereffect', 'Secondary Attack', 'Secondary Target', 'Target',
  'Targets', 'Prerequisite', 'Sustain Minor', 'Sustain Move', 'Sustain Standard',
  'Sustain Free', 'Attack Technique', 'Opportunity Attack', 'First Failed Saving Throw',
];

/** The print's ◆ bullet survives the export as a bare capital F (Wingdings).
 *
 *  0.8.351 (O-OPS-B): no lookbehind at all now — the "F after a space" test
 *  is `lookbehindFree`'s, so Safari 16.0–16.3 reads the same bullets as every
 *  other browser (before, it fell back to a pattern that also ate the space). */
const BULLET_GLYPHS = '[\\u2726\\u25c6\\u2666]';
const BULLET: RegExp = new LookbehindFree([
  [new RegExp(BULLET_GLYPHS)],
  [/F(?=\s)/, behind(/\s$/, 1)],
], 'g');

const ABILITY_NAMES = ['Str', 'Dex', 'Con', 'Int', 'Wis', 'Cha'];

function splitColumns(line: string): string[] {
  // The export separates a line's print COLUMNS with runs of tabs:
  // "HP your bloodied value\t\t\t\tInitiative equal to yours".
  return line.split(/\t+/).map(s => s.trim()).filter(Boolean);
}

function normalizeHeading(line: string): string | null {
  const key = line.trim().replace(/\s+/g, ' ').toUpperCase();
  return SECTION_HEADINGS[key] ?? null;
}

function matchStatLabel(text: string): CompanionStatRow | null {
  for (const label of STAT_LABELS) {
    if (text.length > label.length && text.slice(0, label.length) === label
      && /[\s:]/.test(text[label.length])) {
      return { label, value: text.slice(label.length).replace(/^[\s:]+/, '').trim() };
    }
  }
  // "AC 15, Fortitude 13, Reflex 13, Will 13" prints under a Defenses header
  // on some blocks and stands alone on others — it is always the defences.
  if (/^AC\s+\d/.test(text)) return { label: 'Defenses', value: text };
  return null;
}

function parseAbilityLine(text: string): CompanionStatRow[] | null {
  const stripped = text.replace(BULLET, '*');
  const parts = stripped.split(/\s*[*·;]\s*/).map(s => s.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const rows: CompanionStatRow[] = [];
  for (const part of parts) {
    const m = /^(Str|Dex|Con|Int|Wis|Cha)\s+([-+]?\d+.*)$/.exec(part);
    if (!m) return null;
    rows.push({ label: m[1], value: m[2].trim() });
  }
  return rows.length > 0 && rows.every(r => ABILITY_NAMES.includes(r.label!)) ? rows : null;
}

function iconFor(letter: string): CompanionPower['icon'] {
  switch (letter.toUpperCase()) {
    case 'O': return 'aura';
    case 'M': return 'melee';
    case 'R': return 'ranged';
    case 'C': return 'close';
    case 'A': return 'area';
    default: return null;
  }
}

/**
 * A power's name line: an optional glyph letter, the name, optional
 * parenthesised keywords, then usage/aura tags separated by the ◆ bullet or
 * a double space.
 *
 *   "O Gift of Wind Aura 2"
 *   "M Standard Action F At-Will"
 *   "Blinking Bite (teleportation)  At-Will"
 *   "Fluttering Form"
 */
export function parsePowerNameLine(raw: string): CompanionPower {
  let text = raw.trim();
  let icon: CompanionPower['icon'] = null;

  // Single-letter glyph, space, then the name. "Minor Action" must NOT be
  // read as glyph M — the letter only counts when it stands alone.
  const glyph = /^([OMRCAomrca])\s+(?=\S)/.exec(text);
  if (glyph) {
    icon = iconFor(glyph[1]);
    text = text.slice(glyph[0].length);
  }

  let tagText = '';
  const bulleted = text.split(BULLET);
  if (bulleted.length > 1) {
    text = bulleted[0].trim();
    tagText = bulleted.slice(1).join(' ✦ ').trim();
  } else {
    const gap = /\s{2,}/.exec(text);
    if (gap) {
      tagText = text.slice(gap.index + gap[0].length).trim();
      text = text.slice(0, gap.index).trim();
    }
  }

  // "Gift of Wind Aura 2" / "Blinking Pack Aura 1" — the aura size rides the
  // name with a single space, so it needs its own pull.
  const aura = /\s(Aura\s+\d+)\s*$/.exec(text);
  if (aura) {
    tagText = tagText ? `${aura[1]} ✦ ${tagText}` : aura[1];
    text = text.slice(0, aura.index).trim();
  }
  // Same for a trailing usage the print ran into the name.
  const usage = /\s(At-Will|Encounter|Daily|Recharge\b.*)$/.exec(text);
  if (usage) {
    tagText = tagText ? `${usage[1]} ✦ ${tagText}` : usage[1];
    text = text.slice(0, usage.index).trim();
  }

  let keywords: string | null = null;
  const kw = /\s*\(([^)]*)\)\s*$/.exec(text);
  if (kw && !/^\d/.test(kw[1])) {
    keywords = kw[1].trim();
    text = text.slice(0, kw.index).trim();
  }

  const tags = tagText
    .split(/\s*✦\s*/)
    .map(t => t.trim())
    .filter(Boolean);

  return { name: text, icon, keywords, tags, lines: [] };
}

function parseBodyLine(raw: string): CompanionPowerLine {
  const indent = /^[\t ]/.test(raw);
  const text = raw.trim();
  for (const label of LINE_LABELS) {
    if (text.length > label.length && text.slice(0, label.length) === label && text[label.length] === ':') {
      return { label, text: text.slice(label.length + 1).trim(), indent };
    }
  }
  // "Level 21: 2d8 + …" — a level rider, labelled by its own level.
  const lvl = /^(Level\s+\d+)\s*:\s*/.exec(text);
  if (lvl) return { label: lvl[1], text: text.slice(lvl[0].length).trim(), indent: true };
  return { label: null, text, indent };
}

/**
 * Read a companion entry's description into a stat block, or null when the
 * text is not one (beast companions, plain prose, anything unexpected).
 */
export function parseCompanionBlock(
  name: string,
  description: string | null | undefined,
): CompanionBlock | null {
  if (!description) return null;
  // Only the CR-separated export dialect. Anything already carrying markup is
  // somebody else's job.
  if (/<[a-z][^>]*>/i.test(description)) return null;

  const rawLines = description.split(/\r\n|\r|\n/);
  if (rawLines.length < 4) return null;

  const block: CompanionBlock = {
    name, subtitle: null, typeLine: null, stats: [], sections: [], abilities: [],
  };

  // ── Header: "AIR ARCHON GRUNT\t\tSummoned Creature" ────────
  let i = 0;
  const headCols = splitColumns(rawLines[0] ?? '');
  if (headCols.length > 0) {
    // The name is echoed in caps; keep the entry's own casing.
    if (headCols[1]) block.subtitle = headCols[1];
    i = 1;
  }
  while (i < rawLines.length && rawLines[i].trim() === '') i++;

  // ── Type line, then the statistics ────────────────────────
  let section: CompanionSection | null = null;
  let power: CompanionPower | null = null;
  let sawStat = false;
  let afterBlank = true;

  for (; i < rawLines.length; i++) {
    const raw = rawLines[i];
    if (raw.trim() === '') { afterBlank = true; continue; }

    const heading = normalizeHeading(raw);
    if (heading) {
      // The print repeats "STANDARD" above each standard-action power
      // (Quasit Companion has two); one heading per kind is enough.
      const last = block.sections[block.sections.length - 1];
      section = last && last.heading === heading ? last : { heading, powers: [] };
      if (section !== last) block.sections.push(section);
      power = null;
      afterBlank = true;
      continue;
    }

    const cols = splitColumns(raw);

    if (!section) {
      // Still in the header: type line first, then statistics.
      if (!block.typeLine && !matchStatLabel(cols[0] ?? '')) {
        block.typeLine = cols.join(' ✦ ');
        continue;
      }
      for (const col of cols) {
        const stat = matchStatLabel(col);
        if (stat) { block.stats.push(stat); sawStat = true; }
        else block.stats.push({ label: null, value: col });
      }
      continue;
    }

    // Inside a section: a new power starts after a blank line or right
    // under the heading; everything else is that power's body.
    const abilities = parseAbilityLine(raw);
    if (abilities) { block.abilities.push(...abilities); power = null; continue; }

    // Trailing statistics print BELOW the sections on some blocks
    // ("Alignment: Chaotic Evil\t\tLanguages: Abyssal, Common") — they are
    // the creature's, not the last power's.
    const trailingStats = cols.map(matchStatLabel);
    if (cols.length > 0 && trailingStats.every(Boolean)) {
      block.stats.push(...(trailingStats as CompanionStatRow[]));
      power = null;
      continue;
    }

    if (afterBlank || !power) {
      power = parsePowerNameLine(raw);
      section.powers.push(power);
      afterBlank = false;
      continue;
    }
    power.lines.push(parseBodyLine(raw));
  }

  // The defences sometimes print as a header line with the modifier note and
  // the numbers underneath; fold the note into the numbers.
  mergeDefenseNote(block.stats);

  // Trailing ability scores may arrive before any section (short blocks).
  if (block.abilities.length === 0) {
    for (let k = block.stats.length - 1; k >= 0; k--) {
      const ab = parseAbilityLine(block.stats[k].value);
      if (!ab || block.stats[k].label) break;
      block.abilities.unshift(...ab);
      block.stats.splice(k, 1);
    }
  }

  // Conservative: without BOTH real statistics and at least one action
  // section this is prose, and prose renders better as prose.
  if (!sawStat || block.sections.length === 0) return null;
  return block;
}

function mergeDefenseNote(stats: CompanionStatRow[]): void {
  for (let k = 0; k < stats.length - 1; k++) {
    const here = stats[k];
    const next = stats[k + 1];
    if (here.label !== 'Defenses' || next.label !== 'Defenses') continue;
    // "(Add your level to each defense)" + "AC 15, Fortitude 13, …"
    if (/^\(/.test(here.value) && /^AC\s/.test(next.value)) {
      next.value = `${next.value} ${here.value}`;
      stats.splice(k, 1);
      k--;
    }
  }
}

/** Plain-text render, for the entry page's copy-as-text button. */
export function companionBlockToText(block: CompanionBlock): string {
  const out: string[] = [];
  out.push(block.subtitle ? `${block.name} — ${block.subtitle}` : block.name);
  if (block.typeLine) out.push(block.typeLine);
  for (const s of block.stats) out.push(s.label ? `${s.label} ${s.value}` : s.value);
  for (const section of block.sections) {
    out.push('', section.heading);
    for (const p of section.powers) {
      const head = [p.name, p.keywords ? `(${p.keywords})` : '', p.tags.join(' ✦ ')]
        .filter(Boolean).join(' ');
      out.push(head);
      for (const ln of p.lines) {
        out.push(`${ln.indent ? '    ' : '  '}${ln.label ? `${ln.label}: ` : ''}${ln.text}`);
      }
    }
  }
  if (block.abilities.length > 0) {
    out.push('', block.abilities.map(a => `${a.label} ${a.value}`).join(' ✦ '));
  }
  return out.join('\n');
}
