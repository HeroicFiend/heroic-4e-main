/**
 * Feat-rule coverage inventory — the systemic answer to "feat X isn't
 * counted in my powers" reports (a user's level-30 sweep found six at
 * once). Classifies every feat rule node in prod by whether the engine can
 * interpret it, so silent drops become a countable, reviewable list
 * instead of one-at-a-time Discord reports.
 *
 *   node scripts/feat-coverage.mjs           # summary
 *   node scripts/feat-coverage.mjs --list    # + the unhandled bucket names
 *
 * Read-only (uses query-prod's connection). Requires cloud-sql-proxy; the password secret and project come from the
 * site settings (DB_PASSWORD_SECRET, FIREBASE_PROJECT_ID; scripts/lib/site-settings.mjs) unless DATABASE_URL is set.
 */
import { execSync } from 'node:child_process';
import { dbPasswordCommand } from './lib/site-settings.mjs';
import pg from 'pg';

const LIST = process.argv.includes('--list');

function connString() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const pw = execSync(dbPasswordCommand('feat-coverage'), { encoding: 'utf8' }).trim();
  return `postgresql://heroic4e_app:${encodeURIComponent(pw)}@127.0.0.1:5433/heroic4e`;
}

// Mirrors bucketApplies (shared/powerMath.ts) — keep in sync.
const BUCKET_TOKEN = /^(weapon|implement|melee|ranged|close|area|.* group|.* implement|id_.*|[a-z]+)$/;
const KNOWN_KEYWORDS = new Set(['fire', 'cold', 'lightning', 'thunder', 'acid', 'poison', 'necrotic', 'radiant', 'psychic', 'force', 'arcane', 'divine', 'martial', 'primal', 'psionic', 'shadow', 'fear', 'charm', 'illusion', 'sleep', 'healing', 'polymorph', 'teleportation', 'zone', 'conjuration', 'stance', 'rattling', 'invigorating', 'rage', 'evocation', 'enchantment', 'necromancy', 'nethermancy', 'summoning', 'augmentable', 'beast', 'beast form', 'spirit', 'elemental', 'cosmic', 'wild', 'storm']);

const client = new pg.Client({ connectionString: connString() });
await client.connect();
const { rows } = await client.query(
  `SELECT name, rules FROM raw_elements WHERE element_type = 'Feat' AND rules::text <> '[]'`,
);
await client.end();

const stats = {
  feats: rows.length,
  nodes: 0,
  plainStatadds: 0,          // named stat, numeric — engine folds or displays
  bucketStatadds: 0,         // ":attack"/":damage" buckets
  bucketRecognized: 0,
  bucketUnknownToken: 0,
  conditionalBuckets: 0,     // condition text → reminder line on cards
  textstrings: 0,
  grants: 0, selects: 0, replaces: 0, modifies: 0, drops: 0, suggests: 0,
  replacesMulticlass: 0,
  otherTags: 0,
};
const unknownTokens = new Map();

for (const r of rows) {
  for (const node of r.rules) {
    stats.nodes++;
    const tag = node.tag;
    if (tag === 'grant') { stats.grants++; continue; }
    if (tag === 'select') { stats.selects++; continue; }
    if (tag === 'replace') { stats.replaces++; if (node.attrs?.multiclass) stats.replacesMulticlass++; continue; }
    if (tag === 'modify') { stats.modifies++; continue; }
    if (tag === 'drop') { stats.drops++; continue; }
    if (tag === 'suggest') { stats.suggests++; continue; }
    if (tag === 'textstring') { stats.textstrings++; continue; }
    if (tag !== 'statadd') { stats.otherTags++; continue; }

    const name = String(node.attrs?.name ?? '');
    const m = name.toLowerCase().match(/:(attack|damage)$/);
    if (!m) { stats.plainStatadds++; continue; }
    stats.bucketStatadds++;
    if (node.attrs?.condition) stats.conditionalBuckets++;
    const tokens = name.slice(0, name.length - (m[1].length + 1)).split(',').map(s => s.trim().toLowerCase());
    const STRUCTURAL = ['weapon', 'implement', 'melee', 'ranged', 'close', 'area',
      'melee basic', 'ranged basic', 'at-will', 'atwill', 'encounter', 'daily',
      'one-hand', 'one-handed', 'two-hands', 'two-handed',
      // Bare group tokens (bucketApplies BARE_WEAPON_GROUPS, 2026-07-31)
      'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade',
      'mace', 'pick', 'polearm', 'sling', 'spear'];
    const allKnown = tokens.every(t =>
      STRUCTURAL.includes(t)
      || t.endsWith(' group') || t.endsWith(' implement')
      || t.startsWith('id_')
      || KNOWN_KEYWORDS.has(t));
    if (allKnown) stats.bucketRecognized++;
    else {
      stats.bucketUnknownToken++;
      for (const t of tokens) {
        if (!KNOWN_KEYWORDS.has(t) && !t.startsWith('id_') && !t.endsWith(' group') && !t.endsWith(' implement')
          && !['weapon', 'implement', 'melee', 'ranged', 'close', 'area'].includes(t)) {
          unknownTokens.set(t, (unknownTokens.get(t) ?? 0) + 1);
        }
      }
      if (LIST) console.log(`  unhandled bucket: ${name}  (${r.name})`);
    }
  }
}

console.log(JSON.stringify(stats, null, 2));
if (unknownTokens.size) {
  console.log('\nUnknown bucket tokens by frequency:');
  for (const [t, n] of [...unknownTokens.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25)) {
    console.log(`  ${String(n).padStart(4)}  ${t}`);
  }
}
