/**
 * 0.8.314 — what an MM3 block LEAVES OUT, and the player's own edits.
 *
 * A user marked up the block of their Hobgoblin Warlock 5 line by line: "the MM3 sheet
 * should have a lot of that information baked in … don't list what happens at different levels … It should
 * just present information necessary to run the character in an adventure at the current level."
 *
 * The user's fourteen traits are the fixture below, with the compendium's own Short Description text (pulled from the
 * live entry data), and the KEEP/DROP column is the user's marked-up sheet. The classifier is a pure function over the
 * text, not a list of names, so these fourteen stand for every race and class in the compendium.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicOf, powerLeftOut, skillsLine, classifyTrait, hitLine, keepSpecial, powerKey, powerLines, powerTextKey, specialLine, statBlockText, stripLevelScaling, traitItems, traitItemsAll, traitKey, visiblePowers, type CharacterStatBlockData, type StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';

/** name, the compendium's own trait text, whether a user kept it, and why we drop it when they did not. */
const REPORTED_TRAITS: Array<[string, string, boolean, string | null]> = [
  ['Battle Ready', '+2 to initiative', false, 'stat-bonus'],
  ['Phalanx Soldier', '+1 racial bonus to AC while you and at least one ally stand adjacent to each other and each wield a shield', true, null],
  ['Hobgoblin Choice', 'Choose a benefit; The old "Resilience" power or the new "Discipline" power.', false, 'build-choice'],
  ['Athletics Bonus', 'Gain a +2 racial bonus to Athletics.', false, 'stat-bonus'],
  ['History Bonus', 'Gain a +2 racial bonus to History.', false, 'stat-bonus'],
  ['Hobgoblin Discipline', 'You have the hobgoblin discipline power', false, 'power-grant'],
  ['Eldritch Blast', 'Use eldritch blast as an at-will power and as a basic attack.', false, 'power-grant'],
  ['Eldritch Pact', 'Choose a pact, which determines an at-will spell, your pact boon, and bonuses to certain powers.', false, 'build-choice'],
  ['Prime Shot', 'If no allies are closer to target than you, get +1 on ranged attacks against that target.', true, null],
  ['Shadow Walk', 'On your turn, if you move 3+ squares from starting square, gain concealment until end of your next turn', true, null],
  ['White Lotus Dueling Expertise (Staff)', 'You gain proficiency with the Staff implement', false, 'proficiency'],
  ['Eldritch Strike Charisma', 'Use CHA for Eldritch Strike', false, 'ability-swap'],
  ['Elemental Pact', 'Gain the chromatic bolt and accursed affinity powers; roll after every rest to determine your elemental affinity and you can swap out that damage type instead of force, necrotic, poison or psychic damage for arcane attack powers', true, null],
];

test("a user's fourteen traits: a bonus, a power grant, a creation-time choice, a proficiency and an ability swap all come off; an at-table rule stays", () => {
  for (const [name, detail, keep, reason] of REPORTED_TRAITS) {
    const v = classifyTrait({ name, detail });
    assert.equal(v.keep, keep, `${name}: expected keep=${keep}, got ${v.keep} (${v.reason})`);
    if (!keep) assert.equal(v.reason, reason, `${name}: wrong reason`);
  }
});

/** The review round (0.8.314): clauses that LOOK like a grant or a menu but are rules you run at the table.
 *  Every one of these was a real over-drop before the CONDITIONAL guard moved ahead of the grant tests and the
 *  build-choice drop was gated on a creation marker. */
const MUST_KEEP: Array<[string, string]> = [
  ['a moment, not a grant', 'When you use a daily power, you gain 5 temporary hit points.'],
  ['spending a resource', 'You can spend a power point to use an augmented power.'],
  ['getting a use back', 'You regain the use of an encounter power.'],
  ['an item standing in for an implement', 'You can use a longsword as an implement for your wizard powers.'],
  ['"the power to" is not a power', 'You gain the power to see through illusions.'],
  ['a choice you make at the table', 'You can choose to reroll any attack roll, but you must use the second result.'],
  ['choosing a target is not a build choice', 'Choose a target within 5 squares. It takes 5 damage.'],
  ['deciding per use', 'You determine the damage type of this attack each time you use it.'],
];

test('a clause that names a moment, a resource or a target is an at-table rule, however much it sounds like a grant', () => {
  for (const [why, text] of MUST_KEEP) {
    const v = classifyTrait({ name: 'X', detail: text });
    assert.equal(v.keep, true, `${why}: "${text}" was dropped as ${v.reason}`);
  }
});

test('a build-time menu still drops: a build noun, a creation marker, or a list of named options', () => {
  for (const text of [
    'Choose a benefit; The old "Resilience" power or the new "Discipline" power.',
    'Choose a pact, which determines an at-will spell, your pact boon, and bonuses to certain powers.',
    'Choose Orb of Imposition, Staff of Defense, or Wand of Accuracy.',
    'When you create your character, choose cold or fire.',
  ]) {
    assert.deepEqual(classifyTrait({ name: 'X', detail: text }), { keep: false, reason: 'build-choice' }, text);
  }
});

test('a trailing action-type fragment belongs to the clause before it, not to the trait', () => {
  // "Use divine challenge as an at-will power; minor action." — the tail says nothing on its own, so it used
  // to keep the whole trait alive even though the first half was pure redundancy.
  assert.deepEqual(classifyTrait({ name: 'Divine Challenge', detail: 'Use divine challenge as an at-will power; minor action.' }),
    { keep: false, reason: 'power-grant' });
  assert.equal(classifyTrait({ name: 'X', detail: 'Use divine challenge as an at-will power; the mark lasts until you use it again.' }).keep, true,
    'a tail that actually says something still keeps the trait');
});

test('a grant that never says the word "power" is caught by the block\'s own power names', () => {
  const detail = 'You gain either Cloud of Darkness or Darkfire.';
  assert.equal(classifyTrait({ name: 'Lolthtouched', detail }).keep, true, 'with no such cards on the block it is all the rule there is');
  assert.deepEqual(classifyTrait({ name: 'Lolthtouched', detail }, { powerNames: ['Cloud of Darkness', 'Darkfire'] }),
    { keep: false, reason: 'power-grant' });
  // Naming a power inside a MOMENT is not a grant.
  assert.equal(classifyTrait({ name: 'X', detail: 'When you use Cloud of Darkness, you also gain concealment.' }, { powerNames: ['Cloud of Darkness'] }).keep, true);
});

test("Warlock's Curse comes off the Traits band because the Minor Actions band already prints it", () => {
  const trait = { name: "Warlock's Curse", detail: 'Once per turn (minor), curse nearest foe you can see; deal extra damage to cursed foes.' };
  // With no such power on the block it IS the at-table rule and stays.
  assert.equal(classifyTrait(trait).keep, true);
  assert.deepEqual(classifyTrait(trait, { powerNames: ["Warlock's Curse"] }), { keep: false, reason: 'own-power' });
});

test('a conditional bonus is not a stat bonus — Phalanx Soldier and Prime Shot are rules you still apply', () => {
  assert.equal(classifyTrait({ name: 'X', detail: 'You gain a +2 bonus to all defenses.' }).keep, false);
  assert.equal(classifyTrait({ name: 'X', detail: 'You gain a +2 bonus to all defenses while bloodied.' }).keep, true);
  // A bonus to something the block does NOT print is a rule, not a number already on the page.
  assert.equal(classifyTrait({ name: 'X', detail: 'You gain a +1 bonus to damage rolls.' }).keep, true);
  assert.equal(classifyTrait({ name: 'X', detail: 'You gain a +2 bonus to Stealth and Thievery checks.' }).keep, false);
  // A trait with no text at all is kept — we cannot say it is redundant.
  assert.equal(classifyTrait({ name: 'Unknown Feature' }).keep, true);
});

test("the Eldritch Strike card at level 5: the 21st-level tail, the basic-attack note and the whole choice-at-creation Special come off", () => {
  const strike: StatBlockPower = {
    usage: 'at-will',
    card: {
      name: 'Eldritch Strike', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon',
      target: 'One creature', keywords: ['Arcane', 'Weapon'],
      computedAttack: 'Charisma (+12) vs. AC',
      computedHit: '1d10+8 damage, and you slide the target 1 square. Increase damage to 2[W] + Charisma or Constitution modifier at 21st level.',
      special: "When you take this power, you determine whether you use Charisma or Constitution for the power's attack roll and damage roll. This choice remains throughout the character's life. This power counts as a melee basic attack. You can choose this power instead of eldritch blast as the power associated with your pact.",
      extraLines: [{ key: 'basic-attack', label: 'Basic Attack', text: 'Can be used as a melee basic attack.' }],
    },
  };
  assert.equal(hitLine(strike), '1d10+8 damage, and you slide the target 1 square.');
  assert.equal(specialLine(strike), null);
  // The circle says it instead — and the plain text says it in words.
  assert.equal(basicOf(strike), 'melee');
  assert.deepEqual(powerLines(strike).map(l => `${l.label}: ${l.text}`), [
    'Attack: Melee weapon (one creature); +12 vs. AC',
    'Hit: 1d10+8 damage, and you slide the target 1 square.',
  ]);
});

test('level tails come off the text; "Level 11:" and "Level 21:" lines go with them', () => {
  assert.equal(stripLevelScaling('2d6 + 5 damage. Increase damage to 3d6 + 5 at 21st level.'), '2d6 + 5 damage.');
  assert.equal(stripLevelScaling('One creature\nLevel 11: One or two creatures\nLevel 21: Three creatures'), 'One creature');
  assert.equal(stripLevelScaling('You gain 5 temporary hit points. At 11th level, you gain 10 instead.'), 'You gain 5 temporary hit points.');
  assert.equal(stripLevelScaling(null), null);
});

test('the strip never cuts through a sentence: a parenthetical of other tiers goes whole, or nothing goes at all', () => {
  // This used to come back as "The target takes 5 damage (10" — the "At Nth level," rule matched mid-sentence,
  // inside the brackets, and ate everything after it.
  assert.equal(stripLevelScaling('The target takes 5 damage (10 at 11th level, 15 at 21st level).', 5),
    'The target takes 5 damage.');
  // A tier the character HAS reached stays, brackets and all.
  assert.equal(stripLevelScaling('The target takes 5 damage (10 at 11th level, 15 at 21st level).', 21),
    'The target takes 5 damage (10 at 11th level, 15 at 21st level).');
  // "at 11th level" inside a rule that is not about scaling is left alone, and the brackets stay balanced.
  const rule = 'Until the end of the encounter (or at 11th level, until you fall) the zone persists.';
  const out = stripLevelScaling(rule, 5) ?? '';
  assert.equal((out.match(/\(/g) ?? []).length, (out.match(/\)/g) ?? []).length, `unbalanced: ${out}`);
});

test('a ", and at Nth level …" tail is cut only for a character below that tier', () => {
  const text = 'You gain resist 5 fire, and at 11th level you also gain resist 5 cold.';
  assert.equal(stripLevelScaling(text, 5), 'You gain resist 5 fire.');
  assert.equal(stripLevelScaling(text, 11), text);
});

test('the level gate applies to the other tier rules too — a paragon character keeps the paragon numbers', () => {
  const hit = '2d6 + 5 damage. Increase damage to 3d6 + 5 at 11th level.';
  assert.equal(stripLevelScaling(hit, 5), '2d6 + 5 damage.');
  assert.equal(stripLevelScaling(hit, 14), hit);
  const target = 'One creature\nLevel 11: One or two creatures\nLevel 21: Three creatures';
  assert.equal(stripLevelScaling(target, 14), 'One creature\nLevel 11: One or two creatures');
});

test('a Special that is an at-table rule stays; one that is only a creation choice or a basic-attack note goes', () => {
  assert.equal(keepSpecial('You can use this power only once per round.'), true);
  assert.equal(keepSpecial('Sustain Minor: The zone persists.'), true);
  assert.equal(keepSpecial('This power counts as a melee basic attack.'), false);
  assert.equal(keepSpecial('When you take this power, choose cold or fire. This choice remains throughout the character\'s life.'), false);
});

const generic = (name: string, mode: 'melee' | 'ranged' | null): StatBlockPower =>
  ({ usage: 'at-will', basic: mode, card: { name, usage: 'At-Will', actionType: 'Standard Action', attackType: mode === 'ranged' ? 'Ranged weapon' : 'Melee weapon' } });
const strikeBasic: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Eldritch Strike', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon' } };

test('generic basics: a warlock with Eldritch Strike prints Eldritch Strike, not "Melee Basic Attack" — but still keeps a ranged line', () => {
  const all = [generic('Melee Basic Attack', 'melee'), generic('Ranged Basic Attack', 'ranged'), generic('Bull Rush', null), generic('Grab', null), strikeBasic];
  const names = visiblePowers(all).map(p => p.card.name);
  assert.deepEqual(names, ['Ranged Basic Attack', 'Eldritch Strike']);
  // With nothing else covering melee, the generic melee line is the character's basic attack and stays.
  assert.deepEqual(visiblePowers([generic('Melee Basic Attack', 'melee'), generic('Ranged Basic Attack', 'ranged')]).map(p => p.card.name),
    ['Melee Basic Attack', 'Ranged Basic Attack']);
});

test('Bull Rush and Grab come back only when the character spent something on them', () => {
  const all = [generic('Bull Rush', null), generic('Grab', null), strikeBasic];
  assert.deepEqual(visiblePowers(all).map(p => p.card.name), ['Eldritch Strike']);
  const invested = visiblePowers(all, { investment: ['Bull Rush Expertise', 'Githyanki Silver Longsword'] });
  assert.deepEqual(invested.map(p => p.card.name), ['Bull Rush', 'Eldritch Strike']);
  // The sheet's own card names carry an "Attack" tail; the feat that invests in it does not.
  const sheetNames = [generic('Bull Rush Attack', null), generic('Grab Attack', null), strikeBasic];
  assert.deepEqual(visiblePowers(sheetNames).map(p => p.card.name), ['Eldritch Strike']);
  assert.deepEqual(visiblePowers(sheetNames, { investment: ['Bull Rush Expertise'] }).map(p => p.card.name), ['Bull Rush Attack', 'Eldritch Strike']);
});

// ── The player's own edits ───────────────────────────────────────────────────

const baseData = (): CharacterStatBlockData => ({
  name: 'Ghrag', level: 5, tier: 'heroic', race: 'Hobgoblin', className: 'Warlock', size: 'Medium', languages: ['Common'],
  hp: 44, bloodied: 22, surges: 8, surgeValue: 11, ac: 19, fort: 16, ref: 17, will: 18, speed: 6, initiativeStr: '+5',
  passivePerception: 12, passiveInsight: 12, resistances: [],
  abilities: [{ name: 'Strength', total: 13, modStr: '+1' }, { name: 'Constitution', total: 14, modStr: '+2' }, { name: 'Dexterity', total: 12, modStr: '+1' }, { name: 'Intelligence', total: 10, modStr: '+0' }, { name: 'Wisdom', total: 11, modStr: '+0' }, { name: 'Charisma', total: 20, modStr: '+5' }],
  skills: [{ name: 'Athletics', totalStr: '+7', trained: true }],
  traits: [{ label: 'Racial Traits', items: REPORTED_TRAITS.slice(0, 6).map(([name, detail]) => ({ name, detail })) }],
  feats: [], equipment: [], powers: [strikeBasic],
});

test('the block leaves a user\'s dropped traits out of both the page model and the text copy', () => {
  const data = baseData();
  const printed = traitItems(data).map(t => t.name);
  assert.deepEqual(printed, ['Phalanx Soldier']);
  // Customize mode still lists them all, each with the reason it is off.
  const all = traitItemsAll(data);
  assert.equal(all.length, 6);
  assert.deepEqual(all.filter(t => t.dropped).map(t => t.dropped), ['stat-bonus', 'build-choice', 'stat-bonus', 'stat-bonus', 'power-grant']);
  assert.ok(!statBlockText(data).includes('Battle Ready'));
});

test('a hidden key comes off, a "shown" key the filter dropped comes back, and a text override wins', () => {
  const data = baseData();
  const battleReady = traitKey('Racial', 'Battle Ready');
  data.overrides = {
    hidden: [traitKey('Racial', 'Phalanx Soldier'), powerKey(strikeBasic)],
    shown: [battleReady],
    text: { [battleReady]: 'Always first.' },
  };
  const printed = traitItems(data);
  assert.deepEqual(printed.map(t => t.name), ['Battle Ready']);
  assert.equal(printed[0].detail, 'Always first.');
  const text = statBlockText(data);
  assert.ok(text.includes('Battle Ready (Racial): Always first.'));
  assert.ok(!text.includes('Phalanx Soldier'));
  assert.ok(!text.includes('Eldritch Strike'));
});

test('a power Hit/Effect override is what the text copy prints', () => {
  const data = baseData();
  data.powers = [{ ...strikeBasic, card: { ...strikeBasic.card, target: 'One creature', computedAttack: 'Charisma (+12) vs. AC', computedHit: '1d10+8 damage.', effect: 'You shift 1 square.' } }];
  const p = data.powers[0];
  data.overrides = { text: { [powerTextKey(p, 'hit')]: '1d10+8 damage, and slide 1.', [powerTextKey(p, 'effect')]: '' } };
  const lines = powerLines(p, { overrides: data.overrides });
  assert.deepEqual(lines.map(l => `${l.label}: ${l.text}`), ['Attack: Melee weapon (one creature); +12 vs. AC', 'Hit: 1d10+8 damage, and slide 1.']);
  assert.ok(statBlockText(data).includes('Hit: 1d10+8 damage, and slide 1.'));
});

// ── 0.8.317 ─────────────────────────────────────────────────────────

test('the opportunity attack is off by default and comes back when the player shows it', () => {
  const oa: StatBlockPower = { usage: 'at-will', basic: null, card: { name: 'Opportunity Attack', usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Melee weapon' } };
  const all = [oa, strikeBasic];
  assert.equal(powerLeftOut(oa, all), 'opportunity-attack');
  assert.deepEqual(visiblePowers(all).map(p => p.card.name), ['Eldritch Strike']);
  assert.deepEqual(visiblePowers(all, { overrides: { hidden: [], shown: [powerKey(oa)], text: {} } }).map(p => p.card.name), ['Opportunity Attack', 'Eldritch Strike']);
});

test('the Skills line lists every skill with its value, trained ones first', () => {
  const skills = [
    { name: 'Acrobatics', totalStr: '+1', trained: false },
    { name: 'Athletics', totalStr: '+9', trained: true },
    { name: 'Bluff', totalStr: '+0', trained: false },
    { name: 'Perception', totalStr: '+7', trained: true },
  ];
  assert.equal(skillsLine({ skills }), 'Athletics +9, Perception +7; Acrobatics +1, Bluff +0');
  assert.equal(skillsLine({ skills: skills.filter(s => s.trained) }), 'Athletics +9, Perception +7');
  assert.equal(skillsLine({ skills: [] }), '');
});
