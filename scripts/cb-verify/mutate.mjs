/**
 * Lane D (0.8.315) — strip one structural feature out of a known-good .dnd4e so the offline
 * Character Builder can say whether that feature is load-bearing.
 *
 *   node scripts/qa-tmp/mutate.mjs <in> <out> <op>[,<op>…]
 *
 * ops:
 *   noscaffold  drop the DetailsRules / Expansion1..5 nodes from Level1Rules
 *   shallow     drop every RulesElement nested inside a type="Grants" element (keep the Grants)
 *   flatten     move the non-Grants children of the Class element out to be Level children
 *   decimal     renumber every charelem in the file to a dense 1..N decimal
 *   nourl       drop every url="…" attribute
 *
 * Operates on the text, not a DOM: CB's writer is line-oriented with three-space indents, and a
 * reserialized DOM would change escaping and confound the experiment.
 */
import { readFileSync, writeFileSync } from 'node:fs';

const [, , inPath, outPath, opsArg] = process.argv;
const ops = String(opsArg ?? '').split(',').filter(Boolean);
let lines = readFileSync(inPath, 'utf8').split(/\r?\n/);

const indentOf = (l) => l.length - l.trimStart().length;
const isOpen = (l) => /^\s*<RulesElement\b/.test(l) && !/\/>\s*$/.test(l);
const isSelfClose = (l) => /^\s*<RulesElement\b/.test(l) && /\/>\s*$/.test(l);

/** [start, endExclusive) of the element beginning at line i (self-closing or open..matching close). */
function blockAt(i) {
  if (isSelfClose(lines[i])) return [i, i + 1];
  const ind = indentOf(lines[i]);
  for (let j = i + 1; j < lines.length; j++) {
    if (/^\s*<\/RulesElement>/.test(lines[j]) && indentOf(lines[j]) === ind) return [i, j + 1];
  }
  throw new Error('unbalanced at ' + i);
}

function dropWhere(pred) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*<RulesElement\b/.test(lines[i]) && pred(lines[i])) { const [, end] = blockAt(i); i = end - 1; continue; }
    out.push(lines[i]);
  }
  lines = out;
}

for (const op of ops) {
  if (op === 'noscaffold') {
    dropWhere(l => /name="(DetailsRules|Expansion[1-5])"/.test(l));
  } else if (op === 'shallow') {
    // Keep each Grants element but empty it.
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (isOpen(l) && /type="Grants"/.test(l)) {
        const [, end] = blockAt(i);
        out.push(l);
        out.push(lines[end - 1]);
        i = end - 1;
        continue;
      }
      out.push(l);
    }
    lines = out;
  } else if (op === 'flatten') {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (isOpen(l) && /type="Class"/.test(l)) {
        const [, end] = blockAt(i);
        const inner = lines.slice(i + 1, end - 1);
        const kept = []; const moved = [];
        for (let j = 0; j < inner.length; j++) {
          const rel = inner[j];
          if (!/^\s*<RulesElement\b/.test(rel)) { kept.push(rel); continue; }
          const relInd = indentOf(rel);
          if (relInd !== indentOf(l) + 3) { kept.push(rel); continue; }
          // one of the Class element's own children
          let jEnd = j + 1;
          if (!isSelfClose(rel)) {
            for (let k = j + 1; k < inner.length; k++) {
              if (/^\s*<\/RulesElement>/.test(inner[k]) && indentOf(inner[k]) === relInd) { jEnd = k + 1; break; }
            }
          }
          const chunk = inner.slice(j, jEnd);
          (/type="Grants"/.test(rel) ? kept : moved).push(...chunk.map(s => s.slice(3)));
          j = jEnd - 1;
        }
        out.push(l, ...kept.map(s => (/^\s*<RulesElement|^\s*<\//.test(s) ? s : s)), lines[end - 1], ...moved);
        i = end - 1;
        continue;
      }
      out.push(l);
    }
    lines = out;
  } else if (op === 'decimal') {
    let n = 0; const seen = new Map();
    lines = lines.map(l => l.replace(/charelem="([^"]+)"/g, (_m, v) => {
      if (!seen.has(v)) seen.set(v, ++n);
      return `charelem="${seen.get(v)}"`;
    }));
  } else if (op.startsWith('drop=')) {
    // drop=<regex> — remove every RulesElement (and its subtree) whose open tag matches.
    const re = new RegExp(op.slice(5));
    dropWhere(l => re.test(l));
  } else if (op === 'nourl') {
    lines = lines.map(l => l.replace(/ url="[^"]*"/g, ''));
  } else {
    throw new Error('unknown op ' + op);
  }
}

writeFileSync(outPath, lines.join('\n'), 'utf8');
console.log('wrote', outPath, lines.length, 'lines');
