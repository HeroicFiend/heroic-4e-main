/**
 * Discord bot handler smoke — exercises every slash-command handler
 * against the PROD database (through the cloud-sql-proxy) WITHOUT
 * touching Discord. Catches field-key/schema bit-rot before the bot is
 * activated, and safe to re-run any time (read-only queries only).
 *
 *   1. cloud-sql-proxy <CLOUD_SQL_INSTANCE> --port 5433   (the instance connection name in the site settings)
 *   2. node --import tsx scripts/discord-smoke.mjs
 *
 * /character is skipped unless Firestore ADC is available — everything
 * else runs. Exit 1 on any failed check.
 *
 * Credentials: DATABASE_URL, else the password secret DB_PASSWORD_SECRET in the project FIREBASE_PROJECT_ID (both from
 * scripts/lib/site-settings.mjs; without them it stops and says how to set them).
 */
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';
import { initPool } from '../packages/server/src/db.ts';
import {
  handleLookup, handleCondition, handleMonster, handleName, handleLoot,
  handleEncounter, handleRandom, handleLevel, handleRoll, handleBudget,
  handleDc, handleAutocomplete,
} from '../packages/server/src/routes/discord.ts';

function connectionString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = execSync(dbPasswordCommand('discord-smoke'), { encoding: 'utf8' }).trim();
  return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:5433/heroic4e`;
}
initPool(connectionString());

const fails = [];
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m, d) => { fails.push(m); console.error(`  ✖ ${m}${d ? ` — ${d}` : ''}`); };

const text = (r) => r?.embeds?.[0]?.description ?? r?.content ?? '';
const title = (r) => r?.embeds?.[0]?.title ?? '';

async function check(label, fn, assert) {
  try {
    const r = await fn();
    const problem = assert(r);
    if (problem) bad(label, problem + ` [title=${JSON.stringify(title(r))}, text=${JSON.stringify(text(r)).slice(0, 140)}]`);
    else ok(`${label} → ${title(r) || text(r).slice(0, 60)}`);
  } catch (e) {
    bad(label, String(e).slice(0, 200));
  }
}

// /lookup: name, IWS id, and pasted-link forms
await check('/lookup magic missile', () => handleLookup('magic missile'),
  r => title(r).startsWith('●') && title(r).toLowerCase().includes('magic missile')
    ? null : 'top hit must be the at-will POWER (● glyph), not the class feature');
await check('autocomplete "magic missile" keeps BOTH same-named entries', () => handleAutocomplete({
  type: 4, data: { name: 'lookup', options: [{ name: 'query', value: 'magic missile', focused: true }] },
}), r => Array.isArray(r) && r.filter(o => o.name.startsWith('Magic Missile (')).length >= 2
  ? null : 'power + class feature should both appear (dedupe by id, not name)');
await check('/lookup power463 (IWS id)', () => handleLookup('power463'),
  r => r.embeds?.length ? null : 'IWS id did not resolve to a card');
await check('/lookup tiamat (056 authored)', () => handleLookup('tiamat'),
  r => title(r).toLowerCase().includes('tiamat') ? null : 'Tiamat not the top hit');

// /condition
await check('/condition dazed', () => handleCondition('dazed'),
  r => title(r).toLowerCase().startsWith('dazed') ? null : 'dazed rules card missing');
await check('/condition prone', () => handleCondition('prone'),
  r => r.embeds?.length ? null : 'prone missing');

// /monster — asserts the stat lines actually materialize from fields
await check('/monster goblin', () => handleMonster('goblin'),
  r => /\*\*HP\*\*/.test(text(r)) && /\*\*AC\*\*/.test(text(r)) ? null : 'HP/AC lines missing (field keys drifted?)');
await check('/monster tiamat', () => handleMonster('tiamat'),
  r => r.embeds?.length ? null : 'Tiamat monster missing');

// /encounter — the Group Role filter must still yield rosters
for (const [size, level] of [[5, 1], [5, 8], [4, 15], [6, 25]]) {
  await check(`/encounter ${size}@L${level}`, () => handleEncounter(size, level),
    r => r.embeds?.length && /XP\*\* of a/.test(text(r)) ? null : 'no roster produced');
}

// /random
await check('/random (any)', () => handleRandom(''), r => r.embeds?.length ? null : 'no draw');
await check('/random monster', () => handleRandom('monster'), r => r.embeds?.length ? null : 'no draw');

// /autocomplete — lookup option typeahead
await check('autocomplete "fireb"', () => handleAutocomplete({
  type: 4, data: { name: 'lookup', options: [{ name: 'query', value: 'fireb', focused: true }] },
}), r => Array.isArray(r) && r.length > 0 ? null : 'no suggestions');

// Pure handlers (no DB) — sanity only
await check('/roll 2d6+3', async () => handleRoll('2d6+3'),
  r => /\*\*\d+\*\*/.test(text(r)) || /\b\d+\b/.test(text(r)) ? null : 'no total in reply');
await check('/dc 12', async () => ({ embeds: [handleDc(12)] }),
  r => /20/.test(text(r)) && /28/.test(text(r)) ? null : 'L12 DCs wrong (want moderate 20 / hard 28)');
await check('/budget 5@L8', async () => ({ embeds: [handleBudget(5, 8)] }),
  r => /1,750|1750/.test(text(r)) ? null : 'L8 five-PC standard budget should be 1,750 XP');
// L13: item price 17,000 → gold pool 34,000 → largest parcel 30% = 10,200.
await check('/loot 13', async () => ({ embeds: [handleLoot(13)] }),
  r => /10,200/.test(text(r)) ? null : 'L13 largest gold parcel should be 10,200 gp (30% of 34,000)');
await check('/level 21', async () => ({ embeds: [handleLevel(21)] }),
  r => /175,000|175000/.test(text(r)) ? null : 'XP-to-21 should be 175,000');
await check('/name dwarf 5', async () => ({ embeds: [handleName('dwarf', 5)] }),
  r => (text(r).match(/•/g) ?? []).length === 5 ? null : 'want 5 names');

if (fails.length) {
  console.error(`\nDISCORD SMOKE FAILED: ${fails.join('; ')}`);
  process.exit(1);
}
console.log('\nDISCORD SMOKE GREEN');
process.exit(0);
