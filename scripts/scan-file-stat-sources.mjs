/**
 * Parity diagnosis: scan EVERY RulesElement in a .dnd4e file (tally + loot)
 * and list rules in our DB that touch a given stat. Surfaces sources the
 * replay might be skipping.
 *
 * Usage: node scripts/scan-file-stat-sources.mjs <file.dnd4e> <stat-substring>
 * The API read: API_URL, else SITE_ORIGIN from scripts/lib/site-settings.mjs, else the local API (said in one line).
 */
import { readFileSync } from 'node:fs';
import { compendiumApiBase } from './lib/site-settings.mjs';
import pkg from '@xmldom/xmldom';
const { DOMParser } = pkg;

const [file, statNeedle] = process.argv.slice(2);
if (!file || !statNeedle) { console.error('usage: <file.dnd4e> <stat-substring>'); process.exit(1); }
const BASE = compendiumApiBase({ envNames: ['API_URL'], label: 'scan-file-stat-sources' });

const doc = new DOMParser().parseFromString(readFileSync(file, 'utf8'), 'text/xml');
const seen = new Map(); // internalId -> name
for (const el of Array.from(doc.getElementsByTagName('RulesElement'))) {
  const id = el.getAttribute('internal-id');
  const name = el.getAttribute('name');
  const type = el.getAttribute('type');
  if (id && !seen.has(id)) seen.set(id, `${name} [${type}]`);
}
console.log(`${seen.size} unique elements in ${file}; scanning for rules touching "${statNeedle}"…`);

const needle = statNeedle.toLowerCase();
for (const [id, label] of seen) {
  try {
    const res = await fetch(`${BASE}/api/interpreter/entry-bundle/${encodeURIComponent(id)}`);
    if (!res.ok) continue;
    const j = await res.json();
    for (const e of j.entries ?? []) {
      const hits = (e.rules ?? []).filter(r => JSON.stringify(r).toLowerCase().includes(needle));
      if (hits.length) {
        console.log(`\n${label} → ${e.internalId} (${e.name}):`);
        for (const r of hits) console.log('  ', JSON.stringify(r).slice(0, 220));
      }
    }
  } catch { /* skip unresolvable */ }
}
