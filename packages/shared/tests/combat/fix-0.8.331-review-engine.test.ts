/**
 * 0.8.331 (fix lane fix-engine-1003) — the read-only engine review of the seven-lane integration tip (531fb00c):
 *   #1 hiding from ONE enemy made the brain (and the side's view) treat the hero as hidden from every enemy;
 *   #2 a dragged walk (`autoRoute`) could be rerouted through a damaging zone to dodge one opportunity attack;
 *   #3 a compound "you reduce an enemy to 0 hit points, or an enemy adjacent to you drops to 0" head answered one kill twice;
 *   #4 an action point spent on a CHARGE never answered "when you spend an action point to make an attack";
 *   #5 "an enemy that you can see" triggers asked the old sight check while opportunity attacks ask `seesCreature`;
 *   #6 a dominated window carried every route's squares (~172 KB at speed 8);
 *   #7 Blood Apricot eaten with no healing surge left still healed the 2d8.
 *
 * RULES
 *   RC Stealth: hidden from the creatures whose passive Perception the check beat and from which you had cover or
 *     concealment — not from the others.
 *   RC p.246: an opportunity attack needs the taker to see the provoker; "an enemy you can see" is the same sight.
 *   RC p.230, Dominated: the dominator chooses the creature's single action (a walk's route is part of it).
 *   Blood Apricot (Dragon 429): "you lose a healing surge, and when you do, you regain only 2d8 hit points."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-review-engine.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { view } from '../../src/combat/view.js';
import { isVisibleTo } from '../../src/combat/describe.js';
import type { AbilityKey, EncounterSetup } from '../../src/combat/types.js';
import { nextCommand } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { arena, cell, encounter, evs, key, mba, monster, pc, pathTo, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 12, dex: 18, int: 18, wis: 16, cha: 14 };

// ── #1 hidden per enemy: the brain, the side's view ──────────────────────────────────────────────────────────────────

describe('#1 hidden from one enemy is not hidden from the others — the brain and the side view read it per observer', () => {
  /** Total concealment at (3,2) (0.8.340: becoming hidden needs total concealment or superior cover — RC p.152).
   *  Orc A (passive 10) far off; Orc C (passive 30) adjacent at (3,3). */
  function field(roll: number): Runner {
    const r = runner(encounter({
      battlefield: arena(12, 12, { totalConcealment: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, skills: { Stealth: 10 } as never, speed: 6 }),
        monster('orcA', { name: 'Orc A', pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 5, perception: 0 } as never),
        monster('orcC', { name: 'Orc C', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, perception: 20 } as never),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    r.d20(roll);
    r.do({ type: 'Hide', actorId: 'hero' });
    return r;
  }
  const marks = (r: Runner): string[] => r.at('hero').conditions.filter(x => x.kind === 'hidden').map(x => String(x.data?.vsId)).sort();

  it('hidden from Orc A only: Orc C, whom the engine lets attack, is sent to attack the hero by the brain', () => {
    const r = field(15);
    assert.deepEqual(marks(r), ['orcA']);
    r.untilTurn('orcC');
    assert.equal(r.check({ type: 'Attack', actorId: 'orcC', powerId: r.at('orcC').powers[0].def.id, targetIds: ['hero'] }).legal, true);
    const step = nextCommand(r.state, 'orcC', mulberry32(3));
    assert.equal(step?.command.type, 'Attack');
    assert.deepEqual((step?.command as { targetIds?: string[] }).targetIds, ['hero']);
  });

  it('hidden from Orc A only: the enemy side still sees the hero (view and spoiler gate)', () => {
    const r = field(15);
    assert.equal(r.at('hero').status.hidden, true);
    assert.equal(isVisibleTo(r.state, 'hero', 'enemy'), true);
    assert.ok(view(r.state, 'enemy').combatants.some(c => c.id === 'hero'));
  });

  it('hidden from both: the side does not see it, and the brain does not aim at it', () => {
    const r = field(20);
    assert.deepEqual(marks(r), ['orcA', 'orcC']);
    assert.equal(isVisibleTo(r.state, 'hero', 'enemy'), false);
    assert.ok(!view(r.state, 'enemy').combatants.some(c => c.id === 'hero'));
    r.untilTurn('orcC');
    const step = nextCommand(r.state, 'orcC', mulberry32(3));
    assert.ok(!((step?.command as { targetIds?: string[] } | undefined)?.targetIds ?? []).includes('hero'));
  });
});

// ── #2 a drag's quiet route never walks into a damaging zone the drawn path avoided ──────────────────────────────────

describe('#2 autoRoute: the quiet way round is never a worse walk than the drawn one', () => {
  function field(fire: boolean): Runner {
    const r = runner(encounter({
      battlefield: arena(12, 12),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 40 } as never),
        monster('orc', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 0 }),
        monster('shaman', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    if (fire) {
      const zone = { id: 'zn-fire', ownerId: 'shaman', label: 'Wall of Embers', cells: [key(3, 4)],
        effects: { onEnter: [{ kind: 'damage', damage: { flat: 10, type: ['fire'] } }] },
        duration: { kind: 'endOfEncounter' }, enteredThisTurn: [], createdRound: 1 } as never;
      r.state = { ...r.state, zones: [...r.state.zones, zone] };
    }
    return r;
  }
  const drawn = [cell(3, 5), cell(4, 5), cell(5, 5), cell(6, 5)];

  it('control, no zone: the drag walks the quiet route and provokes nothing', () => {
    const r = field(false);
    const ev = r.do({ type: 'Move', actorId: 'hero', path: drawn, mode: 'walk', autoRoute: true } as never);
    assert.equal(evs(ev, 'OAProvoked').length, 0);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
  });

  it('the only quiet route crosses a fire zone: the drawn path is walked (one OA, no fire damage)', () => {
    const r = field(true);
    const hp0 = r.at('hero').hp;
    r.d20(1, 1, 1);
    const ev = r.do({ type: 'Move', actorId: 'hero', path: drawn, mode: 'walk', autoRoute: true } as never);
    assert.equal(evs(ev, 'OAProvoked').length, 1);
    assert.equal(r.at('hero').hp, hp0, 'the OA missed and no square of the zone was entered');
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 5 });
  });
});

// ── #3 one drop is one moment: a compound kill/drop head answers it once ─────────────────────────────────────────────

describe('#3 "you reduce an enemy to 0 hit points, or an enemy adjacent to you drops to 0" answers one kill once', () => {
  const reaper = () => compileFeature({ id: 'x', name: 'Reaper Feat', kind: 'feat', text: 'Whenever you reduce an enemy to 0 hit points, or an enemy adjacent to you drops to 0 hit points, you regain 5 hit points.', level: 11 } as never, { level: 11, abilities: AB, className: 'warlock' } as never);
  function table(): Runner {
    const setup = { seed: 5, battlefield: arena(10, 10), objects: [], combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: reaper().triggers, powers: [mba(30, '1d4+40', { id: 'kill' })] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 15, level: 11, abilities: AB, powers: [mba(30, '1d4+40', { id: 'ally-kill' })] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
      monster('orc2', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 20 }),
    ], options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true } } as EncounterSetup;
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    r.state.combatants.hero.hp = 10;
    return r;
  }

  it('the hero kills the adjacent orc: both heads describe that one death — 5 hit points, fired once', () => {
    const r = table();
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'hero', powerId: 'kill', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(evs(ev, 'TriggerFired').filter(t => t.label === 'Reaper Feat').length, 1);
    assert.equal(r.at('hero').hp, 15);
  });

  it('control: an ally kills the orc adjacent to the hero — the second head still answers (5 hit points)', () => {
    const r = table();
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.untilTurn('ally');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ally', powerId: 'ally-kill', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(r.at('hero').hp, 15);
  });
});

// ── #4 the action point's charge ──────────────────────────────────────────────────────────────────────────────────────

describe('#4 an action point spent on a charge: the charge attack is the attack the point was spent to make', () => {
  const feat = (name: string, text: string) => compileFeature({ id: name, name, kind: 'feat', text, level: 11 } as never, { level: 11, abilities: AB, className: 'fighter' } as never);
  function table(): Runner {
    const triggers = [
      ...feat('Attack Feature', 'When you spend an action point to make an attack, you gain a +2 bonus to attack rolls until the end of your turn.').triggers,
      ...feat('Hit Feature', 'When you spend an action point to make an attack, each target you hit with that attack is knocked prone.').triggers,
    ];
    const setup = { seed: 3311, battlefield: arena(14, 14), objects: [], combatants: [
      pc('fighter', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers, speed: 6, powers: [mba(12, '1d8+4', { id: 'fighter-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
    ], options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true } } as EncounterSetup;
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    return r;
  }
  const fired = (es: ReturnType<Runner['do']>, l: string) => evs(es, 'TriggerFired').filter(t => t.label === l).length;

  it('SpendActionPoint, then Charge: both heads answer the charge attack, the hit knocks prone, and nothing is left pending', () => {
    const r = table();
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(18);
    const ch = r.do({ type: 'Charge', actorId: 'fighter', targetId: 'orc', path: pathTo(cell(2, 5), cell(5, 5)) });
    assert.equal(fired(ch, 'Attack Feature'), 1);
    assert.equal(fired(ch, 'Hit Feature'), 1);
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), true);
    assert.equal(r.at('fighter').history.apActionPending, undefined);
  });

  it('control: a charge with no action point spent answers neither head', () => {
    const r = table();
    r.d20(18);
    const ch = r.do({ type: 'Charge', actorId: 'fighter', targetId: 'orc', path: pathTo(cell(2, 5), cell(5, 5)) });
    assert.equal(fired(ch, 'Attack Feature') + fired(ch, 'Hit Feature'), 0);
  });
});

// ── #5 "an enemy that you can see" reads the opportunity attack's sight ─────────────────────────────────────────────

describe('#5 "an enemy that you can see moves": the same sight as the opportunity attack (`seesCreature`)', () => {
  const CLOUD = [4, 5, 6].flatMap(x => [3, 4, 5].map(y => key(x, y)));
  function table(cloud: boolean): Runner {
    const r = runner(encounter({ combatants: [
      monster('drow', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6 } as never),
      pc('guard', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, triggers: [{ when: 'moved', who: 'enemy', filter: { seesSubject: true }, actionCost: 'none', label: 'Watchful', then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, auto: true } as never] } as never),
    ] }));
    r.start();
    if (cloud) r.state = { ...r.state, zones: [{ id: 'zn-cloud', ownerId: 'drow', label: 'Cloud of Darkness', cells: CLOUD, effects: { blocksSight: true, totalConcealment: true, exceptOwner: true }, duration: { kind: 'untilEndOfOwnerNextTurn', ownerId: 'drow' }, enteredThisTurn: [], createdRound: 1 } as never] };
    return r;
  }

  it('the drow moves inside her cloud beside the guard: no opportunity attack, and the "can see" trigger is silent too', () => {
    const r = table(true);
    const ev = r.do({ type: 'Move', actorId: 'drow', path: [cell(6, 4)], mode: 'walk' });
    assert.equal(evs(ev, 'OAProvoked').length, 0);
    assert.deepEqual(evs(ev, 'TriggerFired').map(x => x.label), []);
  });

  it('control, no cloud: the guard sees her move and the trigger answers', () => {
    const r = table(false);
    const ev = r.do({ type: 'Move', actorId: 'drow', path: [cell(6, 4)], mode: 'walk' });
    assert.ok(evs(ev, 'TriggerFired').some(x => x.label === 'Watchful'));
  });
});

// ── #6 the dominated window is light ─────────────────────────────────────────────────────────────────────────────────

describe('#6 a dominated window lists who each route walks past, not its squares; the named route is rebuilt', () => {
  function dominated(): Runner {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
        monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
        pc('fighter', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 5, controller: 'brain' }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' });
    r.endTurn();
    return r;
  }
  const windowOf = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<typeof d, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction')!;

  it('every listed route carries its provokers and cost only', () => {
    const w = windowOf(dominated());
    const routes = (w.moveRoutes ?? []).flatMap(x => x.routes);
    assert.ok(routes.length > 0);
    assert.ok(routes.every(x => x.path === undefined && x.label === undefined && Array.isArray(x.provokes) && typeof x.cost === 'number'));
  });

  it('the provoking route named by index is rebuilt and walked past the fighter (and the log names it)', () => {
    const r = dominated();
    const w = windowOf(r);
    r.d20(15);
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(10, 5), route: 1 });
    assert.deepEqual(evs(events, 'OAProvoked').map(e => e.byId), ['fighter']);
    assert.ok(evs(events, 'Note').some(n => /walk to 10,5 \(past fighter \(provokes\)\)/i.test(n.text)), 'the log names the route by who it walks past');
  });
});

// ── #7 a healing surge that cannot be lost buys nothing ─────────────────────────────────────────────────────────────

describe('#7 "you lose a healing surge" with none left: the use is refused (Blood Apricot, both powers)', () => {
  const ITEM_CTX = { level: 10, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 }, weaponDieExpr: '1d8', className: 'bard' };
  const BLOOD_APRICOT: ItemInput = {
    id: 'it-blood-apricot', enhancement: null, level: 5, hasBuilderRules: true, name: 'Blood Apricot', category: 'item',
    fields: {
      Power: 'Utility Power (Daily): Standard Action. Effect: You lose a healing surge, bleeding onto the apricot, which absorbs your blood and the healing surge.\rUtility Power (Consumable • Healing): Minor Action. Effect: You eat the apricot. Unless the apricot has absorbed a healing surge in the past 12 hours, you lose a healing surge, and when you do, you regain only 2d8 hit points. If the apricot has absorbed a healing surge in the past 12 hours, you can instead spend a healing surge and regain an additional 2d8 hit points.',
      'Magic Item Type': 'Consumable',
    },
  } as ItemInput;
  function table(surges: number) {
    const [absorb, eat] = compileItem(BLOOD_APRICOT, ITEM_CTX).powers.map((p, i) => ({ ...p.def, id: `apricot-${i}` }));
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 60, surges, surgeValue: 15, powers: [mba(8), absorb, eat] }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 50, type: [] } } });
    return { r, absorb, eat };
  }

  it('not absorbed, no surge left: eating is refused, the apricot is not eaten and nothing is healed', () => {
    const { r, eat } = table(0);
    const leg = r.check({ type: 'UsePower', actorId: 'hero', powerId: eat.id });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /loses a healing surge, and hero has none left/.test(x)), leg.reasons.join('; '));
    assert.equal(r.at('hero').hp, 10);
  });

  it('the bleed with no surge left is refused the same way (no surge to absorb)', () => {
    const { r, absorb } = table(0);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: absorb.id }).legal, false);
  });

  it('control: with a surge left the eat power is used as before (one surge lost, only the 2d8)', () => {
    const { r, eat } = table(1);
    r.die(8, 3, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: eat.id });
    assert.equal(r.at('hero').surges, 0);
    assert.equal(r.at('hero').hp, 18);
  });
});
