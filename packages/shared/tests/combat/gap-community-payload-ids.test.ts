/**
 * pass69 gap hunt — what the community's own saved payloads do to the
 * isolated derivation that every delve seat goes through.
 *
 * Corpus: a one-time anonymised export of 940 real saved characters. These
 * fixtures are minimised reductions of rows that FAILED that derivation, so
 * each test is a save a player owns today and cannot take into a delve.
 *
 * The transport is a recording stub: no database, no live compendium, no
 * emulator. It answers the shapes createCharacterSnapshotData validates and
 * records every id the builder asks the source for.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-community-payload-ids.test.ts
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The builder store reaches api/interpreter.ts, which reads `import.meta.env`
// at module scope — Vite's shape, absent under node --test. The hook supplies
// an empty env (what the app gets with no VITE_API_URL) so the REAL store and
// the REAL derivation load here; nothing else about the modules is changed.
registerHooks({
  load(url, context, nextLoad) {
    const loaded = nextLoad(url, context);
    if (url.includes('/packages/client/src/') && typeof loaded.source === 'string' && loaded.source.includes('import.meta.env')) {
      return { ...loaded, source: loaded.source.replaceAll('import.meta.env', '(globalThis.__VITE_ENV__ ?? {})') };
    }
    return loaded;
  },
});
(globalThis as Record<string, unknown>).__VITE_ENV__ = {};
const storage = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage ??= {
  getItem: (k: string) => storage.get(k) ?? null,
  setItem: (k: string, v: string) => void storage.set(k, String(v)),
  removeItem: (k: string) => void storage.delete(k),
  clear: () => storage.clear(),
};

const { deriveCharacterSnapshot } = await import('../../../client/src/utils/deriveCharacterSnapshot.js');

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/gap-community-sources.json', import.meta.url), 'utf8'));

/** Entries the stub is willing to know. Shapes match the source API exactly. */
const KNOWN: Record<string, { internalId: string; name: string; elementType: string; rules: unknown[] }> = {
  ID_FMP_RACE_4: { internalId: 'ID_FMP_RACE_4', name: 'Elf', elementType: 'Race', rules: [] },
  ID_FMP_RACE_6: { internalId: 'ID_FMP_RACE_6', name: 'Half-Elf', elementType: 'Race', rules: [] },
  ID_FMP_CLASS_6: { internalId: 'ID_FMP_CLASS_6', name: 'Rogue', elementType: 'Class', rules: [] },
  ID_FMP_CLASS_127: { internalId: 'ID_FMP_CLASS_127', name: 'Invoker', elementType: 'Class', rules: [] },
};

interface Probe {
  fetch: typeof fetch;
  /** Every id posted to a bundle/detail route, in order. */
  requested: string[];
  routes: string[];
}

function probe(): Probe {
  const requested: string[] = [];
  const routes: string[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  const stub: typeof fetch = async (input, init) => {
    const url = String(input);
    routes.push(url.split('?')[0]);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    const ids: string[] = body?.ids ?? body?.itemInternalIds ?? [];
    if (url.endsWith('/api/interpreter/scaffolding')) {
      return json({ entries: [{ internalId: 'ID_INTERNAL_LEVEL_1', name: 'Level 1', elementType: 'Level', rules: [] }] });
    }
    if (url.endsWith('/api/interpreter/name-map')) return json({ map: { ID_INTERNAL_LEVEL_1: 'Level 1' } });
    if (url.endsWith('/api/interpreter/entry-bundles')) {
      requested.push(...ids);
      return json({ entries: ids.filter(id => KNOWN[id]).map(id => KNOWN[id]) });
    }
    if (url.endsWith('/api/interpreter/item-sets')) return json({ membership: {}, sets: [] });
    if (url.endsWith('/api/interpreter/equipment-details')) return json({ items: [] });
    if (url.includes('/api/builder/race-info/')) {
      return json({ speed: 6, size: 'Medium', vision: 'Low-light', languages: 'Common', skillBonuses: [], bonusSkillChoices: 0, defBonuses: {} });
    }
    if (url.includes('/api/builder/equipment')) return json({ items: [], total: 0 });
    if (url.endsWith('/api/builder/entry-details') || url.endsWith('/api/builder/resolve-ids')) {
      requested.push(...ids);
      return json({ entries: ids.filter(id => KNOWN[id]).map(id => KNOWN[id]) });
    }
    return json({});
  };
  return { fetch: stub, requested, routes };
}

const ID_SHAPED = (id: string) => id.startsWith('ID_') || id.startsWith('homebrew:');

describe('pass69 — community payloads through the isolated derivation', () => {
  // GAP-1: restoreFromPayload pushes themeName / backgroundName / deityName into the entry-bundle id list unfiltered.
  it('a display-string backgroundName is never requested as a compendium id', async () => {
    const p = probe();
    const fixture = fixtures.bundleIdLeak;
    await deriveCharacterSnapshot(structuredClone(fixture.payload), { fetch: p.fetch, timeoutMs: 5000 });
    const leaked = p.requested.filter(id => !ID_SHAPED(id));
    assert.deepEqual(
      leaked, [],
      `restoreFromPayload sent non-id values to the source: ${JSON.stringify(leaked)} — `
      + 'themeName/backgroundName/deityName join bundleIds without the id-shape filter that resolvedChoices already gets '
      + '(packages/client/src/stores/builder-v3.ts, restoreFromPayload)',
    );
  });

  // GAP-1 (consequence): the same save opens fine in the builder and cannot be seated.
  it('a save whose only defect is a display-string backgroundName still derives', async () => {
    const p = probe();
    const result = await deriveCharacterSnapshot(structuredClone(fixtures.bundleIdLeak.payload), { fetch: p.fetch, timeoutMs: 5000 });
    const rootFailure = result.status === 'unresolved'
      ? result.reasons.find(r => /Missing rule bundle root/i.test(r.message))
      : undefined;
    assert.equal(
      rootFailure, undefined,
      'the background NAME is treated as a bundle root, so loadHeroSetup throws "Could not refresh … snapshot: Missing rule bundle root" '
      + 'and the character cannot enter a delve — 7 of 940 community saves are in exactly this state',
    );
  });

  // Control: the identical payload without the stray name must not raise that failure.
  it('the same save with an empty backgroundName raises no bundle-root failure', async () => {
    const p = probe();
    const result = await deriveCharacterSnapshot(structuredClone(fixtures.bundleIdLeak.cleanPayload), { fetch: p.fetch, timeoutMs: 5000 });
    const rootFailure = result.status === 'unresolved'
      ? result.reasons.find(r => /Missing rule bundle root/i.test(r.message))
      : undefined;
    assert.equal(rootFailure, undefined, 'the control build must not fail on a bundle root');
    assert.deepEqual(p.requested.filter(id => !ID_SHAPED(id)), [], 'the control build must not leak a non-id');
  });

  // GAP-2: one unmatchable name-only equipment row fails the WHOLE snapshot.
  it('an equipment row saved by name alone does not fail the whole snapshot', async () => {
    const p = probe();
    const result = await deriveCharacterSnapshot(structuredClone(fixtures.nameOnlyEquipment.payload), { fetch: p.fetch, timeoutMs: 5000 });
    const healFailure = result.status === 'unresolved'
      ? result.reasons.find(r => /Unresolved name-only equipment/i.test(r.message))
      : undefined;
    assert.equal(
      healFailure, undefined,
      'healEquipmentRows calls runtime.fail when any bare row stays unhealed, so one unmatchable item name refuses the entire delve '
      + 'while the builder still opens the character (packages/client/src/stores/builder-v3.ts, healEquipmentRows)',
    );
  });
});
