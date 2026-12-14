// Playable notes, step 1 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): a noted line → by-hand offers, read by the
// grammar from the line's own words. The shapes are the coverage audit's most common noted ones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestFromNote, withClock } from '../../src/combat/noteSuggestions.js';

const labels = (text: string) => suggestFromNote(text).map(s => `${s.to}${s.needsClock ? '?' : ''}: ${s.label}`);

test('a condition behind an "if" head is offered on its printed clock, to the target', () => {
  assert.deepEqual(labels('If the target is bloodied, it is dazed (save ends).'), ['targets: Dazed (save ends)']);
  assert.deepEqual(labels('If the target is in the origin square of the burst, the target is also blinded until the end of your next turn'), ['targets: Blinded (until the end of your next turn)']);
  assert.deepEqual(labels('it is slowed until the end of its next turn'), ['targets: Slowed (until the end of its next turn)']);
});

test('a condition printed with no clock asks for one', () => {
  const [s] = suggestFromNote('you are dazed');
  assert.equal(s.to, 'self');
  assert.equal(s.needsClock, true);
  assert.equal(s.label, 'Dazed');
  assert.deepEqual(withClock(s, 'saveEnds'), { kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target' });
});

test('conditions and ongoing damage under one save stay one save', () => {
  assert.deepEqual(labels('1d10 + Wisdom modifier psychic damage, and target is dazed and takes ongoing 5 thunder damage (save ends both).'),
    ['targets: Dazed + ongoing 5 thunder (save ends both)']);
  const [g] = suggestFromNote('The target is stunned and weakened (save ends both).');
  assert.deepEqual(g.effect, { kind: 'saveGroup', conditions: ['stunned', 'weakened'], who: 'target' });
});

test('damage, ongoing damage and the user\'s own cost', () => {
  assert.deepEqual(labels('If you miss with an encounter attack power against a creature that has your deathmark, the attack still deals 1d6 + your Charisma modifier damage'), ['targets: 1d6 + Cha mod damage']);
  assert.deepEqual(labels('If you do so, you take 10 damage'), ['self: 10 damage']);
  assert.deepEqual(labels('If you score a critical hit with this power, the target and each enemy adjacent to the target take ongoing 5 fire damage (save ends)'), ['targets: Ongoing 5 fire damage (save ends)']);
  assert.deepEqual(labels('If it cannot do so, it takes another 5 psychic damage'), ['targets: 5 psychic damage']);
});

test('forced movement, prone, shifts and teleports', () => {
  assert.deepEqual(labels('You slide the target 2 squares and knock it prone.'), ['targets: Slide 2 squares', 'targets: Knock prone']);
  assert.deepEqual(labels('If the attack hits and deals damage, you slide the ally 1 square after the damage is dealt'), ['ally: Slide 1 square']);
  assert.deepEqual(labels('If at least one of the attacks hits, you can shift 2 squares'), ['self: Shift 2 squares']);
  assert.deepEqual(labels('If you are hidden from the target, you can teleport 2 squares to a square adjacent to the target before the attack'), ['self: Teleport 2 squares']);
});

test('healing, surges and temporary hit points', () => {
  assert.deepEqual(labels('Each ally within 5 squares of you regains hit points as if he or she had spent a healing surge.'), ['ally: Regain HP as a surge (no surge spent)']);
  assert.deepEqual(labels('If this power reduces the target to 0 hit points, each ally adjacent to your spirit companion can spend a healing surge'), ['ally: Spend a healing surge']);
  assert.deepEqual(labels('Until the end of the encounter, whenever the target starts his or her turn and is not bloodied, he or she gains 4 temporary hit points'), ['targets: 4 temporary HP']);
  assert.deepEqual(labels('If the attack misses, the target instead regains 0 hit points'), []);
});

test('bonuses keep the restriction they print, or are not offered', () => {
  assert.deepEqual(labels('Until the end of your next turn, you gain a +2 power bonus to AC and Reflex.'), ['self: +2 to AC, Ref (until the end of your next turn)']);
  // "against it" binds the power's target, which a by-hand command does not carry: no offer rather than a wider one.
  assert.deepEqual(labels('One ally adjacent to the target gains a +2 power bonus to damage rolls against it until the start of your next turn'), []);
  // A wider bonus than the text is a wrong offer: the "against opportunity attacks you provoke" restriction is not dropped.
  for (const s of suggestFromNote('You gain a +4 bonus to all defenses against any opportunity attack you provoke with this movement')) {
    assert.notEqual(JSON.stringify(s.effect).includes('"which":"all"') && !JSON.stringify(s.effect).includes('against'), true, s.label);
  }
  assert.deepEqual(labels('♦ Gain a +0 bonus to all defenses until the end of your next turn'), []);
});

test('mentions that change nothing are not offered', () => {
  assert.deepEqual(labels('the target cannot be dominated by the succubus again this encounter'), []);
  assert.deepEqual(labels('you negate any marks the target has applied'), []);
  assert.deepEqual(labels('The targets don\'t grant combat advantage until the end of your next turn'), []);
  assert.deepEqual(labels('if the dark creeper has combat advantage against it'), []);
  assert.deepEqual(labels('Target restriction: One creature that is prone, adjacent to blocking terrain, or adjacent to an ally'), []);
  assert.deepEqual(labels('celestial lion: stat line not understood (gains a +2 bonus to speed when charging)'), []);
  assert.deepEqual(labels(''), []);
});

test('every offer is a one-tap effect aimed at the command\'s target', () => {
  const lines = [
    'The target is marked until the end of your next turn', 'You push the target 3 squares', 'The target gains vulnerable 5 radiant until the end of your next turn',
    'You gain resist 5 fire until the end of your next turn', 'Until this mark ends, the target grants combat advantage to you',
  ];
  for (const l of lines) {
    const out = suggestFromNote(l);
    assert.ok(out.length >= 1, l);
    for (const s of out) assert.equal((s.effect as { who?: string }).who, 'target', l);
  }
});

test('an amount scaled by an ability is offered, and labelled by it (not a +0)', () => {
  assert.deepEqual(labels('You or one ally within 5 squares of you gains resistance to all damage until the end of your next turn. The resistance equals your Constitution modifier.'),
    ['ally: Resist Con mod all (until the end of your next turn)']);
});

test('the tail of a split heal ("3d6 additional hit points") is a heal the player aims', () => {
  assert.deepEqual(labels('3d6 additional hit points'), ['any: Regain 3d6 HP']);
});

test('Wild Shape\'s descriptive lines are no play effect; its unenforced item line stays noted', async () => {
  const { noteFamilyOf, isNoPlayEffect, RESIDUAL_RULE } = await import('../../src/combat/families.js');
  const rule = (t: string) => { const k = noteFamilyOf(t); return isNoPlayEffect(k) ? `${k} (rule ${RESIDUAL_RULE[k]})` : `noted ${k}`; };
  // Enforced by attack.ts's beast-form keyword gate; the engine already plays the form on the sheet's numbers.
  assert.equal(rule("While you are in beast form, you can't use weapon or implement attack powers that lack the beast form keyword, although you can sustain such powers"), 'none.restatedRule (rule 3)');
  assert.equal(rule("normally doesn't change your game statistics"), 'none.restatedRule (rule 3)');
  for (const t of ['You choose a specific form whenever you use wild shape to change into beast form', 'The beast form is your size, resembles a natural beast or a fey beast',
    'Your equipment becomes part of your beast form', 'you drop anything you are holding, except implements you can use', 'While equipment is part of your beast form, it cannot be removed']) {
    assert.equal(rule(t), 'none.polymorphForm (rule 1)', t);
  }
  assert.match(rule('not the properties or the powers of weapons or the powers of wondrous items'), /^noted /);
});
