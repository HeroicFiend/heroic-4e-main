/**
 * Lane E1 (PrcVm57Y / VI6CBicy, "oath of enmity didn't recharge after i destroyed the target"): a card that comes
 * back when the creature it was used on drops to 0 hit points.
 *
 *   Oath of Enmity (PHB2): "This effect lasts until the end of the encounter or until the target drops to 0 hit points, at
 *     which point you regain the use of this power."
 *   Blade Guide, augment 1 (Eternal Blade): "Special: If the target drops to 0 hit points during this encounter, you regain
 *     the use of this power."
 *
 * Oath of Enmity's Effect line is owned by the designation table (compilePcPower FEATURE_EFFECTS) and never parsed, so its
 * refund was dropped without a word: the avenger's oath stayed spent after its target died (a user's run:
 * the oath target died in round 1 and the next use was refused, "Oath of Enmity is expended"). A Special line is read only
 * for its usage rules and moves, so Blade Guide's tier lost it the same way.
 *
 * The refund is the drop rider `liftDropRiders` already compiles for an Effect line ("If the target drops to 0 hit points,
 * you regain the use of this power"): a drop trigger granted to the user for the encounter, bound to THIS use's target,
 * whose body regains this card. Read here from every line that prints it, owned or not.
 */
import type { Effect } from './types.js';

const SHAPES: RegExp[] = [
  // "… until the target drops to 0 hit points, at which point you regain the use of this power" (Oath of Enmity).
  /\buntil (?:the|its|that|this power's) target drops to 0 hit points(?: or fewer)?,? at which point you regain the use of (?:this|the) power\b/i,
  // "If the target drops to 0 hit points during this encounter, you regain the use of this power" (Blade Guide).
  /\b(?:if|when|once) (?:the|its|that) (?:primary )?target (?:drops to|is reduced to) 0 hit points(?: or fewer)?(?: (?:during|before the end of) (?:the|this) encounter)?,? you regain the use of (?:this|the) power\b/i,
  // "You regain the use of this power when the target drops to 0 hit points."
  /\byou regain the use of (?:this|the) power (?:when|if|once) (?:the|its|that) target (?:drops to|is reduced to) 0 hit points\b/i,
];

/** The printed sentence that says the card comes back when its target drops, or null. */
export function regainOnDropSentence(lines: ReadonlyArray<string | null | undefined>): string | null {
  for (const line of lines) {
    if (!line) continue;
    const flat = line.replace(/\s+/g, ' ');
    for (const re of SHAPES) {
      const m = re.exec(flat);
      if (m) return m[0];
    }
  }
  return null;
}

/** The drop trigger the refund is: granted to the user for the encounter, about this use's target. */
export function regainOnDropGrant(label: string): Effect {
  return {
    kind: 'grantTrigger', duration: 'encounter', who: 'self',
    trigger: {
      when: 'drops', who: 'enemy', filter: { onlySubject: 'target' },
      then: { effects: [{ kind: 'regainPower', which: 'this', who: 'self' }] },
      actionCost: 'none', auto: true, label, feature: 'regainOnDrop',
    },
  } as Effect;
}

/** True when an effect list already carries the refund (the Effect-line reader's drop rider). */
export function hasRegainOnDrop(effects: readonly Effect[]): boolean {
  return effects.some(e => e.kind === 'grantTrigger' && e.trigger.when === 'drops'
    && (e.trigger.then.effects ?? []).some(x => x.kind === 'regainPower' && x.which === 'this'));
}

/**
 * Adds the refund to the card's Effect list when one of its lines prints it and nothing read it yet, drops an
 * unconditional "regain the use of this power" the sentence may have been read as, and unsays the sentence's notes.
 */
export function liftRegainOnDrop(lines: ReadonlyArray<string | null | undefined>, label: string, effect: Effect[], notAutomated: string[]): boolean {
  const sentence = regainOnDropSentence(lines);
  if (!sentence) return false;
  for (let i = effect.length - 1; i >= 0; i--) {
    const e = effect[i];
    if (e.kind === 'regainPower' && e.which === 'this') effect.splice(i, 1);
  }
  if (!hasRegainOnDrop(effect)) effect.push(regainOnDropGrant(label));
  for (let i = notAutomated.length - 1; i >= 0; i--) {
    if (/\bdrops? to 0 hit points\b/i.test(notAutomated[i]) && /\bregain the use of (?:this|the) power\b/i.test(notAutomated[i])) notAutomated.splice(i, 1);
  }
  return true;
}
