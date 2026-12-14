/**
 * 0.8.348 (D-LEADERS — Fight On's count on the sheet): how many times per encounter a card can be used, when a feat adds
 * uses to it. Inspiring Word prints "You can use this power twice per encounter, but only once per round. At 16th level,
 * you can use inspiring word three times per encounter."; Fight On adds "You can use your inspiring word one additional
 * time per encounter." The delve has counted the extra use since 0.8.331 (the seat's budget); the sheet printed only the
 * card's own Special. This reads both with the engine's own readers (`parseUsageRule`, `triggerRewritesFrom`) and returns
 * the line for the card, or null when no feat changes the count.
 */
import { parseUsageRule } from '@heroic4e/shared/combat/effectText.js';
import { featureKeyOf, triggerRewritesFrom } from '@heroic4e/shared/combat/compileFeature.js';
import { grantedPowerLimit } from '@heroic4e/shared/combat/grantedPowerLimits.js';
import { SPLIT_AFTER_DOT_BANG_QUERY } from '@heroic4e/shared/rules/lookbehindFree.js';

export interface UsesLine { key: string; label: string; text: string }

/** The card's own per-encounter count at `level` (the "At Nth level" sentences raise it), or null if it prints none. */
export function printedEncounterUses(powerName: string, special: string | null | undefined, level: number): { uses: number; oncePer: 'round' | 'turn' | null } | null {
  let uses: number | null = null;
  let oncePer: 'round' | 'turn' | null = null;
  for (const raw of (special ?? '').split(SPLIT_AFTER_DOT_BANG_QUERY)) {
    const sentence = raw.trim();
    if (!sentence) continue;
    const at = /^at (\d+)(?:st|nd|rd|th) level\b/i.exec(sentence);
    if (at && level < parseInt(at[1], 10)) continue;
    const rule = parseUsageRule(sentence, powerName);
    if (!rule) continue;
    if (rule.per === 'encounter' && rule.uses) uses = rule.uses;
    if (rule.oncePerRound) oncePer = 'round';
    else if (rule.oncePerTurn && !oncePer) oncePer = 'turn';
  }
  return uses == null ? null : { uses, oncePer };
}

export function encounterUsesLine(powerName: string, special: string | null | undefined, level: number, feats: ReadonlyArray<{ name: string; text: string | null | undefined }>,
  /** 0.8.351 (O-LEADERS, the uses-per-encounter audit): the class features (and feats) that GRANT this card and narrow it —
   *  the hybrid healers' "you can use it only once per encounter", Mending Spirit's limit (`grantedPowerLimit`). */
  grants: ReadonlyArray<{ name: string; text: string | null | undefined }> = []): UsesLine | null {
  return encounterUsesFor(powerName, special, level, feats, [], () => null, grants)?.line ?? null;
}

/** One `modify` the build writes on a card (stores/builder-v3 `powerModifications`): field, value, source element id. */
export interface CardModification { field: string; value?: string; source: string }

export interface EncounterUses {
  /** Uses per encounter at `level`. */
  uses: number;
  oncePer: 'round' | 'turn' | null;
  /** The card's "Uses per encounter" line, or null when nothing on the build changes the printed count. */
  line: UsesLine | null;
}

const TIMES: Record<number, string> = { 1: 'once', 2: 'twice', 3: 'three times', 4: 'four times' };

/**
 * 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): the card's uses per encounter from BOTH ways a build can
 * raise them —
 *   - a feature's or feat's printed sentence (`triggerRewritesFrom`: Fight On, Improved Power Strike — "+1"), and
 *   - a `modify Field="Special"` usage sentence the build carries on the card (Improved Pact Weapon on the pact's
 *     encounter attack: "You can use this power twice per encounter, but only once per turn." — a rule keyed by the
 *     card's id, gated on the pact; Improved Power Strike carries one too, "twice" then "three times").
 * The two say the same rule where both exist (Improved Power Strike), so the count is the larger of the two readings,
 * never their sum. `features` are the sheet's class features and feats with their printed text; `mods` the card's
 * modifications; `nameOf` names a source element id for the line.
 */
export function encounterUsesFor(
  powerName: string, special: string | null | undefined, level: number,
  features: ReadonlyArray<{ name: string; text: string | null | undefined }>,
  mods: ReadonlyArray<CardModification> = [], nameOf: (id: string) => string | null = () => null,
  grants: ReadonlyArray<{ name: string; text: string | null | undefined }> = [],
): EncounterUses | null {
  const bare = powerName.replace(/\s*\(hybrid\)\s*$/i, '');
  const key = featureKeyOf(bare);
  const extras = triggerRewritesFrom(features).filter(r => r.extraUses && r.target === key);
  const printedOwn = printedEncounterUses(powerName, special, level);
  const printed = printedOwn ?? { uses: 1, oncePer: null };
  const added = extras.reduce((n, r) => n + (r.extraUses ?? 0), 0);
  // 0.8.351 (O-LEADERS): a class feature (or feat) that GRANTS this card and narrows it replaces the printed count.
  const narrowed = [...grants, ...features].map(g => ({ g, lim: grantedPowerLimit(g.text) })).find(x => x.lim && x.lim.per === 'encounter' && x.lim.power === bare.toLowerCase());
  if (narrowed?.lim) {
    const total = narrowed.lim.uses + added;
    const from = extras.map(r => `+${r.extraUses} ${r.source}`).join(', ');
    const limit = printed.oncePer ? `, only once per ${printed.oncePer}` : '';
    return { uses: total, oncePer: printed.oncePer, line: { key: 'encounter-uses', label: 'Uses per encounter', text: `${total} (${narrowed.g.name} limits it to ${narrowed.lim.uses === 1 ? 'once' : `${narrowed.lim.uses} times`}; the card prints ${printed.uses} at level ${level}${from ? `; ${from}` : ''})${limit}.`  } };
  }
  // The build's Special usage sentences on this card — the largest count wins (a level-13 "three times" over "twice").
  let modified: { uses: number; oncePer: 'round' | 'turn' | null; source: string } | null = null;
  for (const m of mods) {
    if (m.field.trim().toLowerCase() !== 'special' || !m.value) continue;
    const read = printedEncounterUses(bare, m.value, level);
    if (!read || read.uses < 1) continue;
    if (!modified || read.uses > modified.uses) modified = { ...read, source: nameOf(m.source) ?? m.source };
  }
  const fromText = printed.uses + added;
  const uses = Math.max(fromText, modified?.uses ?? 0);
  const oncePer = printed.oncePer ?? modified?.oncePer ?? (extras.some(r => r.oncePerTurn) ? 'turn' : null);
  if (uses === printed.uses && extras.length === 0) return printedOwn || modified ? { uses, oncePer, line: null } : null;
  const parts = [`${printed.uses} on the card at level ${level}`];
  if (added > 0 && fromText >= uses) parts.push(...extras.map(r => `+${r.extraUses} ${r.source}`));
  else if (modified) parts.push(`${modified.source}: ${TIMES[modified.uses] ?? `${modified.uses} times`} per encounter`);
  const limit = oncePer ? `, only once per ${oncePer}` : '';
  return { uses, oncePer, line: { key: 'encounter-uses', label: 'Uses per encounter', text: `${uses} (${parts.join(', ')})${limit}.` } };
}
