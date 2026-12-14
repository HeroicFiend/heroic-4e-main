/**
 * 0.8.318 — the review of 0.8.317 round 2, the CLIENT half (the engine halves are pinned in
 * packages/shared/tests/combat/fix-0.8.318-review-fixes.test.ts).
 *
 *   - review 7: the host's gate for a guest seat refused a dominated seat's OWN saving throw (a `RollSave` sent without
 *     a decision id) and the end of its turn, which the engine allows (`dominatedSelfReason`: a save is always its own;
 *     the turn ends once the dominator has chosen). The host's own seat, which dispatches locally, was never gated.
 *
 * Run: node --import tsx --test tests/unit/engine-review-fixes-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('review 7 — a dominated guest seat may still roll its own save and end its turn; the engine rules on both', () => {
  const host = read('../../packages/client/src/composables/useEncounterHost.ts');
  const gate = host.match(/function seatMayIssue\([\s\S]*?\n {2}\}\n/)![0];
  // The refusal for a dominated creature's own commands leaves the save and the end of the turn to the engine.
  assert.match(gate, /c\.conditions\.some\(x => x\.kind === 'dominated'\) && \(s\.phase === 'combat' \|\| s\.phase === 'surprise'\)\s*\n[^\n]*\n[^\n]*\n\s*&& cmd\.type !== 'RollSave' && cmd\.type !== 'EndTurn'\) \{/);
  assert.match(gate, /return `\$\{c\.name\} is dominated — its dominator chooses its action`;/);
  // …and the engine still holds the line it always held (a dominated creature's turn ends only once its action is chosen).
  const engine = read('../../packages/shared/src/combat/engine/commands.ts');
  assert.match(engine, /if \(cmd\.type === 'RollSave'\) return null;/);
  assert.match(engine, /if \(cmd\.type === 'EndTurn'\) \{\s*\n\s*return ctx\.s\.pendingDecisions\.some\(d => d\.kind === 'dominatedAction' && d\.dominatedId === c\.id\)/);
});
