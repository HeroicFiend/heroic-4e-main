/**
 * 0.8.365 (lane R — EWw0opTa "Cannot Apply Rider Effects on Tokens"): the table's one reader of what a power's
 * Hit / Miss / Effect / Aftereffect / Sustain line leaves on a creature (packages/client/src/utils/riderEffect.ts
 * `readLineEffects`), one or two printed sentences per kind, and the page wiring that lays it, shows it, and lets it be
 * unticked. Scoreboard: scripts/line-effects-scoreboard.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readLineEffects, type LineKind } from '../../packages/client/src/utils/riderEffect.ts';

const ABIL = { Strength: 16, Constitution: 14, Dexterity: 14, Intelligence: 14, Wisdom: 18, Charisma: 14 };
const one = (line: LineKind, text: string) => {
  const r = readLineEffects(text, { line, abilities: ABIL });
  assert.equal(r.unseen.length, 0, `unseen: ${r.unseen.join(' | ')}`);
  assert.equal(r.effects.length, 1, JSON.stringify(r));
  return r.effects[0];
};

test('Word of Exchange: the next ally attack against the target deals 1d8 extra and that ally gains Wisdom temporary hit points', () => {
  const e = one('hit', 'The next attack against the target from one of your allies before the end of your next turn deals 1d8 extra damage, and that ally gains temporary hit points equal to your Wisdom modifier.');
  assert.equal(e.who, 'target');
  assert.equal(e.duration, 'untilEndOfNextTurn');
  assert.deepEqual(e.nextAttack, { by: 'ally', extraDice: '1d8', tempHp: 4 });
  assert.equal(e.counted, true);
});

test('your own next attack: a +2 to that attack roll, spent by the user only', () => {
  const e = one('effect', 'Your next attack against the target before the end of your next turn gains a +2 bonus to the attack roll.');
  assert.equal(e.who, 'target');
  assert.deepEqual(e.nextAttack, { by: 'self', attack: 2 });
});

test('numbers: attack, damage, saving throws, speed, defenses', () => {
  assert.deepEqual(one('hit', 'The target takes a -2 penalty to attack rolls until the end of your next turn.').bonuses, { attack: -2 });
  const dmg = one('effect', 'You gain a +2 power bonus to damage rolls until the end of your next turn.');
  assert.equal(dmg.who, 'self'); assert.deepEqual(dmg.bonuses, { damage: 2 });
  const save = one('hit', 'The target takes a -2 penalty to saving throws (save ends).');
  assert.equal(save.duration, 'saveEnds'); assert.deepEqual(save.bonuses, { save: -2 });
  const speed = one('effect', 'Allies within 5 squares of you gain a +2 bonus to speed until the end of your next turn.');
  assert.equal(speed.who, 'allies'); assert.deepEqual(speed.bonuses, { speed: 2 });
  const split = one('effect', 'You and each ally within 5 squares of you gain a +1 bonus to all defenses until the end of your next turn.');
  assert.equal(split.who, 'selfAndAllies'); assert.deepEqual(split.bonuses, { all: 1 });
});

test('resist and vulnerable', () => {
  assert.deepEqual(one('hit', 'The target gains vulnerable 5 fire until the end of your next turn.').resist, { fire: -5 });
  const r = one('effect', 'You gain resist 10 to all damage until the start of your next turn.');
  assert.equal(r.duration, 'untilStartOfNextTurn'); assert.deepEqual(r.resist, { all: 10 });
});

test('conditions, marks, combat advantage, ongoing: what the Hit-line pipeline already lays is not laid twice', () => {
  for (const s of ['The target is dazed (save ends).', 'The target is marked until the end of your next turn.',
    'The target grants combat advantage until the end of your next turn.', 'The target takes ongoing 5 fire damage (save ends).']) {
    const e = one('hit', s);
    assert.equal(e.byHitPipeline, true, s); assert.equal(e.counted, true, s);
    assert.equal(e.conditions, undefined, s); assert.equal(e.ongoing, undefined, s);
  }
  // The engine grammar's condition the pipeline does not read: laid by the reader.
  assert.deepEqual(one('effect', 'The target cannot take opportunity actions until the end of your next turn.').conditions, ['noOpportunityAttacks']);
  // An Aftereffect line: its own condition, save ends.
  const after = one('aftereffect', 'The target is slowed (save ends).');
  assert.deepEqual(after.conditions, ['slowed']); assert.equal(after.duration, 'saveEnds');
});

test('regeneration', () => {
  assert.equal(one('effect', 'You gain regeneration 5 until the end of the encounter.').regeneration, 5);
  const alone = one('effect', 'Regeneration 5.');
  assert.equal(alone.who, 'self'); assert.equal(alone.regeneration, 5);
});

test('the clocks: an event, the end of your turn, save ends, the encounter', () => {
  const ev = one('effect', 'You gain a +2 bonus to AC until you move.');
  assert.equal(ev.until, 'until you move'); assert.equal(ev.duration, 'encounter'); assert.deepEqual(ev.bonuses, { ac: 2 });
  assert.equal(one('effect', 'You gain a +2 bonus to attack rolls until the end of your turn.').duration, 'untilEndOfYourTurn');
  assert.equal(one('hit', 'The target takes a -2 penalty to AC until the end of its next turn.').whoseTarget, true);
});

test('a sentence the table cannot count is a named note; a conditional one too; a zone is not a creature', () => {
  const note = one('effect', 'The target cannot shift until the end of your next turn.');
  assert.equal(note.text, 'The target cannot shift until the end of your next turn.');
  const cond = one('effect', 'If that attack hits, the creature that is hit grants combat advantage until the end of your next turn.');
  assert.equal(cond.counted, false); assert.equal(cond.bonuses, undefined);
  const zone = readLineEffects('The burst creates a zone of fire that lasts until the end of your next turn.', { line: 'effect' });
  assert.deepEqual(zone.effects, []); assert.equal(zone.offCreature.length, 1);
});

test('the page lays the lines, folds next-attack riders into the roll, and lets each be unticked', () => {
  const page = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(page, /attachLineEffects\(power, fields, res, attackerTok\);\s*foldNextAttackRiders\(res, attackerTok, riderLines\);/);
  assert.match(page, /const nextAtk = nextAttackRiders\(t, attackerTok\)/, 'a next-attack bonus is in the attack roll');
  assert.match(page, /extra \+= parseDiceExpression\(r\.rider\.extraDice\)\.total/, 'dice extra damage is rolled on the hit');
  assert.match(page, /else if \(e\.kind === 'line' && \(e as unknown as LineHitEffect\)\.line\) \{/, 'the DM approval lands line riders');
  assert.match(page, /spendNextAttacksOn\(tok, p\.attackerTokenId \?\? null\);/);
  assert.match(page, /:riders="attackRiderList"\s+:skipped="attackSkips"/);
  assert.match(page, /@toggle-rider="onToggleAttackRider"/);
  assert.match(page, /data-apply-riders/, 'the DM approval card lists them with a box each');
  // The watch on attackResult is declared after attackResult (no setup TDZ).
  assert.ok(page.indexOf('watch(attackResult, () => { attackSkips.value') > page.indexOf('const attackResult = ref'));
  const overlay = readFileSync('packages/client/src/components/vtt/AttackResolutionOverlay.vue', 'utf8');
  assert.match(overlay, /data-attack-riders/);
  assert.match(overlay, /'toggle-rider'/);
});
