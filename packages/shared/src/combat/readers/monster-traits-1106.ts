/**
 * 0.8.353 (lane O-ITEMS2 — rIfnIlKMjK16hZ7r8Y0A: "the Monster Builder trait only recognises its template wording").
 * A homebrew monster's Variable Resistance trait, in the wordings the compendium prints (read on production 2026-11-06),
 * besides the 0.8.340 template (readers/monster-traits-1103):
 *
 *   MM3 POWER   "Trigger: The fiend takes acid, cold, fire, lightning, or thunder damage. Effect (Free Action): The fiend gains
 *               resist 10 to the triggering damage type until the end of the encounter or until it uses variable resistance
 *               again. ✦ 2/Encounter" (the power pasted into a trait) — the same triggered power.
 *   RESIST LINE "Resist 15 variable (2/encounter)", "Resist 10 variable", "15 variable (1/encounter, acid, cold, fire,
 *               lightning, or poison only)" — the MM1 glossary rule, the same power (its own type list when printed).
 *   SCATHEBEAST "Resist 5 variable. Each time a scathebeast resists damage, its resistance to that damage type increases by 5
 *               until the end of the encounter." (Scathebeast Calf, Adult, Bull, Giant, Watcher) — the variable resistance
 *               is lifted; the growth is a rule of its own the engine does not play: it stays on the trait as a by-hand
 *               line (the Start summary names it).
 *   FLUX SLAAD  "Resist 5 variable; Vulnerable 10 variable" / "Slaad Vulnerability Shift: A flux slaad starts the encounter
 *               with vulnerable 10 to one of the following six damage types, randomly determined …" — a random roll at the
 *               start and a vulnerability that moves when it is hit; recognised and left by hand on purpose (nothing is
 *               lifted: the slaad's resistance is not the chosen-type rule).
 */
import type { MonsterPower } from '../../monsterTypes.js';

const TYPES = String.raw`((?:[a-z]+,\s*)*[a-z]+,?\s*(?:or|and)\s+[a-z]+|[a-z]+)`;
const DEFAULT_TYPES = 'acid, cold, fire, lightning, or thunder';

export interface VariableTraitRead {
  /** The lifted triggered power (null for a shape recognised and left by hand). */
  power: MonsterPower | null;
  uses: number;
  /** What stays on the trait as printed, by hand ('' = nothing). */
  rest: string;
  shape: 'mm3' | 'resistLine' | 'scathebeast' | 'fluxSlaad';
}

function powerOf(id: string, name: string, monsterName: string, types: string, value: string, action: 'free' | 'none', renews: string): MonsterPower {
  return {
    id, name, actionType: 'triggered', usage: 'encounter', keywords: [], sortOrder: 900,
    triggerCondition: `The ${monsterName} takes ${types} damage.`, triggerAction: action,
    effect: `The ${monsterName} gains resist ${value} to the triggering damage type until the end of the encounter or until it uses ${renews} again.`,
  } as MonsterPower;
}

/** A Variable Resistance trait in one of the printed wordings above; null for any other trait. */
export function variableResistanceTrait1106(trait: { id?: string; name: string; description: string }, monsterName = 'creature'): VariableTraitRead | null {
  const text = (trait.description ?? '').replace(/\s+/g, ' ').trim();
  const name = trait.name.replace(/\s*\((?:heroic|paragon|epic)(?: tier)?\)\s*$/i, '').trim() || 'Variable Resistance';
  const id = `${trait.id ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-trait-power`;
  // FLUX SLAAD: recognised, by hand.
  if (/\bvulnerable \d+ to one of the following (?:\w+ )?damage types,? randomly determined\b/i.test(text) || /\bvulnerable \d+ variable\b/i.test(text)) {
    return { power: null, uses: 0, rest: text, shape: 'fluxSlaad' };
  }
  // MM3 POWER pasted into the trait.
  let m = new RegExp(String.raw`^(?:(\d)\s*\/\s*Encounter\s*[.;:]?\s*)?Trigger:\s*The [a-z' -]{2,40}? takes ${TYPES} damage\.?\s*Effect\s*\((Free|No) Action\)\s*:\s*The [a-z' -]{2,40}? gains resist (\d+) to the triggering damage type(?: until the end of the encounter)?(?:,?\s*or until (?:it|he|she) uses ([a-z' -]{3,40}?) again)?\.?(?:\s*✦?\s*(\d)\s*\/\s*Encounter\.?)?$`, 'i').exec(text);
  if (m) {
    const uses = Number(m[6] ?? m[1] ?? 1);
    return { power: powerOf(id, name, monsterName, m[2].replace(/\s+and\s+/i, ' or '), m[4], m[3].toLowerCase() === 'no' ? 'none' : 'free', m[5] ?? 'variable resistance'), uses, rest: '', shape: 'mm3' };
  }
  // RESIST LINE (with the scathebeast's growth after it).
  m = /^(?:Resist\s+)?(\d+)\s+variable(?:\s*\(\s*(\d)\s*\/\s*encounter(?:\s*[;,]\s*([^)]*?))?\s*\))?\s*[.;]?\s*(.*)$/i.exec(text);
  if (m) {
    const own = m[3] ? /^((?:[a-z]+,\s*)*[a-z]+,?\s*(?:or|and)\s+[a-z]+)(?:\s+only)?(?:\s*;.*)?$/i.exec(m[3].replace(/;?\s*see .*$/i, '').trim()) : null;
    const types = own ? own[1].replace(/\s+and\s+/i, ' or ') : DEFAULT_TYPES;
    const after = m[4].trim();
    const grows = /^Each time (?:a|an|the|this) [a-z' -]+? resists damage, its resistance to that damage type increases by (\d+) until the end of the encounter\.?$/i.exec(after);
    if (after && !grows) return null;
    return { power: powerOf(id, name, monsterName, types, m[1], 'free', 'variable resistance'), uses: Number(m[2] ?? 1), rest: grows ? after : '', shape: grows ? 'scathebeast' : 'resistLine' };
  }
  return null;
}
