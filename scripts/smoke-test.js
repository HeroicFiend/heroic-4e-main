/**
 * Smoke test: verifies all API endpoints against a running server.
 * Run with: node scripts/smoke-test.js
 * Requires: API server running on localhost:3000 with imported data.
 */

const BASE = process.env.API_URL || 'http://localhost:3000';
let pass = 0;
let fail = 0;

async function check(name, url, validate) {
  try {
    const res = await fetch(url);
    const body = await res.json();
    const ok = validate(body, res.status);
    if (ok) {
      console.log(`  OK   ${name}`);
      pass++;
    } else {
      console.log(`  FAIL ${name} — validation failed`);
      fail++;
    }
  } catch (err) {
    console.log(`  FAIL ${name} — ${err.message}`);
    fail++;
  }
}

async function run() {
  console.log(`Smoke testing ${BASE}\n`);

  await check('Health', `${BASE}/health`,
    (b) => b.status === 'ok');

  await check('Categories', `${BASE}/api/categories`,
    (b) => b.categories?.length > 10 && b.categories.some(c => c.slug === 'power' && c.count > 10000));

  await check('Sources', `${BASE}/api/sources`,
    (b) => b.sources?.length > 200);

  await check('Entries list (powers)', `${BASE}/api/entries?category=power&limit=5`,
    (b) => b.items?.length === 5 && b.total > 10000 && b.items[0].category === 'power');

  await check('Entries list (filtered)', `${BASE}/api/entries?category=feat&tier=heroic&limit=3`,
    (b) => b.items?.length === 3 && b.items.every(i => i.tier === 'heroic'));

  await check('Entries pagination', `${BASE}/api/entries?category=item&limit=3`,
    (b) => b.cursor !== null);

  // Detail
  const listRes = await fetch(`${BASE}/api/entries?category=race&limit=1`);
  const listBody = await listRes.json();
  const entryId = listBody.items?.[0]?.id;
  if (entryId) {
    await check('Entry detail', `${BASE}/api/entries/${entryId}`,
      (b) => b.entry?.name && b.relationships !== undefined && b.enrichments !== undefined);

    await check('Detail has fields', `${BASE}/api/entries/${entryId}`,
      (b) => Object.keys(b.entry?.fields || {}).length > 0);
  }

  await check('Search typeahead', `${BASE}/api/search?q=dragon&mode=typeahead&limit=5`,
    (b) => b.items?.length > 0 && b.items[0].score > 0);

  await check('Search full-text', `${BASE}/api/search?q=fire+damage&mode=full&category=power&limit=5`,
    (b) => b.items?.length > 0 && b.items[0].highlight?.includes('<mark>'));

  await check('Filter options (power)', `${BASE}/api/filters/power`,
    (b) => b.classNames?.length > 0 && b.powerUsages?.length > 0 && b.keywords?.length > 0);

  await check('Filter options (item)', `${BASE}/api/filters/item`,
    (b) => b.magicItemTypes?.length > 0 && b.rarities?.length > 0);

  // Error handling
  await check('Error: bad UUID', `${BASE}/api/entries/bad-id`,
    (b, status) => status === 400 && b.error);

  await check('Error: 404', `${BASE}/api/entries/00000000-0000-0000-0000-000000000000`,
    (b, status) => status === 404);

  await check('Error: missing search query', `${BASE}/api/search`,
    (b, status) => status === 400);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run();
