/**
 * The site's identity lives in settings (packages/server/src/site.ts, functions/site.js, packages/client/src/site.ts
 * and the environment files), never in product code. This guard reads the source of the server, the client (its page
 * shell, build configuration and public files included), the shared rules code, the functions and the bot, and fails on
 * any line that names the live site's address, its Firebase project, its Discord invite, or its Discord application or
 * server — so a copy of the code run by someone else cannot point at them.
 *
 * The whole text is searched, comments included: telling a comment from code by pattern is easy to get wrong, and a
 * guard that skips too much passes when it should not. A comment says "the site" or "the live site" instead.
 *
 * A file that has to name the site (release notes and other prose about the project) goes on ALLOWED with a reason.
 *
 * Run: node --import tsx --test tests/unit/site-identity-guard.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** What may not appear, by pattern. */
const FORBIDDEN: Array<{ what: string; re: RegExp }> = [
  { what: 'the live site\'s address', re: /heroic4e\\*\.com/i },
  { what: 'the live Firebase project id', re: /heroic4e-2cd02/i },
  { what: 'a Discord invite link', re: /discord\\*\.gg\\*\//i },
];

/** What may not appear, by fingerprint: the live Discord application and server ids. They are kept as SHA-256 hashes
 *  so this file does not spell them out; every run of 17 to 20 digits in the text is hashed and compared. */
const FORBIDDEN_ID_HASHES: Record<string, string> = {
  c0872e7c4139f0f0b1051514e8ab1d4a084a8e4ffe57d440f7d759591fd220fd: 'a live Discord id',
  '2f6d80d8924a3722fe79c8f5e27d11f90078d2adbb75dca7ddfcaf1dd8cf0d6a': 'a live Discord id',
};
const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');

/** Files that may name the site, each with the reason. Paths are relative to the repository, with forward slashes. */
const ALLOWED: Record<string, string> = {
  'packages/client/src/data/changelog.ts': 'release notes: prose about past releases of the live site, never edited after release',
};

/** Folders and single files searched. */
const SCAN = [
  'packages/server/src',
  'packages/client/src',
  'packages/client/public',
  'packages/client/index.html',
  'packages/client/vite.config.ts',
  'packages/shared/src',
  'functions',
  'bot',
];
const SKIP_DIRS = new Set(['node_modules', 'dist', '.git']);
/** Text files. The environment files (functions/.env.<project>) hold the settings themselves and are not searched. */
const TEXT = /\.(ts|tsx|js|mjs|cjs|vue|sh|html|service|txt|webmanifest|json|css|svg|xml|md)$/;

function files(path: string): string[] {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return TEXT.test(path) ? [path] : [];
  const out: string[] = [];
  for (const d of readdirSync(path, { withFileTypes: true })) {
    if (SKIP_DIRS.has(d.name)) continue;
    const child = join(path, d.name);
    if (d.isDirectory()) out.push(...files(child));
    else if (TEXT.test(d.name)) out.push(child);
  }
  return out;
}

/** The file's text, or null when it went away between the listing and the read (an editor's save in progress). */
function readOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
}

/** Every forbidden thing in a text: its line (from 1) and what it is. */
export function forbiddenIn(text: string): Array<{ line: number; what: string }> {
  const found: Array<{ line: number; what: string }> = [];
  text.split('\n').forEach((line, i) => {
    for (const f of FORBIDDEN) if (f.re.test(line)) found.push({ line: i + 1, what: f.what });
    for (const m of line.matchAll(/\d{17,20}/g)) {
      const what = FORBIDDEN_ID_HASHES[sha256(m[0])];
      if (what) found.push({ line: i + 1, what });
    }
  });
  return found;
}

test('the search finds a mention wherever it stands: code, a string, a comment, a template', () => {
  const address = ['heroic4e', 'com'].join('.');
  const project = ['heroic4e', '2cd02'].join('-');
  const invite = ['discord', 'gg/abc'].join('.');
  const cases = [
    `const u = 'https://${address}/x';`,
    `// see ${address}`,
    `/* ${address} */ const b = 1;`,
    ` * Exported from ${address}`,
    `<p>Tip // see ${address}</p>`,
    `<input accept="image/*"> <a href="https://${address}">x</a>`,
    `foo('a // b', 'https://${address}/x')`,
    `const re = /${address.replace('.', '\\.')}/;`,
    `const p = '${project}';`,
    `<a href="https://${invite}">Discord</a>`,
  ];
  for (const c of cases) assert.equal(forbiddenIn(c).length >= 1, true, `not found in: ${c.replace(address, '<address>')}`);
  assert.deepEqual(forbiddenIn("const a = 'https://tabletop.example/y';\nconst n = 12345678901234567890;"), []);
  // A line number is the mention's own line.
  assert.deepEqual(forbiddenIn(`ok\nok\n// ${address}`).map(f => f.line), [3]);
});

test('product code names no live site address, Firebase project, Discord invite or Discord id', () => {
  const found: string[] = [];
  let searched = 0;
  for (const top of SCAN) {
    for (const path of files(join(ROOT, top))) {
      const rel = relative(ROOT, path).split(sep).join('/');
      if (ALLOWED[rel]) continue;
      const text = readOrNull(path);
      if (text === null) continue;
      searched++;
      for (const f of forbiddenIn(text)) found.push(`${rel}:${f.line} names ${f.what}`);
    }
  }
  assert.ok(searched > 500, `only ${searched} files searched: the folders moved, update SCAN`);
  assert.deepEqual(found, [], `Read these from the site settings (site.ts / functions/site.js) instead; in a comment say "the site":\n${found.join('\n')}`);
});

test('every allowed file still exists and still needs its exemption', () => {
  for (const rel of Object.keys(ALLOWED)) {
    const text = readFileSync(join(ROOT, rel), 'utf8');
    assert.ok(forbiddenIn(text).length > 0, `${rel} no longer names the site: take it off ALLOWED`);
  }
});
