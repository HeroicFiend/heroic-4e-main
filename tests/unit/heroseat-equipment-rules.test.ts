/**
 * The seat's live weapliment lookup must never be able to hang or sink a seat.
 *
 * `loadHeroSources` asks the equipment-details service for the rules of
 * equipped rows whose SAVED rules carry no implement declaration — a character
 * saved before the marker existed has none, which is nearly all of them. That
 * request sits inside `loadHeroSetup`'s `Promise.all`, which has no fallback of
 * its own: a bare `fetch` against a hung connection would never reject and the
 * seat would simply never open.
 *
 * So the request is bounded (fetchWithRetry, whose own timeout/retry behaviour
 * is covered by tests/unit/fetch-retry.test.ts) and its failure is a sheet
 * warning, not a throw.
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';

// The lookup moved into the module the delve seat and the ordinary VTT share.
const SOURCE = fs.readFileSync('packages/client/src/utils/weaplimentRules.ts', 'utf8');

test('the lookup is bounded — no bare fetch, explicit caps', () => {
  const fn = SOURCE.match(/export async function fetchCurrentItemRules[\s\S]*?\n}/)![0];
  assert.match(fn, /fetchWithRetry\(/, 'routed through the bounded transport');
  assert.doesNotMatch(fn, /[^.\w]fetch\(/, 'and never through a bare fetch');
  const opts = fn.match(/\{\s*timeoutMs:\s*(\d+),\s*retries:\s*(\d+)/);
  assert.ok(opts, 'the caps are stated at the call site, not left to the default');
  const [, timeoutMs, retries] = opts.map(Number);
  assert.ok(timeoutMs > 0 && timeoutMs <= 10_000, `per-attempt timeout is short (${timeoutMs}ms)`);
  assert.ok(retries <= 2, `and the attempts are few (${retries} retries)`);
  // Worst case a seat can wait on this.
  assert.ok(timeoutMs * (retries + 1) <= 20_000, 'the whole lookup is bounded well under a seat open');
});

test('a failed lookup is a warning on the sheet, never a throw', async () => {
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async (input: unknown) => {
    if (String(input).includes('/api/interpreter/equipment-details')) { asked++; throw new TypeError('Failed to fetch'); }
    throw new TypeError('Failed to fetch');   // every other source degrades on its own
  }) as typeof globalThis.fetch;
  try {
    const { loadHeroSources } = await import('../../packages/client/src/proving/heroSetup.js');
    const sources = await loadHeroSources({
      version: 3,
      level: 10,
      classInternalId: 'ID_FMP_CLASS_104',
      resolvedChoices: {},
      selectedEquipment: [{
        id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19',
        name: 'Longsword', equippedSlot: 'mainHand', rawRules: [],
        enchantment: { id: '302415c5-d87d-4ced-b318-954348e550e0', internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2', enhancement: 2, rawRules: [] },
      }],
    }, 10);

    assert.ok(asked > 0, 'the lookup was attempted');
    assert.equal(sources.itemRules, undefined, 'nothing was invented from a failed read');
    assert.ok((sources.warnings ?? []).some(w => /could not re-read this build's equipment rules/i.test(w)),
      `expected a named sheet warning, got ${JSON.stringify(sources.warnings)}`);
  } finally { globalThis.fetch = real; }
});

test('a row that already declares is never asked about', async () => {
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async (input: unknown) => {
    if (String(input).includes('/api/interpreter/equipment-details')) asked++;
    throw new TypeError('Failed to fetch');
  }) as typeof globalThis.fetch;
  try {
    const { loadHeroSources } = await import('../../packages/client/src/proving/heroSetup.js');
    await loadHeroSources({
      version: 3,
      level: 10,
      classInternalId: 'ID_FMP_CLASS_104',
      resolvedChoices: {},
      selectedEquipment: [{
        id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19',
        name: 'Longsword', equippedSlot: 'mainHand', rawRules: [],
        enchantment: {
          id: '302415c5-d87d-4ced-b318-954348e550e0', internalId: 'ID_FMP_MAGIC_ITEM_4769',
          name: 'Harsh Songblade +2', enhancement: 2,
          rawRules: [{ tag: 'modify', attrs: { name: 'this', Field: '_ImplementForPower', value: 'ID_FMP_CLASS_104' } }],
        },
      }],
    }, 10);
    assert.equal(asked, 0, 'the saved rules already declare, so the service is not asked');
  } finally { globalThis.fetch = real; }
});

test('a carried (unwieldable) row is never asked about either', async () => {
  const real = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async (input: unknown) => {
    if (String(input).includes('/api/interpreter/equipment-details')) asked++;
    throw new TypeError('Failed to fetch');
  }) as typeof globalThis.fetch;
  try {
    const { loadHeroSources } = await import('../../packages/client/src/proving/heroSetup.js');
    await loadHeroSources({
      version: 3,
      level: 10,
      classInternalId: 'ID_FMP_CLASS_104',
      resolvedChoices: {},
      selectedEquipment: [{
        id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19',
        name: 'Longsword', equippedSlot: 'head', rawRules: [],
      }],
    }, 10);
    assert.equal(asked, 0, 'only slots an implement can be held in are worth asking about');
  } finally { globalThis.fetch = real; }
});
