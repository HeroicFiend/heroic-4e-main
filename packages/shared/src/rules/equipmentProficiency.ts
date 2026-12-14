/**
 * 0.8.349 (lane B-RULES) — what wearing or wielding gear you are not proficient with does. One rule for the builder's
 * sheet, the save stamp the campaign table's cards read, and the delve seat (which derives its stamp through the same
 * builder recompute): applyEquipmentBonuses (interpreter/context.ts) calls these.
 *
 * The printed rules, read from the compendium (prod) on 2026-11-03:
 *  - Armor (Rules Compendium p.265, glossary "Armor"): "If an adventurer wears armor that he or she does not have
 *    proficiency with, the armor makes the adventurer clumsy and uncoordinated: That character takes a -2 penalty to
 *    attack rolls and to Reflex." (yQP5aMeGCUlLZYIxcv60). The armor keeps its armor bonus.
 *  - Shields (Rules Compendium p.267, glossary "Shields"): "An adventurer must have proficiency with a shield to gain
 *    its shield bonus. In other words, a shield provides no benefit to an adventurer who can't use it properly." — NO
 *    penalty, no bonus. The data agrees: the shield's AC/Reflex rule nodes are gated `requires="Shield Proficiency
 *    (Light)"`, and no shield row carries a penalty node.
 *  - Defensive (Adventurer's Vault p.8, ID_FMP_WEAPON_PROPERTY_11): "+1 bonus to AC while you wield the defensive
 *    weapon in one hand and wield another melee weapon in your other hand … you need not attack with the defensive
 *    weapon, but you must be proficient with it." (sx2mVPasTnAAb8w5TZKJ).
 *
 * The armor rows carry the same penalty as rule nodes (`attack rolls -2` / `Reflex Defense -2`,
 * `requires="!Armor Proficiency (Chainmail)"`), but the item filter admitted only the Reflex half, the attack half
 * reached nothing, and six rows gate on a name no grant carries ("!Armor Proficiency ()" on the four bardings,
 * "(Reflex)" on two techniques) — so the rule is decided here from the row's Armor Category and those nodes are left
 * out of the item pass (isNonProficiencyGate).
 */

/** What answers "does the character have this proficiency?" — grant ids and names, plus house-rule names. */
export interface ProficiencyLookup {
  grantedIds: ReadonlySet<string>;
  grantedNames: ReadonlySet<string>;
  /** Proficiencies added by hand on the builder (customProficiencies), by name. */
  extraNames?: Iterable<string>;
}

/** The PHB armor categories whose grant names differ from the category word ("Chain" → "Chainmail"). */
const ARMOR_CATEGORY_GRANT: Record<string, string> = {
  chain: 'Chainmail', chainmail: 'Chainmail',
};

/** The shield categories as the rows print them ("Light Shields") → the grant's word ("Light"). */
const SHIELD_CATEGORY_GRANT: Record<string, string> = {
  'light shields': 'Light', 'light shield': 'Light', light: 'Light',
  'heavy shields': 'Heavy', 'heavy shield': 'Heavy', heavy: 'Heavy',
  'barbed shields': 'Barbed', 'barbed shield': 'Barbed',
  'spiked shields': 'Spiked', 'spiked shield': 'Spiked',
};

/** Words that name a class of armor, not a proficiency (the shop rows' Armor Type): never a verdict. */
const NOT_A_CATEGORY = new Set(['', 'light', 'heavy', 'shield', 'light armor', 'heavy armor', 'undefined']);

const titleCase = (s: string) => s.replace(/\b[a-z]/g, c => c.toUpperCase());
const grantId = (kind: 'ARMOR' | 'SHIELD' | 'WEAPON', inner: string) =>
  `ID_INTERNAL_PROFICIENCY_${kind}_PROFICIENCY_(${inner.trim().toUpperCase().replace(/[\s-]+/g, '_')})`;

function has(lookup: ProficiencyLookup, ids: string[], names: string[]): boolean {
  if (ids.some(id => lookup.grantedIds.has(id))) return true;
  const wanted = new Set(names.map(n => n.trim().toLowerCase()));
  for (const n of lookup.grantedNames) if (wanted.has(n.trim().toLowerCase())) return true;
  for (const n of lookup.extraNames ?? []) if (wanted.has(n.trim().toLowerCase())) return true;
  return false;
}

/** Does the character hold ANY proficiency of this kind? With none at all (no class yet, a bare homebrew class) the
 *  verdict is unknown, never a penalty. */
function holdsAnyOfKind(lookup: ProficiencyLookup, kind: 'ARMOR' | 'SHIELD' | 'WEAPON'): boolean {
  const prefix = `ID_INTERNAL_PROFICIENCY_${kind}_PROFICIENCY_`;
  for (const id of lookup.grantedIds) if (id.startsWith(prefix)) return true;
  const word = kind === 'ARMOR' ? 'armor proficiency' : kind === 'SHIELD' ? 'shield proficiency' : 'weapon proficiency';
  for (const n of lookup.extraNames ?? []) if (n.toLowerCase().startsWith(word)) return true;
  return false;
}

/** The grant an armor category needs: "chain" → "Armor Proficiency (Chainmail)", "studded leather" →
 *  "Armor Proficiency (Studded Leather)". Null when the row names no category (bardings — a mount's armor). */
export function armorProficiencyFor(category: string | null | undefined): { id: string; name: string } | null {
  const c = (category ?? '').trim().toLowerCase();
  if (NOT_A_CATEGORY.has(c)) return null;
  const word = ARMOR_CATEGORY_GRANT[c] ?? titleCase(c);
  return { id: grantId('ARMOR', word), name: `Armor Proficiency (${word})` };
}

export function shieldProficiencyFor(category: string | null | undefined): { id: string; name: string } | null {
  const c = (category ?? '').trim().toLowerCase();
  const word = SHIELD_CATEGORY_GRANT[c] ?? (c.endsWith(' shields') ? titleCase(c.slice(0, -8)) : null);
  if (!word) return null;
  return { id: grantId('SHIELD', word), name: `Shield Proficiency (${word})` };
}

/** true = proficient, false = not, null = cannot say (no category, or no armor proficiency loaded at all). A row
 *  that lists several categories ("Chain, Scale or Plate" — an unbased magic suit) is worn proficiently with any. */
export function isArmorProficient(category: string | null | undefined, lookup: ProficiencyLookup): boolean | null {
  const needs = (category ?? '').split(/,|\bor\b/i).map(c => armorProficiencyFor(c)).filter((n): n is { id: string; name: string } => !!n);
  if (needs.length === 0) return null;
  if (needs.some(need => has(lookup, [need.id], [need.name]))) return true;
  return holdsAnyOfKind(lookup, 'ARMOR') ? false : null;
}

export function isShieldProficient(category: string | null | undefined, lookup: ProficiencyLookup): boolean | null {
  const need = shieldProficiencyFor(category);
  if (!need) return null;
  // Heavy-shield proficiency covers a light shield in every class grant and the feat chain (the Heavy feat requires
  // the Light one), so it is read as covering it here too.
  const alsoOk = need.name === 'Shield Proficiency (Light)' ? [grantId('SHIELD', 'Heavy')] : [];
  if (has(lookup, [need.id, ...alsoOk], [need.name, ...(alsoOk.length ? ['Shield Proficiency (Heavy)'] : [])])) return true;
  // A character with no shield proficiency at all is the common case (wizards): that is a verdict, not unknown —
  // but only once the character has SOME proficiency loaded (an armor one), so an empty context stays unknown.
  return holdsAnyOfKind(lookup, 'SHIELD') || holdsAnyOfKind(lookup, 'ARMOR') ? false : null;
}

/** A weapon's own proficiency — its base name ("Parrying dagger", sized variants ride the base) or its category
 *  ("Superior Melee"). Same reading as the client's utils/weaponProficient. */
export function isWeaponProficient(
  baseName: string | null | undefined,
  category: string | null | undefined,
  lookup: ProficiencyLookup,
): boolean | null {
  const name = (baseName ?? '').trim();
  if (!name) return null;
  const base = name.replace(/\s*\((?:large|small|huge|gargantuan|secondary(?: end)?)\)\s*$/i, '')
    .replace(/^(?:large|small|huge|gargantuan)\s+/i, '').trim();
  const names = [`Weapon Proficiency (${base})`];
  const ids = [grantId('WEAPON', base)];
  const cat = (category ?? '').trim();
  if (cat) { names.push(`Weapon Proficiency (${cat})`); ids.push(grantId('WEAPON', cat)); }
  if (has(lookup, ids, names)) return true;
  return holdsAnyOfKind(lookup, 'WEAPON') ? false : null;
}

/**
 * 0.8.351 (B-RULES2): armor with NO category (the four bardings — a mount's armor, Armor Type "Light", no Armor
 * Category) is judged by its own data. Every such row gates its "-2 attack rolls / -2 Reflex" on
 * `!Armor Proficiency ()` — a proficiency with an empty name that no class, feat or race grants — so per the data
 * nobody wearing it is proficient. Returns false (not proficient) for such a row once the character holds any armor
 * proficiency (an empty context stays unknown, as `isArmorProficient`); null for anything else (the category decides).
 */
export function uncategorisedArmorProficient(
  rawRules: ReadonlyArray<{ tag?: string; attrs?: Record<string, string> }> | null | undefined,
  lookup: ProficiencyLookup,
): boolean | null {
  const gatedOnNothing = (rawRules ?? []).some(n =>
    n?.tag === 'statadd' && /^\s*!\s*armor proficiency\s*\(\s*\)\s*$/i.test(n.attrs?.requires ?? ''));
  if (!gatedOnNothing) return null;
  return holdsAnyOfKind(lookup, 'ARMOR') ? false : null;
}

/** An item rule node that restates a non-proficiency gate this module decides — left out of the item pass so the
 *  penalty is never counted twice (the Reflex half was admitted) and never read off a broken gate name. */
export function isNonProficiencyGate(requires: string | null | undefined): boolean {
  return /^\s*!\s*(?:armor|shield|sheild) proficiency\b/i.test(requires ?? '');
}
