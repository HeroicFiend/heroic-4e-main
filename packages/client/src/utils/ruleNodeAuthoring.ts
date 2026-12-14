/**
 * Rule-node authoring helpers — the pure logic behind the visual rules editor
 * (Wave 3 ③, scoped to statadd + grant).
 *
 * Authored rules are REAL interpreter rule nodes (same grammar as .part
 * imports and official data). `homebrewEntryToBundle` merges them ON TOP of
 * the entry's field synthesis (an authored row replaces the synthesized node
 * for the same stat), so anything written here evaluates with zero new
 * engine surface.
 *
 * Values are restricted to the shapes the interpreter's value-parser can
 * evaluate — plain numbers plus HALF-LEVEL / LEVEL / ABILITYMOD(). Free-text
 * stat references stay import-territory: a mistyped one reads 0 in silence.
 */
import type { RuleNode } from '@heroic4e/shared';
import { POWER_TEXT_FIELD, isPowerTextAddition } from '@heroic4e/shared/rules/powerTextAdditions.js';

/** Stat buckets the sheet actually reads — offered as suggestions (free text
 *  stays allowed for advanced buckets like conditional attack/damage). */
export const STAT_SUGGESTIONS: string[] = [
  'AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense',
  'Hit Points', 'Healing Surges', 'Speed', 'Initiative Misc',
  // Support-build channels: 'Healing Surge Value' feeds the character's
  // own surge math (Dwarven Durability class); 'Healing' adds to hit
  // points restored by the character's Healing-keyword powers.
  'Healing Surge Value', 'Healing',
  // 'Embedded Weapon Slots' grants Warforged-style embedded-component arms
  // (value = number of arms; see the Equipment step's Embedded slots).
  'Embedded Weapon Slots',
  ...['Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
    'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature',
    'Perception', 'Religion', 'Stealth', 'Streetwise', 'Thievery'].map(s => `${s} Misc`),
  // Damage resistances. The stat name has always been free text, so
  // `resist:fire` worked — but nothing in the editor said so, and a
  // level-scaled resist was unreachable besides ("Resist the light").
  ...['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic',
    'poison', 'psychic', 'radiant', 'thunder'].map(d => `resist:${d}`),
];

/** Value shapes the interpreter's value-parser understands and the editor
 *  now accepts. Anything outside this list resolves as a named stat
 *  reference, which silently reads 0 when the name is a typo — so the
 *  editor keeps rejecting free text. */
export const VALUE_PRESETS = [
  { value: '+HALF-LEVEL', label: 'half your level' },
  { value: '+LEVEL', label: 'your level' },
] as const;

/** `+2`, `-1`, `+HALF-LEVEL`, `+LEVEL`, `+ABILITYMOD(Con)`, `+HALFMOD(Cha)`,
 *  `+MINONEMOD(Con)`. Mirrors parseValueExpression in the shared
 *  interpreter (packages/shared/src/interpreter/value-parser.ts). */
const VALUE_RE = /^[+-](?:\d+|HALF-LEVEL|LEVEL|(?:ABILITYMOD|HALFMOD|MINONEMOD)\((?:Strength|Constitution|Dexterity|Intelligence|Wisdom|Charisma|Str|Con|Dex|Int|Wis|Cha)\))$/i;

/** True when the value is one the interpreter can evaluate. */
export function isValidRuleValue(value: string): boolean {
  return VALUE_RE.test(value.trim());
}

export const BONUS_TYPE_OPTIONS = [
  { value: '', label: 'untyped (always stacks)' },
  { value: 'Feat', label: 'Feat' },
  { value: 'Item', label: 'Item' },
  { value: 'Power', label: 'Power' },
  { value: 'Enhancement', label: 'Enhancement' },
  { value: 'Racial', label: 'Racial' },
] as const;

export const REQUIRES_PRESETS = [
  { value: '', label: 'always' },
  { value: 'Paragon Tier', label: 'Paragon tier (11+)' },
  { value: 'Epic Tier', label: 'Epic tier (21+)' },
] as const;

const GRANT_TYPES = new Set(['Power', 'Feat', 'Class Feature', 'Racial Trait', 'Ritual']);

/** Map an entry category (compendium/homebrew) to a grant `type` attr. */
export function grantTypeForCategory(category: string | null | undefined): string {
  switch ((category ?? '').toLowerCase()) {
    case 'power': case 'skillpower': return 'Power';
    case 'feat': return 'Feat';
    case 'classfeature': case 'class-feature': return 'Class Feature';
    case 'racialtrait': case 'racial-trait': return 'Racial Trait';
    case 'ritual': return 'Ritual';
    default: return 'Power';
  }
}

/** Validate an authored rule. Returns an error message, or null when valid. */
export function validateAuthoredRule(node: RuleNode): string | null {
  const a = node.attrs ?? {};
  if (node.tag === 'statadd') {
    if (!a.name?.trim()) return 'Pick which stat the bonus applies to.';
    if (!a.value?.trim()) return 'Enter a bonus value.';
    if (!isValidRuleValue(a.value)) {
      return 'Value must look like +2, -1, +HALF-LEVEL, +LEVEL or +ABILITYMOD(Con).';
    }
    if (a.requires && !/^(Paragon Tier|Epic Tier|\d+ level)$/.test(a.requires.trim())) {
      return 'Condition must be a tier or "N level".';
    }
    return null;
  }
  if (node.tag === 'grant') {
    if (!a.name?.trim()) return 'Pick what to grant.';
    if (a.type && !GRANT_TYPES.has(a.type)) return 'Unsupported grant type.';
    return null;
  }
  if (node.tag === 'modify') {
    // The only `modify` the visual editor authors: an extra line on a power's
    // card, labelled with this entry's name. Anything else in a `modify` is
    // import territory and the editor leaves it alone.
    if (!a.name?.trim()) return 'Pick the power this text is added to.';
    if (!(a.value ?? '').trim()) return 'Enter the text to add to the power.';
    if (!isPowerTextAddition(node)) return 'Unsupported modify rule.';
    if ((a.value ?? '').trim().length > 400) return 'Keep the added text under 400 characters.';
    return null;
  }
  return `Unsupported rule tag: ${node.tag}`;
}

/** A fresh "Add text to power" rule row. */
export function newPowerTextRule(): RuleNode {
  return { tag: 'modify', attrs: { type: 'Power', Field: POWER_TEXT_FIELD, name: '', value: '' } } as RuleNode;
}

/** Human summary for a rule row ("+2 Feat bonus to AC (Paragon tier+)"). */
export function summarizeAuthoredRule(node: RuleNode, grantLabel?: string): string {
  const a = node.attrs ?? {};
  if (node.tag === 'statadd') {
    const type = a.type ? `${a.type} bonus` : 'bonus';
    const req = a.requires === 'Paragon Tier' ? ' (paragon tier+)'
      : a.requires === 'Epic Tier' ? ' (epic tier+)'
      : a.requires ? ` (${a.requires}+)` : '';
    const value = (a.value ?? '?')
      .replace(/^\+HALF-LEVEL$/i, '+half your level')
      .replace(/^\+LEVEL$/i, '+your level');
    const target = (a.name ?? '?').replace(/^resist:(.+)$/i, 'resistance to $1');
    return `${value} ${type} to ${target}${req}`;
  }
  if (node.tag === 'grant') {
    return `Grants ${grantLabel || a.name || '?'}${a.type ? ` (${a.type})` : ''}`;
  }
  if (node.tag === 'modify' && isPowerTextAddition(node)) {
    const text = (a.value ?? '').trim();
    const shown = text.length > 60 ? `${text.slice(0, 57)}…` : text;
    return `Adds to ${grantLabel || a.name || '?'}: "${shown}"`;
  }
  return `${node.tag} rule`;
}
