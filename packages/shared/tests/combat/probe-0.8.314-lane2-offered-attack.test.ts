/**
 * Lane 2 adversarial probe — 0.8.314 claim 3 (an offered ATTACK the rules would refuse the instant it is
 * accepted is not offered at all — `offeredAttackRefusal` in packages/shared/src/combat/engine/triggers.ts).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane2-offered-attack.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, longbow, longsword, mba, monster, pc, power, runner } from './harness.js';
import { compilePcPower, type PcPowerInput, type PcPowerCtx } from '../../src/combat/compilePcPower.js';
import type { Command, PowerDef, WeaponInfo } from '../../src/combat/index.js';

const RANGER_ABILITIES = { str: 16, con: 12, dex: 16, int: 10, wis: 14, cha: 10 };

function compile(name: string, fields: Record<string, string>, level: number, className: string, extra: Partial<PcPowerCtx> = {}): PowerDef {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: RANGER_ABILITIES, className, ...extra } as never) as { def: PowerDef }).def;
}

/** Disruptive Strike, ID_FMP_POWER_1416 — prod card, EXACT printed fields (the pinned lane test simplified this
 *  to "Melee weapon" only; the real card is the dual "Melee or Ranged weapon" ranger family, and the half in
 *  play is picked at COMPILE time from `ctx.weaponDieExpr`, not dynamically from whatever is in the actor's
 *  hands at the moment of the interrupt — see `dualHalf` in compilePcPower.ts). */
const DISRUPTIVE_STRIKE: Record<string, string> = {
  Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged). The target takes a penalty to its attack roll for the triggering attack equal to 3 + your Wisdom modifier.',
  Level: '3', Attack: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged)',
  Target: 'The attacking creature', Trigger: 'You or an ally is attacked by a creature',
  Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Melee or Ranged weapon', 'Power Usage': 'Encounter',
};

function table(ds: PowerDef, weapon: WeaponInfo, rangerX: number, rangerY: number) {
  const ranger = pc('ranger', {
    name: 'Nathanähël', level: 3, controller: 'player:host1', abilities: RANGER_ABILITIES,
    weapon, powers: [mba(8), ds], pos: cell(rangerX, rangerY),
  });
  const ally = pc('ally', { name: 'Rahk', level: 3, powers: [mba(8)], pos: cell(4, 3) });
  const brute = monster('brute', {
    name: 'Crystal Stalker', pos: cell(5, 3),
    powers: [power({
      name: 'Slam', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
    })],
  });
  const r = runner(encounter({
    battlefield: arena(20, 20), combatants: [ranger, ally, brute],
    options: { mode: 'delve', autoPlayerReactions: false },
  }));
  r.start();
  r.untilTurn('brute');
  return r;
}

const slamCmd = (r: ReturnType<typeof table>): Command =>
  ({ type: 'UsePower', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['ally'] }) as Command;

describe('0.8.314 claim 3(a)/(b) — the REAL prod "Melee or Ranged weapon" Disruptive Strike, compiled both halves', () => {
  it('(a) a bow (compiled ranged) at range 8 from the attacker: offered', () => {
    const dsRanged = compile('Disruptive Strike', DISRUPTIVE_STRIKE, 3, 'ranger'); // weaponDieExpr absent -> ranged half
    assert.equal(dsRanged.area.kind, 'ranged', 'compiled as the ranged half');
    const r = table(dsRanged, longbow, 13, 3); // brute at (5,3): 8 squares off
    r.d20(15);
    r.do(slamCmd(r));
    const offered = r.state.pendingDecisions.filter(d => 'options' in d);
    assert.ok(offered.some(d => 'options' in d && d.options.some(o => o.label === 'Disruptive Strike')),
      `expected the card offered: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
  });

  it('(b) a sword (compiled melee) at distance 3 from the attacker: not offered, power unspent, log line', () => {
    const dsMelee = compile('Disruptive Strike', DISRUPTIVE_STRIKE, 3, 'ranger', { weaponDieExpr: '1d8' }); // melee half
    assert.equal(dsMelee.area.kind, 'melee');
    const r = table(dsMelee, longsword, 2, 3); // brute at (5,3): distance 3, reach 1
    r.d20(15);
    const events = r.do(slamCmd(r));
    const offered = r.state.pendingDecisions.filter(d => 'options' in d);
    assert.ok(!offered.some(d => 'options' in d && d.options.some(o => o.label === 'Disruptive Strike')), 'no window opened');
    const inst = r.at('ranger').powers.find(p => p.def.name === 'Disruptive Strike')!;
    assert.equal(inst.expended, false, 'the encounter power is untouched');
    assert.match(events.map(e => JSON.stringify(e.body)).join(' | '), /Disruptive Strike: not offered — .*out of reach/i);
  });
});

describe('0.8.314 claim 3(e) — an OA stand-in is offered exactly once; no double gate refusal message', () => {
  it('the opportunity-attack decision opens once, takes the stand-in cleanly, and no "not offered" note appears anywhere', () => {
    const fadingStrike: PowerDef = {
      ...power({
        id: 'pw-fading', name: 'Fading Strike', kind: 'attack', action: 'standard', usage: { kind: 'atWill' },
        area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
        hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }, { kind: 'shift', squares: 2, who: 'self' }],
      }),
      dualWeapon: true, basicSubstitute: { kind: 'melee', when: 'opportunity' },
    };
    const ranger = pc('ranger', { pos: cell(2, 2), weapon: longsword, powers: [mba(6, '1d6+4', { id: 'pw-mba' }), fadingStrike] });
    const orc = monster('orc', { pos: cell(3, 2), initiativeBonus: 20, maxHp: 200, speed: 6 });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [ranger, orc], options: { mode: 'delve', autoPlayerReactions: false } }));
    r.start();
    const moveEvents = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2), cell(5, 2)], mode: 'walk' } as Command);
    const opened = moveEvents.filter(e => e.body.type === 'DecisionOpened' && (e.body as { decision: { kind: string } }).decision.kind === 'opportunityAttack');
    assert.equal(opened.length, 1, 'exactly one opportunityAttack window opened for the single provoking move');
    const d = (opened[0].body as { decision: { id: string; options?: Array<{ powerId: string; label: string }> } }).decision;
    assert.deepEqual(d.options, [{ powerId: 'pw-fading', label: 'Fading Strike' }]);
    r.d20(15);
    const events = r.do({ type: 'TakeOA', actorId: 'ranger', decisionId: d.id, powerId: 'pw-fading' } as Command);
    const rejected = events.filter(e => e.body.type === 'CommandRejected');
    assert.equal(rejected.length, 0, `no rejection taking the offered stand-in: ${JSON.stringify(rejected)}`);
    const allText = [...moveEvents, ...events].map(e => JSON.stringify(e.body)).join(' | ');
    assert.doesNotMatch(allText, /not offered/i, 'no double-gate refusal message from the 0.8.314 offeredAttackRefusal path (OA windows do not run through it)');
    const powerUsed = events.find(e => e.body.type === 'PowerUsed');
    assert.equal((powerUsed?.body as { powerId?: string })?.powerId, 'pw-fading', 'the stand-in actually swung');
  });
});

describe("0.8.314 claim 3(c) — a NON-attack interrupt (Shield's own shape) is unaffected by the new gate", () => {
  it('Shield-like "+4 AC until end of next turn" opens its window on every hit, regardless of distance or weapon', () => {
    const shield = compile('Shield', {
      Effect: 'You gain a +4 power bonus to AC and Reflex until the end of your next turn.',
      Trigger: 'You are hit by an attack',
      Keywords: 'Arcane, Force', 'Power Type': 'Utility', 'Action Type': 'Immediate Interrupt',
      'Attack Type': 'Personal', 'Power Usage': 'Daily',
    }, 3, 'wizard');
    assert.equal(shield.attack, undefined, 'no attack payload — the new gate only ever inspects attack responses');
    const wiz = pc('wiz', { name: 'Wiz', controller: 'player:host1', level: 3, powers: [mba(8), shield], pos: cell(2, 2) });
    const orc = monster('orc', {
      name: 'Orc', pos: cell(3, 2),
      powers: [power({
        name: 'Slam', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 12, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [wiz, orc], options: { mode: 'delve', autoPlayerReactions: false } }));
    r.start(); r.untilTurn('orc');
    r.d20(15); // 15+12=27 vs the wizard's default AC 18: a hit
    r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['wiz'] } as Command);
    const offered = r.state.pendingDecisions.filter(d => 'options' in d);
    assert.ok(offered.some(d => 'options' in d && d.options.some(o => o.label === 'Shield')), 'Shield is still offered on the hit');
  });
});

describe("0.8.314 claim 3(d) — Guardian's Counter: a close-burst response whose range is measured to the ALLY, not the attacker", () => {
  const GUARDIANS_COUNTER: Record<string, string> = {
    Level: '1',
    Effect: 'You and the ally shift up to 2 squares as a free action, swapping positions. You become the target of the triggering attack, in place of the ally. After the attack is resolved, you can make a basic attack against the attacker.',
    Trigger: 'An ally within 2 squares of you is hit by an attack and you are not included in the attack.',
    Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
    'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter',
  };

  // FIXED in 0.8.314: this probe found a real, pre-existing defect — `filterOk` measured EVERY range filter on
  // an allyHit/allyAttacked trigger to the attacker, so a card printed as "an ally within N squares of you"
  // was gated by the wrong creature's distance and Guardian's Counter never fired at the table it exists for.
  // The fix is `TriggerDef.filter.rangeTo`, set by the reader from the printed noun, because the same `when`
  // carries both readings: Aegis of Shielding's 10 squares really are to the marked enemy (RAW, pinned in
  // feature-overrides.test.ts) and leave the flag unset. The assertion below is flipped to the fixed
  // behaviour, as its original text asked a future fix to do.
  it('with the ally within 2 of the guardian and the attacker 5 squares off, the window opens — the printed ' +
     'range is measured to the ALLY it names', () => {
    const gc = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    assert.equal(gc.trigger?.filter?.range, 2, 'the compiler read "within 2 squares of you" onto the trigger filter');
    const glint = pc('glint', { name: 'Glint', level: 3, controller: 'player:host1', powers: [mba(8), gc], pos: cell(3, 3), defenses: { ac: 21, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), defenses: { ac: 14, fort: 14, ref: 13, will: 12 } }); // 1 square from Glint
    // A reach-4 attacker 5 squares from Glint, but within its own reach of Vultryx.
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(8, 3),
      powers: [power({
        name: 'Longspear Reach', kind: 'attack', area: { kind: 'melee', reach: 4 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(20, 20), combatants: [glint, vultryx, barulg], options: { mode: 'delve', autoPlayerReactions: false } }));
    r.start(); r.untilTurn('barulg');
    r.d20(15);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    const offered = r.state.pendingDecisions.filter(d => 'options' in d);
    const wasOffered = offered.some(d => 'options' in d && d.options.some(o => o.label === "Guardian's Counter"));
    assert.equal(wasOffered, true, 'the guardian is asked: the ally it is sworn to is one square away');
    assert.equal(gc.trigger?.filter?.rangeTo, 'ally', 'and the reader marked the range as the ALLY\'s, not the attacker\'s');
    assert.ok(!events.some(e => /not offered/i.test(JSON.stringify(e.body))), 'nothing was refused, so nothing says it was');
  });

  it('control: with the ATTACKER (not just the ally) also within 2 of the guardian, the window opens normally', () => {
    const gc = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', { name: 'Glint', level: 3, controller: 'player:host1', powers: [mba(8), gc], pos: cell(3, 3), defenses: { ac: 21, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(5, 3),
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, barulg], options: { mode: 'delve', autoPlayerReactions: false } }));
    r.start(); r.untilTurn('barulg');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    const offered = r.state.pendingDecisions.filter(d => 'options' in d);
    assert.ok(offered.some(d => 'options' in d && d.options.some(o => o.label === "Guardian's Counter")),
      'when the attacker is ALSO close, the (mis-measured) filter happens to pass and the window opens');
  });
});
