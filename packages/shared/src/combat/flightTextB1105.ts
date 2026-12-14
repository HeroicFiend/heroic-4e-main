/**
 * 0.8.351 (O-FLIGHT-B) — the flying sentences O-FLIGHT left noted, read sentence by sentence (called from flightText.ts,
 * which effectText.ts calls before the shared-save reader). Each was read from its prod card on Nov 5:
 *
 *  - Orb of Indisputable Gravity (+2…+6): "Until the end of your next turn, any attack that hits a flying creature within 10
 *    squares of you also forces that creature to gently fall 10 squares. If a descent of that distance would bring the
 *    creature to ground, it lands prone but takes no damage from the fall." → 0.8.353 (O-FLIGHT-C): a granted trigger on
 *    the any-attack moment (`TriggerDef.filter.anyAttack` — any creature's hit; it was a narrow hook of its own).
 *  - Earth-Binder: "Until the end of the encounter, you gain an aura 5. A creature that starts its turn in your aura loses
 *    its fly speed until it starts its turn outside your aura." → the aura's `groundsFliers`.
 *  - Dustwalk: "You have concealment while flying or hovering." → concealment that counts only while flying.
 *  - Skyrender Weapon (property): "… halve the target's fly speed until the end of your next turn." → `flyHalve`.
 *  - Treetop Lurker: "Additionally, any time you fall, you treat the distance you fall as being 20 feet shorter for the
 *    purposes of determining falling damage." → `fallShorter` 4 for as long as the form lasts.
 *  - The soft landings: Fly / Mass Fly ("When the fly speed ends, you float to the ground without taking falling damage"),
 *    Windwalker ("If you don't end your move on solid ground, you float to the ground without taking falling damage"),
 *    Elusive Wind (the same said "if you don't land at the end of the movement, you descend …"), Host of Sparrows ("If
 *    you are still airborne at the start of your turn, you land without taking falling damage"), Draconic Torrent's
 *    movement technique ("You can end this movement in midair. At the end of your turn, you fall but take no falling
 *    damage").
 */
import type { Effect } from './types.js';

/** Text said again in words the sentence split keeps apart (run on the whole line before it is split). */
export function flightBRewrite(text: string): string {
  // Elusive Wind: the soft landing rides the no-provoke sentence as a second clause — made a sentence of its own.
  // Earth-Binder, Host of Sparrows, Draconic Torrent: sentences the start-of-turn and end-of-turn readers would take first
  // (and report) are said in words of this module's own, read below.
  return text
    .replace(/,\s*and if you don't land at the end of the movement, you descend to the ground without taking falling damage\./gi,
      '. If you don\'t end your move on solid ground, you float to the ground without taking falling damage.')
    .replace(/\bA creature that starts its turn in your aura loses its fly speed until it starts its turn outside your aura\./gi, 'Your aura grounds each flier that starts its turn in it, until it starts a turn outside it.')
    .replace(/\bIf you are still airborne at the start of your turn, you land without taking falling damage\./gi, 'You stay aloft while in this form and land safely when it ends.')
    .replace(/\bYou can end this movement in midair\.\s*At the end of your turn, you fall but take no falling damage\./gi, 'You can end this movement in midair and land safely at the end of your turn.');
}

/**
 * Skyrender Weapon's Property: "On a critcal hit you deal 2d12 damage against a flying target." (the compendium's spelling)
 * — the item's Critical dice ("+2d6 damage") become 2d12 against a flying target: said again in the words the Critical
 * line's alternate reader takes ("On a critical hit, you deal 2d12 damage instead of +2d6 damage against a flying target").
 */
export function flightCritRewrite(property: string, criticalLine: string | null | undefined): string {
  const base = /\+?\s*(\d+d\d+)/i.exec(criticalLine ?? '')?.[1] ?? '0';
  return property.replace(/\bOn a crit(?:i)?cal hit,?\s+you deal (\d+d\d+) damage against (an? flying (?:target|creature|enemy))\./gi,
    (_m, dice: string, scope: string) => `On a critical hit, you deal ${dice} damage instead of +${base} damage against ${scope}.`);
}

/**
 * A monster's Flyby Attack: "The dragon flies up to 12 squares and makes a bite attack at any point during the move without
 * provoking an opportunity attack from the target." (the green dragons), "The Blood Hawk doesn't provoke opportunity attacks
 * when moving away from the target" — the card's flight is exempt from the TARGET's opportunity attacks only (anyone else
 * in reach still gets one). The dragon's clause had been left noted (its flight provoked from the target); the hawk's had
 * been read as no provocation from anyone. Sets the move's `noProvoke: 'target'`; returns the note text to drop, or null.
 */
export function readFlybyNoProvoke(effect: Effect[], text: string | null | undefined): RegExp | null {
  const t = text ?? '';
  if (!/\bwithout provoking (?:an )?opportunity attacks? from the target\b|\b(?:doesn't|does not) provoke opportunity attacks? when moving away from the target\b/i.test(t)) return null;
  const mv = effect.find((e): e is Extract<Effect, { kind: 'move' }> => e.kind === 'move' && e.mode === 'fly' && (!e.who || e.who === 'self'));
  if (!mv || !effect.some(e => e.kind === 'usePower')) return null;
  mv.noProvoke = 'target';
  return /without provoking (?:an )?opportunity attacks? from the target/i;
}

const GROUNDING = /^(?:a creature that starts its turn in your aura loses its fly speed until it starts its turn outside (?:your|the) aura|your aura grounds each flier that starts its turn in it, until it starts a turn outside it)$/i;

/** An aura's body sentences (effectText's aura grant): Earth-Binder's grounding is this module's; the rest go to the zone
 *  reader as before. */
export function flightAuraBody(sentences: string[]): { rest: string[]; fx: { groundsFliers?: true } } {
  const rest = sentences.filter(s => !GROUNDING.test(s.trim().replace(/[.;]+$/, '')));
  return { rest, fx: rest.length < sentences.length ? { groundsFliers: true } : {} };
}

const ok = (effects: Effect[] = []): { effects: Effect[]; notes: string[] } => ({ effects, notes: [] });

const GRAVITY_LABEL = 'Indisputable gravity';

/** Orb of Indisputable Gravity: until the end of the holder's next turn, ANY creature's hit on a flier within `radius` of the
 *  holder drops it `squares` gently (no damage; prone if it reaches the ground). */
export function gravityGrant(radius: number, squares: number): Effect {
  return { kind: 'grantTrigger', who: 'self', duration: 'eont', trigger: {
    when: 'hit', who: 'any', label: GRAVITY_LABEL, actionCost: 'none',
    filter: { anyAttack: true, phase: 'reaction', range: radius, rangeTo: 'target', otherIs: { kind: 'target.flying' } },
    then: { effects: [{ kind: 'drop', who: 'target', squares, gentle: true }] },
  } } as Effect;
}

function lastOf<K extends Effect['kind']>(prior: Effect[], kind: K, test: (e: Extract<Effect, { kind: K }>) => boolean = () => true): Extract<Effect, { kind: K }> | null {
  for (let i = prior.length - 1; i >= 0; i--) {
    const e = prior[i];
    if (e.kind === kind && test(e as Extract<Effect, { kind: K }>)) return e as Extract<Effect, { kind: K }>;
  }
  return null;
}

/** One sentence (already trimmed of its end mark by the caller's split), or null when it is none of these. */
export function flightBSentence(sentence: string, prior: Effect[]): { effects: Effect[]; notes: string[] } | null {
  const s = sentence.trim().replace(/[.;]+$/, '');
  // Orb of Indisputable Gravity.
  {
    const m = /^until the end of your next turn, any attack that hits a flying creature within (\d+) squares? of you also forces that creature to (?:gently )?fall (\d+) squares$/i.exec(s);
    if (m) {
      const radius = parseInt(m[1], 10);
      const squares = parseInt(m[2], 10);
      // 0.8.353 (O-FLIGHT-C): a granted trigger on the any-attack moment (`filter.anyAttack`) — it had been this module's
      // own `gravityWell` condition answered by a narrow hook in attack.ts.
      return ok([gravityGrant(radius, squares)]);
    }
  }
  if (/^if a descent of that distance would bring the creature to (?:the )?ground, it lands prone but takes no damage from the fall$/i.test(s)
    && lastOf(prior, 'grantTrigger', e => !!e.trigger.filter?.anyAttack && e.trigger.label === GRAVITY_LABEL)) return ok();
  // Earth-Binder.
  if (GROUNDING.test(s)) {
    const aura = lastOf(prior, 'aura', e => !e.who || e.who === 'self');
    if (aura) { aura.effects = { ...aura.effects, groundsFliers: true }; return ok(); }
    return null;
  }
  // Dustwalk.
  if (/^you have concealment while (?:you are )?flying(?: or hovering)?$/i.test(s)) {
    const fly = lastOf(prior, 'moveMode', e => e.mode === 'fly');
    return ok([{ kind: 'condition', condition: 'concealed', duration: fly?.duration ?? 'eont', who: 'self', data: { whileFlying: true } } as Effect]);
  }
  // Skyrender Weapon's property.
  {
    const m = /^halve (?:the target's|its|that creature's) fly speed until the end of (your|its) next turn$/i.exec(s);
    if (m) return ok([{ kind: 'condition', condition: 'restricted', duration: m[1].toLowerCase() === 'your' ? 'eont' : 'eotnt', who: 'target', data: { flyHalve: true, text: 'fly speed halved' } } as Effect]);
  }
  // Treetop Lurker.
  {
    const m = /^(?:additionally,\s*)?any time you fall, you treat the distance you fall as being (\d+) feet shorter for the purposes? of determining falling damage$/i.exec(s);
    if (m) {
      const inForm = prior.some(e => e.kind === 'stance');
      return ok([{ kind: 'condition', condition: 'custom', duration: inForm ? 'stance' : 'encounter', who: 'self',
        data: { fallShorter: Math.floor(parseInt(m[1], 10) / 5), label: 'Shorter falls', text: `falls count ${m[1]} feet shorter` } } as Effect]);
    }
  }
  // Fly, Mass Fly.
  if (/^when the fly speed ends, (?:you float|each target floats|the target floats|they float|each target drifts|you drift) (?:safely )?to the ground without taking falling damage$/i.test(s)) {
    const fly = lastOf(prior, 'moveMode', e => e.mode === 'fly');
    if (fly) { fly.softLanding = true; return ok(); }
    return null;
  }
  // Windwalker, Elusive Wind.
  if (/^if you (?:don't|do not) end your (?:move|movement) on solid ground, you (?:float|descend|drift) to the ground without taking falling damage$/i.test(s)) {
    const mv = lastOf(prior, 'move', e => e.mode === 'fly');
    if (mv) { mv.softLanding = true; return ok(); }
    return null;
  }
  // Host of Sparrows: aloft for as long as the form lasts, and down unhurt when it ends at the start of its turn.
  if (/^(?:if you are still airborne at the start of your turn, you land without taking falling damage|you stay aloft while in this form and land safely when it ends)$/i.test(s)) {
    const form = lastOf(prior, 'stance');
    if (!form || !prior.some(e => e.kind === 'move' && e.mode === 'fly')) return null;
    return ok([{ kind: 'moveMode', mode: 'hover', duration: 'stance', who: 'self', softLanding: true }]);
  }
  // Draconic Torrent (Movement Technique).
  {
    const m = /^you can end this movement in midair( and land safely at the end of your turn)?$/i.exec(s);
    if (m) {
      const at = prior.findIndex(e => e.kind === 'move' && e.mode === 'fly' && (!e.who || e.who === 'self'));
      if (at < 0) return null;
      prior.splice(at, 0, { kind: 'moveMode', mode: 'fly', value: 'speed', duration: 'thisTurn', who: 'self', ...(m[1] ? { softLanding: true as const } : {}) });
      return ok();
    }
  }
  if (/^at the end of your turn, you fall but take no falling damage$/i.test(s)) {
    const fly = lastOf(prior, 'moveMode', e => e.mode === 'fly' && e.duration === 'thisTurn');
    if (fly) { fly.softLanding = true; return ok(); }
    return null;
  }
  return null;
}
