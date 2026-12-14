/**
 * 0.8.351 (B-HBW2, the 0.8.349 owed item): every place in the code that READS a `modify` rule — one row per reader.
 *
 * "Homebrew rules to apply by hand" (utils/homebrewModifyReminders.ts) lists the homebrew `modify` rules the builder
 * does not apply. In 0.8.349 that classifier was a hand-kept list of field names, so a new reader (a feature that
 * starts applying, say, a power's Range) left its rules listed "by hand" until someone remembered the list. The list
 * is this registry now, and tests/unit/modify-readers-registry-1105.test.ts scans the client and shared sources for
 * every comparison of a rule's field to a literal name (`field === 'Keywords'`, `mod.field.trim() === 'Power Usage'`):
 * each one must be a field some row here reads, or be named in that test's short list of comparisons that are not
 * modify readers. Adding a reader without a row fails the test.
 *
 * A row says which fields it reads (lowercased, as the code compares them) and, for a reader that takes only some
 * shapes of a field, which ones (`applies`). The classifier is "some row reads this field and applies to this rule".
 */

/** A modification as the interpreter collects it (CharacterEvalContext.modifications). */
export interface ModifyLike {
  targetName?: string | null;
  targetType?: string | null;
  field?: string | null;
  value?: string | null;
  listAddition?: string | null;
  selectTarget?: string | null;
  sourceEntryId: string;
}

export interface ModifyReader {
  /** A stable key, for the test's report. */
  id: string;
  /** Where the code reads it (file and function), so a reader is easy to find from here. */
  where: string;
  /** The `modify` Field names this reader keys on, lowercased. */
  fields: string[];
  /** Does this reader apply THIS rule? Absent = every rule with one of `fields`. */
  applies?: (m: ModifyLike) => boolean;
}

const lower = (v: unknown): string => String(v ?? '').trim().toLowerCase();
const onNamedPower = (m: ModifyLike): boolean => {
  const target = lower(m.targetName);
  return !!target && target !== 'this' && (!m.targetType || /^power$/i.test(String(m.targetType)));
};

export const MODIFY_READERS: readonly ModifyReader[] = [
  {
    id: 'power-text-additions',
    where: 'utils/powerTextAdditions.ts collectPowerTextAdditions — a line on the power card',
    fields: ['added text', 'reminder'],
  },
  {
    id: 'class-skills',
    where: 'stores/builder-v3.ts universalClassSkills',
    fields: ['universalclassskill'],
  },
  {
    id: 'weapliments',
    where: 'interpreter/context.ts resolveWeapliments; stores/builder-v3.ts implementGrantTargets; '
      + 'composables/usePowerUsage.ts, utils/weaplimentRules.ts; composables/usePowerMath.ts weaponEquivKey',
    fields: ['_implementforpower', '_implementforclass', '_implementequiv', '_implementasclass', 'weaponequiv'],
  },
  {
    id: 'powerstat-keywords',
    where: 'interpreter/context.ts (power stat keywords)',
    fields: ['_powerstatkeywords'],
  },
  {
    id: 'power-usage',
    where: 'interpreter/context.ts power slots (a picked power\'s usage); combat/compilePcPower.ts applyPowerFieldModifications',
    fields: ['power usage'],
  },
  {
    id: 'keyword-additions',
    where: 'stores/builder-v3.ts powerKeywordAdditions (Arcane Admixture / Rattling Exploit shapes)',
    fields: ['keywords'],
    applies: m => !!m.listAddition,
  },
  {
    id: 'unarmed-die',
    where: 'utils/unarmedAttack.ts unarmedDie',
    fields: ['damage'],
    applies: m => lower(m.targetName) === 'unarmed attack' && /^\d*d\d+$/i.test(String(m.value ?? '').trim()),
  },
  {
    id: 'close-area-choice',
    where: 'composables/usePowerUsage.ts optionalCloseAreaAttackType ("Close blast 3 or 5")',
    fields: ['attack type'],
    applies: m => /^close\s+(?:blast|burst)\s+\d+\s+or\s+\d+$/i.test(String(m.value ?? '').trim()),
  },
  {
    id: 'encounter-uses',
    where: 'utils/encounterUses.ts (a Special line that gives a power more uses); combat/compilePcPower.ts Special',
    fields: ['special'],
    applies: m => onNamedPower(m) && String(m.value ?? '').trim().length > 20,
  },
  {
    id: 'item-own-range',
    where: 'composables/useSheetPowerCards.ts buildItemCard (a thrown weapon\'s own Range, "Range 5/10")',
    fields: ['range'],
    applies: m => !lower(m.targetName) || lower(m.targetName) === 'this',
  },
  {
    // On a named power the card prints these itself (useSheetPowerCards.buildPowerCard): a damage-type swap, a gained
    // keyword, and any prose value longer than 20 characters as a line under the card. Any field.
    id: 'power-card-prose',
    where: 'composables/useSheetPowerCards.ts buildPowerCard (powerModifications)',
    fields: ['*'],
    applies: m => onNamedPower(m) && (/change damage type to \w+/i.test(String(m.value ?? ''))
      || /gains? the \w+ keyword/i.test(String(m.value ?? '')) || String(m.value ?? '').trim().length > 20),
  },
];

/** Every field name some reader keys on (lowercased; '*' is the any-field row). */
export function readFieldNames(): Set<string> {
  return new Set(MODIFY_READERS.flatMap(r => r.fields));
}

/** Is this modification one the builder applies (or already prints) without the player's help? */
export function isAppliedModify(m: ModifyLike): boolean {
  const field = lower(m.field);
  return MODIFY_READERS.some(r => (r.fields.includes(field) || r.fields.includes('*')) && (r.applies ? r.applies(m) : true));
}
