#!/usr/bin/env node
/**
 * Checks the site content an API serves (0.8.369): the monster themes, the monster functional templates and the
 * character templates, read from GET /api/site-content/:key the way the site reads them — the format number, the
 * shape test and the full check (every placeholder and prerequisite parsed, every step's fields).
 *
 *   npm run check:site-content [-- --api <origin>]     (default: the local dev API, http://localhost:3000)
 *
 * Prints one line a key with counts only, never the content. Exit 1 when a key is missing or has a problem.
 * The rows come from migration 107 or a data pack; this is how to know a database has them, in a form this
 * checkout reads.
 */
import { contentProblems } from '../packages/client/src/data/monsterContentOps.ts';
import { MONSTER_THEMES_READER } from '../packages/client/src/data/monsterThemes.ts';
import { FUNCTIONAL_TEMPLATES_READER } from '../packages/client/src/data/monsterFunctionalTemplates.ts';
import { CHARACTER_TEMPLATES_READER } from '../packages/client/src/data/characterTemplates.ts';

const at = process.argv.indexOf('--api');
const API = (at === -1 ? 'http://localhost:3000' : process.argv[at + 1] ?? '').replace(/\/+$/, '');
if (!/^https?:\/\//.test(API)) {
  console.error(`--api needs an origin such as http://localhost:3000 (got "${API}")`);
  process.exit(2);
}

const placeholders = c => JSON.stringify(c).split('{{').length - 1;
const stepCount = list => list.reduce((n, x) => n + (x?.ops?.length ?? 0), 0);

const KEYS = [
  {
    key: 'monster-themes', reader: MONSTER_THEMES_READER,
    counts: c => `${c.length} themes, ${c.reduce((n, t) => n + t.options.length, 0)} options, `
      + `${stepCount(c.flatMap(t => [...t.options, t.skillMods, t.baseline].filter(Boolean)))} steps`,
  },
  {
    key: 'monster-functional-templates', reader: FUNCTIONAL_TEMPLATES_READER,
    counts: c => `${c.length} templates, ${stepCount(c)} steps`,
  },
  {
    key: 'character-templates', reader: CHARACTER_TEMPLATES_READER,
    counts: c => `${c.traits.length} traits, ${c.powers.length} powers, ${c.causesOfDeath.length} causes of death`,
  },
];

let failed = 0;
for (const { key, reader, counts } of KEYS) {
  let res;
  try {
    res = await fetch(`${API}/api/site-content/${key}`);
  } catch (err) {
    console.log(`FAIL ${key}: could not reach ${API} (${err.cause?.code ?? err.message})`);
    failed++;
    continue;
  }
  if (res.status === 404) { console.log(`FAIL ${key}: not installed (404)`); failed++; continue; }
  if (!res.ok) { console.log(`FAIL ${key}: HTTP ${res.status}`); failed++; continue; }
  const body = await res.json().catch(() => null);
  const problems = [];
  if (!reader.formats.includes(body?.format)) problems.push(`format ${body?.format} is not one this checkout reads (${reader.formats.join(', ')})`);
  else if (!reader.accept(body.content)) problems.push('not the shape this checkout reads');
  else problems.push(...contentProblems(key, body.content));
  if (problems.length) {
    console.log(`FAIL ${key}: ${problems.length} problem(s); first: ${problems.slice(0, 3).join(' | ')}`);
    failed++;
    continue;
  }
  console.log(`ok   ${key}: format ${body.format}, ${counts(body.content)}, ${placeholders(body.content)} placeholders`);
}
console.log(failed ? `site content check: FAIL (${failed})` : 'site content check: PASS');
// exitCode, not exit(): ending the process with fetch handles still open aborts on Windows
process.exitCode = failed ? 1 : 0;
