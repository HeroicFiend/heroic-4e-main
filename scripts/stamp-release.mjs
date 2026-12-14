#!/usr/bin/env node
/**
 * Stamp meta/release in Firestore with the version + date of the newest
 * changelog entry. Runs as the last step of deploy:hosting, so the doc
 * always reflects what production actually serves.
 *
 * Consumers: the Discord status bot (presence line + About Me), and
 * anything else that wants "what's live right now" without scraping the
 * bundle. Public-read via rules; writes come only through the admin SDK.
 *
 *   node scripts/stamp-release.mjs             write meta/release
 *   node scripts/stamp-release.mjs --dry-run   print what it would write and where; write nothing
 *
 * The project: FIREBASE_PROJECT_ID from the environment or the site settings (scripts/lib/site-settings.mjs). Without
 * it the script stops (exit 2) and says how to set it.
 */
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import admin from 'firebase-admin';
import { requireProjectId } from './lib/site-settings.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const src = readFileSync(resolve(__dirname, '../packages/client/src/data/changelog.ts'), 'utf8');

const m = src.match(/version:\s*'([^']+)',\s*timestamp:\s*'([^']+)'/);
if (!m) {
  console.error('[stamp-release] could not parse newest changelog entry');
  process.exit(1);
}
const [, version, timestamp] = m;

const PROJECT_ID = requireProjectId('stamp-release (it writes meta/release on the deployed site)');
if (process.argv.includes('--dry-run')) {
  console.log(`[stamp-release] dry run: would set meta/release -> v${version} (${timestamp}) in project ${PROJECT_ID}`);
  process.exit(0);
}
const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });

await admin.firestore().doc('meta/release').set({
  version,
  releasedOn: timestamp,
  stampedAt: admin.firestore.FieldValue.serverTimestamp(),
});
console.log(`[stamp-release] meta/release -> v${version} (${timestamp})`);
process.exit(0);
