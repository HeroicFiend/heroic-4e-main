/**
 * Character save integrity scan — READ-ONLY sweep of the Firestore
 * `characters` collection for payloads that would load as a blank sheet.
 *
 * A payload is BROKEN when the builder's load-guard would reject it:
 *   v3: version === 3 requires (raceInternalId || classInternalId)
 *   v1 legacy: raceId/classId equivalents
 * (see packages/client/src/stores/builder-v3.ts load guard). Such saves render
 * the "save needs repair" sheet state; this scan counts how many exist in the
 * wild and who owns them, so repair can be planned.
 *
 * Auth: firebase-admin via Application Default Credentials —
 *   gcloud auth application-default login   (one-time)
 * or set FIREBASE_SERVICE_ACCOUNT_KEY to a service-account JSON string.
 *
 * Run:  node scripts/character-integrity-scan.mjs            # summary
 *       node scripts/character-integrity-scan.mjs --verbose  # per-doc detail
 */

import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('character-integrity-scan');
const VERBOSE = process.argv.includes('--verbose');

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) {
    admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  } else {
    admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  }
  return admin.firestore();
}

/** Mirror of the client load-guard: can this payload hydrate a character? */
function diagnose(payload) {
  if (!payload || typeof payload !== 'object') return 'no-payload';
  const v = payload.version;
  if (v === 3) {
    if (!payload.raceInternalId && !payload.classInternalId) return 'v3-missing-core-ids';
    return null;
  }
  // Legacy (v1 / unversioned): raceId/classId key set
  if (!payload.raceId && !payload.classId && !payload.raceInternalId && !payload.classInternalId) {
    return 'legacy-missing-core-ids';
  }
  return null;
}

/** A broken save is only a real problem if it has content worth repairing. */
function hasContent(payload) {
  if (!payload) return false;
  const arr = (x) => Array.isArray(x) && x.length > 0;
  return arr(payload.selectedPowers) || arr(payload.selectedFeats)
    || arr(payload.trainedSkills) || arr(payload.selectedEquipment)
    || Object.keys(payload.resolvedChoices ?? {}).length > 0;
}

async function run() {
  const db = initAdmin();
  const snap = await db.collection('characters').get();
  const issues = [];
  let scanned = 0;

  for (const doc of snap.docs) {
    scanned++;
    const d = doc.data();
    const problem = diagnose(d.payload);
    if (problem) {
      issues.push({
        id: doc.id,
        owner: d.ownerUid ?? '?',
        name: d.name ?? '(unnamed)',
        level: d.level ?? '?',
        problem,
        hasContent: hasContent(d.payload),
        version: d.payload?.version ?? 'none',
      });
    }
  }

  console.log(`\n[integrity-scan] ${scanned} character docs scanned, ${issues.length} broken`);
  const byProblem = {};
  for (const i of issues) byProblem[i.problem] = (byProblem[i.problem] || 0) + 1;
  for (const [p, n] of Object.entries(byProblem)) console.log(`  ${p}: ${n}`);
  const withContent = issues.filter(i => i.hasContent).length;
  console.log(`  (of which ${withContent} have real content worth repairing; the rest are empty shells)`);

  if (VERBOSE && issues.length > 0) {
    console.log('\n  id                     owner                        name                 lvl  problem                  content');
    for (const i of issues) {
      console.log(`  ${i.id.padEnd(22)} ${i.owner.padEnd(28)} ${String(i.name).slice(0, 20).padEnd(20)} ${String(i.level).padEnd(4)} ${i.problem.padEnd(24)} ${i.hasContent ? 'yes' : 'no'}`);
    }
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('[integrity-scan] failed:', err.message);
  if (String(err.message).includes('credential') || String(err.message).includes('default credentials')) {
    console.error('  → run: gcloud auth application-default login');
  }
  process.exit(1);
});
