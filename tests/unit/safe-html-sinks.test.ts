/**
 * Every place the client turns a string into markup goes through safeHtml (packages/client/src/utils/safeHtml.ts).
 *
 * Stored text — homebrew entries, names, notes — is written by users, and the compendium's own descriptions are
 * markup. A `v-html` (or an innerHTML write, or any other way of parsing a string into live page content) that
 * skips the sanitiser lets stored text become part of the page. This test reads every .vue and .ts file under
 * packages/client/src and fails when one of those sinks appears without `safeHtml(` — unless it is on the short
 * list below, each entry a fixed string the code itself writes, with the reason it is safe.
 *
 * Adding to the list needs the same reason: the value is a constant in the source, never data.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = fileURLToPath(new URL('../../packages/client/src', import.meta.url));

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(vue|ts)$/.test(name) && !/\.d\.ts$/.test(name)) out.push(p);
  }
  return out;
}

const FILES = walk(SRC).map(p => ({
  file: relative(SRC, p).replace(/\\/g, '/'),
  text: readFileSync(p, 'utf8').replace(/\r\n/g, '\n'),
}));

/** Constant markup the code writes itself. `match` is the exact sink text found in `file`. */
const ALLOWED: Array<{ file: string; match: string; reason: string }> = [
  {
    file: 'components/SidebarNav.vue',
    match: 'v-html="CATEGORY_SVG[slug] || \'\'"',
    reason: 'icon paths from the CATEGORY_SVG constant in the same file, looked up by slugs from two literal arrays',
  },
];

/**
 * Parsers that build a detached document only to READ text out of it (file importers). A DOMParser document has
 * no browsing context: nothing in it runs or loads, and none of its nodes are moved into the page.
 */
const PARSE_ONLY: Array<{ file: string; reason: string }> = [
  { file: 'components/powercards/omnichronFormat.ts', reason: 'reads card text out of an imported file' },
  { file: 'utils/importDnd4e.ts', reason: 'reads an imported .dnd4e XML file' },
  { file: 'utils/partFile.ts', reason: 'reads an imported .part XML file' },
];

interface Sink { file: string; line: number; text: string; kind: string }

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function findSinks(): Sink[] {
  const out: Sink[] = [];
  const add = (file: string, text: string, re: RegExp, kind: string) => {
    for (const m of text.matchAll(re)) out.push({ file, line: lineOf(text, m.index ?? 0), text: m[0], kind });
  };
  for (const { file, text } of FILES) {
    // Vue bindings that write markup.
    add(file, text, /\bv-html\s*=\s*"[^"]*"/g, 'v-html');
    add(file, text, /(?:\bv-bind)?:inner-?html\s*=\s*"[^"]*"/gi, 'innerHTML binding');
    add(file, text, /(?:\bv-bind)?:srcdoc\s*=\s*"[^"]*"/gi, 'srcdoc binding');
    // DOM writes (reads such as `el.innerHTML || ''` are fine and not matched).
    add(file, text, /\.(?:innerHTML|outerHTML)\s*\+?=(?!=)[^;\n]*/g, 'innerHTML write');
    add(file, text, /\binnerHTML\s*:\s*[^,}\n]*/g, 'innerHTML prop');
    add(file, text, /\.insertAdjacentHTML\s*\([^\n]*/g, 'insertAdjacentHTML');
    add(file, text, /\bdocument\.write(?:ln)?\s*\([^\n]*/g, 'document.write');
    add(file, text, /\.createContextualFragment\s*\([^\n]*/g, 'createContextualFragment');
    add(file, text, /\.srcdoc\s*=(?!=)[^;\n]*/g, 'srcdoc write');
    add(file, text, /\.setHTMLUnsafe\s*\([^\n]*|\bparseHTMLUnsafe\s*\([^\n]*/g, 'setHTMLUnsafe');
  }
  return out;
}

/** The sink's value goes through safeHtml(…) first. */
function sanitised(s: Sink): boolean {
  if (s.kind === 'v-html' || s.kind === 'innerHTML binding' || s.kind === 'srcdoc binding') {
    const expr = s.text.slice(s.text.indexOf('"') + 1, -1).trim();
    return expr.startsWith('safeHtml(') && expr.endsWith(')');
  }
  const value = s.text.replace(/^[^=(:]*[=(:]\s*/, '').trim();
  return value.startsWith('safeHtml(');
}

test('the sink scan finds the sinks it is meant to find (it is not silently matching nothing)', () => {
  const kinds = new Set(findSinks().map(s => s.kind));
  assert.ok(kinds.has('v-html'), 'expected at least one v-html in the client');
  assert.ok(FILES.length > 500, `read only ${FILES.length} files under packages/client/src`);
});

test('every v-html and every other markup sink in the client goes through safeHtml or is a listed constant', () => {
  const bad: string[] = [];
  const used = new Set<string>();
  for (const s of findSinks()) {
    if (sanitised(s)) continue;
    const allowed = ALLOWED.find(a => a.file === s.file && s.text === a.match);
    if (allowed) { used.add(`${allowed.file}|${allowed.match}`); continue; }
    bad.push(`${s.file}:${s.line} (${s.kind}) ${s.text.slice(0, 160)}`);
  }
  assert.deepEqual(bad, [], `markup sinks without safeHtml(…):\n  ${bad.join('\n  ')}`);
  // A stale allow-list entry is a hole waiting for new code: every entry must still match something.
  const stale = ALLOWED.filter(a => !used.has(`${a.file}|${a.match}`)).map(a => `${a.file}: ${a.match}`);
  assert.deepEqual(stale, [], `allow-list entries that no longer match anything:\n  ${stale.join('\n  ')}`);
});

test('DOMParser appears only in the importers that read text out of a file the user opened', () => {
  const found = FILES.filter(f => /\bnew\s+DOMParser\s*\(/.test(f.text)).map(f => f.file).sort();
  const listed = PARSE_ONLY.map(p => p.file).sort();
  assert.deepEqual(found, listed, 'a new DOMParser use: if it only reads text, add it to PARSE_ONLY with the reason');
});

test('safeHtml is the sanitiser the sinks call: it is built on DOMPurify and fails closed without a DOM', () => {
  const util = FILES.find(f => f.file === 'utils/safeHtml.ts');
  assert.ok(util, 'packages/client/src/utils/safeHtml.ts is missing');
  assert.match(util.text, /from 'dompurify'/);
  assert.match(util.text, /escapeHtml\(input\)/, 'without a DOM the input must come back escaped, not as given');
});

test('the client has no other sanitiser bypasses: no RETURN_DOM_IMPORT, no dangerouslySetInnerHTML', () => {
  const hits = FILES.filter(f => /dangerouslySetInnerHTML|RETURN_DOM_IMPORT/.test(f.text)).map(f => f.file);
  assert.deepEqual(hits, []);
});
