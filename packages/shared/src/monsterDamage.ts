import type { MonsterDamagePacket, MonsterDamagePart } from './monsterTypes.js';

const TYPES = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';
const TERM = new RegExp('^\\s*(\\d+d\\d+(?:\\s*[+-]\\s*\\d+)?|\\d+)(?:\\s+((?:' + TYPES + ')(?:\\s+and\\s+(?:' + TYPES + '))*))?(?:\\s+(damage)\\b)?', 'i');
// The separator is printed both ways: "1d8+6 damage plus 1d6 lightning damage" and
// "1d6+5 damage, plus 1d6 poison damage" (Spitting Troll, Adult Blue Dragon's Gore,
// the Fish-Men of Dagon rows, Bluespawn Godslayer). The comma is punctuation, not a
// clause boundary, so it must not end the additive line.
const PLUS = /^\s*,?\s*plus\s+/i;

/** Scan "TERM [damage] plus TERM [damage] ..." from the start of `text`.
 *
 * pass69: the corpus writes the word "damage" after the BASE as often as it saves
 * it for the end - "1d8+6 damage plus 1d6 lightning damage" (Copper Guard, the
 * dragons' bites, Fire Giant Icefist, Vlaakith, Oni Thunderer, Lava Gorgon) is the
 * majority shape, and "1d8+6 plus 3 force damage" the one pass44 first met. The
 * original reader took the FIRST "damage" as the end of the clause, so the majority
 * shape parsed as a single term, failed the two-term floor and fell back to the
 * legacy merge that types the whole hit with the rider's type. "damage" is now
 * accepted after every term.
 *
 * `needsDamage` decides where the parse stops: the last term that actually said
 * "damage" for a hit clause, which must end in the word, and every term inside a
 * critical clause, which prints none. Whatever follows is rider text and is left
 * verbatim - a qualifier is never shortened into a success. Fewer than two terms is
 * not this additive family and is left entirely to the existing importer/compiler,
 * so a lone "2d8 psychic and necrotic damage" stays one quantity of two types. */
function scanParts(text: string, needsDamage: boolean): { parts: MonsterDamagePart[]; end: number } | null {
  const parts: MonsterDamagePart[] = [];
  let best: { parts: MonsterDamagePart[]; end: number } | null = null;
  let i = 0;
  for (;;) {
    const m = TERM.exec(text.slice(i));
    if (!m) break;
    parts.push({ expression: m[1].replace(/\s+/g, '').toLowerCase(), types: m[2]?.toLowerCase().split(/\s+and\s+/) ?? [] });
    i += m[0].length;
    if (m[3] || !needsDamage) best = { parts: [...parts], end: i };
    const plus = PLUS.exec(text.slice(i));
    if (!plus) break;
    i += plus[0].length;
  }
  return best && best.parts.length >= 2 ? best : null;
}

/** An ATTACK-roll qualifier printed ahead of the damage clause, as a parenthetical
 * or a semicolon-terminated lead-in:
 *   "(+15 on opportunity attacks)1d8 damage plus 1d8 radiant damage"   (Deva Seer)
 *   "(with a +1 bonus to the attack roll for each adjacent ally)2d8+17 plus 5 necrotic damage"
 *   "with a +1 bonus to the attack roll for each adjacent ally; 2d8 + 16 plus 5 necrotic damage"
 * It belongs to the attack, not the damage, and the reader used to stop dead on it -
 * dropping an epic monster's whole base damage into the legacy merge, which is a wrong
 * number in play. It is consumed ONLY when it cannot itself be a damage quantity (no
 * dice expression, no "damage" in it), and handed back so the compiler carries it as
 * an attack note rather than losing it. */
const LEAD = /^\s*(?:\(([^)]*)\)|([^;()]{1,160});)\s*/;
function leadingQualifier(text: string): { note: string; end: number } | null {
  const m = LEAD.exec(text);
  if (!m) return null;
  const note = (m[1] ?? m[2] ?? '').trim();
  if (!note || /\d+d\d+|\bdamage\b/i.test(note)) return null;
  return { note, end: m[0].length };
}

/** A leading "1d8+6 plus 3 force damage (critical 1d8+14 plus 3 force)" or
 * "1d8+6 damage plus 1d6 lightning damage", optionally behind an attack qualifier.
 * Do not borrow the power keyword for the untyped base or erase rider text.
 * Nonmatching text is left entirely to the existing importer/compiler. */
export function parseMonsterDamagePacket(text: string | null | undefined): MonsterDamagePacket | null {
  if (!text) return null;
  let scan = scanParts(text, true);
  let leadQualifier: string | undefined;
  let offset = 0;
  if (!scan) {
    const lead = leadingQualifier(text);
    if (!lead) return null;
    const after = scanParts(text.slice(lead.end), true);
    if (!after) return null;
    leadQualifier = lead.note; offset = lead.end; scan = after;
  }
  // Offsets stay absolute in `text`, so sourceText still covers the qualifier and the
  // live-text walk in compileMonster keeps lining up.
  let end = offset + scan.end;
  let criticalParts: MonsterDamagePart[] | undefined;
  const crit = /^\s*\(\s*crit(?:ical)?\s+([^)]*)\)/i.exec(text.slice(end));
  if (crit) {
    // The WHOLE printed clause must be consumed. "(crit 1d8+14 plus 3 force while
    // bloodied)" is not a critical this can run, and dropping its condition would be
    // worse than leaving the clause in the remainder to be diagnosed.
    const inner = crit[1].trim();
    const parsed = scanParts(inner, false);
    if (parsed && parsed.end === inner.length) { criticalParts = parsed.parts; end += crit[0].length; }
  }
  return {
    parts: scan.parts,
    ...(criticalParts ? { criticalParts } : {}),
    ...(leadQualifier ? { leadQualifier } : {}),
    sourceText: text.slice(0, end), remainder: text.slice(end),
  };
}

/** RC223/402: each printed quantity keeps the types it was printed with - an
 * untyped base is untyped, and a stated extra type is the "unless otherwise noted"
 * exception, not a type the whole hit borrows. Quantities that carry the SAME type
 * set are one quantity of that type ("2d6 fire plus 1d6 fire" is 2d6+1d6 fire);
 * differently typed ones stay apart so a resistance can reach one without the other.
 * Printed order is preserved, so the first group is the attack's base damage.
 * Returns [] for anything this bounded family cannot express, leaving the text to
 * the existing importer/compiler rather than shortening it into a success. */
export function monsterDamageGroups(parts: MonsterDamagePart[]): Array<{dice: string; types: string[]}> {
  const out: Array<{dice: string; types: string[]}> = [];
  for (const part of parts) {
    if (!/^(?:\d+d\d+(?:[+-]\d+)?|\d+)$/i.test(part.expression)) return [];
    const types = [...new Set(part.types.map(t => t.toLowerCase()))].sort();
    const key = JSON.stringify(types);
    const at = out.find(g => JSON.stringify(g.types) === key);
    if (at) at.dice = `${at.dice}+${part.expression}`;
    else out.push({ dice: part.expression, types });
  }
  return out;
}
