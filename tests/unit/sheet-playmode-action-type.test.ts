/**
 * hotfix/playmode-action-20260912 (tracker 2026-09-12): "action
 * requirements are hidden" while the character sheet's Play Mode is active —
 * a power's Standard/Minor/Move/Free/Immediate action cost showed outside
 * Play Mode but vanished the moment a session started, then reappeared on
 * leaving it.
 *
 * Root cause was two pieces, both fixed here:
 *   1. useSheetPowerCards.ts's getPowerWithDetails() — the builder that
 *      shapes a power for the session card — never copied the compendium's
 *      actionType onto the object it returns (buildPowerCard(), the sibling
 *      that feeds the non-session PowerCardV3 card, always has).
 *   2. PowerCardInteractive.vue (the session/"Play Mode" card) never
 *      declared an actionType prop and never rendered one, at any usage tier
 *      or for item-granted powers.
 *
 * PowerCardInteractive.vue can't be mounted here (no DOM harness in this
 * suite — no vitest, no @vue/test-utils, no happy-dom; see
 * sheet-coverage-hidden.test.ts and stat-breakdown-component.test.ts for the
 * same constraint), so the header's abbreviation helper is sliced out of the
 * component's own source and evaluated directly — the way
 * choose-effect-banner.test.ts and rest-surges-banner.test.ts pin logic that
 * lives inside an SFC — and the rest is pinned by reading the source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const cardPath = new URL('../../packages/client/src/components/session/PowerCardInteractive.vue', import.meta.url);
const cardSource = readFileSync(cardPath, 'utf8');
const cardScript = cardSource.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
// Greedy: fieldRows/riderLines each render through their own <template v-for>
// (Vue's grouping wrapper) inside .ipc-fields — a lazy match would stop at
// the first of those, well before the header this test cares about anyway,
// but greedy keeps the same convention as sheet-coverage-hidden.test.ts.
const cardTemplate = cardSource.match(/<template>([\s\S]*)<\/template>/)![1];

const composablePath = new URL('../../packages/client/src/composables/useSheetPowerCards.ts', import.meta.url);
const composableSource = readFileSync(composablePath, 'utf8');

/** The text between the first `{` after `function <name>(` and its matching
 *  closing brace — brace-depth-counted, so it's safe even if the body later
 *  grows nested blocks. */
function functionBody(source: string, name: string): string {
  const marker = `function ${name}(`;
  const start = source.indexOf(marker);
  assert.ok(start > 0, `function ${name} not found in source`);
  const braceStart = source.indexOf('{', start);
  assert.ok(braceStart > 0, `no opening brace found for function ${name}`);
  let depth = 0;
  let i = braceStart;
  for (; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  assert.ok(depth === 0, `unbalanced braces while scanning function ${name}`);
  return source.slice(braceStart + 1, i);
}

test('PowerCardInteractive declares an actionType field on its power prop', () => {
  assert.match(
    cardScript,
    /actionType:\s*string\s*\|\s*null;/,
    'the power prop type must carry actionType — it did not before this hotfix',
  );
});

test("actionAbbr() abbreviates every action type the way PowersStep's picker does", () => {
  const body = functionBody(cardScript, 'actionAbbr').replace(/props\.power\.actionType/g, 'input');
  const actionAbbr = new Function('input', body) as (input: string | null) => string;

  assert.equal(actionAbbr('Standard Action'), 'Standard');
  assert.equal(actionAbbr('Minor Action'), 'Minor');
  assert.equal(actionAbbr('Move Action'), 'Move');
  assert.equal(actionAbbr('MoveAction'), 'Move', 'the data glues some (Noxious Step)');
  assert.equal(actionAbbr('No Action'), 'No action');
  assert.equal(actionAbbr('Free Action'), 'Free');
  assert.equal(actionAbbr('Immediate Interrupt'), 'Imm. Interrupt');
  assert.equal(actionAbbr('Immediate Reaction'), 'Imm. Reaction');
  // No action-type data (older homebrew, some features) degrades to nothing
  // shown — same fail-closed contract as power.level's v-if in this card.
  assert.equal(actionAbbr(null), '');
});

test('the header row renders the action-type chip unconditionally alongside the usage chip', () => {
  const header = cardTemplate.match(/<!-- Header row -->([\s\S]*?)<!-- Meta chips -->/);
  assert.ok(header, 'Header row block not found before Meta chips in the template');
  const headerBlock = header![1];

  // Present in the ALWAYS-VISIBLE header (not gated by the collapse/expand
  // toggle) — the ticket's own repro was the row a player sees WITHOUT
  // expanding a card mid-combat.
  assert.match(
    headerBlock,
    /<span v-if="power\.actionType" class="ipc-action-chip">\{\{\s*actionAbbr\(\)\s*\}\}<\/span>/,
    'the header must render an unconditional action-type chip driven by actionAbbr()',
  );
  // Sits beside the usage chip (At-Will/Enc/Daily), not buried in the
  // collapsible detail section.
  assert.ok(
    headerBlock.indexOf('ipc-usage-chip') < headerBlock.indexOf('ipc-action-chip'),
    'the action chip should follow the usage chip in the header, matching reading order',
  );
});

test('getPowerWithDetails copies actionType from the loaded power details, matching buildPowerCard', () => {
  const body = functionBody(composableSource, 'getPowerWithDetails');
  assert.match(
    body,
    /actionType:\s*detail\?\.actionType\s*\?\?\s*null,/,
    'getPowerWithDetails must copy detail.actionType onto the object handed to PowerCardInteractive — ' +
    'it silently dropped the field before this hotfix, even though the SAME detail map already carries it ' +
    '(loadPowerDetails population, and buildPowerCard\'s identical line for the non-session card)',
  );
  // Not read off `p` (the plain SheetPower) — that type has no actionType at
  // all, so this line is the ONLY source; typecheck:ratchet backs this up
  // (SheetPower lacks the field, so `p.actionType` would not compile).
  assert.doesNotMatch(
    body,
    /actionType:\s*p\.actionType/,
    'actionType must come from the loaded detail map, not the bare SheetPower',
  );
});

test('item-granted and compendium powers alike populate actionType into the detail map getPowerWithDetails reads', () => {
  // loadPowerDetails' three sources — item-carried fields, homebrew, and the
  // server compendium fetch — all feed the SAME powerDetailMap that
  // getPowerWithDetails reads from, so the fix above is not tier-specific:
  // at-will/encounter/daily and item powers go through one code path.
  assert.match(composableSource, /actionType:\s*p\.fields\['Action Type'\]\s*\?\?\s*null,/,
    'item-granted powers (fields carried inline) must still seed actionType from their own Action Type field');
  assert.match(composableSource, /actionType:\s*e\.actionType\s*\?\?\s*null,/,
    'homebrew powers must still seed actionType');
  assert.match(composableSource, /actionType:\s*p\.actionType\s*\?\?\s*null,/,
    'server-fetched compendium powers must still seed actionType');
});
