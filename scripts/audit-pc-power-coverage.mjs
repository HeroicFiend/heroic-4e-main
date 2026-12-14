#!/usr/bin/env node
/**
 * PC power-compiler coverage audit (Session E).
 *
 *   node scripts/audit-pc-power-coverage.mjs
 *     [--base <address>]   (default: SITE_ORIGIN from scripts/lib/site-settings.mjs, else the local API, said in one line)
 *     [--classes cleric,fighter,paladin,ranger,rogue,warlock,warlord,wizard]
 *     [--level-min 1] [--level-max 10] [--limit 2000]
 *     [--json out.json] [--sample N] [--via list|search] [--offline]
 *
 * Pulls every PC power for the listed classes/levels from the live
 * compendium API, builds the SAME `PcPowerInput` the sheet builds
 * (`usePowerUsage.buildVttPower` → `heroSetup`), runs it through
 * `compilePcPower`, and reports how much of the corpus the grammar
 * actually automates:
 *
 *   • per class and overall: powers, fully automated (0 notes), ≤1 note,
 *     mean notes/power, total notes
 *   • the top 40 `notAutomated` patterns (digits → N, power names → X)
 *   • the 25 worst powers
 *
 * Collection: `--via list` (default) walks `GET /api/entries` with the
 * `className` facet and a cursor — exhaustive and exactly reproducible
 * (1,497 powers for the eight PHB1 classes at levels 1–10). `--via search`
 * uses the seed-word sweep over `GET /api/search` (needs a non-empty `q`,
 * so it can only approximate the corpus); it is kept as a fallback for
 * deployments where the list route is unavailable.
 *
 * Every fetched entry is cached under `data/cache/pc-power-audit/<id>.json`
 * so re-runs are free (and `--offline` runs entirely from that cache).
 * Requests are SERIALIZED with a ≥270 ms gap (≤ 230/min).
 */

import './lib/ensure-tsx.mjs';
import { compendiumApiBase } from './lib/site-settings.mjs';
import { writeFileSync, readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const CACHE_DIR = join(ROOT, 'data', 'cache', 'pc-power-audit');

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const has = (name) => args.includes(name);

const BASE = compendiumApiBase({ flagValue: flag('--base', null), label: 'audit-pc-power-coverage' });
const CLASSES = flag('--classes', 'cleric,fighter,paladin,ranger,rogue,warlock,warlord,wizard')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const LEVEL_MIN = parseInt(flag('--level-min', '1'), 10);
const LEVEL_MAX = parseInt(flag('--level-max', '10'), 10);
const LIMIT = parseInt(flag('--limit', '2000'), 10);
const JSON_OUT = flag('--json', null);
const SAMPLE = flag('--sample', null) ? parseInt(flag('--sample'), 10) : null;
const VIA = flag('--via', 'list');
const OFFLINE = has('--offline');

/** ≥ 270 ms between requests (≤ 230/min against the API's 300/min cap).
 *  A 429 widens the gap for the rest of the run — the cap is shared with
 *  whatever else is talking to prod from this IP. */
let GAP_MS = parseInt(flag('--gap', '280'), 10);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

/** Seed words that appear in power text — the `--via search` sweep. */
const SEEDS = [
  'attack', 'target', 'damage', 'hit', 'effect', 'you', 'ally', 'enemy',
  'weapon', 'implement', 'burst', 'blast', 'melee', 'ranged', 'square',
  'turn', 'save', 'shift', 'push', 'slide', 'bloodied', 'healing', 'surge',
];

let lastAt = 0;
let requests = 0;
let networkDown = false;

/** One request at a time, ≥ GAP_MS apart, retrying 429/5xx with the
 *  server's own Retry-After (the API answers 300/min per IP). */
async function getJson(url, attempts = 4) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const wait = GAP_MS - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    requests += 1;
    let res;
    try {
      res = await fetch(url);
    } catch (err) {
      if (attempt + 1 < attempts) { await sleep(3000); continue; }
      throw err;
    }
    if (res.ok) return res.json();
    if (res.status === 429 || res.status >= 500) {
      if (res.status === 429 && GAP_MS < 900) GAP_MS += 60;
      if (attempt + 1 < attempts) {
        const ra = parseInt(res.headers.get('retry-after') ?? '', 10);
        await sleep(Math.max(Number.isFinite(ra) ? ra * 1000 : 0, 3000 * (attempt + 1)));
        continue;
      }
    }
    throw new Error(`${res.status} ${res.statusText} for ${url}`);
  }
  throw new Error(`unreachable: ${url}`);
}

const titleCase = (s) => s.replace(/\b[a-z]/g, c => c.toUpperCase());

/** Exhaustive list walk: GET /api/entries per class, cursor-paged. */
async function collectViaList() {
  const out = new Map();
  for (const cls of CLASSES) {
    if (out.size >= LIMIT) break;
    let cursor = null;
    for (;;) {
      const url = `${BASE}/api/entries?category=power&className=${encodeURIComponent(titleCase(cls))}`
        + `&level_min=${LEVEL_MIN}&level_max=${LEVEL_MAX}&limit=200&sort=level`
        + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');
      const data = await getJson(url);
      for (const e of data.items ?? []) {
        if (!e?.id || out.has(e.id)) continue;
        out.set(e.id, e);
        if (out.size >= LIMIT) break;
      }
      cursor = data.cursor ?? null;
      if (!cursor || out.size >= LIMIT || (data.items ?? []).length === 0) break;
    }
    console.log(`[audit] ${cls}: ${out.size} entries so far`);
  }
  return [...out.values()];
}

/** Seed-word sweep over /api/search (fallback collector). */
async function collectViaSearch() {
  const out = new Map();
  const wanted = new Set(CLASSES);
  const include = encodeURIComponent(JSON.stringify({ className: CLASSES.map(titleCase) }));
  for (const seed of SEEDS) {
    if (out.size >= LIMIT) break;
    const url = `${BASE}/api/search?q=${encodeURIComponent(seed)}&category=power`
      + `&level_min=${LEVEL_MIN}&level_max=${LEVEL_MAX}&limit=200&mode=full&include=${include}`;
    let data;
    try { data = await getJson(url); } catch (err) {
      console.error(`[audit] seed "${seed}" failed: ${err.message}`);
      continue;
    }
    for (const item of data.items ?? []) {
      const e = item.entry ?? item;
      if (!e?.id || e.category !== 'power' || out.has(e.id)) continue;
      if (!wanted.has(String(e.className ?? '').toLowerCase())) continue;
      out.set(e.id, e);
      if (out.size >= LIMIT) break;
    }
    console.log(`[audit] seed "${seed}": ${out.size} entries so far`);
  }
  return [...out.values()];
}

function cachePath(id) { return join(CACHE_DIR, `${id}.json`); }

function readCache(id) {
  const p = cachePath(id);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}

/** Entry detail, cache-first. Returns null when unreachable. */
async function fetchEntry(id) {
  const cached = readCache(id);
  if (cached) return cached;
  if (OFFLINE || networkDown) return null;
  try {
    const data = await getJson(`${BASE}/api/entries/${id}`);
    const entry = data?.entry ?? data;
    if (!entry?.id) return null;
    writeFileSync(cachePath(id), JSON.stringify(entry, null, 1));
    return entry;
  } catch (err) {
    console.error(`[audit] detail ${id} failed: ${err.message}`);
    if (/fetch failed|ENOTFOUND|EAI_AGAIN|ECONNREFUSED/i.test(err.message)) networkDown = true;
    return null;
  }
}

/** Every cached entry (offline mode / network fallback). */
function cachedEntries() {
  if (!existsSync(CACHE_DIR)) return [];
  const out = [];
  for (const f of readdirSync(CACHE_DIR)) {
    if (!f.endsWith('.json') || f === 'before.json' || f === 'after.json') continue;
    try { out.push(JSON.parse(readFileSync(join(CACHE_DIR, f), 'utf8'))); } catch { /* skip */ }
  }
  return out;
}

/**
 * The compendium nests a multi-attack power's stages by INDENTING the field
 * key: `"Hit"` is the primary's, `" Hit"` the secondary's, `"  Hit"` the
 * tertiary's — likewise `" Secondary Attack"`, `" Secondary Target"`,
 * `" Tertiary Attack"`. Read both the indented and the bare spelling.
 */
const pick = (fields, ...names) => {
  for (const n of names) {
    if (typeof fields[n] === 'string' && fields[n].trim()) return fields[n];
  }
  return null;
};

/** The sheet's mapping (usePowerUsage.buildVttPower + heroSetup). */
function toPcPowerInput(entry) {
  const fields = entry.fields ?? {};
  const attackLine = fields['Attack'] ?? fields['Primary Attack'] ?? null;
  const defMatch = attackLine ? /\bvs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(attackLine) : null;
  return {
    id: entry.id,
    name: entry.name,
    usage: entry.powerUsage ?? fields['_Usage'] ?? fields['Power Usage'] ?? null,
    usageRaw: fields['_Usage'] ?? fields['Power Usage'] ?? entry.powerUsage ?? null,
    actionType: entry.actionType ?? fields['Action Type'] ?? null,
    attackType: entry.attackType ?? fields['Attack Type'] ?? null,
    rangeLine: entry.attackTypeDetail ?? fields['_AttackTypeDetail'] ?? entry.attackType ?? null,
    keywords: entry.keywords ?? (fields['Keywords'] ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className: entry.className ?? fields['Class'] ?? null,
    level: entry.level ?? null,
    target: pick(fields, 'Target', 'Targets', 'Primary Target'),
    attackLine,
    hitLine: pick(fields, 'Hit'),
    missLine: pick(fields, 'Miss'),
    effectLine: pick(fields, 'Effect'),
    triggerLine: pick(fields, 'Trigger'),
    specialLine: pick(fields, 'Special'),
    requirementLine: pick(fields, 'Requirement', 'Requirements'),
    // The sustain ACTION lives in the field NAME, so pass "Sustain Minor:
    // <text>" the way the power card prints it.
    sustainLine: (() => {
      for (const k of ['Sustain Minor', 'Sustain Move', 'Sustain Standard',
        ' Sustain Minor', ' Sustain Move', ' Sustain Standard']) {
        if (typeof fields[k] === 'string' && fields[k].trim()) return `${k.trim()}: ${fields[k]}`;
      }
      return null;
    })(),
    secondaryAttackLine: pick(fields, ' Secondary Attack', 'Secondary Attack', '  Secondary Attack'),
    secondaryTargetLine: pick(fields, ' Secondary Target', 'Secondary Target', '     Secondary Target'),
    secondaryHitLine: pick(fields, ' Hit', 'Secondary Hit'),
    secondaryMissLine: pick(fields, ' Miss', 'Secondary Miss'),
    secondaryEffectLine: pick(fields, ' Effect', 'Secondary Effect'),
    tertiaryAttackLine: pick(fields, ' Tertiary Attack', 'Tertiary Attack'),
    tertiaryTargetLine: pick(fields, ' Tertiary Target', 'Tertiary Target'),
    tertiaryHitLine: pick(fields, '  Hit', 'Tertiary Hit'),
    // The sheet supplies the real number; null here would count as a note
    // that is not a grammar gap.
    computedAttackBonus: attackLine ? 0 : null,
    // null so THIS compiler's damage parser runs (the sheet would have
    // pre-substituted [W] and the ability mod).
    computedDamageExpression: null,
    targetDefense: defMatch ? defMatch[1] : null,
    type: entry.powerType ?? fields['Power Type'] ?? null,
  };
}

/** "pushes the target 3 squares" → "pushes the target N squares". */
function normalisePattern(text, powerName) {
  let s = String(text).toLowerCase();
  if (powerName) {
    for (const word of powerName.toLowerCase().match(/[a-z]{4,}/g) ?? []) {
      s = s.replaceAll(word, 'x');
    }
  }
  return s
    .replace(/\b\d+\s*\[\s*w\s*\]/g, '[W]')
    .replace(/\b\d+d\d+(\s*[+-]\s*\d+)?\b/g, 'NdN')
    .replace(/[+-]?\d+/g, 'N')
    .replace(/\b(?:the|a|an)\s+x\b/g, 'x')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 110);
}

const pct = (n, d) => `${(100 * n / Math.max(1, d)).toFixed(1)}%`;

async function main() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const { compilePcPower } = await import('../packages/shared/src/combat/compilePcPower.ts');

  console.log(`[audit] classes ${CLASSES.join(',')} · levels ${LEVEL_MIN}-${LEVEL_MAX} · base ${BASE}`);

  let entries = [];
  if (OFFLINE) {
    entries = cachedEntries();
    console.log(`[audit] offline: ${entries.length} cached entries`);
  } else {
    let hits = [];
    try {
      hits = VIA === 'search' ? await collectViaSearch() : await collectViaList();
    } catch (err) {
      console.error(`[audit] collection failed (${err.message}) — falling back to the cache`);
      networkDown = true;
    }
    if (hits.length === 0) {
      entries = cachedEntries();
      console.log(`[audit] NETWORK UNAVAILABLE — using ${entries.length} cached entries`);
    } else {
      console.log(`[audit] ${hits.length} entries listed; fetching details (cache-first)…`);
      let n = 0;
      for (const hit of hits) {
        const e = await fetchEntry(hit.id);
        if (e) entries.push({ ...hit, ...e });
        n += 1;
        if (n % 100 === 0) console.log(`[audit] ${n}/${hits.length} (${requests} requests)`);
      }
    }
  }

  entries = entries.filter(e => {
    const cls = String(e.className ?? '').toLowerCase();
    const pt = String(e.powerType ?? '').toLowerCase();
    const lvl = e.level ?? 0;
    return CLASSES.includes(cls) && (pt === 'attack' || pt === 'utility')
      && lvl >= LEVEL_MIN && lvl <= LEVEL_MAX;
  });
  if (SAMPLE) entries = entries.slice(0, SAMPLE);
  console.log(`[audit] compiling ${entries.length} powers…`);

  const abilities = { str: 18, con: 14, dex: 16, int: 14, wis: 14, cha: 12 };
  const rows = [];
  const patterns = new Map();
  let threw = 0;

  for (const entry of entries) {
    let compiled;
    try {
      compiled = compilePcPower(toPcPowerInput(entry), {
        level: entry.level ?? 1, abilities, weaponDieExpr: '1d8',
      });
    } catch (err) {
      console.error(`[audit] compile threw for ${entry.name}: ${err.message}`);
      threw += 1;
      continue;
    }
    const notes = compiled.notAutomated ?? [];
    rows.push({
      id: entry.id, name: entry.name, className: String(entry.className ?? '').toLowerCase(),
      level: entry.level ?? 0, usage: entry.powerUsage ?? null, notes,
    });
    for (const note of notes) {
      const key = normalisePattern(note, entry.name);
      const cur = patterns.get(key) ?? { count: 0, example: note, powers: new Set() };
      cur.count += 1;
      cur.powers.add(entry.name);
      patterns.set(key, cur);
    }
  }

  // ── report ───────────────────────────────────────────────────────────
  const stat = (list) => {
    const total = list.length;
    const full = list.filter(r => r.notes.length === 0).length;
    const one = list.filter(r => r.notes.length <= 1).length;
    const notes = list.reduce((s, r) => s + r.notes.length, 0);
    return { total, full, one, notes, mean: notes / Math.max(1, total) };
  };
  const overall = stat(rows);

  console.log('');
  console.log('══ PC power coverage ══════════════════════════════════════════════════');
  console.log('class        powers   full     %      <=1     %     notes  notes/power');
  for (const cls of CLASSES) {
    const s = stat(rows.filter(r => r.className === cls));
    if (s.total === 0) continue;
    console.log(
      `${cls.padEnd(12)}${String(s.total).padStart(6)}${String(s.full).padStart(7)}`
      + `${pct(s.full, s.total).padStart(8)}${String(s.one).padStart(8)}${pct(s.one, s.total).padStart(7)}`
      + `${String(s.notes).padStart(9)}${s.mean.toFixed(2).padStart(12)}`);
  }
  console.log('─'.repeat(70));
  console.log(
    `${'ALL'.padEnd(12)}${String(overall.total).padStart(6)}${String(overall.full).padStart(7)}`
    + `${pct(overall.full, overall.total).padStart(8)}${String(overall.one).padStart(8)}${pct(overall.one, overall.total).padStart(7)}`
    + `${String(overall.notes).padStart(9)}${overall.mean.toFixed(2).padStart(12)}`);
  if (threw) console.log(`(${threw} powers threw during compile)`);

  const top = [...patterns.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 40);
  console.log('');
  console.log('══ top 40 note patterns ═══════════════════════════════════════════════');
  for (const [key, info] of top) console.log(`${String(info.count).padStart(4)}×  ${key}`);

  const worst = [...rows].sort((a, b) => b.notes.length - a.notes.length).slice(0, 25);
  console.log('');
  console.log('══ 25 worst powers ════════════════════════════════════════════════════');
  for (const r of worst) {
    console.log(`${String(r.notes.length).padStart(3)}  ${r.className.padEnd(8)} L${String(r.level).padStart(2)}  ${r.name}`);
    for (const n of r.notes) console.log(`        · ${n.slice(0, 150)}`);
  }

  if (JSON_OUT) {
    writeFileSync(JSON_OUT, JSON.stringify({
      base: BASE, classes: CLASSES, levelMin: LEVEL_MIN, levelMax: LEVEL_MAX,
      generatedAt: new Date().toISOString(),
      summary: overall,
      perClass: Object.fromEntries(CLASSES.map(c => [c, stat(rows.filter(r => r.className === c))])),
      patterns: top.map(([key, info]) => ({
        pattern: key, count: info.count, example: info.example, powers: [...info.powers].slice(0, 8),
      })),
      powers: rows,
    }, null, 2));
    console.log(`\n[audit] wrote ${JSON_OUT}`);
  }

  console.log('');
  console.log(`PC coverage: ${overall.full}/${overall.total} fully automated (${pct(overall.full, overall.total)}), ${overall.mean.toFixed(2)} notes/power`);
}

main().catch(err => { console.error(err); process.exit(1); });
