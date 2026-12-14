/**
 * 0.8.351 (B-HBW2, OWED-1105 item 32): "Homebrew rules to apply by hand" is driven by the registry of modify readers
 * (packages/client/src/utils/modifyReaders.ts). This test scans the client and shared sources for every place a
 * `modify` rule's field is compared to a literal name — `field === 'Keywords'`, `mod.field.trim() === 'Power Usage'`,
 * `String(m.field ?? '').trim().toLowerCase() !== 'damage'`, a `/^(_ImplementEquiv|…)$/` test on a rule's Field — and
 * fails when one is not read by any registry row (and is not in the short list below of comparisons that are not
 * modify readers). A new reader without a registry row would otherwise leave its rules listed "to apply by hand".
 *
 * Run: node --import tsx --test tests/unit/modify-readers-registry-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODIFY_READERS, readFieldNames, isAppliedModify } from '../../packages/client/src/utils/modifyReaders.js';
import { POWER_TEXT_FIELDS } from '../../packages/shared/src/rules/powerTextAdditions.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SCAN = ['packages/client/src', 'packages/shared/src'];
/** The registry and the classifier themselves. */
const SKIP_FILES = new Set([
  'packages/client/src/utils/modifyReaders.ts',
  'packages/client/src/utils/homebrewModifyReminders.ts',
  'packages/client/src/data/changelog.ts',
]);

/** `file::literal` comparisons of a variable named field to a literal that are NOT modify-rule readers. */
const NOT_MODIFY_READERS: Record<string, string> = {
  'packages/shared/src/combat/engine/effects.ts::onownerendturn': 'a zone moment (0.8.363), not a rule field',
  'packages/shared/src/combat/engine/effects.ts::onownerstartturn': 'a zone moment (0.8.363), not a rule field',
  'packages/client/src/components/sheet/CharacterStatBlock.vue::hit': 'a power card line kind, not a rule field',
  'packages/client/src/pages/MapEditorPage.vue::h': 'a map size input',
  'packages/client/src/pages/MapEditorPage.vue::w': 'a map size input',
  'packages/client/src/proving/heroSetup.ts::secondary speed': 'a monster stat-block field',
  'packages/client/src/proving/heroSetup.ts::senses': 'a monster stat-block field',
  'packages/client/src/utils/homebrewResolve.ts::string': 'a typeof check',
  'packages/shared/src/combat/compilePowerWithLedger.ts::attack type': 'a power card field in the source ledger',
  // 0.8.353 (B-HBW3): found once the scan read Set.has(field) and switch (field) too.
  'packages/client/src/components/monster/MonsterDefensesStep.vue::*': 'switch over the monster builder\'s override fields',
  'packages/shared/src/combat/sourceLedger.ts::display': 'fieldMetadata.has(field): a card field in the source ledger',
  'packages/shared/src/combat/sourceLedger.ts::flavor': 'fieldMetadata.has(field): a card field in the source ledger',
  'packages/shared/src/combat/sourceLedger.ts::published in': 'fieldMetadata.has(field): a card field in the source ledger',
  'packages/shared/src/combat/sourceLedger.ts::source': 'fieldMetadata.has(field): a card field in the source ledger',
};

function walk(dir: string, out: string[]): void {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name === '__tests__' || name === 'node_modules') continue;
      walk(full, out);
    } else if (/\.(ts|vue)$/.test(name) && !/\.test\.ts$/.test(name)) out.push(full);
  }
}

type Found = { file: string; literal: string; line: number };

/** The string literals of a constant list (`const X = new Set([...])`, `const X: readonly string[] = [...]`) named
 *  `ident`, in this source or (exported) in any scanned source; null when it is not a literal list. */
type ConstResolver = (ident: string, ownText: string) => string[] | null;
function literalListIn(ident: string, text: string): string[] | null {
  const head = new RegExp(`\\bconst\\s+${ident}\\b[^=]*=\\s*(?:new\\s+Set(?:<[^>]*>)?\\(\\s*)?\\[`).exec(text);
  if (!head) return null;
  const start = head.index + head[0].length;
  const end = text.indexOf(']', start);
  if (end < 0) return null;
  const body = text.slice(start, end);
  const lits = [...body.matchAll(/'([^']*)'|"([^"]*)"/g)].map(m => (m[1] ?? m[2]).trim().toLowerCase());
  // Anything else in the list (a spread, an identifier) means it is not a plain literal list.
  const rest = body.replace(/'[^']*'|"[^"]*"/g, '').replace(/[\s,]/g, '');
  return rest ? null : lits;
}

/** A regex body that names whole field names: `^(A|B)$` or `^A$` (flags aside). null for anything looser. */
function regexLiterals(body: string): string[] | null {
  const m = /^\^(?:\((?:\?:)?([A-Za-z_][A-Za-z0-9_ |]*)\)|([A-Za-z_][A-Za-z0-9_ ]*))\$$/.exec(body);
  return m ? (m[1] ?? m[2]).split('|').map(s => s.trim().toLowerCase()).filter(Boolean) : null;
}

/** A reference to a modify rule's field: `field`, `m.field`, `attrs.Field`, `attrs['Field']` — not `fields`. */
const FIELD_REF = /(?<![-\w])[Ff]ield\b|\[['"]Field['"]\]/;

/**
 * Every place one source reads a rule's field against names:
 *  - `field === 'X'` / `!==` (with the `?? ''`, `)`, `.trim()`, `.toLowerCase()` wrappings the readers use);
 *  - a `/^(A|B)$/` alternation on a line naming `'Field'`;
 *  - 0.8.353 (B-HBW3): `SOME_LIST.has(field)` / `.includes(field)` — the list's literals, resolved from its `const`;
 *  - 0.8.353: a regex tested on the field (`/^(A|B)$/i.test(m.field)`, `field.match(/…/)`) — its whole-name
 *    alternatives; a looser regex cannot be read as names and is reported as `regex:<body>`;
 *  - 0.8.353: `switch (field)` — each `case 'X':` of it.
 * A list that cannot be resolved to literals is reported as `set:<NAME>` (so a new reader never slips by unread).
 */
function scanSource(rel: string, src: string, resolve: ConstResolver): Found[] {
  const found: Found[] = [];
  const compare = /(?<![-\w])[Ff]ield\b(?:\s*\?\?\s*''|\s*\)|\.trim\(\)|\.toLowerCase\(\))*\s*[!=]==\s*'([^']+)'/g;
  const alternation = /\^\(([A-Za-z_][A-Za-z0-9_ |]*)\)\$/g;
  const setRead = /\b([A-Za-z_$][\w$]*)\s*\.\s*(?:has|includes)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
  const regexTest = /\/((?:\\\/|[^/\n])+)\/[a-z]*\.test\(([^;]*)\)/g;
  const fieldMatch = /\b[Ff]ield\b[^;]{0,40}?\.(?:match|search)\(\s*\/((?:\\\/|[^/\n])+)\/[a-z]*/g;
  const lines = src.split('\n');
  const add = (literal: string, line: number) => found.push({ file: rel, literal, line });
  const addRegex = (body: string, line: number) => {
    const lits = regexLiterals(body);
    if (lits) for (const l of lits) add(l, line);
    else add(`regex:${body}`, line);
  };
  lines.forEach((text, i) => {
    if (/^\s*(\/\/|\*)/.test(text)) return;
    const n = i + 1;
    for (const m of text.matchAll(compare)) add(m[1].trim().toLowerCase(), n);
    const regexBodies = new Set<string>();
    for (const m of text.matchAll(regexTest)) {
      if (!FIELD_REF.test(m[2])) continue;
      regexBodies.add(m[1]);
      addRegex(m[1], n);
    }
    for (const m of text.matchAll(fieldMatch)) { regexBodies.add(m[1]); addRegex(m[1], n); }
    if (/['"]Field['"]/.test(text)) {
      for (const m of text.matchAll(alternation)) {
        if ([...regexBodies].some(b => b.includes(m[0]))) continue; // already read as a regex reader above
        for (const alt of m[1].split('|')) add(alt.trim().toLowerCase(), n);
      }
    }
    for (const m of text.matchAll(setRead)) {
      if (!FIELD_REF.test(m[2])) continue;
      const lits = resolve(m[1], src);
      if (lits) for (const l of lits) add(l, n);
      else add(`set:${m[1]}`, n);
    }
    const sw = /\bswitch\s*\(([^)]*)\)\s*\{/.exec(text);
    if (sw && FIELD_REF.test(sw[1])) {
      const indent = /^\s*/.exec(text)![0].length;
      for (let j = i + 1; j < lines.length; j++) {
        const t = lines[j];
        if (/^\s*\}/.test(t) && /^\s*/.exec(t)![0].length <= indent) break;
        for (const c of t.matchAll(/\bcase\s+'([^']+)'\s*:/g)) add(c[1].trim().toLowerCase(), j + 1);
      }
    }
  });
  return found;
}

/** Every modify-field reading in the sources. */
function scanComparisons(): Found[] {
  const files: string[] = [];
  for (const d of SCAN) walk(path.join(ROOT, d), files);
  const texts = new Map<string, string>();
  for (const full of files) texts.set(path.relative(ROOT, full).split(path.sep).join('/'), readFileSync(full, 'utf8'));
  const resolve: ConstResolver = (ident, own) => {
    const local = literalListIn(ident, own);
    if (local) return local;
    for (const t of texts.values()) {
      if (!new RegExp(`\\bexport\\s+const\\s+${ident}\\b`).test(t)) continue;
      const hit = literalListIn(ident, t);
      if (hit) return hit;
    }
    return null;
  };
  const found: Found[] = [];
  for (const [rel, text] of texts) {
    if (SKIP_FILES.has(rel)) continue;
    found.push(...scanSource(rel, text, resolve));
  }
  return found;
}

const excluded = (f: Found): boolean => !!(NOT_MODIFY_READERS[`${f.file}::${f.literal}`] ?? NOT_MODIFY_READERS[`${f.file}::*`]);

test('every modify-field comparison in the sources is read by a registry row (or listed as not a reader)', () => {
  const known = readFieldNames();
  const found = scanComparisons();
  assert.ok(found.length >= 20, `the scan found ${found.length} comparisons — the pattern has stopped matching`);
  const missing = found.filter(f => !known.has(f.literal) && !excluded(f));
  assert.deepEqual(missing.map(f => `${f.file}:${f.line} '${f.literal}'`), [],
    'a modify reader with no row in packages/client/src/utils/modifyReaders.ts MODIFY_READERS — add a row (fields + '
    + 'applies) so its rules leave "Homebrew rules to apply by hand", or list the comparison in NOT_MODIFY_READERS');
});

test('the not-a-reader list holds no stale entries', () => {
  const all = scanComparisons();
  const found = new Set([...all.map(f => `${f.file}::${f.literal}`), ...all.map(f => `${f.file}::*`)]);
  const stale = Object.keys(NOT_MODIFY_READERS).filter(k => !found.has(k));
  assert.deepEqual(stale, [], 'remove these from NOT_MODIFY_READERS: the comparison is gone');
});

test('field-name lists the readers keep elsewhere are in the registry too', () => {
  const known = readFieldNames();
  for (const f of POWER_TEXT_FIELDS) assert.ok(known.has(f.toLowerCase()), `power text field '${f}'`);
  for (const r of MODIFY_READERS) for (const f of r.fields) assert.equal(f, f.toLowerCase(), `${r.id}: fields are lowercased`);
});

test('the registry classifies as the 0.8.349 list did, plus the readers it missed', () => {
  const m = (o: Record<string, string>) => ({ sourceEntryId: 'homebrew:p:e', ...o });
  assert.equal(isAppliedModify(m({ field: 'Added Text', targetName: 'Magic Missile', value: 'x' })), true);
  assert.equal(isAppliedModify(m({ field: 'Keywords', listAddition: 'Rattling' })), true);
  assert.equal(isAppliedModify(m({ field: 'Keywords', value: 'Fire' })), false, 'a keyword REPLACEMENT is not read');
  assert.equal(isAppliedModify(m({ field: 'Damage', targetName: 'Unarmed attack', value: '1d8' })), true);
  assert.equal(isAppliedModify(m({ field: 'Damage', targetName: 'Magic Missile', value: '2d4' })), false);
  assert.equal(isAppliedModify(m({ field: 'Speed', targetName: 'this', value: '8' })), false);
  assert.equal(isAppliedModify(m({ field: 'Attack Type', targetName: 'Thunderwave', value: 'Close blast 3 or 5' })), true);
  assert.equal(isAppliedModify(m({ field: 'Range', targetName: 'this', value: '5/10' })), true, 'a thrown item’s own range prints on its card');
  assert.equal(isAppliedModify(m({ field: 'Range', targetName: 'Magic Missile', value: '20' })), false);
  assert.equal(isAppliedModify(m({ field: 'Special', targetName: 'Healing Word', value: 'You can use this power three times per encounter.' })), true);
});

test('0.8.353: the scan also reads Set.has(field) / includes(field) lists, regex tests on a field and switch (field)', () => {
  const resolveNone: ConstResolver = (ident, own) => literalListIn(ident, own);
  const src = [
    "const READS = new Set(['Speed', 'Range']);",
    "const LOOSE = new Set([...OTHER, 'Damage']);",
    'export function a(m: { field: string }) {',
    '  if (READS.has(m.field.trim())) return 1;',
    '  if (LOOSE.has(String(m.field ?? \'\').toLowerCase())) return 2;',
    '  if (/^(Hit|Miss)$/i.test(m.field)) return 3;',
    '  if (/damage/i.test(rule.attrs[\'Field\'])) return 4;',
    '  if (m.field.match(/^(?:Target|Targets)$/)) return 5;',
    '  switch (m.field) {',
    "    case 'Effect': return 6;",
    "    case 'Sustain': return 7;",
    '  }',
    "  if (fields.has('Hit')) return 8;",
    '}',
  ].join('\n');
  const got = scanSource('planted.ts', src, resolveNone).map(f => f.literal).sort();
  assert.deepEqual(got, ['effect', 'hit', 'miss', 'range', 'regex:damage', 'set:LOOSE', 'speed', 'sustain', 'target', 'targets'].sort(),
    'a `fields` lookup (plural) is not a field reader; an unresolvable list or a loose regex is reported, never skipped');
  // And through the real check: an unread literal reached only through a Set fails the registry test's rule.
  const known = readFieldNames();
  assert.ok(got.filter(l => !known.has(l)).includes('set:LOOSE'), 'an unresolvable list is never a known field');
  assert.ok(got.includes('speed') && !known.has('speed'), 'a planted Set reader of an unread field is caught');
});
