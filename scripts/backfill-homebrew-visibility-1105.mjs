/**
 * 0.8.351 (H-GIFT2, decision 20): stamp every homebrew entry with the `visibility` firestore.rules now enforces.
 *
 * Every `homebrewPacks/{pack}/entries/{entry}` document gets
 *   visibility:       'players' | 'dm'   — the RESOLVED value the rules read (a non-owner lists `== 'players'`),
 *   visibilityChoice: 'players' | 'dm' | null — the editor's choice (null = the pack's default, items only).
 * 0.8.349–0.8.350 kept the choice itself in `visibility` (null = pack default); that value moves to `visibilityChoice`.
 * Each pack also gets `hiddenEntryCount` (readers' counts leave the hidden ones out). `updatedAt` is NOT touched, so no
 * "pack updated since your character was saved" banner fires.
 *
 * Idempotent: a document already in step is left alone, and a second run writes nothing.
 * Dry run by default (prints what it would change); `--apply` writes, in batches of 400.
 * Admin SDK through Application Default Credentials (gcloud auth application-default login), project FIREBASE_PROJECT_ID
 * (the environment or the site settings, scripts/lib/site-settings.mjs).
 *
 *   node scripts/backfill-homebrew-visibility-1105.mjs            # dry run
 *   node scripts/backfill-homebrew-visibility-1105.mjs --apply    # write
 *
 * Order (orchestrator): run it --apply BEFORE or right after the rules deploy. Until an entry carries `visibility`,
 * a non-owner's list query (`visibility == 'players'`) does not return it, so a pack reads empty to its players.
 * Re-running later is safe and picks up entries an old cached client wrote without the field (an owner's own visit
 * to the pack heals those too).
 *
 * Prints counts only — never entry names or user ids.
 */
import { requireProjectId } from './lib/site-settings.mjs';
import { pathToFileURL } from 'node:url';

/** The pack default covers items only (packages/client/src/utils/homebrewVisibility.ts, packDefaultHides). */
export function packDefaultHides(category, pack) {
  return category === 'item' && pack?.hiddenFromPlayers === true;
}

/** What one entry document should carry. Mirrors visibilityHealFor in utils/homebrewVisibility.ts. */
export function planEntryVisibility(entry, pack) {
  const hasChoice = Object.prototype.hasOwnProperty.call(entry, 'visibilityChoice') && entry.visibilityChoice !== undefined;
  const raw = hasChoice ? entry.visibilityChoice : entry.visibility;
  const choice = raw === 'dm' || raw === 'players' ? raw : null;
  const visibility = choice ?? (packDefaultHides(entry.category, pack) ? 'dm' : 'players');
  const haveChoice = hasChoice ? (entry.visibilityChoice ?? null) : undefined;
  const update = entry.visibility === visibility && haveChoice === choice ? null : { visibility, visibilityChoice: choice };
  return { visibility, visibilityChoice: choice, update };
}

async function main() {
  const apply = process.argv.includes('--apply');
  const { default: admin } = await import('firebase-admin');
  admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: requireProjectId('backfill-homebrew-visibility-1105') });
  const db = admin.firestore();

  const packs = await db.collection('homebrewPacks').get();
  const stats = {
    packs: packs.size, entries: 0, inStep: 0, toUpdate: 0, updated: 0,
    legacyChoiceMoved: 0, noFieldYet: 0, hidden: 0, hiddenByCategory: {},
    packsHidingItems: 0, packsWithHidden: 0, packCountsToFix: 0, packCountsFixed: 0,
  };
  let batch = db.batch();
  let ops = 0;
  const flush = async () => {
    if (!ops) return;
    if (apply) await batch.commit();
    batch = db.batch();
    ops = 0;
  };
  const queue = async (ref, data) => {
    batch.update(ref, data);
    ops++;
    if (ops >= 400) await flush();
  };

  for (const p of packs.docs) {
    const pack = p.data();
    if (pack.hiddenFromPlayers === true) stats.packsHidingItems++;
    const entries = await p.ref.collection('entries').get();
    let hiddenHere = 0;
    for (const e of entries.docs) {
      const d = e.data();
      stats.entries++;
      const plan = planEntryVisibility(d, pack);
      if (plan.visibility === 'dm') {
        hiddenHere++;
        stats.hidden++;
        const cat = String(d.category ?? '?');
        stats.hiddenByCategory[cat] = (stats.hiddenByCategory[cat] ?? 0) + 1;
      }
      if (!plan.update) { stats.inStep++; continue; }
      stats.toUpdate++;
      if (d.visibility === undefined) stats.noFieldYet++;
      else if (!('visibilityChoice' in d)) stats.legacyChoiceMoved++;
      await queue(e.ref, plan.update);
      if (apply) stats.updated++;
    }
    if (hiddenHere) stats.packsWithHidden++;
    if ((pack.hiddenEntryCount ?? null) !== hiddenHere) {
      stats.packCountsToFix++;
      await queue(p.ref, { hiddenEntryCount: hiddenHere });
      if (apply) stats.packCountsFixed++;
    }
  }
  await flush();
  console.log(apply ? 'APPLIED' : 'DRY RUN (pass --apply to write)');
  console.log(JSON.stringify(stats, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
