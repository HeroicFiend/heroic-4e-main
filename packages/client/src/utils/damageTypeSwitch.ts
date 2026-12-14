/**
 * 0.8.362 (7FwMjqsL — "No way to activate elemental converters"): a weapon or implement whose own printed text
 * lets it change the damage it deals — Frost Weapon's at-will power, "All damage dealt by this weapon is cold damage.
 * Another free action returns the damage to normal." Nothing in the builder said the weapon was dealing cold, so a bonus
 * that only counts for cold attacks (Siberys Shard of Merciless Cold: "cold:damage") never entered the power numbers.
 *
 * The Gear step now offers a switch on such an item (saved on the row as `damageTypeSwitch`), and the power math treats
 * that item's attacks as dealing the type (usePowerMath.retypeFor → the card's existing damage-type swap). Read from the
 * item's own words, never a name list:
 *   "All damage dealt by this weapon is lightning damage."            (Lightning Weapon, Frost Weapon)
 *   "All untyped damage dealt by this weapon changes to fire damage." (Flaming Weapon — untyped damage only)
 * A one-attack conversion ("All damage dealt by this basic attack is acid damage", Acidic Weapon's encounter power) is
 * not a switch on the item and is not offered.
 */

export const DAMAGE_TYPE_WORDS = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'] as const;

/** One mode an item can switch its damage to. `untypedOnly`: only damage that has no type of its own changes. */
export interface DamageTypeSwitchOption { type: string; untypedOnly?: true }

const TYPE_LIST = String.raw`(${DAMAGE_TYPE_WORDS.join('|')})((?:\s*,\s*(?:or\s+)?(?:${DAMAGE_TYPE_WORDS.join('|')}))*(?:\s*,?\s+or\s+(?:${DAMAGE_TYPE_WORDS.join('|')}))?)`;
const SWITCH_RE = new RegExp(
  String.raw`\ball\s+(untyped\s+)?damage\s+(?:dealt\s+by|you\s+deal\s+with)\s+this\s+(?:weapon|implement|item|ki focus|staff|rod|wand|orb|tome|totem|holy symbol)\s+(?:is|changes\s+to|becomes|turns\s+into)\s+(?:your\s+choice\s+of\s+)?${TYPE_LIST}\s+damage`,
  'gi',
);

/** The damage types this item's printed fields let it switch to (Power, Property, Special… — every field is read). */
export function damageTypeSwitches(fields: Record<string, string> | null | undefined): DamageTypeSwitchOption[] {
  const out: DamageTypeSwitchOption[] = [];
  const seen = new Set<string>();
  for (const value of Object.values(fields ?? {})) {
    if (typeof value !== 'string') continue;
    for (const m of value.replace(/\s+/g, ' ').matchAll(SWITCH_RE)) {
      const untyped = !!m[1];
      const types = [m[2], ...(m[3] ?? '').split(/,|\bor\b/)].map(t => t.trim().toLowerCase()).filter(Boolean);
      for (const type of types) {
        if (seen.has(type) || !(DAMAGE_TYPE_WORDS as readonly string[]).includes(type)) continue;
        seen.add(type);
        out.push(untyped ? { type, untypedOnly: true } : { type });
      }
    }
  }
  return out;
}

/** The switch options of one inventory row: its own card's and its attached enchantment's (Frost Weapon +1 on a
 *  dagger is where the dagger's switch is printed). `fieldsOf` reads an entry's printed fields. */
export async function rowDamageTypeSwitches(
  row: { id?: string | null; internalId?: string | null; enchantment?: { id?: string | null; internalId?: string | null } | null },
  fieldsOf: (entryId: string) => Promise<Record<string, string> | null | undefined>,
): Promise<DamageTypeSwitchOption[]> {
  const ids = [row.id, row.enchantment?.id ?? row.enchantment?.internalId].filter((x): x is string => !!x);
  const out: DamageTypeSwitchOption[] = [];
  for (const id of ids) {
    let fields: Record<string, string> | null | undefined = null;
    try { fields = await fieldsOf(id); } catch { /* unreadable card: no switch offered */ }
    for (const o of damageTypeSwitches(fields)) if (!out.some(x => x.type === o.type)) out.push(o);
  }
  return out;
}

/** The type a switched item gives ONE power: null when the switch is off, or it changes untyped damage only and the
 *  power already deals a type of its own. `keywords` any case. */
export function switchedDamageType(
  choice: DamageTypeSwitchOption | null | undefined,
  keywords: readonly string[],
): string | null {
  if (!choice?.type) return null;
  if (choice.untypedOnly && keywords.some(k => (DAMAGE_TYPE_WORDS as readonly string[]).includes(String(k).toLowerCase()))) return null;
  return choice.type;
}
