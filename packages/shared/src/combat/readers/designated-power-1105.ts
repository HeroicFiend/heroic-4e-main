/**
 * 0.8.351 (lane O-SIGHT-OA, item 5; owed since D-SIGHT 0.8.348 item 2) — what a feat adds to ONE named power used
 * against a designated creature, after the sentence that names them both.
 *
 *   Enmity's Eye (Dragon 380, ID_FMP_FEAT_2028, prod 76d688c9…): "When you use evil eye of the Vistani against your oath
 *   of enmity target, you do not provoke opportunity attacks from that target. If no other enemy is adjacent to you when
 *   you do so, you make two attack rolls, taking either result. If you hit, you deal 1d6 radiant damage in addition to
 *   the power's normal hit effect."
 *   Evil Eye of the Vistani (ID_FMP_POWER_10111, prod a2f3eb02…): Minor Action, Ranged 10, one creature, vs. Will; Hit:
 *   "Until the end of your next turn, the target grants combat advantage to you and cannot willingly move closer to you."
 *
 * The first sentence is `designatedNoProvoke` (compileFeature.ts, 0.8.348). It sets the context "when you do so" — the
 * named power (`powerNames`) against the creature the owner designated (`fromDesignated`) — and the sentences after it
 * read here as standing modifiers held to that context:
 *   - "If no other enemy is adjacent to you when you do so, you make two attack rolls, taking either result" — a
 *     `rollTwice` modifier: that power, that creature, and no enemy but it adjacent to the owner
 *     (`self.adjacentTo` with `exceptTarget`), judged at the roll;
 *   - "If you hit, you deal 1d6 radiant damage in addition to the power's normal hit effect" — an on-hit rider of 1d6
 *     radiant (`then.extraDamage`, the hit's own pass) on that power against that creature: damage the power did not
 *     have (evil eye's Hit deals none), so not a bonus to its damage roll (decision: the "you do so" of the paragraph —
 *     the named power against the designated creature — not only the two-roll case; the card prints the hit on its own
 *     sentence).
 * One grammar: the predicates are the engine's own (`power.name`, `target.designated`, `self.adjacentTo`); the reader
 * only binds the context a head sentence set. Any other follow-up stays the residual policy's.
 */
import type { Modifier, Predicate, TriggerDef } from '../types.js';

export interface DesignatedUse {
  powerNames: string[];
  which: 'quarry' | 'curse' | 'oath' | 'shroud';
}

export function designatedPowerFollowUp(sentence: string, use: DesignatedUse, source: string): { modifiers: Modifier[]; triggers: TriggerDef[]; note: string } | null {
  const s = sentence.replace(/\s+/g, ' ').trim();
  const context: Predicate[] = [{ kind: 'power.name', any: [...use.powerNames] }, { kind: 'target.designated', which: use.which }];
  const twice = /^if no other enem(?:y|ies) (?:is|are) adjacent to you(?: when you do so)?,? you (?:make|roll) two attack rolls,? (?:taking|and take|using|and use) either(?: result)?\.?$/i.exec(s);
  if (twice) {
    const predicate: Predicate = { kind: 'and', all: [...context, { kind: 'self.adjacentTo', who: 'enemy', min: 0, max: 0, exceptTarget: true }] };
    return {
      modifiers: [{ source, applies: 'rollTwice', type: 'untyped', value: 1, predicate }], triggers: [],
      note: `${use.powerNames.join(' / ')} against your ${use.which === 'oath' ? 'oath of enmity target' : use.which} with no other enemy adjacent: two attack rolls, the higher kept`,
    };
  }
  const extra = /^if (?:you hit|the attack hits|it hits),? you deal (\d+d\d+|\d+) ([a-z]+) damage in addition to the power'?s normal hit effects?\.?$/i.exec(s);
  if (extra) {
    const dice = /d/.test(extra[1]) ? extra[1] : null;
    const type = extra[2].toLowerCase();
    const trigger: TriggerDef = {
      when: 'hit', who: 'self', actionCost: 'none', auto: true, label: source, feature: source,
      filter: { powerName: use.powerNames.map(n => n.toLowerCase()), designated: use.which },
      then: { extraDamage: { ...(dice ? { dice } : { flat: parseInt(extra[1], 10) }), type: [type] } },
    };
    return {
      modifiers: [], triggers: [trigger],
      note: `${use.powerNames.join(' / ')} hitting your ${use.which === 'oath' ? 'oath of enmity target' : use.which}: +${extra[1]} ${type} damage`,
    };
  }
  return null;
}
