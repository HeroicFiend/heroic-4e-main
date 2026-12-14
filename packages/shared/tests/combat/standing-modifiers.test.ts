/**
 * Rules battery — Update 1, Session S2a: the standing (permanent, scoped)
 * modifier and the predicate grammar's new scopes in the engine.
 *
 * A feature-level bonus is a `Modifier` with a predicate and no clock; the
 * engine evaluates it per attack, per target, from things it knows: the
 * weapon's name, the armor worn, the shield carried, a hand free, an ally
 * adjacent, the target's distance and size, the implement, the save's
 * keyword. Each row: a modifier lands where its scope holds and nowhere
 * else. Contract: ENGINE-SEMANTICS.md (S2a).
 *
 * Run: npx tsx --test packages/shared/tests/combat/standing-modifiers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  encounter, ev, evs, greataxe, longsword, monster, pc, power, rba, runner,
  type Modifier, type PowerDef, type Runner,
} from './harness.js';
import { evalPredicate, type EvalContext } from '../../src/combat/modifiers.js';

const attackTerms = (events: ReturnType<Runner['do']>): string[] => ev(events, 'AttackResolved').terms.map(t => t.label);
const damageOf = (events: ReturnType<Runner['do']>): number => ev(events, 'DamageApplied').amount;

/** A melee weapon strike with a flat die so the damage modifiers are readable. */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }],
    ...extra,
  });
}

function fight(heroOver: Parameters<typeof pc>[1], mobOver: Parameters<typeof monster>[1] = {}, extra: Array<ReturnType<typeof pc> | ReturnType<typeof monster>> = []): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...mobOver }),
    ...extra,
  ] }));
  r.start();
  return r;
}

describe('S2a — a feature modifier lands on a matching attack and not on another', () => {
  const meleeDamage: Modifier = { id: 'mod-melee', source: 'Melee Focus', applies: 'damage', type: 'feat', value: 2, predicate: { kind: 'attackType', any: ['melee'] } };

  it('"+2 to damage rolls with melee attacks": the melee strike deals 7, the ranged basic does not', () => {
    const a = fight({ powers: [strike('pw-s'), rba(20, '5')], modifiers: [meleeDamage] });
    a.d20(10);
    assert.equal(damageOf(a.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 7);
    const b = fight({ powers: [strike('pw-s'), rba(20, '5')], modifiers: [meleeDamage] }, { pos: { x: 5, y: 2, elev: 0 } });
    b.d20(10);
    assert.equal(damageOf(b.do({ type: 'Attack', actorId: 'hero', powerId: b.at('hero').powers[1].def.id, targetIds: ['orc'] })), 5);
  });

  it('a weapon-name scope reads the wielded weapon ("+1 to weapon attack rolls with a Greatsword")', () => {
    const mod: Modifier = { id: 'mod-kensei', source: 'Kensei Focus Greatsword', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['greatsword'] }] } };
    const withSword = fight({ powers: [strike('pw-s')], modifiers: [mod], weapon: { ...greataxe, name: 'Greatsword +2', groups: ['heavy blade'] } });
    withSword.d20(10);
    assert.ok(attackTerms(withSword.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })).includes('Kensei Focus Greatsword'));
    const withAxe = fight({ powers: [strike('pw-s')], modifiers: [mod], weapon: greataxe });
    withAxe.d20(10);
    assert.ok(!attackTerms(withAxe.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })).includes('Kensei Focus Greatsword'));
  });

  it('an implement scope lands on an implement power and not on a weapon power', () => {
    const mod: Modifier = { id: 'mod-impl', source: 'Implement Focus', applies: 'attack', type: 'feat', value: 1, predicate: { kind: 'implement' } };
    const bolt = power({ id: 'pw-bolt', name: 'Bolt', keywords: ['arcane', 'implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ref', bonus: 20, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '5', type: [] } }] });
    const a = fight({ powers: [strike('pw-s'), bolt], modifiers: [mod] });
    a.d20(10);
    assert.ok(!attackTerms(a.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })).includes('Implement Focus'));
    const b = fight({ powers: [strike('pw-s'), bolt], modifiers: [mod] }, { pos: { x: 5, y: 2, elev: 0 } });
    b.d20(10);
    assert.ok(attackTerms(b.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bolt', targetIds: ['orc'] })).includes('Implement Focus'));
  });
});

describe('S2a — the wield and the armor worn (I4: armorCategory and shield on the combatant)', () => {
  const heavyArmorAc: Modifier = { id: 'mod-warpriest', source: "Warpriest's Training", applies: 'defense', type: 'untyped', value: 1, defenses: ['ac'], predicate: { kind: 'self.armor', any: ['heavy'] } };

  function orcSwing(r: Runner): ReturnType<Runner['do']> {
    r.endTurn();
    r.d20(10);
    return r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
  }

  it('"+1 to AC while wearing heavy armor" raises AC 18 to 19 in plate and not in leather', () => {
    const plate = fight({ modifiers: [heavyArmorAc], armorCategory: 'plate', armorType: 'heavy' });
    assert.equal(ev(orcSwing(plate), 'AttackResolved').defenseValue, 19);
    const leather = fight({ modifiers: [heavyArmorAc], armorCategory: 'leather', armorType: 'light' });
    assert.equal(ev(orcSwing(leather), 'AttackResolved').defenseValue, 18);
  });

  it('"+2 shield bonus to AC while wearing cloth or no armor and not using a shield" (Vampiric Reflexes)', () => {
    const mod: Modifier = { id: 'mod-vamp', source: 'Vampiric Reflexes', applies: 'defense', type: 'shield', value: 2, defenses: ['ac'], predicate: { kind: 'and', all: [{ kind: 'self.armor', any: ['cloth', 'none'] }, { kind: 'not', p: { kind: 'self.wielding', what: 'shield' } }] } };
    const bare = fight({ modifiers: [mod], armorType: 'none' });
    assert.equal(ev(orcSwing(bare), 'AttackResolved').defenseValue, 20);
    const shielded = fight({ modifiers: [mod], armorType: 'none', shield: 'light' });
    assert.equal(ev(orcSwing(shielded), 'AttackResolved').defenseValue, 18);
  });

  it('the shield on the setup satisfies "while using a shield" (Shield Specialization) without an off-hand item', () => {
    const mod: Modifier = { id: 'mod-shield', source: 'Shield Specialization', applies: 'defense', type: 'feat', value: 1, defenses: ['ac', 'ref'], predicate: { kind: 'self.wielding', what: 'shield' } };
    const r = fight({ modifiers: [mod], shield: 'heavy' });
    assert.equal(ev(orcSwing(r), 'AttackResolved').defenseValue, 19);
    const none = fight({ modifiers: [mod] });
    assert.equal(ev(orcSwing(none), 'AttackResolved').defenseValue, 18);
  });

  it('"a hand free" is a one-handed weapon with nothing in the other hand (Swordmage Warding +3)', () => {
    const mod: Modifier = { id: 'mod-ward', source: 'Swordmage Warding', applies: 'defense', type: 'untyped', value: 3, defenses: ['ac'], predicate: { kind: 'self.wielding', what: 'handFree' } };
    const free = fight({ modifiers: [mod], weapon: longsword });
    assert.equal(ev(orcSwing(free), 'AttackResolved').defenseValue, 21);
    const twoHanded = fight({ modifiers: [mod], weapon: greataxe });
    assert.equal(ev(orcSwing(twoHanded), 'AttackResolved').defenseValue, 18);
    const withShield = fight({ modifiers: [mod], weapon: longsword, shield: 'light' });
    assert.equal(ev(orcSwing(withShield), 'AttackResolved').defenseValue, 18);
  });
});

describe('S2a — position, size and the target', () => {
  it('"+2 to damage while you are adjacent to an ally" needs the ally beside you', () => {
    const mod: Modifier = { id: 'mod-adj', source: 'Shoulder to Shoulder', applies: 'damage', type: 'untyped', value: 2, predicate: { kind: 'self.adjacentTo', who: 'ally' } };
    const near = fight({ powers: [strike('pw-s')], modifiers: [mod] }, {}, [pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5 })]);
    near.d20(10);
    assert.equal(damageOf(near.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 7);
    const far = fight({ powers: [strike('pw-s')], modifiers: [mod] }, {}, [pc('ally', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 5 })]);
    far.d20(10);
    assert.equal(damageOf(far.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 5);
  });

  it('"+1 to ranged attack rolls against enemies within 5 squares" reads the distance', () => {
    const mod: Modifier = { id: 'mod-near', source: 'Point-Blank', applies: 'attack', type: 'untyped', value: 1, predicate: { kind: 'and', all: [{ kind: 'attackType', any: ['ranged'] }, { kind: 'target.within', squares: 5 }] } };
    const close = fight({ powers: [rba(20, '5')], modifiers: [mod] }, { pos: { x: 5, y: 2, elev: 0 } });
    close.d20(10);
    assert.ok(attackTerms(close.do({ type: 'Attack', actorId: 'hero', powerId: close.at('hero').powers[0].def.id, targetIds: ['orc'] })).includes('Point-Blank'));
    const far = fight({ powers: [rba(20, '5')], modifiers: [mod] }, { pos: { x: 10, y: 2, elev: 0 } });
    far.d20(10);
    assert.ok(!attackTerms(far.do({ type: 'Attack', actorId: 'hero', powerId: far.at('hero').powers[0].def.id, targetIds: ['orc'] })).includes('Point-Blank'));
  });

  it('"+2 to damage against creatures larger than you" compares the footprints', () => {
    const mod: Modifier = { id: 'mod-big', source: 'Giant Killer', applies: 'damage', type: 'untyped', value: 2, predicate: { kind: 'target.sizeRelative', is: 'larger' } };
    const big = fight({ powers: [strike('pw-s')], modifiers: [mod] }, { size: 'large' });
    big.d20(10);
    assert.equal(damageOf(big.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 7);
    const same = fight({ powers: [strike('pw-s')], modifiers: [mod] }, { size: 'medium' });
    same.d20(10);
    assert.equal(damageOf(same.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 5);
  });

  it('"+2 to damage against undead" reads the creature type', () => {
    const mod: Modifier = { id: 'mod-undead', source: 'Undead Hunter', applies: 'damage', type: 'untyped', value: 2, predicate: { kind: 'target.creatureType', any: ['undead'] } };
    const r = fight({ powers: [strike('pw-s')], modifiers: [mod] }, { creatureType: ['undead'] });
    r.d20(10);
    assert.equal(damageOf(r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-s', targetIds: ['orc'] })), 7);
  });
});

describe('S2a — saving throws scoped by keyword and the death save', () => {
  it('"+2 to saving throws against being dazed" applies to the dazed save and not the slowed one', () => {
    const mod: Modifier = { id: 'mod-daze', source: 'Clear Mind', applies: 'save', type: 'untyped', value: 5, predicate: { kind: 'keyword', any: ['dazed'] } };
    const r = fight({ modifiers: [mod] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' }, sourceId: 'orc', label: 'Daze' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' }, sourceId: 'orc', label: 'Slow' });
    r.d20(6, 6);
    const saves = evs(r.endTurn(), 'SaveRolled');
    assert.equal(saves.find(s => s.kind === 'dazed')!.total, 11);
    assert.equal(saves.find(s => s.kind === 'slowed')!.total, 6);
  });

  it('"+2 to death saving throws" reaches the death save and nothing else', () => {
    const mod: Modifier = { id: 'mod-death', source: 'Periapt of Recovery', applies: 'save', type: 'item', value: 2, predicate: { kind: 'keyword', any: ['death'] } };
    const r = fight({ modifiers: [mod], hp: 1, maxHp: 31 }, { powers: [strike('pw-orc', { attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '10', type: [] } }] })] });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds' }, sourceId: 'orc', label: 'Slow' });
    r.d20(8);
    const turn = r.endTurn();
    assert.equal(evs(turn, 'SaveRolled')[0]?.total, 8, 'a slowed save gets no death-save bonus');
    r.d20(10);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['hero'] });
    assert.ok(r.at('hero').status.dying);
    // The ordinary slowed save and the death save occur at the dying hero's turn end.
    assert.equal(evs(r.endTurn(), 'DeathSave').length, 0);
    r.d20(8,8);
    const death = evs(r.endTurn(), 'DeathSave')[0];
    assert.ok(death, 'the dying hero rolled a death save');
    assert.equal(death.total, 10);
  });
});

describe('S2a — a manual scope is a control the seat can set', () => {
  it('a manual predicate reads "manual" until the override says on or off', () => {
    const r = fight({ powers: [strike('pw-s')] });
    const s = r.state;
    const ctx: EvalContext = { state: s, terrain: { blocked: new Set(), difficult: new Set(), hazard: new Set(), cover: new Set(), superiorCover: new Set(), doors: new Map(), width: s.battlefield.width, height: s.battlefield.height } as never, attacker: r.at('hero'), target: r.at('orc'), power: null, attackKind: 'melee', weapon: longsword, charging: false, isOpportunityAttack: false, ca: false, flanking: false };
    const p = { kind: 'manual' as const, label: 'with a weapon from that group' };
    assert.equal(evalPredicate(p, ctx).applies, 'manual');
    assert.equal(evalPredicate(p, ctx, 'on').applies, true);
    assert.equal(evalPredicate(p, ctx, 'off').applies, false);
  });

  it('an armor scope on a sheet that names no armor is a control, not a silent miss', () => {
    const r = fight({ powers: [strike('pw-s')] });
    const s = r.state;
    const ctx: EvalContext = { state: s, terrain: { blocked: new Set(), difficult: new Set(), hazard: new Set(), cover: new Set(), superiorCover: new Set(), doors: new Map(), width: s.battlefield.width, height: s.battlefield.height } as never, attacker: r.at('hero'), target: null, power: null, attackKind: null, weapon: null, charging: false, isOpportunityAttack: false, ca: false, flanking: false };
    assert.equal(evalPredicate({ kind: 'self.armor', any: ['heavy'] }, ctx).applies, 'manual');
  });
});
