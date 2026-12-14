import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The published developer docs stay honest.
 *
 * For every file in PUBLISHED_DOCS:
 *   (a) every repository path written in backticks, and every markdown link target, exists in the tree;
 *   (b) every `npm run <name>` names a script in the root package.json (or in the package named by --prefix);
 *   (c) no doc names a path in a folder that is not published;
 *   (d) every relative link between docs resolves.
 *
 * What counts as a path is decided by rule, not by a list:
 *   - fenced code blocks are skipped for (a) (they hold code samples, not paths);
 *   - a backticked span is a path only if it has no spaces and holds a slash, or is a file name with a known extension;
 *   - spans with placeholders or wildcards (`<`, `>`, `{`, `}`, `*`, `:`, `$`, `|`, `?`) and spans that start with
 *     `/`, `@`, `.` + letter, `http` or `-` are not paths;
 *   - a path that does not start at the repository root may be shorthand (`combat/setup.ts` for
 *     `packages/shared/src/combat/setup.ts`): it passes if some file or folder in the tree ends with it;
 *   - a path that git ignores (made on the reader's own machine) is not checked;
 *   - files in unpublished folders never satisfy a path;
 *   - a bare markdown file name (`DATA.md`) means a top-level document: it must be at the root or in docs/.
 *
 * Check (a) asks git which files belong to the tree and which paths it ignores. In a copy that is not a git checkout
 * (a downloaded archive), or where git lists none of the copy's files, it is skipped, with that reason; the other
 * checks read the files themselves and still run.
 *
 * A file that is made on the reader's machine (the start-up data, a local settings file) is named by its full path,
 * so that git's ignore rules answer for it: a bare file name is looked up in the tree and fails where the file is
 * not there.
 */

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

const PUBLISHED_DOCS = [
  'README.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'NOTICE.md',
  'CODE_OF_CONDUCT.md',
  'docs/ARCHITECTURE.md',
  'docs/GLOSSARY.md',
  'docs/ENGINE.md',
  'docs/TESTING.md',
  'docs/DATA.md',
  'docs/INTERPRETER-ARCHITECTURE.md',
  'docs/INTERPRETER-EDGE-CASES.md',
  'docs/DISCORD-BOT.md',
  'docs/foundry-export-macro.md',
  'docs/SELF-HOSTING.md',
];

/**
 * What a person is shown when they open an issue or a pull request. Checks (a) and (c) run over these as over the
 * docs; the last test in this file holds what is particular to them.
 */
const ISSUE_FORMS = ['config.yml', '1-bug.yml', '2-data-correction.yml', '3-proposal.yml'];
const PUBLISHED_FORMS = ['.github/PULL_REQUEST_TEMPLATE.md', ...ISSUE_FORMS.map((f) => `.github/ISSUE_TEMPLATE/${f}`)];

const UNPUBLISHED_PREFIXES = ['plans/', 'rules-compiler/', 'scripts/qa-tmp/', '.claude/'];

/**
 * Top-level files the docs point to that are not in the tree yet. While one is absent, a name or a link that points to
 * it is listed by the last test instead of failing checks (a) and (d); mark that test `todo` for as long as a name is
 * here, and take the name out once its file exists.
 * Nothing is pending: `LICENSE` is in the tree since the maintainers confirmed the licence, and is checked like every
 * other path.
 */
const TOP_LEVEL_PENDING = new Set<string>();

const UNPUBLISHED = /(?:^|[\s`'"(\[])(?:\.\/)?(plans|rules-compiler|scripts\/qa-tmp|\.claude)\//m;

const FILE_EXT = /\.(?:ts|mts|js|mjs|cjs|vue|json|md|sql|yml|yaml|rules|html|css|txt|sh|toml)$/;

const PLACEHOLDER = /[<>{}*:$|?\s]/;

/**
 * What git lists for the tree (tracked + untracked, not ignored), or null where git cannot say: this copy is not a
 * git checkout, or git lists none of its files (a copy unpacked in a folder that another repository ignores).
 */
function gitFiles(): string | null {
  try {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return out.trim() ? out : null;
  } catch {
    return null;
  }
}

const GIT_FILES = gitFiles();
const NEEDS_GIT: false | string = GIT_FILES === null
  ? 'git cannot list this tree (not a git checkout): this check asks git which files belong to the tree'
  : false;

/** Every file and folder in the tree that git knows about or would add. Empty where git cannot be asked. */
function treeEntries(): { files: Set<string>; dirs: Set<string> } {
  const out = GIT_FILES ?? '';
  const files = new Set<string>();
  const dirs = new Set<string>();
  for (const line of out.split('\n')) {
    const p = line.trim();
    if (!p) continue;
    if (!existsSync(join(ROOT, p))) continue; // deleted in the working tree
    files.add(p);
    const parts = p.split('/');
    for (let i = 1; i < parts.length; i += 1) dirs.add(parts.slice(0, i).join('/'));
  }
  return { files, dirs };
}

const TREE = treeEntries();
const ALL_PATHS = [...TREE.files, ...TREE.dirs].filter((e) => !UNPUBLISHED_PREFIXES.some((u) => (e + '/').startsWith(u)));

function existsInTree(raw: string): boolean {
  const p = raw.replace(/^\.\//, '').replace(/\/+$/, '');
  if (!p) return true;
  if (/^[^/]+\.md$/.test(p)) return TREE.files.has(p) || TREE.files.has(`docs/${p}`);
  if (TREE.files.has(p) || TREE.dirs.has(p)) return true;
  const suffix = '/' + p;
  return ALL_PATHS.some((e) => e.endsWith(suffix));
}

/** A path that git ignores is made on the reader's machine (a local database folder, a build output): not checked. */
function ignoredByGit(raw: string): boolean {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', raw], { cwd: ROOT, stdio: 'ignore' });
    return true; // exit 0: ignored
  } catch {
    return false;
  }
}

/**
 * The text with its fenced code blocks emptied. Their line breaks stay, so a line number counted in the result is
 * the file's own line; a fence indented inside a list item counts too.
 */
function stripFences(text: string): string {
  return text.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, (block) => block.replace(/[^\n]/g, ''));
}

function lineOf(text: string, index: number): number {
  return text.slice(0, index).split('\n').length;
}

function looksLikePath(span: string): boolean {
  if (PLACEHOLDER.test(span)) return false;
  if (/^(?:\/|@|-|https?)/.test(span)) return false;
  if (/^\.[A-Za-z]/.test(span) && !span.includes('/')) return false; // `.dnd4e`, `.part`, `.mts`
  if (!/^[\w.@\-/[\]]+$/.test(span)) return false;
  if (span.includes('/')) {
    const last = span.replace(/\/+$/, '').split('/').pop() ?? '';
    // A slash makes it a path when it names a file, a folder (trailing slash), or starts at a root entry.
    if (FILE_EXT.test(last) || span.endsWith('/')) return true;
    const first = span.split('/')[0];
    return first.length > 0 && existsSync(join(ROOT, first)) && statSync(join(ROOT, first)).isDirectory();
  }
  return FILE_EXT.test(span) && !/^\d/.test(span);
}

function readDoc(rel: string): string {
  return readFileSync(join(ROOT, rel), 'utf8');
}

const rootScripts = new Set(Object.keys(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts ?? {}));

function scriptsOf(dir: string): Set<string> {
  const pkg = join(ROOT, dir, 'package.json');
  if (!existsSync(pkg)) return new Set();
  return new Set(Object.keys(JSON.parse(readFileSync(pkg, 'utf8')).scripts ?? {}));
}

test('every published doc exists', () => {
  for (const doc of [...PUBLISHED_DOCS, ...PUBLISHED_FORMS]) assert.ok(existsSync(join(ROOT, doc)), `${doc} is missing`);
});

test('(a) every repository path in backticks exists in the tree', { skip: NEEDS_GIT }, () => {
  const missing: string[] = [];
  let checked = 0;
  for (const doc of [...PUBLISHED_DOCS, ...PUBLISHED_FORMS]) {
    const text = stripFences(readDoc(doc));
    for (const m of text.matchAll(/`([^`\n]+)`/g)) {
      const span = m[1].trim();
      if (!looksLikePath(span)) continue;
      checked += 1;
      if (existsInTree(span) || ignoredByGit(span) || TOP_LEVEL_PENDING.has(span)) continue;
      missing.push(`${doc}:${lineOf(text, m.index ?? 0)} \`${span}\``);
    }
  }
  assert.ok(checked > 50, `expected the docs to name many paths, found ${checked}`);
  assert.deepEqual(missing, [], `paths named in the docs that are not in the tree:\n${missing.join('\n')}`);
});

test('(a, d) every relative markdown link resolves', () => {
  const broken: string[] = [];
  for (const doc of PUBLISHED_DOCS) {
    const text = stripFences(readDoc(doc));
    for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1];
      if (/^(?:[a-z]+:|#)/i.test(target)) continue; // http:, https:, mailto:, in-page anchors
      const path = decodeURI(target.split('#')[0]);
      if (!path) continue;
      const abs = path.startsWith('/') ? join(ROOT, path) : join(ROOT, dirname(doc), path);
      const rel = posix.normalize(abs.slice(ROOT.length + 1).split('\\').join('/'));
      if (TOP_LEVEL_PENDING.has(rel)) continue; // listed by the last test
      if (!existsSync(abs) || rel.startsWith('..')) broken.push(`${doc}:${lineOf(text, m.index ?? 0)} (${target})`);
    }
  }
  assert.deepEqual(broken, [], `links that do not resolve:\n${broken.join('\n')}`);
});

test('(b) every `npm run <name>` exists', () => {
  const unknown: string[] = [];
  for (const doc of PUBLISHED_DOCS) {
    const text = readDoc(doc);
    for (const m of text.matchAll(/npm run ([\w:.-]+)((?:[ \t]+[^\s`]+)*)/g)) {
      const name = m[1].replace(/[.:]+$/, '');
      const prefix = /--prefix[ \t]+([^\s`]+)/.exec(m[2] ?? '');
      const scripts = prefix ? scriptsOf(prefix[1]) : rootScripts;
      if (!scripts.has(name)) unknown.push(`${doc}:${lineOf(text, m.index ?? 0)} npm run ${name}`);
    }
  }
  assert.deepEqual(unknown, [], `npm scripts named in the docs that do not exist:\n${unknown.join('\n')}`);
});

test('(c) no doc names a path in a folder that is not published', () => {
  const named: string[] = [];
  for (const doc of [...PUBLISHED_DOCS, ...PUBLISHED_FORMS]) {
    const lines = readDoc(doc).split('\n');
    lines.forEach((line, i) => {
      const m = UNPUBLISHED.exec(line);
      if (m) named.push(`${doc}:${i + 1} (${m[1]}/)`);
    });
  }
  assert.deepEqual(named, [], `docs that name unpublished folders:\n${named.join('\n')}`);
});

test('top-level files the docs point to exist', () => {
  // The licence and the notice are what every "see LICENSE" in the docs relies on: they are in the tree itself.
  for (const file of ['LICENSE', 'NOTICE.md']) assert.ok(existsSync(join(ROOT, file)), `${file} is missing from the tree`);
  // Either line ending: a checkout that converts text files writes this one with CRLF.
  assert.match(readFileSync(join(ROOT, 'LICENSE'), 'utf8'), /^MIT License\r?\n\r?\nCopyright \(c\) \d{4} The Heroic 4e contributors\r?\n/);
  const absent: string[] = [];
  for (const doc of PUBLISHED_DOCS) {
    const text = stripFences(readDoc(doc));
    for (const m of text.matchAll(/`([^`\n]+)`/g)) {
      const span = m[1].trim();
      if (TOP_LEVEL_PENDING.has(span) && !existsSync(join(ROOT, span))) absent.push(`${doc}:${lineOf(text, m.index ?? 0)} ${span}`);
    }
    for (const m of text.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const path = decodeURI(m[1].split('#')[0]);
      if (!path || /^(?:[a-z]+:|#)/i.test(m[1]) || path.startsWith('/')) continue;
      const rel = posix.normalize(posix.join(dirname(doc).split('\\').join('/'), path));
      if (TOP_LEVEL_PENDING.has(rel) && !existsSync(join(ROOT, rel))) absent.push(`${doc}:${lineOf(text, m.index ?? 0)} (${m[1]})`);
    }
  }
  assert.deepEqual(absent, [], `top-level files named or linked but not in the tree yet:\n${absent.join('\n')}`);
});

test('the issue forms send players, security reports and data corrections to the right place', () => {
  const read = (name: string): string => readDoc(`.github/ISSUE_TEMPLATE/${name}`);

  // The folder holds the listed forms and nothing else: a form GitHub shows that this test does not read would go
  // unchecked.
  assert.deepEqual(readdirSync(join(ROOT, '.github/ISSUE_TEMPLATE')).sort(), [...ISSUE_FORMS].sort());

  const forms = ISSUE_FORMS.filter((f) => f !== 'config.yml');
  for (const form of forms) {
    const text = read(form);
    assert.ok(!text.includes('\t'), `${form}: a tab (YAML wants spaces)`);
    for (const key of ['name', 'description', 'body']) assert.match(text, new RegExp(`^${key}:`, 'm'), `${form}: no ${key}`);
    // GitHub refuses a form with nothing to fill in, and one where two fields share an id.
    assert.match(text, /^  - type: (?:textarea|input|dropdown)\r?$/m, `${form}: no field a person fills in`);
    const ids = [...text.matchAll(/^    id: (\S+)\r?$/gm)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${form}: an id is used twice`);
  }

  // Only the forms are offered. A blank issue would skip the lines that send players and security reports elsewhere.
  const config = read('config.yml');
  assert.match(config, /^blank_issues_enabled: false\r?$/m);
  // The first link is the hosted site's own tracker, where a player's report belongs.
  assert.match(config, /^    url: https:\/\/[^\s/]+\/bugs\r?$/m);

  const bug = read('1-bug.yml');
  assert.match(bug, /bug button/, 'the bug form no longer sends players to the app');
  assert.match(bug, /`SECURITY\.md`/, 'the bug form no longer sends security problems to SECURITY.md');
  assert.match(bug, /data correction form/);
  assert.match(bug, /This is not a security problem\./);

  const data = read('2-data-correction.yml');
  assert.match(data, /Quote only the line you are correcting/);
  assert.match(data, /A correction without a source cannot be checked/);

  // GitHub drops a label the repository does not have, and says nothing. `bug` and `enhancement` come with every new
  // repository; `data` has to be made in the repository's own label list.
  const labels = forms.flatMap((f) => [...read(f).matchAll(/^labels: \[(.*)\]\r?$/gm)]
    .flatMap((m) => m[1].split(',').map((s) => s.trim().replace(/^"|"$/g, ''))));
  assert.deepEqual([...new Set(labels)].sort(), ['bug', 'data', 'enhancement']);

  // The pull request text keeps the four things that cannot be merged, and the licence sentence.
  const pr = readDoc('.github/PULL_REQUEST_TEMPLATE.md');
  for (const line of [/No game text beyond/, /AI-generated/, /No keys, tokens, passwords/, /cites its source/, /under the MIT licence \(`LICENSE`\)/]) {
    assert.match(pr, line);
  }
});
