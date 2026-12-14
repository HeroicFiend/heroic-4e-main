#!/usr/bin/env node
/**
 * Monster statblock outliers — everything the delve pool's curve gate rejects.
 *
 *   node scripts/audit-monster-outliers.mjs [--level-min 1] [--level-max 10]
 *                                          [--limit 2500] [--base <address>]  (default: SITE_ORIGIN from
 *                                           scripts/lib/site-settings.mjs, else the local API, said in one line)
 *                                          [--md plans/proving-grounds/audits/monster-outliers.md]
 *                                          [--json out.json]
 *
 * Session E pool hygiene: `kitEligible` (shared/proving/budget.ts) refuses
 * statblocks whose defenses or attack bonuses sit more than ±4 from the MM3
 * curve for their level, whose hit points are off by more than half, or
 * whose level is missing — the "Weak Kruthik Zombies" family (a level-4
 * minion stored with AC 30 and a +13 claw). This script pulls the L1–10
 * corpus from the live compendium, runs the SAME gate the delve runs
 * (`parseCompendiumMonster` → `curveCheck`), and lists every rejection by
 * source book with its reasons, for curation. Read-only; serialized requests
 * (≤ 230/min); entries cached under data/cache/monster-outliers/.
 */

import './lib/ensure-tsx.mjs';
import { compendiumApiBase } from './lib/site-settings.mjs';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const BASE = compendiumApiBase({ flagValue: flag('--base', null), label: 'audit-monster-outliers' });
const LEVEL_MIN = parseInt(flag('--level-min', '1'), 10);
const LEVEL_MAX = parseInt(flag('--level-max', '10'), 10);
const LIMIT = parseInt(flag('--limit', '2500'), 10);
const MD_OUT = flag('--md', null);
const JSON_OUT = flag('--json', null);
const CACHE_DIR = join(process.cwd(), 'data', 'cache', 'monster-outliers');
const GAP_MS = 270;

const SEEDS = [
  'natural', 'aberrant', 'elemental', 'fey', 'immortal', 'shadow',
  'humanoid', 'beast', 'animate', 'magical', 'undead', 'dragon',
  'giant', 'construct', 'ooze', 'plant', 'vermin', 'goblin', 'kobold', 'orc',
  'zombie', 'skeleton', 'spider', 'wolf', 'cultist', 'guard', 'soldier', 'archer',
];

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
let lastAt = 0;

async function getJson(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const wait = GAP_MS - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    let res;
    try { res = await fetch(url); } catch (err) { if (attempt === 0) { await sleep(3000); continue; } throw err; }
    if (res.ok) return res.json();
    if ((res.status === 429 || res.status >= 500) && attempt === 0) { await sleep(3000); continue; }
    throw new Error(`${res.status} ${res.statusText} for ${url}`);
  }
  throw new Error(`unreachable: ${url}`);
}

function cachePath(key) { return join(CACHE_DIR, `${key.replace(/[^a-z0-9_-]/gi, '_')}.json`); }
function readCache(key) {
  const p = cachePath(key);
  if (!existsSync(p)) return null;
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; }
}
function writeCache(key, data) {
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(cachePath(key), JSON.stringify(data));
}
async function getCached(key, url) {
  const hit = readCache(key);
  if (hit) return hit;
  const data = await getJson(url);
  writeCache(key, data);
  return data;
}

async function collectEntries(limit) {
  const seen = new Map();
  for (const seed of SEEDS) {
    if (seen.size >= limit) break;
    const url = `${BASE}/api/search?q=${encodeURIComponent(seed)}&category=monster&level_min=${LEVEL_MIN}&level_max=${LEVEL_MAX}&limit=200&mode=full`;
    let data;
    try { data = await getCached(`search-${seed}-L${LEVEL_MIN}-${LEVEL_MAX}`, url); }
    catch (err) { console.error(`[outliers] seed "${seed}" failed: ${err.message}`); continue; }
    for (const item of data.items ?? []) {
      const e = item.entry ?? item;
      if (!e?.id || e.category !== 'monster' || seen.has(e.id)) continue;
      seen.set(e.id, e);
      if (seen.size >= limit) break;
    }
  }
  return [...seen.values()];
}

async function main() {
  const { parseCompendiumMonster } = await import('../packages/client/src/utils/compendiumMonster.ts');
  const { curveCheck, hasRunnableAttack } = await import('../packages/shared/src/proving/budget.ts');

  const hits = await collectEntries(LIMIT);
  console.log(`[outliers] ${hits.length} monster entries L${LEVEL_MIN}–${LEVEL_MAX}; fetching statblocks (serialized)…`);
  const rows = [];
  let done = 0, parseErrors = 0;
  for (const hit of hits) {
    let detail;
    try { detail = await getCached(`entry-${hit.id}`, `${BASE}/api/entries/${hit.id}`); }
    catch (err) { console.error(`[outliers] ${hit.name}: ${err.message}`); continue; }
    const entry = { ...(detail.entry ?? detail), sourceBook: (detail.entry ?? detail).sourceBook ?? hit.sourceBook ?? null };
    let monster;
    try { monster = parseCompendiumMonster(entry); } catch (err) { parseErrors += 1; continue; }
    if (!monster) { parseErrors += 1; continue; }
    const check = curveCheck(monster);
    rows.push({
      id: entry.id, name: monster.name ?? entry.name, level: monster.level, role: monster.role, groupRole: monster.groupRole,
      source: entry.sourceBook ?? '(unknown)', ok: check.ok, reasons: check.reasons, runnable: hasRunnableAttack(monster),
      ac: monster.acOverride ?? monster.ac, fort: monster.fortOverride ?? monster.fortitude, ref: monster.refOverride ?? monster.reflex, will: monster.willOverride ?? monster.will, hp: monster.hpOverride ?? monster.hp,
    });
    done += 1;
    if (done % 100 === 0) console.log(`[outliers] ${done}/${hits.length}`);
  }

  const rejected = rows.filter(r => !r.ok);
  const bySource = new Map();
  for (const r of rejected) {
    if (!bySource.has(r.source)) bySource.set(r.source, []);
    bySource.get(r.source).push(r);
  }
  const reasonKinds = new Map();
  for (const r of rejected) for (const why of r.reasons) {
    const k = why.replace(/-?\d+/g, 'N').replace(/\+N/g, '+N');
    reasonKinds.set(k, (reasonKinds.get(k) ?? 0) + 1);
  }

  const lines = [];
  lines.push(`# Monster statblock outliers (L${LEVEL_MIN}–${LEVEL_MAX})`);
  lines.push('');
  lines.push(`Generated ${new Date().toISOString()} from ${BASE} · ${rows.length} statblocks checked (${parseErrors} unparseable) · **${rejected.length} rejected by the curve gate** (${(rejected.length / Math.max(1, rows.length) * 100).toFixed(1)}%) · tolerance ±4 on AC 14+L / NADs 12+L / attack 5+L vs AC, 3+L vs NADs · hit points off by more than half · level missing.`);
  lines.push('');
  lines.push('These statblocks never enter a delve pool until the data is fixed (`kitEligible` in shared/proving/budget.ts). Fix the compendium row and re-run; a monster is back in the pool the moment its numbers sit inside the curve.');
  lines.push('');
  lines.push('## Reasons');
  lines.push('');
  lines.push('| Reason shape | Count |');
  lines.push('|---|---|');
  for (const [k, n] of [...reasonKinds.entries()].sort((a, b) => b[1] - a[1])) lines.push(`| ${k} | ${n} |`);
  lines.push('');
  lines.push('## By source book');
  lines.push('');
  for (const [source, list] of [...bySource.entries()].sort((a, b) => b[1].length - a[1].length)) {
    lines.push(`### ${source} (${list.length})`);
    lines.push('');
    lines.push('| Monster | L | Role | AC / Fort / Ref / Will | HP | Reasons |');
    lines.push('|---|---|---|---|---|---|');
    for (const r of list.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))) {
      lines.push(`| ${r.name} | ${r.level} | ${r.groupRole ?? ''} ${r.role ?? ''} | ${r.ac} / ${r.fort} / ${r.ref} / ${r.will} | ${r.hp} | ${r.reasons.join('; ')} |`);
    }
    lines.push('');
  }
  const md = lines.join('\n');
  if (MD_OUT) { mkdirSync(dirname(MD_OUT), { recursive: true }); writeFileSync(MD_OUT, md); console.log(`[outliers] wrote ${MD_OUT}`); }
  if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ base: BASE, levelMin: LEVEL_MIN, levelMax: LEVEL_MAX, checked: rows.length, rejected: rejected.length, rows: rejected, generatedAt: new Date().toISOString() }, null, 2));

  console.log('');
  console.log('Reasons:');
  for (const [k, n] of [...reasonKinds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${String(n).padStart(4)}  ${k}`);
  console.log('');
  console.log('By source book:');
  for (const [source, list] of [...bySource.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 15)) console.log(`  ${String(list.length).padStart(4)}  ${source}`);
  console.log('');
  console.log(`Outliers: ${rejected.length} / ${rows.length} statblocks rejected (${(rejected.length / Math.max(1, rows.length) * 100).toFixed(1)}%)`);
}

main().catch(err => { console.error(err); process.exit(1); });
