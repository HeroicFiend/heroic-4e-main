/**
 * 0.8.330 (lane pn-item-lines) — magic-item lines noted on real seated heroes (`hero_not_automated`, 0.8.321+).
 *
 * Every card below is quoted from the local compendium mirror (entries.fields + raw_elements.rules). Each case compiles
 * the card through `compileItem` (the path `heroSetup` takes at Start) and, where the engine now does something, plays
 * it in an encounter.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.330-item-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, longbow, longsword, mba, monster, pathTo, pc, rba, runner } from './harness.js';
import type { EncounterEvent, Modifier } from '../../src/combat/index.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';

const ABILITIES = { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 };
const CTX = { level: 10, abilities: ABILITIES, weaponDieExpr: '1d8', className: 'rogue' };
const item = (over: Partial<ItemInput> & { name: string; fields: Record<string, string> }): ItemInput => ({
  id: `it-${over.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, enhancement: null, level: 10, hasBuilderRules: true, ...over,
});

/** The d20 roll events of one creature's attacks, with their breakdown labels. */
const attackRolls = (events: EncounterEvent[], id: string) => evs(events, 'RollMade').filter(e => e.kind === 'd20' && e.combatantId === id);
const termOf = (roll: { breakdown: Array<{ label: string; value: number }> }, label: string) => roll.breakdown.find(t => t.label === label);

// ── 1. Strikebacks: "Gain a +1 item bonus to opportunity attacks." ─────────────────────────────────────────────────

const STRIKEBACKS = item({
  name: 'Strikebacks (heroic tier)',
  // raw_elements.rules: statadd "attack rolls" +1 item, condition "to opportunity attacks" — situational, never stamped.
  fields: {
    Power: 'Power (Encounter): Immediate Reaction. Use this power when an adjacent enemy hits you. Make a melee basic attack against that enemy.',
    Property: 'Gain a +1 item bonus to opportunity attacks.',
    'Item Slot': 'Hands',
  },
});

describe('0.8.330 IL1 — Strikebacks: the +1 rides the opportunity attack, and only it', () => {
  it('compiles to one attack modifier scoped to opportunity attacks; the line is the engine\'s, not the stamp\'s', () => {
    const c = compileItem(STRIKEBACKS, CTX);
    assert.deepEqual(c.property?.modifiers, [
      { source: 'Strikebacks (heroic tier)', applies: 'attack', type: 'item', value: 1, predicate: { kind: 'opportunityAttack' } },
    ]);
    const line = c.lines.find(l => /opportunity attacks/.test(l.text));
    assert.equal(line?.verdict, 'automated');
    assert.equal(line?.via, 'grammar', 'the item\'s rule node is situational: the builder never stamps it');
    assert.deepEqual(c.notAutomated, []);
  });

  it('the same object said with the weapon ("opportunity attacks made with this weapon" — Armblade) keeps the weapon scope', () => {
    const c = compileItem(item({ name: 'Armblade +1', enhancement: 1, fields: { Property: 'You gain a +2 item bonus to opportunity attacks made with this weapon.' } }), CTX);
    assert.deepEqual(c.property?.modifiers?.[0]?.predicate, { kind: 'and', all: [{ kind: 'opportunityAttack' }, { kind: 'weaponName', any: ['Armblade'] }] });
  });

  it('in play: the orc walking away takes the opportunity attack at +1; the hero\'s own swing does not', () => {
    const mods = compileItem(STRIKEBACKS, CTX).property!.modifiers as Modifier[];
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, speed: 6, defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
        pc('hero', { name: 'Hero', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, powers: [mba(8, '1d8+4', { id: 'pw-mba' })], modifiers: mods }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'orc');
    r.d20(10);
    const oa = r.do({ type: 'Move', actorId: 'orc', path: [cell(7, 5), cell(8, 5)], mode: 'walk' });
    const [oaRoll] = attackRolls(oa, 'hero');
    assert.ok(oaRoll, 'the hero took the opportunity attack');
    assert.equal(termOf(oaRoll, 'Strikebacks (heroic tier)')?.value, 1, 'the item bonus is on the opportunity attack roll');
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    r.do({ type: 'Move', actorId: 'hero', path: [cell(6, 5), cell(7, 5)], mode: 'walk' });
    r.d20(10);
    const own = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const [ownRoll] = attackRolls(own, 'hero');
    assert.ok(ownRoll);
    assert.equal(termOf(ownRoll, 'Strikebacks (heroic tier)'), undefined, 'a swing on the hero\'s own turn is no opportunity attack');
  });
});

// ── 2. Eagle Eye Goggles: "Gain a +1 item bonus to ranged basic attack rolls." ─────────────────────────────────────

const GOGGLES = (hasBuilderRules: boolean) => item({
  name: 'Eagle Eye Goggles (heroic tier)', hasBuilderRules,
  // raw_elements.rules: statadd "ranged basic:attack" +1 item — a rider the builder's stamp carries (attackRiders.ts).
  fields: { Property: 'Gain a +1 item bonus to ranged basic attack rolls.', 'Item Slot': 'Head' },
});

describe('0.8.330 IL2 — Eagle Eye Goggles: the ranged basic attack bonus', () => {
  it('on a seated hero the goggles\' rule node is a stamped rider: the sentence is the builder\'s, and no second modifier is made', () => {
    const c = compileItem(GOGGLES(true), CTX);
    const line = c.lines.find(l => /ranged basic attack rolls/.test(l.text));
    assert.equal(line?.verdict, 'automated');
    assert.equal(line?.via, 'builder');
    assert.deepEqual(c.property?.modifiers ?? [], [], 'the stamp carries the +1 already; a grammar modifier would count it twice');
    assert.deepEqual(c.notAutomated, []);
  });

  it('a card with no rule nodes (a homebrew copy) gets the engine modifier, scoped to ranged basic attacks', () => {
    const c = compileItem(GOGGLES(false), CTX);
    assert.deepEqual(c.property?.modifiers, [
      { source: 'Eagle Eye Goggles (heroic tier)', applies: 'attack', type: 'item', value: 1, predicate: { kind: 'basic', which: 'ranged' } },
    ]);
  });

  it('in play (no rule nodes): the ranged basic attack rolls +1, the melee basic attack does not', () => {
    const mods = compileItem(GOGGLES(false), CTX).property!.modifiers as Modifier[];
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('hero', { name: 'Hero', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [rba(8, '1d10+4', { id: 'pw-rba' }), mba(8, '1d8+4', { id: 'pw-mba' })], modifiers: mods }),
        monster('orc', { name: 'Orc', pos: { x: 8, y: 5, elev: 0 }, maxHp: 200, defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'hero');
    r.d20(10);
    const shot = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rba', targetIds: ['orc'] });
    assert.equal(termOf(attackRolls(shot, 'hero')[0], 'Eagle Eye Goggles (heroic tier)')?.value, 1);
    r.endTurn();
    r.untilTurn('hero');
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 5), cell(4, 5), cell(5, 5), cell(6, 5), cell(7, 5)], mode: 'walk' });
    r.d20(10);
    const swing = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(termOf(attackRolls(swing, 'hero')[0], 'Eagle Eye Goggles (heroic tier)'), undefined);
  });
});

// ── 3. Shadowdance Armor: "Your area and ranged attacks don't provoke opportunity attacks." ─────────────────────────

const SHADOWDANCE = item({
  name: 'Shadowdance Armor +1', enhancement: 1, level: 5,
  fields: {
    Armor: 'Cloth, leather', Enhancement: '+1 AC',
    Power: 'Power (Daily): Free Action. Trigger: You move more than 3 squares. Effect: In bright light, your space and all adjacent squares become shrouded in dim light until the end of your next turn. If you were already in dim light, your space and all adjacent squares become dark, blocking line of sight, until the end of your next turn. You can see perfectly in this area of dim light or darkness.',
    Property: 'Your area and ranged attacks don\'t provoke opportunity attacks.',
  },
});

describe('0.8.330 IL3 — Shadowdance Armor: the owner\'s ranged and area attacks provoke nothing', () => {
  it('the Property compiles to the same exemption Staff Expertise uses, unconditional; the line is automated', () => {
    const c = compileItem(SHADOWDANCE, CTX);
    assert.deepEqual(c.property?.noProvokeAttacks, [{ source: 'Shadowdance Armor +1', kinds: ['area', 'ranged'], predicate: { kind: 'always' } }]);
    assert.equal(c.lines.find(l => /don't provoke/.test(l.text))?.verdict, 'automated');
  });

  it('the shape is read off the words: a scope it cannot judge leaves the exemption unmade and the line noted', () => {
    // Razordark Bracers (paragon tier): "warlock at-will" is not a scope the grammar reads — the opportunity attack stands.
    const razor = compileItem(item({ name: 'Razordark Bracers (paragon tier)', fields: { Property: 'Your warlock at-will ranged attack powers don\'t provoke opportunity attacks from adjacent enemies.' } }), CTX);
    assert.equal(razor.property?.noProvokeAttacks, undefined);
    assert.equal(razor.lines[0]?.verdict, 'noted');
    // Menacing Sorcery's "from a creature subject to your shroud" is one creature's exemption — not this shape; since
    // 0.8.348 (D-SIGHT) it is read as that (`fromDesignated: 'shroud'`), never as an exemption from everyone.
    const shroud = compileItem(item({ name: 'Test Cloak', fields: { Property: 'Your ranged sorcerer attacks do not provoke opportunity attacks from a creature subject to your shroud.' } }), CTX);
    assert.deepEqual(shroud.property?.noProvokeAttacks?.map(n => n.fromDesignated), ['shroud']);
  });

  const shoot = (armored: boolean) => {
    const np = armored ? compileItem(SHADOWDANCE, CTX).property!.noProvokeAttacks : undefined;
    const r = runner(encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('hero', { name: 'Hero', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, weapon: longbow, powers: [rba(8, '1d10+4', { id: 'pw-rba' })], ...(np ? { noProvokeAttacks: np } : {}) }),
        monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, maxHp: 200, defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
      ],
    }));
    r.start();
    assert.equal(r.turn(), 'hero');
    r.d20(10, 10);
    return r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rba', targetIds: ['orc'] });
  };

  it('in play: the bow shot beside the orc provokes without the armor and does not with it', () => {
    assert.equal(attackRolls(shoot(false), 'orc').length, 1, 'control: the orc takes its opportunity attack');
    const events = shoot(true);
    assert.equal(attackRolls(events, 'orc').length, 0, 'the armor: no opportunity attack');
    assert.equal(attackRolls(events, 'hero').length, 1, 'and the shot itself is made');
  });
});

// ── 4. Lucky Charm: "Trigger: You miss with an attack or fail … Effect: Roll a d6 and add the result to the attack roll" ──

const LUCKY = (effect: string) => item({
  name: 'Lucky Charm +1', enhancement: 1, level: 4,
  fields: {
    Enhancement: '+1 Fortitude, Reflex, and Will', 'Item Slot': 'Neck',
    Power: `Power (Daily): No Action. Trigger: You miss with an attack or fail a skill check, ability check, or saving throw. Effect: ${effect}`,
  },
});
const ONE_D6 = 'Roll a d6 and add the result to the attack roll, skill check, ability check, or saving throw.';

describe('0.8.330 IL4 — Lucky Charm: a rolled bonus to the owner\'s own missed attack roll', () => {
  it('compiles to the missed-roll window with a rolled d6 (+3: best of two, +5: best of three); the other half is noted', () => {
    const one = compileItem(LUCKY(ONE_D6), CTX).powers[0];
    assert.equal(one.def.trigger?.when, 'missed');
    assert.equal(one.def.trigger?.who, 'self');
    assert.deepEqual(one.def.trigger?.then.addToRollDice, { sides: 6, rolls: 1 });
    assert.equal(one.def.trigger?.offer, true, 'a daily item power is offered, never spent by itself');
    assert.deepEqual(one.def.effect, [], 'the empty roll-table reading of the Effect line is gone');
    assert.deepEqual(one.notAutomated, ['the d6 added to a failed skill check, ability check, or saving throw is not automated (the missed attack roll is)']);
    const two = compileItem(LUCKY('Roll a d6 twice and add either result to the attack roll, skill check, ability check, or saving throw.'), CTX).powers[0];
    assert.deepEqual(two.def.trigger?.then.addToRollDice, { sides: 6, rolls: 2 });
    const three = compileItem(LUCKY('Roll a d6 three times and add any of those results to the attack roll, skill check, ability check, or saving throw.'), CTX).powers[0];
    assert.deepEqual(three.def.trigger?.then.addToRollDice, { sides: 6, rolls: 3 });
  });

  const table = (auto: boolean) => {
    const charm = { ...compileItem(LUCKY(ONE_D6), CTX).powers[0].def, id: 'pw-charm' };
    const r = runner(encounter({
      combatants: [
        pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', powers: [mba(10, '1d8+4', { id: 'pw-mba' }), charm] }),
        monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, maxHp: 200, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
      ],
      options: { autoPlayerReactions: auto },
    }));
    r.start();
    return r;
  };

  it('in play: a miss by three becomes a hit on a 4 — the same d20, the d6 named on the roll, the charm spent', () => {
    const r = table(true);
    r.d20(5).die(6, 4);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const resolved = evs(events, 'AttackResolved')[0];
    assert.equal(resolved?.natural, 5, 'the die is not rerolled');
    assert.equal(resolved?.total, 5 + 10 + 4);
    assert.equal(resolved?.outcome, 'hit');
    assert.ok(evs(events, 'RollMade').some(m => m.kind === 'other' && m.value === 4 && /Lucky Charm/.test(m.label ?? '')), 'the d6 is a roll of its own');
    r.endTurn();
    r.untilTurn('hero');
    r.d20(5);
    const again = evs(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] }), 'AttackResolved')[0];
    assert.equal(again?.total, 15, 'the daily is spent: the second miss gets nothing');
  });

  it('a seat is asked in the roll window, and taking it adds the rolled d6 to the same die', () => {
    const r = table(false);
    r.d20(5);
    const first = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    const win = evs(first, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'attackRoll');
    assert.ok(win, 'the attack-roll window opens for the seat');
    assert.ok(win.options.some(o => o.powerId === 'pw-charm'));
    r.die(6, 6);
    const took = r.do({ type: 'React', actorId: 'hero', decisionId: win.id, powerId: 'pw-charm' });
    const resolved = evs(took, 'AttackResolved')[0];
    assert.equal(resolved?.total, 5 + 10 + 6);
    assert.equal(resolved?.outcome, 'hit');
  });
});

// ── 5. Withering Weapon: a cumulative penalty, one save for the whole of it ────────────────────────────────────────

const WITHERING = item({
  name: 'Withering Weapon +3', enhancement: 3, level: 13, hasBuilderRules: false,
  fields: {
    Weapon: 'Any melee', Critical: '+3d6 damage', Enhancement: '+3 attack rolls and damage rolls',
    Property: 'Each time you hit with this weapon in melee, your target takes a cumulative –1 penalty to AC. The target can make a saving throw to end the entire penalty, but it can receive the penalty again with future attacks.',
  },
});

describe('0.8.330 IL5 — Withering Weapon: the penalty deepens with each hit and one save ends it', () => {
  it('compiles to a melee weapon-hit trigger applying a cumulative -1 AC (save ends); the save sentence is read with it', () => {
    const c = compileItem(WITHERING, { ...CTX, level: 13 });
    const t = c.property?.triggers?.[0];
    assert.equal(t?.when, 'hit');
    assert.deepEqual(t?.then.effects, [{ kind: 'defenseBonus', value: -1, which: ['ac'], duration: 'saveEnds', who: 'target', cumulative: true, bonusType: 'untyped' }]);
    assert.deepEqual(c.notAutomated, []);
    // Desiccating Weapon prints the clock inline: "a cumulative –1 penalty to its Fortitude defense (save ends)".
    const d = compileItem(item({ name: 'Desiccating Weapon +3', enhancement: 3, hasBuilderRules: false, fields: { Property: 'Each time you hit with this weapon, your target takes a cumulative –1 penalty to its Fortitude defense (save ends).' } }), CTX);
    assert.deepEqual(d.property?.triggers?.[0]?.then.effects, [{ kind: 'defenseBonus', value: -1, which: ['fort'], duration: 'saveEnds', who: 'target', cumulative: true, bonusType: 'untyped' }]);
  });

  it('in play: two hits make one -2 condition; a failed save keeps all of it, a made save ends all of it', () => {
    const triggers = compileItem(WITHERING, { ...CTX, level: 13 }).property!.triggers;
    const r = runner(encounter({ combatants: [
      // 0.8.330 (lane pn-wrong-auto-3): "with this weapon" is the weapon the enchantment rides — seated on the longsword.
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' })], triggers, weapon: { ...longsword, enchantmentName: 'Withering Weapon +3' } }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, powers: [], defenses: { ac: 18, fort: 16, ref: 13, will: 12 } }),
    ] }));
    r.start();
    const penalties = () => r.at('orc').conditions.filter(c => c.kind === 'defenseBonus');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.deepEqual(penalties().map(c => c.data?.value), [-1]);
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.d20(3);
    r.endTurn();                                   // the orc saves at the end of its turn: a 3 fails
    assert.deepEqual(penalties().map(c => c.data?.value), [-1], 'a failed save keeps the penalty');
    assert.equal(r.turn(), 'hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.deepEqual(penalties().map(c => c.data?.value), [-2], 'the second hit deepens the same penalty: one condition, worth both');
    r.endTurn();
    r.d20(15);
    r.endTurn();                                   // a 15 saves
    assert.deepEqual(penalties(), [], 'one save ends the entire penalty');
  });
});

// ── 6. Rhythm Blade: "While you wield this weapon in your off hand, your shield bonus to AC and Reflex increases by 1." ─

describe('0.8.330 IL6 — Rhythm Blade: a raised defense bonus is read', () => {
  it('the raise is an untyped +1 to AC and Reflex under the wield scope; the scope is the seat\'s switch until the stamp claims it', () => {
    const c = compileItem(item({ name: 'Rhythm Blade +1', enhancement: 1, level: 3, fields: { Weapon: 'Light Blade', Property: 'While you wield this weapon in your off hand, your shield bonus to AC and Reflex increases by 1.' } }), CTX);
    const mods = c.property?.modifiers ?? [];
    assert.equal(mods.length, 1);
    assert.deepEqual([mods[0].applies, mods[0].defenses, mods[0].value, mods[0].type], ['defense', ['ac', 'ref'], 1, 'untyped']);
    assert.deepEqual(mods[0].predicate, { kind: 'manual', label: 'While you wield this weapon in your off hand' });
    // At the seat the blade's own +1 AC / +1 Reflex rule nodes take the switch away (stampedItemDefenses.ts; tests/unit/
    // item-property-passives-0.8.330.test.ts): the stamp's number is played, once.
    assert.deepEqual(c.notAutomated, []);
  });

  it('a raise of some other feature\'s bonus ("your power bonus to damage rolls increases by 2") is not read as a standing bonus', () => {
    const c = compileItem(item({ name: 'Test Ring', fields: { Property: 'Your power bonus to damage rolls increases by 2.' } }), CTX);
    assert.deepEqual(c.property?.modifiers ?? [], []);
  });
});

// ── 7. Master's Blade: the Property was claimed by the builder while its rule nodes are situational ─────────────────

const MASTERS = item({
  name: "Master's Blade +1", enhancement: 1, level: 4,
  // raw_elements.rules: weapon:attack +1 and implement:attack +1, each with a "while using a stance power …" condition —
  // situational, so the stamp never counts them.
  fields: {
    Weapon: 'Heavy Blade, Light Blade', Critical: '+1d6 damage per plus', Enhancement: '+1 attack rolls and damage rolls',
    Power: 'Power (Daily): Minor. Until the end of the encounter, while you wield this weapon, you can have two stances active at the same time.',
    Property: "While you're using a stance power, you gain a +1 bonus to attack rolls on melee basic attacks and at-will attacks with this weapon.",
  },
});

describe("0.8.330 IL7 — Master's Blade: the stance bonus is the engine's", () => {
  it('reads "while you\'re using a stance power" as being in a stance, and the two attack kinds as either one', () => {
    const c = compileItem(MASTERS, CTX);
    const line = c.lines.find(l => /stance power/.test(l.text));
    assert.equal(line?.verdict, 'automated');
    assert.equal(line?.via, 'grammar', 'not the builder: the item\'s nodes are situational and never stamped');
    assert.deepEqual(c.property?.modifiers?.[0]?.predicate, { kind: 'and', all: [
      { kind: 'self.stance', form: 'stance' },
      { kind: 'and', all: [{ kind: 'or', any: [{ kind: 'basic', which: 'melee' }, { kind: 'usage', any: ['atWill'] }] }, { kind: 'weaponName', any: ["Master's Blade"] }] },
    ] });
    // 0.8.351 (O-WEAPONS): the two-stance daily is the engine's now (`stanceSlots`, engine/stanceSlots.ts) — no note.
    assert.equal(c.notAutomated.some(n => /two stances/.test(n)), false, 'the two-stance power is the engine\'s since 0.8.351');
  });

  it('in play: +1 on the blade\'s melee basic attack in a stance, nothing out of one', () => {
    const mods = compileItem(MASTERS, CTX).property!.modifiers as Modifier[];
    const blade = { ...longsword, enchantmentName: "Master's Blade +1" };
    const stance = { id: 'pw-stance', name: 'Test Stance', action: 'minor' as const, usage: { kind: 'encounter' as const }, keywords: ['stance'], kind: 'utility' as const,
      area: { kind: 'personal' as const }, targets: { count: 'one' as const, filter: 'self' as const }, hit: [], miss: [],
      effect: [{ kind: 'stance' as const, label: 'test stance', modifiers: [], form: 'stance' as const }] };
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: blade, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), stance], modifiers: mods }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, maxHp: 200, defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
    ] }));
    r.start();
    r.d20(10);
    const plain = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(termOf(attackRolls(plain, 'hero')[0], "Master's Blade +1"), undefined, 'no stance, no bonus');
    r.endTurn();
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stance', targetIds: ['hero'] });
    r.d20(10);
    const inStance = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(termOf(attackRolls(inStance, 'hero')[0], "Master's Blade +1")?.value, 1);
  });
});

// ── 9. Timeless Locket: "You take a standard action, which you cannot use to make an attack." ─────────────────────

const LOCKET = item({
  name: 'Timeless Locket +5', enhancement: 5, level: 24,
  fields: {
    Power: 'Power (Daily): Minor Action. You take a standard action, which you cannot use to make an attack.',
    Property: "You gain an item bonus to initiative checks equal to the locket's enhancement bonus.",
    'Item Slot': 'Neck', Enhancement: '+5 Fortitude, Reflex, and Will',
  },
});

describe('0.8.330 IL9 — Timeless Locket: a standard action that cannot be used to attack', () => {
  it('compiles to a minor-action item daily granting a standard action marked not for an attack', () => {
    const p = compileItem(LOCKET, { ...CTX, level: 24 }).powers[0];
    assert.equal(p.def.action, 'minor');
    assert.deepEqual(p.def.usage, { kind: 'itemDaily' });
    assert.deepEqual(p.def.effect, [{ kind: 'regainAction', action: 'standard', who: 'self', noAttack: true }]);
    assert.deepEqual(p.notAutomated, []);
  });

  const table = () => {
    const locket = { ...compileItem(LOCKET, { ...CTX, level: 24 }).powers[0].def, id: 'pw-locket' };
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), locket] }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, powers: [], defenses: { ac: 40, fort: 12, ref: 12, will: 12 } }),
      monster('gob', { name: 'Goblin', pos: { x: 2, y: 7, elev: 0 }, maxHp: 300, powers: [] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-locket', targetIds: ['hero'] });
    return r;
  };

  it('the hero attacks with its own standard action; the granted one is refused for a second attack, a grab, a charge', () => {
    const r = table();
    assert.equal(r.at('hero').actions.standard, 2);
    r.d20(5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(r.at('hero').actions.standard, 1, 'the attack spent the unrestricted standard action');
    const second = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(second.legal, false);
    assert.ok(second.reasons.some(x => /not to make an attack/.test(x)), second.reasons.join('; '));
    assert.equal(r.check({ type: 'Grab', actorId: 'hero', targetId: 'orc' }).legal, false);
    const charge = r.check({ type: 'Charge', actorId: 'hero', targetId: 'gob', path: pathTo(cell(2, 2), cell(2, 6)) });
    assert.equal(charge.legal, false);
    assert.ok(charge.reasons.some(x => /not to make an attack/.test(x)), charge.reasons.join('; '));
    assert.equal(r.check({ type: 'TotalDefense', actorId: 'hero' }).legal, true, 'a standard action that is no attack is still open');
  });

  it('a non-attack standard action spends the granted one first, so the hero\'s own attack stays open', () => {
    const r = table();
    r.do({ type: 'TotalDefense', actorId: 'hero' });
    assert.equal(r.at('hero').actions.standard, 1);
    assert.equal(r.at('hero').actions.standardNoAttack, undefined);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] }).legal, true);
  });
});

// ── 10. Armor of Dark Majesty: "Place your Warlock's Curse on any enemy you can see, rather than the nearest enemy." ─

const DARK_MAJESTY = item({
  name: 'Armor of Dark Majesty +1', enhancement: 1, level: 5,
  fields: {
    Armor: 'Leather, Hide', Enhancement: '+1 AC',
    Power: "Power (Daily): Minor Action. Place your Warlock's Curse on any enemy you can see, rather than the nearest enemy.",
    Property: "You gain a +2 item bonus to all defenses against enemies under your Warlock's Curse.",
  },
});

describe('0.8.330 IL10 — Armor of Dark Majesty: the curse on any enemy the warlock can see', () => {
  it('the power is the designation card itself: one enemy you can see (not only the nearest), the curse placed', () => {
    const p = compileItem(DARK_MAJESTY, { ...CTX, className: 'warlock' }).powers[0];
    assert.equal(p.def.action, 'minor');
    assert.deepEqual(p.def.targets, { count: 'one', filter: 'enemy', visible: true, text: 'any enemy you can see' });
    assert.deepEqual(p.def.effect, [{ kind: 'designate', which: 'curse', who: 'target' }]);
    assert.deepEqual(p.notAutomated, []);
  });

  it('in play: the farther orc is cursed past the nearer one; an enemy the warlock cannot see is refused', () => {
    const armor = { ...compileItem(DARK_MAJESTY, { ...CTX, className: 'warlock' }).powers[0].def, id: 'pw-armor' };
    const r = runner(encounter({ combatants: [
      pc('lock', { name: 'Warlock', className: 'warlock', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [armor] }),
      monster('near', { name: 'Near', pos: { x: 3, y: 2, elev: 0 }, powers: [] }),
      monster('far', { name: 'Far', pos: { x: 7, y: 2, elev: 0 }, powers: [] }),
      monster('ghost', { name: 'Ghost', pos: { x: 2, y: 7, elev: 0 }, powers: [] }),
    ] }));
    r.start();
    r.state.combatants.ghost.status.hidden = true;
    assert.equal(r.check({ type: 'UsePower', actorId: 'lock', powerId: 'pw-armor', targetIds: ['ghost'] }).legal, false, 'a hidden enemy is not one you can see');
    r.do({ type: 'UsePower', actorId: 'lock', powerId: 'pw-armor', targetIds: ['far'] });
    assert.ok(r.at('far').designations.cursedBy.includes('lock'));
    assert.ok(!r.at('near').designations.cursedBy.includes('lock'));
  });
});

// ── 11. Surge riders: Amulet of Life, Stanching Armor ──────────────────────────────────────────────────────────────

describe('0.8.330 IL11 — the surge riders: one more surge; a surge plus the enhancement', () => {
  it('Stanching Armor: "spend a healing surge and regain hit points equal to your surge value + 1" is a surge heal +1', () => {
    const p = compileItem(item({ name: 'Stanching Armor +1', enhancement: 1, level: 3, fields: { Power: "Power (Daily • Healing): Minor Action. You spend a healing surge and regain hit points equal to your surge value + the armor's enhancement bonus." } }), CTX).powers[0];
    assert.deepEqual(p.def.effect.map(e => e.kind === 'heal' ? [e.surge, e.amount] : e.kind), [[true, 1]]);
    assert.deepEqual(p.notAutomated, []);
  });

  // 0.8.330 (lane pn-wrong-auto-2): the action point is charged now (`TriggerDef.actionPointCost`), so the heal it buys reads
  // whole — the surge value + the Strength modifier — behind the point's price, offered to a seat.
  it('the heal bought with an action point reads whole once the point is the trigger\'s price (Sacrificial Action)', () => {
    const c = compileItem(item({ name: 'Test Bracers', fields: { Property: 'Whenever you hit with a paladin or warlord power, you may spend an action point to allow an ally within 5 squares of you to spend a healing surge and regain hit points equal to its surge value + your Strength modifier.' } }), CTX);
    const t = c.property?.triggers[0];
    assert.equal(t?.actionPointCost, 1, JSON.stringify(c.property?.triggers));
    assert.deepEqual(t?.then.effects, [{ kind: 'heal', surge: true, ability: 'str', who: 'oneAllyWithin5' }]);
    assert.deepEqual(c.notAutomated, []);
  });

  it('Amulet of Life in play: the second wind spends a surge, the amulet spends one more, both heal', () => {
    const amulet = { ...compileItem(item({ name: 'Amulet of Life +1', enhancement: 1, level: 3, fields: { Power: 'Power (Encounter • Healing): Free Action. Trigger: Use this power when you spend a healing surge. Effect: You can spend an additional healing surge.' } }), CTX).powers[0].def, id: 'pw-amulet' };
    assert.equal(amulet.trigger?.when, 'spentHealingSurge');
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 60, surges: 6, surgeValue: 15, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), amulet] }),
      monster('orc', { name: 'Orc', pos: { x: 6, y: 2, elev: 0 }, powers: [] }),
    ] }));
    r.start();
    r.state.combatants.hero.hp = 10;
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').surges, 4, 'two surges: the second wind\'s and the amulet\'s');
    assert.equal(r.at('hero').hp, 10 + 15 + 15);
  });
});

// ── 12. Repulsion Armor: a granted reaction for the encounter, its clock in the sentence after it ─────────────────

describe('0.8.330 IL12 — Repulsion Armor: push an enemy that moves into an adjacent square', () => {
  const ARMOR = item({ name: 'Repulsion Armor +1', enhancement: 1, level: 3, fields: { Armor: 'Cloth, leather', Enhancement: '+1 AC', Power: 'Power (Daily): Minor Action. Whenever an enemy moves into an adjacent square, you can push that enemy 1 square as an immediate reaction. This power lasts until the end of the encounter.' } });

  it('compiles to an encounter-long granted immediate reaction on an enemy arriving adjacent', () => {
    const p = compileItem(ARMOR, CTX).powers[0];
    assert.deepEqual(p.notAutomated, []);
    const g = p.def.effect[0];
    assert.equal(g?.kind, 'grantTrigger');
    if (g?.kind !== 'grantTrigger') return;
    assert.equal(g.duration, 'encounter');
    assert.equal(g.trigger.when, 'enemyMovesAdjacent');
    assert.equal(g.trigger.actionCost, 'immediateReaction');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }]);
  });

  it('in play: after the minor action, the orc stepping next to the hero is pushed back 1 square', () => {
    const armor = { ...compileItem(ARMOR, CTX).powers[0].def, id: 'pw-armor' };
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8, '1d8+4', { id: 'pw-mba' }), armor] }),
      monster('orc', { name: 'Orc', pos: { x: 5, y: 2, elev: 0 }, powers: [] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-armor', targetIds: ['hero'] });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2), cell(3, 2)], mode: 'walk' });
    const pos = r.at('orc').pos;
    assert.ok(Math.max(Math.abs(pos.x - 2), Math.abs(pos.y - 2)) === 2, `the orc was pushed away from the hero (at ${pos.x},${pos.y})`);
  });
});

// ── 13. Challenge-Seeking Weapon: "You deal 1d6 extra damage when you hit enemies that are at maximum hit points" ────

describe('0.8.330 IL13 — Challenge-Seeking Weapon: extra damage against an enemy at maximum hit points', () => {
  const WEAPON = item({ name: 'Challenge-Seeking Weapon +2', enhancement: 2, level: 7, hasBuilderRules: false, fields: { Weapon: 'Any melee', Critical: 'None', Enhancement: '+2 attack rolls and damage rolls', Property: 'You deal 1d6 extra damage when you hit enemies that are at maximum hit points with this weapon.' } });

  it('compiles to a weapon-hit trigger on a target at maximum hit points', () => {
    const c = compileItem(WEAPON, CTX);
    assert.deepEqual(c.notAutomated, []);
    // Merged with the hero-families lane, which read the same sentence first: the trigger reader keeps one predicate,
    // `target.atFullHp` (judged against the hit points before the hit), with this lane's wider wording.
    // 0.8.330 (lane pn-wrong-auto-3): "with this weapon" names the item's own weapon (`weaponName`).
    assert.deepEqual(c.property?.triggers?.[0]?.filter, { otherIs: { kind: 'target.atFullHp' }, weaponOnly: true, weaponName: ['Challenge-Seeking Weapon'] });
  });

  it('the same predicate in the siblings: Rod of First Blood\'s crit dice, Dimensional Stride Boots\' "instead"', () => {
    const rod = compileItem(item({ name: 'Rod of First Blood +2', enhancement: 2, fields: { Critical: '+2d6 damage', Property: 'On a critical hit you deal +2d8 damage instead of +2d6 against creatures that have maximum hit points.' } }), CTX);
    assert.deepEqual(rod.critAlternates, [{ expr: '2d8', when: { kind: 'target.atMaxHp' } }]);
    // "Teleport 2 squares. If you are at maximum hit points, you INSTEAD teleport …": the gate replaces the 2 squares — it
    // is not a second teleport after the first (the shape every "if …, instead" line had compiled to).
    const boots = compileItem(item({ name: 'Dimensional Stride Boots (paragon tier)', fields: { Power: 'Power (Encounter • Teleportation): Move Action. Teleport 2 squares. If you are at maximum hit points, you instead teleport a number of squares equal to your speed.' } }), CTX).powers[0];
    assert.deepEqual(boots.def.effect, [{ kind: 'when', predicate: { kind: 'self.atMaxHp' }, then: [{ kind: 'teleport', squares: 'speed', who: 'self' }], else: [{ kind: 'teleport', squares: 2, who: 'self' }] }]);
  });

  it('in play: the first hit on the unhurt orc rolls the d6; the second hit, on a hurt orc, does not', () => {
    const triggers = compileItem(WEAPON, CTX).property!.triggers;
    const r = runner(encounter({ combatants: [
      // 0.8.330 (lane pn-wrong-auto-3): the enchantment rides the longsword ("with this weapon").
      pc('hero', { name: 'Hero', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10, '1d8+4', { id: 'pw-mba' })], triggers, weapon: { ...longsword, enchantmentName: 'Challenge-Seeking Weapon +2' } }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, maxHp: 200, powers: [], defenses: { ac: 10, fort: 12, ref: 12, will: 12 } }),
    ] }));
    r.start();
    r.d20(15).die(8, 4).die(6, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(r.at('orc').hp, 200 - (4 + 4) - 5, 'the 1d8+4 and the 1d6 for an unhurt enemy');
    r.endTurn();
    r.untilTurn('hero');
    r.d20(15).die(8, 4).die(6, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mba', targetIds: ['orc'] });
    assert.equal(r.at('orc').hp, 200 - 13 - 8, 'a hurt orc takes no extra die');
  });
});

// ── 14. Battle Harness, Crusader's Weapon: lines the table already prices or the sheet already resolved ────────────

describe('0.8.330 IL14 — the free draw, and a weapon that is the holy symbol', () => {
  it('Battle Harness: "As a free action, you can draw a sheathed weapon or retrieve a stowed item" is Quick Draw\'s pricing', () => {
    const c = compileItem(item({ name: 'Battle Harness +1', enhancement: 1, level: 4, fields: { Armor: 'Cloth, leather, hide', Enhancement: '+1 AC', Property: "You gain a power bonus to initiative equal to the item's enhancement bonus. As a free action, you can draw a sheathed weapon or retrieve a stowed item." } }), CTX);
    assert.deepEqual(c.property?.features, ['quickDraw']);
    assert.deepEqual(c.notAutomated, []);
  });

  it('Crusader\'s Weapon: the holy-symbol use and its restated enhancement are the sheet\'s (no play effect of their own)', () => {
    const c = compileItem(item({ name: "Crusader's Weapon +5", enhancement: 5, level: 25, fields: { Property: 'You can use this weapon as a holy symbol. It adds its enhancement bonus to attack rolls and damage rolls when used in this manner.' } }), CTX);
    assert.deepEqual(c.lines.map(l => [l.verdict, l.family]), [['noPlayEffect', 'none.builderGrant'], ['noPlayEffect', 'none.stampRestated']]);
  });
});

// ── 8. Skill and ability checks: the Ioun stones ───────────────────────────────────────────────────────────────────

describe('0.8.330 IL8 — "Charisma-based skill checks and Charisma ability checks" (Ioun Stone of Allure)', () => {
  const ALLURE = item({
    name: 'Ioun Stone of Allure', level: 21,
    // raw_elements.rules: +4 Bluff/Diplomacy/Intimidate/Streetwise Misc (stamped); +5 damage rolls with a condition.
    fields: { Property: 'You gain a +4 item bonus to Charisma-based skill checks and Charisma ability checks. You also gain a +5 item bonus to the damage rolls of Charisma-based attacks.', 'Item Slot': 'Head' },
  });

  it('the skill half is the stamp\'s (the four Charisma skills); the ability-check half has no play effect — the delve rolls none', () => {
    const c = compileItem(ALLURE, { ...CTX, level: 21 });
    const skills = c.lines.filter(l => /Charisma-based skill checks/.test(l.text));
    assert.deepEqual(skills.map(l => [l.verdict, l.via, l.family ?? null]), [
      ['automated', 'builder', null],
      ['noPlayEffect', 'residual', 'none.abilityCheck'],
    ]);
    assert.ok(!c.notAutomated.some(n => /skill checks|ability checks/i.test(n)));
  });

  it('with no rule nodes the four skills become engine modifiers, and a Bluff check rolls them', () => {
    const c = compileItem(item({ name: 'Ring of Humanoid Influence', hasBuilderRules: false, fields: { Property: 'You gain a +2 item bonus to Charisma-based skill checks and Charisma ability checks.' } }), CTX);
    const mods = c.property!.modifiers as Modifier[];
    assert.deepEqual(mods.map(m => [m.applies, m.skill, m.value, m.predicate.kind]), [
      ['skill', 'Bluff', 2, 'always'], ['skill', 'Diplomacy', 2, 'always'], ['skill', 'Intimidate', 2, 'always'], ['skill', 'Streetwise', 2, 'always'],
    ]);
    const r = runner(encounter({ combatants: [pc('hero', { name: 'Hero', skills: { Bluff: 7 }, modifiers: mods }), monster('orc')] }));
    r.start();
    r.d20(10);
    const ev = r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Bluff' });
    const checked = evs(ev, 'SkillChecked')[0];
    assert.equal(checked?.total, 10 + 7 + 2);
    r.d20(10);
    const athletics = evs(r.do({ type: 'SkillCheck', actorId: 'hero', skill: 'Athletics' }), 'SkillChecked')[0];
    assert.equal(athletics?.total, 10 + 0 + 4, 'Athletics is not a Charisma skill: half level 0 + Strength 18, nothing else');
  });

  it('Strength and Dexterity ability checks stay noted (a Strength check breaks a door; initiative is a Dexterity check)', () => {
    const c = compileItem(item({ name: 'Gauntlets of Ogre Power (heroic tier)', fields: { Property: 'Gain a +1 item bonus to Athletics checks and Strength ability checks (but not Strength attacks).' } }), CTX);
    assert.deepEqual(c.lines.map(l => [l.verdict, l.via]), [['automated', 'builder'], ['noted', 'grammar']]);
    assert.deepEqual(c.notAutomated, ['Strength ability checks (but not Strength attacks)']);
    assert.deepEqual(c.property?.modifiers ?? [], [], 'no manual Athletics switch labelled with the ability check any more');
  });

  it('a list of abilities and a bare "ability checks" after it (Many Perspectives\' shape) name the same abilities', () => {
    const c = compileItem(item({ name: 'Ring of Influence (epic tier)', fields: { Property: 'You gain a +2 item bonus to Charisma-based skill checks and ability checks.' } }), CTX);
    assert.deepEqual(c.lines.map(l => [l.verdict, l.family ?? null, l.note ?? null]), [
      ['automated', null, null],
      ['noPlayEffect', 'none.abilityCheck', 'Charisma ability checks'],
    ]);
  });
});
