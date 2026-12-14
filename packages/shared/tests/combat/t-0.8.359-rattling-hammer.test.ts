/**
 * 0.8.359 — (tracker L5OJ49qVyExG7gEQensG, "Moose", hybrid druid | fighter 25, two throwing hammers that are
 * also the implement, trained in Intimidate): "doesn't look like a couple feats are being applied — Hammer Shock should
 * give rattling to Grasping Claws when attacking with the crusader's hammer. Overwhelming Impact should make it a daze
 * instead of a slow."
 *
 * Three things were missing, and only the last two were the feats':
 *
 *  1. The RATTLING keyword did nothing (keywordRules.ts). 46 printed powers and Rattling Exploit's pick.
 *  2. Hammer Shock's and Overwhelming Impact's heads name the hammer first ("whenever you use a hammer to …") — not read.
 *  3. A card that "can be used as a melee basic attack" (Grasping Claws) was not one to a rule that names one.
 *
 * Every card and feat below is its printed text, compiled.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-0.8.359-rattling-hammer.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, dagger, encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { basicKindOf, isRattlingKeywordBody, RATTLING_EFFECT } from '../../src/combat/keywordRules.js';
import type { PowerDef, TriggerDef, WeaponInfo } from '../../src/combat/index.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { addCondition } from '../../src/combat/engine/effects.js';

const AB = { str: 16, con: 14, dex: 20, int: 10, wis: 22, cha: 12 };
const HAMMER: WeaponInfo = { name: 'Throwing hammer', dieExpr: '1d6', groups: ['hammer'], properties: ['off-hand', 'heavy thrown'], ranged: { normal: 5, long: 10 }, enhancement: 0 };
const HAMMER_IMPLEMENT: WeaponInfo = { name: 'Throwing hammer', dieExpr: '', groups: ['hammer'], properties: [], enhancement: 0 };
const TOTEM: WeaponInfo = { name: 'Totem', dieExpr: '', groups: [], properties: [], enhancement: 0 };

function card(name: string, fields: Record<string, string>, over: Partial<PcPowerInput> = {}): PcPowerInput {
  const pick = (...ns: string[]): string | null => { for (const n of ns) { const v = fields[n]; if (typeof v === 'string' && v.trim()) return v; } return null; };
  const attackLine = pick('Attack');
  return {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, usage: 'At-Will', usageRaw: 'At-Will',
    actionType: 'Standard action', attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Martial', 'Weapon'],
    className: 'Rogue', level: 1, target: pick('Target'), attackLine,
    hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'), triggerLine: null,
    specialLine: pick('Special'), requirementLine: pick('Requirement'), sustainLine: null,
    computedAttackBonus: attackLine ? 12 : null, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
    ...over,
  };
}
const compile = (p: PcPowerInput): PowerDef => compilePcPower(p, { level: 11, abilities: AB, weaponDieExpr: '1d6' }).def;

// The printed cards (compendium).
const DISHEARTENING = compile(card('Disheartening Strike', { Target: 'One creature', Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage. Increase damage to 2[W] + Dexterity modifier at 21st level.' },
  { keywords: ['Martial', 'Rattling', 'Weapon'] }));
const HOUNDING = compile(card('Hounding Assault', { Target: 'One creature', Attack: 'Dexterity vs. AC', Hit: '2[W] + Dexterity modifier damage.', Miss: 'Half damage.' },
  { keywords: ['Martial', 'Rattling', 'Weapon'], usage: 'Daily', usageRaw: 'Daily' }));
const PLAIN = compile(card('Piercing Strike', { Target: 'One creature', Attack: 'Dexterity vs. Reflex', Hit: '1[W] + Dexterity modifier damage.' }, { targetDefense: 'Reflex' }));
const CLAWS = compile(card('Grasping Claws', { Target: 'One creature', Attack: 'Wisdom vs. Reflex', Hit: '1d8 + Wisdom modifier damage, and the target is slowed until the end of your next turn. Level 21: 2d8 + Wisdom modifier damage.', Special: 'This power can be used as a melee basic attack.' },
  { keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid', attackType: 'Melee touch', rangeLine: 'Melee touch', targetDefense: 'Reflex' }));

const feat = (name: string, text: string): TriggerDef[] =>
  compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false, level: null } as never, { level: 25, abilities: AB, className: 'fighter' } as never).triggers as TriggerDef[];
const HAMMER_SHOCK = () => feat('Hammer Shock', 'Whenever you use a hammer to make a melee basic attack, the attack gains the rattling keyword.');
const OVERWHELMING = () => feat('Overwhelming Impact', 'Whenever you use a hammer to hit an enemy with a melee attack, and that attack would slow the enemy, you can instead daze the enemy for the same duration.');

interface Table { trained?: boolean; powers: PowerDef[]; triggers?: TriggerDef[]; weapon?: WeaponInfo; implement?: WeaponInfo; immune?: string[]; beast?: boolean }
function table(t: Table): Runner {
  const r = runner(encounter({
    battlefield: arena(12, 10),
    combatants: [
      pc('hero', { name: 'Moose', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB,
        powers: [mba(30, '1d6+5', { id: 'pw-mba' }), ...t.powers], weapon: t.weapon ?? dagger, ...(t.implement ? { implement: t.implement, implementResolved: true } : {}),
        trainedSkills: t.trained === false ? ['Stealth'] : ['Intimidate', 'Stealth'], triggers: (t.triggers ?? []) as never }),
      monster('orc', { name: 'Orc', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400, ...(t.immune ? { passives: { immune: t.immune } as never } : {}) }),
    ],
  }));
  r.start();
  assert.equal(r.turn(), 'hero');
  // Grasping Claws is a beast form card: the druid is in the form (Wild Shape, before the fight).
  if (t.beast) { const ctx = new Ctx(r.state, () => 1, () => {}); addCondition(ctx, ctx.c('hero'), 'stance', 'permanent', { sourceId: 'hero', sourceLabel: 'beast', data: { form: 'form', beastForm: true } as never }); }
  return r;
}
const use = (r: Runner, powerId: string, d20 = 15) => { r.d20(d20); return r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: ['orc'] }); };
const penalty = (r: Runner): number[] => r.at('orc').conditions.filter(c => c.kind === 'attackPenalty').map(c => Number(c.data?.value));
const has = (r: Runner, kind: string): boolean => r.at('orc').conditions.some(c => c.kind === kind);

describe('0.8.359 — the rattling keyword, as compiled', () => {
  it('a rattling power lays the keyword\'s penalty behind its damage', () => {
    assert.deepEqual(DISHEARTENING.hit.at(-1), { ...RATTLING_EFFECT });
    assert.equal(DISHEARTENING.miss.some(e => e.kind === 'attackPenalty'), false, 'a plain miss deals no damage: nothing');
  });
  it('"Miss: Half damage" deals damage, so the miss rattles too', () => {
    assert.deepEqual(HOUNDING.hit.at(-1), { ...RATTLING_EFFECT });
    assert.deepEqual(HOUNDING.miss.filter(e => e.kind === 'attackPenalty'), [{ ...RATTLING_EFFECT }]);
  });
  it('a power without the keyword is what it was', () => {
    assert.equal(PLAIN.hit.some(e => e.kind === 'attackPenalty'), false);
  });
});

describe('0.8.359 — the rattling keyword, in play', () => {
  it('trained in Intimidate: the target takes -2 to attack rolls until the end of the hero\'s next turn', () => {
    const r = table({ powers: [DISHEARTENING] });
    use(r, DISHEARTENING.id);
    assert.deepEqual(penalty(r), [-2]);
    const inst = r.at('orc').conditions.find(c => c.kind === 'attackPenalty')!;
    assert.deepEqual(inst.duration, { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' });
  });
  it('not trained in Intimidate: the keyword gives nothing, and nothing is said', () => {
    const r = table({ powers: [DISHEARTENING], trained: false });
    const events = use(r, DISHEARTENING.id);
    assert.deepEqual(penalty(r), []);
    assert.equal(evs(events, 'Note').some(n => /penalty|rattl/i.test(n.text)), false);
  });
  it('a creature immune to fear is not subject to it, and the log says why', () => {
    const r = table({ powers: [DISHEARTENING], immune: ['fear'] });
    const events = use(r, DISHEARTENING.id);
    assert.deepEqual(penalty(r), []);
    assert.ok(evs(events, 'Note').some(n => /Orc is immune to fear and takes no penalty to its attack rolls/.test(n.text)));
  });
  it('a miss rattles nobody; a half-damage miss does', () => {
    const a = table({ powers: [DISHEARTENING] });
    use(a, DISHEARTENING.id, 1);
    assert.deepEqual(penalty(a), []);
    const b = table({ powers: [HOUNDING] });
    use(b, HOUNDING.id, 1);
    assert.deepEqual(penalty(b), [-2]);
  });
});

describe('0.8.359 — "whenever you use a hammer to …", as read', () => {
  const read = (h: string) => parseTriggerText(h, 'you');
  it('to make a melee basic attack', () => {
    assert.deepEqual(read('Whenever you use a hammer to make a melee basic attack'), { when: 'attackMade', who: 'self', filter: { basic: 'melee', weaponGroups: ['hammer'] } });
  });
  it('to hit an enemy with a melee attack', () => {
    assert.deepEqual(read('Whenever you use a hammer to hit an enemy with a melee attack'), { when: 'hit', who: 'self', filter: { attackKind: ['melee'], weaponGroups: ['hammer'] } });
  });
  it('…and that attack would slow the enemy: the condition the hit would lay', () => {
    assert.deepEqual(read('Whenever you use a hammer to hit an enemy with a melee attack, and that attack would slow the enemy'),
      { when: 'conditionApplied', who: 'enemy', filter: { attackKind: ['melee'], condition: ['slowed'], causedByMe: true, fromAttack: true, weaponGroups: ['hammer'] } });
  });
  it('what is not a weapon, or says more, is left to the grammar as it stood', () => {
    assert.equal(read('Whenever you use a knowledge skill to make a monster knowledge check'), null);
    assert.equal(read('Whenever you use a bow or a crossbow to make a ranged basic attack against AC'), null);
  });
  it('the trailing spelling is what it was (held to weapon powers)', () => {
    assert.deepEqual(read('Whenever you hit an enemy with a melee basic attack using a hammer'), { when: 'hit', who: 'self', filter: { basic: 'melee', weaponGroups: ['hammer'], weaponOnly: true } });
  });
  it('the keyword body', () => {
    assert.equal(isRattlingKeywordBody('the attack gains the rattling keyword.'), true);
    assert.equal(isRattlingKeywordBody('the attack power you use is considered to have the Rattling keyword'), true);
    assert.equal(isRattlingKeywordBody('the attack gains the rattling keyword and deals 2 extra damage'), false);
  });
});

describe('0.8.359 — the two feats, as compiled', () => {
  it('Hammer Shock: on a hit with a melee basic attack made with a hammer, the rattling rule', () => {
    const ts = HAMMER_SHOCK();
    assert.equal(ts.length, 1);
    assert.equal(ts[0].when, 'hit');
    assert.deepEqual(ts[0].filter, { basic: 'melee', weaponGroups: ['hammer'] });
    assert.deepEqual(ts[0].then.effects, [{ ...RATTLING_EFFECT }]);
    assert.equal(ts[0].auto, true);
  });
  it('Overwhelming Impact: dazed in place of slowed', () => {
    const ts = OVERWHELMING();
    assert.equal(ts.length, 1);
    assert.equal(ts[0].when, 'conditionApplied');
    assert.deepEqual(ts[0].then.effects, [{ kind: 'swapCondition', to: 'dazed' }]);
  });
});

describe('0.8.359 — a card that "can be used as a melee basic attack" is one', () => {
  it('Grasping Claws', () => {
    assert.deepEqual(CLAWS.basicSubstitute, { kind: 'melee', when: 'any' });
    assert.equal(basicKindOf(CLAWS), 'melee');
    assert.equal(basicKindOf(mba(5)), 'melee');
    assert.equal(basicKindOf(PLAIN), null);
    assert.equal(basicKindOf({ basicSubstitute: { kind: 'melee', when: 'charge' } }), null, 'a charge-only stand-in is not a basic attack');
  });
});

describe('0.8.359 — Moose: Grasping Claws through the hammer', () => {
  it('without the feats: slowed, no penalty (the card as printed)', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT });
    use(r, CLAWS.id);
    assert.equal(has(r, 'slowed'), true);
    assert.equal(has(r, 'dazed'), false);
    assert.deepEqual(penalty(r), []);
  });
  it('Hammer Shock: the hit rattles the target', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT, triggers: HAMMER_SHOCK() });
    use(r, CLAWS.id);
    assert.deepEqual(penalty(r), [-2]);
    assert.equal(has(r, 'slowed'), true, 'and it is slowed, as printed');
  });
  it('Hammer Shock, the printed melee basic attack with the hammer', () => {
    const r = table({ powers: [], weapon: HAMMER, triggers: HAMMER_SHOCK() });
    use(r, 'pw-mba');
    assert.deepEqual(penalty(r), [-2]);
  });
  it('Hammer Shock needs the hammer: through a totem, or with a dagger, nothing', () => {
    const a = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: TOTEM, triggers: HAMMER_SHOCK() });
    use(a, CLAWS.id);
    assert.deepEqual(penalty(a), []);
    const b = table({ powers: [], weapon: dagger, triggers: HAMMER_SHOCK() });
    use(b, 'pw-mba');
    assert.deepEqual(penalty(b), []);
  });
  it('Hammer Shock is about basic attacks: a rogue power with the hammer does not rattle by it', () => {
    const r = table({ powers: [PLAIN], weapon: HAMMER, triggers: HAMMER_SHOCK() });
    use(r, PLAIN.id);
    assert.deepEqual(penalty(r), []);
  });
  it('Hammer Shock, not trained in Intimidate: the keyword gives nothing', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT, triggers: HAMMER_SHOCK(), trained: false });
    use(r, CLAWS.id);
    assert.deepEqual(penalty(r), []);
  });
  it('Overwhelming Impact: dazed until the end of the hero\'s next turn, not slowed — and the log says so', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT, triggers: OVERWHELMING() });
    const events = use(r, CLAWS.id);
    assert.equal(has(r, 'dazed'), true);
    assert.equal(has(r, 'slowed'), false);
    const dazed = r.at('orc').conditions.find(c => c.kind === 'dazed')!;
    assert.deepEqual(dazed.duration, { kind: 'untilEndOfOwnerNextTurn', ownerId: 'hero' }, 'the clock the slow was printed with');
    assert.ok(evs(events, 'Note').some(n => /Overwhelming Impact: Orc is dazed instead of slowed, for the same duration/.test(n.text)));
  });
  it('Overwhelming Impact needs the hammer', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: TOTEM, triggers: OVERWHELMING() });
    use(r, CLAWS.id);
    assert.equal(has(r, 'slowed'), true);
    assert.equal(has(r, 'dazed'), false);
  });
  it('both feats, as Moose has them: dazed and rattled', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT, triggers: [...HAMMER_SHOCK(), ...OVERWHELMING()] });
    use(r, CLAWS.id);
    assert.equal(has(r, 'dazed'), true);
    assert.equal(has(r, 'slowed'), false);
    assert.deepEqual(penalty(r), [-2]);
  });
  it('a miss lays neither', () => {
    const r = table({ beast: true, powers: [CLAWS], weapon: HAMMER, implement: HAMMER_IMPLEMENT, triggers: [...HAMMER_SHOCK(), ...OVERWHELMING()] });
    use(r, CLAWS.id, 1);
    assert.equal(has(r, 'dazed'), false);
    assert.equal(has(r, 'slowed'), false);
    assert.deepEqual(penalty(r), []);
  });
});

describe('0.8.359 — the features beside the keyword, as read and compiled', () => {
  const read = (h: string) => parseTriggerText(h, 'you');
  it('"…and have combat advantage against the target": the hit\'s own combat advantage', () => {
    assert.deepEqual(read('When you hit with a rattling attack and have combat advantage against the target'),
      { when: 'hit', who: 'self', filter: { keyword: ['rattling'], requiresCA: true } });
    assert.deepEqual(read('When you hit with a rattling attack'), { when: 'hit', who: 'self', filter: { keyword: ['rattling'] } }, 'the head it rides is what it was');
  });
  it('"a power that has the Rattling keyword"', () => {
    assert.deepEqual(read('Whenever you make an attack with a power that has the Rattling keyword'), { when: 'attackMade', who: 'self', filter: { keyword: ['rattling'] } });
    assert.deepEqual(read('When you use a power that has the Rattling keyword and reduce the target to 0 hit points'),
      { when: 'selfKills', who: 'self', filter: { keyword: ['rattling'], fromAttack: true } });
  });
  it('Vicious Courage: temporary hit points on a rattling hit made with combat advantage', () => {
    const ts = feat('Vicious Courage', 'When you hit with a rattling attack and have combat advantage against the target, you gain temporary hit points equal to your Charisma modifier.');
    assert.equal(ts.length, 1);
    assert.deepEqual(ts[0].filter, { keyword: ['rattling'], requiresCA: true });
    assert.deepEqual(ts[0].then.effects, [{ kind: 'heal', tempHp: 1, who: 'self' }]);
  });
  it('Fearmonger: the rule on a miss as well', () => {
    const ts = feat('Fearmonger', 'Whenever you make an attack with a power that has the Rattling keyword, the target still suffers the Rattling effect even if your attack misses.');
    assert.equal(ts.length, 1);
    assert.equal(ts[0].when, 'missed');
    assert.deepEqual(ts[0].filter, { keyword: ['rattling'] });
    assert.deepEqual(ts[0].then.effects, [{ ...RATTLING_EFFECT }]);
  });
  it('Rattling Action: the rule on the hit of the attack an action point bought', () => {
    const ts = feat('Rattling Action', 'Whenever you spend an action point to make an extra attack, the attack power you use is considered to have the Rattling keyword.');
    assert.equal(ts.length, 1);
    assert.equal(ts[0].when, 'hit');
    assert.deepEqual(ts[0].filter, { apAttack: true });
    assert.deepEqual(ts[0].then.effects, [{ ...RATTLING_EFFECT }]);
  });
});

describe('0.8.359 — the features beside the keyword, in play', () => {
  const FEARMONGER = () => feat('Fearmonger', 'Whenever you make an attack with a power that has the Rattling keyword, the target still suffers the Rattling effect even if your attack misses.');
  it('Fearmonger: a rattling power that misses still rattles; a plain power that misses does not', () => {
    const a = table({ powers: [DISHEARTENING], triggers: FEARMONGER() });
    use(a, DISHEARTENING.id, 1);
    assert.deepEqual(penalty(a), [-2]);
    const b = table({ powers: [PLAIN], triggers: FEARMONGER() });
    use(b, PLAIN.id, 1);
    assert.deepEqual(penalty(b), []);
  });
  it('the penalty is one game element: a half-damage miss with Fearmonger is still -2 to the roll, and it is named', () => {
    const r = table({ powers: [HOUNDING], triggers: FEARMONGER() });
    use(r, HOUNDING.id, 1);
    const labels = r.at('orc').conditions.filter(c => c.kind === 'attackPenalty').map(c => c.sourceLabel);
    assert.ok(labels.length >= 1 && labels.every(l => l === 'Rattling'), JSON.stringify(labels));
    // The orc swings back: its roll shows one -2 named Rattling, however many times the keyword landed.
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.d20(10);
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const roll = evs(events, 'AttackResolved')[0];
    const terms = (roll.terms ?? []).filter((t: { label: string }) => /rattling/i.test(t.label));
    assert.deepEqual(terms.map((t: { value: number }) => t.value), [-2], JSON.stringify(roll.terms));
  });
  it('two rattling hits on one creature are one -2', () => {
    const r = table({ powers: [DISHEARTENING, HOUNDING] });
    use(r, DISHEARTENING.id);
    r.at('hero').actions.standard = 1;
    use(r, HOUNDING.id);
    r.do({ type: 'EndTurn', actorId: 'hero' });
    r.d20(10);
    const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const roll = evs(events, 'AttackResolved')[0];
    const terms = (roll.terms ?? []).filter((t: { label: string }) => /rattling/i.test(t.label));
    assert.deepEqual(terms.map((t: { value: number }) => t.value), [-2], JSON.stringify(roll.terms));
  });
});
