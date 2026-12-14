/**
 * 0.8.317 round 2 — the MM3 stat block as it prints in Firefox and Safari, checked against real prints:
 *  - "Immediate Reaction" printed as "Immediate Re" (the action-word cut matched the "action" inside "Reaction");
 *  - the compendium separates a card's lines with a bare \r, which Chrome draws as a space and Firefox/Safari as
 *    nothing ("damage.Increase damage to 2[W]"), and which hid every "Level 21:" line from the tier filter.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actionNote, actionWord, attackLine, bandOf, effectHead, effectLine, powerHeader, powerLines, statBlockText, stripLevelScaling, targetAtLevel, type CharacterStatBlockData, type StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';
import { actionShort, powerHead, powerSummary } from '../../packages/client/src/utils/customSheet.ts';
import { actionTypeWord } from '../../packages/client/src/utils/actionType.ts';
import { powerRowModel, shortAction } from '../../packages/client/src/utils/powerRow.ts';
import { cssString, runningHeadCss } from '../../packages/client/src/utils/printRunningHead.ts';

const anotherDay: StatBlockPower = { usage: 'utility', card: { name: 'Another Day', usage: 'Encounter', actionType: 'Immediate Reaction', attackType: 'Personal', keywords: ['Martial'], trigger: 'You are hit by an attack.', effect: 'You shift your speed + 4.' } };
// The live Melee Basic Attack and Cleave fields: lines separated by a bare \r.
const mba: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Melee Basic Attack', usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee weapon', target: 'One creature', keywords: ['Weapon'], computedAttack: 'Strength (+22) vs. AC', computedHit: '2d8+7 damage.\rIncrease damage to 2[W] + Strength modifier damage at 21st level.' } };
const cleave: StatBlockPower = { usage: 'at-will', card: { name: 'Cleave', usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee weapon', target: 'One creature\rLevel 11: One or two creatures', keywords: ['Martial', 'Weapon'], computedAttack: 'Strength (+9) vs. AC', computedHit: '1d8+5 damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier.\rLevel 21: 2[W] + Strength modifier damage.' } };

test('an immediate reaction keeps its whole name on the block', () => {
  assert.equal(actionWord(anotherDay), 'Immediate Reaction');
  assert.equal(actionNote(anotherDay), 'Immediate Reaction');
  assert.equal(powerHeader(anotherDay), '◆ Another Day (Martial) ✦ Encounter — Immediate Reaction');
  // The other action words still lose their " action" tail.
  assert.equal(actionWord({ usage: 'at-will', card: { name: 'X', actionType: 'Standard action' } }), 'Standard');
  assert.equal(actionWord({ usage: 'at-will', card: { name: 'X', actionType: 'Opportunity Action' } }), 'Opportunity');
  assert.equal(actionWord({ usage: 'at-will', card: { name: 'X', actionType: 'Free Action' } }), 'Free');
});

test('a bare \\r is a line break: a tier above the character goes, a reached tier stays, and the line prints with a space', () => {
  assert.equal(stripLevelScaling(cleave.card.computedHit, 5), '1d8+5 damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier.');
  assert.equal(stripLevelScaling('One creature\rLevel 11: One or two creatures\rLevel 21: Three creatures', 14), 'One creature\nLevel 11: One or two creatures');
  const hit25 = powerLines(cleave, { level: 25 }).find(l => l.label === 'Hit')!.text;
  assert.equal(hit25, '1d8+5 damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier. Level 21: 2[W] + Strength modifier damage.');
  const mbaHit = powerLines(mba, { level: 25 }).find(l => l.label === 'Hit')!.text;
  assert.equal(mbaHit, '2d8+7 damage. Increase damage to 2[W] + Strength modifier damage at 21st level.');
  assert.ok(powerLines(mba, { level: 25 }).every(l => !/[\r\n]/.test(l.text)), 'no line break survives inside a printed line');
});

// The live Target fields (2026-09-23, heroic4e.com/api/entries): tiers are "Level N:" lines after a bare \r.
const FLURRY_TARGET = 'One creature\rLevel 11: One or two creatures\rLevel 21: Each enemy adjacent to you';
const flurry = (name: string, effect: string): StatBlockPower => ({ usage: 'at-will', card: { name, usage: 'At-Will', actionType: 'Free Action', attackType: 'Melee 1', target: FLURRY_TARGET, trigger: 'You hit with an attack during your turn.', effect } });
const centered = flurry('Centered Flurry of Blows', 'The target takes damage equal to 2 + your Wisdom modifier, and you slide it 1 square to a square adjacent to you.');
const ironSoul = flurry('Iron Soul Flurry of Blows', 'The target takes damage equal to 2 + your Constitution modifier, and it cannot shift until the start of your next turn.');
const stoneFist = flurry('Stone Fist Flurry of Blows', 'The target takes damage equal to 3 + your Strength modifier.');
const distract: StatBlockPower = { usage: 'utility', card: { name: 'Distract', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Ranged 10', target: 'One creature\rLevel 11: One or two creatures\rLevel 21: One, two, or three creatures', effect: 'The target grants combat advantage to the next creature that attacks it before the end of your next turn.' } };
const handOfRadiance: StatBlockPower = { usage: 'at-will', card: { name: 'Hand of Radiance', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Ranged 10', target: 'One, two, or three creatures\rLevel 21: Target an additional creature.', keywords: ['Divine', 'Implement', 'Radiant'], computedAttack: 'Wisdom (+8) vs. Reflex', computedHit: '1d4+5 radiant damage.' } };

test('a level-gated Target prints the highest tier the character has reached — at 1, 11 and 21', () => {
  for (const p of [centered, ironSoul, stoneFist]) {
    assert.equal(powerLines(p, { level: 1 }).find(l => l.label === 'Effect')!.text.split('. ')[0], 'Melee 1 (one creature)', p.card.name);
    assert.equal(powerLines(p, { level: 11 }).find(l => l.label === 'Effect')!.text.split('. ')[0], 'Melee 1 (one or two creatures)', p.card.name);
    assert.equal(powerLines(p, { level: 21 }).find(l => l.label === 'Effect')!.text.split('. ')[0], 'Melee 1 (each enemy adjacent to you)', p.card.name);
  }
  assert.equal(effectHead(distract, { level: 1 }), 'Ranged 10 (one creature)');
  assert.equal(effectHead(distract, { level: 11 }), 'Ranged 10 (one or two creatures)');
  assert.equal(effectHead(distract, { level: 21 }), 'Ranged 10 (one, two, or three creatures)');
  // A tier that ADDS to the target is joined on rather than replacing it.
  assert.equal(attackLine(handOfRadiance, { level: 1 }), 'Ranged 10 (one, two, or three creatures); +8 vs. Reflex');
  assert.equal(attackLine(handOfRadiance, { level: 11 }), 'Ranged 10 (one, two, or three creatures); +8 vs. Reflex');
  assert.equal(attackLine(handOfRadiance, { level: 21 }), 'Ranged 10 (one, two, or three creatures; target an additional creature); +8 vs. Reflex');
  // With no level in hand, the base line alone (as before).
  assert.equal(attackLine(cleave), 'Melee weapon (one creature); +9 vs. AC');
  assert.equal(targetAtLevel(FLURRY_TARGET), 'One creature');
  assert.equal(targetAtLevel(FLURRY_TARGET, 14), 'One or two creatures');
  assert.equal(targetAtLevel('One creature\nLevel 21: One or two creatures', 21), 'One or two creatures');
  assert.equal(targetAtLevel(null, 10), '');
});

test('the tiered Target reaches Copy as text and the custom sheet the same way', () => {
  const data: CharacterStatBlockData = {
    name: 'Kai', level: 21, tier: 'epic', race: 'Human', className: 'Monk', size: 'Medium', languages: [],
    hp: 150, bloodied: 75, surges: 9, surgeValue: 37, ac: 36, fort: 33, ref: 35, will: 34, speed: 7, initiativeStr: '+15',
    passivePerception: 26, passiveInsight: 26, resistances: [], abilities: [], skills: [], traits: [], feats: [], equipment: [],
    powers: [centered, handOfRadiance],
  };
  const text = statBlockText(data);
  assert.ok(text.includes('  Effect: Melee 1 (each enemy adjacent to you). The target takes damage'), text);
  assert.ok(text.includes('  Attack: Ranged 10 (one, two, or three creatures; target an additional creature); +8 vs. Reflex'), text);
  assert.ok(powerSummary(centered, { level: 11 }).includes('Melee 1 (one or two creatures). The target takes damage'), powerSummary(centered, { level: 11 }));
  assert.ok(powerSummary(handOfRadiance, { level: 21 }).startsWith('Ranged 10 (one, two, or three creatures; target an additional creature); +8 vs Reflex'), powerSummary(handOfRadiance, { level: 21 }));
});

test('"No Action" keeps its noun on the block, in Copy as text and on the custom sheet', () => {
  const noAction: StatBlockPower = { usage: 'at-will', card: { name: 'Combat Superiority Rider', usage: 'At-Will', actionType: 'No Action', attackType: 'Personal', trigger: 'An enemy provokes.', effect: 'It stops.' } };
  assert.equal(actionWord(noAction), 'No action');
  assert.equal(actionNote(noAction), 'No action');
  assert.equal(powerHeader(noAction), '◆ Combat Superiority Rider ✦ At-Will — No action');
  assert.equal(actionShort(noAction), 'No action');
  assert.equal(actionShort(anotherDay), 'Immediate Reaction');
  assert.equal(actionShort({ usage: 'at-will', card: { name: 'X', actionType: 'minor action' } }), 'Minor');
});

test('the plain-text copy carries the same one-line text', () => {
  const data: CharacterStatBlockData = {
    name: 'Dagna', level: 25, tier: 'epic', race: 'Dwarf', className: 'Fighter', size: 'Medium', languages: [],
    hp: 184, bloodied: 92, surges: 16, surgeValue: 46, ac: 33, fort: 31, ref: 26, will: 24, speed: 5, initiativeStr: '+14',
    passivePerception: 24, passiveInsight: 24, resistances: [], abilities: [], skills: [], traits: [], feats: [], equipment: [],
    powers: [mba, anotherDay],
  };
  const text = statBlockText(data);
  assert.ok(text.includes('  Hit: 2d8+7 damage. Increase damage to 2[W] + Strength modifier damage at 21st level.'), text);
  assert.ok(text.includes('◆ Another Day (Martial) ✦ Encounter — Immediate Reaction'), text);
  assert.ok(!text.includes('\r'));
});

test('review 3 #3: every action-type spelling in the data reads as the book\'s word — the glued "MoveAction" too, through one helper', () => {
  // Every entries.action_type value on heroic4e.com (facet census, 2026-09-23), then the glued forms the data could grow.
  const words: Record<string, string> = {
    'Standard action': 'Standard', 'Standard Action': 'Standard', 'Minor Action': 'Minor', 'Minor action': 'Minor', Minor: 'Minor',
    'Move Action': 'Move', 'Move action': 'Move', Move: 'Move', MoveAction: 'Move',
    'Free Action': 'Free', 'Free action': 'Free', Free: 'Free',
    'Immediate Interrupt': 'Immediate Interrupt', 'Immediate interrupt': 'Immediate Interrupt',
    'Immediate Reaction': 'Immediate Reaction', 'Immediate reaction': 'Immediate Reaction', 'Immediate Rection': 'Immediate Reaction',
    'Opportunity Action': 'Opportunity', 'No Action': 'No action', 'No action': 'No action', 'See Ritual Card': 'See Ritual Card',
    StandardAction: 'Standard', MinorAction: 'Minor', FreeAction: 'Free', OpportunityAction: 'Opportunity',
    ImmediateInterrupt: 'Immediate Interrupt', ImmediateReaction: 'Immediate Reaction', NoAction: 'No action',
    '  Minor   Action ': 'Minor',
  };
  for (const [raw, word] of Object.entries(words)) {
    assert.equal(actionTypeWord(raw), word, raw);
    assert.equal(actionWord({ usage: 'at-will', card: { name: 'X', actionType: raw } }), word, `MM3 block: ${raw}`);
    assert.equal(shortAction(raw), word, `builder row: ${raw}`);
  }
  assert.equal(actionTypeWord(null), '');
  // Noxious Step (Dragon 413) is "MoveAction" in the data: it files under Move Actions and needs no note there — round 2
  // printed "— MoveAction" — and the custom sheet and the builder's row say "Move".
  const noxious: StatBlockPower = { usage: 'utility', card: { name: 'Noxious Step', usage: 'Encounter', actionType: 'MoveAction', keywords: ['Aura', 'Divine', 'Poison', 'Shadow', 'Teleportation'], effect: 'You teleport 5 squares.' } };
  assert.equal(bandOf(noxious), 'move');
  assert.equal(powerHeader(noxious), '◆ Noxious Step (Aura, Divine, Poison, Shadow, Teleportation) ✦ Encounter');
  assert.equal(powerHead(noxious), 'Noxious Step · Move');
  assert.equal(powerRowModel({ name: 'Noxious Step', actionType: 'MoveAction' }).action, 'Move');
  // A glued "NoAction" files where "No Action" does.
  assert.equal(bandOf({ usage: 'at-will', card: { name: 'X', actionType: 'NoAction' } }), 'trigger');
});

test('review 3 (decision): a Target\'s closing period stays out of the book\'s parentheses', () => {
  // 52 Targets end in a period (live data). Round 1 kept it and printed "burst.); +9 vs. Will" and "burst.). The".
  const chant: StatBlockPower = { usage: 'encounter', card: { name: 'Chant of Bad Fortune', usage: 'Encounter', actionType: 'Standard Action', attackType: 'Close burst 5', target: 'Each enemy in burst.', computedAttack: 'Charisma (+9) vs. Will' } };
  assert.equal(attackLine(chant, { level: 10 }), 'Close burst 5 (each enemy in burst); +9 vs. Will');
  const prayer: StatBlockPower = { usage: 'utility', card: { name: 'Hospitaler\'s Prayer', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 5', target: 'One ally in the burst.', effect: 'The target regains hit points.' } };
  assert.equal(effectLine(prayer, { level: 10 }), 'Close burst 5 (one ally in the burst). The target regains hit points.');
  // A stop inside a two-sentence Target (Thunder Riposte) stays; only the closing one goes.
  assert.equal(targetAtLevel('Each creature in blast. The creature that triggered this power must be in the area of the blast.'), 'Each creature in blast. The creature that triggered this power must be in the area of the blast');
});

test('the running head: the name from page 2 on, the page counter on every page, the name safely quoted', () => {
  const css = runningHeadCss('Dagna — Level 25 Dwarf Fighter');
  assert.ok(css.includes('@top-left { content: "Dagna — Level 25 Dwarf Fighter";'), css);
  assert.ok(css.includes('@top-right { content: "Page " counter(page) " of " counter(pages);'), css);
  assert.ok(css.includes('@page :first { @top-left { content: none; } }'), css);
  const bare = runningHeadCss(null);
  assert.ok(!bare.includes('@top-left') && bare.includes('counter(pages)'), bare);
  assert.equal(cssString('Say "hi"\nnow'), '"Say \\"hi\\" now"');
  assert.equal(cssString('back\\slash'), '"back\\\\slash"');
});
