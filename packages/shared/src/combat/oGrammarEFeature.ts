/**
 * 0.8.353 — lane O-GRAMMAR-E item 5 (the standing bonuses O-GRAMMAR-B left noted): the feature-side readers, in their own module
 * so compileFeature.ts changes by a call each.
 */
import type { Modifier, Predicate } from './types.js';
import { savesAgainstMarkedSource } from './oGrammarE.js';

/** Enhanced Font of Life: "You gain a +1 bonus to saving throws granted by your Font of Life." — the feature named and the amount. */
export function saveBonusRewrites(text: string): Array<{ feature: string; amount: number }> {
  const out: Array<{ feature: string; amount: number }> = [];
  for (const m of text.matchAll(/\byou gain an? \+(\d+) (?:[a-z]+ )?bonus to (?:the )?saving throws? (?:granted|provided|allowed) by your ([A-Za-z' ]{3,40}?)(?: class feature| power)?(?=[.,;]|$)/gi)) {
    out.push({ feature: m[2].trim(), amount: parseInt(m[1], 10) });
  }
  return out;
}

/**
 * Monastic Vampire: "When you spend a healing surge, you gain a +2 bonus to speed and a +4 bonus to all defenses against
 * opportunity attacks. These bonuses last until the end of your next turn." — the clock printed as its own sentence is the
 * sentence before it's (O-GRAMMAR-B had called it "no clock printed"). Joined only when the sentence before prints no clock.
 */
export function joinBonusesLast(text: string): string {
  return text.replace(/([^.]*?)\.\s*(?:These|The|This) (?:bonuses|bonus|penalties|penalty|benefits?) lasts? (until the (?:end|start) of your next turn|until the end of (?:the|this) encounter)\./gi,
    // Only after a "When you use <power>, …" / "When you spend a healing surge, …" sentence (Monastic Vampire, Directing
    // Inspiration, Marked With Iron): other sentences that print the clock apart (Earthstrength, Reliable Persistence) are read
    // whole elsewhere and keep that reading.
    (all, before: string, clock: string) => (/\buntil the (?:end|start)\b|\bsave ends\b/i.test(before) || !/^\s*When you (?:use [a-z' ]+|spend a healing surge),/i.test(before) ? all : `${before} ${clock}.`));
}

/**
 * Seasoned Veteran: "You gain a +1 feat bonus to initiative checks and to saving throws against fear effects. This bonus increases
 * by 1 for each ally within 5 squares of you who also has this feat (maximum +5)." — one modifier per object of the sentence before
 * (initiative; saves against the keyword it names), worth 1 per ally carrying the feat's flag (`per: 'alliesWithFeature'`), the
 * count capped at the maximum less the feat's own. Untyped, so it adds to the feat bonus (or the builder's stamp) instead of
 * competing with it. Null when the sentence is not this one.
 */
export function alliesWithFeatSentence(sentence: string, key: string, _mods: readonly Modifier[], prev: string): Modifier[] | null {
  const m = /^this bonus increases by (\d+) for each ally within (\d+) squares of you (?:who|that) also has this feat(?: \(maximum \+(\d+)\))?\.?$/i.exec(sentence.replace(/\s+/g, ' ').trim());
  if (!m) return null;
  const step = parseInt(m[1], 10);
  const range = parseInt(m[2], 10);
  const base = /\+(\d+)/.exec(prev);
  const max = m[3] ? Math.max(0, Math.floor((parseInt(m[3], 10) - (base ? parseInt(base[1], 10) : 0)) / step)) : undefined;
  const out: Modifier[] = [];
  const per = { per: 'alliesWithFeature' as const, perFeature: key, perRange: range, ...(max != null ? { perMax: max } : {}) };
  if (/\binitiative\b/i.test(prev)) out.push({ source: `${key} (allies)`, applies: 'initiative', type: 'untyped', value: step, predicate: { kind: 'always' }, ...per });
  const save = /\bsaving throws? against ([a-z]+) effects\b/i.exec(prev);
  if (save) out.push({ source: `${key} (allies)`, applies: 'save', type: 'untyped', value: step, predicate: { kind: 'keyword', any: [save[1].toLowerCase()] }, ...per });
  else if (/\bsaving throws?\b/i.test(prev)) out.push({ source: `${key} (allies)`, applies: 'save', type: 'untyped', value: step, predicate: { kind: 'always' }, ...per });
  return out.length ? out : null;
}

/**
 * Item 5: the hand switches this lane reads, after O-GRAMMAR-B's (`rescueHandSwitch1105`):
 *  - Level 10 The Sentinel Marshal Feature: "+2 bonus to saving throws against effects your marshal's quarry imposes on you" — the
 *    save's source carries the marshal's quarry marker Marshal's Interdiction lays (`target.affectedBy`).
 */
export function rescueStandingE(m: Modifier): Modifier[] {
  if (!m.predicate || m.applies !== 'save') return [m];
  const next = rewriteE(m.predicate);
  return [next === m.predicate ? m : { ...m, predicate: next }];
}

function rewriteE(p: Predicate): Predicate {
  if (p.kind === 'manual') return savesAgainstMarkedSource(p.label) ?? p;
  if (p.kind === 'and') return { ...p, all: p.all.map(rewriteE) };
  return p;
}
