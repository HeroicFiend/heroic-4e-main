/**
 * 0.8.330 — monster death responses ("Trigger: The zombie drops to 0 hit points") in real fights.
 *
 * Real-play telemetry since 0.8.321 had three of them as the most-hit monster lines that still needed a hand
 * (13 hits across 28 runs): the Feasting Zombie's Clamping Bite Death Chomp, the Chitine Grunt's Dying Shriek and
 * Savage Demise (the Badger Hengeyokai Chanshi, every Monster Vault orc). `fireMonsterDeathBurst` took only an automatic
 * immediate-REACTION close burst that dealt damage and nothing else — and only while no other creature carried a
 * trigger outside a short list, a readied action or a condition. A human's Heroic Effort, a fighter's Combat Challenge
 * or a mark on the monster was enough: the monster simply died.
 *
 * The stat blocks are the production compendium's (fixtures/fix-0.8.330-death-bursts.json, fetched read-only from
 * heroic4e.com/api/entries/<id>), run through the converter the delve uses (`parseCompendiumMonster` →
 * `monsterSetupFrom`). The party is the real compiled level-1 party (gap-team-party.ts: fighter with Combat Challenge,
 * cleric, rogue, wizard — three of them human with Heroic Effort) plus the wizard's Shield as the compiler builds it.
 * Every scenario ends by replaying the log (the delve's server verification).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-death-bursts.test.ts
 */
import fs from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileMonster, monsterSetupFrom } from '../../src/combat/compileMonster.js';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena, runner, type Runner } from './harness.js';
import { hero } from './gap-team-party.js';
import type { EncounterEvent, EncounterSetup, MonsterSetup, PcSetup, PowerDef, TriggerDef } from '../../src/combat/types.js';

const FX = JSON.parse(fs.readFileSync(new URL('./fixtures/fix-0.8.330-death-bursts.json', import.meta.url), 'utf8'));
type Key = 'feastingZombie' | 'chitineGrunt' | 'badgerHengeyokai' | 'battletestedOrc' | 'abyssalGhoul' | 'bladeragerTroll' | 'aberrantWretch' | 'conniptionBug' | 'cinderhoofTrampler';

/** The wizard's Shield, in the shape `compilePcPower` builds from its card (compile-pc-power.test.ts pins it). */
const SHIELD_EFFECT = { kind: 'defenseBonus', value: 4, which: ['ac', 'ref'], duration: 'eont', who: 'self' } as const;
const SHIELD: PowerDef = {
  id: 'wiz-shield', name: 'Shield', action: 'immediateInterrupt', usage: { kind: 'encounter' }, keywords: ['arcane', 'force'], kind: 'utility',
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'creature' }, hit: [], miss: [], effect: [{ ...SHIELD_EFFECT, which: ['ac', 'ref'] }],
  trigger: { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Shield', then: { effects: [{ ...SHIELD_EFFECT, which: ['ac', 'ref'] }] } },
};

type Cell2 = { x: number; y: number };
function foe(key: Key, id: string, pos: Cell2, over: Partial<MonsterSetup> = {}): MonsterSetup {
  const m = monsterSetupFrom(parseCompendiumMonster(FX[key].source)!, { id, pos: { ...pos, elev: 0 } });
  m.initiativeBonus = -10;
  return { ...m, ...over } as MonsterSetup;
}
/** The four compiled heroes. `manual`: the wizard and the rogue are players' seats whose windows are asked. */
function party(manual: boolean, pos: Record<'fighter' | 'cleric' | 'rogue' | 'wizard', Cell2>, over: Partial<Record<'fighter' | 'cleric' | 'rogue' | 'wizard', Partial<PcSetup>>> = {}): PcSetup[] {
  const wizard = hero('wizard', { pos: { ...pos.wizard, elev: 0 }, ...(manual ? { controller: 'player:carol' } : {}), ...over.wizard });
  wizard.powers = [...wizard.powers, structuredClone(SHIELD)];
  return [
    hero('fighter', { pos: { ...pos.fighter, elev: 0 }, initiativeBonus: 30, ...over.fighter }),
    hero('cleric', { pos: { ...pos.cleric, elev: 0 }, ...over.cleric }),
    hero('rogue', { pos: { ...pos.rogue, elev: 0 }, ...(manual ? { controller: 'player:dave' } : {}), ...over.rogue }),
    wizard,
  ];
}
interface Fight { r: Runner; setup: EncounterSetup }
function fight(manual: boolean, combatants: Array<PcSetup | MonsterSetup>, options: Partial<EncounterSetup['options']> = {}): Fight {
  const setup: EncounterSetup = { seed: 330, battlefield: arena(16, 16), options: {
    mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
    knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: !manual, ...options,
  }, combatants };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replay(f: Fight): void {
  const rep = replayEvents(f.setup, f.r.log, f.r.state.rngLog);
  assert.deepEqual(rep.rejected, []);
  assert.deepEqual(rep.state, f.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}
/** A JSON round-trip of the live state (the delve persists it between commands). */
function reload(f: Fight): void { f.r.state = JSON.parse(JSON.stringify(f.r.state)); }
const pid = (f: Fight, who: string, name: string): string => f.r.at(who).powers.find(p => p.def.name === name)!.def.id;
const kill = (f: Fight, id: string, by: string): EncounterEvent[] =>
  f.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: by, targetId: id, effect: { kind: 'damage', damage: { flat: 500, type: [] } } });
const bodies = (evs: EncounterEvent[]) => evs.map(e => e.body);
const fired = (evs: EncounterEvent[], label: string) => bodies(evs).filter(b => b.type === 'TriggerFired' && b.label === label).length;
const attacksBy = (evs: EncounterEvent[], id: string) => bodies(evs).filter(b => b.type === 'AttackResolved' && b.attackerId === id);
const notAutomated = (evs: EncounterEvent[]) => bodies(evs).flatMap(b => b.type === 'NotAutomated' ? [b.text] : []);
const notes = (evs: EncounterEvent[]) => bodies(evs).flatMap(b => b.type === 'Note' ? [b.text] : []);
const died = (evs: EncounterEvent[], id: string) => bodies(evs).filter(b => b.type === 'Died' && b.combatantId === id).length;
const index = (evs: EncounterEvent[], pred: (b: EncounterEvent['body']) => boolean) => evs.findIndex(e => pred(e.body));
const conditionsOn = (f: Fight, id: string, kind: string) => f.r.at(id).conditions.filter(c => c.kind === kind);

// ── The three telemetry lines, as the compiler reads them ────────────────────────────────────────────────────────────

test('0.8.330 death bursts: the telemetry lines compile to the three shapes the engine now makes', () => {
  const card = (key: Key, name: string) => compileMonster(parseCompendiumMonster(FX[key].source)!).powers.find(p => p.name === name)!;
  const chomp = card('feastingZombie', 'Clamping Bite Death Chomp');
  assert.equal(chomp.trigger?.when, 'drops');
  assert.equal(chomp.trigger?.actionCost, 'immediateInterrupt');
  assert.deepEqual(chomp.trigger?.then.power?.area, { kind: 'melee', reach: 1 });
  assert.deepEqual(chomp.trigger?.then.power?.hit.map(e => e.kind), ['damage', 'condition']);
  const shriek = card('chitineGrunt', 'Dying Shriek');
  assert.equal(shriek.trigger?.actionCost, 'immediateInterrupt');
  assert.deepEqual(shriek.trigger?.then.effects, [{ kind: 'defenseBonus', value: -2, which: 'all', duration: 'eotnt', who: 'eachAdjacentEnemy', bonusType: 'untyped' }]);
  for (const key of ['badgerHengeyokai', 'battletestedOrc'] as const) {
    const demise = card(key, 'Savage Demise');
    assert.equal(demise.trigger?.actionCost, 'free');
    assert.deepEqual(demise.trigger?.then.effects, [{ kind: 'regainAction', action: 'standard' }]);
  }
});

// ── Per monster, in the real party, automatic reactions on and off ───────────────────────────────────────────────────

for (const manual of [false, true]) {
  const mode = manual ? 'seats asked' : 'auto reactions';

  test(`0.8.330 death bursts (${mode}): Feasting Zombie — the fighter's blow drops the minion, Death Chomp bites back and slows`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
      foe('feastingZombie', 'z1', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    // Fighter's basic attack hits (18); the chomp rolls 15 (+11 = 26 vs AC 11).
    f.r.d20(18, 15); f.r.die(8, 5);
    const evs = f.r.do({ type: 'Attack', actorId: 'fighter', powerId: pid(f, 'fighter', 'Melee Basic Attack'), targetIds: ['z1'] });
    assert.equal(died(evs, 'z1'), 1);
    assert.equal(fired(evs, 'Clamping Bite Death Chomp'), 1);
    const chomp = attacksBy(evs, 'z1');
    assert.equal(chomp.length, 1);
    assert.equal(chomp[0].type === 'AttackResolved' && chomp[0].targetId, 'fighter');
    assert.equal(f.r.at('fighter').hp, 36 - 8);
    assert.equal(conditionsOn(f, 'fighter', 'slowed').length, 1);
    // Printed cost: the zombie's immediate interrupt, on the fighter's turn.
    assert.equal(f.r.at('z1').actions.immediateUsedRound, f.r.state.round);
    // The fighter's Combat Challenge does not answer a creature that has dropped.
    assert.equal(fired(evs, 'Combat Challenge — marked enemy attacks another'), 0);
    assert.deepEqual(notAutomated(evs), []);
    assert.equal(f.r.state.pendingDeathResponses, undefined);
    assert.equal(f.r.state.deathResponsePending, undefined);
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Chitine Grunt — Dying Shriek lays -2 to all defenses on each adjacent enemy only`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 7, y: 6 }, rogue: { x: 5, y: 7 }, wizard: { x: 12, y: 2 } }),
      foe('chitineGrunt', 'grunt', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    const evs = kill(f, 'grunt', 'fighter');
    assert.equal(fired(evs, 'Dying Shriek'), 1);
    const penalised = bodies(evs).flatMap(b => b.type === 'ConditionApplied' && b.kind === 'defenseBonus' ? [b.targetId] : []);
    assert.deepEqual(penalised.sort(), ['cleric', 'fighter']);
    const pen = conditionsOn(f, 'fighter', 'defenseBonus')[0];
    assert.equal((pen.data as { value?: number } | undefined)?.value, -2);
    assert.equal(pen.duration.kind, 'untilEndOfTargetNextTurn');
    // No attack roll, no second expenditure of the card.
    assert.equal(attacksBy(evs, 'grunt').length, 0);
    assert.equal(bodies(evs).filter(b => b.type === 'PowerExpended' && b.combatantId === 'grunt').length, 1);
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Battletested Orc — Savage Demise makes its Battleaxe against the killer at no immediate cost`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
      foe('battletestedOrc', 'orc', { x: 6, y: 5 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
    f.r.d20(15); f.r.die(10, 5);
    const evs = kill(f, 'orc', 'fighter');
    assert.equal(fired(evs, 'Savage Demise'), 1);
    assert.ok(notes(evs).some(t => /Savage Demise: Battletested Orc takes a standard action as it drops — the engine makes its Battleaxe against fighter/.test(t)));
    const axe = attacksBy(evs, 'orc');
    assert.equal(axe.length, 1);
    assert.equal(f.r.at('fighter').hp, 36 - 10);
    assert.equal(f.r.at('orc').actions.immediateUsedRound ?? null, null);
    // The card is spent; the orc is dead once its response is over.
    assert.equal(f.r.at('orc').powers.find(p => p.def.name === 'Savage Demise')!.expended, true);
    assert.equal(f.r.at('orc').status.dead, true);
    assert.equal(died(evs, 'orc'), 1);
    assert.ok(index(evs, b => b.type === 'Died') < index(evs, b => b.type === 'AttackResolved'));
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Badger Hengeyokai — Savage Demise swings the reach-2 Guan Dao at the killer two squares off`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 4, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
      foe('badgerHengeyokai', 'hy', { x: 6, y: 5 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
    f.r.d20(15); f.r.die(8, 4, 4);
    const evs = kill(f, 'hy', 'fighter');
    const swing = attacksBy(evs, 'hy');
    assert.equal(swing.length, 1);
    assert.equal(swing[0].type === 'AttackResolved' && swing[0].targetId, 'fighter');
    assert.ok(notes(evs).some(t => /the engine makes its Guan Dao against fighter/.test(t)));
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Abyssal Ghoul — Dead Blood (no action) deals 10 necrotic to each enemy in the burst, not to its ally`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 7, y: 6 }, rogue: { x: 4, y: 7 }, wizard: { x: 12, y: 2 } }),
      foe('abyssalGhoul', 'ghoul', { x: 6, y: 5 }), foe('feastingZombie', 'z1', { x: 6, y: 4 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    const hp = { fighter: f.r.at('fighter').hp, cleric: f.r.at('cleric').hp, rogue: f.r.at('rogue').hp };
    const evs = kill(f, 'ghoul', 'fighter');
    assert.equal(fired(evs, 'Dead Blood'), 1);
    assert.equal(attacksBy(evs, 'ghoul').length, 0);
    assert.equal(f.r.at('fighter').hp, hp.fighter - 10);
    assert.equal(f.r.at('cleric').hp, hp.cleric - 10);
    assert.equal(f.r.at('rogue').hp, hp.rogue);
    assert.equal(f.r.at('z1').hp, 1);
    assert.equal(bodies(evs).filter(b => b.type === 'PowerExpended' && b.combatantId === 'ghoul').length, 1);
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Bladerager Troll — Death Burst attacks every creature in the burst; "the troll is destroyed" is the death already applied`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 8, y: 6 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
      foe('bladeragerTroll', 'troll', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    f.r.d20(15, 15); f.r.die(6, 3, 3, 3, 3, 3, 3, 3, 3);
    const evs = kill(f, 'troll', 'fighter');
    assert.deepEqual(attacksBy(evs, 'troll').map(b => b.type === 'AttackResolved' ? b.targetId : '').sort(), ['cleric', 'fighter']);
    // 0.8.330 (found-bugs lane): on its own death response the troll's being destroyed is the death the engine applied —
    // read as nothing, no longer a note on every death (compileMonster `selfDestroyedOnDeath`).
    assert.ok(!notAutomated(evs).includes('The troll is destroyed'));
    assert.ok(!notAutomated(evs).some(t => /not automated/.test(t)));
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Aberrant Wretch — Pitiful Wail dazes each adjacent enemy (save ends)`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 7, y: 5 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
      foe('aberrantWretch', 'wretch', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    const evs = kill(f, 'wretch', 'fighter');
    assert.equal(fired(evs, 'Pitiful Wail'), 1);
    const dazed = bodies(evs).flatMap(b => b.type === 'ConditionApplied' && b.kind === 'dazed' && b.sourceId === 'wretch' ? [b.targetId] : []);
    assert.deepEqual(dazed.sort(), ['cleric', 'fighter']);
    assert.equal(f.r.at('fighter').conditions.find(c => c.kind === 'dazed' && c.sourceLabel === 'Pitiful Wail')?.duration.kind, 'saveEnds');
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Conniption Bug — Death Vice (no action) lays ongoing 10 on a hit`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
      foe('conniptionBug', 'bug', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    f.r.d20(15);
    const evs = kill(f, 'bug', 'fighter');
    assert.equal(fired(evs, 'Death Vice'), 1);
    assert.equal(attacksBy(evs, 'bug').length, 1);
    assert.equal(conditionsOn(f, 'fighter', 'ongoing').length, 1);
    replay(f);
  });

  test(`0.8.330 death bursts (${mode}): Cinderhoof Trampler — a response that uses another power stays a loud note, nothing spent`, () => {
    const f = fight(manual, [...party(manual, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
      foe('cinderhoofTrampler', 'ct', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
    const evs = kill(f, 'ct', 'fighter');
    assert.deepEqual(notAutomated(evs), ['Trampler Ferocity: not automated — it uses another power (Gore) as it drops, which the engine does not make for a creature that has dropped yet']);
    assert.equal(fired(evs, 'Trampler Ferocity'), 0);
    assert.equal(attacksBy(evs, 'ct').length, 0);
    assert.equal(f.r.at('ct').actions.immediateUsedRound ?? null, null);
    assert.equal(died(evs, 'ct'), 1);
    replay(f);
  });
}

// ── Windows the burst opens: answered, declined, timed out, reloaded ─────────────────────────────────────────────────

/** A zombie beside the wizard; the rogue (a seat, four squares off) drops it — so the chomp goes to the wizard. */
function chompAtTheWizard(extraFoes: MonsterSetup[] = []): { f: Fight; evs: EncounterEvent[]; windowId: string } {
  const f = fight(true, [...party(true, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 10, y: 5 }, wizard: { x: 7, y: 6 } }),
    foe('feastingZombie', 'z1', { x: 6, y: 5 }), ...extraFoes]);
  // 5 + 11 = 16: hits the wizard's AC 14, misses it under Shield (18).
  f.r.d20(5);
  const evs = kill(f, 'z1', 'rogue');
  const w = f.r.state.pendingDecisions.find(d => d.forId === 'wizard' && d.kind === 'attackHit');
  assert.ok(w, 'the chomp opens the wizard\'s Shield window');
  return { f, evs, windowId: w.id };
}

test('0.8.330 death bursts: the chomp at the wizard waits on Shield; Shield taken turns the hit into a miss', () => {
  const { f, evs, windowId } = chompAtTheWizard([foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  assert.ok(f.r.state.suspended);
  assert.equal(f.r.at('z1').status.dead, true);
  assert.equal(f.r.at('wizard').hp, 28);
  assert.equal(died(evs, 'z1'), 1);
  reload(f);
  const answer = f.r.do({ type: 'Interrupt', actorId: 'wizard', decisionId: windowId, powerId: 'wiz-shield' });
  assert.equal(fired(answer, 'Shield'), 1);
  assert.equal(f.r.at('wizard').hp, 28);
  assert.equal(conditionsOn(f, 'wizard', 'slowed').length, 0);
  assert.equal(f.r.state.suspended, null);
  assert.equal(f.r.state.pendingDecisions.length, 0);
  assert.equal(f.r.state.deathResponsePending, undefined);
  replay(f);
});

test('0.8.330 death bursts: the chomp at the wizard — Shield declined, the bite and its slow land', () => {
  const { f, windowId } = chompAtTheWizard([foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  reload(f);
  f.r.do({ type: 'DeclineReaction', actorId: 'wizard', decisionId: windowId });
  assert.equal(f.r.at('wizard').hp, 20);
  assert.equal(conditionsOn(f, 'wizard', 'slowed').length, 1);
  assert.equal(f.r.state.suspended, null);
  replay(f);
});

test('0.8.330 death bursts: the chomp at the wizard — the window times out (ResolveDecision), the bite lands', () => {
  const { f, windowId } = chompAtTheWizard([foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  const evs = f.r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: windowId });
  assert.ok(bodies(evs).some(b => b.type === 'DecisionResolved' && b.byTimeout));
  assert.equal(f.r.at('wizard').hp, 20);
  assert.equal(f.r.state.suspended, null);
  replay(f);
});

test('0.8.330 death bursts: the last monster\'s chomp paused on Shield — the encounter ends only after the window is answered', () => {
  const { f, evs, windowId } = chompAtTheWizard();
  assert.equal(f.r.state.phase, 'combat');
  assert.equal(bodies(evs).filter(b => b.type === 'EncounterCleared').length, 0);
  assert.equal(f.r.state.deathResponsePending, true);
  const answer = f.r.do({ type: 'DeclineReaction', actorId: 'wizard', decisionId: windowId });
  const hit = index(answer, b => b.type === 'DamageApplied' && b.targetId === 'wizard');
  const cleared = index(answer, b => b.type === 'EncounterCleared');
  assert.ok(hit >= 0 && cleared > hit, 'cleared after the bite');
  assert.equal(f.r.state.phase, 'ended');
  replay(f);
});

// ── Several at once, chains, heroes dropped ──────────────────────────────────────────────────────────────────────────

test('0.8.330 death bursts: one Cloud of Daggers drops two zombies — each chomp follows its own swing, each pays its own immediate', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 4 }, cleric: { x: 2, y: 3 }, rogue: { x: 5, y: 7 }, wizard: { x: 10, y: 10 } }, { wizard: { initiativeBonus: 40 } }),
    foe('feastingZombie', 'z1', { x: 6, y: 5 }), foe('feastingZombie', 'z2', { x: 6, y: 6 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  assert.equal(f.r.turn(), 'wizard');
  f.r.d20(18, 18, 18, 15, 15); f.r.die(6, 3, 3, 3, 3);
  const evs = f.r.do({ type: 'Attack', actorId: 'wizard', powerId: pid(f, 'wizard', 'Cloud of Daggers'), targetIds: ['z1'], origin: { x: 6, y: 5 } });
  assert.equal(died(evs, 'z1') + died(evs, 'z2'), 2);
  assert.equal(fired(evs, 'Clamping Bite Death Chomp'), 2);
  assert.equal(attacksBy(evs, 'z1').length, 1);
  assert.equal(attacksBy(evs, 'z2').length, 1);
  // z1's chomp lands before the cloud's swing at z2.
  const z1Chomp = index(evs, b => b.type === 'AttackResolved' && b.attackerId === 'z1');
  const cloudAtZ2 = index(evs, b => b.type === 'AttackResolved' && b.attackerId === 'wizard' && b.targetId === 'z2');
  assert.ok(z1Chomp >= 0 && z1Chomp < cloudAtZ2);
  assert.equal(f.r.at('z1').actions.immediateUsedRound, f.r.state.round);
  assert.equal(f.r.at('z2').actions.immediateUsedRound, f.r.state.round);
  replay(f);
});

test('0.8.330 death bursts: a death burst drops a hero — the cleric goes down dying, the fight goes on', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 8, y: 6 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
    foe('bladeragerTroll', 'troll', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  // 10 hit points: the burst's 19 leaves the cleric at -9, dying (above its negative bloodied value, -15).
  f.r.do({ type: 'SetHp', actorId: 'host', targetId: 'cleric', hp: 10 });
  f.r.d20(15, 15); f.r.die(6, 3, 3, 3, 3, 3, 3, 3, 3);
  kill(f, 'troll', 'fighter');
  assert.equal(f.r.at('cleric').status.dying, true);
  assert.equal(f.r.at('cleric').status.dead, false);
  assert.equal(f.r.state.phase, 'combat');
  replay(f);
});

test('0.8.330 death bursts: a death burst that drops the last standing hero ends the fight as a wipe, after the burst', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 8, y: 6 }, rogue: { x: 5, y: 7 }, wizard: { x: 4, y: 4 } }),
    foe('bladeragerTroll', 'troll', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })], { autoWipe: true });
  for (const id of ['fighter', 'cleric', 'rogue', 'wizard']) f.r.do({ type: 'SetHp', actorId: 'host', targetId: id, hp: 3 });
  f.r.d20(15, 15, 15, 15, 15); f.r.die(6, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3);
  const evs = kill(f, 'troll', 'fighter');
  const lastHit = evs.map(e => e.body).reduce((at, b, i) => b.type === 'DamageApplied' && b.sourceId === 'troll' ? i : at, -1);
  const ended = index(evs, b => b.type === 'EncounterEnded');
  assert.ok(lastHit >= 0 && ended > lastHit);
  assert.equal(f.r.state.outcome, 'wipe');
  replay(f);
});

test('0.8.330 death bursts: a troll\'s burst drops its allied zombie — the zombie\'s chomp follows, aimed at an enemy', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 4, y: 8 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }),
    foe('bladeragerTroll', 'troll', { x: 6, y: 5 }), foe('feastingZombie', 'z1', { x: 5, y: 7 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  f.r.d20(15, 15, 15, 15); f.r.die(6, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3);
  const evs = kill(f, 'troll', 'fighter');
  assert.equal(died(evs, 'z1'), 1);
  assert.equal(fired(evs, 'Clamping Bite Death Chomp'), 1);
  const chomp = attacksBy(evs, 'z1');
  assert.equal(chomp.length, 1);
  // Its killer is the troll, its own ally: the chomp goes to an enemy beside it instead.
  assert.ok(chomp[0].type === 'AttackResolved' && ['fighter', 'cleric'].includes(chomp[0].targetId));
  replay(f);
});

// ── The killing blow's own shape: an opportunity attack, a reaction, a charge, a turn change ─────────────────────────

test('0.8.330 death bursts: the fighter\'s automatic OA drops the orc on its own move — Savage Demise (free) is made on its own turn', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
    foe('battletestedOrc', 'orc', { x: 6, y: 5 }, { initiativeBonus: 50, maxHp: 5 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  assert.equal(f.r.turn(), 'orc');
  f.r.d20(18, 15); f.r.die(8, 6); f.r.die(10, 5);
  const evs = f.r.do({ type: 'Move', actorId: 'orc', mode: 'walk', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }] });
  assert.ok(bodies(evs).some(b => b.type === 'OATaken'));
  assert.equal(died(evs, 'orc'), 1);
  assert.equal(fired(evs, 'Savage Demise'), 1);
  assert.equal(attacksBy(evs, 'orc').length, 1);
  replay(f);
});

test('0.8.330 death bursts: an OA drops the zombie on its own move — the chomp (immediate) is not taken on its own turn, and nothing is noted', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
    foe('feastingZombie', 'z1', { x: 6, y: 5 }, { initiativeBonus: 50 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  f.r.d20(18); f.r.die(8, 6);
  const evs = f.r.do({ type: 'Move', actorId: 'z1', mode: 'walk', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }] });
  assert.equal(died(evs, 'z1'), 1);
  assert.equal(fired(evs, 'Clamping Bite Death Chomp'), 0);
  assert.deepEqual(notAutomated(evs), []);
  replay(f);
});

test('0.8.330 death bursts: a seat\'s TakeOA drops the orc mid-move — Savage Demise follows, the move is over', () => {
  const f = fight(true, [...party(true, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 5, y: 5 }, wizard: { x: 12, y: 2 } }),
    foe('battletestedOrc', 'orc', { x: 6, y: 5 }, { initiativeBonus: 50, maxHp: 1 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  f.r.do({ type: 'Move', actorId: 'orc', mode: 'walk', path: [{ x: 7, y: 5 }, { x: 8, y: 5 }] });
  const oa = f.r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack' && d.forId === 'rogue');
  assert.ok(oa);
  reload(f);
  f.r.d20(18, 15); f.r.die(4, 4); f.r.die(10, 5);
  const evs = f.r.do({ type: 'TakeOA', actorId: 'rogue', decisionId: oa.id });
  assert.equal(died(evs, 'orc'), 1);
  assert.equal(fired(evs, 'Savage Demise'), 1);
  const axe = attacksBy(evs, 'orc');
  assert.equal(axe.length, 1);
  assert.equal(axe[0].type === 'AttackResolved' && axe[0].targetId, 'rogue');
  assert.equal(f.r.state.suspended, null);
  assert.equal(f.r.state.pendingDecisions.length, 0);
  replay(f);
});

test('0.8.330 death bursts: a seat\'s interrupt (Interrupt) drops the attacking orc — its swing is cut short, Savage Demise follows', () => {
  const riposte: TriggerDef = { when: 'attacked', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Riposte', then: { usePower: '$mba' } };
  const f = fight(true, [...party(true, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 5, y: 5 }, wizard: { x: 7, y: 6 } }, { rogue: { triggers: [riposte] } }),
    foe('battletestedOrc', 'orc', { x: 6, y: 5 }, { maxHp: 1, initiativeBonus: 50 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  f.r.do({ type: 'Attack', actorId: 'orc', powerId: pid(f, 'orc', 'Battleaxe'), targetIds: ['rogue'] });
  const w = f.r.state.pendingDecisions.find(d => d.forId === 'rogue');
  assert.ok(w);
  reload(f);
  f.r.d20(18, 12); f.r.die(4, 4); f.r.die(10, 5);
  const evs = f.r.do({ type: 'Interrupt', actorId: 'rogue', decisionId: w.id, powerId: w.options[0].powerId });
  assert.equal(died(evs, 'orc'), 1);
  assert.equal(fired(evs, 'Savage Demise'), 1);
  // One orc attack resolves: the Savage Demise swing, not the Battleaxe the riposte interrupted.
  const orcSwings = attacksBy(evs, 'orc');
  assert.equal(orcSwings.length, 1);
  assert.ok(index(evs, b => b.type === 'AttackResumed') < index(evs, b => b.type === 'AttackResolved' && b.attackerId === 'orc'));
  assert.equal(f.r.state.suspended, null);
  replay(f);
});

test('0.8.330 death bursts: automatic Combat Challenge drops the marked orc as it swings at the wizard — Savage Demise answers the fighter', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 7, y: 5 } }),
    foe('battletestedOrc', 'orc', { x: 6, y: 5 }, { maxHp: 6 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  f.r.d20(18); f.r.die(8, 1);
  f.r.do({ type: 'Attack', actorId: 'fighter', powerId: pid(f, 'fighter', 'Melee Basic Attack'), targetIds: ['orc'] });
  assert.equal(f.r.at('orc').marks.markedBy, 'fighter');
  f.r.untilTurn('orc');
  f.r.d20(18, 15); f.r.die(8, 6); f.r.die(10, 5);
  const evs = f.r.do({ type: 'Attack', actorId: 'orc', powerId: pid(f, 'orc', 'Battleaxe'), targetIds: ['wizard'] });
  assert.equal(fired(evs, 'Combat Challenge — marked enemy attacks another'), 1);
  assert.equal(died(evs, 'orc'), 1);
  const swings = attacksBy(evs, 'orc');
  assert.equal(swings.length, 1);
  assert.equal(swings[0].type === 'AttackResolved' && swings[0].targetId, 'fighter');
  assert.equal(f.r.at('wizard').hp, 28);
  replay(f);
});

test('0.8.330 death bursts: a charge drops the troll — its Death Burst answers inside the Charge command', () => {
  const f = fight(false, [...party(false, { fighter: { x: 2, y: 5 }, cleric: { x: 2, y: 12 }, rogue: { x: 12, y: 12 }, wizard: { x: 12, y: 2 } }),
    foe('bladeragerTroll', 'troll', { x: 6, y: 5 }, { maxHp: 8 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  f.r.d20(18, 15); f.r.die(8, 6); f.r.die(6, 3, 3, 3, 3);
  const evs = f.r.do({ type: 'Charge', actorId: 'fighter', powerId: pid(f, 'fighter', 'Melee Basic Attack'), targetId: 'troll', path: [{ x: 3, y: 5 }, { x: 4, y: 5 }, { x: 5, y: 5 }] });
  assert.equal(died(evs, 'troll'), 1);
  assert.equal(attacksBy(evs, 'troll').length, 1);
  assert.ok(!notAutomated(evs).some(t => /not automated/.test(t)));
  // The charge's own bookkeeping still finishes.
  assert.equal(f.r.at('fighter').actions.charged, true);
  replay(f);
});

test('0.8.330 death bursts: ongoing damage drops the ghoul at the start of its own turn — Dead Blood is made; a zombie\'s chomp is not (own turn)', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
    foe('abyssalGhoul', 'ghoul', { x: 6, y: 5 }), foe('feastingZombie', 'z1', { x: 5, y: 6 }, { initiativeBonus: -20 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  f.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'fighter', targetId: 'ghoul', effect: { kind: 'ongoing', amount: 500, type: 'fire' } });
  f.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'fighter', targetId: 'z1', effect: { kind: 'ongoing', amount: 5, type: 'fire' } });
  const before = f.r.at('fighter').hp;
  const toGhoul = f.r.untilTurn('ghoul');
  assert.equal(died(toGhoul, 'ghoul'), 1);
  assert.equal(fired(toGhoul, 'Dead Blood'), 1);
  assert.equal(f.r.at('fighter').hp, before - 10);
  f.r.endTurn();
  f.r.untilTurn('z1');
  assert.equal(f.r.at('z1').status.dead, true);
  assert.equal(fired(f.r.log, 'Clamping Bite Death Chomp'), 0);
  assert.equal(notAutomated(f.r.log).filter(t => /Death Chomp/.test(t)).length, 0);
  replay(f);
});

test('0.8.330 death bursts: a monster dropping as a hero\'s turn ends — refused loudly, with the reason', () => {
  const searing: TriggerDef = { when: 'endOfTurn', who: 'self', actionCost: 'none', auto: true, label: 'Searing Presence', then: { effects: [{ kind: 'damage', damage: { flat: 500, type: ['fire'] }, who: 'eachAdjacentEnemy' }] } };
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }, { fighter: { triggers: [searing] } }),
    foe('abyssalGhoul', 'ghoul', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  const hp = f.r.at('fighter').hp;
  const evs = f.r.endTurn();
  assert.equal(died(evs, 'ghoul'), 1);
  assert.deepEqual(notAutomated(evs), ['Dead Blood: not automated — Abyssal Ghoul dropped as a turn was ending, and the engine cannot yet hold the next turn back for the response']);
  assert.equal(fired(evs, 'Dead Blood'), 0);
  assert.equal(f.r.at('fighter').hp, hp);
  replay(f);
});

// ── What the cost, the dead creature and the board still refuse ──────────────────────────────────────────────────────

test('0.8.330 death bursts: a dominated orc takes no free action as it drops', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
    foe('battletestedOrc', 'orc', { x: 6, y: 5 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  f.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'wizard', targetId: 'orc', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds', who: 'target' } });
  const evs = kill(f, 'orc', 'fighter');
  assert.ok(notes(evs).includes('Savage Demise: not taken — Battletested Orc is dominated'));
  assert.equal(fired(evs, 'Savage Demise'), 0);
  assert.equal(attacksBy(evs, 'orc').length, 0);
  replay(f);
});

test('0.8.330 death bursts: Savage Demise with no enemy in reach of any attack is the DM\'s, said loudly', () => {
  const f = fight(false, [...party(false, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 4 }, wizard: { x: 2, y: 12 } }),
    foe('badgerHengeyokai', 'hy', { x: 13, y: 13 }), foe('feastingZombie', 'far', { x: 14, y: 2 })]);
  const evs = kill(f, 'hy', 'wizard');
  assert.equal(fired(evs, 'Savage Demise'), 1);
  assert.equal(attacksBy(evs, 'hy').length, 0);
  assert.ok(notAutomated(evs).some(t => /Savage Demise: Badger Hengeyokai Chanshi takes a standard action as it drops, and no basic or at-will attack of its reaches an enemy/.test(t)));
  replay(f);
});

test('0.8.330 death bursts: the chomp with nobody beside the zombie is lost, and the log says so', () => {
  const f = fight(false, [...party(false, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 10, y: 5 }, wizard: { x: 12, y: 2 } }),
    foe('feastingZombie', 'z1', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  const evs = kill(f, 'z1', 'rogue');
  assert.equal(fired(evs, 'Clamping Bite Death Chomp'), 1);
  assert.equal(attacksBy(evs, 'z1').length, 0);
  assert.ok(notes(evs).includes('Clamping Bite Death Chomp: no enemy within reach of Feasting Zombie\'s Clamping Bite Death Chomp as it drops — the response is lost'));
  replay(f);
});

test('0.8.330 death bursts: a readied "attacks me" action is not set off by a death response — it stays readied', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 2, y: 9 }, wizard: { x: 12, y: 2 } }),
    foe('feastingZombie', 'z1', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  f.r.do({ type: 'Ready', actorId: 'fighter', trigger: 'attacksMe', powerId: pid(f, 'fighter', 'Melee Basic Attack') });
  f.r.endTurn();
  f.r.d20(15);
  const evs = kill(f, 'z1', 'rogue');
  const chomp = attacksBy(evs, 'z1');
  assert.equal(chomp.length, 1);
  assert.equal(chomp[0].type === 'AttackResolved' && chomp[0].targetId, 'fighter');
  assert.equal(bodies(evs).filter(b => b.type === 'ReadiedTriggered').length, 0);
  assert.ok(f.r.at('fighter').actions.readied);
  replay(f);
});

test('0.8.330 death bursts: a monster dropping at the start of another creature\'s turn — refused loudly, with the reason', () => {
  const blaze: TriggerDef = { when: 'startOfTurn', who: 'self', actionCost: 'none', auto: true, label: 'Blazing Start', then: { effects: [{ kind: 'damage', damage: { flat: 500, type: ['fire'] }, who: 'eachAdjacentEnemy' }] } };
  const f = fight(false, [...party(false, { fighter: { x: 2, y: 2 }, cleric: { x: 2, y: 3 }, rogue: { x: 5, y: 5 }, wizard: { x: 12, y: 2 } }, { rogue: { triggers: [blaze], initiativeBonus: 20 } }),
    foe('abyssalGhoul', 'ghoul', { x: 6, y: 5 }), foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  assert.equal(f.r.turn(), 'fighter');
  const evs = f.r.endTurn();
  assert.equal(f.r.turn(), 'rogue');
  assert.equal(died(evs, 'ghoul'), 1);
  assert.deepEqual(notAutomated(evs), ['Dead Blood: not automated — Abyssal Ghoul dropped during a turn change, and the engine cannot yet hold the next turn back for the response']);
  replay(f);
});

test('0.8.330 death bursts: the Boneshard Skeleton (the one shape made before) now answers in the real party too', () => {
  const bone = JSON.parse(fs.readFileSync(new URL('./fixtures/pass44-death-boneshard.json', import.meta.url), 'utf8')).source;
  const skeleton = { ...monsterSetupFrom(parseCompendiumMonster(bone)!, { id: 'bones', pos: { x: 6, y: 5, elev: 0 } }), initiativeBonus: -10 } as MonsterSetup;
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 7, y: 6 }, rogue: { x: 2, y: 12 }, wizard: { x: 12, y: 2 } }), skeleton, foe('battletestedOrc', 'far', { x: 14, y: 14 })]);
  // Before 0.8.330 the humans' Heroic Effort and the fighter's Combat Challenge held it back ("no unresolved hooks").
  f.r.d20(15, 15); f.r.die(6, 2, 3, 2, 3);
  const evs = kill(f, 'bones', 'fighter');
  assert.deepEqual(attacksBy(evs, 'bones').map(b => b.type === 'AttackResolved' ? b.targetId : '').sort(), ['cleric', 'fighter']);
  assert.deepEqual(notAutomated(evs), []);
  replay(f);
});

test('0.8.330 death bursts: a stunned troll still makes its no-action Death Burst; a stunned orc takes no free Savage Demise', () => {
  const f = fight(false, [...party(false, { fighter: { x: 5, y: 5 }, cleric: { x: 2, y: 3 }, rogue: { x: 10, y: 10 }, wizard: { x: 12, y: 2 } }),
    foe('bladeragerTroll', 'troll', { x: 6, y: 5 }), foe('battletestedOrc', 'orc', { x: 11, y: 10 }), foe('feastingZombie', 'far', { x: 14, y: 14 })]);
  for (const id of ['troll', 'orc']) f.r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'wizard', targetId: id, effect: { kind: 'condition', condition: 'stunned', duration: 'saveEnds', who: 'target' } });
  f.r.d20(15); f.r.die(6, 3, 3, 3, 3);
  const troll = kill(f, 'troll', 'fighter');
  assert.equal(fired(troll, 'Death Burst'), 1);
  assert.equal(attacksBy(troll, 'troll').length, 1);
  assert.ok(!notes(troll).some(t => /cut short/.test(t)));
  const orc = kill(f, 'orc', 'rogue');
  assert.equal(fired(orc, 'Savage Demise'), 0);
  assert.equal(attacksBy(orc, 'orc').length, 0);
  assert.deepEqual(notAutomated(orc), []);
  replay(f);
});
