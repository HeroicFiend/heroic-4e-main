/**
 * "Resist 4 fire. At 11th level, your resistance improves to 7. At 21st level, it improves to 10."
 *
 * The Character Builder writes that as three statadds of one type on one stat — +4, then +7 behind "Paragon
 * Tier", then +10 behind "Epic Tier" — and its tier requirements are cumulative (an epic character meets
 * "Paragon Tier" too). Our statadd handler adds typed `resist` bonuses together (handlers/statadd.ts maps the
 * type to `untyped`), which is right for the compendium's other idiom (Cold Adaptation: +5, +5, +5, untyped,
 * meaning 5 / 10 / 15) and wrong for this one: the three values are what the resistance IS at each tier, and
 * added up they read 4 / 11 / 21.
 *
 * Found in 0.8.358 behind a background's printed benefit (Calimshan) and true of two entries that were
 * already being evaluated: Earthspur Deepminer ("resist 2 necrotic … increases to resist 3 … resist 5":
 * it gave 2 / 5 / 10) and Poisoned Soul ("resist 5 poison … increases to 10 at 21st level": 5 / 15). Each
 * was checked against its printed text.
 *
 * The rule is as narrow as the evidence: statadds of type `resist` on the same `resist:<kind>` stat, in one
 * entry, whose plain numbers strictly increase, the first one ungated and each later one behind a tier or
 * level requirement, and none of them a zero / non-zero alternative (Firedancer's "if you already have fire
 * resistance, it instead increases by 5" is written with those and adds up as written) or a narrative
 * condition (Stone Band's "if you've reached at least one milestone today"). Such a ladder is rewritten as
 * the steps between its rungs, so the handler's sum is the rung reached. Anything else is left alone.
 */
import type { RuleNode } from '../types.js';

const TIER_GATE = /^(?:paragon tier|epic tier|\d+ level)$/i;
const cache = new WeakMap<readonly RuleNode[], RuleNode[]>();

function plainNumber(v: unknown): number | null {
  const m = /^\+?(\d+)$/.exec(String(v ?? '').trim());
  return m ? parseInt(m[1], 10) : null;
}

function isRung(n: RuleNode): boolean {
  if (n.tag !== 'statadd') return false;
  const a = n.attrs ?? {};
  if (!/^resist:/i.test(String(a.name ?? ''))) return false;
  // 0.8.360: an untyped ladder too (the Legendary Hexblade's Infernal and Star Pact Aspects: 10, then 20 behind
  // "21 level" — "at 21st level, the resistance increases to 20"; added up it read 30). The Adaptation feats and
  // Akanûl are untyped and NOT ladders: their values do not rise (5, 5, 5 — meaning 5 / 10 / 15), so they stay.
  const type = String(a.type ?? a.Type ?? '').trim().toLowerCase();
  if (type !== 'resist' && type !== '') return false;
  if (a.zero != null || a['non-zero'] != null || a.condition != null || a.wearing != null || a['not-wearing'] != null) return false;
  return plainNumber(a.value) != null;
}

export function resistLadderAsSteps(rules: readonly RuleNode[]): RuleNode[] {
  const done = cache.get(rules);
  if (done) return done;
  let out = rules as RuleNode[];
  const groups = new Map<string, number[]>();
  rules.forEach((n, i) => {
    if (!isRung(n)) return;
    const key = String(n.attrs!.name).trim().toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), i]);
  });
  for (const idx of groups.values()) {
    if (idx.length < 2) continue;
    const values = idx.map(i => plainNumber(rules[i].attrs!.value)!);
    const gates = idx.map(i => String(rules[i].attrs!.requires ?? '').trim());
    const ladder = gates[0] === ''
      && gates.slice(1).every(g => TIER_GATE.test(g))
      && values.every((v, k) => k === 0 || v > values[k - 1]);
    if (!ladder) continue;
    if (out === rules) out = [...rules];
    for (let k = 1; k < idx.length; k++) {
      const n = rules[idx[k]];
      out[idx[k]] = { ...n, attrs: { ...n.attrs, value: `+${values[k] - values[k - 1]}` } } as RuleNode;
    }
  }
  cache.set(rules, out);
  return out;
}
