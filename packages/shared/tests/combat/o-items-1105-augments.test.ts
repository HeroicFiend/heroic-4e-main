/**
 * 0.8.351 (lane O-ITEMS) — the 14 item augment tiers left by hand after 0.8.349 (D-ITEMS) and the "each enemy in a close
 * burst 1" body of a triggered item. Card text as production prints it (https://heroic4e.com/api/entries/<id>, read
 * 2026-11-05); the internal ids are beside each fixture.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-items-1105-augments.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { Effect, PowerDef } from '../../src/combat/types.js';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, power, runner } from './harness.js';

const CTX = { level: 15, abilities: { str: 14, con: 16, dex: 14, int: 18, wis: 16, cha: 14 }, weaponDieExpr: '1d8', className: 'psion' };
const item = (name: string, enhancement: number, fields: Record<string, string>): ItemInput => ({
  id: `it-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, enhancement, level: 15, fields, hasBuilderRules: true,
});
const def = (i: ItemInput): PowerDef => compileItem(i, CTX).powers[0].def;

// ID_FMP_MAGIC_ITEM_9591
const PHRENIC = item('Phrenic Armor +1', 1, { Enhancement: '+1 AC', Property: 'You gain resist 5 psychic.',
  Power: "Power (Daily • Augmentable, Psychic): Immediate Reaction. Trigger: An enemy attack hits your Will. Effect: Each enemy in a close burst 1 centered on you takes psychic damage equal to 3 + the armor's enhancement bonus and a –2 penalty to attack rolls for attacks that include you as the target until the end of your next turn.Augment 1: The size of the burst increases to 2." });
// ID_FMP_MAGIC_ITEM_9726
const BOLSTERING = item('Bolstering Weapon +3', 3, { Enhancement: '+3 attack rolls and damage rolls',
  Power: 'Power (Daily • Augmentable): Free Action. Trigger: You hit an enemy with an attack using this weapon. Effect: You and each ally in a close burst 1 centered on you gain a +2 bonus to saving throws until the end of your next turn.Augment 1 (Healing): The size of the burst increases to 2. Any bloodied ally in the burst can also spend a healing surge.' });
// ID_FMP_MAGIC_ITEM_9647
const SCOURGING = item('Staff of Scourging Revelation +1', 1, { Enhancement: '+1 attack rolls and damage rolls',
  Power: 'Power (Daily • Augmentable, Psychic): Free Action. Trigger: You hit an enemy with a psychic or a radiant attack using this staff. Effect: Each enemy in a close burst 1 centered on you gains vulnerable 5 psychic (save ends).Augment 1: The size of the burst increases to 2.' });
// ID_FMP_MAGIC_ITEM_9567
const ANCHORING = item('Anchoring Armor +4', 4, { Enhancement: '+4 AC',
  Power: 'Power (Daily • Augmentable): Immediate Reaction. Trigger: A creature teleports to a square adjacent to you. Effect: The triggering creature is immobilized and cannot teleport until the end of its next turn.Augment 1: The creature is immobilized and cannot teleport (save ends both).' });
// ID_FMP_MAGIC_ITEM_9570
const ADAPTABLE_RESIST = item('Armor of Adaptable Resistance +1', 1, { Enhancement: '+1 AC',
  Property: 'You gain resist 5 to one of the following damage types: acid, cold, fire, force, lightning, necrotic, poison, or thunder. The damage type is chosen when the armor is created.',
  Power: "Power (Daily • Augmentable): Immediate Reaction. Trigger: You take damage from an attack of a type that this armor does not provide resistance to. Effect: Choose one of the damage types dealt by the attack. The armor's resistance changes to match that damage type until the end of the encounter.Augment 1: The armor's resistance increases by 5 until the end of your next turn." });
// ID_FMP_MAGIC_ITEM_8551
const TRANSPORT = item('Armor of Transport +2', 2, { Enhancement: '+2 AC',
  Power: 'Power (Daily • Augmentable, Teleportation): Immediate Interrupt. Trigger: An enemy hits you. Effect: You teleport 5 squares. Augment 1: You also teleport each ally adjacent to your starting space to different squares adjacent to your destination space.' });
// ID_FMP_MAGIC_ITEM_9665
const DIADEM = item('Diadem of Exquisite Communication', 0, { Property: 'While you have at least 1 power point, you have telepathy 5.',
  Power: 'Power (Daily • Augmentable): Free Action. Trigger: An enemy attack targets your Will. Effect: The triggering enemy grants you combat advantage until the end of your next turn.Augment 1 (Psychic): The enemy also takes psychic damage equal to your Constitution, Intelligence, or Charisma modifier (whichever is highest).' });
// ID_FMP_MAGIC_ITEM_9932
const KEEN = item("Nightmare's Keen Senses", 0, { Property: 'You can make a Perception check to locate a hidden enemy as a free action once on your turn.',
  Power: 'Power (Daily * Augmentable, Psychic): No Action. Trigger: You would make a melee attack against a target with partial concealment or superior concealment. Effect: Your attack ignores concealment.\tAugment 1: As above, and you gain combat advantage for this attack.' });
// ID_FMP_MAGIC_ITEM_9935
const UNSEEING = item("Nightmare's Unseeing Stance", 0, {
  Power: 'Power (Daily * Augmentable, Psionic, Stance): Minor Action. Effect: You enter the unseeing stance. Until the stance ends, you are blinded and gain blindsight 5. You can end the stance as a free action.\tAugment 1: As above, except you gain blindsight 10.' });
// ID_FMP_MAGIC_ITEM_9662
const NIMBLE = item('Nimble Shoes', 0, { Property: 'When you would make an Athletics check, you can make an Acrobatics check instead.',
  Power: 'Power (Daily • Augmentable): Immediate Reaction. Trigger: An attack knocks you prone. Effect: You stand up.Augment 1: You cannot be knocked prone and you can ignore forced movement until the end of your next turn.' });
// ID_FMP_MAGIC_ITEM_9630
const AGGRESSIVE = item('Staff of Aggressive Thoughts +1', 1, { Enhancement: '+1 attack rolls and damage rolls',
  Power: "Power (Daily • Augmentable): Free Action. Trigger: You hit an enemy within 3 squares of you with a force attack using this staff. Effect: You push each enemy adjacent to you a number of squares equal to the staff 's enhancement bonus.Augment 1: You gain resistance to all damage equal to 3 + your Wisdom modifier until the end of your next turn." });
// ID_FMP_MAGIC_ITEM_9636
const BITTER = item('Staff of Bitter Dismissal +2', 2, { Enhancement: '+2 attack rolls and damage rolls',
  Power: "Power (Daily • Augmentable, Teleportation): Free Action. Trigger: You hit an enemy within 3 squares of you with a force attack using this staff. Effect: You teleport the target a number of squares equal to the staff's enhancement bonus.Augment 1: Before you teleport the target, you slide each enemy within 3 squares of the target 1 square toward it." });
// ID_FMP_MAGIC_ITEM_8865
const ADAPTABLE_MIND = item('Staff of the Adaptable Mind +1', 1, { Enhancement: '+1 attack rolls and damage rolls', Property: 'You gain a +1 item bonus to Perception checks.',
  Power: "Power (Daily • Augmentable): Immediate Interrupt. Trigger: An enemy hits you. Effect: You gain resistance to all damage equal to 5 + the staff 's enhancement bonus until the start of your next turn. Augment 1: Each ally adjacent to you also gains the resistance until the start of your next turn." });
// ID_FMP_MAGIC_ITEM_8654
const PSYCHOKINETIC = item('Psychokinetic Weapon +1', 1, { Enhancement: '+1 attack rolls and damage rolls',
  Power: "Power (Encounter • Augmentable): Standard Action. Make a ranged basic attack using this weapon, even if it doesn't have the light thrown or the heavy thrown property. If the weapon doesn't have a range specified, its range is 5/10 for this attack. The weapon returns to your hand after the attack.Augment 2: The attack deals 1[W] extra damage." });
// ID_FMP_MAGIC_ITEM_9757
const GHOST_DANCE = item('Ghost Dance Weapon +1', 1, { Enhancement: '+1 attack rolls and damage rolls',
  Power: "Power (Daily • Augmentable): Immediate Reaction. Trigger: You take damage from a melee attack by an enemy marked by you. Effect: Make a melee basic attack using this weapon against the triggering enemy. You then shift a number of squares equal to the weapon's enhancement bonus. Augment 2: The attack deals 1[W] extra damage." });

const tierOf = (d: PowerDef, cost: number) => d.trigger?.then.augments?.find(a => a.cost === cost);
const kinds = (fx: Effect[] | undefined) => (fx ?? []).map(e => e.kind);

// ── the trigger heads ───────────────────────────────────────────────────────────────────────────────────────────────

test('the item heads: "An enemy attack hits / targets your Will", "An attack knocks you prone", "A creature teleports to a square adjacent to you"', () => {
  assert.deepEqual(parseTriggerText('An enemy attack hits your Will.'), { when: 'hit', who: 'enemy', filter: { vs: ['will'] } });
  assert.deepEqual(parseTriggerText('An enemy attack targets your Will.'), { when: 'attacked', who: 'enemy', filter: { vs: ['will'] } });
  assert.deepEqual(parseTriggerText('An attack knocks you prone.'), { when: 'conditionApplied', who: 'self', filter: { condition: ['prone'] } });
  assert.deepEqual(parseTriggerText('A creature teleports to a square adjacent to you.'), { when: 'moved', who: 'any', filter: { moveMode: ['teleport'], endAdjacent: true } });
  assert.deepEqual(parseTriggerText('You take damage from a melee attack by an enemy marked by you.'),
    { when: 'takesDamage', who: 'self', filter: { fromAttack: true, byEnemy: true, attackKind: ['melee'], onlyIfMarkedByMe: true } });
  assert.deepEqual(parseTriggerText('You move more than 3 squares.'), { when: 'moved', who: 'self', filter: { movedAtLeast: 4 } });
  // The owner's own attack about to be made is not an enemy attacking the owner (it had read as `attacked`).
  assert.equal(parseTriggerText('You would make a melee attack against a target with partial concealment or superior concealment.'), null);
});

// ── compiled shapes ─────────────────────────────────────────────────────────────────────────────────────────────────

test('Phrenic Armor: the burst is the trigger\'s own, the penalty is against the wearer only, the tier is burst 2', () => {
  const c = compileItem(PHRENIC, CTX);
  assert.deepEqual(c.notAutomated, []);
  const t = c.powers[0].def.trigger!;
  assert.deepEqual(t.filter, { vs: ['will'] });
  assert.deepEqual(t.then.area, { kind: 'closeBurst', size: 1 });
  const pen = t.then.effects!.find(e => e.kind === 'modifier');
  assert.deepEqual(pen && pen.kind === 'modifier' ? pen.modifier.against : null, { vsCreature: 'source' });
  assert.deepEqual(tierOf(c.powers[0].def, 1)?.area, { kind: 'closeBurst', size: 2 });
});

test('Bolstering Weapon: "You and each ally in a close burst 1" reaches the wielder too; the tier is burst 2', () => {
  const d = def(BOLSTERING);
  const t = d.trigger!;
  assert.deepEqual(t.then.area, { kind: 'closeBurst', size: 1 });
  assert.deepEqual(t.then.effects!.map(e => (e as { who?: string }).who), ['eachAllyInArea', 'self']);
  assert.deepEqual(tierOf(d, 1)?.area, { kind: 'closeBurst', size: 2 });
});

test('Staff of Scourging Revelation: burst 1, tier burst 2; nothing about the power noted', () => {
  const c = compileItem(SCOURGING, CTX);
  assert.ok(!c.notAutomated.some(n => /burst/i.test(n)), c.notAutomated.join(' | '));
  assert.deepEqual(tierOf(c.powers[0].def, 1)?.area, { kind: 'closeBurst', size: 2 });
});

test('Anchoring Armor: the teleport beside the wearer is the trigger; the tier replaces the timed conditions with one save', () => {
  const c = compileItem(ANCHORING, CTX);
  assert.deepEqual(c.notAutomated, []);
  const d = c.powers[0].def;
  assert.equal(d.trigger?.when, 'moved');
  const tier = tierOf(d, 1)!;
  assert.deepEqual(kinds(tier.effects), ['saveGroup']);
  const g = tier.effects![0];
  assert.ok(g.kind === 'saveGroup' && g.who === 'triggering' && (g.effects ?? []).every(e => e.kind === 'condition' && e.duration === 'saveEnds'), JSON.stringify(g));
});

test('Armor of Adaptable Resistance: the property is the stamp\'s; the power moves resist 5 to the triggering type; the tier 10 until the next turn ends', () => {
  const c = compileItem(ADAPTABLE_RESIST, CTX);
  assert.deepEqual(c.notAutomated, [], c.notAutomated.join(' | '));
  const d = c.powers[0].def;
  assert.equal(d.trigger?.when, 'takesDamage');
  assert.deepEqual(d.trigger?.then.effects?.[0], { kind: 'resist', value: 5, type: 'triggering', duration: 'encounter', who: 'self' });
  const tier = tierOf(d, 1)!;
  assert.ok(tier.effects!.some(e => e.kind === 'resist' && e.value === 10 && e.duration === 'eont'), JSON.stringify(tier));
});

test('Armor of Transport: the tier teleports the allies along after the wearer', () => {
  const c = compileItem(TRANSPORT, CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(kinds(tierOf(c.powers[0].def, 1)?.effects), ['teleport', 'teleportAlliesAlong']);
});

test('Diadem of Exquisite Communication: "whichever is highest" is the highest modifier (Int 18 → +4); the head targets Will only', () => {
  const d = def(DIADEM);
  assert.deepEqual(d.trigger?.filter, { vs: ['will'] });
  const dmg = tierOf(d, 1)?.effects?.find(e => e.kind === 'damage');
  assert.ok(dmg && dmg.kind === 'damage' && dmg.damage.ability === 'int', JSON.stringify(dmg));
});

test("Nightmare's Keen Senses: a no-action use before the owner's own melee attack — the waiver, and the tier's combat advantage, for one attack", () => {
  const c = compileItem(KEEN, CTX);
  assert.ok(!c.notAutomated.some(n => /concealment|combat advantage|trigger/i.test(n)), c.notAutomated.join(' | '));
  const d = c.powers[0].def;
  assert.equal(d.trigger, undefined);
  assert.equal(d.action, 'none');
  assert.deepEqual(d.effect.map(e => e.kind === 'modifier' ? [e.modifier.applies, e.modifier.value, e.oneUse] : null), [['ignoreConcealment', 2, true]]);
  assert.deepEqual(d.augments?.[0].effect?.map(e => e.kind === 'modifier' ? e.modifier.applies : null), ['ignoreConcealment', 'combatAdvantage']);
});

test("Nightmare's Unseeing Stance: blinded with blindsight 5 for the stance; the tier blindsight 10", () => {
  const c = compileItem(UNSEEING, CTX);
  assert.deepEqual(c.notAutomated, []);
  const d = c.powers[0].def;
  const sense = (fx: Effect[] | undefined) => (fx ?? []).filter(e => e.kind === 'condition' && e.condition === 'custom').map(e => e.kind === 'condition' ? e.data?.senseRange : null);
  assert.deepEqual(sense(d.effect), [5]);
  assert.deepEqual(sense(d.augments?.[0].effect), [10]);
});

test('Nimble Shoes: prone landing is the trigger; the tier adds prone immunity and no forced movement', () => {
  const d = def(NIMBLE);
  assert.deepEqual({ when: d.trigger?.when, filter: d.trigger?.filter }, { when: 'conditionApplied', filter: { condition: ['prone'] } });
  const tier = tierOf(d, 1)!;
  assert.ok(tier.effects!.some(e => e.kind === 'restrict' && (e.immuneTo ?? []).includes('prone')), JSON.stringify(tier));
  assert.ok(tier.effects!.some(e => e.kind === 'condition' && e.condition === 'noForcedMove'), JSON.stringify(tier));
});

test('Staff of Aggressive Thoughts: "3 + your Wisdom modifier" is 6 (Wis 16), nothing left noted', () => {
  const c = compileItem(AGGRESSIVE, CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.ok(tierOf(c.powers[0].def, 1)!.effects!.some(e => e.kind === 'resist' && e.value === 6 && e.type === 'all'));
});

test('Staff of Bitter Dismissal: the tier slides the enemies toward the target BEFORE the teleport', () => {
  const c = compileItem(BITTER, CTX);
  assert.deepEqual(c.notAutomated, []);
  const fx = tierOf(c.powers[0].def, 1)!.effects!;
  assert.deepEqual(kinds(fx), ['forcedMove', 'teleport']);
  assert.ok(fx[0].kind === 'forcedMove' && fx[0].destination === 'towardTarget');
});

test('Staff of the Adaptable Mind: the tier gives each adjacent ally the same resistance', () => {
  const c = compileItem(ADAPTABLE_MIND, CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.ok(tierOf(c.powers[0].def, 1)!.effects!.some(e => e.kind === 'resist' && e.value === 6 && e.who === 'eachAdjacentAlly'));
});

test('Psychokinetic and Ghost Dance: the tier\'s 1[W] rides the basic attack\'s hit (usePower.onHit); Ghost Dance swings at the triggering enemy with its own weapon', () => {
  const psy = compileItem(PSYCHOKINETIC, CTX).powers[0].def;
  const use = psy.augments?.[0].effect?.find(e => e.kind === 'usePower');
  assert.ok(use && use.kind === 'usePower' && use.onHit?.[0]?.kind === 'damage', JSON.stringify(psy.augments));
  assert.ok(!psy.augments?.[0].effect?.some(e => e.kind === 'damage'), 'no damage beside the swing');
  const gd = compileItem(GHOST_DANCE, CTX);
  assert.ok(!gd.notAutomated.some(n => /triggering enemy|1\[W\]|trigger not understood: You take damage/i.test(n)), gd.notAutomated.join(' | '));
  const t = gd.powers[0].def.trigger!;
  assert.equal(t.when, 'takesDamage');
  const swing = t.then.effects!.find(e => e.kind === 'usePower');
  assert.ok(swing && swing.kind === 'usePower' && swing.who === 'triggering' && swing.withItem === 'Ghost Dance Weapon +1');
});

// ── in play ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function phrenicRun() {
  const armor = def(PHRENIC);
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('psion', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, controller: 'player:p', powers: [mba(8), armor], powerPoints: 4, maxHp: 80, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [monsterAttack('Mind Spike', 30, 'will', '1d4', { basic: 'melee' })] }),
    monster('orcB', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 80 }),
    monster('orcC', { pos: { x: 9, y: 4, elev: 0 }, initiativeBonus: 5, maxHp: 80 }),
  ] }));
  r.start(); r.untilTurn('orcA');
  return { r, armor };
}

test('in play: Phrenic Armor answered at the base — the enemy beside the wearer takes 4, the one two squares off does not', () => {
  const { r, armor } = phrenicRun();
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['psion'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'psion' && 'options' in d);
  assert.ok(win, r.state.pendingDecisions.map(d => d.kind).join(','));
  r.do({ type: 'React', actorId: 'psion', decisionId: win!.id, powerId: armor.id });
  assert.equal(r.at('orcA').hp, 80 - 4);
  assert.equal(r.at('orcB').hp, 80);
  assert.equal(r.at('psion').powers.find(p => p.def.id === armor.id)?.expended, true);
});

test('in play: Phrenic Armor at 1 power point — the burst 2 reaches the second orc; one point paid', () => {
  const { r, armor } = phrenicRun();
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['psion'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'psion' && 'options' in d)!;
  r.do({ type: 'React', actorId: 'psion', decisionId: win.id, powerId: armor.id, augment: 1 });
  assert.equal(r.at('orcA').hp, 80 - 4);
  assert.equal(r.at('orcB').hp, 80 - 4);
  assert.equal(r.at('orcC').hp, 80);
  assert.equal(r.at('psion').usage.pools?.pp, 3);
});

test('in play: Anchoring Armor — an orc teleporting in beside the wearer is immobilized and cannot teleport', () => {
  const armor = def(ANCHORING);
  const step = power({ name: 'Shadow Step', action: 'move', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
    effect: [{ kind: 'teleport', squares: 10, who: 'self', destination: 'adjacentToTarget' }] });
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('fighter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, powers: [mba(8), armor] }),
    monster('orc', { pos: { x: 10, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [step] }),
  ] }));
  r.start(); r.untilTurn('orc');
  r.do({ type: 'UsePower', actorId: 'orc', powerId: step.id, targetIds: ['fighter'] });
  const orc = r.at('orc');
  if (Math.max(Math.abs(orc.pos.x - 4), Math.abs(orc.pos.y - 4)) === 1) {
    assert.ok(orc.conditions.some(c => c.kind === 'immobilized'), JSON.stringify(orc.conditions.map(c => c.kind)));
    assert.ok(orc.conditions.some(c => c.kind === 'cannotTeleport'));
    assert.equal(r.at('fighter').powers.find(p => p.def.id === armor.id)?.expended, true);
  } else {
    assert.fail(`the orc did not land beside the fighter: ${JSON.stringify(orc.pos)}`);
  }
});

test('in play: Armor of Transport at 1 point — the ally beside the wearer\'s old square lands beside the new one', () => {
  const armor = def(TRANSPORT);
  const r = runner(encounter({ battlefield: arena(16, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('psion', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, controller: 'player:p', powers: [mba(8), armor], powerPoints: 2, maxHp: 80, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    pc('ally', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 2 }),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80 }),
  ] }));
  r.start(); r.untilTurn('orc');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['psion'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'psion' && 'options' in d)!;
  r.do({ type: 'React', actorId: 'psion', decisionId: win.id, powerId: armor.id, augment: 1 });
  for (let i = 0; i < 3; i++) {
    const d = r.state.pendingDecisions.find(x => x.forId === 'psion' && x.kind === 'moveDestination');
    if (!d || d.kind !== 'moveDestination') break;
    const far = d.candidates.find(c => Math.max(Math.abs(c.x - 4), Math.abs(c.y - 4)) >= 4) ?? d.candidates[d.candidates.length - 1];
    r.do({ type: 'ChooseMoveDestination', actorId: 'psion', decisionId: d.id, cell: far });
  }
  const p = r.at('psion').pos, a = r.at('ally').pos;
  assert.notDeepEqual({ x: p.x, y: p.y }, { x: 4, y: 4 }, 'the psion teleported');
  assert.equal(Math.max(Math.abs(p.x - a.x), Math.abs(p.y - a.y)), 1, `the ally went along: psion ${JSON.stringify(p)} ally ${JSON.stringify(a)}`);
});

test('in play: Armor of Adaptable Resistance — fire damage moves the armor\'s resist 5 cold to fire for the encounter', () => {
  const armor = def(ADAPTABLE_RESIST);
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('fighter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, powers: [mba(8), armor], maxHp: 80, resist: [{ type: 'cold', value: 5 }] } as never),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [monsterAttack('Flame Slam', 30, 'ac', '10', { basic: 'melee', keywords: ['fire'] })] }),
  ] }));
  r.start(); r.untilTurn('orc');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['fighter'] });
  assert.equal(r.at('fighter').hp, 80 - 10, 'the first fire hit lands whole (a reaction)');
  assert.equal(r.at('fighter').powers.find(p => p.def.id === armor.id)?.expended, true);
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fighter', effect: { kind: 'damage', damage: { flat: 10, type: ['fire'] } } });
  assert.equal(r.at('fighter').hp, 70 - 5, 'fire is resisted now');
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'fighter', effect: { kind: 'damage', damage: { flat: 10, type: ['cold'] } } });
  assert.equal(r.at('fighter').hp, 65 - 10, 'cold is not any more');
});

test("in play: Nightmare's Keen Senses at 1 point — combat advantage on the next melee attack only", () => {
  const keen = def(KEEN);
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('psion', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(8), keen], powerPoints: 2 }),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200 }),
  ] }));
  r.start(); r.untilTurn('psion');
  r.do({ type: 'UsePower', actorId: 'psion', powerId: keen.id, options: { augment: 1 } });
  assert.equal(r.at('psion').usage.pools?.pp, 1);
  r.d20(10);
  const first = r.do({ type: 'UsePower', actorId: 'psion', powerId: r.at('psion').powers[0].def.id, targetIds: ['orc'] });
  assert.equal(evs(first, 'AttackResolved')[0]?.ca, true, 'combat advantage on the first melee attack');
  assert.ok(!r.at('psion').conditions.some(c => c.kind === 'modifier' && JSON.stringify(c.data).includes('combatAdvantage')), 'spent by the attack');
  r.do({ type: 'SpendActionPoint', actorId: 'psion' });
  r.d20(10);
  const second = r.do({ type: 'UsePower', actorId: 'psion', powerId: r.at('psion').powers[0].def.id, targetIds: ['orc'] });
  assert.equal(evs(second, 'AttackResolved')[0]?.ca, false, 'not on the second');
});

test("in play: Nightmare's Unseeing Stance — blinded, but the wearer perceives the orc within 5 (no total concealment from blindness)", async () => {
  const { specialSenseSees } = await import('../../src/combat/geometry.js');
  const stance = def(UNSEEING);
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('psion', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(8), stance], powerPoints: 2 }),
    monster('near', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 1 }),
    monster('far', { pos: { x: 11, y: 4, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start(); r.untilTurn('psion');
  r.do({ type: 'UsePower', actorId: 'psion', powerId: stance.id });
  const psion = r.at('psion');
  assert.ok(psion.conditions.some(c => c.kind === 'blinded'));
  assert.equal(specialSenseSees(psion, r.at('near')).obscured, true);
  assert.equal(specialSenseSees(psion, r.at('far')).obscured, false);
});

test('in play: Ghost Dance Weapon — the marked orc\'s melee damage sets off the basic attack at the orc; at 2 points a hit adds 1[W]', () => {
  const gd = def(GHOST_DANCE);
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('fighter', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, controller: 'player:p', powers: [mba(30, '4'), gd], powerPoints: 2, maxHp: 80, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'fighter', targetId: 'orc', effect: { kind: 'mark', duration: 'encounter', who: 'target' } } as never);
  r.untilTurn('orc');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['fighter'] });
  let win = r.state.pendingDecisions.find(d => d.forId === 'fighter' && 'options' in d);
  for (let i = 0; i < 3 && win && !(win as { options: Array<{ powerId: string }> }).options.some(o => o.powerId === gd.id); i++) {
    r.do({ type: 'DeclineReaction', actorId: 'fighter', decisionId: win.id });
    win = r.state.pendingDecisions.find(d => d.forId === 'fighter' && 'options' in d);
  }
  assert.ok(win, `a window for the fighter: ${r.state.pendingDecisions.map(d => d.kind).join(',')} marks=${r.at('orc').marks.markedBy}`);
  r.d20(15);
  r.do({ type: 'React', actorId: 'fighter', decisionId: win!.id, powerId: gd.id, augment: 1 });
  const lost = 80 - r.at('orc').hp;
  assert.ok(lost > 4, `the swing plus its 1[W]: lost ${lost}`);
});

test('in play: Bolstering Weapon at 1 point — +2 to saves for the wielder and the allies within 2; only the bloodied ally spends a surge', () => {
  const w = def(BOLSTERING);
  const tier = w.trigger!.then.augments![0];
  assert.ok(tier.effects!.some(e => e.kind === 'heal' && e.onlyBloodied), JSON.stringify(tier.effects));
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('ftr', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, controller: 'player:f', powers: [mba(30, '5', { name: 'Bolstering Weapon +3 swing' }), w], powerPoints: 2,
      weapon: { name: 'Bolstering Weapon +3', dieExpr: '1d8', groups: ['heavy blade'], properties: [], enhancement: 3 } }),
    pc('hurt', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 2, maxHp: 40, surgeValue: 10 }),
    pc('fine', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 3, maxHp: 40, surgeValue: 10 }),
    monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hurt', effect: { kind: 'damage', damage: { flat: 25, type: [] } } });
  r.untilTurn('ftr');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'ftr', powerId: r.at('ftr').powers[0].def.id, targetIds: ['orc'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'ftr' && 'options' in d) as { id: string; options: Array<{ powerId: string; augment?: number }> } | undefined;
  assert.ok(win?.options.some(o => o.powerId === w.id && o.augment === 1), JSON.stringify(win?.options));
  const fineSurges = r.at('fine').surges;
  r.do({ type: 'React', actorId: 'ftr', decisionId: win!.id, powerId: w.id, augment: 1 });
  assert.equal(r.at('hurt').hp, 15 + 10, 'the bloodied ally spent a surge');
  assert.equal(r.at('fine').surges, fineSurges, 'the unhurt ally kept its surges');
  const saveBonus = (id: string) => r.at(id).conditions.some(c => c.kind === 'modifier' && JSON.stringify(c.data).includes('"applies":"save"'));
  assert.ok(saveBonus('ftr') && saveBonus('hurt') && saveBonus('fine'), 'the +2 to saves on all three');
});
