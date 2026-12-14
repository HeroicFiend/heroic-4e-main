/**
 * 0.8.363 (rA5d7pgd — "Situational attacks (e.g. from Form Dailies) should not show up unless they're usable").
 * Form of Winter's Herald Attack prints "Requirement: The power Form of Winter's Herald must be active in order to use
 * this power." (prod and local compendium, 2026-12-05). The bar folds such a card under its parent, read from the data.
 *
 * Over the local compendium the rule finds a parent for 252 powers (247 by the Requirement line, 5 by the parent's text
 * granting a "<parent> Attack" by name) and misses 2 that print the dependency: Fiery Lash (its parent, Fiery Nimbus, is a
 * class feature, not a power on the bar) and Primeval Raptor Attack (its Requirement names itself).
 *
 * Run: node --import tsx --test tests/unit/power-fold-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { parentOf, foldMap } from '../../packages/client/src/utils/powerFold.ts';

const WARDEN = [
  { id: 'wt', name: 'Weight of Earth' },
  { id: 'ts', name: 'Thorn Strike' },
  { id: 'fw', name: "Form of Winter's Herald", text: "You assume the form of Winter's Herald. Until the stance ends, … you can use Form of Winter's Herald Attack." },
  { id: 'fwa', name: "Form of Winter's Herald Attack", requirement: "The power Form of Winter's Herald must be active in order to use this power." },
  { id: 'rs', name: 'Roots of Stone' },
];

test("the warden's form attack folds under the form; nothing else folds", () => {
  const f = foldMap(WARDEN);
  assert.deepEqual([...f.parentOfChild], [['fwa', 'fw']]);
  assert.deepEqual(f.childrenOf.get('fw'), ['fwa']);
});

test('every printed spelling of the dependency is read', () => {
  const bar = [
    { id: 'p1', name: 'Form of the Storm Eagle' }, { id: 'c1', name: 'Form of the Storm Eagle Attack', requirement: 'The Form of the Storm Eagle power must be active to use this power.' },
    { id: 'p2', name: 'Storm Child' }, { id: 'c2', name: 'Storm Child Attack', requirement: 'You must have the Storm Child power activated to use this power.' },
    { id: 'p3', name: 'Static Mote' }, { id: 'c3', name: 'Static Mote Attack', requirement: 'This power follows the use of the power Static Mote.' },
    { id: 'p4', name: 'Armor of Summer\'s Glory' }, { id: 'c4', name: 'Armor of Summer\'s Glory (Secondary Power)', requirement: "The Armor of Summer's Glory power must be active to use this power." },
    { id: 'p5', name: 'Dancing Bolts' }, { id: 'c5', name: 'Dancing Bolts Secondary Attack', requirement: 'You have hit an enemy with the Dancing Bolts power this round.' },
  ];
  for (const [c, p] of [['c1', 'p1'], ['c2', 'p2'], ['c3', 'p3'], ['c4', 'p4'], ['c5', 'p5']]) {
    assert.equal(parentOf(bar.find(x => x.id === c)!, bar), p, c);
  }
});

test('a bar name inside a weapon or charge requirement is not a dependency', () => {
  const bar = [
    { id: 'light', name: 'Light' }, { id: 'shield', name: 'Shield' }, { id: 'mba', name: 'Melee Basic Attack' },
    { id: 'mem', name: 'Memory of a Thousand Lifetimes' },
    { id: 'a', name: 'Sly Flourish', requirement: 'You must be wielding a crossbow, a light blade, or a sling.' },
    { id: 'b', name: 'Shield Bash', requirement: 'You must be using a shield.' },
    { id: 'c', name: 'Boulder Charge', requirement: 'You must charge and use this power in place of a melee basic attack.' },
    // The opposite of a child: usable only while the other power is NOT spent.
    { id: 'd', name: 'Tangled Fate', requirement: 'Your Memory of a Thousand Lifetimes power must be unexpended.' },
  ];
  assert.equal(foldMap(bar).parentOfChild.size, 0);
});

test("a granted attack with no Requirement folds when the parent's text names it; a mere mention of an at-will does not", () => {
  const bar = [
    { id: 'f', name: 'Form of the Icewrought Sentinel', text: 'Until the stance ends, you can use Form of the Icewrought Sentinel Attack as an encounter power.' },
    { id: 'fa', name: 'Form of the Icewrought Sentinel Attack' },
    { id: 'd', name: 'Rain of Hammers', text: 'You can make a Thorn Strike as a free action.' },
    { id: 'ts', name: 'Thorn Strike' },
  ];
  assert.deepEqual([...foldMap(bar).parentOfChild], [['fa', 'f']]);
});

test("a seat's variant card is its power: the child folds under the named variant's base", () => {
  const bar = [
    { id: 'v1', name: 'Word of Diminishment (Rune of Destruction)' },
    { id: 'v2', name: 'Word of Diminishment (Rune of Protection)' },
    { id: 'c', name: 'Word of Diminishment Follow-up', requirement: 'The power Word of Diminishment must be active in order to use this power.' },
  ];
  assert.ok(['v1', 'v2'].includes(parentOf(bar[2], bar)!));
  // The two variants never fold under each other.
  assert.equal(parentOf(bar[0], bar), null);
  assert.equal(parentOf(bar[1], bar), null);
});
