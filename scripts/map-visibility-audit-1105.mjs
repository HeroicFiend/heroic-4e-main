/**
 * 0.8.351 (V-PERM-B): My Content's map Public/Private toggle wrote a TOP-LEVEL `visibility` field
 * (`updateEditorMap(id, { visibility })`), while firestore.rules, the community browse (listPublicMaps,
 * CommunityPage) and the toggle's own label all read `meta.visibility`. So the toggle never published a map, and a map
 * someone made "Private" that way stayed whatever its meta said. The toggle now writes `meta.visibility`; this counts
 * the maps the old toggle left disagreeing and, with `--apply`, copies the toggle's intent into `meta.visibility`.
 *
 * Intent (intendedMetaVisibility — the same rule as utils/mapVisibility.ts nextMapVisibility):
 *   top-level 'public'  → meta 'public' (the user pressed "Public").
 *   top-level 'private' → not public. A meta of 'public' becomes 'shared' when the map is shared with anyone
 *                         (meta.sharedWith or meta.campaignIds non-empty — the toggle never offered "shared", so a
 *                         campaign share is kept), else 'private'. A meta already 'shared' / 'private' meets the intent.
 * Only `meta.visibility` is written; the stale top-level field is left in place (the toggle clears it on its next use).
 *
 * Read-only by default; prints counts only (no map names, no uids). Admin SDK through Application Default
 * Credentials, project FIREBASE_PROJECT_ID (scripts/lib/site-settings.mjs). Reads users/{uid}/editorMaps through a
 * collection-group query, selecting only the visibility fields (the map bodies are large).
 *
 *   node scripts/map-visibility-audit-1105.mjs            # counts
 *   node scripts/map-visibility-audit-1105.mjs --apply    # write meta.visibility where the intent is unmet
 */
import { requireProjectId } from './lib/site-settings.mjs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

/** What `meta.visibility` should read for a map whose old toggle wrote `top`; null = nothing to write. */
export function intendedMetaVisibility(top, meta) {
  const m = meta ?? {};
  const cur = m.visibility ?? 'private';
  if (top === 'public') return cur === 'public' ? null : 'public';
  if (top === 'private') {
    if (cur !== 'public') return null;
    const shared = (Array.isArray(m.sharedWith) && m.sharedWith.length > 0) || (Array.isArray(m.campaignIds) && m.campaignIds.length > 0);
    return shared ? 'shared' : 'private';
  }
  return null;
}

async function main() {
  const { default: admin } = await import('firebase-admin');
  const apply = process.argv.includes('--apply');
  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: requireProjectId('map-visibility-audit-1105') });
  const db = admin.firestore();
  const stats = {
    maps: 0, otherPaths: 0, withTopLevel: 0, disagree: 0,
    topPublic: 0, topPrivate: 0, topOther: 0,
    toPublic: 0, toShared: 0, toPrivate: 0, intentAlreadyMet: 0, written: 0,
  };
  const snap = await db.collectionGroup('editorMaps').select('visibility', 'meta.visibility', 'meta.sharedWith', 'meta.campaignIds').get();
  for (const d of snap.docs) {
    // Only users/{uid}/editorMaps/{id} — the place My Content lists and the rules read.
    const parts = d.ref.path.split('/');
    if (parts.length !== 4 || parts[0] !== 'users') { stats.otherPaths++; continue; }
    stats.maps++;
    const data = d.data();
    if (!('visibility' in data)) continue;
    stats.withTopLevel++;
    const top = data.visibility;
    const meta = data.meta ?? {};
    if (top === (meta.visibility ?? 'private')) continue;
    stats.disagree++;
    if (top === 'public') stats.topPublic++;
    else if (top === 'private') stats.topPrivate++;
    else stats.topOther++;
    const want = intendedMetaVisibility(top, meta);
    if (!want) { stats.intentAlreadyMet++; continue; }
    if (want === 'public') stats.toPublic++;
    else if (want === 'shared') stats.toShared++;
    else stats.toPrivate++;
    if (apply) {
      await d.ref.update({ 'meta.visibility': want });
      stats.written++;
    }
  }
  console.log(`${apply ? 'APPLIED' : 'READ-ONLY'}:`, JSON.stringify(stats));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().then(() => process.exit(0), (err) => { console.error(err?.message ?? err); process.exit(1); });
}
