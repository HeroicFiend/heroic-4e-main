/**
 * 0.8.360 — the powers a class choice changes (utils/keyedPowerLines.ts; tracker GYJHeDpAdKHoY6CS4Dlp).
 * The fields below are the powers' own, as /api/builder/powers serves them (indented lines keep a leading space).
 *
 * Run: node --import tsx --test tests/unit/keyed-power-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { keyedLineLabels, powersWithKeyedLine } from '../../packages/client/src/utils/keyedPowerLines.js';

const power = (id: string, name: string, level: number, fields: Record<string, string>) =>
  ({ id, name, level, powerUsage: 'Encounter', displayText: `Invoker Attack ${level}`, fields: { Hit: '1d6 damage.', Target: 'One creature', ...fields } });

const INVOKER = [
  power('p3', 'Glyph of Imprisonment', 7, { ' Covenant of Preservation': 'One ally within 5 squares of the target can shift 2 squares.' }),
  power('p1', 'Thunder of Judgment', 1, { ' Covenant of Wrath': 'You also push the target a number of squares equal to your Constitution modifier.' }),
  power('p2', 'Blades of Astral Fire', 1, { ' Covenant of Preservation': 'The bonus to AC equals your Intelligence modifier.' }),
  power('p4', 'Chains of Carceri', 3, { 'Covenant of Wrath': 'The attack deals extra damage equal to your Constitution modifier.' }),
  power('p5', 'Word of Fiery Condemnation', 13, { ' Covenant of Malediction (Fear)': 'The target takes a -2 penalty to attack rolls.' }),
  power('p6', 'Spear of the Inquisitor', 1, { ' Covenant of Malediction': 'The target is also slowed.' }),
  power('p7', 'Avenging Light', 1, {}),
  power('p1b', 'Thunder of Judgment', 1, { ' Covenant of Wrath': 'You also push the target a number of squares equal to your Constitution modifier.' }),
];
const names = INVOKER.flatMap(p => Object.keys(p.fields));

describe('which printed line belongs to a choice', () => {
  it('the choice\'s own name, however the power indents it', () => {
    assert.deepEqual(keyedLineLabels('Covenant of Wrath', names), ['Covenant of Wrath']);
  });

  it('a trailing "(Fear)" on the line is the same line', () => {
    assert.deepEqual(keyedLineLabels('Covenant of Malediction', names).sort(), ['Covenant of Malediction', 'Covenant of Malediction (Fear)']);
  });

  it('a hybrid\'s choice: "Manifestation of Wrath" finds the Covenant of Wrath lines', () => {
    assert.deepEqual(keyedLineLabels('Manifestation of Wrath', names), ['Covenant of Wrath']);
  });

  it('a choice marked hybrid matches by its plain name', () => {
    assert.deepEqual(keyedLineLabels('Tactical Presence (Hybrid)', ['Tactical Presence', 'Hit']), ['Tactical Presence']);
    assert.deepEqual(keyedLineLabels('Hybrid Aegis of Shielding', [' Aegis of Shielding', 'Aegis of Assault']), ['Aegis of Shielding']);
  });

  it('a choice no power names finds nothing — and the card\'s ordinary lines are never a match', () => {
    assert.deepEqual(keyedLineLabels("Healer's Lore", names), []);
    assert.deepEqual(keyedLineLabels('Hit', ['Hit', 'Miss']), ['Hit'], 'only asked of class features; an exact name is an exact name');
    assert.deepEqual(keyedLineLabels('Channel Divinity', names), []);
  });
});

describe('the list the sidebar shows', () => {
  it('Covenant of Wrath: its powers, lowest level first, each with the printed line', () => {
    const { label, rows } = powersWithKeyedLine('Covenant of Wrath', INVOKER);
    assert.equal(label, 'Covenant of Wrath');
    assert.deepEqual(rows.map(r => r.name), ['Thunder of Judgment', 'Chains of Carceri']);
    assert.equal(rows[0].text, 'You also push the target a number of squares equal to your Constitution modifier.');
    assert.equal(rows[0].display, 'Invoker Attack 1');
  });

  it('a power listed twice by the API is one row', () => {
    assert.equal(powersWithKeyedLine('Covenant of Wrath', INVOKER).rows.filter(r => r.name === 'Thunder of Judgment').length, 1);
  });

  it('Manifestation of Wrath says which line it found', () => {
    const { label, rows } = powersWithKeyedLine('Manifestation of Wrath', INVOKER);
    assert.equal(label, 'Covenant of Wrath');
    assert.equal(rows.length, 2);
  });

  it('Covenant of Malediction takes both spellings and names the plain one', () => {
    const { label, rows } = powersWithKeyedLine('Covenant of Malediction', INVOKER);
    assert.equal(label, 'Covenant of Malediction');
    assert.deepEqual(rows.map(r => r.name), ['Spear of the Inquisitor', 'Word of Fiery Condemnation']);
  });

  it('nothing to show is nothing', () => {
    assert.deepEqual(powersWithKeyedLine("Healer's Lore", INVOKER), { label: null, rows: [] });
    assert.deepEqual(powersWithKeyedLine('Covenant of Wrath', []), { label: null, rows: [] });
  });
});
