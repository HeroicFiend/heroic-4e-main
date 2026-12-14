/**
 * Proficiency summary — the printable form of a character's proficiencies.
 *
 * The raw grant list is a firehose: a level-1 Fighter carries 71 proficiency
 * grants, because every category grant ("Military Melee") also grants each
 * weapon inside it. Printed verbatim that is four lines of PDF noise —
 * "The printout … lists a huge variety of proficiencies which are best
 * expressed by the Simple Melee, Military Melee, Simple Ranged, Military
 * Ranged etc… or specific weapons if the PC for some reason is limited to a
 * small selection" (D&D Discord).
 *
 * So: a held CATEGORY absorbs every proficiency it grants. That relationship
 * is read from the rules themselves (the Simple Ranged entry grants hand
 * crossbow, sling, crossbow, repeating crossbow, dejada) — nothing here
 * guesses which weapons are simple or military, and a weapon outside the four
 * categories (shuriken and the other superiors) is never absorbed.
 *
 * Pure and data-in/data-out so it can be tested without a store.
 */

/** One granted (or hand-added) proficiency. `id` is null for custom text. */
export interface ProficiencyEntry {
  id: string | null;
  name: string;
}

export interface ProficiencySummary {
  armor: string[];
  weapons: string[];
  implements: string[];
  /** Every proficiency name, uncollapsed — equipment checks read this. */
  raw: string[];
}

/**
 * Strip the wrapper the data writes proficiencies in:
 *   "Weapon Proficiency (Longsword)" → "longsword"
 *   "Shield Proficiency (Light)"     → "light shield"
 *   "Simple Melee"                   → "simple melee"
 * The greedy inner group keeps nested parens ("Dragontooth Shield (heroic
 * tier)") intact. Case is normalised down so a line reads as one sentence;
 * the caller capitalises the first entry.
 */
export function proficiencyLabel(name: string): string {
  const m = name.match(/^\s*(weapon|armor|armour|implement|shield)\s+proficiency\s*\((.+)\)\s*$/i);
  if (!m) return name.trim().toLowerCase();
  const inner = m[2].trim().toLowerCase();
  // "Shield Proficiency (Light)" alone reads as "light" in an armor line.
  if (/^shield$/i.test(m[1]) && !/shield/.test(inner)) return `${inner} shield`;
  return inner;
}

/**
 * The proficiency a picker OPTION would grant, or null when the option is not
 * a proficiency grant at all.
 *
 * (0.8.314 wave): White Lotus Dueling Expertise ("Gain an additional
 * implement") offered Rod and Wand to a warlock who is already proficient
 * with both. The options are per-type rows — "White Lotus Dueling Expertise
 * (Rod)", short description "You gain proficiency with the Rod implement" —
 * so the option's own id is NOT the proficiency id and the already-granted
 * filter never saw the overlap. This reads the type out of the row the same
 * way the sheet reads a proficiency's own name, off the DATA, so it works for
 * weapon and armor proficiency picks too.
 */
export function optionProficiencyToken(option: {
  name?: string | null; shortDescription?: string | null;
}): string | null {
  const name = (option.name ?? '').trim();
  const desc = (option.shortDescription ?? '').trim();
  // The description path only fires when the proficiency is ALL the row
  // grants — one sentence, nothing after it. A row that hands you a
  // proficiency AND something else (an expertise bonus, a power) is still
  // worth taking for the something else even when you have the proficiency,
  // so it must stay on offer (0.8.314 review). `[^.]` keeps the reading
  // inside the first sentence.
  const said = desc.match(
    /^you gain proficien(?:cy|t) (?:with|in) (?:the |a |an )?([^.]+?)(?: (?:implement|weapons?|armou?r|shield))?\.?$/i);
  if (said?.[1]) return said[1].trim().toLowerCase();
  // Otherwise: a row whose NAME is a proficiency and nothing else
  // ("Implement Proficiency (Rod)", "Armor Proficiency: Hide").
  const named = name.match(/^(?:weapon|armor|armour|implement|shield) proficiency\s*(?:\(([^)]+)\)|:\s*(.+))$/i);
  const inner = named?.[1] ?? named?.[2];
  if (inner) return inner.trim().toLowerCase();
  return null;
}

/** Every word the character's own proficiency list answers to, lowercase. */
export function heldProficiencyTokens(rawProficiencies: readonly string[]): Set<string> {
  const held = new Set<string>();
  for (const p of rawProficiencies) {
    const name = (p ?? '').trim();
    if (!name) continue;
    held.add(name.toLowerCase());
    held.add(proficiencyLabel(name));
  }
  return held;
}

/**
 * Drop picker options that would hand the character a proficiency it already
 * has. Options that are not proficiency grants are never touched, and the
 * group's own resolved pick is always kept (or it would vanish from its own
 * picker and read as unresolved).
 */
export function filterAlreadyProficient<T extends { id: string; name?: string | null; shortDescription?: string | null }>(
  options: readonly T[],
  rawProficiencies: readonly string[],
  keepId?: string | null,
): T[] {
  if (rawProficiencies.length === 0) return [...options];
  const held = heldProficiencyTokens(rawProficiencies);
  return options.filter(o => {
    if (o.id === keepId) return true;
    const token = optionProficiencyToken(o);
    if (!token) return true;
    return !(held.has(token) || held.has(`${token}s`) || (token.endsWith('s') && held.has(token.slice(0, -1))));
  });
}

function capitalizeFirst(list: string[]): string[] {
  if (list.length === 0) return list;
  const [head, ...rest] = list;
  return [head.charAt(0).toUpperCase() + head.slice(1), ...rest];
}

/** Classify by the proficiency KIND, not a bare substring — "Weapon
 *  Proficiency (Feral Armor Claw)" contains 'armor' and used to file itself
 *  under Armor (tracker p1HwsIji). */
function bucketOf(name: string): 'armor' | 'weapons' | 'implements' {
  const pl = name.toLowerCase();
  const isWeaponProf = pl.startsWith('weapon proficiency') || pl.includes('melee') || pl.includes('ranged');
  if (isWeaponProf) return 'weapons';
  if (pl.includes('implement')) return 'implements';
  if (pl.includes('armor') || pl.includes('armour') || pl.includes('shield')) return 'armor';
  return 'weapons';
}

/**
 * Collapse a granted-proficiency list into what a character sheet should print.
 *
 * @param entries   granted proficiencies, in grant order (duplicates fine)
 * @param umbrellas proficiency id → the proficiency ids that entry grants,
 *                  read straight from the loaded rules
 */
export function summarizeProficiencies(
  entries: readonly ProficiencyEntry[],
  umbrellas: ReadonlyMap<string, readonly string[]>,
): ProficiencySummary {
  // Dedupe by NAME (a feat-taken proficiency can also arrive via grants — the
  // Bastard sword doubled in the list, wave-2 gate note), keeping the first
  // id seen for that name.
  const seen = new Map<string, ProficiencyEntry>();
  for (const e of entries) {
    const name = (e.name ?? '').trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const prev = seen.get(key);
    if (!prev) seen.set(key, { id: e.id ?? null, name });
    else if (!prev.id && e.id) seen.set(key, { id: e.id, name: prev.name });
  }
  const list = [...seen.values()];
  const held = new Set(list.map(e => e.id).filter((id): id is string => !!id));

  // Everything a HELD umbrella covers, transitively. Only a held umbrella
  // absorbs: a rogue has no category, so dagger/short sword/shuriken/sling/
  // hand crossbow all survive.
  //
  // An umbrella that another held umbrella already covers is itself absorbed,
  // but the FIRST one standing is always kept — otherwise a pair of entries
  // that grant each other would delete the whole line.
  const covered = new Set<string>();
  const roots = new Set<string>();
  const walk = (id: string) => {
    for (const kid of umbrellas.get(id) ?? []) {
      if (covered.has(kid)) continue;
      covered.add(kid);
      walk(kid);
    }
  };
  for (const e of list) {
    if (!e.id || !umbrellas.has(e.id) || covered.has(e.id)) continue;
    roots.add(e.id);
    walk(e.id);
  }

  const kept = list.filter(e => !e.id || roots.has(e.id) || !covered.has(e.id));

  // Categories lead the line, then whatever the categories do not cover —
  // "Simple melee, military melee, simple ranged, military ranged, shuriken".
  const isCategory = (e: ProficiencyEntry) => !!e.id && umbrellas.has(e.id);
  const ordered = [...kept.filter(isCategory), ...kept.filter(e => !isCategory(e))];

  const out: Record<'armor' | 'weapons' | 'implements', string[]> = { armor: [], weapons: [], implements: [] };
  for (const e of ordered) {
    const label = proficiencyLabel(e.name);
    const bucket = out[bucketOf(e.name)];
    if (!bucket.includes(label)) bucket.push(label);
  }

  return {
    armor: capitalizeFirst(out.armor),
    weapons: capitalizeFirst(out.weapons),
    implements: capitalizeFirst(out.implements),
    raw: list.map(e => e.name),
  };
}
