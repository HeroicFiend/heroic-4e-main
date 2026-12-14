/**
 * GRIND wave 3 — `condition.grantCAAll`: combat advantage, its DIRECTION, its RECIPIENT and the clock an attack
 * gives it (GRIND.md; the ranking in coverage/grind-last.md — the family carries 326 notes, 161 of them the only
 * note on their element, and 197 solo notes compendium-wide name combat advantage).
 *
 * Probed on the compendium mirror with `scripts/qa-tmp/sc2-probe.mjs`: Setup Strike, Flattening Charge, Darkfire,
 * Weapon Display, Vengeance's Pursuit, Swift Parry, Dagger Advantage, Reckless Rampage, Ride the Spirit,
 * Diverting Taunt, Circling Cascade, Artful Provocation, Iron Riposte, Concealed Weapon, No Opening.
 *
 * The engine's shape is one condition on the creature that GRANTS it (`grantingAdvantage`, engine/effects.ts:2133)
 * scoped by `to`: `attacker` = the actor alone (`data.toId`), `ownerSide` = the actor's side (`data.toSide`),
 * omitted = the whole table. Every rule below is that shape said in another order; nothing new was asked of the
 * engine.
 *
 * Six rules, one row each:
 *   1. The recipient as an INDIRECT OBJECT: "the target grants YOU combat advantage" (Setup Strike, Dagger
 *      Advantage) is "grants combat advantage TO you" with the words swapped.
 *   2. "…for this attack" is the clock of a grant printed beside the attack it is for (Weapon Display,
 *      Vengeance's Pursuit, Circling Cascade, Diverting Taunt) → this turn's, the reading an interrupt's
 *      unclocked "+4 against the triggering attack" already takes.
 *   3. "all attacks against the target have combat advantage" (Darkfire) — the same grant from the attack's side.
 *   4. "against the attacker" is the creature the trigger was about (Swift Parry, Artful Provocation, Iron
 *      Riposte); "the triggering attacker" the same (Iron Riposte).
 *   5. "against each enemy adjacent to you" — the OBJECT read by the who grammar (Ride the Spirit); and the
 *      moment it names ("at the end of the teleportation") is a qualifier, not a second rule.
 *   6. "against the target OF THIS ATTACK" (Reckless Rampage) — the tail is part of the object, not a leftover.
 * And the fence the rules must not cross: a DENIAL is not a grant ("You don't grant combat advantage for the
 * attack" — No Opening, Armor of Eyes, Master of the Battlefield), so it still fails loud.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, type EffectTextCtx } from '../../src/combat/effectText.js';

const parse = (text: string, ctx: Partial<EffectTextCtx> = {}) =>
  parseEffectText(text, { who: 'effect', keywords: [], sourceLabel: 'probe', ...ctx });

describe('GRIND w3 — condition.grantCAAll: the direction, the recipient and the attack-long clock', () => {
  it('rule 1: "the target grants YOU combat advantage" is the grant, to the attacker alone (Setup Strike)', () => {
    const out = parse('The target grants you combat advantage until the end of your next turn.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'eont', to: 'attacker', who: 'target' }]);
    // "…grants your allies combat advantage" is the whole side, exactly as "…to your allies" already was.
    assert.deepEqual(parse('The target grants your allies combat advantage until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', to: 'ownerSide', who: 'target' }]);
    // The whole table, said as an indirect object (Accursed Flames: "…the target is dazed, grants all creatures
    // combat advantage, and cannot benefit from concealment"): the same list the "…to X" spelling already read.
    assert.deepEqual(parse('The target grants all creatures combat advantage until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', to: 'all', who: 'target' }]);
    // The order the grammar already read is unchanged.
    assert.deepEqual(parse('The target grants combat advantage to you until the end of the encounter.').effects,
      [{ kind: 'grantCA', duration: 'encounter', to: 'attacker', who: 'target' }]);
  });

  it('rule 2: "…for this attack" is a clock — this turn (Weapon Display, Vengeance\'s Pursuit)', () => {
    const out = parse('Your target grants combat advantage to you for this attack.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'thisTurn', to: 'attacker', who: 'target' }]);
    // With no recipient named it is the whole table (Diverting Taunt) — `to` stays off.
    const any = parse('The target grants combat advantage for this attack.');
    assert.deepEqual(any.notAutomated, []);
    assert.deepEqual(any.effects, [{ kind: 'grantCA', duration: 'thisTurn', who: 'target' }]);
    // A printed clock still wins over the attack's.
    assert.equal(parse('The target grants combat advantage to you for this attack until the end of your next turn.')
      .effects[0]?.duration, 'eont');
  });

  it('rule 3: "all attacks against the target have combat advantage" is the target granting it (Darkfire)', () => {
    const out = parse('Until the end of your next turn, all attacks against the target have combat advantage.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'eont', who: 'target' }]);
  });

  it('rule 4: "against the attacker" is the triggering creature (Swift Parry, Artful Provocation)', () => {
    const out = parse('You gain combat advantage against the attacker until the end of your next turn.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'eont', who: 'triggering', to: 'attacker' }]);
    // "the triggering attacker" says the same (Iron Riposte).
    assert.deepEqual(parse('You gain combat advantage against the triggering attacker until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', who: 'triggering', to: 'attacker' }]);
    // "you and your allies" widens the recipient to the side, as it does for every other object.
    assert.deepEqual(parse('You and your allies gain combat advantage against the attacker until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', who: 'triggering', to: 'ownerSide' }]);
  });

  it('rule 5: the object read by the who grammar — "each enemy adjacent to you" (Ride the Spirit)', () => {
    const out = parse('Until the end of your next turn, you have combat advantage against each enemy adjacent to you at the end of the teleportation.',
      { who: 'trait' });
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'eont', who: 'eachAdjacentEnemy', to: 'attacker' }]);
  });

  it('rule 6: "against the target of this attack" is one object, not an object and a leftover (Reckless Rampage)', () => {
    const out = parse('You gain combat advantage against the target of this attack until the end of your next turn.');
    assert.deepEqual(out.notAutomated, []);
    assert.deepEqual(out.effects, [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker' }]);
  });

  it('a DENIAL is never read as a grant (No Opening, Armor of Eyes, Master of the Battlefield)', () => {
    // The engine has no "does not grant combat advantage" — flanking and prone grant it by other paths, so an
    // immunity to the condition would be a false claim. It fails loud instead.
    for (const s of [
      "You don't grant combat advantage for the attack.",
      "You don't grant combat advantage to the triggering enemy for this attack.",
      'You never grant combat advantage.',
    ]) {
      const out = parse(s, { who: 'trait' });
      assert.equal(out.effects.filter(e => e.kind === 'grantCA').length, 0, `${s} must not become a grant`);
      assert.ok(out.notAutomated.length > 0, `${s} must fail loud`);
    }
  });

  it('the shapes the family already read are unchanged', () => {
    assert.deepEqual(parse('You gain combat advantage against the target until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker' }]);
    assert.deepEqual(parse('You grant combat advantage to all enemies until the start of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'sont', to: 'all', who: 'self' }]);
    assert.deepEqual(parse('The target grants combat advantage until the end of your next turn.').effects,
      [{ kind: 'grantCA', duration: 'eont', who: 'target' }]);
    // The slide is not swallowed by the subject cover (Unbalancing Parry, 0.8.248).
    const both = parse('You slide the enemy 3 squares into a square adjacent to you and gain combat advantage against it until the end of your next turn.');
    assert.equal(both.effects.length, 2);
    assert.ok(both.effects.some(e => e.kind === 'forcedMove'));
    // The direction the engine cannot say: "the target gains combat advantage AGAINST YOU" would need a `to`
    // that names the effect's target (`data.toId` is always the actor). It fails loud (Flattening Charge).
    assert.ok(parse('The target gains combat advantage against you until the start of your next turn.').notAutomated.length > 0);
  });
});
