/**
 * 0.8.331 — lane druid-grammar-1003: a user's delve report (tracker tkcI0L0puFQabJEx7g7t, 
 * Legend L15) items 1, 2 and 5, and three grammar items owed from 0.8.330.
 *
 *  1. "druid beast form isn't a stance, saw that tag added" — Wild Shape's beast form (PHB2 p.83; RC p.308 "Beast Form")
 *     is a FORM: the tracker tagged it "stance", the hero card's clock read "stance", the log said "takes the beast
 *     stance". A stance entered or ended beside it must leave the form (and the form's aura) alone.
 *  2. Wildfire Aura (HotEC druid attack 9): the aura is on the view as the monsters' are; "until you dismiss it as a
 *     minor action" is the owner's to end; "Once per round as a minor action while you are in beast form, you can
 *     increase the aura's size by 1 (up to aura 5)" is a granted minor action, once per round, in beast form only.
 *  5. Acid Surge (Dragon 380): "You must end your movement in an unoccupied square."
 *
 * Contract: ENGINE-SEMANTICS.md (S6 stances; 0.8.331).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-druid-grammar.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, mba, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';
import type { Decision, Effect, EncounterSetup, MonsterSetup, PcSetup } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { arena } from './harness.js';
import { inBeastForm, conditionTag } from '../../src/combat/conditions.js';
import { view } from '../../src/combat/view.js';
import { describeEvents } from '../../src/combat/describe.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { auraGrowFrom } from '../../src/combat/effectText.js';

const AB = { str: 12, con: 14, dex: 12, int: 10, wis: 18, cha: 10 };

/** The druid at (2,2) acting first, an orc where the row puts it. */
function duel(powers: PowerDef[], opts: { orcAt?: { x: number; y: number }; hero?: Partial<PcSetup>; extra?: Parameters<typeof encounter>[0]['combatants'] } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, maxHp: 60, className: 'druid', ...opts.hero }),
    monster('orc', { pos: { ...(opts.orcAt ?? { x: 3, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ...(opts.extra ?? []),
  ] }));
  r.start();
  return r;
}

/** Wild Shape (PHB2), as the grammar reads "You change from your humanoid form into beast form or vice versa." — here
 *  with an aura on the form, so a stance ending beside it can be seen to leave it alone. */
const wildShape = (aura = false): PowerDef => power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true, ...(aura ? { aura: { label: 'Musk', radius: 1, effects: {} } } : {}) }],
});

/** A plain stance with an aura of its own (a free action, so the druid's minor is left for the next card). */
const stanceCard = (): PowerDef => power({
  id: 'pw-stance', name: 'Dancing Stance', kind: 'utility', action: 'free', usage: { kind: 'atWill' }, keywords: ['stance'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'dancing', modifiers: [], form: 'stance', aura: { label: 'Dancing Ring', radius: 1, effects: {} } } as Effect],
});

describe('0.8.331 #1 — beast form is a form, not a stance (tkcI0L0puFQabJEx7g7t)', () => {
  it('a druid in beast form who assumes a stance is still in beast form; the stance ending leaves the form and its aura', () => {
    const r = duel([wildShape(true), stanceCard()]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.equal(inBeastForm(r.at('hero')), true);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance' });
    assert.equal(inBeastForm(r.at('hero')), true, 'assuming a stance does not end the form');
    assert.equal(r.at('hero').conditions.filter(x => x.kind === 'stance').length, 2, 'the stance and the form stand together');
    const stanceId = r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'stance')!.id;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: stanceId });
    assert.equal(inBeastForm(r.at('hero')), true, 'the stance ending does not end the form');
    assert.deepEqual(r.at('hero').passives.auras.map(a => a.id), ['stance:beast'], "only the stance's own aura came down");
  });

  it('the table never calls the form a stance: the tag, the hero card\'s clock and the log', () => {
    const r = duel([wildShape(), stanceCard()]);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    const form = r.at('hero').conditions.find(x => x.kind === 'stance')!;
    assert.equal(conditionTag(form), 'beast form');
    const chip = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.conditions.find(x => x.kind === 'stance')!;
    assert.equal(chip.label, 'beast form');
    assert.equal(chip.durationLabel, 'until you change back');
    assert.equal(ev(events, 'StanceEntered').form, 'form');
    const lines = describeEvents(r.state, events).map(l => l.text);
    assert.ok(lines.some(t => /changes into beast form/.test(t)), lines.join(' | '));
    assert.ok(!lines.some(t => /stance/.test(t)), lines.join(' | '));
    // A real stance still says so.
    const st = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance' });
    assert.equal(ev(st, 'StanceEntered').form, undefined);
    assert.ok(describeEvents(r.state, st).some(l => /takes the dancing stance/.test(l.text)));
    assert.equal(conditionTag(r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'stance')!), 'stance');
    // And leaving the form says the druid changes back.
    const back = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.equal(evs(back, 'StanceEnded')[0].form, 'form');
    assert.ok(describeEvents(r.state, back).some(l => /returns to humanoid form/.test(l.text)));
  });
});


// ── #2 Wildfire Aura ─────────────────────────────────────────────────────────

/** Wildfire Aura as the compendium prints it (HotEC, Druid Attack 9). */
const wildfireInput = (): PcPowerInput => ({
  id: 'pw-wildfire', name: 'Wildfire Aura', usage: 'Daily', actionType: 'Standard Action', attackType: 'Close burst 1', rangeLine: 'Close burst 1',
  keywords: ['Aura', 'Beast Form', 'Elemental', 'Fire', 'Implement', 'Primal'], className: 'Druid', target: 'Each enemy in the burst',
  attackLine: 'Wisdom vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 20, computedDamageExpression: null, type: 'Attack', level: 9,
  hitLine: '2d8 + Wisdom modifier fire damage.', missLine: 'Half damage.',
  effectLine: "You activate an aura 1 that lasts until the end of the encounter or until you dismiss it as a minor action. Any enemy that ends its turn in the aura takes fire damage equal to your Wisdom modifier. Once per round as a minor action while you are in beast form, you can increase the aura's size by 1 (up to aura 5).",
});

describe('0.8.331 #2 — Wildfire Aura: the aura is drawn, dismissed as a minor action, grown once per round in beast form (tkcI0L0puFQabJEx7g7t)', () => {
  it('compiles the growth sentence as the owner\'s permission on the aura — nothing of the card is noted', () => {
    const c = compilePcPower(wildfireInput(), { level: 9, abilities: AB });
    const aura = c.def.effect.find(e => e.kind === 'aura') as Extract<Effect, { kind: 'aura' }>;
    assert.deepEqual(aura.grow, { by: 1, action: 'minor', max: 5, oncePerRound: true, requires: { kind: 'self.stance', form: 'form', label: 'beast' } });
    assert.deepEqual(aura.duration, { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' });
    assert.deepEqual(c.notAutomated, []);
  });

  it('reads the family, not the card: the action after the verb, "decrease", a state it cannot judge is reported, a sentence without an action is reported', () => {
    assert.deepEqual(auraGrowFrom("As a minor action, you can increase the aura's size by 2, to a maximum of aura 4."), { by: 2, action: 'minor', max: 4 });
    assert.deepEqual(auraGrowFrom("Once per turn, you can reduce the size of the aura by 1 as a free action."), { by: -1, action: 'free', oncePerTurn: true });
    assert.equal(auraGrowFrom("As a minor action while you are standing on a mountain, you can increase the aura's size by 1."), 'unread');
    assert.equal(auraGrowFrom("You can increase the aura's size by 1."), 'unread');
    assert.equal(auraGrowFrom('Any enemy that ends its turn in the aura takes fire damage equal to your Wisdom modifier.'), null);
  });

  function druid(): Runner {
    const r = duel([wildShape(), compilePcPower(wildfireInput(), { level: 9, abilities: AB }).def], { orcAt: { x: 3, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    r.d20(15); r.die(8, 4, 4);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wildfire' });
    return r;
  }
  const growCard = (r: Runner) => r.at('hero').powers.find(p => /Wildfire Aura: increase the aura/.test(p.def.name));

  it('the hero\'s aura is on the view as a monster\'s is (radius, clock, what it does), and the dismissal is the owner\'s minor action', () => {
    const r = druid();
    const me = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
    assert.equal(me.auras.length, 1);
    assert.equal(me.auras[0].label, 'Wildfire Aura');
    assert.equal(me.auras[0].radius, 1);
    assert.match(me.auras[0].duration ?? '', /end of the encounter|ends it/);
    assert.ok((me.auras[0].does ?? []).length > 0, JSON.stringify(me.auras[0]));
    const foeView = view(r.state, 'enemy').combatants.find(c => c.id === 'hero')!;
    assert.equal(foeView.auras[0]?.radius, 1, 'the other side sees it too');
    if (process.env.DUMP_VIEW) console.log(JSON.stringify(me.auras), JSON.stringify(me.conditions.find(x => x.kind === 'aura')));
    const chip = me.conditions.find(x => x.kind === 'aura')!;
    assert.equal(chip.canEnd, 'minor');
  });

  it('once per round, in beast form, a minor action grows it by 1 — and never past aura 5; out of beast form the card is refused', () => {
    const r = druid();
    assert.ok(growCard(r), 'the permission is on the bar while the aura is up');
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: growCard(r)!.def.id });
    assert.equal(r.at('hero').passives.auras[0].radius, 2);
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: growCard(r)!.def.id });
    assert.equal(again.legal, false, 'once per round');
    // Out of beast form (the form's own free end), next round: refused for the form, not for the budget.
    r.endTurn(); r.untilTurn('hero');
    const formId = r.at('hero').conditions.find(x => x.kind === 'stance')!.id;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: formId });
    const out = r.check({ type: 'UsePower', actorId: 'hero', powerId: growCard(r)!.def.id });
    assert.equal(out.legal, false);
    assert.match(out.reasons.join('; '), /beast/);
    // The cap: radius 5 stays 5.
    r.at('hero').passives.auras[0].radius = 5;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: growCard(r)!.def.id });
    assert.equal(r.at('hero').passives.auras[0].radius, 5);
  });

  it('dismissed as a minor action, the aura comes down and the permission with it', () => {
    const r = druid();
    r.untilTurn('hero');
    const auraId = r.at('hero').conditions.find(x => x.kind === 'aura')!.id;
    const leg = r.check({ type: 'EndEffect', actorId: 'hero', effectId: auraId });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'minor');
    const events = r.do({ type: 'EndEffect', actorId: 'hero', effectId: auraId });
    assert.equal(ev(events, 'AuraEnded').label, 'Wildfire Aura');
    assert.equal(r.at('hero').passives.auras.length, 0);
    assert.equal(growCard(r), undefined, 'the permission went with the aura');
  });
});

// ── #5 Acid Surge ────────────────────────────────────────────────────────────

/** Acid Surge as the compendium prints it (Dragon 380, genasi racial). */
const acidSurgeInput = (): PcPowerInput => ({
  id: 'acid-surge', name: 'Acid Surge', usage: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal', className: 'Genasi', keywords: ['Acid'],
  target: null, attackLine: 'Strength +3 vs. Reflex, Constitution +3 vs. Reflex, or Dexterity + 3 vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 8,
  computedDamageExpression: null, type: 'Attack', level: 1, missLine: null,
  hitLine: '1d8 + Strength, Constitution, or Dexterity modifier acid damage.',
  effectLine: 'You shift half your speed over ground or liquid terrain and through squares occupied by enemies. You must end your movement in an unoccupied square. You make the attack against each creature whose space you enter.',
});

function surgeBoard(combatants: Array<PcSetup | MonsterSetup>): { r: Runner; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false },
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

describe('0.8.331 #5 — Acid Surge: "You must end your movement in an unoccupied square" (tkcI0L0puFQabJEx7g7t)', () => {
  it('the sentence is the shift\'s own end rule, read for the family (Underfoot Hustle prints it after "but")', () => {
    const c = compilePcPower(acidSurgeInput(), { level: 1, abilities: AB });
    const shift = c.def.effect.find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.endUnoccupied, true);
    assert.equal(shift.pathChoice, 'entered');
    const hustle = compilePcPower({ ...acidSurgeInput(), id: 'hustle', name: 'Underfoot Hustle', attackLine: null, hitLine: null, targetDefense: null, computedAttackBonus: null,
      effectLine: 'You shift up to your speed +2. You can move through squares occupied by enemies, but you must end your movement in an unoccupied square.' }, { level: 1, abilities: AB });
    assert.equal((hustle.def.effect.find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }>).endUnoccupied, true);
    assert.ok(!(hustle.notAutomated ?? []).some(n => /unoccupied/.test(n)), JSON.stringify(hustle.notAutomated));
  });

  // The run had a Carrion Crawler Hatchling Swarm: a swarm shares squares (anyone may END in its space), so its square was
  // offered as the shift's end. The card says unoccupied.
  it('a swarm\'s square, a goblin\'s square and an ally\'s square are never offered as the end square; the squares past them are', () => {
    const b = surgeBoard([
      pc('sara', { pos: { x: 2, y: 5, elev: 0 }, controller: 'player:u1', initiativeBonus: 20, speed: 6, abilities: AB, powers: [compilePcPower(acidSurgeInput(), { level: 1, abilities: AB }).def, mba(3, '1d8', { id: 'mba' })] }),
      pc('ally', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 0, abilities: AB, powers: [mba(3, '1d8', { id: 'mba2' })] }),
      monster('swarm', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, passives: { traits: ['swarm'] } }),
      monster('goblin', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ]);
    b.r.do({ type: 'UsePower', actorId: 'sara', powerId: 'acid-surge' });
    const where = [...b.r.state.pendingDecisions].reverse().find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }>;
    assert.ok(where, JSON.stringify(b.r.state.pendingDecisions.map(x => x.kind)));
    const offered = (x: number, y: number) => where.candidates.some(c => c.x === x && c.y === y);
    assert.equal(offered(3, 5), false, "never the swarm's square");
    assert.equal(offered(3, 6), false, "never the goblin's square");
    assert.equal(offered(2, 4), false, "never the ally's square");
    assert.equal(offered(4, 5), true, 'the square past the swarm is offered');
    assert.equal(b.r.check({ type: 'ChooseMoveDestination', actorId: 'sara', decisionId: where.id, cell: { x: 3, y: 5 } }).legal, false, "the swarm's square is refused");
    b.r.d20(15);
    b.r.do({ type: 'ChooseMoveDestination', actorId: 'sara', decisionId: where.id, cell: { x: 4, y: 5 } });
    const way = [...b.r.state.pendingDecisions].reverse().find(x => x.kind === 'chooseEffect');
    if (way) b.r.do({ type: 'ChooseEffect', actorId: 'sara', decisionId: way.id, option: '0' });
    assert.deepEqual({ x: b.r.at('sara').pos.x, y: b.r.at('sara').pos.y }, { x: 4, y: 5 }, 'she ends past the swarm');
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state);
  });
});

// ── owed #4: "a creature within N squares of you drops to 0 hit points" ──────

import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { TriggerDef } from '../../src/combat/index.js';

/** A trigger as the grammar reads the printed head, answered with temporary hit points so it can be seen. */
const probe = (head: string, label: string, tempHp: number): TriggerDef => {
  const t = parseTriggerText(head);
  assert.ok(t && !t.notAutomated, `${head} reads`);
  return { when: t!.when, ...(t!.who ? { who: t!.who } : {}), ...(t!.filter ? { filter: t!.filter } : {}), ...(t!.also ? { also: t!.also } : {}), actionCost: 'none', auto: true, label, then: { effects: [{ kind: 'heal', tempHp, who: 'self' }] } };
};

function dropBoard(triggers: TriggerDef[], monsterTriggers: TriggerDef[] = []): { r: Runner; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 42, battlefield: arena(20, 20), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: true, autoRolls: { initiative: false, deathSaves: true } },
    combatants: [
      pc('cleric', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, maxHp: 40, triggers, powers: [mba(3, '1d8', { id: 'mba-c' })] }),
      pc('fighter', { initiativeBonus: 25, pos: { x: 5, y: 3, elev: 0 }, maxHp: 30, powers: [mba(3, '1d8', { id: 'mba-f' })] }),
      monster('orc', { initiativeBonus: 20, maxHp: 30, pos: { x: 6, y: 3, elev: 0 }, ...(monsterTriggers.length ? { passives: { triggers: monsterTriggers } } : {}) }),
      monster('far-orc', { initiativeBonus: 10, maxHp: 30, pos: { x: 18, y: 18, elev: 0 } }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const hit = (r: Runner, by: string, target: string, flat: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: by, targetId: target, effect: { kind: 'damage', damage: { flat, type: [] } } });
const fired = (r: Runner) => r.log.flatMap(e => e.body.type === 'TriggerFired' ? [e.body.label] : []);

describe('0.8.331 owed #4 — every drop is one event; "a creature within N squares of you drops to 0 hit points" is read', () => {
  it('reads the family: a creature, you can see, "dies within N squares", the compound "you reduce … or an enemy adjacent to you drops"', () => {
    assert.deepEqual(parseTriggerText('A creature within 5 squares of you drops to 0 hit points.'), { when: 'creatureDrops', who: 'any', filter: { range: 5 } });
    assert.deepEqual(parseTriggerText('A creature within 10 squares of you that you can see drops to 0 hit points or fewer'), { when: 'creatureDrops', who: 'any', filter: { range: 10, seesSubject: true } });
    assert.deepEqual(parseTriggerText('A creature dies within 10 squares of you.'), { when: 'creatureDrops', who: 'any', filter: { died: true, range: 10 } });
    assert.deepEqual(parseTriggerText('You reduce an enemy to 0 hit points, or an enemy adjacent to you drops to 0 hit points.'),
      { when: 'selfKills', who: 'self', also: [{ when: 'enemyDrops', who: 'self', filter: { adjacent: true } }] });
    // Still refused: what the grammar cannot place.
    assert.equal(parseTriggerText('A creature in the burst drops to 0 HP.'), null);
    assert.equal(parseTriggerText('when a creature the strangler has grabbed drops to 0 hit points'), null);
  });

  it("Death's Call (\"A creature within 5 squares of you drops to 0 hit points\"): an ally hero falling dying answers it, an orc dying beside it answers it, the far orc does not", () => {
    const b = dropBoard([probe('A creature within 5 squares of you drops to 0 hit points.', "Death's Call", 4)]);
    hit(b.r, 'orc', 'fighter', 35);
    assert.equal(b.r.at('fighter').status.dying, true);
    assert.deepEqual(fired(b.r), ["Death's Call"], 'the hero falling dying is a drop');
    hit(b.r, 'cleric', 'far-orc', 40);
    assert.deepEqual(fired(b.r), ["Death's Call"], 'out of range');
    hit(b.r, 'cleric', 'orc', 40);
    assert.deepEqual(fired(b.r), ["Death's Call", "Death's Call"], 'the orc beside it');
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state);
  });

  it('Expedite Healing ("An ally within 10 squares of you drops to 0 hit points or fewer") answers a HERO falling dying — it had answered only deaths', () => {
    const b = dropBoard([probe('An ally within 10 squares of you drops to 0 hit points or fewer', 'Expedite Healing', 5)]);
    hit(b.r, 'orc', 'fighter', 35);
    assert.deepEqual(fired(b.r), ['Expedite Healing']);
    assert.equal(b.r.at('cleric').tempHp, 5);
  });

  it('"An ally within 5 squares of you dies" (Elegy Unwritten) waits for the death: dying is not dying', () => {
    const b = dropBoard([probe('An ally within 5 squares of you dies', 'Elegy', 2)]);
    hit(b.r, 'orc', 'fighter', 35);
    assert.deepEqual(fired(b.r), [], 'dropped, not dead');
    hit(b.r, 'orc', 'fighter', 20);
    assert.equal(b.r.at('fighter').status.dead, true);
    assert.deepEqual(fired(b.r), ['Elegy'], 'the death answers it once');
  });

  it("a monster's \"when an enemy drops to 0 hit points\" answers a hero falling (the side is the owner's, not the party's)", () => {
    const b = dropBoard([], [{ when: 'enemyDrops', actionCost: 'none', auto: true, label: 'Gloat', then: { effects: [{ kind: 'heal', tempHp: 3, who: 'self' }] } }]);
    hit(b.r, 'orc', 'fighter', 35);
    assert.deepEqual(fired(b.r), ['Gloat']);
    assert.equal(b.r.at('orc').tempHp, 3);
  });
});

// ── owed #5: roll tables that compiled with no rows ──────────────────────────

import { liftRollTable, parseEffectText } from '../../src/combat/effectText.js';

describe('0.8.331 owed #5 — a roll table keeps its rows, says the rows it cannot read, and never compiles empty in silence', () => {
  it('Trick Shot\'s em-dash rows ("1—You knock the target prone.") are rows', () => {
    const t = liftRollTable('Roll a d4 to determine the effect of each attack.\r1—You knock the target prone.\r2—The target is slowed (save ends).\r3—The target is dazed (save ends).\r4—The target is immobilized (save ends).');
    assert.deepEqual(t.table?.rows.map(r => [r.min, r.text]), [[1, 'You knock the target prone.'], [2, 'The target is slowed (save ends).'], [3, 'The target is dazed (save ends).'], [4, 'The target is immobilized (save ends).']]);
  });

  it('inline rows ("roll a d10 …: 1-2, acid; 3-4, cold; … or 9-10, thunder") are rows; a row that reads to nothing is said, row by row', () => {
    const r = parseEffectText("Before the attack, roll a d10 to determine the attack's damage type: 1-2, acid; 3-4, cold; 5-6, fire; 7-8, lightning; or 9-10, thunder.");
    const table = r.effects.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.deepEqual(table.rows.map(x => [x.min, x.max, x.text]), [[1, 2, 'acid'], [3, 4, 'cold'], [5, 6, 'fire'], [7, 8, 'lightning'], [9, 10, 'thunder']]);
    assert.ok(r.notAutomated.includes('d10 1–2: acid'), JSON.stringify(r.notAutomated));
  });

  it('Seed of Chaos: the rows after "The triggering character gains the resulting benefit." are found — and said, not applied to the wrong creature', () => {
    const r = parseEffectText('After the attack is resolved, roll a d6. The triggering character gains the resulting benefit.\r1. The character gains a +2 power bonus to attack rolls until the end of your next turn.\r2. Until the end of your next turn, the target of the attack takes 2 extra damage each time it is hit with an attack.\r3. The creature gains a +2 power bonus to speed until the end of your next turn.\r4. Until the end of your next turn, the target of the attack grants combat advantage.\r5. The character can make a basic attack as a free action.\r6. Until the end of your next turn, the target of the attack cannot shift.');
    const table = r.effects.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(table.rows.length, 6);
    assert.ok(table.rows.every(x => !x.effects), 'no row is applied: it had given the USER the attack bonus and the ally the combat advantage');
    assert.ok(r.notAutomated.includes('d6 5: The character can make a basic attack as a free action'), JSON.stringify(r.notAutomated));
  });

  it('a die rolled with no table at all ("Roll a d20. Once during this encounter, you can use that roll\'s result …") is said', () => {
    const r = parseEffectText("Roll a d20. Once during this encounter, you can use that roll's result in place of one of your attack rolls.");
    assert.ok(r.notAutomated.some(n => /^Roll a d20/.test(n)), JSON.stringify(r.notAutomated));
  });

  it('Chromatic Orb\'s Miss ("Roll a d6 to determine the attack\'s damage type and effect, as above.") rolls the Hit line\'s table', () => {
    const c = compilePcPower({
      id: 'orb', name: 'Chromatic Orb', usage: 'Daily', actionType: 'Standard action', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Implement'],
      className: 'Sorcerer', target: 'One creature', attackLine: 'Charisma vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 8, computedDamageExpression: null, type: 'Attack', level: 1, effectLine: null,
      hitLine: "3d10 + Charisma modifier damage. Roll a d6 to determine the attack's damage type and  effect.\r\t1. Yellow: Radiant damage, and the target is dazed (save ends).\r\t2. Red: Fire damage, and each creature adjacent to the target takes fire damage equal to your Dexterity modifier.\r\t3. Green: Poison damage, and ongoing 5 poison damage (save ends).\r\t4. Turquoise: Lightning damage, and you slide the target a number of squares equal to your Dexterity modifier.\r\t5. Blue: Cold damage, and the target is immobilized (save ends).\r\t6. Violet: Psychic damage, and the target takes a -2 penalty to AC (save ends).",
      missLine: "1d10 damage. Roll a d6 to determine the attack's damage type and effect, as above.",
    }, { level: 1, abilities: AB });
    const missTable = c.def.miss.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(missTable.rows.length, 6);
    assert.equal(missTable.rows[4].effects?.[0]?.kind, 'condition', 'Blue: immobilized');
    assert.ok(!(c.notAutomated ?? []).some(n => /as above/.test(n)), JSON.stringify(c.notAutomated));
  });
});

// ── owed #6: saving throw / speed / initiative bonuses under a hand switch nobody flips ──

import { compileFeature } from '../../src/combat/compileFeature.js';
import { speedFor } from '../../src/combat/engine/movement.js';

const feat = (name: string, text: string) => compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false, level: 11 }, { level: 11, abilities: AB, className: null });

describe('0.8.331 owed #6 — save, speed and initiative bonuses: judged where the engine can, said where it cannot', () => {
  it('a save bonus against more than one kind of effect, or against typed ongoing damage, reads as the keywords the save carries', () => {
    assert.deepEqual(feat('Elemental Nature', 'You gain a +2 bonus to saving throws against ongoing damage and dazing or stunning effects.').modifiers[0].predicate, { kind: 'keyword', any: ['ongoing', 'dazed', 'stunned'] });
    assert.deepEqual(feat('Focused Mind', 'You gain a +4 feat bonus to saving throws against dazing effects and stunning effects.').modifiers[0].predicate, { kind: 'keyword', any: ['dazed', 'stunned'] });
    const iw = feat('Indomitable Will', 'You gain a +2 feat bonus to Will and saving throws against effects that make you dazed, dominated, or stunned.');
    assert.deepEqual(iw.modifiers.map(m => [m.applies, m.predicate]), [['defense', { kind: 'always' }], ['save', { kind: 'keyword', any: ['dazed', 'dominated', 'stunned'] }]]);
    assert.deepEqual(feat('Water Elementalist', 'You gain a +2 bonus to saving throws against Acid ongoing damage.').modifiers[0].predicate,
      { kind: 'and', all: [{ kind: 'keyword', any: ['ongoing'] }, { kind: 'keyword', any: ['acid'] }] });
    assert.equal(feat('Focused Mind', 'You gain a +4 feat bonus to saving throws against dazing effects and stunning effects.').verdict, 'automated');
  });

  it('a save, speed or initiative bonus whose condition only a hand switch could judge is said, not carried as a control nobody is offered', () => {
    // 0.8.348 (D-GRAMMAR item 9): Unicorn's Blood ("against disease exposure and poison effects") is read now; the row's
    // hand switch is a state the engine has no reading of.
    const s = feat('Lord Armor', "You gain a +2 bonus to saving throws while you are wearing your lord's armor.");
    assert.equal(s.modifiers.filter(m => m.applies === 'save').length, 0);
    assert.ok(s.notAutomated.some(n => /saving throw bonus .* is not added by the delve/.test(n)), JSON.stringify(s.notAutomated));
    const sp = feat('Mount Rider', 'You gain a +2 bonus to the speed of any mount you are riding.');
    assert.equal(sp.modifiers.filter(m => m.applies === 'speed' && JSON.stringify(m.predicate).includes('manual')).length, 0, JSON.stringify(sp.modifiers));
  });

  it('a speed bonus held to the hero\'s own state counts when the state holds: beast form, no heavy armor', () => {
    const beast = feat('Fleet Beast', 'While you are in beast form, you gain a +2 bonus to speed.');
    assert.deepEqual(beast.modifiers[0].predicate, { kind: 'self.stance', form: 'form', label: 'beast' });
    const r = duel([wildShape()], { hero: { speed: 6, modifiers: beast.modifiers } });
    assert.equal(speedFor(r.at('hero'), 'walk'), 6, 'not in beast form');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.equal(speedFor(r.at('hero'), 'walk'), 8, 'in beast form: +2 (it had never been added)');
    const pp = feat('Primal Predator', 'You gain a +1 bonus to speed while you are not wearing heavy armor.');
    const light = duel([], { hero: { speed: 6, modifiers: pp.modifiers, armorCategory: 'leather', armorType: 'light' } as Partial<PcSetup> });
    assert.equal(speedFor(light.at('hero'), 'walk'), 7);
    const heavy = duel([], { hero: { speed: 6, modifiers: pp.modifiers, armorCategory: 'plate', armorType: 'heavy' } as Partial<PcSetup> });
    assert.equal(speedFor(heavy.at('hero'), 'walk'), 6);
  });
});
