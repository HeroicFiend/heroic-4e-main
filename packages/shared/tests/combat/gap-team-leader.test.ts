/**
 * pass69 gap hunt — PART A.3: the leader's reach into the party.
 *
 * Printed rules (the retained rows this fixture compiled):
 *  - Healing Word (Cleric Feature, PHB p.61): "Encounter (Special) * Divine,
 *    Healing. Minor Action. Close burst 5. Target: You or one ally in the
 *    burst. Effect: The target can spend a healing surge and regain 1d6
 *    additional hit points. Special: You can use this power twice per
 *    encounter, but only once per round."
 *  - Astral Seal (Cleric Attack 1, Divine Power): "At-Will * Divine, Healing,
 *    Implement. Standard Action. Ranged 5. Target: One creature. Attack:
 *    Wisdom +2 vs. Reflex. Hit: Until the end of your next turn, the target
 *    takes a -2 penalty to all defenses. The next ally who hits it before the
 *    end of your next turn regains hit points equal to 2 + your Charisma
 *    modifier."
 *  - Healing an unconscious ally (RC p.256): a dying creature healed from
 *    negative hit points starts at 0 before the healing is added, and is no
 *    longer dying.
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-leader.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs } from './harness.js';
import { hero, pid, heroPower, foeMelee } from './gap-team-party.js';

/** Cleric at (4,6); the Fighter's square is the probe's variable. */
function board(fighterAt = { x: 9, y: 6 }, foeAt = { x: 6, y: 8 }) {
  return encounter({
    battlefield: arena(20, 14),
    combatants: [
      hero('cleric', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 30 }),
      hero('fighter', { pos: { ...fighterAt, elev: 0 }, initiativeBonus: 20 }),
      hero('rogue', { pos: { x: 5, y: 8, elev: 0 }, initiativeBonus: 15 }),
      foeMelee('foe', { pos: { ...foeAt, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
    ],
  });
}

describe('gap-team A.3 — leader interactions', () => {
  it('Healing Word reaches an ally at exactly 5 squares (Close burst 5)', () => {
    const r = runner(board({ x: 9, y: 6 })); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: 10 });
    const p = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['fighter'] });
    assert.equal(p.legal, true, `expected burst 5 to reach 5 squares; reasons: ${p.reasons.join('; ')}`);
  });

  it('Healing Word is refused at 6 squares', () => {
    const r = runner(board({ x: 10, y: 6 })); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: 10 });
    const p = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['fighter'] });
    assert.equal(p.legal, false, 'burst 5 must not reach 6 squares');
    assert.ok(p.reasons.length, 'a refusal carries a reason');
  });

  it('Healing Word spends the ALLY\'s surge, not the Cleric\'s, and adds 1d6', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: 10 });
    const surgesBefore = { cleric: r.at('cleric').surges, fighter: r.at('fighter').surges };
    const surgeValue = r.at('fighter').surgeValue;
    r.die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['fighter'] });
    const healed = evs(events, 'Healed').find(h => h.targetId === 'fighter');
    assert.ok(healed, `expected the Fighter to be healed; saw ${[...new Set(events.map(e => e.body.type))].join(', ')}`);
    assert.equal(healed.surgeSpent, true, 'the target spends a healing surge');
    assert.equal(r.at('fighter').surges, surgesBefore.fighter - 1, 'the ALLY\'s surge');
    assert.equal(r.at('cleric').surges, surgesBefore.cleric, 'the Cleric spends none');
    // Healer's Lore (Cleric class feature, PHB p.61): "you add your Wisdom modifier
    // to the hit points regained" whenever a cleric healing power lets the target
    // spend a surge — so the total is surge value + 1d6 + Wis mod.
    const wis = Math.floor((r.at('cleric').abilities.wis - 10) / 2);
    assert.equal(healed.amount, surgeValue + 4 + wis, `surge value ${surgeValue} + 1d6 (rolled 4) + Healer's Lore ${wis}`);
  });

  it('Healing Word cannot target an enemy ("You or one ally in the burst")', () => {
    const r = runner(board({ x: 9, y: 6 }, { x: 5, y: 6 })); r.start();
    const p = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['foe'] });
    assert.equal(p.legal, false, 'a healing power with an ally filter must refuse an enemy');
  });

  it('Healing Word on a DYING ally: the ally comes up at 0 + the heal, and is no longer dying', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: -5 });
    assert.equal(r.at('fighter').status.dying, true, 'the Fighter is dying');
    const surgeValue = r.at('fighter').surgeValue;
    r.die(6, 3);
    const events = r.do({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['fighter'] });
    const healed = evs(events, 'Healed').find(h => h.targetId === 'fighter');
    assert.ok(healed, 'the dying ally was healed');
    const wis = Math.floor((r.at('cleric').abilities.wis - 10) / 2);
    assert.equal(r.at('fighter').hp, surgeValue + 3 + wis, 'healing from negative hit points starts at 0 (RC p.256)');
    assert.equal(r.at('fighter').status.dying, false, 'no longer dying');
    assert.equal(r.at('fighter').conditions.some(c => c.kind === 'unconscious'), false, 'and no longer unconscious');
  });

  it('Healing Word is once per round ("but only once per round") and twice per encounter', () => {
    const r = runner(board()); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: 10 });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'rogue', hp: 10 });
    r.die(6, 2);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['fighter'] });
    const again = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['rogue'] });
    assert.equal(again.legal, false, 'the second use in the same round is refused');
    assert.ok(again.reasons.join(' ').match(/once per round|round/i), `the reason should say why: ${again.reasons.join('; ')}`);
    // Next round, the second of the two encounter uses is available.
    r.endTurn(); r.untilTurn('cleric');
    assert.equal(r.state.round, 2, 'a fresh round');
    r.die(6, 2);
    const second = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['rogue'] });
    assert.equal(second.legal, true, `the second encounter use is available next round; reasons: ${second.reasons.join('; ')}`);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['rogue'] });
    r.endTurn(); r.untilTurn('cleric');
    const third = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['rogue'] });
    assert.equal(third.legal, false, 'only twice per encounter');
  });

  it('Astral Seal on a hit lands the -2 to ALL defenses until the end of the Cleric\'s next turn', () => {
    const r = runner(board({ x: 5, y: 7 }, { x: 6, y: 8 })); r.start();
    r.d20(20); // certain hit (the roll is vs Reflex)
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: pid('cleric', 'Astral Seal'), targetIds: ['foe'] });
    const resolved = evs(events, 'AttackResolved')[0];
    assert.ok(resolved && (resolved.outcome === 'hit' || resolved.outcome === 'crit'), 'the seal landed');
    const before = { ...r.at('foe').defenses };
    const cond = r.at('foe').conditions.find(c => c.kind === 'modifier' || c.kind === 'custom' || /seal/i.test(c.sourceLabel ?? ''));
    assert.ok(cond, `expected a standing effect on the foe; has ${JSON.stringify(r.at('foe').conditions.map(c => c.kind))}`);
    // The engine keeps base defenses and applies the penalty as a term.
    const p = r.check({ type: 'Attack', actorId: 'rogue', powerId: pid('rogue', 'Sly Flourish'), targetIds: ['foe'] });
    const t = p.preview?.perTarget?.[0];
    assert.ok(t, 'no preview');
    assert.equal(t.defenseValue, before.ac - 2, `the seal's -2 must show in the ally's attack maths (base ${before.ac})`);
  });

  // GAP-2: Astral Seal's hit line is "The NEXT ALLY WHO HITS IT ... regains hit points
  // equal to 2 + your Charisma modifier" — a conditional heal that waits for an ally's
  // hit. The compiler emitted an unconditional hit effect `{ kind: 'heal', amount: 3,
  // who: 'ally' }`, so the heal is paid out the moment the Cleric hits, to an ally who
  // has done nothing, and never again when the ally actually hits.
  it('Astral Seal heals the ally who HITS the sealed target, not an ally at once', () => {
    const r = runner(board({ x: 5, y: 7 }, { x: 6, y: 8 })); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'rogue', hp: 10 });
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'fighter', hp: 10 });
    r.d20(20);
    const sealEvents = r.do({ type: 'Attack', actorId: 'cleric', powerId: pid('cleric', 'Astral Seal'), targetIds: ['foe'] });
    // observed: a Healed event fires here, on the Cleric's own attack, before
    // any ally has hit anything.
    assert.deepEqual(evs(sealEvents, 'Healed').map(h => h.targetId), [],
      'no ally has hit the sealed target yet, so nothing is healed yet');
    r.untilTurn('rogue');
    r.d20(20); r.die(6, 3);
    const hitEvents = r.do({ type: 'Attack', actorId: 'rogue', powerId: pid('rogue', 'Sly Flourish'), targetIds: ['foe'] });
    const healed = evs(hitEvents, 'Healed').filter(h => h.targetId === 'rogue');
    assert.equal(healed.length, 1, 'the ally that hit regains the printed hit points, exactly once');
    assert.equal(healed[0].amount, 3, '2 + Charisma modifier');
  });

  // The diagnostic this test recorded was the GAP's root, written so a fix would break it on purpose. It does:
  // the hit line no longer pays a heal at all, and what it carries instead is the standing trigger the printed
  // sentence describes.
  it('DIAGNOSTIC (GAP-2 root, fixed): the hit line carries a standing trigger, not an unconditional ally heal', () => {
    const seal = heroPower('cleric', 'Astral Seal');
    assert.equal(seal.hit.some(e => e.kind === 'heal'), false, 'nothing is healed on the Cleric\'s own hit');
    const grant = seal.hit.find(e => e.kind === 'grantTrigger') as
      { trigger: { when: string; filter?: Record<string, unknown>; then: { effects?: Array<{ kind: string; who?: string; amount?: number }> } }; duration?: string } | undefined;
    assert.ok(grant, 'the hit line grants a trigger');
    assert.equal(grant?.trigger.when, 'allyHits', 'it waits for an ALLY\'s hit');
    assert.equal(grant?.trigger.filter?.onlyOther, 'target', 'and only on the creature this power sealed');
    assert.equal(grant?.trigger.filter?.oncePerEncounter, true, '"the NEXT ally" is one payout');
    assert.equal(grant?.duration, 'eont', '"before the end of your next turn"');
    const heal = grant?.trigger.then.effects?.find(e => e.kind === 'heal');
    assert.equal(heal?.amount, 3, '2 + Charisma modifier');
    assert.equal(heal?.who, 'triggeringAlly', 'paid to the ally that hit, not a generically-chosen one');
    assert.match(seal.text?.hit ?? '', /next ally who hits it/i, 'the printed text is what this compiles');
  });

  it('Divine Glow buffs allies in the blast and attacks only enemies ("Each enemy in the blast")', () => {
    const r = runner(board({ x: 5, y: 6 }, { x: 6, y: 6 })); r.start();
    r.d20(20); r.die(8, 5);
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: pid('cleric', 'Divine Glow'), targetIds: ['foe'], origin: { x: 5, y: 6 } });
    const attacked = new Set(evs(events, 'AttackResolved').map(a => a.targetId));
    assert.equal(attacked.has('fighter'), false, 'an ally inside a close blast targeted at "each enemy" is never attacked');
    assert.ok(attacked.has('foe'), 'the enemy is');
    const bonus = r.at('fighter').conditions.find(c => c.kind === 'attackBonus');
    assert.ok(bonus, `the ally inside the blast picks up the printed +2 attack bonus; has ${JSON.stringify(r.at('fighter').conditions.map(c => c.kind))}`);
    assert.equal(bonus.data?.value, 2, '+2');
    assert.equal(r.at('cleric').conditions.some(c => c.kind === 'attackBonus'), false,
      'the Cleric is not in its own blast here, so "each ally in the blast" passes it by');
  });
});
