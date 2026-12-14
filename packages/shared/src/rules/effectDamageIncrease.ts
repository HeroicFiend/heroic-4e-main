import { guarded, either, atStart, behind } from './lookbehindFree.js';
/**
 * 0.8.351 (B-RULES2, qewUw6Zj0nWbsbU5zYrm — Chilling Cloud): a card that prints its damage tier in the EFFECT
 * ("Increase damage to twice Intelligence modifier at 21st level.") while its Hit carries the damage ("Intelligence
 * modifier cold damage."). Every level reader (the engine's applyLevelScaling, the sheet's scaleHitLineForLevel) works
 * on the Hit line, so the tier was read by nobody — a 21st-level wizard's Chilling Cloud still dealt Int, not twice Int.
 * The sentence is lifted onto the Hit before either reads it; the Effect keeps the rest.
 *
 * Only an "Increase damage to … at Nth level" sentence moves (the word "damage" is required, so a burst-size or bonus
 * increase stays put), and only when the Hit names damage.
 */
const INCREASE_SENTENCE = guarded(/\s*increase\s+(?:the\s+)?damage\s+to\s+[^.;]+?\s+at\s+\d+(?:st|nd|rd|th)\s+level\b[^.;]*[.;]?/i, either(atStart, behind(/[.;]\s*$/, Infinity)));

export function liftEffectDamageIncrease(
  hitLine: string | null | undefined,
  effectLine: string | null | undefined,
): { hit: string; effect: string } | null {
  if (!hitLine || !effectLine || !/\bdamage\b/i.test(hitLine)) return null;
  // Already on the Hit line: nothing to lift.
  if (/\bincrease\s+(?:the\s+)?damage\s+to\b/i.test(hitLine)) return null;
  const m = INCREASE_SENTENCE.exec(effectLine);
  if (!m) return null;
  const sentence = m[0].trim().replace(/[;]$/, '.');
  const hit = `${hitLine.trim().replace(/([^.;])$/, '$1.')} ${/[.]$/.test(sentence) ? sentence : `${sentence}.`}`;
  const effect = (effectLine.slice(0, m.index) + effectLine.slice(m.index + m[0].length)).replace(/\s{2,}/g, ' ').trim();
  return { hit, effect };
}
