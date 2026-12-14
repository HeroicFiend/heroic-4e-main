/**
 * Export the two big interpreter startup payloads as hashed static JSON
 * under packages/client/public/data/, plus a manifest.json version pointer.
 *
 * The client loads manifest.json (no-cache) at startup; a changed
 * dataVersion clears its IndexedDB caches. The hashed files themselves are
 * immutable-cacheable on the CDN.
 *
 * Usage:
 *   node scripts/export-static-data.js                        # from the deployed site (SITE_ORIGIN)
 *   API_URL=http://localhost:3000 node scripts/export-static-data.js
 *
 * The API read: API_URL when set, else SITE_ORIGIN from the site settings (scripts/lib/site-settings.mjs). With
 * neither it stops (exit 2) and says how to set it: it never exports from a site it was not given.
 *
 * Run after any data curation/patch, before deploying hosting.
 * The generated files ship with the client build, so the pages a browser loads do not wait on the API for them.
 * Whether a checkout keeps them in git is its own choice: the build only needs them to be in that folder.
 *
 *   node scripts/export-static-data.js --check   writes nothing: exits 1 when what the API serves now (or the newest
 *                                                 migration applied to its database) is not what the manifest in
 *                                                 that folder was exported from. `npm run deploy:hosting` runs it.
 *
 * 0.8.360 — why the check exists. The export was a remembered step and stopped being remembered on 2026-09-23:
 * nineteen migrations (078–096) went to prod after it and the dataVersion never moved. The API served the new data,
 * so a first visit read it; but a browser keeps every class, race and feature bundle it has loaded in IndexedDB until
 * the dataVersion changes (client api/interpreter.ts), so a returning player kept the pre-migration copy of whatever
 * they had already opened — the people who reported a data bug are the ones most sure to have had it cached.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

let API = ''; // set first thing in the run below (the settings module is ESM)
const OUT = path.join(__dirname, '..', 'packages', 'client', 'public', 'data');
const CHECK = process.argv.includes('--check');
const APPLIED = path.join(__dirname, '..', 'packages', 'db', 'migrations', 'applied-prod.json');

async function getJSON(p) {
  // Past the CDN's hour-long copy (the origin keeps its own for ten minutes): a migration applied just now must
  // not be exported from the answer cached before it.
  const res = await fetch(`${API}${p}?fresh=${Date.now()}`);
  if (!res.ok) throw new Error(`${res.status} on ${p}`);
  return res.text(); // keep exact bytes for stable hashing
}

/** The newest migration applied to prod (scripts/prod-apply-migration.mjs records each one). A migration that only
 *  changes bundle-level entries moves neither the scaffolding nor the name map, so it is part of the version. */
function lastAppliedMigration() {
  try {
    const applied = JSON.parse(fs.readFileSync(APPLIED, 'utf8')).applied || [];
    return applied.length ? String(applied[applied.length - 1].file) : '';
  } catch { return ''; }
}

(async () => {
  const { requireSiteOrigin } = await import('./lib/site-settings.mjs');
  API = process.env.API_URL || requireSiteOrigin('export-static-data (it reads the start-up data from the deployed API)');
  console.log(`Exporting from ${API} ...`);
  const [scaffolding, nameMap] = await Promise.all([
    getJSON('/api/interpreter/scaffolding'),
    getJSON('/api/interpreter/name-map'),
  ]);

  // Sanity: both payloads must parse and be non-trivially sized.
  const s = JSON.parse(scaffolding);
  const n = JSON.parse(nameMap);
  if (!s.entries?.length || s.entries.length < 100) throw new Error(`scaffolding suspiciously small: ${s.entries?.length}`);
  if (!n.map || Object.keys(n.map).length < 10000) throw new Error(`name map suspiciously small: ${Object.keys(n.map || {}).length}`);

  // BUNDLE_EPOCH: bump whenever a data migration changes NON-scaffolding
  // entries (race/class/feature bundles). Entry bundles persist in client
  // IndexedDB (0.8.159) and only clear when dataVersion moves — scaffolding
  // and the name map alone don't see bundle-level migrations.
  const BUNDLE_EPOCH = '4'; // Aglarond: Elven + Perception class skill (Ky6Ph0HH06TOYqiYnzoa)
  // The version is of the CONTENT, not of the bytes one request happened to return: the name map's keys come back in
  // whatever order the database produced them (the same 38,293 names in a different order an hour apart — the first
  // run of the --check below called the data stale when nothing had changed). Hashed, and the name map written, with
  // its keys sorted; the scaffolding is hashed by entry id and written as served.
  const nameMapOut = JSON.stringify({ ...n, map: Object.fromEntries(Object.keys(n.map).sort().map(k => [k, n.map[k]])) });
  const scaffoldingCanon = JSON.stringify([...s.entries].sort((a, b) => (String(a.internalId) < String(b.internalId) ? -1 : 1)));
  const hash = crypto.createHash('sha256').update(scaffoldingCanon).update(nameMapOut).update(BUNDLE_EPOCH).update(lastAppliedMigration()).digest('hex').slice(0, 12);

  if (CHECK) {
    let tracked = '';
    try { tracked = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')).dataVersion; } catch { /* none */ }
    if (tracked === hash) { console.log(`static data is current (dataVersion ${hash}, through ${lastAppliedMigration() || 'no recorded migration'})`); return; }
    console.error(`STATIC DATA IS STALE: the manifest on this machine says ${tracked || '(none)'}, the data ${API} serves now makes ${hash}.`);
    console.error('Returning browsers keep their stored bundles until the dataVersion moves. Run:');
    console.error('  npm run export:static-data   (then build again; where the checkout keeps packages/client/public/data in git, commit it)');
    process.exit(1);
  }

  fs.mkdirSync(OUT, { recursive: true });
  // Remove previous hashed exports so only one version ships.
  for (const f of fs.readdirSync(OUT)) {
    if (/^(scaffolding|name-map)\.[0-9a-f]{12}\.json$/.test(f)) fs.unlinkSync(path.join(OUT, f));
  }

  fs.writeFileSync(path.join(OUT, `scaffolding.${hash}.json`), scaffolding);
  fs.writeFileSync(path.join(OUT, `name-map.${hash}.json`), nameMapOut);
  // Keep the keys other scripts own (publish-residual.mjs: coverageResidual). A fresh object here dropped the
  // coverage residual's pointer, so 0.8.317 shipped without it.
  let previous = {};
  try { previous = JSON.parse(fs.readFileSync(path.join(OUT, 'manifest.json'), 'utf8')); } catch { /* first export */ }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify({
    ...previous,
    dataVersion: hash,
    scaffolding: `/data/scaffolding.${hash}.json`,
    nameMap: `/data/name-map.${hash}.json`,
    generatedAt: new Date().toISOString(),
  }, null, 2) + '\n'); // the final line break matches publish-residual.mjs, the file's other writer

  console.log(`dataVersion ${hash}: ${s.entries.length} scaffolding entries, ${Object.keys(n.map).length} names`);
})().catch(e => { console.error(e); process.exit(1); });
