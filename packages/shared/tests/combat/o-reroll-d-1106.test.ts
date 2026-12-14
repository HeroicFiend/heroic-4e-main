/**
 * 0.8.353 (lane O-REROLL-D) — the failed-check window (`engine/checkWindow.ts`), the check rerolls of the 37 `reroll.check`
 * lines the delve can reach (`rerollCheckText.ts`), and the reroll riders of the `reaction.reroll` family
 * (`engine/rerollRidersD.ts`). Card text read from prod (heroic4e.com/api/entries, 2026-11-06):
 *   Master of Deceit (test vehicle, 0.8.351), Fading Sneak ce5884d3, Silent Shadows ee16c5c3, Mul's Stamina 4613b735,
 *   Thymaran Engineer afc4758d, Sambrese Rake ad5238f5, Counseled Action 791747ea, Luck of the Genies 22712d96, Shield of
 *   Ill Fortune e0e199c6, Destiny Claimed 496e75af, Darren Gambler c83b6d8a, Triggered Chaos e084c010, Plague of Chance
 *   055ce7be, Problem Solver 1c53b0d6, Crucial Advice 2aefa182, Dead Rat Stealth 7aab519d, Trapfinding 4d991c9b, Profound
 *   Flashback d73dc4d9, Fated Outcome 3297c489, Imminent Luck dac2e562, Slick Negotiator e0f256b8, Choker of Eloquence +2
 *   5ff83f39, Dynamic Belt (heroic) e1eaeb8b, Crown of Command (paragon) b221cce8, Ribbon of Limitless Questions (paragon)
 *   f30d8bf2, Guildmaster's Gloves (epic) 7d2a002f, Skaivani's Anklets (heroic) 18f32d41.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-reroll-d-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, has, mba, monster, pc, power, runner, type Runner } from './harness.js';
import type { Decision, EncounterEvent, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { card, feature } from './o-reroll-a-1105-fixtures.js';

const PROD = {
  deceit: { trigger: 'You roll a Bluff check and dislike the result', effect: 'You reroll the Bluff check and must use the second result.' },
  fadingSneak: 'If your fade away is not expended, you can reroll a Stealth check and use either result. Doing so expends fade away.',
  silentShadows: 'You gain a +2 feat bonus to Stealth checks. Whenever you roll a result you dislike on a Stealth check and you are within 5 squares of an ally that also has this feat, you can reroll the Stealth check with a +1 bonus for each such ally, to a maximum of +5. You can then use the best result.',
  muls: 'Your number of healing surges increases by one. In addition, when you make an Endurance check, you roll twice and use either result.',
  thymaran: 'You may reroll any skill check made as a countermeasure to a trap, keeping the second result.',
  sambrese: 'You gain a +3 bonus to Bluff checks made to gain combat advantage and can reroll each such check once. You must use the second result. Also, when you succeed on such a check, you can shift 1 square as part of the action.',
  counseled: 'When you spend an action point to take an extra action, each ally that can see and hear you can reroll all failed skill checks until the end of your next turn. The ally must keep the second result.',
  genies: 'Whenever you roll a natural 1 on a saving throw or a skill check, you can reroll it.',
  illFortune: "Whenever you roll a natural 1 on an attack roll, you can reroll it. If you roll a second natural 1, you can't reroll it. In addition, when any enemy rolls a natural 1 on an attack roll against you, that enemy is stunned until the end of your next turn, and you can slide the enemy 3 squares as an immediate reaction.",
  destiny: 'You cannot be forced to reroll any roll. If you choose to reroll when you would be forced to do so, you can make two rolls and take the higher result.',
  darren: 'When you reroll an attack roll, skill check, or ability check, you gain a +2 bonus to the roll. If the second result is less than the first, you grant combat advantage to all attackers until the end of your next turn.',
  chaos: "When you use your second chance racial power, you gain an additional benefit based on the result of the reroll. If the enemy's reroll is an even number, you can slide the enemy 1 square after the attack. If the enemy's reroll is an odd number, you can shift 1 square after the attack.",
  plague: 'When you use second chance and the rerolled attack roll misses, the attacker takes fire and necrotic damage equal to your level and cannot see you until the end of your next turn. If you have the Student of the Plague feat, the attacker also takes fire and necrotic damage equal to your level if the rerolled attack roll hits.',
  problemSolver: { trigger: "An ally within 10 squares of you fails a check with a skill in which you're trained", effect: 'The target can reroll the skill check with a +2 power bonus.' },
  crucial: { trigger: "An ally within range that you can see or hear makes a skill check using a skill in which you're trained", effect: 'Grant the ally the ability to reroll the skill check, with a power bonus equal to your Wisdom modifier.' },
  deadRat: 'Until the end of the encounter, you gain a +2 power bonus to Stealth checks and Thievery checks. If you dislike the result of a Stealth check or a Thievery check, you can end this effect as a free action to reroll the check with a +5 bonus.',
  trapfinding: { trigger: 'You find a trap with a Perception check', effect: 'Until the end of the encounter, you can reroll Thievery checks to disable the trap. You must use the second result.' },
  flashback: { trigger: 'You make an attack roll, a skill check, or an ability check, and you dislike the result.', effect: 'Reroll three d20s for the triggering roll, and use any result. If you roll the same number on any two dice, after you complete the action related to the triggering roll, you are dazed until the end of your next turn.' },
  fatedOutcome: { trigger: 'One ally within range of you misses on an attack roll, fails a saving throw, or fails a skill check.', effect: 'The ally rerolls the attack roll, the saving throw, or the skill check, adding your Strength, Wisdom, or Charisma modifier to it.' },
  imminent: { trigger: 'You use a power that gives you a reroll, and the reroll is lower than the original roll', effect: "You don't expend the use of the power that gave you the reroll." },
  slick: { trigger: 'You or an ally in the burst makes a Bluff, Diplomacy, Intimidate, or Streetwise check and dislikes the result.', effect: 'If you are the target, you gain a +3 power bonus to the skill check result. If an ally is the target, the ally can reroll the skill check, using either result.' },
};

const utility = (name: string, t: { trigger?: string; effect: string }, action = 'Free Action', extra: Record<string, unknown> = {}): PowerDef =>
  card({ name, actionType: action, triggerLine: t.trigger ?? null, effectLine: t.effect, usage: 'Encounter', type: 'Utility', ...extra } as never, 10).def;
const item = (name: string, fields: Record<string, string>) => compileItem({ name, fields, level: 10 } as never, { level: 10, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } } as never);

/** A table of two heroes and an orc; `seats` false = every hero answers by the rule (the old behaviour). */
function table(opts: { hero?: Parameters<typeof pc>[1]; ally?: Parameters<typeof pc>[1]; orc?: Parameters<typeof monster>[1]; seats?: boolean } = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, powers: [mba(7, '1d8+4')], ...opts.hero }),
      pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, powers: [mba(7, '1d8+2')], ...opts.ally }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200, ...opts.orc }),
    ],
    options: { autoPlayerReactions: opts.seats === false, autoRolls: { initiative: true } } as never,
  }));
  r.d20(19, 5, 2);
  r.start();
  return r;
}
const check = (r: Runner, actorId: string, skill: string, dc: number, purpose?: string): EncounterEvent[] => r.do({ type: 'SkillCheck', actorId, skill, dc, ...(purpose ? { purpose } : {}) } as never);
const windows = (r: Runner, forId?: string): Decision[] => r.state.pendingDecisions.filter(d => d.kind === 'reaction' && (!forId || d.forId === forId));
const checked = (events: EncounterEvent[]) => ev(events, 'SkillChecked');

describe('O-REROLL-D — the failed-check window', () => {
  it('a seat is asked: the check parks, the window shows the roll, the reroll lands when the seat answers', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] } });
    r.d20(3);
    const first = check(r, 'hero', 'Bluff', 15);
    assert.equal(evs(first, 'SkillChecked').length, 0, 'the command waits for the answer');
    const [w] = windows(r, 'hero');
    assert.ok(w, 'a window for the seat');
    assert.equal(w.trigger, 'skillCheckFailed');
    assert.equal(w.checkRoll?.skill, 'Bluff');
    assert.equal(w.checkRoll?.natural, 3);
    assert.equal(w.checkRoll?.dc, 15);
    assert.equal(w.options[0].answer?.reroll, true);
    assert.equal(r.state.suspended?.kind, 'check');
    r.d20(17);
    const done = checked(r.do({ type: 'React', actorId: 'hero', decisionId: w.id, powerId: w.options[0].powerId }));
    assert.equal(done.natural, 17);
    assert.equal(done.success, true);
    assert.equal(r.state.suspended, null);
  });
  it('declined: the check stands as rolled and the card is not spent', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] } });
    r.d20(3);
    check(r, 'hero', 'Bluff', 15);
    const [w] = windows(r, 'hero');
    const done = checked(r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: w.id }));
    assert.equal(done.natural, 3);
    assert.equal(done.success, false);
    const inst = r.at('hero').powers.find(x => x.def.id === p.id)!;
    assert.ok(!inst.expended && !inst.usedThisEncounter, 'not spent');
  });
  it('an automatic table answers by the rule, as in 0.8.351', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] }, seats: false });
    r.d20(3, 17);
    assert.equal(checked(check(r, 'hero', 'Bluff', 15)).natural, 17);
    assert.equal(windows(r).length, 0);
  });
  it('a lock, a trap, a feint and Stabilize park and settle the same way (their own events after the answer)', () => {
    const p = utility('Master of Deceit', PROD.deceit);
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] } });
    r.d20(2);
    const first = r.do({ type: 'Bluff', actorId: 'hero', targetId: 'orc' } as never);
    assert.equal(evs(first, 'SkillChecked').length, 0, 'the feint waits');
    const [w] = windows(r, 'hero');
    r.d20(20);
    const done = checked(r.do({ type: 'React', actorId: 'hero', decisionId: w.id, powerId: w.options[0].powerId }));
    assert.equal(done.purpose, 'feint');
    assert.equal(done.success, true);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'grantingAdvantage'), 'the feint landed after the answer');
  });
  it('replays bit for bit: the same commands and seed give the same events', () => {
    const run = (): string => {
      const p = utility('Master of Deceit', PROD.deceit);
      const r = table({ hero: { powers: [mba(7, '1d8+4'), p] } });
      r.d20(3);
      check(r, 'hero', 'Bluff', 15);
      const [w] = windows(r, 'hero');
      r.d20(11);
      r.do({ type: 'React', actorId: 'hero', decisionId: w.id, powerId: w.options[0].powerId });
      return JSON.stringify(r.log.map(e => (e as { body?: unknown }).body ?? e));
    };
    assert.equal(run(), run());
  });
});

describe('O-REROLL-D — check rerolls with a price, a scope or a purpose', () => {
  it('Fading Sneak: offered while fade away is unexpended; the answer expends it; then nothing is offered', () => {
    const f = feature('Fading Sneak', PROD.fadingSneak, 'feat');
    assert.equal(f.verdict, 'automated');
    const fade = power({ name: 'Fade Away', usage: 'encounter', action: 'none' } as never);
    const r = table({ hero: { triggers: f.triggers, powers: [mba(7, '1d8+4'), fade] } });
    r.d20(2);
    check(r, 'hero', 'Stealth', 18);
    const [w] = windows(r, 'hero');
    assert.ok(w, 'offered');
    r.d20(16);
    const done = checked(r.do({ type: 'React', actorId: 'hero', decisionId: w.id, powerId: w.options[0].powerId }));
    assert.equal(done.natural, 16, 'either result: the better');
    assert.equal(r.at('hero').powers.find(x => x.def.name === 'Fade Away')?.expended, true, 'fade away expended');
    r.d20(2);
    check(r, 'hero', 'Stealth', 18);
    assert.equal(windows(r, 'hero').length, 0, 'fade away spent: not offered again');
  });
  it('Silent Shadows: +1 per ally with the feat within 5; no such ally, no reroll', () => {
    const f = feature('Silent Shadows', PROD.silentShadows, 'feat');
    assert.ok(f.triggers.length === 1);
    const flags = ['silentShadows'];
    const r = table({ hero: { triggers: f.triggers, features: flags }, ally: { features: flags }, seats: false });
    r.d20(5, 12);
    const done = checked(check(r, 'hero', 'Stealth', 20));
    assert.equal(done.natural, 12);
    const roll = evs(r.log, 'RollMade').filter(x => /reroll: Silent Shadows/.test(x.label ?? '')).at(-1);
    assert.ok(roll && roll.breakdown.some(b => b.value === 1 && b.label === 'Silent Shadows'), '+1 for the one ally');
    const lone = table({ hero: { triggers: f.triggers, features: flags }, seats: false });
    lone.d20(5);
    assert.equal(evs(check(lone, 'hero', 'Stealth', 20), 'TriggerFired').length, 0, 'no ally with the feat');
  });
  it("Mul's Stamina: an Endurance check (the warded way's) rolls twice, the better kept", () => {
    const f = feature("Mul's Stamina", PROD.muls, 'feat');
    const t = f.triggers.find(x => x.when === 'skillCheckFailed');
    assert.deepEqual(t?.filter, { skill: ['endurance'] });
    const r = table({ hero: { triggers: f.triggers }, seats: false });
    r.d20(4, 15);
    assert.equal(checked(check(r, 'hero', 'Endurance', 15, 'challenge')).natural, 15);
  });
  it('Thymaran Engineer and Sambrese Rake answer only the check of their purpose', () => {
    const t = feature('Thymaran Engineer', PROD.thymaran, 'feat');
    const r = table({ hero: { triggers: t.triggers }, seats: false });
    r.d20(3, 18);
    assert.equal(checked(check(r, 'hero', 'Thievery', 15, 'disarm')).natural, 18, 'a trap countermeasure');
    r.d20(3);
    assert.equal(evs(check(r, 'hero', 'Thievery', 15), 'TriggerFired').length, 0, 'a lock is not a trap');
    const s = feature('Sambrese Rake', PROD.sambrese, 'feat');
    assert.deepEqual(s.triggers[0].filter, { skill: ['bluff'], checkPurpose: ['feint'] });
    assert.ok(s.notes.some(n => /\+3 to a feint's Bluff check/.test(n)), 'the +3 is said, by hand');
  });
  it("Problem Solver / Crucial Advice: only a skill the card's owner is trained in", () => {
    const ps = utility('Problem Solver', PROD.problemSolver, 'Immediate Interrupt', { target: 'The triggering ally' });
    assert.deepEqual(ps.trigger?.filter, { range: 10, skillTrainedByOwner: true });
    const r = table({ ally: { powers: [mba(7, '1d8+2'), ps], trainedSkills: ['Thievery'] }, seats: false });
    r.d20(4, 15);
    const done = checked(check(r, 'hero', 'Thievery', 17));
    assert.equal(done.natural, 15);
    assert.ok(evs(r.log, 'RollMade').some(x => /reroll: Problem Solver/.test(x.label ?? '') && x.breakdown.some(b => b.value === 2)), '+2 power bonus');
    r.d20(4);
    assert.equal(evs(check(r, 'hero', 'Athletics', 17), 'TriggerFired').length, 0, 'not trained in Athletics');
    const ca = utility('Crucial Advice', PROD.crucial, 'Immediate Reaction', { attackType: 'Ranged 5', rangeLine: 'Ranged 5' });
    assert.equal(ca.trigger?.filter?.range, 5, "the card's own range");
    assert.equal(ca.trigger?.filter?.skillTrainedByOwner, true);
  });
  it('Dead Rat Stealth: the grant is spent by its use and ends the +2 with it', () => {
    const p = card({ name: 'Dead Rat Stealth', actionType: 'Minor Action', effectLine: PROD.deadRat, usage: 'Daily', type: 'Utility' } as never, 10).def;
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] }, seats: false });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: p.id });
    r.d20(3, 14);
    const done = checked(check(r, 'hero', 'Stealth', 22));
    assert.equal(done.natural, 14);
    assert.ok(!r.at('hero').conditions.some(c => c.sourceLabel === 'Dead Rat Stealth'), "the power's effect ended");
  });
  it('Trapfinding: the failed disarm is rerolled and the encounter\'s later disarm checks too', () => {
    const p = utility('Trapfinding', PROD.trapfinding);
    assert.deepEqual(p.trigger?.filter, { skill: ['thievery'], checkPurpose: ['disarm'] });
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] }, seats: false });
    r.d20(3, 17);
    assert.equal(checked(check(r, 'hero', 'Thievery', 15, 'disarm')).natural, 17);
    r.d20(2, 19);
    assert.equal(checked(check(r, 'hero', 'Thievery', 15, 'disarm')).natural, 19, 'granted for the encounter');
  });
  it('Luck of the Genies: a natural 1 on a check is rerolled, a 2 is not', () => {
    const f = feature('Luck of the Genies', PROD.genies);
    const r = table({ hero: { triggers: f.triggers }, seats: false });
    r.d20(1, 13);
    assert.equal(checked(check(r, 'hero', 'Athletics', 15)).natural, 13);
    r.d20(2);
    assert.equal(evs(check(r, 'hero', 'Athletics', 15), 'TriggerFired').length, 0);
  });
  it('Counseled Action: the action point hands every ally a standing reroll of failed checks', () => {
    const f = feature('Counseled Action', PROD.counseled);
    const r = table({ hero: { triggers: f.triggers }, seats: false });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.d20(3, 18);
    assert.equal(checked(check(r, 'ally', 'Athletics', 15)).natural, 18);
  });
  it('Profound Flashback on a check: three d20s, the best kept; two alike daze', () => {
    const p = card({ name: 'Profound Flashback', actionType: 'Free Action', triggerLine: PROD.flashback.trigger, effectLine: PROD.flashback.effect, usage: 'Daily', type: 'Utility' } as never, 10).def;
    assert.ok((p.trigger?.also ?? []).some(h => h.when === 'skillCheckFailed'));
    const r = table({ hero: { powers: [mba(7, '1d8+4'), p] }, seats: false });
    r.d20(3, 9, 9, 14);
    const done = checked(check(r, 'hero', 'Athletics', 15));
    assert.equal(done.natural, 14);
    assert.ok(has(r.at('hero'), 'dazed'), 'two nines: dazed');
  });
  it('Fated Outcome now answers the ally\'s failed check (+ the modifier)', () => {
    const p = utility('Fated Outcome', PROD.fatedOutcome, 'Immediate Interrupt', { attackType: 'Ranged 10', rangeLine: 'Ranged 10' });
    assert.ok((p.trigger?.also ?? []).some(h => h.when === 'skillCheckFailed' && h.who === 'ally'));
    const r = table({ ally: { powers: [mba(7, '1d8+2'), p] }, seats: false });
    r.d20(4, 12);
    assert.equal(checked(check(r, 'hero', 'Athletics', 15)).natural, 12);
  });
  it('Slick Negotiator: the ally\'s half is made, the user\'s +3 is said', () => {
    const p = utility('Slick Negotiator', PROD.slick, 'Free Action', { attackType: 'Close burst 5', rangeLine: 'Close burst 5' });
    assert.equal(p.trigger?.when, 'skillCheckFailed');
    assert.equal(p.trigger?.who, 'ally');
  });
  it('the item powers name their own moment: Choker of Eloquence, Dynamic Belt, Crown of Command, Ribbon, Gloves, Anklets', () => {
    const choker = item('Choker of Eloquence +2', { Power: "Power (Daily): Free Action. Use this power after you roll a Bluff or Diplomacy check. Reroll that check, using the second result even if it's lower.", 'Item Slot': 'Neck' });
    assert.deepEqual(choker.powers[0].def.trigger?.filter, { skill: ['bluff', 'diplomacy'] });
    const belt = item('Dynamic Belt (heroic tier)', { Power: 'Power (Daily): Free Action. Reroll an Acrobatics check or an Athletics check you just rolled. Use the new result.' });
    assert.deepEqual(belt.powers[0].def.trigger?.filter, { skill: ['acrobatics', 'athletics'] });
    const crown = item('Crown of Command (paragon tier)', { Power: 'Power (Daily): Free Action. You can use this power when you or an ally within 5 squares of you rolls a poor Diplomacy or Intimidate check. You or the ally rerolls the check and uses the new result.' });
    assert.equal(crown.powers[0].def.trigger?.who, 'ally');
    assert.equal(crown.powers[0].def.trigger?.also?.[0].who, 'self');
    const ribbon = item('Ribbon of Limitless Questions (paragon tier)', { Power: 'Power (Daily): Free Action. Trigger: You fail an Intelligence- or Charisma-based skill check during a skill challenge. Effect: Reroll the skill check with a +2 power bonus and use either result.' });
    assert.deepEqual(ribbon.powers[0].def.trigger?.filter?.checkPurpose, ['challenge']);
    for (const c of [choker, belt, crown]) assert.deepEqual(c.notAutomated, [], c.name);
  });
});

/** The orc's attack against the hero; `ac` 18. */
const orcSwing = (r: Runner): EncounterEvent[] => r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
const SECOND_CHANCE: TriggerDef = { when: 'hit', who: 'enemy', actionCost: 'immediateInterrupt', label: 'Second Chance', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] } };
function duel(heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', powers: [mba(7, '1d8+4')], ...heroOver }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 200, ...orcOver }),
    ],
    options: { autoPlayerReactions: true, autoRolls: { initiative: true } } as never,
  }));
  r.d20(19, 2);
  r.start();
  return r;
}

describe('O-REROLL-D — the riders on another card\'s reroll', () => {
  it('Destiny Claimed: the attacker cannot be forced to reroll — the hit stands', () => {
    const f = feature('Destiny Claimed', PROD.destiny);
    assert.deepEqual(f.notes, []);
    // The holder attacks a halfling foe (a hero-shaped enemy carrying Second Chance).
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [mba(7, '1d8+4')], features: ['destinyClaimed'] }),
        pc('foe', { side: 'enemy', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, triggers: [{ ...SECOND_CHANCE, who: 'enemy' }], defenses: { ac: 15, fort: 14, ref: 14, will: 14 } }),
      ],
      options: { autoPlayerReactions: true, autoRolls: { initiative: true } } as never,
    }));
    r.d20(19, 2); r.start();
    r.d20(16);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['foe'] });
    const res = ev(events, 'AttackResolved');
    assert.notEqual(res.rerolled, true);
    assert.equal(res.outcome, 'hit');
    assert.ok(r.log.some(e => /Destiny Claimed/.test(JSON.stringify(e))), 'said in the log');
  });
  it('Triggered Chaos: an even reroll queues the slide, an odd one the shift, after the attack', () => {
    const r = duel({ triggers: [SECOND_CHANCE], features: ['triggeredChaos'] });
    r.d20(18, 4);
    const events = orcSwing(r);
    assert.equal(ev(events, 'AttackResolved').natural, 4);
    assert.ok(evs(events, 'ForcedMoved').some(x => x.move === 'slide' && x.targetId === 'orc'), 'the slide, after the attack (taken by the automatic seat)');
    const odd = duel({ triggers: [SECOND_CHANCE], features: ['triggeredChaos'] });
    odd.d20(18, 5);
    orcSwing(odd);
    const pick = odd.state.pendingDecisions.find(d => d.kind === 'moveDestination' && d.forId === 'hero');
    assert.ok(pick, "an odd reroll: the halfling's seat picks the square of its 1-square shift (decision 1)");
  });
  it('Plague of Chance: a missed reroll burns the attacker and hides the halfling from it', () => {
    const r = duel({ triggers: [SECOND_CHANCE], features: ['plagueOfChance'], level: 6 });
    const hp = r.at('orc').hp;
    r.d20(18, 2);
    const events = orcSwing(r);
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(r.at('orc').hp, hp - 6, 'fire and necrotic damage equal to the level');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'invisible'), 'cannot see you');
  });
  it('Shield of Ill Fortune: an enemy\'s natural 1 against the holder stuns it', () => {
    const f = feature('Shield of Ill Fortune', PROD.illFortune);
    assert.deepEqual(f.notes, []);
    const r = duel({ triggers: f.triggers });
    r.d20(1);
    orcSwing(r);
    assert.ok(has(r.at('orc'), 'stunned'));
  });
  it("Shield of Ill Fortune: the holder's own natural 1 is rerolled", () => {
    const f = feature('Shield of Ill Fortune', PROD.illFortune);
    const t = f.triggers.find(x => x.when === 'missed')!;
    assert.deepEqual(t.filter, { naturalAtMost: 1 });
  });
  it('Darren Gambler: a reroll that comes in lower grants combat advantage to all attackers', () => {
    const f = feature('Darren Gambler', PROD.darren, 'feat');
    const elven: TriggerDef = { when: 'missed', who: 'self', actionCost: 'free', label: 'Elven Accuracy', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] } };
    const r = duel({ triggers: [elven], modifiers: f.modifiers, features: ['darrenGambler'], initiativeBonus: 30 } as never);
    r.d20(9, 3);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'grantingAdvantage' && c.sourceLabel === 'Darren Gambler'));
  });
  it('Imminent Luck: a lower reroll hands the reroll card back; the channel divinity is spent', () => {
    const luck = utility('Imminent Luck', PROD.imminent, 'Free Action');
    assert.equal(luck.trigger?.when, 'rerollLower');
    const elven = power({ name: 'Elven Accuracy', usage: 'encounter', action: 'free', trigger: { when: 'missed', who: 'self', actionCost: 'free', label: 'Elven Accuracy', interruptEffect: 'rerollAttack', then: { effects: [{ kind: 'rerollAttack' }] } } } as never);
    const r = duel({ powers: [mba(7, '1d8+4'), elven, luck], initiativeBonus: 30 });
    r.d20(9, 3);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    const hero = r.at('hero');
    assert.equal(hero.powers.find(x => x.def.name === 'Elven Accuracy')?.expended, false, 'elven accuracy kept');
    assert.equal(hero.powers.find(x => x.def.name === 'Imminent Luck')?.expended, true);
  });
  it('Profound Flashback on an attack roll: three dice, the best kept', () => {
    const p = card({ name: 'Profound Flashback', actionType: 'Free Action', triggerLine: PROD.flashback.trigger, effectLine: PROD.flashback.effect, usage: 'Daily', type: 'Utility' } as never, 10).def;
    const r = duel({ powers: [mba(7, '1d8+4'), p], initiativeBonus: 30 });
    r.d20(4, 6, 17, 11);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').natural, 17);
  });
});
