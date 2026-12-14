#!/usr/bin/env node
/**
 * Backfill publicProfiles/{uid} mirrors from users/{uid}.
 *
 * Part of the public-profile fix (polish-plan-2026-08-28 §1.6): users/
 * {uid} is owner-only (and carries email, so it must stay that way);
 * the public page reads a sanitized mirror instead. This seeds mirrors
 * for every existing user with publicProfile == true. The client keeps
 * mirrors current going forward (updateUserProfile writes both).
 *
 * DO NOT RUN until the client + rules halves have shipped.
 * Usage: node scripts/backfill-public-profiles.mjs [--dry-run]
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';

const PROJECT_ID = requireProjectId('backfill-public-profiles');
const DRY = process.argv.includes('--dry-run');
admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

const snap = await db.collection('users').where('publicProfile', '==', true).get();
console.log(`[backfill] ${snap.size} public-profile user(s)`);
let written = 0;
for (const doc of snap.docs) {
  const u = doc.data();
  const mirror = {
    username: u.username ?? null,
    displayName: u.displayName ?? u.username ?? null,
    bio: u.bio ?? '',
    publicProfile: true,
    updatedAt: admin.firestore.FieldValue.serverTimestamp(),
  };
  if (DRY) {
    console.log(`  would write publicProfiles/${doc.id}:`, JSON.stringify({ ...mirror, updatedAt: undefined }));
  } else {
    await db.doc(`publicProfiles/${doc.id}`).set(mirror, { merge: true });
    written++;
  }
}
console.log(DRY ? '[backfill] dry run complete' : `[backfill] wrote ${written} mirror(s)`);
process.exit(0);
