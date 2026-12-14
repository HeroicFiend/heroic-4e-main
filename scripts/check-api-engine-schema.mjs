#!/usr/bin/env node
/**
 * The site and the server must run the same engine (0.8.361; 1V2yIWbZeNYi5g83JBuW).
 *
 * A gauntlet run is replayed by the SERVER before it is put on the board, and the server refuses a run recorded by
 * an engine other than its own ("This run was saved with a different game version"). The engine lives in
 * packages/shared, so a release that changes it changes the server too — but a release whose server routes did not
 * change was shipped "hosting only" seven times (0.8.354 to 0.8.360, ENGINE_SCHEMA 100 to 105, the server still at
 * 99), and every gauntlet run from Nov 11 to Nov 19 2026 was refused at submit.
 *
 * This runs first in `deploy:hosting`: it reads the engine the live server reports and stops the deploy when it is
 * not the one this checkout builds. Deploy the server first (`npm run deploy:api`), then the site.
 *
 *   node scripts/check-api-engine-schema.mjs            exit 1 on a difference
 *   node scripts/check-api-engine-schema.mjs --report   print both, always exit 0
 *
 * The site read: H4E_API_BASE when set, else SITE_ORIGIN from the site settings (scripts/lib/site-settings.mjs).
 * With neither it stops (exit 2) and says how to set it: it never compares against a site it was not given.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { requireSiteOrigin } from './lib/site-settings.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(resolve(root, 'packages/shared/src/combat/setup.ts'), 'utf8');
const m = /export const ENGINE_SCHEMA = (\d+)/.exec(src);
if (!m) { console.error('check-api-engine-schema: ENGINE_SCHEMA not found in packages/shared/src/combat/setup.ts'); process.exit(1); }
const local = Number(m[1]);
const base = process.env.H4E_API_BASE ?? requireSiteOrigin('check-api-engine-schema (it compares the deployed API\'s engine)');
const report = process.argv.includes('--report');

let live = null;
try {
  const res = await fetch(`${base}/api/proving/gauntlet`, { headers: { 'cache-control': 'no-cache' } });
  if (res.ok) live = (await res.json()).engineSchema ?? null;
} catch (e) {
  console.error(`check-api-engine-schema: could not reach ${base} (${e instanceof Error ? e.message : e})`);
}
console.log(`engine schema — this checkout ${local}, live server ${live ?? 'not reported'}`);
const same = report || live === local;
if (!same) console.error(live == null
  ? `No engine could be read from ${base}: the site did not answer, or its server is older than 0.8.361. If the server is behind, run \`npm run deploy:api\` first. On a copy's first deploy the site is not up yet: deploy the server and the site by hand once (docs/SELF-HOSTING.md).`
  : `The live server replays runs with engine ${live}; the site about to ship records them with ${local}. Every gauntlet submit would be refused. Run \`npm run deploy:api\` first.`);
// exitCode, not exit(): on Windows an exit() with the fetch socket still closing aborts the process.
process.exitCode = same ? 0 : 1;
