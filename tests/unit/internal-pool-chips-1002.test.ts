/**
 * 0.8.330 (client review of the runepriest rune cards): the rune-alternative siblings share a use pool named
 * `option:<power id>` (heroSetup). It is an internal key, like the optional-area pools — the hero card printed it as a
 * resource chip ("OPTION:6BE1E81A-F270-…", overflowing the card) while the bar already read "1 left" / "Used".
 *
 * Run: node --import tsx --test tests/unit/internal-pool-chips-1002.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INTERNAL_POOL_KEY } from '../../packages/client/src/components/proving/engineUi.ts';

test('the rune siblings\' option pool is internal, like the optional-area pools', () => {
  for (const key of ['option:6BE1E81A-F270-4E8C-AC85-CBF3D97A1B2C', 'option:ID_FMP_POWER_11353', 'optional-area:ID_FMP_POWER_1448']) {
    assert.ok(INTERNAL_POOL_KEY.test(key), `${key} is never a chip`);
  }
});

test('the pools a player counts stay chips', () => {
  for (const key of ['pp', 'channel divinity', 'healing infusion', 'ki focus']) {
    assert.ok(!INTERNAL_POOL_KEY.test(key), `${key} is a chip`);
  }
});
