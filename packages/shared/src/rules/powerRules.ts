/**
 * Save-time power rules for readers that cannot run the interpreter — the delve's seat (0.8.327).
 *
 * The sheet reads two kinds of bucket straight from the evaluated stats, and until now the delve read neither:
 *   - `<scope>:size` — a blast or burst grows (Marjam's Dream (5): "Aegis of Assault,close:size" +1; Resounding
 *     Thunder). The sheet widened the card; the delve played the printed size.
 *   - `<scope>:damage` whose condition changes the damage type ("if you change the damage type to poison" —
 *     Power of Poison on its four associated powers, the Widow of Arach-Tinilith on every divine attack). The
 *     sheet's switch retyped the card; the delve could only deal the printed type.
 *
 * The save stamps those buckets as they stand (plus the names their id tokens need), and the delve asks the
 * sheet's own readers — collectAreaSizeBonuses, damageRetypeFor, bucketApplies — about each of its cards. Same
 * grammar, same answer; nothing here knows a feat or an item by name.
 *
 * Wield-scoped tokens ("axe group", a named weapon) fail closed here, as they do on the sheet with nothing in hand.
 */
import type { BonusType, TypedBonus } from './types.js';
import { bucketApplies, collectAreaSizeBonuses, damageRetypeFor, type PowerInfo, type PowerMathInput } from '../powerMath.js';

export interface StampedBonus { value: number; type: string; source: string; conditional: string | null }
export interface StampedBucket { key: string; bonuses: StampedBonus[] }

export interface StampedPowerRules {
  /** `<scope>:size` buckets whole, and the retype-conditioned bonuses of `<scope>:damage` buckets.
   *
   *  0.8.332 (2g9DDpLsIlWVkqyIcONY — "Nested arrays are not supported"): each bucket is an OBJECT. The
   *  0.8.327 shape was a `[key, bonuses[]]` pair, an array inside an array, which Firestore refuses on the whole
   *  document — every character carrying one of these buckets (Marjam's Dream, Power of Poison, the Widow) could
   *  neither be saved nor seated in a delve from 0.8.327 to 0.8.331. The readers below accept the old pair too, for a
   *  stamp that reached a local draft before this. */
  buckets: StampedBucket[];
  /** "<feat id> association" → the feat's printed Associated Powers. */
  associations?: Record<string, string[]>;
  /** Id tokens the buckets name (a class, a power) → display name. */
  idNames?: Record<string, string>;
}

/** The stamp's buckets as `{ key, bonuses }`, whichever shape the save carries (the 0.8.327 pair included). */
export function stampedBuckets(rules: Pick<StampedPowerRules, 'buckets'> | null | undefined): StampedBucket[] {
  const raw = (rules?.buckets ?? []) as unknown[];
  const out: StampedBucket[] = [];
  for (const b of raw) {
    if (Array.isArray(b)) {
      const [key, bonuses] = b as [unknown, unknown];
      if (typeof key === 'string' && Array.isArray(bonuses)) out.push({ key, bonuses: bonuses as StampedBonus[] });
    } else if (b && typeof b === 'object' && typeof (b as StampedBucket).key === 'string' && Array.isArray((b as StampedBucket).bonuses)) {
      out.push(b as StampedBucket);
    }
  }
  return out;
}

const RETYPE = /\bchange\s+(?:the\s+|its\s+)?damage\s+type\s+to\s+([a-z]+)/i;
const DAMAGE_TYPES = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];

/** The stamp: every size bucket and every damage-retype bonus the character's evaluated stats hold. */
export function exportPowerRules(
  statBonuses: ReadonlyMap<string, readonly TypedBonus[]>,
  resolveIdName?: (id: string) => string | null,
  resolveAssociated?: (featId: string) => string[] | null,
): StampedPowerRules | undefined {
  const buckets: StampedPowerRules['buckets'] = [];
  const associations: Record<string, string[]> = {};
  const idNames: Record<string, string> = {};
  for (const [key, bonuses] of statBonuses) {
    const lower = key.toLowerCase();
    const kept = lower.endsWith(':size') ? bonuses
      : lower.endsWith(':damage') ? bonuses.filter(b => b.conditional && RETYPE.test(b.conditional))
      : [];
    if (!kept.length) continue;
    buckets.push({ key, bonuses: kept.map(b => ({ value: b.value, type: b.type, source: b.source, conditional: b.conditional ?? null })) });
    for (const raw of key.slice(0, key.lastIndexOf(':')).split(',')) {
      const token = raw.trim();
      const assoc = /^(ID_\S+)\s+association$/i.exec(token);
      if (assoc) {
        const list = resolveAssociated?.(assoc[1]);
        if (list?.length) associations[assoc[1]] = [...list];
      } else if (/^ID_/i.test(token)) {
        const name = resolveIdName?.(token);
        if (name) idNames[token] = name;
      }
    }
  }
  if (!buckets.length) return undefined;
  return {
    buckets,
    ...(Object.keys(associations).length ? { associations } : {}),
    ...(Object.keys(idNames).length ? { idNames } : {}),
  };
}

/** A delve card as the readers need it. */
export interface PowerRulesCard {
  name: string;
  keywords: readonly string[];
  /** The printed attack type or range line ("Close burst 1", "Melee weapon"). */
  attackType: string | null | undefined;
  className?: string | null;
  /** "At-Will" / "Encounter" / "Daily"… any case. */
  usage?: string | null;
}

function inputOf(rules: StampedPowerRules, activeConditions?: string[]): PowerMathInput {
  return {
    level: 1, abilityMods: {}, stats: new Map(), weapon: null, implement: null,
    statBonuses: new Map(stampedBuckets(rules).map(({ key, bonuses }) => [key,
      bonuses.map(b => ({ value: b.value, type: b.type as BonusType, source: b.source, conditional: b.conditional }))])),
    resolveIdName: id => rules.idNames?.[id] ?? null,
    resolveAssociatedPowers: id => rules.associations?.[id] ?? null,
    ...(activeConditions ? { activeConditions } : {}),
  };
}

function infoOf(card: PowerRulesCard): PowerInfo {
  const keywords = card.keywords.map(k => k.toLowerCase().trim()).filter(Boolean);
  const raw = (card.attackType ?? '').toLowerCase();
  if (!keywords.includes('weapon') && /\bweapon\b/.test(raw)) keywords.push('weapon');
  return {
    name: card.name, keywords, attackLine: null, hitLine: null,
    attackType: raw.split(/[ ,]/)[0] || null,
    className: card.className ?? null,
    usage: card.usage ? card.usage.toLowerCase() : null,
  };
}

/** How many squares the card's blast or burst grows by, unconditionally, and from what. */
export function stampedAreaGrowth(rules: StampedPowerRules | null | undefined, card: PowerRulesCard): { by: number; sources: string[] } {
  if (!rules) return { by: 0, sources: [] };
  const { auto } = collectAreaSizeBonuses(inputOf(rules), infoOf(card));
  const by = auto.reduce((s, a) => s + a.value, 0);
  return { by, sources: by ? [...new Set(auto.filter(a => a.value).map(a => a.source))] : [] };
}

/** The damage type the character may switch this card to, the feat or feature that allows it, and the extra
 *  damage that comes with the switch (Power of Poison's +2/+3/+4) — null when nothing retypes the card. */
export function stampedDamageRetype(
  rules: StampedPowerRules | null | undefined,
  card: PowerRulesCard,
): { to: string; source: string; extra: Array<{ source: string; value: number; type: string }> } | null {
  if (!rules) return null;
  const conditions = new Set<string>();
  for (const { bonuses } of stampedBuckets(rules)) for (const b of bonuses) if (b.conditional && RETYPE.test(b.conditional)) conditions.add(b.conditional.toLowerCase());
  if (!conditions.size) return null;
  const info = infoOf(card);
  const to = damageRetypeFor(inputOf(rules, [...conditions]), info);
  if (!to) return null;
  let source = '';
  const extra: Array<{ source: string; value: number; type: string }> = [];
  for (const { key, bonuses } of stampedBuckets(rules)) {
    if (!key.toLowerCase().endsWith(':damage')) continue;
    const conds = key.slice(0, key.length - ':damage'.length).split(',');
    if (!bucketApplies(conds, info, null, id => rules.idNames?.[id] ?? null, id => rules.associations?.[id] ?? null)) continue;
    for (const b of bonuses) {
      const m = b.conditional ? RETYPE.exec(b.conditional) : null;
      if (!m || m[1].toLowerCase() !== to) continue;
      source ||= b.source;
      if (b.value) extra.push({ source: b.source, value: b.value, type: b.type });
    }
  }
  return { to, source, extra };
}

/** "Close burst 1" → "Close burst 2": the first blast/burst size on a range line, grown by `by`. */
export function growAreaLine(line: string, by: number): string {
  if (!by) return line;
  return line.replace(/\b(blast|burst)\s+(\d+)/i, (_m, kind: string, n: string) => `${kind} ${Math.max(1, parseInt(n, 10) + by)}`);
}

/** A card text line with its damage retyped: every typed damage word becomes `to`, and a bare damage roll
 *  ("1[W] + Strength modifier damage", "2d8 damage") takes the type. "Half damage" and "extra damage" stay. */
export function retypeDamageText(text: string | null | undefined, to: string): string | null {
  if (!text) return text ?? null;
  const types = DAMAGE_TYPES.join('|');
  return text
    .replace(new RegExp(String.raw`\b(?:${types})(?:\s*(?:,|and|or)\s*(?:${types}))*\s+damage\b`, 'gi'), `${to} damage`)
    .replace(new RegExp(String.raw`((?:\bmodifier|\])|\b\d+d\d+|\b\d+)\s+damage\b`, 'gi'), `$1 ${to} damage`);
}

/** The keyword list with its damage types swapped for `to` (the card "gains the poison keyword and loses the
 *  keywords of its former damage types"). */
export function retypeKeywords(keywords: readonly string[], to: string): string[] {
  const kept = keywords.filter(k => !DAMAGE_TYPES.includes(k.trim().toLowerCase()));
  const word = to.charAt(0).toUpperCase() + to.slice(1).toLowerCase();
  return kept.some(k => k.toLowerCase() === to.toLowerCase()) ? kept : [...kept, word];
}
