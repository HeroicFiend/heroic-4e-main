/**
 * 0.8.363 verify lane (t408qZfh): a feat the character had already taken and then banned stayed taken
 * (right: a ban leaves an entry out of the lists, it never drops a pick), but its chip in the Feats step's taken row
 * looked like every other one; only opening its preview said "Banned". The chip now carries a "banned" mark read from
 * the same exception sets the lists use (useBuilderSourceFilter's exceptionSets, both ids of each ban).
 * The headless probe scripts/qa-tmp/r363/v2-item04-exceptions.mjs takes Toughness, bans it and reads the chip.
 *
 * Run: node --import tsx --test tests/unit/taken-feat-banned-mark-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exceptionIdSets, setException, emptySourceExceptions } from '../../packages/client/src/utils/sourceExceptions.ts';

test('a ban recorded by either id is found by the taken feat\'s id or internal id', () => {
  const ex = setException(emptySourceExceptions(), { id: 'uuid-171', internalId: 'ID_FMP_FEAT_171', name: 'Toughness', category: 'feat', sourceBook: "Player's Handbook" }, 'ban');
  const sets = exceptionIdSets(ex);
  assert.ok(sets.ban.has('uuid-171'));
  assert.ok(sets.ban.has('ID_FMP_FEAT_171'));
  assert.ok(!sets.ban.has('ID_FMP_FEAT_172'));
});

test('the Feats step marks a banned taken feat on its chip', () => {
  const src = fs.readFileSync('packages/client/src/components/builder/steps/FeatsStep.vue', 'utf8');
  assert.match(src, /const \{ excludeSourcesParam, exceptionSets, campaignVerdictOf, campaignRuleNames \} = useBuilderSourceFilter\(\);/);
  assert.match(src, /exceptionSets\.value\.ban\.has\(f\.id\)\) \|\| \(!!f\.internalId && exceptionSets\.value\.ban\.has\(f\.internalId\)\)/);
  assert.match(src, /<span v-if="takenBanned\(feat\)" class="selected-feat-banned" data-testid="taken-banned"/);
});
