/**
 * 0.8.354 (tracker riuKjlpJEecMynGdq2rK): "Resplendent Gloves is reporting
 * something blank on a missed attack vs Sorin, but not adding its 2 damage to Dark Beckoning."
 *
 * PROD (ID_FMP_MAGIC_ITEM_7294, Adventurer's Vault 2, Hands slot), Property: "When you hit an enemy with an attack power
 *   that targets Will, the attack deals 2 extra damage. If it's an illusion attack, one target you hit (your choice) also
 *   grants combat advantage to you until the end of your next turn."
 * RECORD: the gloves had compiled to ONE trigger, { when: 'afterAttack', who: 'enemy', then: grantCA }. At #177 a bandit's
 *   club MISSED Sorin and the trigger fired (the "something blank"); at #181 Dark Beckoning (vs Will) hit for 1d6+5 with
 *   no gloves term.
 * WHY: the trigger grammar's last rule for the word "attack" read ANY head with the word in it as "an enemy attacks you".
 *   A census of the compendium with a recorder on that rule (2026-11-11) found 277 distinct heads landing there; most
 *   were something else ("your attack damages an enemy", "you miss with an encounter attack power", "an enemy attack
 *   reduces an ally to 0 hit points", "if it's an illusion attack"). The rule now keeps only heads that say a creature
 *   attacks the owner (`attackOnOwnerHead`); the rest are refused (noted, played by hand) or read as the event they name.
 * RULES: RC p.115 (a power's keywords), RC p.268 (a triggered action is taken only when its trigger occurs), RC p.195
 *   (immediate actions), HotFL p.126 (Defender Aura: aura 1; Battle Guardian's trigger).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/r354-attack-on-owner.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, power, runner, type Runner } from './harness.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { keywordAttackRider } from '../../src/combat/readers/attackRider-1110.js';
import type { Command, Decision } from '../../src/combat/types.js';

const you = (text: string) => parseTriggerText(text, 'you');
const mon = (owner: string, text: string) => parseTriggerText(text, undefined, owner);
const onPower = (text: string) => parseTriggerText(text, 'you', undefined, { powerTarget: true });

const GLOVES = "When you hit an enemy with an attack power that targets Will, the attack deals 2 extra damage. If it's an illusion attack, one target you hit (your choice) also grants combat advantage to you until the end of your next turn.";

describe('0.8.354 — "an enemy attacks you" is read only from a head that says it', () => {
  it('the heads that say it keep the event, with what the head says of the attack', () => {
    assert.deepEqual(you('An enemy attacks you'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(you('You are attacked by an enemy'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(you('An enemy targets you with an attack'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(you('An attack is made against you'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(you('An enemy makes a melee attack against you'), { when: 'attacked', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(you('You are targeted by a close attack or an area attack'), { when: 'attacked', who: 'enemy', filter: { attackKind: ['close', 'area'] } });
    assert.deepEqual(you('When you are the target of a melee attack'), { when: 'attacked', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(mon('Kobold Slinger', 'An enemy attacks the kobold.'), { when: 'attacked', who: 'enemy' });
    assert.deepEqual(mon('Orc Chieftain', 'An enemy makes a melee attack against the chieftain.'), { when: 'attacked', who: 'enemy', filter: { attackKind: ['melee'] } });
  });

  it('the attack\'s keyword and the defense it targets are filters now (they were read past)', () => {
    assert.deepEqual(you('You are targeted by a fear attack'), { when: 'attacked', who: 'enemy', filter: { keyword: ['fear'] } });
    assert.deepEqual(you('You are targeted by a necrotic attack.'), { when: 'attacked', who: 'enemy', filter: { keyword: ['necrotic'] } });
    assert.deepEqual(you('A lightning attack targets you.'), { when: 'attacked', who: 'enemy', filter: { keyword: ['lightning'] } });
    assert.deepEqual(you('An attack targets your Will.'), { when: 'attacked', who: 'enemy', filter: { vs: ['will'] } });
    assert.deepEqual(you('An adjacent enemy attacks your AC or Fortitude.'), { when: 'attacked', who: 'enemy', filter: { adjacent: true, vs: ['ac', 'fort'] } });
    assert.deepEqual(you('When an enemy makes an attack against your Will defense'), { when: 'attacked', who: 'enemy', filter: { vs: ['will'] } });
    // "… with a damage type keyword" (Energy Disruption): any one of the damage types.
    const dmg = you('You are targeted by a close attack power or an area attack power that has a damage keyword.');
    assert.equal(dmg?.when, 'attacked');
    assert.deepEqual(dmg?.filter?.attackKind, ['close', 'area']);
    assert.ok(dmg?.filter?.keyword?.includes('fire') && dmg.filter.keyword.includes('psychic') && dmg.filter.keyword.length === 10);
  });

  it('a head with the word "attack" that is NOT an attack on the owner is refused — never "an enemy attacks you"', () => {
    for (const head of [
      "It's an illusion attack",                               // Resplendent Gloves' second sentence, read alone
      'The attack is an illusion attack',
      'Your attack damages an enemy',
      'You miss with an encounter attack power',
      'You deal sneak attack damage',
      'You grant an ally a basic attack',
      'An enemy attack reduces an ally to 0 hit points',
      'You learn a new level of swordmage daily attack powers',
      'An enemy attacks a creature other than you',
      'An enemy you can see deals damage with an attack',
    ]) {
      const r = you(head);
      assert.ok(!r || r.when !== 'attacked', `${head} → ${JSON.stringify(r)}`);
    }
  });

  it('an attack that leaves the owner out is the other event, in every printed spelling', () => {
    const other = { when: 'enemyAttacksOther', who: 'enemy', filter: { onlyIfMarkedByMe: true, onlyIfNotIncludingMe: true } };
    assert.deepEqual(you('An enemy marked by you makes an attack that does not include you as a target'), other);
    assert.deepEqual(you('An enemy marked by you makes an attack that does not include you.'), other);
    assert.deepEqual(you("When an enemy marked by you makes an attack that doesn't include you as the target"), other);
    assert.deepEqual(you("If an enemy you have marked makes an attack that doesn't include you"), other);
    assert.deepEqual(you("If a target marked by your swordmage aegis makes an attack and doesn't include you as a target"), other);
    assert.deepEqual(you('Any time an enemy within 5 squares of you makes an attack that does not include you'), { when: 'enemyAttacksOther', who: 'enemy', filter: { range: 5, onlyIfNotIncludingMe: true } });
  });

  it('a whole attack on anybody is `attackMade` with its kind or keyword (it was the swing at the owner alone)', () => {
    // Anticipation Tactics (Talaric Strategist 11): "Trigger: An enemy within 2 squares of you makes a melee attack".
    assert.deepEqual(you('An enemy within 2 squares of you makes a melee attack'), { when: 'attackMade', who: 'enemy', filter: { range: 2, attackKind: ['melee'] } });
    assert.deepEqual(you('An enemy within 2 squares of you makes a ranged or area attack'), { when: 'attackMade', who: 'enemy', filter: { range: 2, attackKind: ['ranged', 'area'] } });
    assert.deepEqual(you('An enemy within 5 squares of you makes an attack'), { when: 'attackMade', who: 'enemy', filter: { range: 5 } });
    assert.deepEqual(you('When any enemy attacks'), { when: 'attackMade', who: 'enemy' });
    assert.deepEqual(you('An enemy adjacent to you makes a fire attack'), { when: 'attackMade', who: 'enemy', filter: { adjacent: true, keyword: ['fire'] } });
  });

  it('where its maker stands is not the attack\'s kind: "within your melee reach … makes a ranged attack" is a ranged attack', () => {
    assert.deepEqual(you('Whenever an enemy within your melee reach moves without shifting or makes a ranged attack')?.filter?.attackKind, ['ranged']);
  });

  it('"the target" is the power\'s own target: bound on a power\'s line, refused anywhere else (it was any enemy)', () => {
    assert.equal(you('Whenever the target is within 5 squares of you and attacks you or an ally'), null);
    assert.equal(you('The primary target makes an attack'), null);
    assert.equal(you('The target makes an attack'), null);
    assert.deepEqual(onPower('The target makes an attack'), { when: 'attackMade', who: 'enemy', filter: { onlyActor: 'target' } });
    assert.deepEqual(onPower('The target attacks you'), { when: 'attacked', who: 'enemy', filter: { onlyActor: 'target' } });
  });

  it('Battle Guardian (HotFL p.126): the aura is adjacency, the attack leaves the knight out, and the shift rides along', () => {
    // It had read as an enemy attacking the knight — the one attack the card excludes.
    const bg = you('An enemy subject to your defender aura either shifts or makes an attack that targets an ally of yours but not you or an ally who has an active defender aura.');
    assert.deepEqual(bg, {
      when: 'enemyAttacksOther', who: 'enemy', filter: { adjacent: true, onlyIfNotIncludingMe: true },
      also: [{ when: 'enemyShiftsFrom', who: 'enemy', filter: { adjacent: true } }],
    });
    assert.deepEqual(you('An enemy subject to your defender aura shifts'), { when: 'enemyShiftsFrom', who: 'enemy', filter: { adjacent: true } });
  });
});

describe('0.8.354 — a sentence about the attack the sentence before it names', () => {
  it('reads "If it\'s an illusion attack, …" and its spellings; a word that is no keyword is not this shape', () => {
    assert.deepEqual(keywordAttackRider("If it's an illusion attack, one target you hit also grants combat advantage to you."), { keywords: ['illusion'], body: 'one target you hit also grants combat advantage to you.' });
    assert.deepEqual(keywordAttackRider('If the attack is a fire or cold attack, the target takes 2 extra damage.')?.keywords, ['fire', 'cold']);
    assert.deepEqual(keywordAttackRider('If that power has the charm keyword, the target is dazed until the end of your next turn.')?.keywords, ['charm']);
    assert.equal(keywordAttackRider("If it's a melee attack, you can shift 1 square."), null);
    assert.equal(keywordAttackRider('If the attack hits, you can shift 1 square.'), null);
  });

  it('Resplendent Gloves: the 2 extra damage on a hit against Will, and the illusion rider on the same hit', () => {
    const c = compileFeature({ name: 'Resplendent Gloves', kind: 'itemProperty', text: GLOVES } as never, { level: 5 } as never);
    assert.equal(c.triggers.length, 2);
    assert.deepEqual({ when: c.triggers[0].when, who: c.triggers[0].who, filter: c.triggers[0].filter }, { when: 'hit', who: 'self', filter: { vs: ['will'] } });
    assert.deepEqual(c.triggers[0].then?.effects, [{ kind: 'damage', damage: { flat: 2, type: [], auto: true, extra: true }, who: 'target' }]);
    assert.deepEqual({ when: c.triggers[1].when, who: c.triggers[1].who, filter: c.triggers[1].filter }, { when: 'hit', who: 'self', filter: { vs: ['will'], keyword: ['illusion'], oncePerAttack: true } });
    assert.deepEqual(c.triggers[1].then?.effects, [{ kind: 'grantCA', duration: 'eont', to: 'attacker', who: 'target' }]);
    assert.ok(c.lines.every(l => l.verdict === 'automated'), JSON.stringify(c.lines));
    assert.ok(!c.triggers.some(t => t.who === 'enemy'), 'nothing of the gloves answers an enemy');
  });

  it('with no hit before it, the sentence is noted — never an event of its own', () => {
    const c = compileFeature({ name: 'Odd Gloves', kind: 'itemProperty', text: "If it's an illusion attack, one target you hit also grants combat advantage to you until the end of your next turn." } as never, { level: 5 } as never);
    assert.equal(c.triggers.length, 0);
    assert.ok(c.lines.some(l => l.verdict === 'noted'));
  });
});

describe('0.8.354 — the gloves at the table (a user\'s run, replayed in small)', () => {
  function field(): Runner {
    const gloves = compileFeature({ name: 'Resplendent Gloves', kind: 'itemProperty', text: GLOVES } as never, { level: 5 } as never);
    // Dark Beckoning's shape: an arcane, charm, implement, psychic attack against Will (no illusion keyword).
    const beckoning = power({ name: 'Dark Beckoning', keywords: ['arcane', 'charm', 'implement', 'psychic'], area: { kind: 'ranged', range: 10 }, attack: { vs: 'will', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 6, type: ['psychic'] } }] } as never);
    const phantasm = power({ name: 'Phantasmal Bolt', keywords: ['arcane', 'illusion', 'implement', 'psychic'], area: { kind: 'ranged', range: 10 }, attack: { vs: 'will', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 6, type: ['psychic'] } }] } as never);
    const bolt = power({ name: 'Plain Bolt', keywords: ['arcane', 'illusion', 'implement'], area: { kind: 'ranged', range: 10 }, attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }] } as never);
    const r = runner(encounter({ battlefield: arena(14, 8), combatants: [
      pc('sorin', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 40, maxHp: 300, powers: [beckoning, phantasm, bolt], triggers: gloves.triggers } as never),
      monster('bandit', { pos: { x: 8, y: 3, elev: 0 }, maxHp: 300, initiativeBonus: 1 } as never),
      monster('thug', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 300, initiativeBonus: 0 } as never),
    ], options: { autoPlayerReactions: true } }));
    r.start();
    return r;
  }
  function settle(r: Runner): void {
    for (let g = 0; g < 12 && r.state.pendingDecisions.length; g++) {
      const d = r.state.pendingDecisions[0] as Decision;
      if (d.kind === 'opportunityAttack') r.do({ type: 'DeclineOA', actorId: d.forId, decisionId: d.id } as Command);
      else if (d.kind === 'reaction') r.do({ type: 'DeclineReaction', actorId: d.forId, decisionId: d.id } as Command);
      else r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    }
  }
  const use = (r: Runner, name: string, targetId: string) => {
    const def = r.at('sorin').powers.map(p => (p as unknown as { def: { id: string; name: string } }).def).find(d => d.name === name)!;
    r.d20(15);
    const log = r.do({ type: 'UsePower', actorId: 'sorin', powerId: def.id, targetIds: [targetId] } as Command);
    settle(r);
    return log;
  };
  const glovesFired = (r: Runner) => evs(r.log, 'TriggerFired').filter(e => e.label === 'Resplendent Gloves');

  it('a hit against Will with no illusion keyword: 2 extra damage, and nobody grants combat advantage', () => {
    const r = field();
    const before = r.at('bandit').hp;
    use(r, 'Dark Beckoning', 'bandit');
    assert.equal(before - r.at('bandit').hp, 8, '6 + the gloves\' 2');
    assert.equal(glovesFired(r).length, 1);
    assert.ok(!r.at('bandit').conditions.some(c => c.kind === 'grantingAdvantage'), JSON.stringify(r.at('bandit').conditions));
  });

  it('an illusion attack against Will: the 2 extra damage and the target grants combat advantage to the wearer', () => {
    const r = field();
    const before = r.at('bandit').hp;
    use(r, 'Phantasmal Bolt', 'bandit');
    assert.equal(before - r.at('bandit').hp, 8);
    assert.equal(glovesFired(r).length, 2, 'the damage and the rider');
    const ca = r.at('bandit').conditions.filter(c => c.kind === 'grantingAdvantage');
    assert.equal(ca.length, 1, JSON.stringify(r.at('bandit').conditions));
    assert.equal((ca[0].data as { toId?: string } | undefined)?.toId, 'sorin', 'to the wearer, not to everyone');
    assert.ok(!r.at('thug').conditions.some(c => c.kind === 'grantingAdvantage'), 'only the target hit');
  });

  it('an attack against Reflex — illusion or not — is none of the gloves\' business', () => {
    const r = field();
    const before = r.at('bandit').hp;
    use(r, 'Plain Bolt', 'bandit');
    assert.equal(before - r.at('bandit').hp, 6);
    assert.equal(glovesFired(r).length, 0);
  });

  it('an enemy that attacks the wearer — hit or miss — sets nothing off (the report)', () => {
    const r = field();
    r.do({ type: 'EndTurn', actorId: 'sorin' } as Command);
    settle(r);
    // The bandit and the thug take their turns (the brain swings at Sorin).
    let swings = 0;
    for (let i = 0; i < 6 && r.turn() !== 'sorin'; i++) {
      const id = r.turn()!;
      const basic = r.at(id).powers.map(p => (p as unknown as { def: { id: string; basic?: unknown } }).def).find(d => d.basic);
      if (basic && id === 'thug') {
        // The report: "a missed attack vs Sorin" (a natural 2).
        r.d20(2);
        r.do({ type: 'UsePower', actorId: id, powerId: basic.id, targetIds: ['sorin'] } as Command);
        swings++;
        settle(r);
      }
      r.do({ type: 'EndTurn', actorId: id } as Command);
      settle(r);
    }
    assert.equal(swings, 1, 'the thug swung at Sorin');
    const onSorin = evs(r.log, 'AttackResolved').filter(e => e.targetId === 'sorin');
    assert.equal(onSorin.length, 1, 'Sorin was attacked');
    assert.equal(onSorin[0].outcome, 'miss');
    assert.equal(glovesFired(r).length, 0, 'the gloves answer nothing an enemy does');
  });
});
