/**
 * 0.8.309 — "Add text to power": a homebrew feat can put one reminder line on a power's card.
 *
 * CBLoader spells it as a `modify` on the power, and that is what the visual rules editor writes:
 *
 *   <modify type="Power" name="ID_FMP_POWER_2104" Field="Added Text"
 *           value="You may shift 1 square before the attack." />
 *
 * The target can be an official internal id, a homebrew id (homebrew:<pack>:<entry> — what the grant-by-name
 * search stores), or the power's printed name, because a hand-written .part will use whichever the author
 * knows. The line renders under a "<feat name>:" label wherever a power card is drawn, and in the delve it
 * is folded into the Effect text so the compiler reads it if the grammar covers the sentence and the seat
 * reports it as not automated if it does not.
 *
 * Run: node --import tsx --test tests/unit/power-text-additions.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  collectPowerTextAdditions, powerTextAdditionsFor, isPowerTextAddition,
  POWER_TEXT_FIELD, POWER_TEXT_FIELDS,
} from '../../packages/shared/src/rules/powerTextAdditions.js';
import {
  validateAuthoredRule, summarizeAuthoredRule, newPowerTextRule,
} from '../../packages/client/src/utils/ruleNodeAuthoring.js';
import { withAddedPowerText } from '../../packages/client/src/proving/heroSetup.js';

const node = (attrs: Record<string, string>) => ({ tag: 'modify' as const, attrs });

const quillfolkFeat = {
  name: 'Mending Stride',
  rules: [node({
    type: 'Power', name: 'ID_FMP_POWER_2104', Field: POWER_TEXT_FIELD,
    value: 'You may shift 1 square before the attack.',
  })],
};

// ── 1. What counts as an "add text to power" rule ─────────────────────────

test('the editor-authored shape is recognised', () => {
  assert.ok(isPowerTextAddition(quillfolkFeat.rules[0]));
  assert.equal(POWER_TEXT_FIELD, 'Added Text');
});

test('a hand-written .part may say Field="Reminder" instead', () => {
  assert.ok(isPowerTextAddition(node({ type: 'Power', name: 'Cleave', Field: 'Reminder', value: 'Ask the DM.' })));
  assert.deepEqual([...POWER_TEXT_FIELDS], ['added text', 'reminder']);
});

test('case and the lowercase attribute spellings CBLoader also writes', () => {
  assert.ok(isPowerTextAddition(node({ type: 'power', name: 'Cleave', field: 'added text', value: 'x' })));
  assert.ok(isPowerTextAddition(node({ name: 'Cleave', Field: 'Added Text', value: 'x' })), 'type may be omitted');
});

test('other modify rules are NOT swept up by this reader', () => {
  assert.ok(!isPowerTextAddition(node({ type: 'Power', name: 'Cleave', Field: 'Keywords', 'list-addition': 'Reliable' })));
  assert.ok(!isPowerTextAddition(node({ type: 'Weapon', name: 'Battleaxe', Field: 'Properties', 'list-addition': 'High Crit' })));
  assert.ok(!isPowerTextAddition(node({ type: 'Skill Training', name: 'Diplomacy', Field: 'UniversalClassSkill', value: 'true' })));
  assert.ok(!isPowerTextAddition({ tag: 'grant', attrs: { name: 'X', Field: 'Added Text', value: 'y' } } as never));
});

test('an incomplete row adds nothing — no target, or no text', () => {
  assert.ok(!isPowerTextAddition(node({ type: 'Power', name: '', Field: POWER_TEXT_FIELD, value: 'x' })));
  assert.ok(!isPowerTextAddition(node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: '  ' })));
});

// ── 2. Collecting them, labelled by their source entry ────────────────────

test("the label is the SOURCE entry's name — that is the '<feat name>:' on the card", () => {
  const rows = collectPowerTextAdditions([quillfolkFeat]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].label, 'Mending Stride');
  assert.equal(rows[0].text, 'You may shift 1 square before the attack.');
  assert.equal(rows[0].target, 'ID_FMP_POWER_2104');
});

test('a source with no name contributes nothing — the line would have no label to print', () => {
  assert.deepEqual(collectPowerTextAdditions([{ name: '', rules: quillfolkFeat.rules }]), []);
});

test('entries with no rules, or none of this kind, are simply skipped', () => {
  assert.deepEqual(collectPowerTextAdditions([{ name: 'Toughness', rules: [] }]), []);
  assert.deepEqual(collectPowerTextAdditions([]), []);
});

// ── 3. Matching a line to a card ──────────────────────────────────────────

test('by official internal id, by homebrew id, and by printed name', () => {
  const rows = collectPowerTextAdditions([
    quillfolkFeat,
    { name: 'Pack Ritual', rules: [node({ type: 'Power', name: 'homebrew:sample:quillfolk-gift', Field: POWER_TEXT_FIELD, value: 'Once per day.' })] },
    { name: 'Old Habits', rules: [node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'Also pushes 1.' })] },
  ]);
  assert.equal(powerTextAdditionsFor(rows, { name: 'Reaping Strike', id: 'ID_FMP_POWER_2104' }).length, 1);
  assert.equal(powerTextAdditionsFor(rows, { name: 'Gift', id: 'homebrew:sample:quillfolk-gift' })[0].label, 'Pack Ritual');
  assert.equal(powerTextAdditionsFor(rows, { name: 'Cleave', id: 'some-uuid' })[0].text, 'Also pushes 1.');
  assert.deepEqual(powerTextAdditionsFor(rows, { name: 'Sure Strike', id: 'ID_FMP_POWER_9' }), []);
});

test('the match is case-insensitive on the printed name', () => {
  const rows = collectPowerTextAdditions([
    { name: 'Old Habits', rules: [node({ type: 'Power', name: 'cleave', Field: POWER_TEXT_FIELD, value: 'x' })] },
  ]);
  assert.equal(powerTextAdditionsFor(rows, { name: 'Cleave' }).length, 1);
});

test('a power with nothing to identify it matches nothing', () => {
  const rows = collectPowerTextAdditions([quillfolkFeat]);
  assert.deepEqual(powerTextAdditionsFor(rows, {}), []);
  assert.deepEqual(powerTextAdditionsFor([], { name: 'Cleave' }), []);
});

test('two entries can both add a line to the same power, each with its own label', () => {
  const rows = collectPowerTextAdditions([
    { name: 'Feat A', rules: [node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'One.' })] },
    { name: 'Feat B', rules: [node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'Two.' })] },
  ]);
  const hit = powerTextAdditionsFor(rows, { name: 'Cleave' });
  assert.deepEqual(hit.map(r => `${r.label}: ${r.text}`), ['Feat A: One.', 'Feat B: Two.']);
});

// ── 4. The delve: the line reaches the compiler as Effect text ────────────

test("the seat folds the line into the card's Effect text, source name in front", () => {
  const rows = collectPowerTextAdditions([quillfolkFeat]);
  assert.equal(
    withAddedPowerText('You gain a +2 bonus to AC until the end of your next turn.',
      { name: 'Reaping Strike', id: 'ID_FMP_POWER_2104' }, rows),
    'You gain a +2 bonus to AC until the end of your next turn. Mending Stride: You may shift 1 square before the attack.',
  );
});

test('a card with no Effect line of its own gets the added line alone', () => {
  const rows = collectPowerTextAdditions([quillfolkFeat]);
  assert.equal(withAddedPowerText(null, { id: 'ID_FMP_POWER_2104' }, rows),
    'Mending Stride: You may shift 1 square before the attack.');
});

test('a card nothing targets keeps its Effect line byte for byte', () => {
  const rows = collectPowerTextAdditions([quillfolkFeat]);
  assert.equal(withAddedPowerText('Effect: You shift 1 square.', { name: 'Sure Strike' }, rows),
    'Effect: You shift 1 square.');
  assert.equal(withAddedPowerText('Effect: You shift 1 square.', { name: 'Sure Strike' }, undefined),
    'Effect: You shift 1 square.');
  assert.equal(withAddedPowerText(null, { name: 'Sure Strike' }, []), null);
});

// ── 5. Authoring: what the editor accepts ─────────────────────────────────

test('a fresh row is the right shape and is invalid until it is filled in', () => {
  const row = newPowerTextRule();
  assert.equal(row.tag, 'modify');
  assert.equal(row.attrs.Field, POWER_TEXT_FIELD);
  assert.equal(row.attrs.type, 'Power');
  assert.equal(validateAuthoredRule(row), 'Pick the power this text is added to.');
});

test('the target, then the text — one message each', () => {
  assert.equal(
    validateAuthoredRule(node({ type: 'Power', name: 'ID_FMP_POWER_2104', Field: POWER_TEXT_FIELD, value: '' }) as never),
    'Enter the text to add to the power.',
  );
  assert.equal(validateAuthoredRule(quillfolkFeat.rules[0] as never), null);
});

test('the added text is capped so a card stays a card', () => {
  const long = node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'x'.repeat(401) });
  assert.equal(validateAuthoredRule(long as never), 'Keep the added text under 400 characters.');
  const ok = node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'x'.repeat(400) });
  assert.equal(validateAuthoredRule(ok as never), null);
});

test('a modify the editor does not author is refused rather than silently mangled', () => {
  const other = node({ type: 'Power', name: 'Cleave', Field: 'Keywords', value: 'Reliable' });
  assert.equal(validateAuthoredRule(other as never), 'Unsupported modify rule.');
});

test('the row summary says what it does, truncated', () => {
  assert.equal(
    summarizeAuthoredRule(quillfolkFeat.rules[0] as never, 'Reaping Strike'),
    'Adds to Reaping Strike: "You may shift 1 square before the attack."',
  );
  const long = node({ type: 'Power', name: 'Cleave', Field: POWER_TEXT_FIELD, value: 'y'.repeat(100) });
  assert.ok(summarizeAuthoredRule(long as never, 'Cleave').endsWith('…"'));
});
