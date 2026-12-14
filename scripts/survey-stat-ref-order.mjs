/**
 * Survey: entries where a statadd's value references a named stat (+X) that a
 * LATER statadd in the same entry modifies — the eager-resolution staleness
 * family (Great Fortitude / Iron Will / Lightning Reflexes tier scaling).
 *
 * Usage: DATABASE_URL=postgresql://postgres:postgres@localhost:5433/heroic4e \
 *          node scripts/survey-stat-ref-order.mjs
 * (Structural survey — base local rules suffice; curation patches irrelevant.)
 */
import pg from 'pg';

const url = process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5433/heroic4e';
const client = new pg.Client({ connectionString: url });
await client.connect();

const { rows } = await client.query(`
  SELECT internal_id, name, rules FROM raw_elements
  WHERE rules::text LIKE '%statadd%' AND rules::text LIKE '%"+%'
`);

let hits = 0;
const chained = [];
for (const row of rows) {
  const rules = Array.isArray(row.rules) ? row.rules : [];
  const statadds = rules
    .map((n, i) => ({ i, tag: n.tag, name: n.attrs?.name, value: n.attrs?.value, requires: n.attrs?.requires }))
    .filter(n => n.tag === 'statadd' && n.name && n.value);

  for (const ref of statadds) {
    // Plain named-stat reference: "+Some Name" (not +N, not +ABILITYMOD(...), no arithmetic)
    const m = /^\+([A-Za-z][A-Za-z0-9 '\-()]*)$/.exec(ref.value?.trim() ?? '');
    if (!m) continue;
    const target = m[1].trim();
    if (/^ABILITYMOD|^HALF-LEVEL|^LEVEL$/i.test(target)) continue;
    const laterMods = statadds.filter(s => s.i > ref.i && s.name === target);
    if (laterMods.length > 0) {
      hits++;
      const anyReq = laterMods.some(s => s.requires);
      console.log(`${row.internal_id}  ${row.name}`);
      console.log(`    node[${ref.i}] "${ref.name}" = +${target}  ← later mods at ${laterMods.map(s => `[${s.i}]${s.requires ? ` (requires: ${s.requires})` : ''}`).join(', ')}`);
      // Multi-hop: is the referenced stat itself ref-valued?
      const targetDefs = statadds.filter(s => s.name === target);
      if (targetDefs.some(s => /^\+[A-Za-z]/.test(s.value?.trim() ?? '') && !/^\+ABILITYMOD/i.test(s.value.trim()))) {
        chained.push(row.internal_id);
        console.log('    ⚠ MULTI-HOP: referenced stat is itself stat-ref-valued');
      }
    }
  }
}
console.log(`\n${hits} ref-before-later-mod site(s); multi-hop entries: ${chained.length ? chained.join(', ') : 'none'}`);
await client.end();
