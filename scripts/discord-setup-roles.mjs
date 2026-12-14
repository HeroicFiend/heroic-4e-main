/**
 * Create Discord roles for every contributor badge and write the role map
 * that grant-badge.mjs syncs against. Idempotent: existing roles (matched
 * by exact name) are reused, missing ones are created with the badge's
 * color, and scripts/discord-role-map.json is (re)written either way.
 *
 * Usage (PowerShell):
 *   $env:DISCORD_BOT_TOKEN = "<bot token>"
 *   node scripts/discord-setup-roles.mjs [guildId] [--only id1,id2]
 *
 * guildId is optional when the bot is in exactly one server. Roles are
 * created un-hoisted (no member-list grouping) with no permissions —
 * purely cosmetic name-color pills. New roles land BELOW the bot's own
 * role, so assignment hierarchy works without manual reordering.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const API = 'https://discord.com/api/v10';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const token = process.env.DISCORD_BOT_TOKEN;
if (!token) { console.error('Set DISCORD_BOT_TOKEN first ($env:DISCORD_BOT_TOKEN = "...")'); process.exit(1); }

const rawArgs = process.argv.slice(2);
const onlyIdx = rawArgs.indexOf('--only');
const only = onlyIdx >= 0 ? (rawArgs[onlyIdx + 1] ?? '').split(',').filter(Boolean) : null;
let guildId = rawArgs.find(a => /^\d{10,}$/.test(a)) ?? null;

async function discord(path, init = {}) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json', ...init.headers },
  });
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path} -> HTTP ${res.status}: ${await res.text()}`);
  return res.json();
}

// Parse the badge registry (id + label + color per entry).
const src = readFileSync(join(ROOT, 'packages/client/src/data/badges.ts'), 'utf8');
const entryRe = /id: '([a-z0-9-]+)',\r?\n\s*label: '([^']+)',\r?\n\s*emoji: '[^']*',\r?\n\s*color: '#([0-9a-fA-F]{6})'/g;
let badges = [...src.matchAll(entryRe)].map(m => ({ id: m[1], label: m[2], color: parseInt(m[3], 16) }));
if (badges.length === 0) { console.error('Could not parse badges.ts'); process.exit(1); }
if (only) {
  const unknown = only.filter(id => !badges.some(b => b.id === id));
  if (unknown.length) { console.error('Unknown ids in --only:', unknown.join(', ')); process.exit(1); }
  badges = badges.filter(b => only.includes(b.id));
}

if (!guildId) {
  const guilds = await discord('/users/@me/guilds');
  if (guilds.length === 1) {
    guildId = guilds[0].id;
    console.log(`Bot is in exactly one server: ${guilds[0].name} (${guildId})`);
  } else {
    console.error(guilds.length === 0
      ? 'Bot is in no servers — invite it first (bot scope + Manage Roles).'
      : `Bot is in ${guilds.length} servers — pass the guild id:\n` + guilds.map(g => `  ${g.id}  ${g.name}`).join('\n'));
    process.exit(1);
  }
}

const existing = await discord(`/guilds/${guildId}/roles`);
const byName = new Map(existing.map(r => [r.name, r]));

const mapPath = join(ROOT, 'scripts/discord-role-map.json');
let roleMap = { guildId, roles: {} };
try {
  const prev = JSON.parse(readFileSync(mapPath, 'utf8'));
  if (prev.guildId === guildId && prev.roles) roleMap.roles = prev.roles;
} catch { /* fresh map */ }

for (const b of badges) {
  const found = byName.get(b.label);
  if (found) {
    roleMap.roles[b.id] = found.id;
    if (found.color !== b.color) {
      await discord(`/guilds/${guildId}/roles/${found.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ color: b.color }),
      });
      console.log(`exists  ${b.label} -> ${found.id} (color re-synced)`);
      await new Promise(r => setTimeout(r, 300));
    } else {
      console.log(`exists  ${b.label} -> ${found.id}`);
    }
  } else {
    const role = await discord(`/guilds/${guildId}/roles`, {
      method: 'POST',
      body: JSON.stringify({ name: b.label, color: b.color, hoist: false, mentionable: false, permissions: '0' }),
    });
    roleMap.roles[b.id] = role.id;
    console.log(`created ${b.label} -> ${role.id}`);
    await new Promise(r => setTimeout(r, 300)); // stay friendly with rate limits
  }
}

writeFileSync(mapPath, JSON.stringify(roleMap, null, 2) + '\n');
console.log(`\nWrote ${mapPath} (${Object.keys(roleMap.roles).length} mappings).`);
console.log('grant-badge.mjs will now sync roles automatically for linked users.');
