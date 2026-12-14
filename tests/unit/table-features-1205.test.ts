/**
 * 0.8.363 (rwRO9d6l — Nature's Wrath; sTxamgem — Shadow Walk and the other features with no button): the
 * campaign table's Features group, read from the delve's own feature compiler (shared compileFeature + featureOverrides)
 * — a warden, a warlock, a ranger and a rogue, with the compendium's own texts (local compendium, 2026-12-05).
 *
 * The compiler is imported from source (the client's `@heroic4e/shared` is the built package, rebuilt at release).
 *
 * Run: node --import tsx --test tests/unit/table-features-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../packages/shared/src/combat/compileFeature.ts';
import { tableFeaturesFrom, type TableFeatureSource } from '../../packages/client/src/utils/tableFeatures.ts';

const T = {
  naturesWrath: "Once during each of your turns, you can mark each adjacent enemy as a free action. This mark lasts until the end of your next turn.\rIn addition, you gain the warden's fury and warden's grasp powers. You can use these powers against enemies to prevent them from harming those you protect.",
  fontOfLife: 'At the start of your turn, you can make a saving throw against one effect that a save can end. On a save, the effect immediately ends, preventing it from affecting you on your current turn.',
  shadowWalk: 'During your turn, if you move 3 or more squares away from where you started your turn, you gain partial concealment until the end of your next turn.',
  warlocksCurse: "Once per turn you can use the Warlock's Curse power.",
  huntersQuarry: "Once per turn, you can use your Hunter's Quarry power.",
  primeShot: 'If none of your allies are nearer to your target than you are, you receive a +1 bonus to ranged attack rolls against that target.',
  sneakAttack: 'When you make an attack with a light blade, a hand crossbow, a shortbow, or a sling and hit an enemy granting combat advantage to you, that enemy takes extra damage based on your level (see the Sneak Attack table). You can deal this extra damage only once per turn.',
  firstStrike: 'At the start of an encounter, you have combat advantage against any creatures that have not yet acted in that encounter.',
  artfulDodger: 'You gain a bonus to AC equal to your Charisma modifier against opportunity attacks.',
};

function group(className: string, feats: Array<[string, string]>, barNames: string[] = [], level = 1) {
  const abilities = { str: 16, con: 16, dex: 16, int: 10, wis: 14, cha: 14 };
  const compiled = feats.map(([name, text], i) => {
    const source: TableFeatureSource = { id: `F${i}`, name, kind: 'classFeature', text };
    return { source, c: compileFeature({ ...source }, { level, abilities, className }) };
  });
  return tableFeaturesFrom(compiled, barNames);
}

test("warden: Nature's Wrath is a free-action button on your own turn that marks each adjacent enemy until the end of your next turn", () => {
  const g = group('warden', [["Nature's Wrath", T.naturesWrath], ['Font of Life', T.fontOfLife]]);
  const nw = g.find(f => f.name === "Nature's Wrath");
  assert.ok(nw);
  assert.equal(nw.action, 'Free Action');
  assert.equal(nw.ownTurnOnly, true);
  assert.deepEqual(nw.effects, [{ conditionId: 'marked', who: 'eachAdjacentEnemy', duration: 'untilEndOfNextTurn' }]);
  // Font of Life gives the warden something to do at the start of a turn the compiler does not seat: a logged button.
  const fol = g.find(f => f.name === 'Font of Life');
  assert.ok(fol);
  assert.deepEqual(fol.effects, []);
});

test("warlock: Shadow Walk lays partial concealment on the warlock until the end of its next turn; Warlock's Curse curses the target", () => {
  const g = group('warlock', [['Shadow Walk', T.shadowWalk], ["Warlock's Curse", T.warlocksCurse]]);
  const sw = g.find(f => f.name === 'Shadow Walk');
  assert.ok(sw);
  assert.deepEqual(sw.effects, [{ conditionId: 'concealed', customLabel: 'Concealed (partial concealment)', who: 'self', duration: 'untilEndOfNextTurn' }]);
  assert.match(sw.when ?? '', /3 or more squares/);
  const wc = g.find(f => f.name === "Warlock's Curse");
  assert.ok(wc);
  assert.equal(wc.action, 'Minor Action');
  assert.deepEqual(wc.effects, [{ conditionId: 'curse', who: 'target', duration: 'encounter' }]);
  // When the sheet already lists Warlock's Curse as a power (a granted power), it stays a power and is not repeated.
  assert.equal(group('warlock', [["Warlock's Curse", T.warlocksCurse]], ["Warlock's Curse"]).length, 0);
});

test("ranger: Hunter's Quarry designates the target; Prime Shot (a passive bonus) is not a button", () => {
  const g = group('ranger', [["Hunter's Quarry", T.huntersQuarry], ['Prime Shot', T.primeShot]]);
  assert.deepEqual(g.map(f => f.name), ["Hunter's Quarry"]);
  assert.deepEqual(g[0].effects, [{ conditionId: 'quarry', who: 'target', duration: 'encounter' }]);
});

test('rogue: Sneak Attack rolls its dice once per turn (2d6, 3d6 from 11th); First Strike and Artful Dodger are passive', () => {
  const g = group('rogue', [['Sneak Attack', T.sneakAttack], ['First Strike', T.firstStrike], ['Artful Dodger', T.artfulDodger]]);
  assert.deepEqual(g.map(f => f.name), ['Sneak Attack']);
  assert.equal(g[0].dice, '2d6');
  assert.equal(g[0].usage, 'Once per turn');
  assert.deepEqual(g[0].effects, []);
  assert.equal(group('rogue', [['Sneak Attack', T.sneakAttack]], [], 11)[0].dice, '3d6');
});
