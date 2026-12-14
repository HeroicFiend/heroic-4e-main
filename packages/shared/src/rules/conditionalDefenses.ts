/**
 * Update 2 (W1-PENALTY; tracker 25U2YC6U — owed from 0.8.354: "the +2 defenses with combat advantage feat is
 * unread"): a character's CONDITIONAL defense bonuses at the by-hand campaign table.
 *
 * The builder already holds them: a rule such as Defensive Advantage's
 *     statadd AC +2, condition "when you have combat advantage"
 * (PHB p.203 — "When you have combat advantage against an enemy, you gain a +2 bonus to AC against that enemy's
 * attacks") lands in the build's stat bonuses with its condition as prose, and is kept OUT of the sheet's AC because
 * nobody at the sheet can say whether it holds. The table can, for the conditions it can see. So:
 *   - the save stamp carries every such bonus to the four defenses (`conditionalDefensesStamp`), whatever its words;
 *   - the table reads the condition (`readDefenseCondition`) and, for one it can judge, adds the bonus to the defense
 *     an attack is compared against and names it on the roll's line (`conditionalDefenseFor`).
 * A condition the table cannot judge adds nothing and is not guessed.
 *
 * Pure — no Vue, no store. Tested in tests/unit/u2-conditional-defenses.test.ts.
 */

export type TableDefenseKey = 'ac' | 'fortitude' | 'reflex' | 'will';

export interface ConditionalDefenseStamp {
  defense: TableDefenseKey;
  value: number;
  /** The bonus type as the rule gave it ("feat", "power"); absent = untyped. */
  type?: string;
  /** The feat, feature or item the bonus is from. */
  source: string;
  /** The rule's own condition, as printed in the data. */
  condition: string;
}

const STAT_TO_KEY: Record<string, TableDefenseKey> = {
  'AC': 'ac', 'Fortitude Defense': 'fortitude', 'Reflex Defense': 'reflex', 'Will Defense': 'will',
};
const WORD: Record<TableDefenseKey, string> = { ac: 'AC', fortitude: 'Fortitude', reflex: 'Reflex', will: 'Will' };

interface BuildBonus { value: number; type?: string | null; source: string; conditional?: string | null }

/**
 * The build's conditional defense bonuses for the save stamp. Only a bonus whose condition is prose throughout: one
 * that also carries a machine part (`wearing:` / `not-wearing:`, which the builder resolves itself) is left to the
 * builder — its prose half is not enough to say the bonus is owed.
 */
export function conditionalDefensesStamp(statBonuses: ReadonlyMap<string, ReadonlyArray<BuildBonus>> | null | undefined): ConditionalDefenseStamp[] {
  const out: ConditionalDefenseStamp[] = [];
  if (!statBonuses) return out;
  for (const [stat, key] of Object.entries(STAT_TO_KEY)) {
    for (const b of statBonuses.get(stat) ?? []) {
      const parts = (b.conditional ?? '').split(';').map(s => s.trim()).filter(Boolean);
      if (!parts.length || parts.some(p => /^(not-)?wearing:/.test(p))) continue;
      if (!Number.isFinite(b.value) || b.value === 0) continue;
      const type = (b.type ?? '').trim().toLowerCase();
      out.push({ defense: key, value: b.value, ...(type && type !== 'untyped' ? { type } : {}), source: b.source, condition: parts.join('; ') });
    }
  }
  return out;
}

/** The conditions the by-hand table can judge. */
export type DefenseConditionKind = 'caAgainstAttacker' | 'bloodied';

/** Read a rule's printed condition. null = the table cannot judge it (it adds nothing). */
export function readDefenseCondition(condition: string | null | undefined): DefenseConditionKind | null {
  const s = (condition ?? '').trim().toLowerCase().replace(/[.’']/g, m => (m === '.' ? '' : "'")).replace(/\s+/g, ' ');
  if (/^(?:when|while|if|whenever) you have combat advantage(?: against (?:the attacker|the attacking enemy|that enemy|the enemy|an enemy|it))?$/.test(s)) return 'caAgainstAttacker';
  if (/^(?:when|while|if|whenever) (?:you are |you're )?bloodied$/.test(s)) return 'bloodied';
  return null;
}

/** What the table can see at the moment of the attack. Asked only for a condition some bonus names. */
export interface DefenseFacts {
  /** The defender has combat advantage against the creature attacking it. */
  caAgainstAttacker: () => boolean;
  /** The defender is bloodied. */
  bloodied: () => boolean;
}

export interface ConditionalDefenseResult {
  /** What to add to the defense compared. */
  total: number;
  /** "Defensive Advantage +2 AC" — empty when nothing applies. */
  note: string;
}

/**
 * The conditional bonuses that hold right now for one defense. Untyped bonuses add; of several bonuses of one named
 * type only the largest counts (the stacking rule, among these bonuses — the table does not know the types already
 * inside the sheet's number).
 */
export function conditionalDefenseFor(
  stamp: ReadonlyArray<ConditionalDefenseStamp> | null | undefined,
  key: TableDefenseKey,
  facts: DefenseFacts,
): ConditionalDefenseResult {
  const holding: ConditionalDefenseStamp[] = [];
  const asked: Partial<Record<DefenseConditionKind, boolean>> = {};
  for (const b of stamp ?? []) {
    if (b.defense !== key) continue;
    const kind = readDefenseCondition(b.condition);
    if (!kind) continue;
    if (asked[kind] === undefined) asked[kind] = !!facts[kind]();
    if (asked[kind]) holding.push(b);
  }
  if (!holding.length) return { total: 0, note: '' };
  const kept: ConditionalDefenseStamp[] = [];
  const bestOfType = new Map<string, ConditionalDefenseStamp>();
  for (const b of holding) {
    if (!b.type || b.value < 0) { kept.push(b); continue; }
    const best = bestOfType.get(b.type);
    if (!best || b.value > best.value) bestOfType.set(b.type, b);
  }
  kept.push(...bestOfType.values());
  const total = kept.reduce((n, b) => n + b.value, 0);
  const sign = (n: number): string => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);
  return { total, note: kept.map(b => `${b.source} ${sign(b.value)} ${WORD[key]}`).join(', ') };
}
