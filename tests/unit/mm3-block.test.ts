/**
 * 0.8.313: the MM3-style character stat block's model — bands, the book's line grammar, trait text, the plain-text
 * copy. The component only lays this out, so what is asserted here is what the page prints.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attackLine, bandOf, bandsOf, basicOf, classifyTrait, effectLine, hitLine, keepSpecial, powerHeader, powerKey, powerLines, powerTextKey, specialLine, statBlockText, stripLevelScaling, traitDetailFrom, traitItems, traitItemsAll, traitKey, visiblePowers, type CharacterStatBlockData, type StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';

const mba: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Melee Basic Attack', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', target: 'One creature', keywords: ['Weapon'], computedAttack: 'Strength (+3) vs. AC', computedHit: '1d8 damage.' } };
const cloud: StatBlockPower = { usage: 'encounter', card: { name: 'Cloud of Darkness', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 1', keywords: ['Zone'], effect: 'The burst creates a cloud of darkness.' } };
const challenge: StatBlockPower = { usage: 'at-will', card: { name: 'Combat Challenge', usage: 'At-Will', actionType: 'Immediate Interrupt', attackType: 'Melee', trigger: 'An enemy marked by you shifts.', effect: 'You make a melee basic attack.' } };
const wind: StatBlockPower = { usage: 'encounter', card: { name: 'Second Wind', usage: 'Encounter', actionType: 'Standard Action', attackType: 'Personal', effect: 'Spend a healing surge.' } };
const brute: StatBlockPower = { usage: 'daily', card: { name: 'Brute Strike', usage: 'Daily', actionType: 'Standard Action', attackType: 'Melee weapon', target: 'One creature\nLevel 21: One or two creatures', keywords: ['Martial', 'Reliable', 'Weapon'], computedAttack: 'Strength (+3) vs. AC', computedHit: '3d8 damage.' } };
const daze: StatBlockPower = { usage: 'utility', card: { name: 'Shrug It Off', usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', trigger: 'You are dazed.', effect: 'You are no longer dazed.' } };

test('bands: standard, minor, triggered — a free action with a trigger is triggered; basics lead their band', () => {
  assert.equal(bandOf(mba), 'standard');
  assert.equal(bandOf(cloud), 'minor');
  assert.equal(bandOf(challenge), 'trigger');
  assert.equal(bandOf(daze), 'trigger');
  const bands = bandsOf([brute, cloud, challenge, mba, wind, daze]);
  assert.deepEqual(bands.map(b => b.label), ['Standard Actions', 'Minor Actions', 'Triggered Actions']);
  assert.deepEqual(bands[0].powers.map(p => p.card.name), ['Melee Basic Attack', 'Second Wind', 'Brute Strike']);
});

test('the attack line prints the number alone and the first tier of a level-gated target', () => {
  assert.equal(attackLine(mba), 'Melee weapon (one creature); +3 vs. AC');
  assert.equal(attackLine(brute), 'Melee weapon (one creature); +3 vs. AC');
  assert.equal(attackLine(cloud), null);
  assert.equal(attackLine(wind), null);
});

test('a non-attack card leads its Effect line with the range; a personal card and a bare Melee print none', () => {
  assert.equal(effectLine(cloud), 'Close burst 1. The burst creates a cloud of darkness.');
  assert.equal(effectLine(wind), 'Spend a healing surge.');
  assert.equal(effectLine(challenge), 'You make a melee basic attack.');
  assert.deepEqual(powerLines(wind).map(l => l.label), ['Effect']);
  assert.deepEqual(powerLines(challenge).map(l => l.label), ['Trigger', 'Effect']);
});

test('the header carries the glyph, keywords, usage word and an action note only where the band does not say it', () => {
  assert.equal(powerHeader(mba), '⚔ Melee Basic Attack (Weapon) ✦ At-Will');
  assert.equal(powerHeader(cloud), '✹ Cloud of Darkness (Zone) ✦ Encounter');
  assert.equal(powerHeader(challenge), '⚔ Combat Challenge ✦ At-Will — Immediate Interrupt');
  assert.equal(powerHeader(daze), '◆ Shrug It Off ✦ Encounter — Free');
});

test('trait text: the Short Description wins, a long description is cut at a sentence, HTML is stripped', () => {
  assert.equal(traitDetailFrom({ 'Short Description': '  +2 to Intimidate. ' }, 'long flavour text here.'), '+2 to Intimidate.');
  const long = 'First sentence is short. ' + 'Second sentence runs on and on and on and on and on and on and on and on and on and on and on and on and on and on. ' + 'Third sentence adds more words than the cap allows for any block line to carry sensibly.';
  const cut = traitDetailFrom({}, long, 120);
  assert.equal(cut, 'First sentence is short.');
  assert.equal(traitDetailFrom({}, '<p>Bold <b>rules</b> text.</p>'), 'Bold rules text.');
  assert.equal(traitDetailFrom({}, ''), '');
});

test('the plain text copy has every band, the ability grid in the book order, and skips feats when asked', () => {
  const data: CharacterStatBlockData = {
    name: 'Vultryx', level: 1, tier: 'heroic', race: 'Drow', className: 'Fighter', size: 'Medium', languages: ['Common', 'Elven'],
    hp: 25, bloodied: 12, surges: 9, surgeValue: 6, ac: 12, fort: 12, ref: 12, will: 10, speed: 6, initiativeStr: '+1',
    passivePerception: 17, passiveInsight: 10, resistances: [],
    abilities: [{ name: 'Strength', total: 10, modStr: '+0' }, { name: 'Constitution', total: 10, modStr: '+0' }, { name: 'Dexterity', total: 12, modStr: '+1' }, { name: 'Intelligence', total: 10, modStr: '+0' }, { name: 'Wisdom', total: 10, modStr: '+0' }, { name: 'Charisma', total: 10, modStr: '+0' }],
    skills: [{ name: 'Athletics', totalStr: '+5', trained: true }, { name: 'Arcana', totalStr: '+0', trained: false }],
    traits: [{ label: 'Racial Traits', items: [{ name: 'Trance', detail: 'You need only four hours of rest.' }] }, { label: 'Class Features', items: [{ name: 'Combat Challenge' }] }],
    feats: [{ name: 'Alertness' }], equipment: [{ name: 'Longsword' }], powers: [mba, cloud, challenge],
    senses: ['Low-light Vision'], actionPoints: 1,
  };
  const text = statBlockText(data);
  const lines = text.split('\n');
  assert.equal(lines[0], 'Vultryx — Level 1 Drow Fighter');
  assert.equal(lines[1], 'Medium natural humanoid (drow) · Heroic tier');
  assert.ok(text.includes('Action Points 1'));
  assert.ok(text.includes('Initiative +1; Perception 17 (passive); Insight 10 (passive); Low-light Vision'));
  // 0.8.314: Combat Challenge is one of the printed powers, so the Traits band no longer repeats it.
  assert.ok(text.includes('TRAITS\nTrance (Racial): You need only four hours of rest.'));
  assert.ok(!text.includes('Combat Challenge (Class)'));
  assert.ok(text.includes('STANDARD ACTIONS\n⚔ Melee Basic Attack (Weapon) ✦ At-Will\n  Attack: Melee weapon (one creature); +3 vs. AC\n  Hit: 1d8 damage.'));
  assert.ok(text.includes('MINOR ACTIONS'));
  assert.ok(text.includes('TRIGGERED ACTIONS\n⚔ Combat Challenge ✦ At-Will — Immediate Interrupt\n  Trigger: An enemy marked by you shifts.'));
  assert.ok(text.includes('Skills Athletics +5; Arcana +0\nStr 10 (+0)   Dex 12 (+1)   Wis 10 (+0)\nCon 10 (+0)   Int 10 (+0)   Cha 10 (+0)\nAlignment Unaligned   Languages Common, Elven\nEquipment Longsword\nFeats Alertness'));
  assert.ok(!statBlockText(data, { feats: false }).includes('Feats '));
});
