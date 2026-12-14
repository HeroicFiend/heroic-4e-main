#!/usr/bin/env node
/**
 * Deploy the API server to Cloud Run: the gcloud half of `npm run deploy:api` (which runs
 * `node scripts/check-site-config.mjs --api` first).
 *
 *   node scripts/deploy-api.mjs           build from this checkout and deploy (gcloud must be signed in)
 *   node scripts/deploy-api.mjs --print   print the exact gcloud command and run nothing
 *
 * Which service, region and project: CLOUD_RUN_SERVICE, CLOUD_RUN_REGION and FIREBASE_PROJECT_ID from the
 * environment or the site settings (scripts/lib/site-settings.mjs). When one is missing it stops (exit 2) and says
 * how to set it: nothing here names a site, so it never deploys anywhere it was not told to.
 *
 * The service and region must also be the ones firebase.json's Hosting rewrites send /api/** to; when they differ
 * it stops, because the site would keep calling the other service.
 *
 * Arguments after the flags above are added to the end of the gcloud command, as `npm run deploy:api -- <args>`
 * did before this script existed (plain name characters only).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireShellSafeSetting } from './lib/site-settings.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The gcloud command, flag for flag. Instance counts follow the database pool plan (packages/server/src/db.ts and
 * tests/unit/db-pool-budget.test.ts read the --max-instances here).
 */
export function deployCommand({ service, region, project, extra = [] }) {
  const tail = extra.length ? ` ${extra.join(' ')}` : '';
  return `gcloud run deploy ${service} --source . --region ${region} --allow-unauthenticated --project ${project} --min-instances 1 --max-instances 3 --concurrency 80${tail}`;
}

/** The serviceId and region firebase.json's Hosting rewrites name for /api/**, or null when it names none. */
export function hostingApiTarget(firebaseJson) {
  const hosting = Array.isArray(firebaseJson?.hosting) ? firebaseJson.hosting : [firebaseJson?.hosting];
  for (const h of hosting) {
    for (const r of h?.rewrites ?? []) {
      if (r?.source === '/api/**' && r.run?.serviceId) return { service: r.run.serviceId, region: r.run.region ?? null };
    }
  }
  return null;
}

function main() {
  const args = process.argv.slice(2);
  const print = args.includes('--print');
  const extra = args.filter(a => a !== '--print');
  const bad = extra.find(a => !/^[A-Za-z0-9._:=,/@-]+$/.test(a));
  if (bad !== undefined) {
    console.error(`deploy-api: refusing the argument "${bad}" (only plain name characters are passed on to gcloud).`);
    process.exit(2);
  }

  const purpose = 'deploy-api (it deploys the API service)';
  const service = requireShellSafeSetting('CLOUD_RUN_SERVICE', purpose);
  const region = requireShellSafeSetting('CLOUD_RUN_REGION', purpose);
  const project = requireShellSafeSetting('FIREBASE_PROJECT_ID', purpose);

  const fb = join(ROOT, 'firebase.json');
  const target = existsSync(fb) ? hostingApiTarget(JSON.parse(readFileSync(fb, 'utf8'))) : null;
  if (target && (target.service !== service || (target.region && target.region !== region))) {
    console.error(
      `deploy-api: the settings say service ${service} in ${region}, but firebase.json sends /api/** to `
      + `${target.service}${target.region ? ` in ${target.region}` : ''}. Make them agree before deploying.`,
    );
    process.exit(2);
  }

  const cmd = deployCommand({ service, region, project, extra });
  if (print) { console.log(cmd); return; }
  console.log(`> ${cmd}`);
  const r = spawnSync(cmd, { shell: true, stdio: 'inherit', cwd: ROOT });
  process.exit(r.status ?? 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
