/**
 * Production validation checks — run against the live API.
 * No browser required. Tests key endpoints and data integrity.
 *
 * Usage: node scripts/prod-check.js
 * Or: PROD_URL=https://custom-domain.com node scripts/prod-check.js
 *
 * The API checked: PROD_URL when set, else API_ORIGIN from the site settings (scripts/lib/site-settings.mjs): the
 * API service's own address, because /health is not served through the site. With neither it stops (exit 2) and
 * says how to set it.
 */

let BASE = ''; // set first thing in run() (the settings module is ESM)
let pass = 0, fail = 0;

async function check(name, fn) {
  try {
    const ok = await fn();
    if (ok) { console.log(`  OK   ${name}`); pass++; }
    else { console.log(`  FAIL ${name}`); fail++; }
  } catch (e) { console.log(`  FAIL ${name} — ${e.message}`); fail++; }
}

async function get(path) {
  const res = await fetch(`${BASE}${path}`);
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
}

async function run() {
  const { requireSiteSetting } = await import('./lib/site-settings.mjs');
  BASE = process.env.PROD_URL || requireSiteSetting('API_ORIGIN', 'prod-check (it checks the deployed API service)').replace(/\/+$/, '');
  console.log(`Production checks against ${BASE}\n`);

  // Health
  console.log('Infrastructure:');
  await check('Health endpoint', async () => {
    const d = await get('/health');
    return d.status === 'ok';
  });

  // Data integrity
  console.log('\nData integrity:');
  await check('Categories > 20', async () => {
    const d = await get('/api/categories');
    return d.categories.length >= 20;
  });

  await check('Browsable entries > 34000', async () => {
    const d = await get('/api/categories');
    const total = d.categories.reduce((s, c) => s + c.count, 0);
    return total > 34000;
  });

  await check('Powers > 10000', async () => {
    const d = await get('/api/entries?category=power&limit=1');
    return d.total > 10000;
  });

  await check('Monsters > 5000', async () => {
    const d = await get('/api/entries?category=monster&limit=1');
    return d.total > 5000;
  });

  await check('Sources > 290', async () => {
    const d = await get('/api/sources');
    return d.sources.length > 290;
  });

  // API functionality
  console.log('\nAPI functionality:');
  await check('Entry list with filters', async () => {
    const d = await get('/api/entries?category=feat&tier=heroic&limit=3');
    return d.items.length === 3 && d.items.every(i => i.tier === 'heroic');
  });

  await check('Entry detail', async () => {
    const list = await get('/api/entries?category=race&limit=1');
    const detail = await get(`/api/entries/${list.items[0].id}`);
    return detail.entry.name && detail.relationships !== undefined;
  });

  await check('Cursor pagination', async () => {
    const d = await get('/api/entries?category=item&limit=3');
    return d.cursor !== null;
  });

  await check('Typeahead search', async () => {
    const d = await get('/api/search?q=dragon&mode=typeahead&limit=5');
    return d.items.length > 0;
  });

  await check('Full-text search', async () => {
    const d = await get('/api/search?q=fire+damage&mode=full&category=power&limit=5');
    return d.items.length > 0 && d.items[0].highlight?.includes('<mark>');
  });

  await check('Filter options', async () => {
    const d = await get('/api/filters/power');
    return d.attackTypes?.length >= 5 && d.classNames?.length > 10;
  });

  // Builder endpoints
  console.log('\nBuilder:');
  await check('Race options', async () => {
    const d = await get('/api/builder/races');
    return d.length >= 40;
  });

  await check('Class options', async () => {
    const d = await get('/api/builder/classes');
    return d.length >= 40;
  });

  await check('Power picker', async () => {
    const d = await get('/api/builder/powers?className=Ranger&level=6&limit=5');
    return d.total > 100;
  });

  await check('Feat eligibility', async () => {
    const d = await get('/api/builder/feats?level=1&search=Academy+Prodigy&raceName=Human');
    const feat = d.items.find(i => i.name === 'Academy Prodigy');
    return feat && !feat.eligible;
  });

  // The slot model moved client-side (the interpreter computes slots from
  // the class bundle); /api/builder/slots no longer exists. Probe the two
  // newest data contracts the builder depends on instead.
  await check('Equipment rows carry armorCategory (0.8.304)', async () => {
    const d = await get('/api/builder/equipment?search=Chainmail&limit=5');
    const row = d.items.find(i => i.name === 'Chainmail');
    return !!row && row.armorCategory === 'Chain' && row.armorType === 'Heavy';
  });

  await check('Class bundle resolves grants', async () => {
    const d = await get('/api/interpreter/entry-bundle/ID_FMP_CLASS_3');
    const cls = (d.entries || []).find(e => e.internalId === 'ID_FMP_CLASS_3');
    return !!cls && Array.isArray(cls.rules) && cls.rules.some(r => r.tag === 'grant');
  });

  // Auth boundaries
  console.log('\nAuth boundaries:');
  // The server stores no user data: the old Postgres characters and preferences routes were removed (0.8.368), so
  // they must answer 404, and a signed-in-only route must refuse an anonymous caller.
  await check('Removed user-data routes are gone (404)', async () => {
    const paths = ['/api/characters', '/api/me/preferences', '/api/me'];
    const statuses = await Promise.all(paths.map(p => fetch(`${BASE}${p}`).then(r => r.status)));
    return statuses.every(s => s === 404);
  });

  await check('Campaign join requires auth (401)', async () => {
    const res = await fetch(`${BASE}/api/campaigns/join`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ inviteCode: 'X' }),
    });
    return res.status === 401;
  });

  // Curation
  console.log('\nCuration:');
  await check('Curation summary accessible', async () => {
    const d = await get('/api/curation/summary');
    return d.patterns?.length >= 5;
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail > 0 ? 1 : 0);
}

run();
