/**
 * 0.8.342 (pnalRjKbWYh8qmq1uXdO): "Homebrew theme granting homebrew power" — a user's theme's Grant row
 * names the pack's own power by id, and choosing the theme granted nothing the builder could show.
 *
 * A homebrew bundle held only its own entry, so the granted power had no entry to evaluate or name. The theme's
 * bundle now brings each homebrew entry its grant rows name. Entries below have the shape of the report's, field for
 * field, with made-up ids, names and text (Sample Theme granting Sample Knack).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { homebrewEntryToBundle, attachGrantedHomebrew, makeHomebrewId } from '../../packages/client/src/utils/homebrewResolve.js';

const PACK = 'samplePack0000000001';
const THEME = {
  id: 'sampleTheme000000001', packId: PACK, name: 'Sample Theme', category: 'theme', keywords: [],
  flavor: 'This is some temporary filler text.', description: 'Lorem ipsum dolor sit amet.',
  shortDescription: 'A made-up theme for tests.',
  fields: { Benefit: "If you choose Sample Theme as your character's theme, your standing with the town guild starts at 2 instead of 1. Additionally, you gain the Sample Knack power at 1st level." },
  rules: [{ tag: 'grant', attrs: { name: `homebrew:${PACK}:sampleKnack000000001`, type: 'Power' } }],
} as any;
const POWER = {
  id: 'sampleKnack000000001', packId: PACK, name: 'Sample Knack', category: 'power', keywords: ['Arcane', 'Teleportation'],
  fields: { Effect: 'You and one willing ally in the burst teleport, trading places.' },
  level: 1, actionType: 'Standard', powerUsage: 'Encounter', powerType: 'Attack', attackType: 'Close burst 5',
  displayText: 'Sample Theme Attack 1',
} as any;

test("a homebrew theme's Grant row brings the granted homebrew power into the theme's bundle", async () => {
  const themeId = makeHomebrewId(PACK, THEME.id);
  const powerId = makeHomebrewId(PACK, POWER.id);
  const bundle = homebrewEntryToBundle(THEME, 'Sample Themes');
  assert.ok(bundle[0].rules.some(r => r.tag === 'grant' && r.attrs.name === powerId), 'the authored grant survives synthesis');
  const asked: string[] = [];
  await attachGrantedHomebrew(bundle, themeId, async id => { asked.push(id); return homebrewEntryToBundle(POWER, 'Sample Themes'); });
  assert.deepEqual(asked, [powerId]);
  const power = bundle.find(e => e.internalId === powerId);
  assert.ok(power, 'the power entry is in the bundle the store evaluates');
  assert.equal(power!.name, 'Sample Knack');
});

test('entries that grant each other do not loop, and a missing target attaches nothing', async () => {
  const a = { ...THEME, id: 'A', rules: [{ tag: 'grant', attrs: { name: `homebrew:${PACK}:B`, type: 'Power' } }] };
  const b = { ...POWER, id: 'B', rules: [{ tag: 'grant', attrs: { name: `homebrew:${PACK}:A`, type: 'Theme' } }] };
  const bundles: Record<string, any> = { [`homebrew:${PACK}:A`]: a, [`homebrew:${PACK}:B`]: b };
  const resolve = async (id: string): Promise<any[]> => {
    const bundle = homebrewEntryToBundle(bundles[id], 'P');
    await attachGrantedHomebrew(bundle, id, resolve);
    return bundle;
  };
  const top = await resolve(`homebrew:${PACK}:A`);
  assert.deepEqual(top.map(e => e.internalId).sort(), [`homebrew:${PACK}:A`, `homebrew:${PACK}:B`]);

  const lonely = homebrewEntryToBundle(a, 'P');
  await attachGrantedHomebrew(lonely, `homebrew:${PACK}:A`, async () => { throw new Error('permission denied'); });
  assert.deepEqual(lonely.map(e => e.internalId), [`homebrew:${PACK}:A`]);
});
