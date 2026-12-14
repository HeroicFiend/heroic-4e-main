/**
 * 0.8.365 (lane F, item 3 — lane TA's `lostDelay`): when a creature's initiative comes round before it takes its delayed
 * turn (Rules Compendium 241), the table says so in one line: "<name> did not take the delayed turn before their initiative
 * came up again and lost it". By hand the DM tab that claims the boundary logs it and toasts it, and the player's own turn
 * message is the same line; with the engine the line is the engine's note, and the hero's seat shows it.
 *
 * Run: node --import tsx --test tests/unit/f-365-lost-delay.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lostDelayLine, LOST_DELAY_NOTE } from '../../packages/client/src/utils/encounterLifecycle.js';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const turns = readFileSync(new URL('../../packages/shared/src/combat/engine/turns.ts', import.meta.url), 'utf8');

test('the one line, and the engine note is the same line', () => {
  assert.equal(lostDelayLine('Vera'), 'Vera did not take the delayed turn before their initiative came up again and lost it.');
  assert.equal(LOST_DELAY_NOTE.exec(lostDelayLine('Old Gnarl'))?.[1], 'Old Gnarl');
  assert.match(turns, /ctx\.note\(`\$\{c\.name\} did not take the delayed turn before their initiative came up again and lost it\.`, 'info'\)/);
});

test('by hand: the table log and the toasts say it; with the engine: the seat shows its hero\'s note', () => {
  assert.match(vtt, /if \(entry\.lostDelay && cur\) \{\n\s*toast\.info\(lostDelayLine\(cur\.name\), undefined, 7000\);\n\s*void logDoorEvent\(lostDelayLine\(cur\.name\)\);/);
  assert.match(vtt, /if \(cur && mine\.has\(cur\.id\) && entry\.lostDelay\) toast\.info\(lostDelayLine\(cur\.name\), undefined, 7000\);/);
  assert.match(vtt, /const m = LOST_DELAY_NOTE\.exec\(b\.text\);\n\s*if \(m && v\.combatants\.some\(c => mine\.has\(c\.id\) && c\.name === m\[1\]\)\) toast\.info\(b\.text, undefined, 7000\);/);
});
