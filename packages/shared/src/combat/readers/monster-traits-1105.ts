/**
 * 0.8.351 (lane O-ITEMS — rIfnIlKMjK16hZ7r8Y0A: Variable Resistance "only recognises the template's wording").
 * The compendium prints Variable Resistance two ways; the audit of the 206 production monsters that print it (2026-11-05):
 *
 *   (a) the MM3 triggered power — 85 monsters, read since 0.8.349 in all its spellings ("✦ 2/Encounter" or "✦ Encounter",
 *       "until it / he uses variable resistance again", "until he uses this power again", no "or until" clause at all, a
 *       shorter type list — "cold, fire, lightning, or thunder" on the oozes), save one: Darkness Given Hunger calls itself
 *       "the ooze" (its keyword, not its name), so its head was not understood (`monsterKeywordSubjects`).
 *   (b) the MM1/MM2 Resist line — 119 monsters: "Resist 15 variable (2/encounter)", "Resist 10 fire, 10 variable
 *       (1/encounter)", "Resist 20 variable (3/encounter; see Monster Manual)", "Resist psychic 10, variable 10
 *       (1/encounter)" (number after the word), "Resist 10 variable" (no count: once), "Resist 15 radiant; 15 variable
 *       (1/ encounter, acid, cold, fire, lightning, or poison only; see …)" (its own type list). The stat block parser
 *       kept it as a resistance of type "variable", which no damage ever matched: these fiends never resisted anything
 *       with it. MM1's glossary rule is the MM3 power (the creature picks the type after it takes damage of it; a later
 *       use changes it), so the line is lifted to that power: "Trigger: The <monster> takes acid, cold, fire, lightning,
 *       or thunder damage. Effect (Free Action): The <monster> gains resist N to the triggering damage type until the end
 *       of the encounter or until it uses variable resistance again", its uses per encounter the printed count.
 *   Not lifted (they stay as printed, a resistance no damage matches, and the sheet says so): Flux Slaad's "Resist 10
 *       variable; Vulnerable 10 variable" (a chaos rule of its own) and the Scathebeasts' "Resist 5 variable. Each time a
 *       scathebeast resists damage, its resistance to that damage type increases by 5" (a growing resistance).
 */
import type { Monster, MonsterPower } from '../../monsterTypes.js';

const DEFAULT_TYPES = 'acid, cold, fire, lightning, or thunder';

/** The monster with its Resist line's "N variable (K/encounter)" moved to the triggered power; the lifted powers' uses. */
export function liftVariableResistLine(m: Monster): { monster: Monster; uses: Map<string, number>; lifted: string[] } {
  const uses = new Map<string, number>();
  const rows = (m.resistances ?? []).filter(r => String(r.type).toLowerCase() === 'variable');
  if (rows.length === 0) return { monster: m, uses, lifted: [] };
  // A variable VULNERABILITY beside it is another rule (the flux slaad's), as is a resistance that grows.
  if ((m.vulnerabilities ?? []).some(v => String(v.type).toLowerCase() === 'variable')) return { monster: m, uses, lifted: [] };
  if ((m.traits ?? []).some(t => /\bVariable Resistance\b/i.test(t.name ?? ''))) return { monster: m, uses, lifted: [] };
  if ((m.powers ?? []).some(p => /\bVariable Resistance\b/i.test(p.name ?? ''))) return { monster: { ...m, resistances: (m.resistances ?? []).filter(r => !rows.includes(r)) }, uses, lifted: [] };
  const name = (m.name || 'creature').trim();
  // "Anthraxin the Devourer, Deathmask Dragon": the creature is named by the part before the comma (the whole name read
  // as two subjects).
  const short = name.split(',')[0].trim() || name;
  // A proper name ("Anthraxin the Devourer, …") is its own subject; a common one takes "The" ("The barlgura gains …").
  const subject = name.includes(',') ? short : `The ${short}`;
  const lifted: MonsterPower[] = [];
  for (const r of rows) {
    const id = `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-variable-resistance${lifted.length ? `-${lifted.length + 1}` : ''}`;
    const types = (r as { types?: string[] }).types?.length ? listOf((r as { types?: string[] }).types!) : DEFAULT_TYPES;
    lifted.push({
      id, name: 'Variable Resistance', actionType: 'triggered', usage: 'encounter', keywords: [],
      triggerCondition: `The ${short} takes ${types} damage.`, triggerAction: 'free', sortOrder: 900,
      effect: `${subject} gains resist ${r.value} to the triggering damage type until the end of the encounter or until it uses variable resistance again.`,
    } as MonsterPower);
    const n = Math.max(1, Number((r as { uses?: number }).uses ?? 1));
    if (n > 1) uses.set(id, n);
  }
  return { monster: { ...m, resistances: (m.resistances ?? []).filter(r => !rows.includes(r)), powers: [...(m.powers ?? []), ...lifted] }, uses, lifted: lifted.map(p => p.id) };
}

const listOf = (types: string[]): string => types.length <= 1 ? (types[0] ?? '') : `${types.slice(0, -1).join(', ')}, or ${types[types.length - 1]}`;

/**
 * "Trigger: The ooze takes cold, fire, lightning, or thunder damage. Effect (Free Action): The ooze gains resist 10 …" on
 * Darkness Given Hunger — a triggered power that calls its creature by one of its KEYWORDS ("ooze") rather than its name,
 * so neither the head nor the effect knew it as the creature itself. Such a power's two lines name the creature by its name
 * before they are read; a keyword that is also a word of the name, or any other power, is left alone.
 */
export function monsterKeywordSubjects(m: Monster): Monster {
  const nameWords = new Set((m.name ?? '').toLowerCase().split(/[^a-z']+/).filter(Boolean));
  const kws = (m.keywords ?? []).map(k => String(k).toLowerCase()).filter(k => /^[a-z]+$/.test(k) && !nameWords.has(k));
  if (!kws.length || !(m.powers ?? []).length) return m;
  const subjectRe = new RegExp(String.raw`^\s*The (${kws.join('|')})\b`, 'i');
  let changed = false;
  const powers = (m.powers ?? []).map(p => {
    if (p.actionType !== 'triggered' || !subjectRe.test(p.triggerCondition ?? '')) return p;
    const kw = subjectRe.exec(p.triggerCondition ?? '')![1];
    const any = new RegExp(String.raw`\bThe ${kw}\b`, 'gi');
    changed = true;
    const short = (m.name ?? '').split(',')[0].trim();
    const by = (m.name ?? '').includes(',') ? short : `The ${short}`;
    return { ...p, triggerCondition: (p.triggerCondition ?? '').replace(any, by), ...(p.effect ? { effect: p.effect.replace(any, by) } : {}) };
  });
  return changed ? { ...m, powers } : m;
}
