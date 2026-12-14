/**
 * The sample content for a local run: two made-up accounts, a campaign, a map and (when the database holds the
 * compendium) one character each. `npm run local` runs it on the first start; run it again with
 * `npm run local -- --seed`. Running it twice changes nothing: each step looks first and skips what is there.
 *
 *   node --import tsx --import ./scripts/local/seed-env.mjs scripts/local/seed.mjs
 *   (the emulators, the API and the database must be running; the LOCAL_* variables give their ports)
 *
 * Every write goes through the client's own code, run in Node: the sign-up and profile (firebase.ts and the auth
 * store), the username claim, createCampaign, the join through the API's join route (as the app joins), the map
 * editor's store and serializeMapState with createEditorMap and shareMap, and for a character the builder store's
 * own save() after picking a race and a class, with updateMemberCharacters to bring the player's character to the
 * table. Nothing is hand-written into Firestore.
 *
 * Everything is invented: the names, the text and the map. The accounts live only in the Auth emulator; their
 * passwords are made here, printed once, and kept in .local/local-accounts.json (git ignores .local/).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LOCAL_PROJECT_ID, emulatorPassword, localDatabaseUrl, resolvePorts } from './config.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const ACCOUNTS_FILE = join(ROOT, '.local', 'local-accounts.json');
const ports = resolvePorts();
const AUTH = `http://127.0.0.1:${ports.auth}`;
const SKIP_CHARACTERS = process.argv.includes('--no-characters');

const PEOPLE = {
  dm: { email: 'dm@example.test', username: 'sample_dm', character: 'Sample Hero (DM)' },
  player: { email: 'player@example.test', username: 'sample_player', character: 'Sample Hero' },
};
const CAMPAIGN = {
  name: 'Sample Campaign',
  description: 'A made-up campaign for trying the table on your own machine. Rename it, delete it, or make your own.',
};
const MAP_NAME = 'Sample Room';

const changes = [];
const note = (text) => { changes.push(text); console.log(`  + ${text}`); };
const ok = (text) => console.log(`  = ${text}`);

function readState() {
  try { return JSON.parse(readFileSync(ACCOUNTS_FILE, 'utf8')); } catch { return {}; }
}
function writeState(state) {
  mkdirSync(dirname(ACCOUNTS_FILE), { recursive: true });
  writeFileSync(ACCOUNTS_FILE, JSON.stringify({
    note: `Made-up accounts in the Firebase Auth emulator (project ${LOCAL_PROJECT_ID}) on this machine only. `
      + 'They exist nowhere else. Delete this file and .local/emulator-data to start again from nothing.',
    ...state,
  }, null, 2) + '\n');
}

/** The Auth emulator's own admin calls (the "owner" token is the emulator's, accepted by nothing real). */
async function emulatorAdmin(path, body) {
  const r = await fetch(`${AUTH}/identitytoolkit.googleapis.com/v1/projects/${LOCAL_PROJECT_ID}/${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`auth emulator ${path}: ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
}

async function until(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise(r => setTimeout(r, 200));
  }
}

async function compendium() {
  const { default: pg } = await import('pg');
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL || localDatabaseUrl(ports.db) });
  try {
    await client.connect();
    const pick = async (category, preferred) => {
      const { rows } = await client.query(
        `SELECT internal_id, name FROM entries WHERE lower(category) = $1 ORDER BY (name = $2) DESC, internal_id LIMIT 1`,
        [category, preferred]);
      return rows[0] ?? null;
    };
    const race = await pick('race', 'Human');
    const klass = await pick('class', 'Fighter');
    return race && klass ? { race, klass } : null;
  } catch {
    return null;
  } finally {
    await client.end().catch(() => {});
  }
}

export async function seed() {
  console.log('Seeding the sample content (made-up accounts, campaign, map and characters):');
  const state = readState();
  state.accounts ??= {};

  const fb = await import('../../packages/client/src/firebase.ts');
  fb.initFirebaseClient();
  const { createPinia, setActivePinia } = await import('pinia');
  const pinia = createPinia();
  setActivePinia(pinia);
  const { useAuthStore } = await import('../../packages/client/src/stores/auth.ts');
  const auth = useAuthStore();
  const camps = await import('../../packages/client/src/firebaseCampaigns.ts');

  /** Sign in as one of the two (making the account when it is missing); waits for the auth store's profile. */
  async function signInAs(key) {
    const who = PEOPLE[key];
    const saved = state.accounts[key];
    let password = saved?.password;
    let created = false;
    if (!password) password = emulatorPassword(randomBytes(8).toString('hex'));
    try {
      await fb.signInWithEmail(who.email, password);
    } catch (e) {
      const code = e?.code ?? '';
      if (code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
        const found = await emulatorAdmin('accounts:lookup', { email: [who.email] }).catch(() => ({}));
        const existing = found.users?.[0]?.localId;
        if (existing) {
          // The account is there but its password was lost with the accounts file: give it a new one.
          await emulatorAdmin('accounts:update', { localId: existing, password });
          note(`${who.email}: new password (the accounts file did not have it)`);
          await fb.signInWithEmail(who.email, password);
        } else {
          await fb.signUpWithEmail(who.email, password);
          created = true;
          note(`account ${who.email}`);
        }
      } else {
        throw e;
      }
    }
    const uid = await until(() => auth.currentUser?.uid, 15_000, `${who.email} to be signed in`);
    // The auth store makes the profile on a first sign-in, as it does in the browser.
    await until(() => auth.userProfile, 15_000, `${who.email}'s profile`);
    if (!created && saved?.uid === uid) ok(`account ${who.email}`);
    if (!auth.userProfile.username) {
      await fb.claimUsername(uid, who.username);
      await auth.refreshProfile();
      note(`username ${who.username}`);
    }
    state.accounts[key] = { email: who.email, password, username: auth.userProfile.username || who.username, uid };
    writeState(state);
    return { uid, username: auth.userProfile.username || who.username, password, created };
  }

  async function signOut() {
    await fb.signOut();
    await until(() => !auth.currentUser, 10_000, 'sign-out');
  }

  // ── The DM: the campaign and the map ────────────────────────────────────────────────────────────────────────────
  const dm = await signInAs('dm');
  let campaign = (await camps.listMyCampaigns(dm.uid)).find(c => c.name === CAMPAIGN.name && c.dmUid === dm.uid);
  if (campaign) ok(`campaign "${CAMPAIGN.name}"`);
  else {
    const id = await camps.createCampaign(dm.uid, dm.username, CAMPAIGN);
    campaign = await camps.getCampaign(id);
    note(`campaign "${CAMPAIGN.name}"`);
  }
  state.campaignId = campaign.id;

  const maps = await import('../../packages/client/src/api/editorMaps.ts');
  let mapMeta = (await maps.listEditorMaps()).find(m => m.name === MAP_NAME);
  if (mapMeta) ok(`map "${MAP_NAME}"`);
  else {
    const { useMapEditorStore } = await import('../../packages/client/src/stores/mapEditor.ts');
    const m = useMapEditorStore();
    m.resetMap();
    m.mapName = MAP_NAME;
    m.createdBy = dm.uid;
    m.createdAt = Date.now();
    m.gridWidth = 12;
    m.gridHeight = 10;
    const c = m.cellSize;
    // One room, walls on the grid lines from (1,1) to (11,9), a door in the south wall and a label.
    const wall = (id, x1, y1, x2, y2) => ({ id, x1: x1 * c, y1: y1 * c, x2: x2 * c, y2: y2 * c, type: 'normal' });
    m.walls.push(wall('sample-n', 1, 1, 11, 1), wall('sample-e', 11, 1, 11, 9), wall('sample-s', 11, 9, 1, 9), wall('sample-w', 1, 9, 1, 1));
    m.doors.push({ id: 'sample-door', wallId: 'sample-s', position: 0.5, type: 'regular', state: 'closed' });
    m.labels.push({ id: 'sample-label', x: 6 * c, y: 5 * c, text: 'Sample room', fontSize: 18, color: 0xffffff });
    const id = await maps.createEditorMap(maps.serializeMapState(m));
    mapMeta = { id, name: MAP_NAME };
    note(`map "${MAP_NAME}"`);
  }
  state.mapId = mapMeta.id;
  campaign = await camps.getCampaign(campaign.id);
  if ((campaign.sharedMapIds ?? []).includes(mapMeta.id)) ok('map shared with the campaign');
  else { await camps.shareMap(campaign.id, mapMeta.id); note('map shared with the campaign'); }
  writeState(state);

  // ── Characters (only with the compendium) ───────────────────────────────────────────────────────────────────────
  const picks = SKIP_CHARACTERS ? null : await compendium();
  state.characters ??= {};
  async function character(key, uid) {
    const name = PEOPLE[key].character;
    const mine = await fb.listCharacters(uid);
    const have = mine.find(ch => ch.name === name);
    if (have) { ok(`character "${name}"`); return have.id; }
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.ts');
    const b = useBuilderV3Store();
    b.reset();   // the builder's New: no id, so save() makes a new document for the signed-in account
    await b.init();
    if (b.error) throw new Error(`the builder did not start: ${b.error}`);
    await b.setRace(picks.race.internal_id);
    await b.setClass(picks.klass.internal_id);
    // The standard array (16 14 13 12 11 10), strongest first in the order a weapon user would pick.
    b.setAbilities({ Str: 16, Con: 14, Dex: 13, Wis: 12, Cha: 11, Int: 10 });
    b.characterName = name;
    const id = await b.save();
    if (!id) throw new Error(`the builder did not save "${name}": ${b.saveError ?? 'no reason given'}`);
    note(`character "${name}" (${picks.race.name} ${picks.klass.name}, level 1)`);
    return id;
  }
  if (picks) state.characters.dm = await character('dm', dm.uid);
  writeState(state);
  await signOut();

  // ── The player: joins through the API, brings a character ───────────────────────────────────────────────────────
  const player = await signInAs('player');
  if ((campaign.memberUids ?? []).includes(player.uid)) ok('player is a member of the campaign');
  else {
    const { campaignApi } = await import('../../packages/client/src/api/campaigns.ts');
    await campaignApi.joinCampaign(campaign.inviteCode);
    note('player joined the campaign (invite code, through the API)');
  }
  if (picks) {
    const charId = await character('player', player.uid);
    state.characters.player = charId;
    const row = await camps.getMyMember(campaign.id, player.uid);
    if ((row?.characterIds ?? []).includes(charId)) ok('player\'s character is in the campaign');
    else { await camps.updateMemberCharacters(campaign.id, player.uid, [...(row?.characterIds ?? []), charId]); note('player\'s character brought to the campaign'); }
  } else {
    console.log(`  - characters: ${SKIP_CHARACTERS ? 'left out (--no-characters)' : 'skipped (the database has no compendium; load a data pack and start again)'}`);
  }
  state.charactersSeeded = !!picks;
  writeState(state);
  await signOut();

  console.log(`Seed finished: ${changes.length} change(s).`);
  return { changes, state };
}

if (/seed\.mjs$/.test(process.argv[1] ?? '')) {
  seed().then(({ state, changes }) => {
    const fresh = changes.some(c => c.startsWith('account '));
    if (fresh) {
      console.log('\nSign-in for the local app (made up; shown once, kept in .local/local-accounts.json):');
      for (const k of ['dm', 'player']) console.log(`  ${k.padEnd(6)} ${state.accounts[k].email}  password ${state.accounts[k].password}`);
    }
    console.log(`SEED-RESULT ${JSON.stringify({ changes: changes.length, campaignId: state.campaignId, mapId: state.mapId, characters: state.characters ?? {} })}`);
    // Firestore keeps its stream open: leave rather than wait for it.
    process.exit(0);
  }, (e) => {
    console.error(`Seed failed: ${e?.stack ?? e}`);
    process.exit(1);
  });
}
