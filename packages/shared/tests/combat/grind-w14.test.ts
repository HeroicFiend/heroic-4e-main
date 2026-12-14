/**
 * GRIND wave 14 — `resource.usage`: the BUDGET WORD, "once per round / turn / encounter", and the three readers it
 * stopped (GRIND.md; the ranking in coverage/grind-last.md puts `resource.usage` seventh, 572 elements / 611 notes,
 * and it was Wave 13's named next target).
 *
 * How the cluster was found: `w14-solo.mjs "resource.usage"` — 192 elements whose ONLY unautomated note is in this
 * family. Like Wave 13's, the family has no dominant SENTENCE; unlike Wave 13's, it has a dominant WORD. "Once per
 * round" (or turn, or encounter) is not an effect: it is a field on something else — on a trigger's filter, or on a
 * granted action. Three readers each demanded their sentence begin with the thing they read, so the budget standing
 * in front of it made all three give up, and in EVERY case the giving up was not a silent gap but a FALSE CLAIM:
 * the clause grammar behind them then applied the trigger's or the permission's BODY unconditionally, with only the
 * head reported. Blue Dragon Rage dealt its 10 lightning damage the instant the rage was entered; Tyrant's Rage
 * pushed every adjacent enemy at once; Quicksilver Blade handed out a free melee basic attack on entry; Great
 * Captain gave every ally an attack with no trigger at all.
 *
 * Nothing new is asked of the engine. Every row lands in something that already exists:
 *   · `TriggerDef.filter.oncePerRound | oncePerTurn | oncePerEncounter` (types.ts:1085), which the engine already
 *     enforces keyed on `feature ?? label` (engine/triggers.ts:301);
 *   · `{ kind: 'grantedAction'; action; effects; duration?; oncePerRound? }` (types.ts:958).
 *
 * Five of the ten rules correct a FALSE CLAIM rather than fill a gap, and each says so in its row: rules 1, 4, 5, 9
 * and 10. Rule 3 is the wave's fail-closed guarantee — a sentence that NAMED a budget and could not be read is
 * reported whole and its body never reaches the clause grammar, so the correction holds for every spelling this wave
 * did not take as well as the ones it did.
 *
 * What is deliberately NOT read, and stays a loud note (the fences below): "once per TURN" on a granted action
 * (`grantedAction` carries only `oncePerRound`), "you gain one more use of it per encounter, but you can still use
 * it only once per turn" (`extraUse` has no per-turn field), and "an enemy can take this damage only once per turn"
 * (an aura tick has no per-victim budget). See GRIND-LOG "Needs the engine".
 *
 * Probed on the compendium mirror with `sc2-probe.mjs`: Blue Dragon Rage, Quicksilver Blade, Tyrant's Rage,
 * Persistence of Blades, Heat Metal, Great Captain, Wild Repulsion, Dancing Defense, Full Pack (plus a text dump of
 * Shillelagh, Envenomed Steel, Stonemetal, Storm Weapon, Corroding Weapon, Scytheclaw Rage).
 *
 * Ten rules, one row each, then three fences.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, Effect, TriggerDef } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power', keywords: [] };
const parse = (text: string, ctx: EffectTextCtx = HIT) => parseEffectText(text, ctx);

/** The one trigger a sentence granted, or null. */
function trigger(effects: Effect[]): TriggerDef | null {
  const e = effects.find((x) => x.kind === 'grantTrigger');
  return e && e.kind === 'grantTrigger' ? e.trigger : null;
}
/** The one granted action a sentence gave, or null. */
function granted(effects: Effect[]): Extract<Effect, { kind: 'grantedAction' }> | null {
  const e = effects.find((x) => x.kind === 'grantedAction');
  return e && e.kind === 'grantedAction' ? e : null;
}

const ABIL = { str: 18, con: 16, dex: 13, int: 10, wis: 12, cha: 8 } as Record<AbilityKey, number>;
const feature = (name: string, text: string) =>
  compileFeature(
    { id: `TEST_${name}`, name, kind: 'classFeature', text, hasBuilderRules: false, level: 1 },
    { level: 12, abilities: ABIL, className: null },
  );

describe('GRIND w14 — the budget word: once per round, turn, encounter', () => {
  it('rule 1: the budget in front of the trigger head, after the clock (Blue Dragon Rage)', () => {
    // FALSE CLAIM corrected. The head did not begin with a trigger word, so `triggerSentence` gave up and the
    // clause grammar dealt the 10 lightning damage the moment the rage was entered, reporting only the head.
    const r = parse('Until the rage ends, once per round when you hit a target with a melee attack, each enemy adjacent to that target takes 10 lightning damage.');
    assert.deepEqual(r.notAutomated, []);
    const t = trigger(r.effects);
    assert.equal(t?.when, 'hit');
    assert.equal(t?.who, 'self');
    assert.equal(t?.filter?.oncePerRound, true);
    assert.deepEqual(t?.then.effects, [{ kind: 'damage', damage: { dice: '10', type: ['lightning'], auto: true }, who: 'eachEnemyAdjacentToTarget' }]);
  });

  it('rule 2: the budget may stand BEFORE the clock as well as after it', () => {
    // The budget is eaten on both sides of the sentence's leading duration clause, so neither order loses it.
    const r = parse('Once per round, until the end of the encounter, when you hit a target with a melee attack, that target takes 5 fire damage.');
    assert.deepEqual(r.notAutomated, []);
    assert.equal(trigger(r.effects)?.filter?.oncePerRound, true);
  });

  it('rule 3: a sentence that NAMED a budget fails closed — reported whole, body never applied (Wild Repulsion)', () => {
    // The guarantee the wave rests on. "you increase the resistance by 1" has no engine shape; before this the head
    // alone was noted and the clause grammar was free to do whatever it could with the rest.
    const r = parse('Once per turn, when you score a critical hit with an attack, you increase the resistance by 1, to a maximum of 10.');
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['Once per turn, when you score a critical hit with an attack, you increase the resistance by 1, to a maximum of 10']);
  });

  it('rule 4: a LEADING budget is the clock that makes a permission a permission (Quicksilver Blade)', () => {
    // FALSE CLAIM corrected. The card prints no duration, so "you can make a melee basic attack as a minor action"
    // was read as an act taken NOW: the power swung the moment it was used, with "Once per round" noted beside it.
    const r = parse('Once per round, you can make a melee basic attack as a minor action.');
    assert.deepEqual(r.notAutomated, []);
    const g = granted(r.effects);
    assert.equal(g?.action, 'minor');
    assert.equal(g?.oncePerRound, true);
    assert.deepEqual(g?.effects, [{ kind: 'usePower', power: '$mba' }]);
  });

  it('rule 5: the budget TRAILING the permission is lifted out of its body (Tyrant\u2019s Rage)', () => {
    // FALSE CLAIM corrected. "once per round" sat at the end of the clause, so it was reported as residue while the
    // push was applied at once instead of being offered as a minor action.
    const r = parse('Until the rage ends, you can push every enemy adjacent to you 1 square as a minor action once per round.');
    assert.deepEqual(r.notAutomated, []);
    const g = granted(r.effects);
    assert.equal(g?.action, 'minor');
    assert.equal(g?.oncePerRound, true);
    assert.equal(g?.duration, 'stance');
    assert.deepEqual(g?.effects, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'eachAdjacentEnemy' }]);
  });

  it('rule 6: the budget may sit BETWEEN the action and what it buys', () => {
    // "you can use a free action once per round to …" — the action is paid first and the budget interrupts the
    // "to" that names what it buys (Full Pack, Animal Clan, Wildfire Aura print it this way).
    const r = parse('Once per round, you can use a free action to shift 1 square.');
    assert.deepEqual(r.notAutomated, []);
    const g = granted(r.effects);
    assert.equal(g?.action, 'free');
    assert.equal(g?.oncePerRound, true);
    assert.deepEqual(g?.effects, [{ kind: 'shift', squares: 1, who: 'self' }]);
  });

  it('rule 7: push, pull, slide and repeat are verbs a permission may buy', () => {
    // The "as a <n> action" permission reader knew use/shift/teleport/move/fly/make/charge/stand/end/spend; the
    // forced-movement verbs and "repeat" were missing, so those clauses were acts taken now.
    const r = parse('Until the stance ends, you can slide the target 1 square as a free action once per round.');
    assert.deepEqual(r.notAutomated, []);
    const g = granted(r.effects);
    assert.equal(g?.action, 'free');
    assert.equal(g?.oncePerRound, true);
  });

  it('rule 8: the feature compiler strips the budget off the trigger HEAD (Great Captain)', () => {
    // FALSE CLAIM corrected. `TRIGGER_HEAD` admits the budget in front of the event and `compileFeature` already
    // reads the budget itself — but the words then travelled into `head`, where `parseTriggerText` could not read
    // them, and the sentence fell to the clause grammar, which gave every ally a basic attack with NO trigger.
    // The event is still not readable end to end here, so the line stays a loud note; what it no longer does is
    // hand out the attack.
    const out = feature('Great Captain', 'Once per encounter when you score a critical hit, each ally within 10 squares of you can make a basic attack as a free action.');
    assert.equal(out.lines.length, 1);
    assert.equal(out.lines[0]?.verdict, 'noted');
    assert.deepEqual(out.lines[0]?.effects ?? [], []);
    assert.deepEqual(out.lines[0]?.triggers ?? [], []);
  });

  it('rule 9: "when a weapon attack hits WITH THE TARGET" names no creature — reported whole (Heat Metal)', () => {
    // FALSE CLAIM corrected. These six powers (Heat Metal, Shillelagh, Envenomed Steel, Stonemetal, Storm Weapon,
    // Corroding Weapon) enchant a WEAPON — the target is "One axe, flail, heavy blade, light blade, pick, or
    // spear" — and speak of the attacks later made with it. `parseTriggerText` has no creature subject to bind and
    // falls back to who 'enemy', i.e. "when an ENEMY hits", the opposite of the card. `filter.weaponName` is the
    // only shape the engine has for this and these cards name no weapon, only groups.
    const r = parse('Once per round when a weapon attack hits with the target, the target of the attack also takes 5 fire damage.', { ...HIT, lineDuration: 'encounter' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['Once per round when a weapon attack hits with the target, the target of the attack also takes 5 fire damage']);
  });

  it('rule 10: the OWNER\u2019s miss keeps its trigger word (Persistence of Blades)', () => {
    // FALSE CLAIM corrected. `triggerSentence` hands the head over with "when" still on the front, and the owner's
    // own miss was anchored at "^you", so the head fell through to the generic "\battacks?\b" catch-all and came
    // back as `attacked` / `enemy`: the reroll fired when an ENEMY attacked.
    const r = parse('Until the stance ends, once per turn when you miss with a melee attack roll, you can reroll the attack roll.');
    assert.deepEqual(r.notAutomated, []);
    const t = trigger(r.effects);
    assert.equal(t?.when, 'missed');
    assert.equal(t?.who, 'self');
    assert.equal(t?.filter?.oncePerTurn, true);
    assert.deepEqual(t?.then.effects, [{ kind: 'rerollAttack' }]);
  });

  it('fence: an ENEMY missing the owner is still the enemy\u2019s event, not the owner\u2019s', () => {
    // Rule 10 widened the anchor by one word only; the exclusion it was written to protect still holds.
    const r = parse('Until the end of the encounter, when an enemy misses you, that enemy takes 5 damage.');
    const t = trigger(r.effects);
    assert.notEqual(t?.when, 'missed');
  });

  it('fence: "once per TURN" on a permission stays loud — grantedAction has no per-turn field', () => {
    // Saying it with `oncePerRound` would hand the seat a use on every creature's turn instead of one on its own.
    const r = parse('Until the stance ends, you can shift 1 square as a free action once per turn.');
    assert.ok(r.notAutomated.length > 0, 'the per-turn budget must be reported');
    assert.equal(granted(r.effects)?.oncePerRound, undefined);
  });

  it('fence: an extra use capped at one per turn stays loud — extraUse has no per-turn field', () => {
    // "You gain one more use of X per encounter, but you can still use it only once per turn" (Improved Disruptive
    // Shot, Improved Backstab, Extra Dread Smite, Blood Drinker, Holy Smite): granting the use without the cap
    // would be a bigger benefit than the card prints.
    const r = parse('You can use Disruptive Shot one additional time per encounter, but you can still use it only once per turn.');
    assert.ok(r.notAutomated.length > 0, 'the per-turn cap must be reported');
  });
});
