/**
 * 0.8.348 — lane D-GRAMMAR item 9 (0.8.330 owed: "saves / speed / initiative manual-predicate modifiers never apply"): a
 * save, speed or initiative bonus whose scope the feature grammar left as a hand switch (`manual` leaf) is re-read here
 * before it is dropped to a note (compileFeature.ts `splitInertSkillManual`). A scope the engine CAN judge where the bonus
 * is rolled becomes that predicate and the bonus applies; anything else keeps its manual leaf and stays noted, as before.
 */
import type { Modifier, Predicate } from './types.js';
import { saveScopePredicate } from './effectText.js';

/** The readable hand-switch labels, for any of the three kinds (the actor's own state at the roll). */
function selfStateFrom(label: string): Predicate | null {
  const s = label.trim().toLowerCase().replace(/[.;,\s]+$/, '');
  if (/^(?:whenever|while|when|if) you have no action points(?: remaining| left)?$/.test(s)) return { kind: 'self.resource', what: 'actionPoints', max: 0 };
  const pp = /^(?:while|when|if|whenever) you have (?:at least )?(\d+|one) (?:or more )?power points?(?: remaining| left)?$/.exec(s);
  if (pp) return { kind: 'self.resource', what: 'powerPoints', min: pp[1] === 'one' ? 1 : parseInt(pp[1], 10) };
  if (/^on your first turn (?:during|of) (?:an|the) encounter$/.test(s)) return { kind: 'self.firstTurn' };
  if (/^(?:when|while) (?:you are |you're )?flying$/.test(s)) return { kind: 'self.flying' };
  if (/^(?:a \+\d+ (?:[a-z]+ )?bonus )?(?:while|when) you(?: are|'re) raging$/.test(s)) return { kind: 'self.stance', form: 'rage' };
  if (/^while you (?:aren't|are not) (?:using|wielding) a shield or a two-handed weapon$/.test(s)) {
    return { kind: 'not', p: { kind: 'or', any: [{ kind: 'self.wielding', what: 'shield' }, { kind: 'self.wielding', what: 'twoHanded' }] } };
  }
  return null;
}

/** A save scope printed without its preposition ("ongoing necrotic damage", "effects that render you dazed, dominated, or
 *  stunned", "as well as against ongoing psychic damage", "against disease exposure and poison effects"). */
function saveScopeFrom(label: string): Predicate | null {
  const s = label.trim().replace(/^as well as\s+/i, '').replace(/\bdisease exposure\b/gi, 'disease')
    // Dispater's Iron Discipline: "you make a saving throw to end an effect that stuns, dominates, or dazes you".
    .replace(/^(?:whenever |when )?you make a saving throw\s+(?=to end\b)/i, '').replace(/^to end an effect that\b/i, 'to end effects that')
    .replace(/\b(stun|dominate|daze|slow|immobilize|weaken|blind|deafen|restrain)s\b/gi, '$1');
  // Unicorn's Blood: "against disease exposure and poison effects" — a list of the save's keyword words.
  const words = /^against ((?:poison|disease|fear|charm|sleep|illusion)(?:(?:,|,? and|,? or| and| or)\s+(?:poison|disease|fear|charm|sleep|illusion))*)(?: effects?)?$/i.exec(s);
  if (words) return { kind: 'keyword', any: words[1].toLowerCase().split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).filter(Boolean) };
  return saveScopePredicate(s) ?? (/^against\b/i.test(s) ? null : saveScopePredicate(`against ${s}`));
}

/** A save scope made only of the save's keywords ("ongoing" + a type, a condition word, poison …). */
function keywordScope(p: Predicate): boolean {
  return p.kind === 'keyword' || (p.kind === 'and' && p.all.every(keywordScope)) || (p.kind === 'or' && p.any.every(keywordScope));
}

function rescue(p: Predicate, applies: Modifier['applies']): Predicate {
  switch (p.kind) {
    case 'manual': return selfStateFrom(p.label) ?? (applies === 'save' ? saveScopeFrom(p.label) : null) ?? p;
    case 'and': {
      const all = p.all.map(q => rescue(q, applies));
      // Tenacity for Living: "against ongoing fire damage and ongoing necrotic damage" — the grammar had joined the two
      // scopes with AND (the second as a hand switch); a save scope list is EITHER of its kinds.
      if (applies === 'save' && all.some((q, i) => q !== p.all[i]) && all.length > 1 && all.every(keywordScope)) return { kind: 'or', any: all };
      return { ...p, all };
    }
    case 'or': return { ...p, any: p.any.map(q => rescue(q, applies)) };
    case 'not': return { ...p, p: rescue(p.p, applies) };
    default: return p;
  }
}

/** Item 9: the modifier with each readable hand-switch leaf replaced by the predicate it names (saves, speed and initiative
 *  only — the kinds `splitInertSkillManual` would otherwise drop to a note). */
export function rescueJudgeableManual(m: Modifier): Modifier {
  if (m.applies !== 'save' && m.applies !== 'speed' && m.applies !== 'initiative') return m;
  if (!m.predicate) return m;
  const next = rescue(m.predicate, m.applies);
  return next === m.predicate ? m : { ...m, predicate: next };
}
