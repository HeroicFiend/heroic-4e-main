/**
 * 0.8.342 — nested attacks are pausable (lane attack-flow-1016; 0.8.333 tracker #3: "sneak attack auto triggers
 * inside directed attacks and multi target attacks but probably shouldn't").
 *
 * PRINTED TEXT (compendium)
 *   Sneak Attack (PHB Rogue): "Once per turn, when you have combat advantage against an enemy and hit that enemy with an
 *     attack using a crossbow, a light blade, or a sling, that attack deals extra damage." — the rogue MAY hold it for a
 *     later hit in the same turn (0.8.330 offers it: use it now, or save it for a later hit).
 *   Direct the Strike (Warlord Attack 1): "The target makes a basic attack as a free action against an enemy of your
 *     choice that you can see and is within 10 squares of you."
 *   First Strike (PHB Rogue): "At the start of an encounter, you have combat advantage against any creatures that have
 *     not yet acted in that encounter."
 *
 * Until 0.8.342 an attack made INSIDE another power — a directed basic attack, a granted swing, the second of two swings
 * an Effect line makes — could not wait for a seat's window (the 0.8.330 rule), so an offered rider was TAKEN with a note
 * ("this hit came inside another action, which cannot wait") and a reroll or an interrupt was not offered at all. Such an
 * attack now parks on the window like a use made on its own; the power it ran inside waits behind it and goes on after.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-nested-attacks.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { classFeaturesFor } from '../../src/combat/featureOverrides.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Decision, EncounterSetup, MonsterSetup, PcSetup, PowerDef, SuspendedCommand } from '../../src/combat/types.js';
import { arena, dagger, evs, mba, monster, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 18, int: 18, wis: 16, cha: 14 };

function card(over: Partial<PcPowerInput> & { name: string }): PowerDef {
  return compilePcPower({
    id: over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'At-Will', actionType: 'Standard Action', attackType: null, keywords: [],
    className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack', level: 1, ...over,
  } as PcPowerInput, { level: 1, abilities: AB } as never).def;
}

const directTheStrike = (): PowerDef => card({
  name: 'Direct the Strike', className: 'Warlord', keywords: ['Martial'], attackType: 'Ranged 5', rangeLine: 'Ranged 5',
  target: 'One ally', effectLine: 'The target makes a basic attack as a free action against an enemy of your choice that you can see and is within 10 squares of you.',
});

/** A rogue card that makes two melee basic attacks against its target — the "second swing inside a multi-attack" shape
 *  (an Effect-line `usePower` with `times: 2`), with a shift printed after the swings. */
const twoStabs = (): PowerDef => power({
  id: 'two-stabs', name: 'Two Stabs', kind: 'utility', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial', 'weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  effect: [{ kind: 'usePower', power: '$mba', who: 'target', times: 2 }, { kind: 'shift', squares: 1, who: 'self' }],
});

const rogueTriggers = () => classFeaturesFor('rogue', 1, ['Sneak Attack', 'First Strike']);

function setupOf(combatants: Array<PcSetup | MonsterSetup>, auto: boolean): EncounterSetup {
  return {
    seed: 3420, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  } as EncounterSetup;
}

function board(combatants: Array<PcSetup | MonsterSetup>, auto = false): { r: Runner; setup: EncounterSetup } {
  const setup = setupOf(combatants, auto);
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

const fired = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(t => t.label === label).length;
const sneakWindow = (r: Runner): Extract<Decision, { kind: 'attackHit' }> | undefined =>
  r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'attackHit' }> => d.kind === 'attackHit' && d.options.some(o => o.label === 'Sneak Attack'));
const chain = (s: SuspendedCommand | null | undefined): string[] => {
  const out: string[] = [];
  for (let x = s ?? null, g = 0; x && g < 10; g++) {
    out.push(x.kind === 'attack' ? `${(x.data?.frame as { actorId: string }).actorId}:${(x.data?.frame as { power: PowerDef }).power.name}` : x.kind);
    x = x.kind === 'attack' ? ((x.data?.frame as { parent?: SuspendedCommand | null }).parent ?? x.parent ?? null) : null;
  }
  return out;
};

// The warlord at (2,5) acts first; the rogue beside the orc at (6,5)/(7,5). The orc has not acted (First Strike: CA).
const lord = (powers: PowerDef[] = [directTheStrike(), mba(3, '1d8')], pos = { x: 2, y: 5, elev: 0 }) =>
  pc('lord', { pos, controller: 'player:u1', initiativeBonus: 20, className: 'warlord', abilities: AB, powers });
const rogue = (powers: PowerDef[] = [mba(9, '1d4+4', { id: 'rogue-mba' })]) => {
  const f = rogueTriggers();
  return pc('rogue', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u2', initiativeBonus: 1, className: 'rogue', weapon: dagger, abilities: AB, powers, triggers: f.triggers, features: f.features });
};
const orc = (id = 'orc', x = 7, y = 5) => monster(id, { pos: { x, y, elev: 0 }, initiativeBonus: 10, maxHp: 200, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } });

describe('0.8.342 #1 a directed basic attack waits for the rogue\'s Sneak Attack answer (Direct the Strike, off the rogue\'s turn)', () => {
  it('one enemy in reach: the swing is made inline and parks on the rogue\'s hit window; the warlord\'s power waits behind it', () => {
    const b = board([lord(), rogue(), orc()]);
    assert.equal(b.r.turn(), 'lord');
    b.r.d20(15);
    const first = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    assert.equal(fired(first, 'Sneak Attack'), 0, 'not taken on its own');
    assert.ok(!evs(first, 'Note').some(n => /inside another action/.test(n.text)), 'no "cannot wait" note');
    const w = sneakWindow(b.r);
    assert.ok(w, `the rogue is offered Sneak Attack: ${JSON.stringify(b.r.state.pendingDecisions.map(d => d.kind))}`);
    assert.equal(w!.forId, 'rogue');
    assert.equal(w!.declineLabel, 'Save it for a later hit');
    assert.deepEqual(chain(b.r.state.suspended), ['rogue:Melee Basic Attack', 'lord:Direct the Strike'], 'the swing parks; the warlord\'s power waits behind it');
    // The window is the rogue's to answer; holding it applies the hit without the extra dice.
    const hpBefore = b.r.at('orc').hp;
    const held = b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: w!.id });
    assert.equal(fired(held, 'Sneak Attack'), 0);
    assert.ok(b.r.at('orc').hp < hpBefore, 'the swing\'s own damage lands');
    assert.equal(b.r.state.suspended, null, 'the directed swing and the warlord\'s power both finished');
    assert.equal(b.r.turn(), 'lord');
    replayOk(b);
  });

  it('taken: the extra dice ride the directed hit, once', () => {
    const b = board([lord(), rogue(), orc()]);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    const w = sneakWindow(b.r)!;
    const used = b.r.do({ type: 'React', actorId: 'rogue', decisionId: w.id, powerId: w.options[0].powerId });
    assert.equal(fired(used, 'Sneak Attack'), 1);
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('a lapsed window uses it (the offered default), as on the rogue\'s own turn', () => {
    const b = board([lord(), rogue(), orc()]);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    const w = sneakWindow(b.r)!;
    const lapsed = b.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: w.id, choice: 'default' });
    assert.equal(fired(lapsed, 'Sneak Attack'), 1);
    assert.equal(b.r.state.suspended, null);
    replayOk(b);
  });

  it('two enemies: the warlord picks the enemy first, then the rogue\'s swing parks on its own window (an answered window\'s use)', () => {
    const b = board([lord(), rogue(), orc(), orc('kobold', 6, 6)]);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    const who = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect');
    assert.ok(who, 'the warlord is asked which enemy');
    const pick = who!.options.findIndex(o => o.label.startsWith('orc'));
    b.r.d20(15);
    const answered = b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: who!.id, option: String(pick) });
    assert.equal(fired(answered, 'Sneak Attack'), 0);
    const w = sneakWindow(b.r);
    assert.ok(w, 'the rogue is offered Sneak Attack on the directed hit');
    assert.deepEqual(chain(b.r.state.suspended), ['rogue:Melee Basic Attack', 'lord:Direct the Strike']);
    const used = b.r.do({ type: 'React', actorId: 'rogue', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(fired(used, 'Sneak Attack'), 1);
    assert.equal(b.r.state.suspended, null);
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });

  it('held on the directed hit, the rogue\'s Sneak Attack is still there on its own turn (once per TURN — a different turn)', () => {
    const b = board([lord(), rogue(), orc()]);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: sneakWindow(b.r)!.id });
    // The orc has still not acted when the rogue's turn comes? It acts at 10, before the rogue (1): give the rogue CA by
    // flanking instead — the warlord steps in beside the orc on its own turn is not needed; the orc's turn passes.
    b.r.untilTurn('rogue');
    b.r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'rogue', powerId: 'rogue-mba', targetIds: ['orc'] });
    assert.ok(sneakWindow(b.r), 'offered again on the rogue\'s own hit');
    replayOk(b);
  });

  it('with automatic player reactions nothing parks and Sneak Attack rides the directed hit, as before', () => {
    const b = board([lord(), rogue(), orc()], true);
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    assert.equal(fired(ev, 'Sneak Attack'), 1);
    assert.equal(b.r.state.suspended, null);
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });
});

describe('0.8.342 #1 an ally\'s granted swing on a Hit line: the reroll and the rider are offered, and the warlord\'s hit goes on after', () => {
  /** "one ally adjacent to the target can make a melee basic attack against it as a free action" — a Hit-line grant. */
  const probe = (): PowerDef => card({
    name: 'Probe Opening', className: 'Warlord', keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', rangeLine: 'Melee weapon',
    target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 8,
    hitLine: '1[W] + Strength modifier damage, and one ally adjacent to the target can make a melee basic attack against it as a free action.',
  });
  /** Elven Accuracy (PHB): "Reroll the attack roll. Use the second roll, even if it is lower." */
  const elvenAccuracy = (): PowerDef => card({
    name: 'Elven Accuracy', usage: 'Encounter', actionType: 'Free Action', className: 'Elf', type: 'Utility',
    triggerLine: 'You make an attack roll and dislike the result.', effectLine: 'Reroll the attack roll. Use the second roll, even if it is lower.',
  } as never);
  const field = () => board([
    lord([probe(), mba(3, '1d8')], { x: 7, y: 4, elev: 0 }),
    rogue([mba(9, '1d4+4', { id: 'rogue-mba' }), elvenAccuracy()]),
    orc(),
  ]);

  it('the swing parks on the rogue\'s reroll window (it used to be "not offered — made inside another action"), then on its hit window', () => {
    const b = field();
    b.r.d20(18, 1, 16);
    const first = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'probe-opening', targetIds: ['orc'] });
    assert.ok(!evs(first, 'Note').some(n => /inside another action/.test(n.text)), JSON.stringify(evs(first, 'Note').map(n => n.text)));
    // The grant may be the warlord's to confirm (a printed "can"): take it when asked.
    let events = first;
    for (let guard = 0; guard < 3; guard++) {
      const ask = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'chooseEffect' | 'chooseTarget' }> => (d.kind === 'chooseEffect' || d.kind === 'chooseTarget') && d.forId === 'lord');
      if (!ask) break;
      events = ask.kind === 'chooseEffect'
        ? b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: ask.id, option: '0' })
        : b.r.do({ type: 'ChooseTarget', actorId: 'lord', decisionId: ask.id, targetId: ask.candidates[0] });
    }
    const roll = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'attackRoll' }> => d.kind === 'attackRoll' && d.forId === 'rogue');
    assert.ok(roll, `the rogue may reroll its missed swing: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))} ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
    assert.deepEqual(chain(b.r.state.suspended), ['rogue:Melee Basic Attack', 'lord:Probe Opening']);
    b.r.do({ type: 'React', actorId: 'rogue', decisionId: roll!.id, powerId: roll!.options[0].powerId });
    const w = sneakWindow(b.r);
    assert.ok(w, 'the rerolled hit offers Sneak Attack');
    const done = b.r.do({ type: 'React', actorId: 'rogue', decisionId: w!.id, powerId: w!.options[0].powerId });
    assert.equal(fired(done, 'Sneak Attack'), 1);
    assert.equal(b.r.state.suspended, null, 'the warlord\'s attack finished after the granted swing');
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });
});

describe('0.8.342 #1 the second swing of a two-swing card waits for the first swing\'s window, and the card\'s last line waits for both', () => {
  // The rogue acts first here; the orc (initiative 10) has not acted, so First Strike gives combat advantage.
  const field = () => board([
    pc('rogue', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u2', initiativeBonus: 20, className: 'rogue', weapon: dagger, abilities: AB,
      powers: [mba(9, '1d4+4', { id: 'rogue-mba' }), twoStabs()], triggers: rogueTriggers().triggers, features: rogueTriggers().features }),
    orc(),
  ]);

  it('held on the first swing, offered again on the second; the shift comes after both', () => {
    const b = field();
    assert.equal(b.r.turn(), 'rogue');
    b.r.d20(15, 15);
    const first = b.r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'two-stabs', targetIds: ['orc'] });
    assert.equal(evs(first, 'AttackDeclared').length, 1, 'the second swing waits for the first swing\'s window');
    const w1 = sneakWindow(b.r);
    assert.ok(w1, 'offered on the first swing');
    const startPos = { ...b.r.at('rogue').pos };
    const second = b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: w1!.id });
    assert.equal(evs(second, 'AttackDeclared').length, 1, 'the second swing is made once the first window is answered');
    assert.deepEqual(b.r.at('rogue').pos, startPos, 'the card\'s shift waits for the second swing too');
    const w2 = sneakWindow(b.r);
    assert.ok(w2 && w2.id !== w1!.id, 'offered again on the second swing (it was held)');
    const last = b.r.do({ type: 'React', actorId: 'rogue', decisionId: w2!.id, powerId: w2!.options[0].powerId });
    assert.equal(fired(last, 'Sneak Attack'), 1);
    // The shift (a seat's move window, or the engine's square) follows the second swing.
    const moved = evs(last, 'Moved').length + b.r.state.pendingDecisions.filter(d => d.kind === 'moveDestination').length;
    assert.ok(moved >= 1, `the shift follows: ${JSON.stringify(last.map(e => e.body.type))}`);
    replayOk(b);
  });

  it('taken on the first swing, the second swing is not offered it again (once per turn)', () => {
    const b = field();
    b.r.d20(15, 15);
    b.r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'two-stabs', targetIds: ['orc'] });
    const w1 = sneakWindow(b.r)!;
    const after = b.r.do({ type: 'React', actorId: 'rogue', decisionId: w1.id, powerId: w1.options[0].powerId });
    assert.equal(fired(after, 'Sneak Attack'), 1);
    assert.equal(evs(after, 'AttackDeclared').length, 1, 'the second swing is made');
    assert.equal(sneakWindow(b.r), undefined, 'no second offer');
    replayOk(b);
  });
});

describe('0.8.342 #1 a parked nested use survives the stored state (the delve keeps the state as JSON between commands)', () => {
  it('the two-swing card parked on its first window, stored and reloaded, finishes exactly as it does in memory', () => {
    const cast = [
      pc('rogue', { pos: { x: 6, y: 5, elev: 0 }, controller: 'player:u2', initiativeBonus: 20, className: 'rogue', weapon: dagger, abilities: AB,
        powers: [mba(9, '1d4+4', { id: 'rogue-mba' }), twoStabs()], triggers: rogueTriggers().triggers, features: rogueTriggers().features }),
      orc(),
    ];
    const play = (reload: boolean) => {
      const b = board(structuredClone(cast));
      b.r.d20(15, 15);
      b.r.do({ type: 'UsePower', actorId: 'rogue', powerId: 'two-stabs', targetIds: ['orc'] });
      if (reload) b.r.state = JSON.parse(JSON.stringify(b.r.state));
      b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: sneakWindow(b.r)!.id });
      if (reload) b.r.state = JSON.parse(JSON.stringify(b.r.state));
      const w2 = sneakWindow(b.r)!;
      b.r.do({ type: 'React', actorId: 'rogue', decisionId: w2.id, powerId: w2.options[0].powerId });
      for (const d of [...b.r.state.pendingDecisions]) b.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
      return b.r.state;
    };
    const kept = play(false), stored = play(true);
    assert.deepEqual(JSON.parse(JSON.stringify(stored)), JSON.parse(JSON.stringify(kept)));
    assert.equal(stored.suspended, null);
  });

  it('Direct the Strike parked on the directed hit, stored and reloaded, resumes the warlord\'s power after the answer', () => {
    const b = board([lord(), rogue(), orc(), orc('kobold', 6, 6)]);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'direct-the-strike', targetIds: ['rogue'] });
    const who = b.r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'chooseEffect' }> => d.kind === 'chooseEffect')!;
    b.r.d20(15);
    b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: who.id, option: '0' });
    b.r.state = JSON.parse(JSON.stringify(b.r.state));
    const w = sneakWindow(b.r)!;
    const ev = b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: w.id });
    assert.equal(fired(ev, 'Sneak Attack'), 0);
    assert.equal(b.r.state.suspended, null);
    assert.equal(b.r.state.pendingDecisions.length, 0);
    assert.equal(b.r.turn(), 'lord', 'still the warlord\'s turn, the power finished');
  });
});

describe('0.8.342 #1 Commander\'s Strike: the ally\'s swing the warlord grants waits for the ally\'s Sneak Attack answer', () => {
  /** Commander's Strike (Warlord Attack 1) as the compendium prints it. */
  const commandersStrike = (): PowerDef => card({
    name: "Commander's Strike", className: 'Warlord', keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', rangeLine: 'Melee weapon',
    target: 'One creature', effectLine: 'One of your allies can take a free action to make a melee basic attack against the target.  The ally gains a bonus to the damage roll equal to your Intelligence modifier.',
  });

  it('compiles to the ally\'s basic attack against the target', () => {
    const def = commandersStrike();
    const all = JSON.stringify([...def.effect, ...def.hit]);
    assert.ok(/"usePower"/.test(all), all);
  });

  it('the warlord beside the orc: the rogue\'s granted swing parks on its hit window, and holding it lands the hit without the dice', () => {
    const b = board([lord([commandersStrike(), mba(3, '1d8')], { x: 7, y: 4, elev: 0 }), rogue(), orc()]);
    b.r.d20(15, 15);
    let events = b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'commander-s-strike', targetIds: ['orc'] });
    for (let guard = 0; guard < 3 && !sneakWindow(b.r); guard++) {
      const ask = b.r.state.pendingDecisions.find(d => d.forId === 'lord');
      if (!ask) break;
      events = ask.kind === 'chooseTarget'
        ? b.r.do({ type: 'ChooseTarget', actorId: 'lord', decisionId: ask.id, targetId: 'rogue' })
        : b.r.do({ type: 'ChooseEffect', actorId: 'lord', decisionId: ask.id, option: '0' });
    }
    assert.equal(fired(events, 'Sneak Attack'), 0, 'not taken on its own');
    const w = sneakWindow(b.r);
    assert.ok(w, `the rogue is offered Sneak Attack: ${JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`))} ${JSON.stringify(evs(events, 'Note').map(n => n.text))}`);
    const held = b.r.do({ type: 'DeclineReaction', actorId: 'rogue', decisionId: w!.id });
    assert.equal(fired(held, 'Sneak Attack'), 0);
    assert.ok(evs(held, 'DamageApplied').some(d => d.targetId === 'orc'), 'the swing lands');
    assert.equal(b.r.state.suspended, null);
    assert.equal(b.r.state.pendingDecisions.length, 0);
    replayOk(b);
  });
});
