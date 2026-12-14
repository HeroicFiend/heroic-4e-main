/**
 * 0.8.349 (lane D-ITEMS) — the psionic items' "Augment N:" tiers (Psyweave Cloak and its family: 51 base items print
 * the tiers inside the power block as deltas on the base use). Card text as production prints it
 * (https://heroic4e.com/api/entries/<id>, checked 2026-11-03).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-items-1103-augments.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { itemAugmentLine, splitItemAugments } from '../../src/combat/readers/items-1103.js';
import { arena, encounter, mba, monster, monsterAttack, pc, runner } from './harness.js';

const CTX = { level: 10, abilities: { str: 10, con: 14, dex: 12, int: 18, wis: 16, cha: 12 }, weaponDieExpr: '1d8', className: 'psion' };
const item = (name: string, enhancement: number, fields: Record<string, string>): ItemInput => ({
  id: `it-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, enhancement, level: 10, fields, hasBuilderRules: true,
});

// ID_FMP_MAGIC_ITEM_9674 (Psyweave Cloak +1)
const PSYWEAVE = item('Psyweave Cloak', 1, {
  Enhancement: '+1 Fortitude, Reflex, and Will',
  Power: 'Power (Daily • Augmentable): Minor Action. You gain resist 5 to all damage until the start of your next turn.Augment 1: Increase the resistance by 5.',
});
// ID_FMP_MAGIC_ITEM_8562 (Feedback Armor +1)
const FEEDBACK = item('Feedback Armor', 1, {
  Enhancement: '+1 AC',
  Power: 'Power (Daily • Augmentable, Psychic): Free Action. Trigger: You use a psychic power. Effect: Each creature adjacent to you takes 1d6 psychic damage and is pushed 1 square. Augment 2: The psychic damage increases to 2d6. Augment 4: The psychic damage increases to 3d6.',
});
// ID_FMP_MAGIC_ITEM_8574 (Gleaming Armor +1)
const GLEAMING = item('Gleaming Armor', 1, {
  Enhancement: '+1 AC',
  Power: 'Power (Encounter • Augmentable): Immediate Reaction. Trigger: You take damage from an attack. Effect: You gain concealment until the end of your next turn. Augment 1: You regain the use of this power.',
});
// ID_FMP_MAGIC_ITEM_9576 (Blink Shirt +2)
const BLINK = item('Blink Shirt', 2, {
  Enhancement: '+2 AC',
  Power: "Power (Daily • Augmentable, Teleportation): Immediate Reaction. Trigger: An enemy misses you with an attack. Effect: You teleport a number of squares equal to 2 + the armor's enhancement bonus.Augment 1: You regain the use of this power but cannot augment it again during this encounter.",
});
// ID_FMP_MAGIC_ITEM_8672 (Thoughtspike Weapon +1)
const THOUGHTSPIKE = item('Thoughtspike Weapon', 1, {
  Enhancement: '+1 attack rolls and damage rolls',
  Power: "Power (Daily • Augmentable, Psychic): Free Action. Trigger: You hit an enemy with an attack using this weapon. Effect: Each enemy marked by you takes psychic damage equal to the weapon's enhancement bonus.Augment 2: The psychic damage equals 1d10 + the weapon's enhancement bonus.",
});
// ID_FMP_MAGIC_ITEM_9591 (Phrenic Armor +1)
const PHRENIC = item('Phrenic Armor', 1, {
  Enhancement: '+1 AC',
  Power: "Power (Daily • Augmentable, Psychic): Immediate Reaction. Trigger: An enemy attack hits your Will. Effect: Each enemy in a close burst 1 centered on you takes psychic damage equal to 3 + the armor's enhancement bonus and a –2 penalty to attack rolls for attacks that include you as the target until the end of your next turn.Augment 1: The size of the burst increases to 2.",
});

test('the tier heads come off the block: "turn.Augment 1:", " Augment 2 (Psychic):", two tiers in one line', () => {
  assert.deepEqual(splitItemAugments('You gain resist 5 to all damage until the start of your next turn.Augment 1: Increase the resistance by 5.'),
    { base: 'You gain resist 5 to all damage until the start of your next turn.', tiers: [{ cost: 1, text: 'Increase the resistance by 5.' }] });
  const two = splitItemAugments('Each creature adjacent to you takes 1d6 psychic damage. Augment 2: The psychic damage increases to 2d6. Augment 4: The psychic damage increases to 3d6.');
  assert.deepEqual(two.tiers.map(t => [t.cost, t.text]), [[2, 'The psychic damage increases to 2d6.'], [4, 'The psychic damage increases to 3d6.']]);
  const kw = splitItemAugments('The triggering enemy grants you combat advantage until the end of your next turn.Augment 1 (Psychic): The enemy also takes psychic damage.');
  assert.equal(kw.tiers[0].keyword, 'Psychic');
  assert.deepEqual(splitItemAugments('No tier here.'), { base: 'No tier here.', tiers: [] });
});

test('the delta shapes rewrite the base line; an added sentence joins it; a restated one replaces it', () => {
  const line = (base: string, text: string) => itemAugmentLine(base, { cost: 1, text })?.fields.Effect;
  assert.equal(line('You gain resist 5 to all damage until the start of your next turn.', 'Increase the resistance by 5.'), 'You gain resist 10 to all damage until the start of your next turn.');
  assert.equal(line('Until the start of your next turn, you gain a +2 bonus to the defense that the triggering enemy hit.', 'The bonus increases to +5.'), 'Until the start of your next turn, you gain a +5 bonus to the defense that the triggering enemy hit.');
  assert.equal(line('Each enemy in a close burst 1 centered on you gains vulnerable 5 psychic (save ends).', 'The size of the burst increases to 2.'), 'Each enemy in a close burst 2 centered on you gains vulnerable 5 psychic (save ends).');
  assert.equal(line('The triggering enemy takes 1d6 damage.', 'The damage equals 1d10.'), 'The triggering enemy takes 1d10 damage.');
  assert.equal(line('You gain 15 temporary hit points and shift 1 square.', 'You gain double the number of temporary hit points.'), 'You gain 30 temporary hit points and shift 1 square.');
  assert.equal(line('You are no longer immobilized, and you shift 1 square.', 'The number of squares you shift equals half your speed.'), 'You are no longer immobilized, and you shift a number of squares equal to half your speed.');
  assert.equal(line('You make a saving throw against one effect that a save can end.', 'You gain a +2 power bonus to the saving throw.'), 'You make a saving throw with a +2 power bonus against one effect that a save can end.');
  assert.equal(line('Until the end of your next turn, you have concealment against enemies.', 'You have total concealment instead of concealment.'), 'Until the end of your next turn, you have total concealment against enemies.');
  assert.equal(line('The enemy is also dazed until the end of your next turn.', 'The enemy is stunned until the end of your next turn, instead of dazed.'), 'The enemy is also stunned until the end of your next turn.');
  assert.equal(line('You are insubstantial until the end of your next turn.', 'You are also phasing until the end of your next turn.'), 'You are insubstantial until the end of your next turn. You are also phasing until the end of your next turn.');
  assert.equal(line('The triggering enemy takes a –2 penalty to attack rolls for attacks that include you as a target until the end of your next turn.', 'The triggering enemy takes a –2 penalty to attack rolls (save ends).'), 'The triggering enemy takes a –2 penalty to attack rolls (save ends).');
  // A delta whose anchor is ambiguous (two resistances) is not guessed: the sentence stays its own.
  assert.equal(line('You gain resist 5 fire and resist 5 cold.', 'Increase the resistance by 5.'), 'You gain resist 5 fire and resist 5 cold. Increase the resistance by 5.');
});

test('Psyweave Cloak: the base use resists 5, the 1-point tier 10; nothing noted', () => {
  const c = compileItem(PSYWEAVE, CTX);
  assert.deepEqual(c.notAutomated, []);
  const def = c.powers[0].def;
  assert.deepEqual(def.effect.map(e => e.kind === 'resist' ? e.value : null), [5]);
  assert.equal(def.augments?.length, 1);
  assert.equal(def.augments![0].cost, 1);
  assert.deepEqual(def.augments![0].effect!.map(e => e.kind === 'resist' ? e.value : null), [10]);
  assert.deepEqual(def.usage, { kind: 'itemDaily' });
});

test('Feedback Armor: two tiers on the trigger (2 and 4 points), the damage 2d6 and 3d6', () => {
  const def = compileItem(FEEDBACK, CTX).powers[0].def;
  const tiers = def.trigger?.then.augments ?? [];
  assert.deepEqual(tiers.map(t => t.cost), [2, 4]);
  const dice = (fx: typeof def.effect) => fx.map(e => e.kind === 'damage' ? e.damage.dice : null).filter(Boolean);
  assert.deepEqual(tiers.map(t => dice(t.effects ?? [])), [['2d6'], ['3d6']]);
  assert.deepEqual(dice(def.trigger!.then.effects ?? []), ['1d6']);
});

test('Gleaming Armor: the base use no longer regains itself; the 1-point tier does; an encounter item use is not a pool draw', () => {
  const def = compileItem(GLEAMING, CTX).powers[0].def;
  assert.ok(!(def.trigger?.then.effects ?? []).some(e => e.kind === 'regainPower'), JSON.stringify(def.trigger?.then.effects));
  assert.deepEqual(def.usage, { kind: 'encounter' });
  const tier = def.trigger?.then.augments?.[0];
  assert.equal(tier?.cost, 1);
  assert.ok(tier?.effects?.some(e => e.kind === 'regainPower' && e.which === 'this'), JSON.stringify(tier));
});

test('"1d10 + the weapon\'s enhancement bonus" folds to 1d10+1 (it had read 1d11)', () => {
  const def = compileItem(THOUGHTSPIKE, CTX).powers[0].def;
  const dmg = def.trigger?.then.augments?.[0].effects?.find(e => e.kind === 'damage');
  assert.equal(dmg && dmg.kind === 'damage' ? dmg.damage.dice : null, '1d10+1');
});

test('Phrenic Armor: the body\'s close burst 1 is the trigger\'s own burst; the tier offers burst 2 (0.8.351 O-ITEMS — it was said, not offered)', () => {
  const c = compileItem(PHRENIC, CTX);
  assert.deepEqual(c.notAutomated, []);
  const t = c.powers[0].def.trigger!;
  assert.deepEqual(t.then.area, { kind: 'closeBurst', size: 1 });
  assert.deepEqual(t.then.augments?.map(a => [a.cost, a.area]), [[1, { kind: 'closeBurst', size: 2 }]]);
});

// ── in play ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('in play: Psyweave Cloak used at 1 power point — resist 10 all, one point paid', () => {
  const cloak = compileItem(PSYWEAVE, CTX).powers[0].def;
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('psion', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8), cloak], powerPoints: 3 }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start(); r.untilTurn('psion');
  r.do({ type: 'UsePower', actorId: 'psion', powerId: cloak.id, options: { augment: 1 } });
  const psion = r.at('psion');
  assert.equal(psion.usage.pools?.pp, 2);
  const resist = psion.conditions.filter(c => c.kind === 'resist').map(c => JSON.stringify(c.data ?? c));
  assert.ok(resist.some(x => /10/.test(x)), `resist 10: ${resist.join(' | ')}`);
});

test('in play: Psyweave Cloak at 1 point with no power points left is refused', () => {
  const cloak = compileItem(PSYWEAVE, CTX).powers[0].def;
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('fighter', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(8), cloak] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start(); r.untilTurn('fighter');
  const res = r.tryDo({ type: 'UsePower', actorId: 'fighter', powerId: cloak.id, options: { augment: 1 } });
  assert.equal(res.legality.legal, false);
});

function blinkRun() {
  const shirt = compileItem(BLINK, CTX).powers[0].def;
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false }, combatants: [
    pc('psion', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, controller: 'player:p', powers: [mba(8), shirt], powerPoints: 4, defenses: { ac: 30, fort: 30, ref: 30, will: 30 } }),
    monster('orc', { pos: { x: 8, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [monsterAttack('Bolt', 8, 'ac', '1d8+3', { area: { kind: 'ranged', range: 20 }, basic: 'ranged' })] }),
  ] }));
  r.start(); r.untilTurn('orc');
  return { r, shirt };
}

test('in play: Blink Shirt — the 1-point tier is offered when an enemy misses; taking it regains the use, and the regained use is offered without the tier', () => {
  const { r, shirt } = blinkRun();
  r.d20(2);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['psion'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'psion' && 'options' in d);
  assert.ok(win && 'options' in win, `a window: ${r.state.pendingDecisions.map(d => d.kind).join(',')}`);
  const opts = (win as { options: Array<{ powerId: string; augment?: number }> }).options;
  assert.ok(opts.some(o => o.powerId === shirt.id && o.augment === 1), JSON.stringify(opts));
  r.do({ type: 'React', actorId: 'psion', decisionId: win!.id, powerId: shirt.id, augment: 1 });
  // the teleport destination (if asked) — take the first offered cell
  for (let i = 0; i < 3; i++) {
    const d = r.state.pendingDecisions.find(x => x.forId === 'psion');
    if (!d) break;
    if (d.kind === 'moveDestination') r.do({ type: 'ChooseMoveDestination', actorId: 'psion', decisionId: d.id, cell: (d as { candidates: Array<{ x: number; y: number }> }).candidates[0] });
    else break;
  }
  const psion = r.at('psion');
  assert.equal(psion.usage.pools?.pp, 3);
  assert.equal(psion.powers.find(p => p.def.id === shirt.id)?.expended, false, 'the use came back');
  assert.deepEqual(psion.history.noAugmentThisEncounter, [shirt.id]);
  // the next miss: the regained use is offered, its tier is not
  r.endTurn(); r.untilTurn('orc');
  r.d20(2);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['psion'] });
  const again = r.state.pendingDecisions.find(d => d.forId === 'psion' && 'options' in d) as { options: Array<{ powerId: string; augment?: number }> } | undefined;
  assert.ok(again?.options.some(o => o.powerId === shirt.id && !o.augment), JSON.stringify(again?.options));
  assert.ok(!again?.options.some(o => o.augment), JSON.stringify(again?.options));
});
