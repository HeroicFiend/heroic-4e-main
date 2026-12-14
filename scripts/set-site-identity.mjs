/**
 * Show or set who runs the site: Firestore meta/site { ownerUid, adminUids, qaViewerUids }.
 *
 * firestore.rules (isOwner, isQaViewer), the API's admin routes (packages/server/src/routes/admin.ts) and the client's
 * owner controls (composables/useSiteIdentity.ts) all read this one document. Only the Admin SDK can write it (the
 * meta block has no client writes). Without the document nobody is the site owner, so it must exist BEFORE rules
 * that read it are deployed.
 *
 * Usage (application-default credentials, like the other admin scripts):
 *   node scripts/set-site-identity.mjs                                   print the current document
 *   node scripts/set-site-identity.mjs --owner <uid|@username> [--admin <uid|@username>]... [--qa <uid|@username>]...
 *                                                                        print what it WOULD write (nothing written)
 *   ... add --write                                                      write it
 *   --clear-admins / --clear-qa                                          start that list empty instead of from the
 *                                                                        current document
 *   --project <id>                                                       default: FIREBASE_PROJECT_ID (environment or
 *                                                                        site settings, scripts/lib/site-settings.mjs)
 *
 * Lists given on the command line are ADDED to the current document's lists (use --clear-* to replace them). An
 * omitted --owner keeps the current owner. It refuses to write an empty ownerUid. `@username` is looked up in
 * usernames/{lowercased name}.
 *
 * With FIRESTORE_EMULATOR_HOST set it talks to that emulator instead (scripts/check-site-rules.mjs runs it so).
 */
import admin from 'firebase-admin';
import { requireProjectId } from './lib/site-settings.mjs';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
function values(name) {
  const out = [];
  for (let i = 0; i < argv.length; i++) if (argv[i] === name && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out.push(argv[++i]);
  return out;
}
const known = new Set(['--owner', '--admin', '--qa', '--write', '--clear-admins', '--clear-qa', '--project']);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  if (!known.has(a)) { console.error(`Unknown option ${a}`); process.exit(2); }
}

const PROJECT_ID = values('--project')[0] || requireProjectId('set-site-identity');
if (process.env.FIRESTORE_EMULATOR_HOST) admin.initializeApp({ projectId: PROJECT_ID });
else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();
const ref = db.collection('meta').doc('site');

async function resolveUid(v) {
  const s = String(v ?? '').trim();
  if (!s) return '';
  if (!s.startsWith('@')) return s;
  const snap = await db.collection('usernames').doc(s.slice(1).toLowerCase()).get();
  const uid = snap.exists ? snap.get('uid') : null;
  if (typeof uid !== 'string' || !uid) throw new Error(`No account holds the username ${s}`);
  return uid;
}
const uniq = (xs) => [...new Set(xs.filter((x) => typeof x === 'string' && x))];
const show = (label, d) => console.log(`${label}:\n${d ? JSON.stringify(d, null, 2) : '  (no document)'}`);

const snap = await ref.get();
const current = snap.exists ? snap.data() : null;
show(`meta/site in ${PROJECT_ID}${process.env.FIRESTORE_EMULATOR_HOST ? ' (emulator)' : ''}`, current);

const ownerArgs = values('--owner');
const adminArgs = values('--admin');
const qaArgs = values('--qa');
const changing = ownerArgs.length || adminArgs.length || qaArgs.length || flag('--clear-admins') || flag('--clear-qa');
if (!changing) {
  if (flag('--write')) { console.error('Nothing to write: give --owner, --admin or --qa.'); process.exit(2); }
  process.exit(0);
}
if (ownerArgs.length > 1) { console.error('Give --owner once.'); process.exit(2); }

const keepList = (v) => (Array.isArray(v) ? v : []);
const next = {
  ownerUid: ownerArgs.length ? await resolveUid(ownerArgs[0]) : (typeof current?.ownerUid === 'string' ? current.ownerUid : ''),
  adminUids: uniq([...(flag('--clear-admins') ? [] : keepList(current?.adminUids)), ...(await Promise.all(adminArgs.map(resolveUid)))]),
  qaViewerUids: uniq([...(flag('--clear-qa') ? [] : keepList(current?.qaViewerUids)), ...(await Promise.all(qaArgs.map(resolveUid)))]),
};
show('would write', next);

if (typeof next.ownerUid !== 'string' || !next.ownerUid.trim()) {
  console.error('REFUSED: ownerUid is empty. Nobody would be the site owner; give --owner <uid|@username>.');
  process.exit(1);
}
if (!flag('--write')) {
  console.log('Dry run: nothing written. Add --write to write it.');
  process.exit(0);
}
await ref.set({ ...next, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
show('written', (await ref.get()).data());
process.exit(0);
