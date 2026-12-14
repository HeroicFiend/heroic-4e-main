/**
 * 0.8.331 — fix lane fix-grammar-1003: the read-only grammar review of the 0.8.331 integration tip (probes in the review's
 * scripts/qa-tmp/rv331-*; lane report plans/proving-grounds/lanes/fix-grammar-1003.md).
 *
 *  1. Save / speed / initiative bonuses under a scope the builder's stamp never carries are the grammar's, with rule
 *     nodes too (the seat passes hasBuilderRules: true); the stamp's share of a split sentence stays the stamp's.
 *
 * Contract: ENGINE-SEMANTICS.md (0.8.331).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-review-grammar.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, type FeatureInput } from '../../src/combat/compileFeature.js';

const AB = { str: 16, con: 14, dex: 14, int: 12, wis: 14, cha: 12 };
/** Compiled as the seat compiles a sheet's element with rule nodes (heroSetup passes hasBuilderRules: true). */
const seat = (name: string, text: string, kind: FeatureInput['kind'] = 'feat') =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules: true, level: 11 }, { level: 11, abilities: AB, className: null });

describe('0.8.331 review #1 — a scoped save, speed or initiative bonus is never the stamp\'s', () => {
  it('Focused Mind / Cast-Iron Mind: the scoped save is the grammar\'s modifier with rule nodes, not "automated via builder" with nothing carried', () => {
    const fm = seat('Focused Mind', 'You gain a +4 feat bonus to saving throws against dazing effects and stunning effects.');
    assert.equal(fm.lines[0].via, 'grammar');
    assert.deepEqual(fm.modifiers.map(m => [m.applies, m.value, m.predicate]), [['save', 4, { kind: 'keyword', any: ['dazed', 'stunned'] }]]);
    const ci = seat('Cast-Iron Mind', 'You have a +5 racial bonus to saving throws against ongoing psychic damage.', 'racialTrait');
    assert.deepEqual(ci.modifiers.map(m => m.predicate), [{ kind: 'and', all: [{ kind: 'keyword', any: ['ongoing'] }, { kind: 'keyword', any: ['psychic'] }] }]);
    const df = seat('Disciple of Death', 'You gain a +5 feat bonus to death saving throws.');
    assert.deepEqual(df.modifiers.map(m => m.predicate), [{ kind: 'keyword', any: ['death'] }], 'the death save is its own stat: the stamp\'s save number never had it');
  });

  it('Indomitable Will / Embersoul: the defense in the same sentence stays the stamp\'s (no second count); only the scoped save is carried', () => {
    const iw = seat('Indomitable Will', 'You gain a +2 feat bonus to Will and saving throws against effects that make you dazed, dominated, or stunned.');
    assert.deepEqual(iw.modifiers.map(m => [m.applies, m.predicate]), [['save', { kind: 'keyword', any: ['dazed', 'dominated', 'stunned'] }]]);
    assert.equal(iw.lines[0].verdict, 'automated');
    assert.match(iw.lines[0].note ?? '', /builder.s stamp/);
    const es = seat('Embersoul', 'You have a +1 racial bonus to Reflex and a +2 racial bonus to saving throws against ongoing fire damage.', 'racialTrait');
    assert.deepEqual(es.modifiers.map(m => m.applies), ['save']);
    const vs = seat("Vice's Strength", 'You gain a +2 bonus to saving throws and a +4 bonus to saving throws against fear effects.', 'classFeature');
    assert.deepEqual(vs.modifiers.map(m => [m.value, m.predicate]), [[4, { kind: 'keyword', any: ['fear'] }]], 'the unconditional +2 is in the stamp\'s save number');
  });

  it('an unconditional save, speed or initiative bonus is still the stamp\'s', () => {
    for (const [name, text] of [['Human Perseverance', 'You gain a +1 feat bonus to saving throws.'], ['Fleet-Footed', 'You gain a +1 feat bonus to your speed.'], ['Improved Initiative', 'You gain a +4 feat bonus to initiative.']]) {
      const c = seat(name, text);
      assert.equal(c.lines[0].via, 'builder', name);
      assert.equal(c.modifiers.length, 0, name);
    }
  });

  it('a scoped save the reader cannot take, or a bonus held to a moment, is said rather than claimed by the stamp', () => {
    const pi = seat('Poison Inured', 'You gain a feat bonus equal to your Constitution modifier to saving throws against poison effects.');
    assert.notEqual(pi.lines[0].via, 'builder');
    assert.ok(pi.notAutomated.length > 0, JSON.stringify(pi.lines));
    const bb = seat('Bred For Battle', 'During the first round of an encounter, you gain a +1 bonus to attack rolls and speed.');
    assert.notEqual(bb.lines[0].via, 'builder');
  });
});

// ── #2: "you can A or B" is one branch, the subject's pick ──────────────────

import { parseEffectText } from '../../src/combat/effectText.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { arena, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { Decision, Effect, EncounterSetup } from '../../src/combat/index.js';

const MASTER = 'Once per encounter, when a creature within 10 squares of you drops to 0 hit points or fewer, you can make a saving throw or spend a healing surge.';
function illFortune(auto: boolean): { r: Runner; setup: EncounterSetup } {
  const triggers = seat('Master of Ill Fortune', MASTER, 'classFeature').triggers;
  const setup: EncounterSetup = {
    seed: 7, battlefield: arena(20, 20), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: auto, reactionWindowMs: 0, autoRolls: { initiative: false, deathSaves: true, saves: true, recharge: true } },
    combatants: [
      pc('hero', { initiativeBonus: 30, pos: { x: 3, y: 3, elev: 0 }, maxHp: 40, triggers, powers: [mba(3, '1d8', { id: 'mba-h' })] }),
      monster('orc', { initiativeBonus: 20, maxHp: 10, pos: { x: 5, y: 3, elev: 0 } }),
      monster('ogre', { initiativeBonus: 10, maxHp: 50, pos: { x: 18, y: 18, elev: 0 } }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'orc', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
  r.do({ type: 'ApplyEffect', actorId: 'host', sourceId: 'hero', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 20, type: [] } } });
  return { r, setup };
}

describe('0.8.331 review #2 — a permitted alternative without "either" is a choice, never both halves', () => {
  it('reads the family: you, the target, that ally; a trailing "as a free action" is lent to the first half', () => {
    const one = (t: string) => parseEffectText(t, { who: 'trait', keywords: [] }).effects;
    const labels = (fx: Effect[]) => (fx[0] as Extract<Effect, { kind: 'choose' }>).options?.map(o => o.label);
    assert.deepEqual(labels(one('You can make a saving throw or spend a healing surge.')), ['make a saving throw', 'spend a healing surge', 'neither']);
    const t = one('The target can make a saving throw or spend a healing surge.');
    assert.equal(t.length, 1);
    assert.equal((t[0] as Extract<Effect, { kind: 'choose' }>).decider, 'target', 'Exaltation: the target picks');
    // Printed surge first: the free branch still leads, so the automatic path never spends the surge.
    assert.deepEqual(labels(one('You can spend a healing surge or make a saving throw.')), ['make a saving throw', 'spend a healing surge', 'neither']);
    assert.deepEqual(labels(one('You can choose to gain 5 temporary hit points or make a saving throw.')), ['gain 5 temporary hit points', 'make a saving throw', 'neither']);
    assert.deepEqual(labels(one('The target can charge or make a basic attack as a free action.')), ['charge', 'make a basic attack as a free action', 'neither']);
  });

  it('Exaltation: what the line prints after the choice stays beside it (a branch pick never runs its own `then`)', () => {
    const c = compilePcPower({
      id: 'ex', name: 'Exaltation', usage: 'Encounter', actionType: 'Minor action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Divine', 'Healing'],
      className: 'Anointed Champion', target: 'One ally in burst', attackLine: null, targetDefense: null, computedAttackBonus: null, computedDamageExpression: null, type: 'Utility', level: 12,
      effectLine: 'The target can make a saving throw or spend a healing surge. Until the end of your next turn, the target gains a +2 power bonus to his or her next attack roll and all defenses.',
      hitLine: null, missLine: null,
    }, { level: 12, abilities: AB });
    assert.deepEqual(c.def.effect.map(e => e.kind), ['choose', 'modifier', 'defenseBonus'], JSON.stringify(c.def.effect));
    assert.deepEqual((c.def.effect[0] as Extract<Effect, { kind: 'choose' }>).then, []);
  });

  it('Master of Ill Fortune: the automatic path makes the save and never spends the surge', () => {
    const b = illFortune(true);
    assert.equal(b.r.at('hero').surges, 11, 'no surge spent unasked');
    assert.equal(b.r.at('hero').hp, 20);
    assert.ok(b.r.log.some(e => e.body.type === 'TriggerFired' && e.body.label === 'Master of Ill Fortune'));
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state);
  });

  it('Master of Ill Fortune: a seat is offered the save, the surge or neither, and the surge is spent when picked', () => {
    const b = illFortune(false);
    const d = [...b.r.state.pendingDecisions].reverse().find(x => x.kind === 'chooseEffect') as Extract<Decision, { kind: 'chooseEffect' }> | undefined;
    assert.ok(d, JSON.stringify(b.r.state.pendingDecisions.map(x => x.kind)));
    assert.deepEqual(d!.options.map(o => o.label), ['make a saving throw', 'spend a healing surge', 'neither']);
    b.r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d!.id, option: '1' });
    assert.equal(b.r.at('hero').surges, 10);
    assert.equal(b.r.at('hero').hp, 27, 'the surge value (7)');
  });
});

// ── #3: a qualifier in front of "enemies" narrows the deny-combat-advantage reading ──

import { applyCondition } from '../../src/combat/conditions.js';
import { combatAdvantage } from '../../src/combat/modifiers.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { encounter } from './harness.js';

describe('0.8.331 review #3 — "flanking enemies don\'t gain combat advantage against you" takes flanking away, nothing else', () => {
  it('reads flank-only (the qualifier and "by flanking"); another qualifier is said; the bare sentence keeps its whole reading', () => {
    const fx = (t: string) => parseEffectText(t, { who: 'trait', keywords: [] });
    const chimera = fx("While you are in this form, flanking enemies don't gain combat advantage against you.");
    assert.ok(JSON.stringify(chimera.effects).includes('"forbids":["beFlanked"]'), JSON.stringify(chimera.effects));
    assert.ok(!JSON.stringify(chimera.effects).includes('grantCA'), 'not every combat advantage (the warden had refused them all)');
    assert.deepEqual(fx('Enemies cannot gain combat advantage against you by flanking.').effects.map(e => e.kind === 'restrict' ? e.forbids : e.kind), [['beFlanked']]);
    assert.deepEqual(fx('Enemies do not gain combat advantage against you.').effects.map(e => e.kind === 'restrict' ? e.forbids : e.kind), [['grantCA']]);
    const other = fx('Bloodied enemies cannot gain combat advantage against you.');
    assert.equal(other.effects.length, 0);
    assert.deepEqual(other.notAutomated, ['Bloodied enemies cannot gain combat advantage against you']);
  });

  it('in play: two orcs flanking the warden gain nothing from the flank, and still gain combat advantage when the warden is prone', () => {
    const r = runner(encounter({ combatants: [pc('warden', { pos: { x: 3, y: 3, elev: 0 } }), monster('a', { pos: { x: 2, y: 3, elev: 0 } }), monster('b', { pos: { x: 4, y: 3, elev: 0 } })] }));
    const ca = () => combatAdvantage({ state: r.state, terrain: buildTerrain(r.state.battlefield, r.state.zones), attacker: r.at('a'), target: r.at('warden'), power: null, attackKind: 'melee', weapon: null, charging: false, isOpportunityAttack: false });
    assert.equal(ca().flanking, true, 'the board flanks without the form');
    applyCondition(r.at('warden'), { id: 'form', kind: 'restricted', sourceId: 'warden', duration: { kind: 'encounter' }, data: { forbids: ['beFlanked'] }, appliedRound: 1, armed: false });
    assert.equal(ca().ca, false);
    applyCondition(r.at('warden'), { id: 'down', kind: 'prone', sourceId: 'a', duration: { kind: 'encounter' }, appliedRound: 1, armed: false });
    assert.equal(ca().ca, true, 'prone still grants combat advantage');
  });
});

// ── #4: a roll on another clock, or a rule between the roll and its rows, holds the table ──

describe('0.8.331 review #4 — Edict of Destruction: the table is held, the edict keeps its save', () => {
  const EDICT = "3[W] + Strength modifier damage, and the target is affected by your edict of destruction (save ends). Until the edict ends, roll a d4 at the start of each of the target's turns to determine the edict's effect at that time. If the target is a demon, roll two times and apply both results (if you roll the same number twice, roll again).\r1. The target and each enemy adjacent to it take 1d10 + your Strength modifier damage.\r2. The target gains vulnerable 5 to all damage until the end of your next turn.\r3. The target is blinded until the end of your next turn.\r4. The target takes a -2 penalty to attack rolls until the end of your next turn.";
  it('the rows are said and none rides the hit; the edict is (save ends); both rule sentences are said', () => {
    const c = compilePcPower({
      id: 'edict', name: 'Edict of Destruction', usage: 'Daily', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Divine', 'Weapon'],
      className: 'Demonslayer', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 20, computedDamageExpression: null, type: 'Attack', level: 20,
      hitLine: EDICT, missLine: "Half damage. At the start of the target's next turn, roll a d4 to determine the effect, as above.", effectLine: null,
    }, { level: 20, abilities: AB });
    assert.deepEqual(c.def.hit.map(e => e.kind), ['damage', 'affectedBy'], JSON.stringify(c.def.hit));
    const edict = c.def.hit[1] as Extract<Effect, { kind: 'affectedBy' }>;
    assert.equal(edict.duration, 'saveEnds');
    const notes = c.notAutomated ?? [];
    assert.ok(notes.some(n => /^Until the edict ends, roll a d4 .* If the target is a demon, roll two times and apply both results/.test(n)), JSON.stringify(notes));
    assert.ok(notes.includes('d4 3: The target is blinded until the end of your next turn'), JSON.stringify(notes));
  });

  it('a pointer sentence with no rule of its own still lifts the table (Seed of Chaos keeps its six rows)', () => {
    const r = parseEffectText('After the attack is resolved, roll a d6. The triggering character gains the resulting benefit.\r1. The character gains a +2 power bonus to attack rolls until the end of your next turn.\r2. Until the end of your next turn, the target of the attack takes 2 extra damage each time it is hit with an attack.\r3. The creature gains a +2 power bonus to speed until the end of your next turn.\r4. Until the end of your next turn, the target of the attack grants combat advantage.\r5. The character can make a basic attack as a free action.\r6. Until the end of your next turn, the target of the attack cannot shift.');
    const table = r.effects.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(table.rows.length, 6);
  });
});

// ── #5: a save bonus the delve cannot judge is said, never filed as no play effect ──

describe('0.8.331 review #5 — an inert save bonus is noted on the sheet, not reclassified by its scope\'s words', () => {
  it('Amulet of Mental Resolve ("sleep"), Crown of Dust ("skill challenge"): noted, with the note in notAutomated', () => {
    for (const [name, text] of [
      ['Amulet of Mental Resolve', 'You gain a +2 item bonus to saving throws against effects with the charm, illusion, or sleep keyword.'],
      ['Crown of Dust', 'You gain a +2 item bonus to saving throws against ongoing poison and necrotic damage, as well as to skill challenge checks to survive or navigate desert hazards.'],
    ]) {
      const c = seat(name, text, 'itemProperty');
      const line = c.lines.find(l => /saving throw bonus/.test(l.note ?? ''));
      assert.ok(line, `${name}: ${JSON.stringify(c.lines)}`);
      assert.equal(line!.verdict, 'noted', name);
      assert.ok(c.notAutomated.some(n => /saving throw bonus .* is not added by the delve/.test(n)), name);
    }
  });
});

// ── #6: "The next time you attack …" is the owner's own attack, once — never an enemy's ──

import { parseTriggerText } from '../../src/combat/triggerText.js';

describe('0.8.331 review #6 — "the next time / the first time you attack" heads', () => {
  it('reads the owner\'s own attack once, and refuses what it cannot place (never the enemy\'s attack on the owner)', () => {
    const own = parseTriggerText('The next time you attack an enemy');
    assert.equal(own?.when, 'usedPower');
    assert.equal(own?.who, 'self');
    assert.equal(own?.filter?.oncePerEncounter, true);
    const made = parseTriggerText('The first time you make an attack');
    assert.equal(made?.when, 'attackMade');
    assert.equal(made?.filter?.oncePerEncounter, true);
    assert.equal(parseTriggerText('The next time you attack the target before the end of your next turn'), null, 'Ardent Vow: refused, not "an enemy attacks you"');
    assert.equal(parseTriggerText('The next time you attack before the end of your next turn'), null, 'Righteous Indignation');
    assert.equal(parseTriggerText('When you attack an enemy')?.filter?.oncePerEncounter, undefined, '"when" stays every time');
  });
});

// ── #7: the melee style's off-hand flag is for melee one-handers ──

import { offHandAttackRefusal, offHandCapable } from '../../src/combat/setup.js';
import type { WeaponInfo } from '../../src/combat/index.js';

describe('0.8.331 review #7 — "offHandWeapon:one-handed" (Two-Blade Fighting Style) does not make a hand crossbow an off-hand weapon', () => {
  const longsword = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], twoHanded: false } as WeaponInfo;
  const shortSword = { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: [], twoHanded: false } as WeaponInfo;
  const handXbow = { name: 'Hand crossbow', dieExpr: '1d6', groups: ['crossbow'], properties: ['load free'], twoHanded: false, ranged: { normal: 10, long: 20 } } as WeaponInfo;
  it('a melee one-hander is off-hand capable by the style; the hand crossbow is not, and needs Two-Fisted Shooter\'s own flag', () => {
    assert.equal(offHandCapable(shortSword, ['offHandWeapon:one-handed']), true);
    assert.equal(offHandCapable(handXbow, ['offHandWeapon:one-handed']), false);
    assert.match(offHandAttackRefusal(longsword, handXbow, ['offHandWeapon:one-handed']) ?? '', /without the Off-Hand property/);
    assert.equal(offHandAttackRefusal(longsword, handXbow, ['offHandWeapon:hand crossbow']), null);
  });
});

// ── #8: "an ally who can see you" / "an ally you can see" on an action-point head is read ──

describe('0.8.331 review #8 — the sight qualifier of an action-point head is the trigger\'s filter', () => {
  it('reads both directions', () => {
    assert.deepEqual(parseTriggerText('When an ally who can see you spends an action point to make an attack')?.filter, { subjectSeesOwner: true, apSpentOn: 'attack' });
    assert.deepEqual(parseTriggerText('When an ally you can see spends an action point to make an attack')?.filter, { seesSubject: true, apSpentOn: 'attack' });
  });

  it('Inspired Tactics: the ally who can see the warlord gets the +1; a blinded ally does not', () => {
    const tactics = compileFeature({ id: 'it', name: 'Inspired Tactics', kind: 'feat', text: 'When an ally who can see you spends an action point to make an attack, that ally gains a +1 bonus to the attack roll.', hasBuilderRules: false, level: 11 }, { level: 11, abilities: AB, className: null }).triggers;
    const run = (blind: boolean) => {
      const r = runner(encounter({ combatants: [
        pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, powers: [mba(8, '1d8+4', { id: 'ally-mba' })] }),
        pc('warlord', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, triggers: tactics }),
        monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
      ] }));
      r.start();
      if (blind) applyCondition(r.at('ally'), { id: 'blind', kind: 'blinded', sourceId: 'orc', duration: { kind: 'encounter' }, appliedRound: 1, armed: false });
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'ally', powerId: 'ally-mba', targetIds: ['orc'] });
      r.do({ type: 'SpendActionPoint', actorId: 'ally' });
      r.d20(15);
      const ev = r.do({ type: 'Attack', actorId: 'ally', powerId: 'ally-mba', targetIds: ['orc'] });
      return evs(ev, 'TriggerFired').filter(t => t.label === 'Inspired Tactics').length;
    };
    assert.equal(run(false), 1);
    assert.equal(run(true), 0, 'the blinded ally cannot see the warlord');
  });
});

// ── #9: a table row that names the attack's damage type says so ──

describe('0.8.331 review #9 — Chromatic Orb: "Yellow: Radiant damage, and …" says the type is not applied; the rest of the row lands', () => {
  it('the hit table and its "as above" Miss copy', () => {
    const c = compilePcPower({
      id: 'orb', name: 'Chromatic Orb', usage: 'Daily', actionType: 'Standard action', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Implement'],
      className: 'Sorcerer', target: 'One creature', attackLine: 'Charisma vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 8, computedDamageExpression: null, type: 'Attack', level: 1, effectLine: null,
      hitLine: "3d10 + Charisma modifier damage. Roll a d6 to determine the attack's damage type and  effect.\r\t1. Yellow: Radiant damage, and the target is dazed (save ends).\r\t2. Red: Fire damage, and each creature adjacent to the target takes fire damage equal to your Dexterity modifier.\r\t3. Green: Poison damage, and ongoing 5 poison damage (save ends).\r\t4. Turquoise: Lightning damage, and you slide the target a number of squares equal to your Dexterity modifier.\r\t5. Blue: Cold damage, and the target is immobilized (save ends).\r\t6. Violet: Psychic damage, and the target takes a -2 penalty to AC (save ends).",
      missLine: "1d10 damage. Roll a d6 to determine the attack's damage type and effect, as above.",
    }, { level: 1, abilities: AB });
    const notes = c.notAutomated ?? [];
    // 0.8.348 (D-WEAPONS): the type is applied now (the table types the damage — engine/typingTable.ts), so nothing is noted.
    assert.ok(!notes.some(n => /type is not applied/.test(n)), JSON.stringify(notes));
    assert.ok(!notes.includes('Radiant damage'), 'no bare leftover');
    const missTable = c.def.miss.find(e => e.kind === 'rollTable') as Extract<Effect, { kind: 'rollTable' }>;
    assert.equal(missTable.rows[0].effects?.[0]?.kind, 'condition', 'Yellow on a miss: dazed still lands');
  });
});

// ── #10: "and/or" joins a list as "or" does ──

describe('0.8.331 review #10 — Coif of Focus: "effects that make you dazed and/or stunned"', () => {
  it('reads both conditions as the save\'s keywords', () => {
    const c = seat('Coif of Focus', 'Gain a +5 item bonus to saving throws against effects that make you dazed and/or stunned.', 'itemProperty');
    assert.deepEqual(c.modifiers.map(m => [m.applies, m.value, m.predicate]), [['save', 5, { kind: 'keyword', any: ['dazed', 'stunned'] }]]);
    assert.deepEqual(c.notAutomated, []);
  });
});

// ── The AP lane's pre-existing wrong bodies (re-timed by that lane, not caused by it) ──

describe('0.8.331 review — action-point bodies that landed on the wrong creature or lost a half', () => {
  const ap = (name: string, text: string) => compileFeature({ id: name, name, kind: 'classFeature', text, hasBuilderRules: false, level: 11 }, { level: 11, abilities: AB, className: null });
  const body = (c: ReturnType<typeof ap>) => (c.triggers[0]?.then.effects ?? []).map(e => [e.kind, (e as { condition?: string }).condition ?? null, (e as { who?: string }).who ?? null]);
  it('Condemning / Pinning Action: the targets hit are immobilized AND grant combat advantage', () => {
    assert.deepEqual(body(ap('Condemning Action', 'When you spend an action point to make an attack, each target you hit with that attack is immobilized and grants combat advantage until the end of your next turn.')),
      [['condition', 'immobilized', 'target'], ['grantCA', null, 'target']]);
    assert.deepEqual(body(ap('Pinning Action', 'When you spend an action point to make a ranged basic attack, targets hit by the attack are also immobilized and grant combat advantage until the end of your next turn.')),
      [['condition', 'immobilized', 'target'], ['grantCA', null, 'target']]);
  });
  it('Superior Action: the +4 to the attack roll and the heal are both read', () => {
    const c = ap('Superior Action', 'When you spend an action point to make an attack, you gain a +4 power bonus to the attack roll and you regain hit points equal to twice your Constitution modifier.');
    assert.deepEqual(body(c).map(x => x[0]), ['modifier', 'heal']);
  });
  it('Torpid / Breaching Action: an enemy-led body the grammar cannot place is said, never laid on the user', () => {
    for (const [name, text] of [
      ['Torpid Action', 'When you spend an action point to make an attack and the attack hits, each enemy within 3 squares of you is slowed until the end of your next turn.'],
      ['Breaching Action', 'When you spend an action point to make an attack and this attack hits, each enemy you have marked takes damage equal to your Constitution modifier of a type matching the type you chose for your Elemental Breach class feature.'],
    ]) {
      const c = ap(name, text);
      assert.ok(!body(c).some(x => x[2] === 'self'), `${name}: ${JSON.stringify(body(c))}`);
      // 0.8.348 (D-LEADERS): the subjects are bound now (each enemy within 3 / each enemy marked by the user —
      // d-leaders-1103-action-point.test.ts); 0.8.351 (O-LEADERS): Breaching Action's breach damage TYPE is applied too.
      assert.equal(c.verdict, 'automated', name);
    }
  });
  it('Ambusher Action: "an enemy to which you are invisible" lays no invisibility', () => {
    const c = ap('Ambusher Action', 'Whenever you spend an action point to take an extra action to attack, you gain a +2 bonus to your attack roll against an enemy to which you are invisible.');
    assert.ok(!JSON.stringify(c.triggers).includes('invisible'), JSON.stringify(c.triggers));
    assert.equal(c.verdict, 'noted');
  });
});
