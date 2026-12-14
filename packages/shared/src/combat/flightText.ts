/**
 * 0.8.351 (O-FLIGHT) — the flying lines the effect grammar reads, sentence by sentence (kept out of effectText.ts so the
 * many lanes that touch that file merge as an import). Each was read from its prod card on Nov 5:
 *
 *  - "A flying target crashes." (Stormhawk's Gambit) → `drop` (falls the whole way, slowed by its fly speed).
 *  - "The target is slowed and is clumsy while flying (save ends both)." (Ground the Foe's Miss) → one shared save: the
 *    slow, and clumsy's −4 to attack rolls and all defenses (RC glossary, Clumsy) only while it is flying.
 *  - "The target falls 10 squares. If it hits the ground, it is prone but takes no damage from the fall." (Skyrender's
 *    critical hit) and "… gently fall 10 squares. If a descent of that distance would bring the creature to ground, it
 *    lands prone but takes no damage from the fall." → `drop` with `squares` and `gentle`.
 *  - "In addition, while any flying enemy is within 10 squares of you, its fly speed is 1." (Form of the Starmetal
 *    Warrior) → an aura for as long as the form lasts, capping an enemy's fly speed inside it (`ConditionData.flyCap`).
 *  - "you can fly (hover) at your speed" (Dustwalk) is said the way the grammar already reads ("you gain a fly speed
 *    equal to your speed and can hover"), and "You have an altitude limit of 1 square" lands on that flight.
 */
import type { ConditionKind, Effect, Modifier } from './types.js';
import { flightBRewrite, flightBSentence } from './flightTextB1105.js';
import { flightCRewrite, flightCSentence } from './flightTextC1106.js';

const CLUMSY_CONDITIONS = 'slowed|immobilized|dazed|weakened|blinded|deafened|restrained';

/** Text said again in the grammar's own words before the sentences are split. */
export function flightRewrite(text: string): string {
  // 0.8.351 (O-FLIGHT-B): and its own rewrites (flightTextB1105.ts).
  // 0.8.353 (O-FLIGHT-C): and Mighty Leap / Tree Runner's (flightTextC1106.ts).
  return flightCRewrite(flightBRewrite(text.replace(/\byou can fly \(hover\) at your speed\b/gi, 'you gain a fly speed equal to your speed and can hover')));
}

function clumsy(): Effect[] {
  const mod = (applies: 'attack' | 'defense'): Effect => ({
    kind: 'modifier',
    modifier: { source: 'Clumsy while flying', applies, type: 'untyped', value: -4, predicate: { kind: 'self.flying' } } as Omit<Modifier, 'predicate'> & { predicate: { kind: 'self.flying' } },
    duration: 'saveEnds', who: 'target',
  });
  return [mod('attack'), mod('defense')];
}

/**
 * One sentence, or null when it is none of these. `prior` is the effect list read so far (a gentle-fall follow-up
 * sentence amends the fall before it; an altitude limit lands on the flight before it).
 */
export function flightSentence(sentence: string, prior: Effect[]): { effects: Effect[]; notes: string[] } | null {
  // 0.8.351 (O-FLIGHT-B): the sentences O-FLIGHT left noted (flightTextB1105.ts).
  const b = flightBSentence(sentence, prior);
  if (b) return b;
  // 0.8.353 (O-FLIGHT-C): the Acrobatics variants of a fall (flightTextC1106.ts).
  const c = flightCSentence(sentence);
  if (c) return c;
  const s = sentence.trim().replace(/[.;]+$/, '');
  if (/^(?:a|the|each|any) flying (?:target|creature|enemy) crashes$/i.test(s)) {
    return { effects: [{ kind: 'drop', who: 'target' }], notes: [] };
  }
  {
    const m = new RegExp(String.raw`^(?:the target|it|that creature|the creature) (?:is|becomes) (?:(${CLUMSY_CONDITIONS}) and (?:is )?)?clumsy while (?:it is )?flying \(save ends(?: both)?\)$`, 'i').exec(s);
    if (m) {
      const conditions = m[1] ? [m[1].toLowerCase() as ConditionKind] : [];
      return { effects: [{ kind: 'saveGroup', conditions, effects: clumsy(), who: 'target' }], notes: [] };
    }
  }
  {
    const m = /^(?:the target|it|that creature|the creature) (?:gently )?falls (\d+) squares$/i.exec(s);
    if (m) return { effects: [{ kind: 'drop', who: 'target', squares: parseInt(m[1], 10) }], notes: [] };
  }
  if (/^if (?:it hits the ground|a descent of that distance would bring (?:the creature|it) to (?:the )?ground), (?:it|the creature) (?:is|lands) prone but takes no damage from the fall$/i.test(s)) {
    const last = prior[prior.length - 1];
    if (last && last.kind === 'drop' && last.squares != null) { last.gentle = true; return { effects: [], notes: [] }; }
    return null;
  }
  {
    const m = /^(?:in addition,\s*)?while any flying enem(?:y|ies) (?:is|are) within (\d+) squares? of you, (?:its|their) fly speeds? (?:is|are) (\d+)$/i.exec(s);
    if (m) {
      const cap = parseInt(m[2], 10);
      const inForm = prior.some(e => e.kind === 'stance');
      return {
        effects: [{
          kind: 'aura', radius: parseInt(m[1], 10), label: `fly speed ${cap}`, who: 'self', duration: inForm ? 'stance' : 'encounter',
          effects: { filter: 'enemy', whileInside: [{ kind: 'condition', condition: 'restricted', duration: 'encounter', data: { flyCap: cap, text: `fly speed ${cap}` } }] },
        }],
        notes: [],
      };
    }
  }
  {
    const m = /^you have an altitude limit of (\d+) squares?$/i.exec(s);
    const fly = [...prior].reverse().find((e): e is Extract<Effect, { kind: 'moveMode' }> => e.kind === 'moveMode' && e.mode === 'fly');
    if (m && fly) { fly.altitudeLimit = parseInt(m[1], 10); return { effects: [], notes: [] }; }
  }
  return null;
}
