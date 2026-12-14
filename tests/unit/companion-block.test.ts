import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCompanionBlock, parsePowerNameLine, companionBlockToText,
} from '../../packages/client/src/utils/companionBlock.ts';

/**
 * Companion stat blocks (Discord #site-help — "Air Archon Grunt"
 * on a phone rendered as one paragraph).
 *
 * Both fixtures are the live production description strings, copied
 * verbatim from /api/entries/<id>, CR separators and all. They cover the
 * two dialects the corpus has: a summoned creature whose defences are
 * prose, and a fey beast companion with printed numbers, an indented level
 * rider and a trailing ability line.
 */

// /api/entries/41e88217-4b9f-4e79-b92b-3302668ee589
const AIR_ARCHON_GRUNT =
  'AIR ARCHON GRUNT\t\tSummoned Creature\r'
  + 'Medium elemental humanoid (air)\r\r'
  + 'HP your bloodied value; Healing Surges none, but you can spend a healing surge for the archon if an effect allows it to spend one\r'
  + 'Defenses your defenses, not including any temporary bonuses or penalties\r'
  + 'Speed land 6 , fly 6 \r\r'
  + 'TRAITS\r'
  + 'O Gift of Wind Aura 2\r'
  + 'You gain a +2 power bonus to Acrobatics checks while you are in the aura.\r\r'
  + 'Fluttering Form\r'
  + 'Whenever the archon takes damage from a melee attack, the attacker can slide the archon 1 square.\r\r'
  + 'STANDARD\r'
  + 'M Standard Action F At-Will\r'
  + 'Attack: Melee 1 (one creature); your level + 7 vs. AC\r'
  + 'Hit:  2d8 + your Charisma modifier damage, and the target is immobilized until the end of your next turn.\r\r'
  + 'MINOR\r'
  + 'Minor Action F At-Will (1/round) \r'
  + 'Effect: The archon walks, shifts, runs, stands up, squeezes, or crawls.\r\r'
  + 'TRIGGERED\r'
  + 'Opportunity Action F At-Will\r'
  + 'Trigger: An enemy hits you with a melee attack while you are adjacent to the archon.\r'
  + 'Effect: The archon pushes the triggering enemy up to 3 squares.';

// /api/entries/3b34d258-770c-4895-a092-0e073c5113c3 — the Fey Beast Tamer's
// blink dog, the companion a user's other report is about.
const TRAINED_BLINK_DOG =
  'TRAINED BLINK DOG\t\tFey Beast Companion\r'
  + 'Medium fey beast\r'
  + 'HP your bloodied value\t\t\t\tInitiative equal to yours\r'
  + 'Defenses (Add your level to each defense)\r'
  + 'AC 15, Fortitude 13, Reflex 13, Will 13\t\tPerception equal to yours +2\r'
  + 'Speed  7 \t\tlow-light vision\r'
  + 'TRAITS\r'
  + 'Blinking Pack (teleportation)  Aura 1\r'
  + 'The blink dog or any ally in the aura can use a move action to teleport to another square in the aura.\r'
  + 'STANDARD\r'
  + 'Blinking Bite (teleportation)  At-Will\r'
  + 'Attack: Melee 1 (one creature); your level + 5 vs. AC\r'
  + 'Hit: 1d8 + one-half your level damage, and the blink dog teleports up to 2 squares.\r'
  + '\tLevel 21: 2d8 + one-half your level damage.\r'
  + 'Str 14 * Dex 20 * Wis 14\r'
  + 'Con 17 * Int 2 * Cha 6';

test('Air Archon Grunt: header, statistics and four sections', () => {
  const b = parseCompanionBlock('Air Archon Grunt', AIR_ARCHON_GRUNT);
  assert.ok(b, 'did not parse');
  assert.equal(b!.name, 'Air Archon Grunt');
  assert.equal(b!.subtitle, 'Summoned Creature');
  assert.equal(b!.typeLine, 'Medium elemental humanoid (air)');

  const stats = Object.fromEntries(b!.stats.map(s => [s.label, s.value]));
  assert.match(stats.HP, /^your bloodied value; Healing Surges none/);
  assert.equal(stats.Defenses, 'your defenses, not including any temporary bonuses or penalties');
  assert.equal(stats.Speed, 'land 6 , fly 6');

  assert.deepEqual(
    b!.sections.map(s => s.heading),
    ['Traits', 'Standard Actions', 'Minor Actions', 'Triggered Actions'],
  );
});

test('Air Archon Grunt: the aura trait keeps its range and its glyph', () => {
  const b = parseCompanionBlock('Air Archon Grunt', AIR_ARCHON_GRUNT)!;
  const traits = b.sections[0];
  assert.equal(traits.powers.length, 2);

  const aura = traits.powers[0];
  assert.equal(aura.name, 'Gift of Wind');
  assert.equal(aura.icon, 'aura');
  assert.deepEqual(aura.tags, ['Aura 2']);
  assert.equal(aura.lines.length, 1);
  assert.match(aura.lines[0].text, /^You gain a \+2 power bonus/);

  // No glyph, no tags — the plain trait must not swallow its own body.
  const plain = traits.powers[1];
  assert.equal(plain.name, 'Fluttering Form');
  assert.equal(plain.icon, null);
  assert.deepEqual(plain.tags, []);
  assert.equal(plain.lines.length, 1);
});

test('Air Archon Grunt: the attack splits into Attack / Hit lines', () => {
  const b = parseCompanionBlock('Air Archon Grunt', AIR_ARCHON_GRUNT)!;
  const std = b.sections[1].powers[0];
  assert.equal(std.name, 'Standard Action');
  assert.equal(std.icon, 'melee');
  assert.deepEqual(std.tags, ['At-Will']);
  assert.deepEqual(std.lines.map(l => l.label), ['Attack', 'Hit']);
  assert.equal(std.lines[0].text, 'Melee 1 (one creature); your level + 7 vs. AC');
  assert.match(std.lines[1].text, /^2d8 \+ your Charisma modifier damage/);
});

test('"Minor Action" is not read as a melee glyph', () => {
  // The export writes the power-type icons as bare letters, so "M Standard
  // Action" starts with a glyph but "Minor Action" does not.
  const b = parseCompanionBlock('Air Archon Grunt', AIR_ARCHON_GRUNT)!;
  const minor = b.sections[2].powers[0];
  assert.equal(minor.name, 'Minor Action');
  assert.equal(minor.icon, null);
  assert.deepEqual(minor.tags, ['At-Will (1/round)']);
});

test('Trained Blink Dog: two-column statistics split on the tab runs', () => {
  const b = parseCompanionBlock('Trained Blink Dog', TRAINED_BLINK_DOG);
  assert.ok(b, 'did not parse');
  assert.equal(b!.subtitle, 'Fey Beast Companion');
  const stats = Object.fromEntries(b!.stats.map(s => [s.label ?? '(none)', s.value]));
  assert.equal(stats.HP, 'your bloodied value');
  assert.equal(stats.Initiative, 'equal to yours');
  assert.equal(stats.Perception, 'equal to yours +2');
  assert.equal(stats.Speed, '7');
  // The senses ride the Speed line's second column with no label of their own.
  assert.equal(stats['(none)'], 'low-light vision');
});

test('Trained Blink Dog: the "add your level" note folds into the defences', () => {
  const b = parseCompanionBlock('Trained Blink Dog', TRAINED_BLINK_DOG)!;
  const defenses = b.stats.filter(s => s.label === 'Defenses');
  assert.equal(defenses.length, 1, 'the header line and the numbers stayed separate rows');
  assert.equal(defenses[0].value, 'AC 15, Fortitude 13, Reflex 13, Will 13 (Add your level to each defense)');
});

test('Trained Blink Dog: level rider hangs off the Hit line, abilities come out as pairs', () => {
  const b = parseCompanionBlock('Trained Blink Dog', TRAINED_BLINK_DOG)!;
  const bite = b.sections[1].powers[0];
  assert.equal(bite.name, 'Blinking Bite');
  assert.equal(bite.keywords, 'teleportation');
  assert.deepEqual(bite.tags, ['At-Will']);
  const rider = bite.lines[bite.lines.length - 1];
  assert.equal(rider.label, 'Level 21');
  assert.equal(rider.indent, true);

  assert.deepEqual(
    b.abilities.map(a => `${a.label} ${a.value}`),
    ['Str 14', 'Dex 20', 'Wis 14', 'Con 17', 'Int 2', 'Cha 6'],
  );
});

test('repeated STANDARD headings collapse into one section', () => {
  // Quasit Companion prints "STANDARD" above each of its two standard
  // actions; two identical headings in a row read as a rendering bug.
  const text =
    'X\t\tSummoned Creature\rMedium fey beast\rHP your bloodied value\r'
    + 'STANDARD\rBite  At-Will\rEffect: bites.\r'
    + 'STANDARD\rClaw  At-Will\rEffect: claws.';
  const b = parseCompanionBlock('X', text)!;
  assert.equal(b.sections.length, 1);
  assert.deepEqual(b.sections[0].powers.map(p => p.name), ['Bite', 'Claw']);
});

test('trailing Alignment/Languages go to the statistics, not the last power', () => {
  const text =
    'X\t\tSummoned Creature\rTiny elemental humanoid (demon)\rHP your bloodied value\r'
    + 'STANDARD\rBite  At-Will\rEffect: bites.\r'
    + 'Alignment Chaotic Evil\t\tLanguages Abyssal, Common';
  const b = parseCompanionBlock('X', text)!;
  assert.deepEqual(b.sections[0].powers[0].lines.map(l => l.label), ['Effect']);
  const labels = b.stats.map(s => s.label);
  assert.ok(labels.includes('Alignment'), 'Alignment stayed in the power body');
  assert.ok(labels.includes('Languages'), 'Languages stayed in the power body');
});

test('prose companions and HTML blocks are left alone', () => {
  // Beast companions carry their numbers in `fields` and a one-paragraph
  // description; monsters carry HTML. Neither should be restructured.
  assert.equal(parseCompanionBlock('Bear', 'Brown bears and similar creatures fall into this category.'), null);
  assert.equal(parseCompanionBlock('X', null), null);
  assert.equal(parseCompanionBlock('X', ''), null);
  assert.equal(
    parseCompanionBlock('X', '<h1 class="monster">X</h1>\rHP 10\rTRAITS\rThing\rdoes a thing.'),
    null,
    'HTML statblocks belong to the monster parser',
  );
  // Statistics with no action section is not a stat block either.
  assert.equal(parseCompanionBlock('X', 'X\t\tThing\rMedium beast\rHP 10\rSpeed 6\rmore prose'), null);
});

test('power name lines: the shapes the corpus actually prints', () => {
  assert.deepEqual(
    { ...parsePowerNameLine('O Debris Cloud Aura 2'), lines: undefined },
    { name: 'Debris Cloud', icon: 'aura', keywords: null, tags: ['Aura 2'], lines: undefined },
  );
  assert.deepEqual(
    { ...parsePowerNameLine('m Animal Attack F At-Will'), lines: undefined },
    { name: 'Animal Attack', icon: 'melee', keywords: null, tags: ['At-Will'], lines: undefined },
  );
  assert.deepEqual(
    { ...parsePowerNameLine('Vengeful Temptation (charm)  Encounter'), lines: undefined },
    { name: 'Vengeful Temptation', icon: null, keywords: 'charm', tags: ['Encounter'], lines: undefined },
  );
  assert.deepEqual(
    { ...parsePowerNameLine('Opportunity Action F At-Will'), lines: undefined },
    { name: 'Opportunity Action', icon: null, keywords: null, tags: ['At-Will'], lines: undefined },
  );
});

test('copy-as-text round-trips the parsed block', () => {
  const text = companionBlockToText(parseCompanionBlock('Air Archon Grunt', AIR_ARCHON_GRUNT)!);
  assert.match(text, /^Air Archon Grunt — Summoned Creature\n/);
  assert.ok(text.includes('\nTraits\n'));
  assert.ok(text.includes('  Attack: Melee 1 (one creature); your level + 7 vs. AC'));
  // The point of the whole exercise: real line breaks, not one paragraph.
  assert.ok(text.split('\n').length > 12, 'still a run-on');
});
