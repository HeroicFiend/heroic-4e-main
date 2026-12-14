/**
 * Grant (or remove) contributor badges. Writes userBadges/{uid} via the
 * admin SDK — the only write path for badges (clients are read-only).
 *
 * Usage:
 *   node scripts/grant-badge.mjs <@username|uid> <badgeId...>          grant
 *   node scripts/grant-badge.mjs --remove <@username|uid> <badgeId...> remove
 *   node scripts/grant-badge.mjs --show <@username|uid>                show doc
 *   node scripts/grant-badge.mjs --ids                                 list valid ids
 *   node scripts/grant-badge.mjs --sync <@username|uid>                re-push current badges to Discord roles
 *   node scripts/grant-badge.mjs --sync-all                            same, for every badge holder
 * Auth: ADC / service account (same as the other admin scripts).
 *
 * Discord role sync: if DISCORD_BOT_TOKEN is set, scripts/discord-role-map.json
 * exists ({ "guildId": "...", "roles": { "<badgeId>": "<roleId>", ... } }),
 * and the user has linked Discord on their profile (discordLinks/{uid}),
 * granted/removed badges also add/remove the mapped server roles.
 * Skip with --no-discord. The bot needs Manage Roles and its role must sit
 * ABOVE the badge roles in the server's role list.
 */
import { requireProjectId } from './lib/site-settings.mjs';
import admin from 'firebase-admin';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const PROJECT_ID = requireProjectId('grant-badge');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Valid ids come straight from the client registry — no drift.
const registrySrc = readFileSync(join(ROOT, 'packages/client/src/data/badges.ts'), 'utf8');
const VALID_IDS = [...registrySrc.matchAll(/^\s*id: '([a-z0-9-]+)',\r?$/gm)].map(m => m[1]);
if (VALID_IDS.length === 0) { console.error('Could not parse badge ids from badges.ts'); process.exit(1); }

const rawArgs = process.argv.slice(2);
const remove = rawArgs.includes('--remove');
const show = rawArgs.includes('--show');
const listIds = rawArgs.includes('--ids');
const noDiscord = rawArgs.includes('--no-discord');
const syncOnly = rawArgs.includes('--sync');
const syncAll = rawArgs.includes('--sync-all');
const args = rawArgs.filter(a => !a.startsWith('--'));

if (listIds) { console.log(VALID_IDS.join('\n')); process.exit(0); }

const [target, ...badgeIds] = args;
if (!syncAll && (!target || (!show && !syncOnly && badgeIds.length === 0))) {
  console.error('Usage: node scripts/grant-badge.mjs [--remove|--show|--sync] <@username|uid> [badgeId...]');
  console.error('       node scripts/grant-badge.mjs --sync-all   (push everyone\'s current badges to Discord roles)');
  console.error('Valid ids:', VALID_IDS.join(', '));
  process.exit(1);
}

const badIds = badgeIds.filter(b => !VALID_IDS.includes(b));
if (badIds.length) { console.error('Unknown badge ids:', badIds.join(', ')); process.exit(1); }

function initAdmin() {
  const keyJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;
  if (keyJson) admin.initializeApp({ credential: admin.credential.cert(JSON.parse(keyJson)), projectId: PROJECT_ID });
  else admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
  return admin.firestore();
}

const db = initAdmin();
const FieldValue = admin.firestore.FieldValue;

if (syncAll) {
  const all = await db.collection('userBadges').get();
  for (const d of all.docs) {
    const ids = d.data().badges ?? [];
    if (!ids.length) continue;
    console.log(`\n${d.data().username ? '@' + d.data().username : d.id} (${ids.join(', ')}):`);
    await syncDiscordRoles(d.id, ids, false);
  }
  console.log('\nSync-all done.');
  process.exit(0);
}

let uid = target;
let username = null;
if (target.startsWith('@')) {
  username = target.slice(1).toLowerCase();
  const unameSnap = await db.collection('usernames').doc(username).get();
  if (!unameSnap.exists) { console.error('Username not found:', username); process.exit(1); }
  uid = unameSnap.data().uid;
  console.log(`@${username} -> ${uid}`);
}

const ref = db.collection('userBadges').doc(uid);

if (show) {
  const snap = await ref.get();
  console.log(snap.exists ? JSON.stringify(snap.data(), null, 2) : '(no badge doc)');
  process.exit(0);
}

if (syncOnly) {
  const snap = await ref.get();
  const ids = snap.data()?.badges ?? [];
  if (!ids.length) { console.log('No badges to sync for this user.'); process.exit(0); }
  console.log('Syncing current badges:', ids.join(', '));
  await syncDiscordRoles(uid, ids, false);
  process.exit(0);
}

if (remove) {
  await ref.set({ badges: FieldValue.arrayRemove(...badgeIds), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  console.log('Removed', badgeIds.join(', '), 'from', username ? `@${username}` : uid);
} else {
  const payload = { badges: FieldValue.arrayUnion(...badgeIds), updatedAt: FieldValue.serverTimestamp() };
  if (username) payload.username = username; // readability only; uid is the key
  await ref.set(payload, { merge: true });
  console.log('Granted', badgeIds.join(', '), 'to', username ? `@${username}` : uid);
}

const after = await ref.get();
console.log('Now has:', (after.data()?.badges ?? []).join(', ') || '(none)');

// ── Discord role sync (best-effort, clearly logged) ──
if (!noDiscord) await syncDiscordRoles(uid, badgeIds, remove);

async function syncDiscordRoles(targetUid, ids, removeMode) {
  const botToken = process.env.DISCORD_BOT_TOKEN;
  let map = null;
  try { map = JSON.parse(readFileSync(join(ROOT, 'scripts/discord-role-map.json'), 'utf8')); } catch { /* no map file */ }
  if (!botToken || !map?.guildId) {
    console.log('(Discord role sync skipped: set DISCORD_BOT_TOKEN + scripts/discord-role-map.json to enable)');
    return;
  }
  const linkSnap = await db.collection('discordLinks').doc(targetUid).get();
  const discordId = linkSnap.data()?.discordId;
  if (!discordId) {
    console.log('(Discord role sync skipped: user has not linked Discord on their profile)');
    return;
  }
  for (const id of ids) {
    const roleId = map.roles?.[id];
    if (!roleId) { console.log(`(no Discord role mapped for ${id})`); continue; }
    const res = await fetch(
      `https://discord.com/api/v10/guilds/${map.guildId}/members/${discordId}/roles/${roleId}`,
      { method: removeMode ? 'DELETE' : 'PUT', headers: { Authorization: `Bot ${botToken}` } },
    );
    if (res.ok) console.log(`Discord role ${removeMode ? 'removed' : 'added'}: ${id}`);
    else console.log(`Discord role sync FAILED for ${id} (HTTP ${res.status}) — check bot permissions/role order`);
  }
}
