#!/usr/bin/env node
/**
 * Monster kit-compiler coverage audit.
 *
 *   node scripts/audit-kit-coverage.mjs [--level-min N] [--level-max M]
 *                                       [--limit N] [--json out.json]
 *                                       [--curation out.md] [--parallel]
 *                                       [--base <address>]  (default: SITE_ORIGIN from
 *                                        scripts/lib/site-settings.mjs, else the local API, said in one line)
 *
 * Pulls monsters from the live compendium API, runs each one through the
 * SAME pipeline the VTT and the encounter engine use
 * (`parseCompendiumMonster` → `compileMonster`), and prints how much of
 * the corpus the kit compiler actually automates:
 *
 *   • a coverage histogram (100% / >=80% / >=50% / <50%)
 *   • the top 30 `notAutomated` clause patterns by frequency, with
 *     numbers normalised to N and proper nouns to X so "pushes the target
 *     3 squares" and "pushes the target 5 squares" count as one shape
 *   • the 20 monsters with the most unautomated clauses
 *   • a headline (LAST line): units automated X / Y, fully automated N / M
 *
 * The API's /api/search needs a real query (empty `q` is a 400), so the
 * script sweeps a list of seed words that appear in every statblock's own
 * type line ("natural humanoid", "magical beast", …) and de-duplicates by
 * entry id.
 *
 * Politeness: requests go out ONE AT A TIME with a >=270 ms gap (<=230
 * req/min) unless `--parallel` is passed, retry once on 429/5xx after
 * 3 s, and every fetched payload is cached under data/cache/monster-audit/
 * so re-runs cost nothing.
 */

import './lib/ensure-tsx.mjs';
import { compendiumApiBase } from './lib/site-settings.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = join(ROOT, 'data', 'cache', 'monster-audit');

const BASE = compendiumApiBase({ flagValue: flag('--base', null), label: 'audit-kit-coverage' });
const LEVEL_MIN = parseInt(flag('--level-min', '1'), 10);
const LEVEL_MAX = parseInt(flag('--level-max', '5'), 10);
const LIMIT = parseInt(flag('--limit', '150'), 10);
const JSON_OUT = flag('--json', null);
const CURATION_OUT = flag('--curation', null);
/** Serial is the default; --parallel opts back into the old 8-way fan-out. */
const SERIAL = !has('--parallel');
const GAP_MS = 270;

/** Seed words: the origin/type vocabulary every 4e statblock's type line
 *  uses, so the union covers essentially the whole monster corpus. */
const SEEDS = [
  'natural', 'aberrant', 'elemental', 'fey', 'immortal', 'shadow',
  'humanoid', 'beast', 'animate', 'magical', 'undead', 'dragon',
  'giant', 'construct', 'ooze', 'plant', 'vermin',
];

// ── cache + polite fetch ────────────────────────────────────────────────

mkdirSync(CACHE_DIR, { recursive: true });
const cachePath = (key) => join(CACHE_DIR, `${key.replace(/[^A-Za-z0-9._-]/g, '_')}.json`);
const readCache = (key) => {
  const p = cachePath(key);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
};
const writeCache = (key, value) => {
  try { writeFileSync(cachePath(key), JSON.stringify(value)); } catch { /* cache is best-effort */ }
};

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let lastRequestAt = 0;
let networkErrors = 0;

/** One request at a time, >=270 ms apart, one retry on 429/5xx after 3 s. */
async function getJson(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (SERIAL) {
      const wait = GAP_MS - (Date.now() - lastRequestAt);
      if (wait > 0) await sleep(wait);
      lastRequestAt = Date.now();
    }
    let res;
    try {
      res = await fetch(url);
    } catch (err) {
      if (attempt === 0) { await sleep(3000); continue; }
      networkErrors += 1;
      throw err;
    }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt === 0) { await sleep(3000); continue; }
    throw new Error(`${res.status} ${res.statusText} for ${url}`);
  }
  throw new Error(`unreachable: ${url}`);
}

/** Cached GET: the compendium corpus is stable enough for an audit. */
async function getCached(key, url) {
  const hit = readCache(key);
  if (hit) return hit;
  const data = await getJson(url);
  writeCache(key, data);
  return data;
}

/** Search the compendium until `limit` distinct monster entries are found. */
async function collectEntryIds(limit) {
  const seen = new Map();
  for (const seed of SEEDS) {
    if (seen.size >= limit) break;
    const url = `${BASE}/api/search?q=${encodeURIComponent(seed)}&category=monster`
      + `&level_min=${LEVEL_MIN}&level_max=${LEVEL_MAX}&limit=200&mode=full`;
    let data;
    try {
      data = await getCached(`search-${seed}-L${LEVEL_MIN}-${LEVEL_MAX}`, url);
    } catch (err) {
      console.error(`[audit] seed "${seed}" failed: ${err.message}`);
      continue;
    }
    for (const item of data.items ?? []) {
      const e = item.entry ?? item;
      if (!e?.id || e.category !== 'monster' || seen.has(e.id)) continue;
      seen.set(e.id, e);
      if (seen.size >= limit) break;
    }
  }
  return [...seen.values()];
}

/** Fetch entry details (cached; serial by default). */
async function fetchDetails(entries, concurrency = 8) {
  const out = [];
  const pull = async (hit) => {
    try {
      const detail = await getCached(`entry-${hit.id}`, `${BASE}/api/entries/${hit.id}`);
      if (detail?.entry) {
        out.push({ ...detail.entry, sourceBook: detail.entry.sourceBook ?? hit.sourceBook ?? null });
      }
    } catch { /* skip unreadable entries */ }
  };
  if (SERIAL) {
    let done = 0;
    for (const hit of entries) {
      await pull(hit);
      if (++done % 50 === 0) console.log(`[audit]   … ${done}/${entries.length}`);
    }
    return out;
  }
  let i = 0;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (i < entries.length) await pull(entries[i++]);
  }));
  return out;
}

/** "pushes the target 3 squares" → "pushes the target N squares". */
function normalisePattern(text, monsterName) {
  let s = String(text).toLowerCase();
  if (monsterName) {
    for (const word of monsterName.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
      s = s.replaceAll(word, 'x');
    }
  }
  return s
    .replace(/\b\d+d\d+(\s*[+-]\s*\d+)?\b/g, 'NdN')
    .replace(/[+-]?\d+/g, 'N')
    .replace(/\b(?:the|a|an)\s+x\b/g, 'x')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

const bar = (n, max, width = 34) => '█'.repeat(Math.round((n / Math.max(1, max)) * width));
const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '\\|').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

async function main() {
  const { parseCompendiumMonster } = await import('../packages/client/src/utils/compendiumMonster.ts');
  const { compileMonster } = await import('../packages/shared/src/combat/compileMonster.ts');

  console.log(`[audit] levels ${LEVEL_MIN}-${LEVEL_MAX}, up to ${LIMIT} monsters from ${BASE}`
    + `${SERIAL ? ' (serial, cached)' : ' (parallel)'}`);
  const hits = await collectEntryIds(LIMIT);
  console.log(`[audit] found ${hits.length} monster entries; fetching statblocks…`);
  const entries = await fetchDetails(hits);
  console.log(`[audit] fetched ${entries.length}${networkErrors ? ` (${networkErrors} network errors)` : ''}`);

  const rows = [];
  const patterns = new Map();
  const blanks = [];
  let parseFailures = 0;

  for (const entry of entries) {
    let monster = null;
    try {
      monster = parseCompendiumMonster(entry);
    } catch (err) {
      console.error(`[audit] parse threw for ${entry.name}: ${err.message}`);
    }
    if (!monster) { parseFailures += 1; continue; }
    let compiled;
    try {
      compiled = compileMonster(monster);
    } catch (err) {
      console.error(`[audit] compile threw for ${monster.name}: ${err.message}`);
      parseFailures += 1;
      continue;
    }
    const { coverage } = compiled;
    rows.push({
      name: monster.name,
      level: monster.level,
      groupRole: monster.groupRole,
      role: monster.role,
      sourceBook: entry.sourceBook ?? 'Unknown',
      total: coverage.total,
      automated: coverage.automated,
      score: coverage.score,
      misses: coverage.misses,
      blanks: (coverage.blanks ?? []).length,
      powers: compiled.powers.length,
    });
    for (const miss of coverage.misses) {
      const key = `${miss.where}: ${normalisePattern(miss.text, monster.name)}`;
      const cur = patterns.get(key) ?? { count: 0, example: miss.text, where: miss.where, monsters: new Set() };
      cur.count += 1;
      cur.monsters.add(monster.name);
      patterns.set(key, cur);
    }
    for (const b of coverage.blanks ?? []) {
      blanks.push({
        monster: monster.name, level: monster.level, role: monster.role ?? '',
        groupRole: monster.groupRole, sourceBook: entry.sourceBook ?? 'Unknown',
        power: b.power, field: b.field, applied: b.applied, text: b.text,
      });
    }
  }

  // ── report ───────────────────────────────────────────────────────────
  const buckets = { perfect: 0, high: 0, mid: 0, low: 0 };
  for (const r of rows) {
    if (r.score >= 1) buckets.perfect += 1;
    else if (r.score >= 0.8) buckets.high += 1;
    else if (r.score >= 0.5) buckets.mid += 1;
    else buckets.low += 1;
  }
  const totalUnits = rows.reduce((s, r) => s + r.total, 0);
  const totalAuto = rows.reduce((s, r) => s + r.automated, 0);
  const totalMisses = rows.reduce((s, r) => s + r.misses.length, 0);
  const totalBlanks = rows.reduce((s, r) => s + r.blanks, 0);

  console.log('');
  console.log('══ kit coverage ═══════════════════════════════════════════════');
  console.log(`monsters compiled : ${rows.length}${parseFailures ? ` (${parseFailures} unparseable)` : ''}`);
  console.log(`powers + traits   : ${totalUnits}  (${totalAuto} fully automated, ${(100 * totalAuto / Math.max(1, totalUnits)).toFixed(1)}%)`);
  console.log(`unautomated clauses: ${totalMisses}`);
  console.log(`blank data fields  : ${totalBlanks} (documented default applied — see --curation)`);
  console.log('');
  const max = Math.max(...Object.values(buckets), 1);
  for (const [label, n] of [
    ['100%     ', buckets.perfect], ['>= 80%   ', buckets.high],
    ['>= 50%   ', buckets.mid], ['<  50%   ', buckets.low],
  ]) {
    console.log(`${label} ${String(n).padStart(4)}  ${bar(n, max)}`);
  }

  console.log('');
  console.log('══ top 30 unautomated clause patterns ═════════════════════════');
  const top = [...patterns.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 30);
  for (const [key, info] of top) {
    console.log(`${String(info.count).padStart(4)}×  ${key}`);
  }

  console.log('');
  console.log('══ top 20 monsters by miss count ══════════════════════════════');
  const worst = [...rows].sort((a, b) => b.misses.length - a.misses.length || a.score - b.score).slice(0, 20);
  for (const r of worst) {
    console.log(`${String(r.misses.length).padStart(3)} misses  ${(100 * r.score).toFixed(0).padStart(3)}%  L${String(r.level).padStart(2)} ${r.groupRole.padEnd(8)} ${r.name}`);
  }

  if (JSON_OUT) {
    mkdirSync(dirname(JSON_OUT), { recursive: true });
    writeFileSync(JSON_OUT, JSON.stringify({
      base: BASE, levelMin: LEVEL_MIN, levelMax: LEVEL_MAX, limit: LIMIT,
      generatedAt: new Date().toISOString(),
      summary: { monsters: rows.length, units: totalUnits, automated: totalAuto, misses: totalMisses, blanks: totalBlanks, buckets },
      patterns: top.map(([key, info]) => ({
        pattern: key, count: info.count, where: info.where,
        example: info.example, monsters: [...info.monsters].slice(0, 8),
      })),
      monsters: rows.map(r => ({ ...r, misses: r.misses })),
    }, null, 2));
    console.log(`\n[audit] wrote ${JSON_OUT}`);
  }

  if (CURATION_OUT) {
    writeCuration(CURATION_OUT, blanks, rows.length);
    console.log(`[audit] wrote ${CURATION_OUT} (${blanks.length} blank fields)`);
  }

  // Headline LAST so a piped tail still shows the number that matters.
  console.log('');
  console.log(`══ units automated ${totalAuto} / ${totalUnits} (${(100 * totalAuto / Math.max(1, totalUnits)).toFixed(1)}%)`
    + ` · fully automated ${buckets.perfect} / ${rows.length} (${(100 * buckets.perfect / Math.max(1, rows.length)).toFixed(1)}%)`);
}

/** Blank Target/Range/Trigger fields, grouped by source book — a data
 *  curation worklist, not a grammar problem. */
function writeCuration(path, blanks, sampleSize) {
  const byField = {};
  for (const b of blanks) byField[b.field] = (byField[b.field] ?? 0) + 1;
  const books = new Map();
  for (const b of blanks) {
    if (!books.has(b.sourceBook)) books.set(b.sourceBook, []);
    books.get(b.sourceBook).push(b);
  }
  const ordered = [...books.entries()].sort((a, b) => b[1].length - a[1].length);

  const out = [];
  out.push('# Monster curation — blank Target / Range / Trigger fields');
  out.push('');
  out.push(`Generated ${new Date().toISOString().slice(0, 10)} by \`scripts/audit-kit-coverage.mjs --curation\`.`);
  out.push('');
  out.push(`Sample: **${sampleSize} monsters** (levels ${LEVEL_MIN}–${LEVEL_MAX}). `
    + `**${blanks.length} blank fields** the kit compiler needed and filled with a documented default.`);
  out.push('');
  out.push('| blank field | count |');
  out.push('| --- | ---: |');
  for (const [f, n] of Object.entries(byField).sort((a, b) => b[1] - a[1])) out.push(`| ${f} | ${n} |`);
  out.push('');
  out.push('Fixing a row means editing the compendium entry so the statblock carries the field; '
    + 'the "default applied" column is what the engine assumes until then.');
  out.push('');
  for (const [book, rowsOfBook] of ordered) {
    out.push(`## ${book} (${rowsOfBook.length})`);
    out.push('');
    out.push('| monster | lvl | role | power | blank | default applied | raw text |');
    out.push('| --- | ---: | --- | --- | --- | --- | --- |');
    for (const b of rowsOfBook.sort((x, y) => x.monster.localeCompare(y.monster) || x.power.localeCompare(y.power))) {
      out.push(`| ${clip(b.monster, 40)} | ${b.level} | ${clip(`${b.role} ${b.groupRole}`, 22)}`
        + ` | ${clip(b.power, 34)} | ${b.field} | ${clip(b.applied, 46)} | ${clip(b.text, 120)} |`);
    }
    out.push('');
  }
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, out.join('\n'));
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
