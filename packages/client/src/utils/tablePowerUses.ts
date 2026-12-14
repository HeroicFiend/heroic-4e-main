/**
 * 0.8.351 (V-CTABLE — the T-HEXBLADE gap): the campaign table WITHOUT the engine (the VttPage power bar) kept one
 * used/unused switch per card, while the sheet's play-mode Use button counts down through `powerUsesSpent`
 * (shared/rules/powerUses). This is the table's side of the same model:
 *   - `usageRulesStamp` — what the builder stamps on `cachedStats` at save (the table has no rule bundles): the build's
 *     `modify` rules on cards that change a card's uses per encounter (Improved Pact Weapon's Special sentence on the
 *     pact's encounter attack, Fight On's sentence on Inspiring Word, Improved Power Strike's).
 *   - `tableUsesPerEncounter` — the card's count from its printed Special plus that stamp, through the sheet's own
 *     reader (`encounterUsesFor`: the larger reading, never the sum).
 *   - `tableUseMarks` — the "1 of 2 left" note the power bar prints (the bar's `engineUse` slot, engineTracked false,
 *     so the hand toggle still decides used/unused).
 *   - `refundPowerUse` — the Reliable miss: one use back, not all of them.
 * A character saved before this release has no stamp: its cards count from their printed Special only (Inspiring
 * Word's own "twice per encounter" still counts), until it is saved again.
 */
import { parseUsageRule } from '@heroic4e/shared/combat/effectText.js';
import { triggerRewritesFrom } from '@heroic4e/shared/combat/compileFeature.js';
import type { PowerUsesPatch } from '@heroic4e/shared/rules/powerUses.js';
import { encounterUsesFor, type CardModification } from './encounterUses.js';

/** One stamped rule: the card it names (lowercase name or id, as the builder keys it), the field, the sentence. */
export interface UsageRuleStamp { key: string; field: string; value: string; source: string }

/** Does this rule's sentence change how many times a card can be used? */
export function isUsageRule(field: string, value: string | null | undefined): boolean {
  if (!value) return false;
  if (field.trim().toLowerCase() === 'special' && parseUsageRule(value)?.per) return true;
  return triggerRewritesFrom([{ name: field, text: value }]).some(r => !!r.extraUses);
}

/** The builder's power modifications that change a card's uses, flattened for the save stamp. */
export function usageRulesStamp(
  mods: ReadonlyMap<string, ReadonlyArray<{ field: string; value?: string; source: string }>>,
): UsageRuleStamp[] {
  const out: UsageRuleStamp[] = [];
  for (const [key, list] of mods) {
    for (const m of list) {
      if (!m.value || !isUsageRule(m.field, m.value)) continue;
      out.push({ key: key.toLowerCase(), field: m.field, value: m.value, source: m.source });
    }
  }
  return out;
}

/** The card's uses per encounter at the table (1 for most cards; never below 1). */
export function tableUsesPerEncounter(
  power: { id: string; name: string; internalId?: string | null; usage: string },
  special: string | null | undefined,
  level: number,
  stamp: ReadonlyArray<UsageRuleStamp> | null | undefined,
): number {
  if (power.usage !== 'encounter') return 1;
  const rules = stamp ?? [];
  const keys = new Set([power.name, power.id, power.internalId].filter((k): k is string => !!k).map(k => k.toLowerCase()));
  const mods: CardModification[] = rules.filter(r => keys.has(r.key)).map(r => ({ field: r.field, value: r.value, source: r.source }));
  // A feature's sentence names its card in prose ("your inspiring word"), so every stamped sentence is offered as a
  // feature text; the reader keeps only the rewrites aimed at this card's name.
  const features = rules.filter(r => r.field.trim().toLowerCase() !== 'special').map(r => ({ name: r.source, text: r.value }));
  return Math.max(1, encounterUsesFor(power.name, special ?? null, Math.max(1, level), features, mods)?.uses ?? 1);
}

/** 0.8.353 (V-CTABLE2): the card's uses AND its "only once per round / per turn" limit (the same reading as
 *  `tableUsesPerEncounter`). `oncePer` is null when the card and the stamp print none. */
export function tableUseRule(
  power: { id: string; name: string; internalId?: string | null; usage: string },
  special: string | null | undefined,
  level: number,
  stamp: ReadonlyArray<UsageRuleStamp> | null | undefined,
): { uses: number; oncePer: 'round' | 'turn' | null } {
  const rules = stamp ?? [];
  const keys = new Set([power.name, power.id, power.internalId].filter((k): k is string => !!k).map(k => k.toLowerCase()));
  const mods: CardModification[] = rules.filter(r => keys.has(r.key)).map(r => ({ field: r.field, value: r.value, source: r.source }));
  const features = rules.filter(r => r.field.trim().toLowerCase() !== 'special').map(r => ({ name: r.source, text: r.value }));
  const read = encounterUsesFor(power.name, special ?? null, Math.max(1, level), features, mods);
  const uses = power.usage === 'encounter' ? Math.max(1, read?.uses ?? 1) : 1;
  // A once-per-round limit printed on an at-will or encounter card ("You can use this power only once per round").
  let oncePer = read?.oncePer ?? null;
  if (!oncePer && special) {
    if (/\bonly once per round\b|\bonce per round\b/i.test(special)) oncePer = 'round';
    else if (/\bonly once per turn\b|\bonce per turn\b/i.test(special)) oncePer = 'turn';
  }
  return { uses, oncePer };
}

/** 0.8.353 (V-CTABLE2): where in the fight a card was last pressed — the encounter's round and whose turn it was. */
export interface UseMoment { round: number; turnKey: string }

/** 0.8.353: does "only once per round / per turn" stop this press? Once per round: pressed already in this round (RC: a
 *  round runs from one turn of yours to the next — the table counts the tracker's round). Once per turn: pressed already
 *  in this same turn (round and whose turn). Outside a running encounter nothing is enforced. */
export function oncePerBlocks(oncePer: 'round' | 'turn' | null, last: UseMoment | null | undefined, now: UseMoment | null): boolean {
  if (!oncePer || !last || !now) return false;
  if (oncePer === 'round') return last.round === now.round;
  return last.round === now.round && last.turnKey === now.turnKey;
}

/** 0.8.353 (V-CTABLE2 — "a character saved before 0.8.351 has no usageRules"): the rules a stamp without them would
 *  have carried, read at load from the printed text of the character's feats (and any feature texts the table has):
 *  a sentence the engine's own readers take as extra uses ("You can use your inspiring word one additional time per
 *  encounter") or a Special usage sentence. Keyed by the feature's name; `tableUsesPerEncounter` offers every
 *  non-Special rule as a feature text, so the card it names is found by the reader, not by the key. */
export function derivedUsageRules(features: ReadonlyArray<{ name: string; text: string | null | undefined }>): UsageRuleStamp[] {
  const out: UsageRuleStamp[] = [];
  for (const f of features) {
    const text = (f.text ?? '').trim();
    if (!text || !f.name) continue;
    if (!isUsageRule(f.name, text)) continue;
    out.push({ key: f.name.toLowerCase(), field: f.name, value: text, source: f.name });
  }
  return out;
}

/** 0.8.353: should the table read the feats' text for usage rules? Only for a stamp that predates the `usageRules`
 *  field (no `stampVersion`, or one older than 0.8.351) and carries none — a fresh stamp with no key truly has none. */
export function needsDerivedUsageRules(stamp: Record<string, unknown> | null | undefined): boolean {
  if (!stamp) return true;
  if (Array.isArray(stamp.usageRules)) return false;
  const v = typeof stamp.stampVersion === 'string' ? /^(\d+)\.(\d+)\.(\d+)/.exec(stamp.stampVersion) : null;
  if (!v) return true;
  const [a, b, c] = [Number(v[1]), Number(v[2]), Number(v[3])];
  return a === 0 && (b < 8 || (b === 8 && c < 351));
}

/** The bar's note for a card with more than one use: "2 of 2 left" / "1 of 2 left" (nothing for one-use cards). */
export function tableUseMarks(
  powers: ReadonlyArray<{ id: string; usage: string }>,
  usesMax: Readonly<Record<string, number>>,
  used: ReadonlySet<string>,
  spent: Readonly<Record<string, number>>,
): Record<string, { used: boolean; note: string | null; engineTracked: false }> {
  const out: Record<string, { used: boolean; note: string | null; engineTracked: false }> = {};
  for (const p of powers) {
    const max = usesMax[p.id] ?? 1;
    if (max <= 1 || used.has(p.id)) continue;
    const left = Math.max(0, max - (spent[p.id] ?? 0));
    out[p.id] = { used: false, note: `${left} of ${max} left`, engineTracked: false };
  }
  return out;
}

/** Give ONE use back (a Reliable power that missed every target): a used card returns to its last use. */
export function refundPowerUse(
  state: { powersUsed?: Record<string, boolean>; powerUsesSpent?: Record<string, number> },
  powerId: string, max: number,
): PowerUsesPatch {
  const used = { ...(state.powersUsed ?? {}) };
  const spent = { ...(state.powerUsesSpent ?? {}) };
  if (used[powerId]) {
    delete used[powerId];
    if (max > 1) spent[powerId] = max - 1; else delete spent[powerId];
  } else if ((spent[powerId] ?? 0) > 1) {
    spent[powerId] = (spent[powerId] ?? 0) - 1;
  } else {
    delete spent[powerId];
  }
  return { powersUsed: used, powerUsesSpent: spent };
}
