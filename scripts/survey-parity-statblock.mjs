// Survey every Stat in every corpus file's StatBlock: name, aliases, value.
// Goal: find comparable stats we don't compare yet.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import pkg from '@xmldom/xmldom';
const { DOMParser } = pkg;

const dir = 'tests/parity/files';
const files = readdirSync(dir).filter(f => f.endsWith('.dnd4e'));
const byStat = new Map(); // primary alias -> { files: Map<file, value>, aliases: Set }

for (const f of files) {
  const doc = new DOMParser().parseFromString(readFileSync(join(dir, f), 'utf8'), 'text/xml');
  const sb = doc.getElementsByTagName('StatBlock')[0];
  if (!sb) { console.log(`${f}: NO StatBlock`); continue; }
  for (const stat of Array.from(sb.getElementsByTagName('Stat'))) {
    const value = stat.getAttribute('value');
    const aliases = Array.from(stat.getElementsByTagName('alias')).map(a => a.getAttribute('name'));
    if (aliases.length === 0) continue;
    const key = aliases[0];
    const rec = byStat.get(key) ?? { files: new Map(), aliases: new Set() };
    rec.files.set(f, value);
    aliases.forEach(a => rec.aliases.add(a));
    byStat.set(key, rec);
  }
}

console.log(`${files.length} files: ${files.join(', ')}\n`);
const sorted = [...byStat.entries()].sort((a, b) => b[1].files.size - a[1].files.size || a[0].localeCompare(b[0]));
for (const [key, rec] of sorted) {
  const vals = files.map(f => rec.files.get(f) ?? '·').join(' | ');
  console.log(`${String(rec.files.size).padStart(2)}/${files.length}  ${key.padEnd(34)} ${vals}`);
  const extra = [...rec.aliases].filter(a => a !== key);
  if (extra.length) console.log(`       aliases: ${extra.join(', ')}`);
}
