#!/usr/bin/env node
/**
 * Heroic 4e Bot — Discord presence ticker.
 *
 * Runs on the free-tier e2-micro VM (systemd unit: heroic-bot.service).
 * Every REFRESH_MS it reads:
 *   - open bug count      Firestore aggregation over `issues`
 *                         (status in reported/acknowledged/in-progress; needs-info
 *                         is "waiting on reporter" and stays out of the count until
 *                         the reporter replies, which moves it back to reported)
 *   - last release        Firestore doc meta/release (stamped by deploy:hosting)
 * and publishes:
 *   - member-list status  custom-status presence: "🐛 N open bug reports · vX shipped DATE"
 *   - profile About Me    the full two-line block (only PATCHed when it changed)
 *
 * Settings from the environment (no built-in values): FIREBASE_PROJECT_ID (the Firebase project it reads) and
 * SITE_ORIGIN (the site's public address, for the About Me text); SITE_NAME (default "Heroic 4e") names the bot.
 * The bot exits with a message naming any that is missing.
 *
 * Auth: DISCORD_BOT_TOKEN from the environment (systemd fetches it from
 * Secret Manager at start — never on disk). Firestore reads use the VM
 * service account's OAuth token from the metadata server; `issues` and
 * `meta` are public-read anyway, this just avoids shipping an API key.
 *
 * One-time on boot: renames the bot to BOT_NAME (global username, and its
 * nickname in the home server only when HOME_GUILD_ID is set) if it doesn't match — rate-limited by Discord, so only on drift.
 */
import { Client, GatewayIntentBits, ActivityType } from 'discord.js';

const TOKEN = process.env.DISCORD_BOT_TOKEN;
if (!TOKEN) { console.error('[bot] DISCORD_BOT_TOKEN missing'); process.exit(1); }

const PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || '').trim();
if (!PROJECT_ID) { console.error('[bot] FIREBASE_PROJECT_ID missing (the Firebase project whose issues and meta/release it reads)'); process.exit(1); }
const SITE_ORIGIN = (process.env.SITE_ORIGIN || '').trim().replace(/\/+$/, '');
let SITE_HOST = '';
try { SITE_HOST = new URL(SITE_ORIGIN).host; } catch { /* reported below */ }
if (!SITE_HOST) { console.error('[bot] SITE_ORIGIN missing or not an address (the site\'s public address, e.g. https://tabletop.example)'); process.exit(1); }
const BOT_NAME = `${(process.env.SITE_NAME || '').trim() || 'Heroic 4e'} Bot`;
/** The project's own Discord server (optional). Only there is a drifted nickname put back. */
const HOME_GUILD_ID = process.env.HOME_GUILD_ID || '';
const REFRESH_MS = 5 * 60 * 1000;
const OPEN_STATUSES = ['reported', 'acknowledged', 'in-progress'];

// ── Firestore via REST (VM metadata token) ──────────────────────────

let gcpToken = { value: '', expiresAt: 0 };
async function metadataToken() {
  if (Date.now() < gcpToken.expiresAt - 60_000) return gcpToken.value;
  const res = await fetch(
    'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
    { headers: { 'Metadata-Flavor': 'Google' } });
  const data = await res.json();
  gcpToken = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
  return gcpToken.value;
}

const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)`;

async function openBugCount() {
  const token = await metadataToken();
  const res = await fetch(`${FS_BASE}/documents:runAggregationQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredAggregationQuery: {
        structuredQuery: {
          from: [{ collectionId: 'issues' }],
          where: {
            fieldFilter: {
              field: { fieldPath: 'status' },
              op: 'IN',
              value: { arrayValue: { values: OPEN_STATUSES.map(s => ({ stringValue: s })) } },
            },
          },
        },
        aggregations: [{ count: {}, alias: 'open' }],
      },
    }),
  });
  const rows = await res.json();
  const count = rows?.[0]?.result?.aggregateFields?.open?.integerValue;
  if (count === undefined) throw new Error(`aggregation shape: ${JSON.stringify(rows).slice(0, 200)}`);
  return Number(count);
}

async function lastRelease() {
  const token = await metadataToken();
  const res = await fetch(`${FS_BASE}/documents/meta/release`, {
    headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const doc = await res.json();
  return {
    version: doc.fields?.version?.stringValue ?? '?',
    releasedOn: doc.fields?.releasedOn?.stringValue ?? '?',
  };
}

// ── Discord side ────────────────────────────────────────────────────

let lastAboutMe = '';

async function patchAboutMe(description) {
  if (description === lastAboutMe) return;
  const res = await fetch('https://discord.com/api/v10/applications/@me', {
    method: 'PATCH',
    headers: { Authorization: `Bot ${TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ description }),
  });
  if (res.ok) lastAboutMe = description;
  else console.error('[bot] About Me patch failed:', res.status, (await res.text()).slice(0, 200));
}

async function ensureName(client) {
  try {
    if (client.user.username !== BOT_NAME) {
      await client.user.setUsername(BOT_NAME);
      console.log('[bot] global username ->', BOT_NAME);
    }
    // 0.8.363: the bot can now be invited to a DM's own server (campaign turn pings). A nickname a server's
    // admins give it there is theirs to choose, so the nickname is put back only in the project's own server
    // (HOME_GUILD_ID, optional) and other servers are never touched or named in the log.
    const home = HOME_GUILD_ID ? client.guilds.cache.get(HOME_GUILD_ID) : null;
    if (home) {
      const me = await home.members.fetchMe();
      if (me.nickname && me.nickname !== BOT_NAME) {
        await me.setNickname(BOT_NAME);
        console.log('[bot] nickname ->', BOT_NAME, 'in the home server');
      }
    }
  } catch (e) {
    // Username changes are tightly rate-limited; drift heals on a later boot.
    console.error('[bot] rename skipped:', e.message);
  }
}

async function refresh(client) {
  try {
    const [bugs, release] = await Promise.all([openBugCount(), lastRelease()]);
    // No emoji — it crowded the member-list line and pushed the release
    // info off-screen (the maintainer).
    const rel = release ? `v${release.version} shipped ${release.releasedOn}` : 'release info pending';
    const bugLine = bugs === 0 ? '0 open bugs' : `${bugs} open bug${bugs === 1 ? '' : 's'}`;
    const state = `${bugLine} · ${rel}`;

    client.user.setPresence({
      status: 'online',
      activities: [{ type: ActivityType.Custom, name: 'status', state: state.slice(0, 128) }],
    });

    await patchAboutMe(
      `${bugs} open Bug Report${bugs === 1 ? '' : 's'}\n` +
      `Last Release: ${release ? `v${release.version} on ${release.releasedOn}` : 'pending'}\n\n` +
      `Bug tracker & release notes for ${SITE_HOST} — report bugs at ${SITE_HOST}/bugs`);

    console.log('[bot] refreshed:', state);
  } catch (e) {
    console.error('[bot] refresh failed (keeping last status):', e.message);
  }
}

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once('clientReady', async () => {
  console.log('[bot] connected as', client.user.tag);
  await ensureName(client);
  await refresh(client);
  setInterval(() => void refresh(client), REFRESH_MS);
});

client.login(TOKEN);
