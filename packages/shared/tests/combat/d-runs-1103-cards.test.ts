/**
 * 0.8.348 D-RUNS — the cards the three reporters' runs showed (prod text read Nov 3).
 *
 * Run: node --import tsx --test tests/combat/d-runs-1103-cards.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { encounter, evs, monster, pc, runner } from './harness.js';

/** An item Property sentence through the feature compiler (the seat reads item properties that way). */
const compileItemProperty = (text: string) => compileFeature({ id: 'cloak', name: 'Cloak of Displacement +2', kind: 'itemProperty', text, hasBuilderRules: false }, { level: 11, abilities: { str: 23, con: 16, dex: 15, int: 16, wis: 13, cha: 22 }, className: 'hybrid' });

const AB = { str: 23, con: 16, dex: 15, int: 16, wis: 13, cha: 22 };
function card(input: Partial<PcPowerInput> & { name: string }, level = 11) {
  return compilePcPower({
    id: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: [], className: null,
    target: 'One creature', attackLine: null, hitLine: null, missLine: null, effectLine: null,
    specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    ...input,
  }, { level, abilities: AB, weaponDieExpr: '1d8' });
}

// ── Instant Planning (Warlord Utility 10; WaAyQCMNDjHQzH3krCr7 #2) ─────────────────────────────────────
const INSTANT_PLANNING = {
  name: 'Instant Planning', className: 'Warlord', keywords: ['Martial'], usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'You and each ally in burst',
  effectLine: 'Until the end of your next turn, every target gains your choice of a power bonus to attack rolls equal to your Charisma modifier, a power bonus to speed equal to your Charisma modifier, or a power bonus to all defenses equal to your Intelligence modifier.',
};

describe('Instant Planning: "every target gains your choice of A, B, or C" is one pick for the whole burst', () => {
  it('compiles to a choose of three branches, each landing on every target, numbers from the sheet', () => {
    const c = card(INSTANT_PLANNING);
    assert.deepEqual(c.notAutomated, []);
    const ch = c.def.effect.find(e => e.kind === 'choose');
    assert.ok(ch && ch.kind === 'choose' && ch.options?.length === 3, JSON.stringify(c.def.effect));
    assert.deepEqual(ch.options!.map(o => o.label), ['a +6 power bonus to attack rolls', 'a +6 power bonus to speed', 'a +3 power bonus to all defenses']);
    assert.ok(ch.options!.every(o => o.then.every(e => (e as { who?: string }).who === 'eachTarget')));
  });

  it('in play: the seat picks once; the hero and the ally in the burst both carry the +6 to attack rolls', () => {
    const ip = card(INSTANT_PLANNING).def;
    const r = runner(encounter({
      combatants: [
        pc('hero', { level: 11, controller: 'player:u1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [ip] }),
        pc('ally', { level: 11, controller: 'player:u2', pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
        monster('orc', { level: 11, pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: ip.id, targetIds: ['hero', 'ally'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'hero');
    assert.ok(d, `one window for the hero: ${JSON.stringify(r.state.pendingDecisions.map(x => x.kind))}`);
    assert.equal(r.state.pendingDecisions.filter(x => x.kind === 'chooseEffect').length, 1);
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d!.id, option: '0' });
    for (const id of ['hero', 'ally']) {
      const has = r.at(id).conditions.some(c => c.kind === 'attackBonus' && (c.data as { value?: number } | undefined)?.value === 6 && c.sourceId === 'hero');
      assert.ok(has, `${id}: ${JSON.stringify(r.at(id).conditions)}`);
    }
  });
});

// ── Superior Reflexes, Dark Menace (Hybrid), Cloak of Displacement (WaAyQCMNDjHQzH3krCr7 #5) ─────────────
const feature = (name: string, text: string, kind: 'feat' | 'classFeature' = 'classFeature') =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules: false }, { level: 11, abilities: AB, className: 'hybrid' });

describe('the situational bonuses the Malrik Voss run did not apply', () => {
  it('Superior Reflexes: the first-turn combat advantage is a feature flag, the Reflex bonus stays the builder\'s number', () => {
    const c = feature('Superior Reflexes', 'You gain a +3 feat bonus to Reflex. You also gain combat advantage against all enemies during your first turn in an encounter.', 'feat');
    assert.ok(c.features.includes('firstTurnAdvantage'), JSON.stringify(c.features));
    assert.ok(c.lines.every(l => l.verdict === 'automated'), JSON.stringify(c.lines));
  });

  it('Superior Reflexes in play: combat advantage on the owner\'s first turn only', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, features: ['firstTurnAdvantage'] }),
      monster('orc', { level: 11, pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(10);
    const first = evs(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved')[0];
    assert.equal(first.ca, true, 'first turn');
    r.endTurn(); r.untilTurn('hero');
    r.d20(10);
    const second = evs(r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }), 'AttackResolved')[0];
    assert.equal(second.ca, false, 'second turn');
  });

  it('Dark Menace (Hybrid): "whenever you make a paladin … weapon attack against an enemy granting combat advantage" is a hit trigger for Cha extra damage', () => {
    const c = feature('Dark Menace (Hybrid)', 'Whenever you make a paladin class or paragaon path weapon attack against an enemy granting combat advantage to you, that enemy takes extra damage equal to your Charisma modifier.');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const t = c.triggers[0];
    assert.equal(t.when, 'hit');
    // 0.8.351 (O-LEADERS): "or paragon path" rides as the path's class word, bound by the hero setup to the character's own
    // path powers (tests/unit/o-leaders-1105-uses.test.ts).
    assert.deepEqual(t.filter, { requiresCA: true, powerClass: ['paladin', '$paragonpath'], weaponOnly: true });
    assert.deepEqual(t.then.effects?.[0], { kind: 'damage', damage: { ability: 'cha', type: [], auto: true, extra: true }, who: 'triggering' });
  });

  it('Cloak of Displacement: +2 item bonus to AC and Reflex from the start of each encounter until an attack against either hits', () => {
    const c = compileItemProperty('At the start of each encounter, you gain a +2 item bonus to AC and Reflex until an attack against either of those defenses hits you.');
    assert.deepEqual(c.notAutomated, []);
    const t = c.triggers.find(x => x.when === 'startOfEncounter');
    assert.ok(t, JSON.stringify(c.triggers));
    assert.deepEqual(t!.then.effects?.[0], { kind: 'defenseBonus', value: 2, which: ['ac', 'ref'], duration: { kind: 'untilTrigger', trigger: { when: 'hit', who: 'enemy', filter: { vs: ['ac', 'ref'] } }, anchor: 'owner' }, who: 'self', bonusType: 'item' });
    // The interrupt's reroll is read; the teleport after a miss stays a note.
    const p = parseEffectText('The triggering attacker must reroll the attack roll and use the second result. If the attack misses you, you can teleport 1 square.');
    assert.deepEqual(p.effects, [{ kind: 'rerollAttack' }]);
    assert.deepEqual(p.notAutomated, ['If the attack misses you, you can teleport 1 square']);
  });

  it('Cloak of Displacement in play: the first attack against AC meets +2, a hit against AC ends it', () => {
    const t = compileItemProperty('At the start of each encounter, you gain a +2 item bonus to AC and Reflex until an attack against either of those defenses hits you.').triggers;
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, triggers: t, defenses: { ac: 28, fort: 24, ref: 26, will: 26 } }),
      monster('orc', { level: 11, pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(19);
    const a = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] }), 'AttackResolved')[0];
    assert.equal(a.defenseValue, 30, 'the cloak\'s +2 on the first attack');
    assert.equal(a.outcome, 'hit');
    r.endTurn(); r.untilTurn('orc');
    r.d20(5);
    const b = evs(r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] }), 'AttackResolved')[0];
    assert.equal(b.defenseValue, 28, 'ended by the hit');
  });
});

// ── a user's avenger (R4akWkDUfminJdEed57C, iVg9UzWNZlzKN0uEwGWS) ───────────────────────────────────────────────
describe('Yuuki Houshiro: Power of Skill, Painful Oath', () => {
  const POWER_OF_SKILL = compileFeature({ id: 'pos', name: 'Power of Skill', kind: 'feat', hasBuilderRules: true,
    text: 'You gain a +1 feat bonus to trained skill checks. You can use any power you have that is associated with this feat as a basic attack.',
    associatedPowers: ['Divine Bolts', 'Overwhelming Strike', 'Righteous Brand', 'Valiant Strike'] }, { level: 14, abilities: AB, className: 'hybrid' });
  const OVERWHELMING = card({ name: 'Overwhelming Strike', className: 'Avenger', keywords: ['Divine', 'Weapon'], usage: 'At-Will', attackLine: 'Wisdom vs. AC', targetDefense: 'AC',
    computedAttackBonus: 18, computedDamageExpression: '1d12+6', hitLine: '1[W] + Wisdom modifier damage. You shift 1 square and slide the target 1 square into the space you occupied.' }, 14).def;

  it('"use any power associated with this feat as a basic attack" stands its cards in for a basic attack on every occasion', () => {
    assert.deepEqual(POWER_OF_SKILL.basicStandIns, [{ source: 'Power of Skill', when: 'any', kind: 'melee', powers: ['Divine Bolts', 'Overwhelming Strike', 'Righteous Brand', 'Valiant Strike'] }]);
    assert.ok(POWER_OF_SKILL.lines.some(l => l.verdict === 'automated' && l.via === 'grammar' && /Overwhelming Strike/.test(l.note ?? '')));
  });

  it('a charge may end in Overwhelming Strike', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { level: 14, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, speed: 6, powers: [OVERWHELMING], basicStandIns: POWER_OF_SKILL.basicStandIns }),
      monster('giant', { level: 14, pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    const path = [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 2 }];
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'giant', path, powerId: OVERWHELMING.id });
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    r.d20(15);
    const ev = r.do({ type: 'Charge', actorId: 'hero', targetId: 'giant', path, powerId: OVERWHELMING.id });
    assert.equal(evs(ev, 'AttackDeclared')[0]?.powerName, 'Overwhelming Strike');
  });

  it('Painful Oath: "the first time you hit your oath of enmity target each turn" — a hit trigger on the oath target, once per turn', () => {
    const c = compileFeature({ id: 'po', name: 'Painful Oath', kind: 'feat', hasBuilderRules: false,
      text: 'The first time you hit your oath of enmity target each turn, you deal extra radiant and necrotic damage equal to your Wisdom modifier.' }, { level: 14, abilities: AB, className: 'hybrid' });
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers[0].filter, { designated: 'oath', oncePerAnyTurn: true });
    assert.deepEqual(c.triggers[0].then.effects?.[0], { kind: 'damage', damage: { ability: 'wis', type: ['radiant', 'necrotic'], auto: true, extra: true }, who: 'target' });
  });
});

describe('Ardent Action (iVg9UzWNZlzKN0uEwGWS): spending an action point does not walk the hero', () => {
  const ardent = (text: string) => compileFeature({ id: 'aa', name: 'Ardent Action', kind: 'pathFeature', hasBuilderRules: false, text }, { level: 14, abilities: { ...AB, dex: 14 }, className: 'hybrid' }).triggers;
  const run = (triggers: ReturnType<typeof ardent>) => {
    const r = runner(encounter({
      combatants: [
        pc('hero', { level: 14, controller: 'player:u1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, triggers, actionPoints: 1 }),
        monster('orc', { level: 14, pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    return r;
  };

  it('the printed text (with the compendium\'s "exxtra" typo): the shift is the seat\'s window, the hero has not moved', () => {
    const r = run(ardent('When you spend an action point to take an extra action, you can also make a saving throw or shift a number of squares equal to your Dexterity modifier before or after the exxtra action.'));
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 2, elev: 0 });
    const d = r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'moveDestination', JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
  });

  it('the corrected text: save, shift or neither is the seat\'s pick', () => {
    const r = run(ardent('When you spend an action point to take an extra action, you can also make a saving throw or shift a number of squares equal to your Dexterity modifier before or after the extra action.'));
    assert.deepEqual(r.at('hero').pos, { x: 2, y: 2, elev: 0 });
    const d = r.state.pendingDecisions.find(x => x.forId === 'hero');
    assert.ok(d && d.kind === 'chooseEffect', JSON.stringify(r.state.pendingDecisions.map(x => x.kind)));
    assert.deepEqual((d as { options: Array<{ label: string }> }).options.map(o => o.label), ['make a saving throw', 'shift 2 squares before or after the extra action', 'neither']);
  });
});

// ── Self-target heals (the maintainer's decision, Nov 3 — FwVcpWYaKnjUFIL5rHWn; iVg9UzWNZlzKN0uEwGWS) ────────
describe('"One creature" heals include their user', () => {
  const base = { usage: 'At-Will', actionType: 'Minor Action', attackType: 'Melee touch', rangeLine: 'Melee touch', keywords: ['Divine', 'Healing'], className: 'Paladin', attackLine: null, targetDefense: null } as const;
  const LAY_ON_HANDS = card({ ...base, name: 'Lay on Hands', target: 'One creature',
    effectLine: 'You spend a healing surge but regain no hit points. Instead, the target regains hit points as if it had spent a healing surge. You must have at least one healing surge remaining to use this power.',
    specialLine: 'You can use this power a number of times per day equal to your Wisdom modifier (minimum 1), but only once per round.' }, 1).def;

  it('Lay on Hands on the paladin herself: one surge spent, her surge value regained', () => {
    const r = runner(encounter({ combatants: [
      pc('athena', { level: 1, controller: 'player:u1', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 30, surges: 11, surgeValue: 7, powers: [LAY_ON_HANDS] }),
      monster('bandit', { pos: { x: 8, y: 8, elev: 0 } }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.state.combatants.athena.hp = 10;
    const leg = r.check({ type: 'UsePower', actorId: 'athena', powerId: LAY_ON_HANDS.id, targetIds: ['athena'] });
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    r.do({ type: 'UsePower', actorId: 'athena', powerId: LAY_ON_HANDS.id, targetIds: ['athena'] });
    assert.equal(r.at('athena').hp, 17);
    assert.equal(r.at('athena').surges, 10);
  });

  it('an attack on "one creature" still never names its user', () => {
    const slam = card({ name: 'Bash', usage: 'At-Will', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 6, computedDamageExpression: '1d8+3', hitLine: '1[W] + Strength modifier damage.' }, 1).def;
    const r = runner(encounter({ combatants: [pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [slam] }), monster('orc', { pos: { x: 8, y: 8, elev: 0 } })] }));
    r.start();
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: slam.id, targetIds: ['hero'] });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' '), /cannot attack itself/);
  });
});
