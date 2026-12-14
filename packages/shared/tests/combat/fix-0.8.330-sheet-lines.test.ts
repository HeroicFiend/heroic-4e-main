/**
 * 0.8.330 — noted lines sitting on real seated heroes' sheets (`hero_not_automated` telemetry since 0.8.321, 87 hero
 * seatings; the sample holds the first five noted lines per hero). Card text as the compendium mirror prints it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-sheet-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { ridersToModifiers } from '../../src/combat/featureOverrides.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { applyLevelScaling, parseEffectText } from '../../src/combat/effectText.js';
import type { PowerDef } from '../../src/combat/types.js';
import { arena, dagger, encounter, ev, evs, has, mba, monster, pc, rect, runner, type Runner } from './harness.js';

const abilities = { str: 18, con: 14, dex: 16, int: 10, wis: 14, cha: 14 };
const featCtx = { level: 7, abilities, className: 'fighter' };

// ── 1. Alertness: "You cannot be surprised." ────────────────────────────────────────────────────────────────────
describe('0.8.330 — "You cannot be surprised." is a standing immunity the surprise step honours', () => {
  it('Alertness compiles both sentences (no "no trigger to apply it on" note)', () => {
    const c = compileFeature({ id: 'alertness', name: 'Alertness', kind: 'feat', text: 'You cannot be surprised.\rAlso, you gain a +2 feat bonus to Perception checks.' }, featCtx);
    assert.deepEqual(c.immune, ['surprised']);
    assert.deepEqual(c.notAutomated, []);
    assert.equal(c.verdict, 'automated');
  });

  it('the other printed wordings: "You are never surprised." (Wary Hunter), "You can\'t be surprised.", "You cannot be dominated."', () => {
    for (const [text, kind] of [['You are never surprised.', 'surprised'], ["You can't be surprised.", 'surprised'], ['You cannot be dominated.', 'dominated']] as const) {
      const c = compileFeature({ id: 'x', name: 'Fixture', kind: 'classFeature', text }, featCtx);
      assert.deepEqual(c.immune, [kind], text);
      assert.deepEqual(c.notAutomated, [], text);
    }
  });

  it('an item property of the same shape (Assassinbane Armor: "Property: You cannot be surprised.")', () => {
    const c = compileItem({ id: 'ab', name: 'Assassinbane Armor +3', slot: 'armor', level: 15,
      fields: { Armor: 'Any', Level: '15', Property: 'You cannot be surprised.', Enhancement: '+3 AC', 'Magic Item Type': 'Armor' } }, { level: 15, abilities });
    assert.deepEqual(c.property?.immune, ['surprised']);
  });

  it('a conditional or scoped sentence is not a standing immunity and stays a note', () => {
    for (const text of [
      'While you are conscious, you cannot be surprised.',
      'You and each ally within 5 squares of you cannot be surprised.',
      'You cannot be surprised by aquatic or elemental creatures.',
    ]) {
      const c = compileFeature({ id: 'x', name: 'Fixture', kind: 'classFeature', text }, featCtx);
      assert.deepEqual(c.immune ?? [], [], text);
      assert.ok(c.notAutomated.length > 0, text);
    }
  });

  function garrison(immune: string[]): Runner {
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
        monster('watcher', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, passives: { immune } as never }),
      ],
    }));
    r.start();
    return r;
  }

  it('the surprised side: the creature that cannot be surprised is not, and the banner names only the others', () => {
    const r = garrison(['surprised']);
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.deepEqual(ev(events, 'Surprise').surprisedIds, ['orc']);
    assert.equal(has(r.at('orc'), 'surprised'), true);
    assert.equal(has(r.at('watcher'), 'surprised'), false);
  });

  it('a surprised side where nobody can be surprised has no surprise round', () => {
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, passives: { immune: ['surprised'] } as never }),
      ],
    }));
    r.start();
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(evs(events, 'Surprise').length, 0);
    assert.equal(has(r.at('orc'), 'surprised'), false);
    assert.equal(r.state.phase, 'combat');
  });
});

// ── 2. Heroic Effort: the saving-throw half ─────────────────────────────────────────────────────────────────────
const HEROIC_EFFORT = compilePcPower({
  id: 'ID_FMP_POWER_13213', name: 'Heroic Effort', usage: 'Encounter', actionType: 'No Action', attackType: 'Personal', rangeLine: 'Personal',
  keywords: [], className: 'ID_FMP_RACE_7', level: null, target: null, attackLine: null, hitLine: null, missLine: null,
  effectLine: 'You gain a +4 racial bonus to the attack roll or the saving throw.', triggerLine: 'You miss with an attack or fail a saving throw.',
} as never, { level: 3, abilities } as never).def as PowerDef;

/** The hero (saves +0) acts first, dazed (save ends) by the "hex"; a monster stands by. */
function dazedHero(opts: { seat?: boolean; conditions?: number } = {}): Runner {
  const r = runner(encounter({
    options: opts.seat ? { autoPlayerReactions: false } : {},
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: opts.seat ? 'player:u1' : 'host', powers: [mba(10, '1d8+4', { id: 'pw-mba' }), HEROIC_EFFORT] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
    ],
  }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'hex', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
  if ((opts.conditions ?? 1) > 1) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', sourceId: 'orc', label: 'curse', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' } });
  return r;
}
const expended = (r: Runner): boolean => !!r.at('hero').powers.find(p => p.def.name === 'Heroic Effort')?.expended;

describe('0.8.330 — Heroic Effort: +4 to a failed saving throw', () => {
  it('the card compiles with no note: the miss and the failed save, offered', () => {
    assert.equal(HEROIC_EFFORT.trigger?.when, 'missed');
    assert.equal(HEROIC_EFFORT.trigger?.alsoWhen, 'saveFailed');
    assert.equal(HEROIC_EFFORT.trigger?.then.addToRoll, 4);
    assert.equal(HEROIC_EFFORT.trigger?.offer, true);
    assert.deepEqual(HEROIC_EFFORT.notAutomated ?? [], []);
  });

  it('an automatic owner: a 7 becomes 11 on the same die, the daze ends and the use is spent', () => {
    const r = dazedHero();
    r.d20(7);
    const events = r.endTurn();
    const saved = evs(events, 'SaveRolled');
    assert.equal(saved.length, 1, 'one save, reported once, with its final total');
    assert.equal(saved[0].natural, 7);
    assert.equal(saved[0].total, 11);
    assert.equal(saved[0].success, true);
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Heroic Effort' && t.when === 'saveFailed'));
    assert.ok(evs(events, 'RollMade').some(m => /Heroic Effort/.test(m.label ?? '')), 'the bonus is named on the roll');
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.equal(expended(r), true);
  });

  it('a save the +4 cannot reach (a natural 3) is not answered: the use stays', () => {
    const r = dazedHero();
    r.d20(3);
    const events = r.endTurn();
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Heroic Effort').length, 0);
    assert.equal(has(r.at('hero'), 'dazed'), true);
    assert.equal(expended(r), false);
  });

  it('a seat is asked at the failed save; the end of turn waits; "use" saves and the turn goes on', () => {
    const r = dazedHero({ seat: true });
    r.d20(7);
    const events = r.endTurn();
    const d = r.state.pendingDecisions.find(x => x.kind === 'reaction');
    assert.ok(d && d.kind === 'reaction', 'a window opened');
    assert.equal(d.trigger, 'saveFailed');
    assert.deepEqual(d.options.map(o => o.label), ['Heroic Effort']);
    assert.equal(evs(events, 'SaveRolled').length, 0, 'the save is not judged yet');
    assert.equal(r.turn(), 'hero', 'the turn has not ended');
    assert.equal(r.state.suspended?.kind, 'save');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, false);
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: d.options[0].powerId });
    assert.equal(ev(after, 'SaveRolled').total, 11);
    assert.equal(ev(after, 'SaveRolled').success, true);
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.equal(expended(r), true);
    assert.ok(evs(after, 'TurnEnded').some(t => t.combatantId === 'hero'));
    assert.equal(r.turn(), 'orc');
    assert.equal(r.state.suspended, null);
  });

  it('a seat that declines keeps the card; the save fails and the turn goes on', () => {
    const r = dazedHero({ seat: true });
    r.d20(7);
    r.endTurn();
    const d = r.state.pendingDecisions.find(x => x.kind === 'reaction')!;
    const after = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d.id });
    assert.equal(ev(after, 'SaveRolled').success, false);
    assert.equal(has(r.at('hero'), 'dazed'), true);
    assert.equal(expended(r), false);
    assert.equal(r.turn(), 'orc');
  });

  it('a window that lapses (the host default) declines it and ends the turn', () => {
    const r = dazedHero({ seat: true });
    r.d20(7);
    r.endTurn();
    const d = r.state.pendingDecisions.find(x => x.kind === 'reaction')!;
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id });
    assert.equal(expended(r), false);
    assert.equal(r.turn(), 'orc');
    assert.equal(r.state.suspended, null);
  });

  it('the saves still owed wait with the window and are rolled after it, in order', () => {
    const r = dazedHero({ seat: true, conditions: 2 });
    r.d20(7, 12);
    r.endTurn();
    const d = r.state.pendingDecisions.find(x => x.kind === 'reaction')!;
    assert.equal(r.state.suspended?.kind === 'save' && r.state.suspended.queue[0]?.ids?.length, 1, 'the slow is still owed');
    const after = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: d.options[0].powerId });
    const saves = evs(after, 'SaveRolled');
    assert.deepEqual(saves.map(s => [s.kind, s.total, s.success]), [['dazed', 11, true], ['slowed', 12, true]]);
    assert.equal(has(r.at('hero'), 'slowed'), false);
    assert.equal(r.turn(), 'orc');
  });

  it('a seat is asked at a miss too, instead of the card going on the first miss of the fight', () => {
    const r = dazedHero({ seat: true });
    // 0.8.330 (review fixes 2): a miss the +4 can turn into a hit (5 + 10 = 15 vs AC 18) — one it cannot is not offered.
    r.d20(5);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'attackRoll');
    assert.ok(d, 'the stage-one window asks');
    const after = r.do({ type: 'DeclineReaction', actorId: 'hero', decisionId: d!.id });
    assert.equal(ev(after, 'AttackResolved').outcome, 'miss');
    assert.equal(expended(r), false, 'kept for a later roll');
  });

  it('a seat\'s save made inside another command cannot wait and is not offered (the note says why)', () => {
    const r = dazedHero({ seat: true });
    r.d20(7);
    const events = r.do({ type: 'RollSave', actorId: 'hero' });
    assert.equal(ev(events, 'SaveRolled').success, false);
    assert.equal(r.state.pendingDecisions.filter(x => x.kind === 'reaction').length, 0);
    assert.ok(evs(events, 'Note').some(n => /Heroic Effort: not offered/.test(n.text)));
    assert.equal(expended(r), false);
  });

  it('a death saving throw does not open the window', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' }), HEROIC_EFFORT] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 0 });
    assert.equal(r.at('hero').status.dying, true);
    r.d20(7);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'fail');
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Heroic Effort').length, 0);
    assert.equal(expended(r), false);
  });
});

// ── 3. Trickster's Blade: "Add your Charisma modifier to your AC until the start of your next turn." ────────────────
describe('0.8.330 — "Add your X modifier to your AC …" on a defense', () => {
  const TRICKSTERS_BLADE = compilePcPower({
    id: 'tb', name: "Trickster's Blade", usage: 'Encounter', actionType: 'Standard Action', attackType: 'Melee or Ranged weapon', rangeLine: 'Melee or Ranged weapon',
    keywords: ['Martial', 'Weapon'], className: 'Rogue', level: 3, target: 'One creature', attackLine: 'Dexterity vs. AC',
    hitLine: '2[W] + Dexterity modifier damage. Add your Charisma modifier to your AC until the start of your next turn.',
    missLine: null, effectLine: null, requirementLine: 'You must be wielding a crossbow, a light blade, or a sling.',
    computedAttackBonus: 20, computedDamageExpression: null, targetDefense: 'AC',
  } as never, { level: 3, abilities: { ...abilities, cha: 17 }, weaponDieExpr: '1d4' } as never);

  it('compiles to +3 AC (Charisma 17) on the user until the start of its next turn, no note', () => {
    assert.deepEqual(TRICKSTERS_BLADE.notAutomated, []);
    const bonus = TRICKSTERS_BLADE.def.hit.find(e => e.kind === 'defenseBonus');
    assert.deepEqual(bonus, { kind: 'defenseBonus', value: 3, which: ['ac'], duration: 'sont', who: 'self', bonusType: 'untyped' });
  });

  it('the hit raises the rogue\'s AC against the next swing', () => {
    const r = runner(encounter({ combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: dagger, defenses: { ac: 18, fort: 14, ref: 16, will: 13 }, powers: [TRICKSTERS_BLADE.def as PowerDef] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'rogue', powerId: 'tb', targetIds: ['orc'] });
    r.endTurn();
    r.d20(10);
    const swing = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['rogue'] });
    assert.equal(ev(swing, 'AttackResolved').defenseValue, 21);
  });

  it('a scoped sentence stays as printed (Harlequin Style)', () => {
    const c = compileFeature({ id: 'hs', name: 'Harlequin Style', kind: 'feat', text: 'Add your Charisma modifier to your defenses against opportunity attacks provoked by this movement.' }, featCtx);
    assert.deepEqual(c.notAutomated, ['Add your Charisma modifier to your defenses against opportunity attacks provoked by this movement']);
  });
});

// ── 4. Thunder of Judgment: "…, or 2d6 + Wisdom modifier thunder damage if you target only one creature" ────────────
describe('0.8.330 — a PC Hit line\'s printed damage alternate ("…, or Y damage if <state>")', () => {
  const card = (name: string, hitLine: string, target: string, stamp: string | null, extra: Record<string, unknown> = {}) => compilePcPower({
    id: name.toLowerCase().replace(/\W+/g, '-'), name, usage: 'Encounter', actionType: 'Standard Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
    keywords: ['Divine', 'Implement', 'Thunder'], className: 'Invoker', level: 1, target, attackLine: 'Wisdom vs. Fortitude', hitLine,
    missLine: null, effectLine: null, computedAttackBonus: 20, computedDamageExpression: stamp, targetDefense: 'Fortitude', ...extra,
  } as never, { level: 1, abilities: { ...abilities, wis: 18 }, weaponDieExpr: '1d8' } as never);
  const THUNDER = 'd6 + Wisdom modifier thunder damage, or 2d6 + Wisdom modifier thunder damage if you target only one creature. In addition, the target is dazed until the end of your next turn.';

  it('compiles the alternate on the sheet\'s number (1d6+5 → 2d6+5 against one target), no note', () => {
    const c = card('Thunder of Judgment', `1${THUNDER}`, 'One, two, or three creatures', '1d6+5');
    assert.deepEqual(c.notAutomated, []);
    const dmg = c.def.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage');
    assert.equal(dmg.damage.dice, '1d6+5');
    assert.deepEqual(dmg.damage.alternates, [{ predicate: { kind: 'self.targetCount', min: 1, max: 1 }, dice: '2d6+5' }]);
    assert.ok(c.def.hit.some(e => e.kind === 'condition' && e.condition === 'dazed'), 'the rider after it is still read');
  });

  it('without a sheet number: the printed dice swap, the ability kept (Lightning Shot: 3[W] if the target is bloodied)', () => {
    const c = card('Lightning Shot', '2[W] + Dexterity modifier damage, or 3[W] + Dexterity modifier damage if the target is bloodied.', 'One creature', null, { keywords: ['Martial', 'Weapon'], attackLine: 'Dexterity vs. AC' });
    const dmg = c.def.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage');
    assert.equal(dmg.damage.weaponDice, 2);
    assert.deepEqual(dmg.damage.alternates, [{ predicate: { kind: 'target.isBloodied' }, weaponDice: 3 }]);
  });

  it('a state the grammar does not read stays a note (Lion of Battle: "if the target was bloodied before the attack")', () => {
    const c = card('Lion of Battle', '4[W] + Strength modifier damage, or 6[W] + Strength modifier damage if the target was bloodied before the attack.', 'One creature', null, { keywords: ['Martial', 'Weapon'], attackLine: 'Strength vs. AC' });
    const dmg = c.def.hit.find(e => e.kind === 'damage');
    assert.ok(dmg && dmg.kind === 'damage' && !dmg.damage.alternates);
    assert.ok(c.notAutomated.some(n => /bloodied before the attack/.test(n)));
  });

  it('the engine rolls 2d6 against one target and 1d6 against two', () => {
    const c = card('Thunder of Judgment', `1${THUNDER}`, 'One, two, or three creatures', '1d6+5');
    const table = (): Runner => {
      const r = runner(encounter({ combatants: [
        pc('invoker', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [c.def as PowerDef] }),
        monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
        monster('gob', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ] }));
      r.start();
      return r;
    };
    const one = table();
    one.d20(15).die(6, 3, 4);
    const solo = one.do({ type: 'Attack', actorId: 'invoker', powerId: c.def.id, targetIds: ['orc'] });
    assert.equal(ev(solo, 'DamageApplied').amount, 3 + 4 + 5);
    const two = table();
    two.d20(15, 15).die(6, 3, 4);
    const pair = two.do({ type: 'Attack', actorId: 'invoker', powerId: c.def.id, targetIds: ['orc', 'gob'] });
    assert.deepEqual(evs(pair, 'DamageApplied').map(d => d.amount), [3 + 5, 4 + 5]);
  });
});

// ── 5. Rod of the Star Spawn: "Attacks with this rod score critical hits on a natural roll of 19 or 20." ────────────
describe('0.8.330 — an implement\'s own expanded crit range', () => {
  const rod = compileItem({ id: 'rss', name: 'Rod of the Star Spawn +5', slot: 'offHand', level: 22, fields: {
    Critical: '+5d8 damage', Property: 'Attacks with this rod score critical hits on a natural roll of 19 or 20. On a critical hit you can spend a healing surge.',
    'Item Slot': 'Off-hand', Enhancement: '+5 attack rolls and damage rolls', 'Magic Item Type': 'Rod',
  } }, { level: 22, abilities });

  it('the rod\'s sentence is read as the implement\'s range (live compendium text), not a weapon\'s', () => {
    assert.equal(rod.implementCritRange, 19);
    assert.equal(rod.critRange, undefined);
    assert.ok(rod.lines.some(l => /natural roll of 19 or 20/.test(l.text) && l.verdict === 'automated'));
    assert.ok(!rod.notAutomated.some(n => /natural roll of 19/.test(n)));
  });

  it('Battle Staff\'s "weapon attack with this staff … 19–20" is the weapon\'s own range', () => {
    const staff = compileItem({ id: 'bs', name: 'Battle Staff +2', level: 7, fields: { Property: 'Whenever you make a weapon attack with this staff, you can score a critical hit on a roll of 19–20.' } }, { level: 7, abilities });
    assert.equal(staff.critRange, 19);
    assert.equal(staff.implementCritRange, undefined);
  });

  const zap = { id: 'zap', name: 'Star Bolt', action: 'standard', usage: { kind: 'atWill' }, keywords: ['arcane', 'implement'], kind: 'attack',
    area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'will', bonus: 5, kind: 'ranged', implement: true },
    hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }], miss: [], effect: [] } as unknown as PowerDef;
  const outcome = (nat: number, carrier: 'implement' | 'weapon', powerId = 'zap'): string => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [zap, mba(5, '1d8', { id: 'pw-mba' })],
        ...(carrier === 'implement'
          ? { implement: { name: 'Rod of the Star Spawn +5', dieExpr: '', groups: ['rod'], properties: [], enhancement: 5, critRange: rod.implementCritRange } }
          : { weapon: { name: 'Jagged Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 0, critRange: 19 } }) }),
      // Adjacent only for the melee swing — a ranged attack from beside it would provoke (and roll the queued die).
      monster('orc', { pos: { x: powerId === 'pw-mba' ? 3 : 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 500, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.d20(nat);
    return ev(r.do({ type: 'Attack', actorId: 'hero', powerId, targetIds: ['orc'] }), 'AttackResolved').outcome;
  };

  it('an implement attack through the rod crits on a natural 19', () => assert.equal(outcome(19, 'implement'), 'crit'));
  it('a weapon attack by the same hero does not take the rod\'s range', () => assert.equal(outcome(19, 'implement', 'pw-mba'), 'hit'));
  it('a weapon\'s own range does not reach an implement attack', () => assert.equal(outcome(19, 'weapon'), 'hit'));
});

// ── 6. Assassin's Strike (Hybrid): "…this damage is maximized", "…and 3d10 at 21st" ──────────────────────────────────
describe('0.8.330 — Assassin\'s Strike: the level tiers and "this damage is maximized"', () => {
  const strike = (name: string, effectLine: string, level: number) => compilePcPower({
    id: name.toLowerCase().replace(/\W+/g, '-'), name, usage: 'Encounter', actionType: 'No Action', attackType: 'Special', rangeLine: 'Special',
    keywords: ['Martial'], className: 'Executioner', level: 1, target: 'The creature you hit', attackLine: null, hitLine: null, missLine: null,
    effectLine, triggerLine: 'You hit a creature within 5 squares of you with an attack using a weapon.',
    specialLine: 'Nothing but a short or an extended rest can allow you to regain the use of this power.',
  } as never, { level, abilities } as never);
  const HYBRID = 'The target takes 1d10 extra damage from the triggering attack. If the target is helpless, this damage is maximized. The extra damage increases to 2d10 at 11th level and 3d10 at 21st.';
  const FULL = 'The target takes 1d10 extra damage from the triggering attack. If the target is helpless, this damage is maximized.\r\tLevel 3: 2d10 extra damage.\r\tLevel 7: 3d10 extra damage.\r\tLevel 13: 4d10 extra damage.';
  const extraOf = (c: ReturnType<typeof strike>) => (c.def.trigger?.then.effects ?? []).find(e => e.kind === 'damage');

  for (const [level, dice, max] of [[5, '1d10', '10'], [12, '2d10', '20'], [22, '3d10', '30']] as const) {
    it(`the Hybrid card at level ${level}: ${dice}, ${max} against a helpless target, no note`, () => {
      const c = strike("Assassin's Strike (Hybrid)", HYBRID, level);
      assert.deepEqual(c.notAutomated, []);
      const d = extraOf(c);
      assert.ok(d && d.kind === 'damage');
      assert.equal(d.damage.dice, dice);
      assert.equal(d.damage.extra, true);
      assert.deepEqual(d.damage.alternates, [{ predicate: { kind: 'target.has', condition: 'helpless' }, dice: max }]);
    });
  }

  it('the full card\'s "Level N:" table keeps its subject: extra damage on the triggering attack, no note', () => {
    const c = strike("Assassin's Strike", FULL, 8);
    assert.deepEqual(c.notAutomated, []);
    const d = extraOf(c);
    assert.ok(d && d.kind === 'damage');
    assert.equal(d.damage.dice, '3d10');
    assert.equal(d.damage.extra, true);
  });

  it('a damage tier under a subject-first head swaps only the amount (Backstab, Flame Arrow, Punitive Radiance)', () => {
    assert.equal(applyLevelScaling('You gain a +3 power bonus to the attack roll, and the enemy takes 1d6 extra damage if the attack hits.\rLevel 11: 2d6 extra damage.', 11),
      'You gain a +3 power bonus to the attack roll, and the enemy takes 2d6 extra damage if the attack hits.');
    assert.equal(applyLevelScaling('The next ranged weapon attack that each target makes before the end of your next turn deals 1d6 extra fire damage.\rLevel 21: 2d6 extra fire damage.', 21),
      'The next ranged weapon attack that each target makes before the end of your next turn deals 2d6 extra fire damage.');
    assert.equal(applyLevelScaling('The target takes 1d6 extra radiant damage. Additionally, the target grants combat advantage.\rLevel 11: 2d6 radiant damage.', 11),
      'The target takes 2d6 extra radiant damage. Additionally, the target grants combat advantage.');
    // An amount-first head keeps the old whole-head swap.
    assert.equal(applyLevelScaling('1d6 + Wisdom modifier damage.\rLevel 21: 2d6 + Wisdom modifier damage.', 21), '2d6 + Wisdom modifier damage.');
  });

  it('the engine: a hit on an unconscious (helpless) creature takes the extra damage at its maximum', () => {
    const c = strike("Assassin's Strike (Hybrid)", HYBRID, 12);
    const r = runner(encounter({ combatants: [
      pc('slayer', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), c.def as PowerDef] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'unconscious', duration: 'encounter' } });
    r.d20(12).die(8, 3);
    const events = r.do({ type: 'Attack', actorId: 'slayer', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.ok(evs(events, 'TriggerFired').some(t => /Assassin's Strike/.test(t.label)));
    assert.equal(evs(events, 'DamageApplied').reduce((n, d) => n + d.amount, 0), 3 + 4 + 20);
  });

  it('against a creature that is not helpless the extra damage is rolled', () => {
    const c = strike("Assassin's Strike (Hybrid)", HYBRID, 12);
    const r = runner(encounter({ combatants: [
      pc('slayer', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), c.def as PowerDef] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15).die(8, 3).die(10, 2, 5);
    const events = r.do({ type: 'Attack', actorId: 'slayer', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(evs(events, 'DamageApplied').reduce((n, d) => n + d.amount, 0), 3 + 4 + 2 + 5);
  });
});

// ── 7. Rogue Weapon Talent: "+1 bonus to weapon attack rolls with daggers" ─────────────────────────────────────────
describe('0.8.330 — Rogue Weapon Talent reads the dagger in hand', () => {
  const RWT = compileFeature({ id: 'rwt', name: 'Rogue Weapon Talent', kind: 'classFeature',
    text: 'When you wield a shuriken, your weapon damage die increases by one size. In addition, you gain a +1 bonus to weapon attack rolls with daggers.' },
  { level: 1, abilities, className: 'rogue' });
  const stamped = ridersToModifiers([
    { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent', w: 'any', requires: 'weapon', tags: ['dagger'] },
    { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent', w: 'weapon', requires: 'weapon' },
  ]);
  const rwtTerms = (weapon: typeof dagger, withStamp: boolean): number[] => {
    const r = runner(encounter({ combatants: [
      pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon, powers: [mba(8, '1d4+4', { id: 'pw-mba' })], modifiers: [...RWT.modifiers, ...(withStamp ? stamped : [])] } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    r.d20(15);
    const resolved = ev(r.do({ type: 'Attack', actorId: 'rogue', powerId: 'pw-mba', targetIds: ['orc'] }), 'AttackResolved');
    return (resolved.terms ?? []).filter(t => t.label === 'Rogue Weapon Talent').map(t => t.value);
  };

  it('no manual leaf and no note is left on the sheet', () => {
    assert.deepEqual(RWT.notAutomated, []);
    assert.ok(!RWT.modifiers.some(m => JSON.stringify(m.predicate).includes('manual')));
  });
  it('a dagger in hand: +1, counted once beside the builder\'s stamped rider', () => {
    assert.deepEqual(rwtTerms(dagger, false), [1]);
    assert.deepEqual(rwtTerms(dagger, true), [1]);
  });
  it('a short sword (a light blade, not a dagger): no +1 from the feature itself', () => {
    const shortSword = { name: 'Short Sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'], enhancement: 0 };
    assert.deepEqual(rwtTerms(shortSword as typeof dagger, false), []);
  });
});

// ── 8. Power Strike: the extra encounter uses of the "Improved Power Strike" features ──────────────────────────────
describe('0.8.330 — Power Strike takes one more use per "Improved Power Strike" feature on the sheet', () => {
  const IMPROVED = 'You gain one more use of power strike per encounter, but you can still use it only once per turn.';
  const powerStrike = (improved: number) => compileFeature({ id: 'ps', name: 'Power Strike', kind: 'classFeature', text: 'You gain the power strike power.' }, {
    level: 13, abilities, className: 'slayer',
    triggerRewrites: triggerRewritesFrom(Array.from({ length: improved }, (_, i) => ({ name: `Level ${[3, 11][i]} Improved Power Strike`, text: IMPROVED }))),
  });

  it('the improved feature\'s own line is automated (the rewrite), not a note', () => {
    const c = compileFeature({ id: 'ips', name: 'Level 3 Improved Power Strike', kind: 'classFeature', text: IMPROVED }, { level: 3, abilities, className: 'slayer' });
    assert.deepEqual(c.notAutomated, []);
    assert.equal(c.verdict, 'automated');
  });

  it('two improved features: three uses an encounter, once in any one turn; the Power Strike note is gone', () => {
    const c = powerStrike(2);
    const t = c.triggers.find(x => x.feature === 'powerStrike');
    assert.ok(t);
    assert.equal(t.filter?.usesPerEncounter, 3);
    assert.equal(t.filter?.oncePerEncounter, undefined);
    assert.equal(t.filter?.oncePerAnyTurn, true);
    assert.deepEqual(c.notAutomated, []);
    assert.ok(c.lines.some(l => /modified by Level 3 Improved Power Strike/.test(l.text)));
  });

  it('the engine: one improved feature — power strike lands on the first hit of two turns, and not on the third', () => {
    const t = powerStrike(1).triggers.find(x => x.feature === 'powerStrike')!;
    const r = runner(encounter({ combatants: [
      pc('slayer', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, level: 13, className: 'slayer', powers: [mba(20, '1d8+4', { id: 'pw-mba' })], triggers: [t] } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 900, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    const fired: number[] = [];
    for (let turn = 0; turn < 3; turn++) {
      r.d20(15);
      const events = r.do({ type: 'Attack', actorId: 'slayer', powerId: 'pw-mba', targetIds: ['orc'] });
      fired.push(evs(events, 'TriggerFired').filter(x => x.label === 'Power Strike').length);
      r.endTurn();
      r.untilTurn('slayer');
    }
    assert.deepEqual(fired, [1, 1, 0]);
  });
});

// ── 9. Channel Divinity: "You can use only one channel divinity power per encounter" ─────────────────────────────
describe('0.8.330 — the Channel Divinity field restates the shared pool the engine enforces', () => {
  // heroSetup's `withFeatureRiderLines` appends the card's "Channel Divinity" field to the Effect line (the sheet has a
  // feature of that name); the pool is what pass47-channel.test.ts pins.
  const mercy = (keywords: string[]) => compilePcPower({
    id: 'hm', name: "Healer's Mercy", usage: 'Encounter', actionType: 'Standard action', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
    keywords, className: 'Cleric', level: 1, target: 'Each bloodied ally in burst', attackLine: null, hitLine: null, missLine: null,
    effectLine: 'Each target can spend a healing surge. You are weakened until the end of your next turn. You can use only one channel divinity power per encounter',
  } as never, { level: 1, abilities } as never);

  it('on a Channel Divinity card: no note, and the card draws on the shared pool', () => {
    const c = mercy(['Channel Divinity', 'Divine', 'Healing']);
    assert.deepEqual(c.notAutomated, []);
    assert.equal(c.def.usage.kind === 'encounter' && c.def.usage.pool, 'channel divinity');
  });
  it('on a card outside the pool the sentence is not swallowed', () => {
    const c = mercy(['Divine', 'Healing']);
    assert.ok(c.notAutomated.some(n => /only one channel divinity power/i.test(n)));
  });
});

// ── 10. Unfettered Fury, Weapon of Defense (Fey Strike Weapon not reached) ─────────────────────────────────────────
describe('0.8.330 — Unfettered Fury: each half of the stance rides only the attacks it names', () => {
  const EFFECT = 'You assume the unfettered fury stance. Until the stance ends, you take a -2 penalty to attack rolls with weapon powers and gain a +4 power bonus to the damage rolls of basic attacks using a weapon.\rLevel 11: +6 power bonus.\rLevel 21: +8 power bonus.';
  const fury = (level: number) => compilePcPower({
    id: 'uf', name: 'Unfettered Fury', usage: 'At-Will', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal',
    keywords: ['Martial', 'Stance'], className: 'Fighter', level: 1, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: EFFECT,
  } as never, { level, abilities } as never);

  it('the -2 is scoped to weapon powers and the +4 to basic attacks using a weapon; no note', () => {
    const c = fury(5);
    assert.deepEqual(c.notAutomated, []);
    const mods = c.def.effect.filter(e => e.kind === 'modifier').map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.modifier.predicate] : null);
    assert.deepEqual(mods, [
      ['attack', -2, { kind: 'keyword', any: ['weapon'] }],
      ['damage', 4, { kind: 'and', all: [{ kind: 'basic' }, { kind: 'keyword', any: ['weapon'] }] }],
    ]);
  });

  it('from 11th level the card keeps its words with the tier\'s number (it compiled to a bare "+6 power bonus.")', () => {
    for (const [level, value] of [[11, 6], [21, 8]] as const) {
      const c = fury(level);
      assert.deepEqual(c.notAutomated, [], `level ${level}`);
      const dmg = c.def.effect.find(e => e.kind === 'modifier' && e.modifier.applies === 'damage');
      assert.ok(dmg && dmg.kind === 'modifier');
      assert.equal(dmg.modifier.value, value);
    }
  });

  it('a list of powers is not narrowed to their overlap (Light of the Crimson Sun stays a note)', () => {
    const r = parseEffectText('While within the zone, your allies gain a +2 power bonus to attack rolls with fire powers and radiant powers.', { who: 'self', keywords: [], sourceLabel: 'x' } as never);
    assert.ok(!JSON.stringify(r.effects).includes('"and"'));
  });

  it('the engine: a basic weapon attack in the stance takes -2 to hit and +4 damage; a non-basic implement power takes neither', () => {
    const zap = { id: 'zap', name: 'Mind Lash', action: 'standard', usage: { kind: 'atWill' }, keywords: ['implement'], kind: 'attack',
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'will', bonus: 10, kind: 'ranged', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }], miss: [], effect: [] } as unknown as PowerDef;
    // The orc stands beside the fighter for the swing and away from it for the ranged power (which would provoke).
    const table = (x = 3): Runner => {
      const r = runner(encounter({ combatants: [
        pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [fury(5).def as PowerDef, mba(10, '1d8+4', { id: 'pw-mba' }), zap] }),
        monster('orc', { pos: { x, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 500, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'fighter', powerId: 'uf' } as never);
      return r;
    };
    const a = table();
    a.d20(15).die(8, 3);
    const swing = a.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(ev(swing, 'AttackResolved').total, 15 + 10 - 2);
    assert.equal(ev(swing, 'DamageApplied').amount, 3 + 4 + 4);
    const b = table(6);
    b.d20(15).die(6, 3);
    const lash = b.do({ type: 'Attack', actorId: 'fighter', powerId: 'zap', targetIds: ['orc'] });
    assert.equal(ev(lash, 'AttackResolved').total, 15 + 10);
    assert.equal(ev(lash, 'DamageApplied').amount, 3);
  });
});

describe('0.8.330 — Weapon of Defense: "You take only half of the damage."', () => {
  const wod = compileItem({ id: 'wod', name: 'Weapon of Defense +1', level: 4, fields: {
    Power: 'Utility Power (Daily): Immediate Interrupt. Trigger: You take damage from a melee attack that hits you. Effect: You take only half of the damage.',
    Property: 'You gain resist 1 to all damage while you are holding the weapon.', Enhancement: '+1 attack rolls and damage rolls', Critical: '+1d6 damage', 'Magic Item Type': 'Weapon',
  } }, { level: 4, abilities });

  // 0.8.331: the held-weapon resist is read now (`StandingResist.whileHolding`) — this row's last line moved by design.
  it('the power halves the triggering hit (no note); the held-weapon resist is read (0.8.331, was a note)', () => {
    const p = wod.powers[0];
    assert.deepEqual(p.notAutomated, []);
    assert.equal(p.def.trigger?.when, 'hit');
    assert.equal(p.def.trigger?.actionCost, 'immediateInterrupt');
    assert.deepEqual(p.def.trigger?.then.effects, [{ kind: 'reduceDamage', half: true }]);
    assert.ok(!wod.notAutomated.some(n => /holding the weapon/.test(n)));
    assert.ok(wod.property?.resist.some(r => r.type === 'all' && !!r.whileHolding));
  });

  it('the engine: a melee hit for 11 lands as 5', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), { ...wod.powers[0].def, id: 'wod-power' } as PowerDef] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20 }),
    ] }));
    r.start();
    r.d20(15).die(8, 8);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.ok(evs(events, 'TriggerFired').some(t => /Weapon of Defense/.test(t.label)));
    assert.equal(ev(events, 'DamageApplied').amount, 5);
  });

  it('an interrupt on "you take damage" carries no "not offered" note: it is answered before the damage lands (lane pn-damage-interrupts)', () => {
    const c = compilePcPower({ id: 'dsa', name: 'Death Shroud Aspect', usage: 'Encounter', actionType: 'Immediate Interrupt', attackType: 'Personal', rangeLine: 'Personal',
      keywords: ['Arcane'], className: 'Warlock', level: 16, target: null, attackLine: null, hitLine: null, missLine: null,
      effectLine: 'You take only half the damage.', triggerLine: 'You take damage from an attack' } as never, { level: 16, abilities } as never);
    assert.equal(c.def.trigger?.when, 'takesDamage');
    assert.deepEqual(c.notAutomated, []);
    // The engine half is pinned in fix-0.8.330-damage-interrupts.test.ts (the hit window, the inline answer).
  });
});

describe('0.8.330 — a "Level N: +X <kind> bonus" tier swaps the number, the line keeps its words', () => {
  it('one bonus (Battle Wrath), a bonus named with its object (Bladesong), two equal bonuses (Pay Attention), two different ones (Kes\'trekel)', () => {
    assert.equal(applyLevelScaling('Until the stance ends, you gain a +2 power bonus to the damage rolls of basic attacks using a weapon.\rLevel 11: +3 power bonus.\rLevel 21: +4 power bonus.', 21),
      'Until the stance ends, you gain a +4 power bonus to the damage rolls of basic attacks using a weapon.');
    assert.equal(applyLevelScaling('Until the end of your next turn, you gain a +2 power bonus to attack rolls and all defenses, and a +5 power bonus to damage rolls.\rLevel 17: +10 power bonus to damage rolls.', 17),
      'Until the end of your next turn, you gain a +2 power bonus to attack rolls and all defenses, and a +10 power bonus to damage rolls.');
    assert.equal(applyLevelScaling('Each target gains a +2 power bonus to his or her initiative check, and a +2 power bonus to all defenses during the first round of combat.\rLevel 11: +4 power bonus.', 11),
      'Each target gains a +4 power bonus to his or her initiative check, and a +4 power bonus to all defenses during the first round of combat.');
    assert.equal(applyLevelScaling('You gain a +2 bonus to Intimidate checks and Perception checks. You gain a +1 bonus to damage rolls against bloodied creatures.\rLevel 11: +2 bonus.\rLevel 21: +4 bonus.', 21),
      'You gain a +2 bonus to Intimidate checks and Perception checks. You gain a +4 bonus to damage rolls against bloodied creatures.');
  });
});
