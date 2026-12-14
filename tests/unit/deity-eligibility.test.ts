import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility } from '../../packages/server/src/services/builder.ts';

// Regression for the deity feat-eligibility fix: the old `/must worship (\w+)/`
// regex captured only the first word ("the"/"a"), so every multi-word or
// generic worship clause wrongly read ineligible for an actual worshipper.

const divine = (deityName?: string) => ({ classPowerSource: 'Divine', ...(deityName ? { deityName } : {}) });

test('multi-word deity: Raven Queen worshipper is eligible', () => {
  const r = checkFeatEligibility('must worship the Raven Queen', null, 11, divine('The Raven Queen'));
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'full');
});

test('multi-word deity: a Bahamut worshipper is NOT eligible for a Raven Queen feat', () => {
  const r = checkFeatEligibility('must worship the Raven Queen', null, 11, divine('Bahamut'));
  assert.equal(r.eligible, false);
});

test('partial deity name in prereq matches full display name (Berronar ⊂ Berronar Truesilver)', () => {
  const r = checkFeatEligibility('must worship Berronar', null, 1, divine('Berronar Truesilver'));
  assert.equal(r.eligible, true);
});

test('multi-deity list: any "also worships" entry satisfies', () => {
  const r = checkFeatEligibility('must worship the Raven Queen', null, 11, divine('Bahamut, The Raven Queen'));
  assert.equal(r.eligible, true);
});

test('single-word deity still works (regression guard)', () => {
  assert.equal(checkFeatEligibility('must worship Bahamut', null, 1, divine('Bahamut')).eligible, true);
  assert.equal(checkFeatEligibility('must worship Bahamut', null, 1, divine('Pelor')).eligible, false);
});

test('domain form: a worshipper is not blocked (domain unverifiable → partial, not ineligible)', () => {
  const r = checkFeatEligibility('must worship a deity of the Sea domain', null, 1, divine('Melora'));
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'partial');
});

test('domain form: non-divine class with no deity is permanently ineligible', () => {
  const r = checkFeatEligibility('must worship a deity of the Sea domain', null, 1, { classPowerSource: 'Martial' });
  assert.equal(r.eligible, false);
});

test('specific deity: non-divine class with no deity is permanently ineligible', () => {
  const r = checkFeatEligibility('must worship the Raven Queen', null, 11, { classPowerSource: 'Arcane' });
  assert.equal(r.eligible, false);
});

// 0.8.351 (B-RULES2): any character can worship a deity (the Details step offers the picker to every class), so with
// no deity chosen the clause is not met — for a divine class too — and the note says where to choose one. Before, a
// divine class with no deity was left open (advisory): Spirit of Hestavar was offered to a leader worshipping no one.
test('specific deity: divine class with no deity chosen is not met yet, and the note says where to choose one', () => {
  const r = checkFeatEligibility('must worship the Raven Queen', null, 11, { classPowerSource: 'Divine' });
  assert.equal(r.eligible, false);
  assert.match(r.note ?? '', /Requires worship of the Raven Queen — pick the deity on the Details step/);
});

test('polytheist-or-worship clause is satisfied by the polytheist branch', () => {
  const r = checkFeatEligibility('polytheist or must worship Bane', null, 1, { classPowerSource: 'Divine' });
  assert.equal(r.eligible, true);
});

test('realistic full prereq does not hard-block a matching character', () => {
  const ctx = { className: 'Avenger', classPowerSource: 'Divine', deityName: 'The Raven Queen' };
  const r = checkFeatEligibility('11th level, avenger, must worship the Raven Queen; Paragon Tier', 'paragon', 11, ctx);
  assert.equal(r.eligible, true);
});

// Wave-2 P2: the data is inconsistent about diacritics — Eyes of Selune's
// prereq says "must worship Selune" while the deity entry is "Selûne".
// Both sides fold accents (NFKD) before matching.
test('accent fold: prereq "Selune" matches worshipper of "Selûne"', () => {
  const r = checkFeatEligibility('must worship Selune', null, 1, divine('Selûne'));
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'full');
});

test('accent fold: accented prereq matches unaccented character deity', () => {
  const r = checkFeatEligibility('must worship Selûne', null, 1, divine('Selune'));
  assert.equal(r.eligible, true);
});

test('accent fold: different deity still ineligible', () => {
  const r = checkFeatEligibility('must worship Selune', null, 1, divine('Sehanine'));
  assert.equal(r.eligible, false);
});
