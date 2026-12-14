/**
 * 0.8.330 — between encounters (tracker WsWmnyiuDTrt46rdx9X6 item 8):
 * "in between encounters i'd expect to be able to a) wild shape and explore in beast form, b) use a standard to
 * bleed into a blood apricot, c) stand up (i got stuck prone between encounters)."
 *
 * The run's log: Glint 1 fell prone dying in room 2's last round, the room cleared, the party healed and walked
 * on — and Glint stayed prone through the whole walk to room 3, standing up only on its first turn there.
 *
 *  c. StandUp in exploration still asked for a MOVE ACTION (`standUpLegality` → `canPayAction`), out of whatever
 *     the last fight's turn had left; exploration has no action economy (ENGINE-SEMANTICS, the delve phase machine)
 *     and every other exploration command already said so.
 *  a/b. A power with no attack (Wild Shape, a stance, a consumable's utility) was refused in exploration with
 *     "it is not X's turn" — there is no turn while exploring — while the seat's own bar showed it lit.
 *     Exploration now uses such a power with no action spent; its usage still counts (an encounter power is
 *     expended, an item daily is drawn), an attack still waits for contact, and a power that reaches a foe is
 *     refused (using it on an unaware garrison is a fight, not exploring).
 *  a. Wild Shape's beast form is a form its own power leaves ("or vice versa", PHB2 p.83 — no clock). It ended with
 *     every room clear and at every short rest, as a stance does, so nobody could explore in beast form. A toggle
 *     form now outlasts the fight and the rest; a stance still ends with the fight.
 *
 * Contract: ENGINE-SEMANTICS.md (Lifecycle, the delve phase machine; S6 stances).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-exploration-actions.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, has, key, mba, monster, pc, power, rect, runner, type PowerDef, type Runner } from './harness.js';
import { inBeastForm } from '../../src/combat/conditions.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { view } from '../../src/combat/view.js';

/** Wild Shape (PHB2), as the grammar reads "You change from your humanoid form into beast form or vice versa." */
const wildShape = (): PowerDef => power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true }],
});

/** A beast form attack that drops the orc in one hit. */
const claws = (): PowerDef => power({
  id: 'pw-claws', name: 'Grasping Claws', action: 'standard', usage: { kind: 'atWill' },
  keywords: ['beast form', 'implement', 'primal'], area: { kind: 'melee', reach: 1 },
  targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ref', bonus: 30, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d8+40', type: [] } }],
});

/** A plain stance (no toggle): it still ends with the fight. */
const plainStance = (): PowerDef => power({
  id: 'pw-stance', name: 'Dancing Stance', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'dancing', modifiers: [], form: 'stance' }],
});

/** Blood Apricot's first power as the item compiler makes it (Dragon 429): "Utility Power (Daily): Standard
 *  Action. Effect: You lose a healing surge, bleeding onto the apricot …" — the bleed line itself is noted. */
const apricotBleed = (): PowerDef => power({
  id: 'pw-apricot-bleed', name: 'Blood Apricot (power)', kind: 'utility', action: 'standard', usage: { kind: 'itemDaily' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'loseSurge', who: 'self' }],
});

/** An encounter utility on the hero alone. */
const encounterUtility = (): PowerDef => power({
  id: 'pw-shake', name: 'Shake It Off', kind: 'utility', action: 'minor', usage: { kind: 'encounter' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'tempHp', amount: 5 }],
});

/** A utility aimed at a creature of the other side, with no attack roll. */
const foeUtility = (): PowerDef => power({
  id: 'pw-glare', name: 'Baleful Glare', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
  effect: [{ kind: 'condition', condition: 'dazed', duration: 'endOfYourNextTurn' }],
});

/** hall (1..5 × 1..4) | wall at x=6, an open door at (6,2) | lair (7..10 × 1..4); a cellar below behind a closed
 *  door holds a second garrison, so the delve goes on (back to exploring) once the lair falls. */
function delve(powers: PowerDef[]): Runner {
  const blocked: string[] = [];
  for (let y = 1; y <= 4; y++) if (y !== 2) blocked.push(key(6, y));
  for (let y = 5; y <= 6; y++) for (let x = 1; x <= 10; x++) if (!(x === 3 && y === 6)) blocked.push(key(x, y));
  const battlefield = arena(12, 12, {
    blocked,
    doors: [
      { id: 'door-lair', cells: [{ x: 6, y: 2 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] },
      { id: 'door-cellar', cells: [{ x: 3, y: 6 }], state: 'closed', lockDc: 15, forceDc: 18, rooms: ['hall', 'cellar'] },
    ],
    rooms: [
      { id: 'hall', cells: rect(1, 1, 5, 4), status: 'cleared', members: [] },
      { id: 'lair', cells: rect(7, 1, 10, 4), status: 'held', members: [] },
      { id: 'cellar', cells: rect(1, 7, 10, 10), status: 'held', members: [] },
    ],
  });
  const r = runner(encounter({
    battlefield,
    combatants: [
      pc('hero', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', className: 'druid', powers: [mba(30, '1d8+40'), ...powers] }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      monster('rat', { pos: { x: 5, y: 9, elev: 0 }, initiativeBonus: -5, roomId: 'cellar', alerted: false }),
    ],
    options: { exploration: true },
  }));
  r.start();
  return r;
}

/** Into the lair, the hero's turn: the fight is on. */
function fight(r: Runner): void {
  r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 6, y: 2 }] });
  assert.equal(r.state.phase, 'combat');
  r.untilTurn('hero');
}

/** The hero's last turn spent everything it had — the budget a fight can leave behind. */
function spent(r: Runner): void {
  const a = r.at('hero').actions;
  a.standard = 0; a.move = 0; a.minor = 0;
}

const budget = (r: Runner) => { const a = r.at('hero').actions; return { standard: a.standard, move: a.move, minor: a.minor }; };

describe('0.8.330 — standing up between encounters (WsWmnyiuDTrt46rdx9X6 8c)', () => {
  it('a prone hero stands up while exploring, whatever the last fight left of its turn — and nothing is spent', () => {
    // GIVEN the lair falls with the hero prone and its turn spent
    const r = delve([]);
    fight(r);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne', who: 'target' } });
    assert.ok(has(r.at('hero'), 'prone'));
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(r.state.phase, 'exploration', 'the lair fell; the cellar still stands');
    assert.ok(has(r.at('hero'), 'prone'), 'prone outlasts the fight (it is a condition, not a clock)');
    spent(r);
    // WHEN
    const leg = r.check({ type: 'StandUp', actorId: 'hero' });
    // THEN
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.cost.action, 'free');
    r.do({ type: 'StandUp', actorId: 'hero' });
    assert.equal(has(r.at('hero'), 'prone'), false);
    assert.deepEqual(budget(r), { standard: 0, move: 0, minor: 0 }, 'nothing is spent while exploring');
  });

  it('in a fight standing up is still a move action', () => {
    const r = delve([]);
    fight(r);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'knockProne', who: 'target' } });
    const leg = r.check({ type: 'StandUp', actorId: 'hero' });
    assert.equal(leg.legal, true);
    assert.equal(leg.cost.action, 'move');
    spent(r);
    assert.equal(r.check({ type: 'StandUp', actorId: 'hero' }).legal, false);
  });
});

describe('0.8.330 — powers between encounters (WsWmnyiuDTrt46rdx9X6 8a, 8b)', () => {
  it('Wild Shape is used while exploring with no action spent, and used again leaves the form', () => {
    const r = delve([wildShape()]);
    spent(r);
    const leg = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.ok(inBeastForm(r.at('hero')), 'in beast form');
    assert.deepEqual(budget(r), { standard: 0, move: 0, minor: 0 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.equal(inBeastForm(r.at('hero')), false, 'and out of it again');
  });

  it('the printed Wild Shape, compiled as the sheet compiles it, goes in and comes out while exploring (the shift on the way out is offered and can be declined)', () => {
    const printed = compilePcPower({
      id: 'pw-ws-printed', name: 'Wild Shape', usage: 'at-will', usageRaw: null, actionType: 'Minor', attackType: 'Personal',
      rangeLine: null, keywords: ['Polymorph', 'Primal'], className: 'Druid', level: 1, target: null, attackLine: null,
      hitLine: null, missLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      effectLine: 'You change from your humanoid form to beast form or vice versa. When you change from beast form back to your humanoid form, you can shift 1 square.',
      secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
    } as PcPowerInput, { level: 1, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 18, cha: 10 } }).def;
    const r = delve([printed]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ws-printed' });
    assert.ok(inBeastForm(r.at('hero')));
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ws-printed' });
    // The way out offers its shift (asked even of an automatic seat — `shift.alwaysAsk`); the seat stays put.
    const open = r.state.pendingDecisions[0];
    if (open) {
      assert.equal(open.kind, 'moveDestination');
      const here = { x: r.at('hero').pos.x, y: r.at('hero').pos.y };
      r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: open.id, cell: here });
    }
    assert.equal(r.state.pendingDecisions.length, 0, 'nothing left open');
    assert.equal(inBeastForm(r.at('hero')), false);
    assert.equal(r.state.phase, 'exploration');
  });

  it('the hero can explore in beast form: the form walks with it, and contact starts the fight in it', () => {
    const r = delve([wildShape(), claws()]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    fight(r);
    assert.ok(inBeastForm(r.at('hero')), 'still in beast form when the fight starts');
  });

  it('beast form outlasts the room clear and the short rest; a plain stance still ends with the fight', () => {
    // GIVEN a druid in beast form AND in a stance when the lair falls
    const r = delve([wildShape(), claws(), plainStance()]);
    fight(r);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance' });
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-claws', targetIds: ['orc'] });
    assert.equal(r.state.phase, 'exploration');
    // THEN the form is kept — Wild Shape's own use is its only clock — and the stance is gone
    assert.ok(inBeastForm(r.at('hero')), 'beast form outlasts the fight');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'stance' && c.sourceLabel === 'dancing'), 'the stance ended with the fight');
    // AND a short rest keeps it too
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.ok(inBeastForm(r.at('hero')), 'beast form outlasts the short rest');
  });

  it('an item daily utility (Blood Apricot\'s bleed, a standard action) is used while exploring: the surge is lost and the item daily is drawn', () => {
    const r = delve([apricotBleed()]);
    spent(r);
    const surges = r.at('hero').surges;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-apricot-bleed' });
    assert.equal(r.at('hero').surges, surges - 1);
    assert.equal(r.at('hero').usage.itemDailiesUsed, 1);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-apricot-bleed' }).legal, false, 'once, as a daily');
  });

  it('an encounter utility used while exploring is expended — the usage still counts', () => {
    const r = delve([encounterUtility()]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shake' });
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-shake')!.expended, true);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-shake' }).legal, false);
  });

  it('a utility aimed at a foe waits for the fight, and an attack still does', () => {
    const r = delve([foeUtility()]);
    const glare = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-glare', targetIds: ['orc'] });
    assert.equal(glare.legal, false);
    assert.ok(glare.reasons.some(x => /foe/.test(x)), glare.reasons.join('; '));
    const attack = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(attack.legal, false);
  });
});

// ── rVbW4vGDYo5ojsYDCW32 item 2: "would be nice if cloud of darkness (or other zones/auras)
// was visually apparent on the map somehow. please add hover-over source and duration info for the effect" — the view
// carries each zone's card (its power, its maker, its clock, what it does) and each aura's clock and effect.

describe('0.8.330 — zones and auras carry their card in the view (rVbW4vGDYo5ojsYDCW32 2)', () => {
  const cloud = (): PowerDef => power({
    id: 'pw-cloud', name: 'Cloud of Darkness', kind: 'utility', action: 'minor', usage: { kind: 'encounter' },
    keywords: ['zone'], area: { kind: 'closeBurst', size: 1 }, targets: { count: 0 as never, filter: 'creature' },
    effect: [{ kind: 'zone', label: 'cloud of darkness', shape: { kind: 'closeBurst', size: 1 }, duration: 'eont',
      effects: { totalConcealment: true, blocksSight: true, exceptOwner: true, filter: 'creature' } }],
  });

  it('a zone names its power, its maker and its clock, and says what the engine does with it', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Vultryx', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [cloud()], auras: [{ id: 'dread', label: 'Dread', radius: 1, effects: { attackPenalty: 2, filter: 'enemy' } }] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud' });
    const z = view(r.state, 'party').zones[0];
    assert.equal(z.source, 'Cloud of Darkness');
    assert.equal(z.ownerName, 'Vultryx');
    assert.equal(z.duration, "until the end of Vultryx's next turn");
    assert.deepEqual(z.does, ['totally obscured', 'blocks line of sight', 'its maker is exempt']);
    // AND the hero's own aura says it has no clock and what it does
    const me = view(r.state, 'party').combatants.find(c => c.id === 'hero')!;
    assert.equal(me.auras[0].duration, 'its own aura (no clock)');
    assert.deepEqual(me.auras[0].does, ['-2 to attack rolls', "for its maker's enemies"]);
  });

  it("a zone made by a creature the party cannot see does not name it", () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('hexer', { name: 'Goblin Hexer', pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 10, powers: [cloud()] }),
    ] }));
    r.start();
    r.untilTurn('hexer');
    r.do({ type: 'UsePower', actorId: 'hexer', powerId: 'pw-cloud' });
    r.at('hexer').status.seenBy = [];
    const z = view(r.state, 'party').zones[0];
    assert.equal(z.ownerName, 'an unseen creature');
    assert.equal(z.duration, "until the end of an unseen creature's next turn");
    assert.ok(!JSON.stringify(z).includes('Goblin Hexer'));
  });
});
