import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardToHomebrewEntry, type PowerCard } from '../../packages/client/src/components/powercards/types.ts';

/** Power Card Studio → homebrew power bridge. */

function card(over: Partial<PowerCard>): PowerCard {
  return { id: 'c1', name: 'Test Power', usage: 'Encounter', keywords: [], ...over };
}

test('attack card maps fields and metadata', () => {
  const e = cardToHomebrewEntry(card({
    name: 'Storm Cut', level: 3, className: 'Fighter', powerType: 'Attack',
    actionType: 'Standard Action', attackType: 'Melee weapon',
    keywords: ['Martial', 'Weapon'],
    target: 'One creature', attack: 'Strength vs. AC',
    hit: '2[W] + Strength modifier damage.', effect: 'You shift 1 square.',
  })) as Record<string, any>;
  assert.equal(e.category, 'power');
  assert.equal(e.powerUsage, 'Encounter');
  assert.equal(e.powerType, 'Attack');
  assert.equal(e.tier, 'heroic');
  assert.deepEqual(e.keywords, ['Martial', 'Weapon']);
  assert.equal(e.fields['Attack'], 'Strength vs. AC');
  assert.equal(e.fields['Hit'], '2[W] + Strength modifier damage.');
  assert.equal(e.fields['Effect'], 'You shift 1 square.');
  assert.equal('Miss' in e.fields, false); // empty fields omitted
});

test('utility card: powerType Utility, usage null (Utility is a type, not a usage)', () => {
  const e = cardToHomebrewEntry(card({ usage: 'Utility', level: 22 })) as Record<string, any>;
  assert.equal(e.powerType, 'Utility');
  assert.equal(e.powerUsage, null);
  assert.equal(e.tier, 'epic');
});

test('unnamed/levelless card degrades safely', () => {
  const e = cardToHomebrewEntry(card({ name: '', level: null })) as Record<string, any>;
  assert.equal(e.name, 'Unnamed Power');
  assert.equal(e.level, null);
  assert.equal(e.tier, null);
});

// ── cardFromEntry range precedence ──────────────────────────
// Tracker: "Power cards lose ranged value in builder" — the bare top-level
// attackType ("Ranged") must never shadow the full range string.

import { cardFromEntry } from '../../packages/client/src/components/powercards/types.ts';

// ── Multi-attack powers (the CB printed-card bug class) ─────
// Real Force Orb data shape: 'Primary Target' instead of 'Target', a
// secondary section whose keys carry a LEADING SPACE, and a second ' Hit'.

const FORCE_ORB_FIELDS = {
  'Hit': '2d8 + Intelligence modifier force damage. Make a secondary attack.',
  ' Hit': '1d10 + Intelligence modifier force damage.',
  'Class': 'ID_FMP_CLASS_9',
  'Level': '1',
  'Attack': 'Intelligence vs. Reflex',
  'Display': 'Wizard Attack 1',
  'Keywords': 'Arcane, Force, Evocation, Implement',
  'Power Type': 'Attack',
  'Action Type': 'Standard action',
  'Attack Type': 'Ranged 20',
  'Power Usage': 'Encounter',
  'Primary Target': 'One creature or object',
  ' Secondary Attack': 'Intelligence vs. Reflex',
  ' Secondary Target': 'Each enemy other than the primary target',
  ' Secondary Attack Type': 'Area burst 1 centered on the primary target',
};

test('multi-attack power: Primary Target fallback + full secondary section, in order', () => {
  const c = cardFromEntry({ name: 'Force Orb', fields: { ...FORCE_ORB_FIELDS } });
  assert.equal(c.target, 'One creature or object'); // was: no target line at all
  assert.equal(c.attack, 'Intelligence vs. Reflex');
  assert.equal(c.hit, FORCE_ORB_FIELDS['Hit']);
  const lines = (c.extraLines ?? []).map(l => `${l.label}: ${l.text}`);
  assert.deepEqual(lines, [
    'Secondary Attack Type: Area burst 1 centered on the primary target',
    'Secondary Target: Each enemy other than the primary target',
    'Secondary Attack: Intelligence vs. Reflex',
    'Hit: 1d10 + Intelligence modifier force damage.',
  ]);
  // Metadata never leaks into extra lines.
  assert.equal(lines.some(l => l.startsWith('Class') || l.startsWith('Display')), false);
});

test('Primary Attack fallback + tertiary sections + unknown stat lines are never dropped', () => {
  const c = cardFromEntry({
    name: 'Bloody Throw-ish',
    fields: {
      'Primary Attack': 'Dexterity vs. AC',
      'Primary Target': 'One creature',
      'Hit': '1[W] damage.',
      ' Secondary Attack': 'Dexterity vs. AC',
      ' Tertiary Attack': 'Dexterity vs. AC',
      ' Tertiary Target': 'One or two creatures',
      'Aftereffect': 'The target is slowed (save ends).',
      'Requirement': 'You must be wielding a light thrown weapon.',
    },
  });
  assert.equal(c.attack, 'Dexterity vs. AC');
  assert.equal(c.target, 'One creature');
  const labels = (c.extraLines ?? []).map(l => l.label);
  assert.deepEqual(labels, ['Secondary Attack', 'Tertiary Target', 'Tertiary Attack', 'Aftereffect']);
  // Requirement is consumed by the card's fixed field, not duplicated.
  assert.equal(c.requirement, 'You must be wielding a light thrown weapon.');
});

test('augmentable power fold: leading-space keys label as "(Augment N)" lines in order', () => {
  // Brutal Barrage shape: base lines + the Augment 4 version folded into
  // the SAME entry via leading-space keys + an 'Augment' cost field.
  const c = cardFromEntry({
    name: 'Brutal Barrage',
    fields: {
      'Target': 'One creature',
      'Attack': 'Constitution vs. AC. Make the attack three times.',
      'Hit': 'Constitution modifier damage.',
      'Effect': 'If you hit the target two or more times, it falls prone.',
      ' Attack': 'Constitution vs. AC. Make the attack four times.',
      ' Hit': 'Constitution modifier + Charisma modifier damage.',
      'Augment': '4',
      'Keywords': 'Augmentable, Psionic, Weapon',
    },
  });
  assert.equal(c.attack, 'Constitution vs. AC. Make the attack three times.');
  assert.deepEqual((c.extraLines ?? []).map(l => l.label), ['Attack (Augment 4)', 'Hit (Augment 4)']);
  // The Augment cost field itself is folded into the labels, not a line.
  assert.equal((c.extraLines ?? []).some(l => l.label === 'Augment'), false);
});

import { orderedPowerStatLines } from '../../packages/client/src/components/powercards/types.ts';

test('orderedPowerStatLines: entry pages get book order, not alphabetical-with-spaces-first', () => {
  const lines = orderedPowerStatLines({
    ' Hit': '1d10 + Intelligence modifier force damage.',
    'Hit': '2d8 + Intelligence modifier force damage. Make a secondary attack.',
    'Attack': 'Intelligence vs. Reflex',
    'Primary Target': 'One creature or object',
    ' Secondary Attack': 'Intelligence vs. Reflex',
    'Class': 'ID_FMP_CLASS_9',
    'Power Usage': 'Encounter',
  });
  assert.deepEqual(lines.map(l => l.label), [
    'Primary Target', 'Attack', 'Hit', 'Secondary Attack', 'Hit',
  ]);
});

test('both Sustain variants present: the unchosen one surfaces instead of vanishing', () => {
  const c = cardFromEntry({
    name: 'Sustainer', fields: {
      'Sustain Minor': 'The zone persists.',
      'Sustain Standard': 'The zone grows by 1.',
    },
  });
  assert.equal(c.sustain, 'The zone persists.');
  assert.deepEqual((c.extraLines ?? []).map(l => `${l.label}: ${l.text}`),
    ['Sustain Standard: The zone grows by 1.']);
});

test('extraLines round-trip to homebrew fields under their original keys', () => {
  const c = cardFromEntry({ name: 'Force Orb', fields: { ...FORCE_ORB_FIELDS } });
  const e = cardToHomebrewEntry(c) as Record<string, any>;
  assert.equal(e.fields[' Secondary Attack'], 'Intelligence vs. Reflex');
  assert.equal(e.fields[' Hit'], '1d10 + Intelligence modifier force damage.');
  // And re-importing the homebrew entry rebuilds the same card lines.
  const c2 = cardFromEntry({ name: 'Force Orb', fields: e.fields });
  assert.deepEqual(
    (c2.extraLines ?? []).map(l => l.label + '|' + l.text),
    (c.extraLines ?? []).map(l => l.label + '|' + l.text),
  );
});

test('cardFromEntry prefers attackTypeDetail, then fields, over bare attackType', () => {
  // Lance of Faith shape: bare "Ranged" top-level, "Ranged 5" in detail+fields.
  const full = cardFromEntry({
    name: 'Lance of Faith', attackType: 'Ranged', attackTypeDetail: 'Ranged 5',
    fields: { 'Attack Type': 'Ranged 5' },
  });
  assert.equal(full.attackType, 'Ranged 5');
  // No detail but fields carry the range (older payload shapes).
  const fieldsOnly = cardFromEntry({
    name: 'X', attackType: 'Close', fields: { 'Attack Type': 'Close burst 3' },
  });
  assert.equal(fieldsOnly.attackType, 'Close burst 3');
  // Bare type only — still shown rather than dropped.
  const bareOnly = cardFromEntry({ name: 'Y', attackType: 'Melee weapon', fields: {} });
  assert.equal(bareOnly.attackType, 'Melee weapon');
});
