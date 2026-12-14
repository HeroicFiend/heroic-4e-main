/**
 * Bucket-token grammar audit (quality-sweep queued item, first run 2026-08-04).
 *
 * Enumerates every condition token that can reach bucketApplies() — the
 * condition part of statadd names shaped "<conds>:attack|:damage" (with or
 * without a "(Source)" suffix) across ALL raw_elements — and classifies each
 * against the recognizer's grammar. bucketApplies fails CLOSED on unknown
 * tokens, so every unknown here is a silently-dead bonus (the Enlarge
 * `At-Will` token and the bare implement-type family were found this way).
 *
 * Exit 1 when a token is neither recognized nor on the documented allowlist,
 * so the battery catches NEW grammar gaps introduced by future data batches.
 *
 * Run: node scripts/audit-bucket-tokens.mjs   (needs npm run db:start)
 */
import pg from 'pg';

const DB = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';

// ── Mirror of bucketApplies' token grammar (packages/shared/src/powerMath.ts).
// Structural forms first; membership sets below are filled from the DB.
const BARE_WEAPON_GROUPS = new Set([
  'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade',
  'mace', 'pick', 'polearm', 'sling', 'spear',
]);
const BARE_IMPLEMENT_TYPES = new Set([
  'orb', 'rod', 'tome', 'totem', 'wand', 'holy symbol', 'ki focus', 'instrument',
]);
const SIMPLE_TOKENS = new Set([
  'weapon', 'implement', 'melee', 'ranged', 'close', 'area',
  'melee basic', 'ranged basic',
  'at-will', 'atwill', 'encounter', 'daily',
  'one-hand', 'one-handed', 'two-hands', 'two-handed',
  'staff', 'fortitude', 'reflex', 'will', 'ac',
  // 2026-08-04 grammar additions (this audit's first run):
  'melee weapon', 'two-weapon', 'two-melee-weapon', 'two-blade',
  'military', 'simple', 'superior',
  'strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma',
]);

// Documented fail-closed-on-purpose tokens. Every entry needs a reason.
const ALLOWLIST = new Map([
  ['resist', "resist-all encoding (Weapon of Defense: 'resist 1 to all damage while holding') — a DEFENSE channel, not a damage-roll bonus; folding would ADD damage. VERIFIED 2026-08-04: the Property-text parser already yields a toggleable resist:all chip for these items (buildPropertyEffects), so wiring the data rule would double-apply. Covered; keep dead here."],
  ['two-melee-offhand', 'off-hand-attack scoping not modeled per-card; folding would overstate main-hand cards (Tempest Technique)'],
  ['two-melee-offhand-close', 'same as two-melee-offhand, close-attack variant'],
  ['two-melee-weapon-close', 'close-attack-while-dual-wielding scoping not modeled per-card'],
  ['two-melee:weapon', 'data typo of two-melee-weapon (colon), single rule — Two-Weapon Threat'],
  ['rampage', 'barbarian rampage trigger — situational, reminder-channel candidate'],
  ['push', 'on-forced-movement trigger — situational (Blue Orb of Dragonkind)'],
  ['constitution', 'ability-scope token (Blood Pact of Cania) — power ability not modeled as a bucket signal'],
  ['ally.melee', 'ally-state scope — no ally model in card math'],
  ['multiclass feat', 'meta-scope (Compensatory Insight) — applies to feat picks, not power cards'],
  ['paragon path', 'meta-scope (Hidden Might) — PP powers not tagged as such in card math'],
  ['[signature spell]', 'CB placeholder token (Archspell) — resolves to a chosen power name only in CB'],
  ['unarmed attack', 'no unarmed wield context yet — monk enhancement flows via ki focus attunement'],
  ['fling kick', 'Arena Weapon Master internal unarmed-style name'],
  ['flying kick', 'Arena Weapon Master internal unarmed-style name'],
  ['fling spin kick', 'Arena Weapon Master internal style name (data typo)'],
  ['flying sping kick', 'Arena Weapon Master internal style name (data typo)'],
]);

function classify(tok, sets) {
  const cond = tok.trim().toLowerCase();
  if (!cond) return 'empty';
  if (/^id_/.test(cond)) return 'id-scoped';
  if (SIMPLE_TOKENS.has(cond)) return 'simple';
  if (cond.endsWith(' group')) return 'group-suffix';
  if (cond.endsWith(' implement')) return 'implement-suffix';
  if (BARE_WEAPON_GROUPS.has(cond)) return 'bare-group';
  if (BARE_IMPLEMENT_TYPES.has(cond)) return 'bare-implement';
  if (sets.classNames.has(cond)) return 'class-name';
  if (sets.keywords.has(cond)) return 'keyword';
  if (sets.properties.has(cond)) return 'property-token'; // heavy thrown, versatile, reach…
  if (sets.entryNames.has(cond)) return 'entry-name'; // exact weapon/power name
  return 'UNKNOWN';
}

const client = new pg.Client({ connectionString: DB });
await client.connect();

// Membership sets bucketApplies resolves at runtime.
const classNames = new Set(
  (await client.query(`SELECT DISTINCT lower(name) AS n FROM raw_elements WHERE element_type IN ('Class','Hybrid Class')`)).rows.map(r => r.n));
const keywords = new Set(
  (await client.query(`SELECT DISTINCT lower(trim(k)) AS k FROM entries, unnest(keywords) AS k`)).rows.map(r => r.k));
// Exact-name tokens match power.name or wield.name/baseName at runtime —
// any element that can BE a power card or a wielded item counts. Internal
// elements included: Flurry of Blows lives there but IS the card name.
const entryNames = new Set(
  (await client.query(`SELECT DISTINCT lower(name) AS n FROM raw_elements WHERE element_type IN ('Power','Weapon','Magic Item','Superior Implement','Internal','Class Feature')`)).rows.map(r => r.n));
// Weapon-property tokens ('heavy thrown', 'versatile', 'reach') match the
// wielded weapon's Properties list.
const properties = new Set(
  (await client.query(`SELECT DISTINCT lower(name) AS n FROM entries WHERE category = 'weapon-property'`)).rows.map(r => r.n));
const sets = { classNames, keywords, entryNames, properties };

// Every statadd name in every rules blob.
const { rows } = await client.query(`SELECT name, element_type, rules FROM raw_elements WHERE rules IS NOT NULL`);
await client.end();

const BUCKET_RE = /^(.+):(attack|damage)(\(.+\))?$/i;
const tokens = new Map(); // token → { count, verdict, sources:Set }
let bucketRules = 0;

const walk = (nodes, owner) => {
  for (const n of nodes ?? []) {
    if (n.tag === 'statadd') {
      const name = (n.attrs?.name ?? '').trim();
      const m = name.match(BUCKET_RE);
      // Ignore fold shapes ("damage rolls(...)"/":damage") — no condition part.
      if (m && !/^(attack|damage) rolls$/i.test(m[1])) {
        bucketRules++;
        for (const tok of m[1].split(',')) {
          const key = tok.trim().toLowerCase();
          if (!key) continue;
          if (!tokens.has(key)) tokens.set(key, { count: 0, verdict: classify(key, sets), sources: new Set() });
          const t = tokens.get(key);
          t.count++;
          if (t.sources.size < 4) t.sources.add(`${owner.name} [${owner.element_type}]`);
        }
      }
    }
    walk(n.children, owner);
  }
};
for (const row of rows) walk(row.rules, row);

const byVerdict = new Map();
for (const [tok, t] of tokens) {
  if (!byVerdict.has(t.verdict)) byVerdict.set(t.verdict, []);
  byVerdict.get(t.verdict).push([tok, t]);
}

console.log(`[bucket-tokens] ${bucketRules} bucket-shaped statadd rules, ${tokens.size} distinct tokens`);
for (const [verdict, list] of [...byVerdict.entries()].sort()) {
  const total = list.reduce((s, [, t]) => s + t.count, 0);
  console.log(`  ${verdict}: ${list.length} tokens / ${total} rules`);
}

const unknowns = (byVerdict.get('UNKNOWN') ?? []).filter(([tok]) => !ALLOWLIST.has(tok));
if (unknowns.length) {
  console.log('\n[bucket-tokens] FAIL-CLOSED UNKNOWN TOKENS (each = silently dead bonuses):');
  for (const [tok, t] of unknowns.sort((a, b) => b[1].count - a[1].count)) {
    console.log(`  "${tok}" × ${t.count} — e.g. ${[...t.sources].join('; ')}`);
  }
  process.exit(1);
}
const allowed = (byVerdict.get('UNKNOWN') ?? []).filter(([tok]) => ALLOWLIST.has(tok));
for (const [tok, t] of allowed) {
  console.log(`  allowlisted "${tok}" × ${t.count} — ${ALLOWLIST.get(tok)}`);
}
console.log('[bucket-tokens] PASS — every token recognized or documented');
