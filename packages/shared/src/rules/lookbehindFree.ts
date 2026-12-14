/**
 * 0.8.351 (O-OPS-B, Safari 16.0–16.3): regex lookbehind without lookbehind.
 *
 * Safari before 16.4 (iOS before 16.4) cannot PARSE a lookbehind group — `(?<=…)` / `(?<!…)` — in a regex literal,
 * so every chunk that carried one failed to load and its route rendered blank (12 chunks on the 0.8.350 build:
 * the rules grammar, the sheet's power cards, the VTT, the entry page and modal…). No compiler lowers a lookbehind.
 *
 * `LookbehindFree` is a `RegExp` (it extends one, so `split`, `replace`, `matchAll`, `match`, `search`, `test` and
 * `exec` all take it where they took the old regex) whose lookbehinds are plain functions run on the text before a
 * candidate position. It is built from ALTERNATIVES, each a lookbehind-free body plus the test that stood in front of
 * it; at every position the alternatives are tried in order, as the old regex's top-level alternation was, and the
 * leftmost position wins. So `/(?:^|(?<=[.!?]\s))When …/i` is `guarded(/When …/i, either(atStart, behind(/[.!?]\s$/i, 2)))`
 * and matches exactly what the old one matched, at the same index, with the same groups.
 *
 * `source` gives back the old pattern (lookbehind and all) so a test can hold the two side by side; nothing in the app
 * should copy it into a new RegExp (that would bring the lookbehind back) — use `withFlags`.
 *
 * Keep the characters "(?<" followed by "=" or "!" out of this file's code: scripts/check-no-lookbehind.mjs fails the
 * build on them in any client chunk, and the reconstruction below assembles them at run time.
 */

/** A test on the text that ends at `at` — a lookbehind's stand-in. `source` is the lookbehind it stands for. */
export interface Before {
  readonly source: string;
  /** The regexes it tests with (their `i` flag must agree with the body's; checked when a matcher is built). */
  readonly regexes: readonly RegExp[];
  test(text: string, at: number): boolean;
}

// "(?<" — built from char codes so no bundler folds it into a literal the chunk check would flag.
const LB_OPEN = String.fromCharCode(40, 63, 60);

function mk(source: string, regexes: readonly RegExp[], test: (text: string, at: number) => boolean): Before {
  return { source, regexes, test };
}

function bodyOf(re: RegExp): string {
  if (!re.source.endsWith('$')) throw new Error(`lookbehindFree: a behind() regex must end in $: /${re.source}/`);
  return re.source.slice(0, -1);
}

function windowTest(re: RegExp, reach: number): (text: string, at: number) => boolean {
  if (re.global || re.sticky) throw new Error('lookbehindFree: a behind() regex must not be global or sticky');
  if (!(reach > 0)) throw new Error('lookbehindFree: reach must be positive (Infinity for an unbounded lookbehind)');
  return (text, at) => re.test(reach === Infinity || at <= reach ? text.slice(0, at) : text.slice(at - reach, at));
}

/**
 * `(?<=X)`: `re` is X anchored with `$`. `reach` is how far back it may look: more than the longest text X can match
 * (one more when X starts with `\b`, which needs the character before), or Infinity when X is unbounded (`\s*`, `\s+`).
 */
export function behind(re: RegExp, reach: number): Before {
  const t = windowTest(re, reach);
  return mk(`${LB_OPEN}=${bodyOf(re)})`, [re], t);
}

/** `(?<!X)` — see `behind`. */
export function notBehind(re: RegExp, reach: number): Before {
  const t = windowTest(re, reach);
  return mk(`${LB_OPEN}!${bodyOf(re)})`, [re], (text, at) => !t(text, at));
}

/** `(?<=[…])` for a one-character class `cls` (e.g. /[.!?]/): the character before `at` is one of them. */
export function afterChar(cls: RegExp): Before {
  if (cls.global || cls.sticky) throw new Error('lookbehindFree: afterChar() takes a plain one-character class');
  return mk(`${LB_OPEN}=${cls.source})`, [cls], (text, at) => at > 0 && cls.test(text[at - 1]));
}

/** `^` (no `m` flag): the very start of the text. */
export const atStart: Before = mk('^', [], (_text, at) => at === 0);
/** `(?!^)`: anywhere but the start. */
export const notAtStart: Before = mk('(?!^)', [], (_text, at) => at !== 0);

/** `(?:A|B|…)` of zero-width tests: any of them. */
export function either(...tests: Before[]): Before {
  return mk(`(?:${tests.map(b => b.source).join('|')})`, tests.flatMap(b => b.regexes), (text, at) => tests.some(b => b.test(text, at)));
}

/** `AB…` of zero-width tests: all of them. */
export function both(...tests: Before[]): Before {
  return mk(tests.map(b => b.source).join(''), tests.flatMap(b => b.regexes), (text, at) => tests.every(b => b.test(text, at)));
}

/** One alternative: a lookbehind-free body and the test that stood in front of it (none = always). */
export type Alt = readonly [body: RegExp, before?: Before];

interface Prepared { body: RegExp; g: RegExp; y: RegExp; before?: Before }

const CASE_SENSITIVE_TEXT = /[A-Za-z]/;
function hasLetters(re: RegExp): boolean {
  // letters outside escapes (\b, \s, \d, \w … are not text) decide whether the `i` flag matters
  return CASE_SENSITIVE_TEXT.test(re.source.replace(/\\./g, ''));
}

function prepare(alts: readonly Alt[]): Prepared[] {
  if (alts.length === 0) throw new Error('lookbehindFree: at least one alternative');
  return alts.map(([body, before]) => {
    if (body.multiline) throw new Error('lookbehindFree: the m flag is not supported (atStart means the text start)');
    for (const r of before?.regexes ?? []) {
      if (r.ignoreCase !== body.ignoreCase && hasLetters(r)) {
        throw new Error(`lookbehindFree: /${r.source}/ must carry the same i flag as its body /${body.source}/`);
      }
    }
    const base = body.flags.replace(/[gy]/g, '');
    return { body, g: new RegExp(body.source, `${base}g`), y: new RegExp(body.source, `${base}y`), before };
  });
}

/** The leftmost match at or after `from`; at one position the alternatives are tried in order. */
function matchFrom(text: string, alts: readonly Prepared[], from: number): RegExpExecArray | null {
  if (alts.length === 1) {
    const { g, before } = alts[0];
    let q = from;
    while (q <= text.length) {
      g.lastIndex = q;
      const m = g.exec(text);
      if (!m) return null;
      if (!before || before.test(text, m.index)) return m;
      q = m.index + 1;
    }
    return null;
  }
  // each alternative's next unguarded match at or after q; the earliest position is tried, in alternative order
  const next: Array<RegExpExecArray | null | undefined> = new Array(alts.length);
  let q = from;
  while (q <= text.length) {
    let best = Infinity;
    for (let i = 0; i < alts.length; i++) {
      let m = next[i];
      if (m === undefined || (m !== null && m.index < q)) {
        const g = alts[i].g;
        g.lastIndex = q;
        m = g.exec(text);
        next[i] = m;
      }
      if (m && m.index < best) best = m.index;
    }
    if (best === Infinity) return null;
    for (let i = 0; i < alts.length; i++) {
      const m = next[i];
      const before = alts[i].before;
      if (m && m.index === best && (!before || before.test(text, best))) return m;
    }
    q = best + 1;
  }
  return null;
}

/** A match that starts exactly at `at` (the sticky case). */
function matchHere(text: string, alts: readonly Prepared[], at: number): RegExpExecArray | null {
  if (at > text.length) return null;
  for (const { y, before } of alts) {
    if (before && !before.test(text, at)) continue;
    y.lastIndex = at;
    const m = y.exec(text);
    if (m) return m;
  }
  return null;
}

/** ECMAScript GetSubstitution: `$$`, `$&`, `` $` ``, `$'`, `$n`, `$nn`, `$<name>`. */
function substitute(replacement: string, m: RegExpExecArray, str: string): string {
  const pos = m.index;
  const matched = m[0];
  const tail = pos + matched.length;
  const caps = m.length - 1;
  let out = '';
  for (let i = 0; i < replacement.length; i++) {
    const c = replacement[i];
    if (c !== '$' || i + 1 >= replacement.length) { out += c; continue; }
    const n = replacement[i + 1];
    if (n === '$') { out += '$'; i++; continue; }
    if (n === '&') { out += matched; i++; continue; }
    if (n === '`') { out += str.slice(0, pos); i++; continue; }
    if (n === "'") { out += str.slice(tail); i++; continue; }
    if (n >= '0' && n <= '9') {
      const d2 = replacement[i + 2];
      const two = d2 !== undefined && d2 >= '0' && d2 <= '9' ? parseInt(n + d2, 10) : -1;
      const one = parseInt(n, 10);
      if (two >= 1 && two <= caps) { out += m[two] ?? ''; i += 2; continue; }
      if (one >= 1 && one <= caps) { out += m[one] ?? ''; i += 1; continue; }
      out += '$';
      continue;
    }
    if (n === '<' && m.groups) {
      const close = replacement.indexOf('>', i + 2);
      if (close >= 0) { out += m.groups[replacement.slice(i + 2, close)] ?? ''; i = close; continue; }
    }
    out += '$';
  }
  return out;
}

type Replacer = (substring: string, ...args: any[]) => string;

const PREPARED = new WeakMap<readonly Alt[], Prepared[]>();

/** tests/unit/lookbehind-free.test.ts sets this Set before it imports the app's modules, to hold every matcher they
 *  build up against the old regex it stands for. Unset (the app), nothing is kept. */
const SEEN = (globalThis as { __h4eLookbehindFreeSeen?: Set<LookbehindFree> }).__h4eLookbehindFreeSeen;

/**
 * A regex with its lookbehinds run as functions (see the module comment). Only the `g` and `y` flags belong to the
 * matcher; every other flag lives on the alternatives' bodies.
 */
export class LookbehindFree extends RegExp {
  readonly alts: readonly Alt[];
  private readonly prepared: Prepared[];

  constructor(alts: readonly Alt[], flags = '') {
    super('(?:)', flags.replace(/[^gy]/g, ''));
    this.alts = alts;
    // The compiled clones carry no state between calls (every search sets lastIndex first), so copies made by
    // `withFlags` and `matchAll` share them.
    let prepared = PREPARED.get(alts);
    if (!prepared) { prepared = prepare(alts); PREPARED.set(alts, prepared); }
    this.prepared = prepared;
    SEEN?.add(this);
  }

  /** The same matcher with other `g` / `y` flags (the replacement for `new RegExp(re.source, flags)`). */
  withFlags(flags: string): LookbehindFree {
    return new LookbehindFree(this.alts, flags);
  }

  /** The pattern this stands for, lookbehinds included — for tests and messages, never to build a RegExp from.
   *  (`source` itself returns the same: it is redefined on the prototype below, as the lib types it a property.) */
  get originalSource(): string {
    return this.alts.map(([body, before]) => `${before?.source ?? ''}${body.source}`).join('|');
  }

  /** The old regex's flags: the bodies' flags (they agree) plus this matcher's g / y. */
  get originalFlags(): string {
    const own = this.alts[0][0].flags.replace(/[gy]/g, '');
    return [...new Set(`${own}${this.global ? 'g' : ''}${this.sticky ? 'y' : ''}`)].sort().join('');
  }

  override exec(text: string): RegExpExecArray | null {
    const str = String(text);
    const keep = this.global || this.sticky;
    const from = keep ? this.lastIndex : 0;
    if (from > str.length) { if (keep) this.lastIndex = 0; return null; }
    const m = this.sticky ? matchHere(str, this.prepared, from) : matchFrom(str, this.prepared, from);
    if (!m) { if (keep) this.lastIndex = 0; return null; }
    if (keep) this.lastIndex = m.index + m[0].length;
    return m;
  }

  override test(text: string): boolean {
    return this.exec(text) !== null;
  }

  override [Symbol.split](text: string, limit?: number): string[] {
    const str = String(text);
    const lim = limit === undefined ? 0xFFFFFFFF : limit >>> 0;
    const out: string[] = [];
    if (lim === 0) return out;
    const size = str.length;
    if (size === 0) return matchHere(str, this.prepared, 0) ? out : [str];
    let p = 0;
    let q = 0;
    while (q < size) {
      const m = matchFrom(str, this.prepared, q);
      if (!m || m.index >= size) break;
      q = m.index;
      const e = Math.min(q + m[0].length, size);
      if (e === p) { q += 1; continue; }
      out.push(str.slice(p, q));
      if (out.length === lim) return out;
      for (let i = 1; i < m.length; i++) {
        out.push(m[i] as string);
        if (out.length === lim) return out;
      }
      p = e;
      q = p;
    }
    out.push(str.slice(p));
    return out;
  }

  override [Symbol.replace](text: string, replaceValue: string): string;
  override [Symbol.replace](text: string, replacer: Replacer): string;
  override [Symbol.replace](text: string, replace: string | Replacer): string {
    const str = String(text);
    const results: RegExpExecArray[] = [];
    if (this.global) {
      this.lastIndex = 0;
      for (;;) {
        const m = this.exec(str);
        if (!m) break;
        results.push(m);
        if (m[0] === '') this.lastIndex += 1;
      }
    } else {
      const m = this.exec(str);
      if (m) results.push(m);
    }
    let out = '';
    let next = 0;
    for (const m of results) {
      const pos = Math.max(Math.min(m.index, str.length), 0);
      let rep: string;
      if (typeof replace === 'function') {
        const args: unknown[] = [...m, pos, str];
        if (m.groups) args.push(m.groups);
        rep = String((replace as (...a: unknown[]) => string)(...args));
      } else {
        rep = substitute(replace, m, str);
      }
      if (pos >= next) {
        out += str.slice(next, pos) + rep;
        next = pos + m[0].length;
      }
    }
    return next >= str.length ? out : out + str.slice(next);
  }

  override [Symbol.match](text: string): RegExpMatchArray | null {
    const str = String(text);
    if (!this.global) return this.exec(str);
    this.lastIndex = 0;
    const all: string[] = [];
    for (;;) {
      const m = this.exec(str);
      if (!m) break;
      all.push(m[0]);
      if (m[0] === '') this.lastIndex += 1;
    }
    return all.length ? (all as RegExpMatchArray) : null;
  }

  override [Symbol.matchAll](text: string): RegExpStringIterator<RegExpMatchArray> {
    const str = String(text);
    const it = new LookbehindFree(this.alts, this.flags);
    it.lastIndex = this.lastIndex;
    function* all(): Generator<RegExpMatchArray, undefined> {
      for (;;) {
        const m = it.exec(str);
        if (!m) return undefined;
        yield m;
        if (!it.global) return undefined;
        if (m[0] === '') it.lastIndex += 1;
      }
    }
    return all() as unknown as RegExpStringIterator<RegExpMatchArray>;
  }

  override [Symbol.search](text: string): number {
    const str = String(text);
    const keep = this.lastIndex;
    this.lastIndex = 0;
    const m = this.sticky ? matchHere(str, this.prepared, 0) : matchFrom(str, this.prepared, 0);
    this.lastIndex = keep;
    return m ? m.index : -1;
  }
}

// `source` — what `toString()`, a console and `new RegExp(x)` read — is the old pattern, never the '(?:)' placeholder
// the super constructor was given: a copy then still means the same thing (on an engine that has lookbehind).
Object.defineProperty(LookbehindFree.prototype, 'source', {
  configurable: true,
  get(this: LookbehindFree) { return this.originalSource; },
});

/** One body behind one test; the `g` / `y` flags are taken from the body. */
export function guarded(body: RegExp, before: Before): LookbehindFree {
  return new LookbehindFree([[body, before]], body.flags);
}

/** `(?<=[chars])SEP` (plus any further tests, e.g. not after "vs."): a separator that follows one of `cls`'s characters. */
export function splitAfter(cls: RegExp, sep: RegExp, ...also: Before[]): LookbehindFree {
  return new LookbehindFree([[sep, also.length ? both(afterChar(cls), ...also) : afterChar(cls)]], sep.flags);
}

/** `new RegExp(re.source, flags)` for a RegExp or a LookbehindFree (whose source must never be copied). */
export function cloneWithFlags(re: RegExp, flags: string): RegExp {
  return re instanceof LookbehindFree ? re.withFlags(flags) : new RegExp(re.source, flags);
}

// ── The sentence splits the grammar shares ──────────────────────────────────────────────────────────────────────
// Each names the old split regex it replaces; tests/unit/lookbehind-free.test.ts runs old and new on the same text.

/** `(?<=[.!])\s+` */
export const SPLIT_AFTER_DOT_BANG = splitAfter(/[.!]/, /\s+/);
/** `(?<=[.!?])\s+` */
export const SPLIT_AFTER_DOT_BANG_QUERY = splitAfter(/[.!?]/, /\s+/);
/** `(?<=[.!?])\s+(?=[A-Z])` */
export const SPLIT_AFTER_DOT_BANG_QUERY_CAP = splitAfter(/[.!?]/, /\s+(?=[A-Z])/);
/** `(?<=[.!?])\s+(?=[A-Z"(])` */
export const SPLIT_AFTER_DOT_BANG_QUERY_CAP_QUOTE = splitAfter(/[.!?]/, /\s+(?=[A-Z"(])/);
/** `(?<=[.!?])\s+(?=[A-Z"(\[])` */
export const SPLIT_AFTER_DOT_BANG_QUERY_CAP_BRACKET = splitAfter(/[.!?]/, /\s+(?=[A-Z"(\[])/);
/** `(?<=[.!?;])\s+` */
export const SPLIT_AFTER_DOT_BANG_QUERY_SEMI = splitAfter(/[.!?;]/, /\s+/);
/** `(?<=[.!;])\s+(?=[A-Z(])` */
export const SPLIT_AFTER_DOT_BANG_SEMI_CAP = splitAfter(/[.!;]/, /\s+(?=[A-Z(])/);
/** `(?<=[.;])\s+` */
export const SPLIT_AFTER_DOT_SEMI = splitAfter(/[.;]/, /\s+/);
/** `(?<=[.;])\s` */
export const SPLIT_AFTER_DOT_SEMI_ONE_SPACE = splitAfter(/[.;]/, /\s/);
/** `(?<=[.;])\s+|\r` */
export const SPLIT_AFTER_DOT_SEMI_OR_CR = new LookbehindFree([[/\s+/, afterChar(/[.;]/)], [/\r/]]);
/** `(?<=\.)\s+` */
export const SPLIT_AFTER_DOT = guarded(/\s+/, behind(/\.$/, 1));
/** `(?<=\.)\s*` — splits after every period, space or none ("…damage.Level 11: …"). */
export const SPLIT_AFTER_DOT_ANY_SPACE = guarded(/\s*/, behind(/\.$/, 1));

/** `(?<!\bvs\.)(?<!\be\.g\.)(?<!\bi\.e\.)` — not the period of an abbreviation. */
export const NOT_AFTER_ABBREVIATION = both(notBehind(/\bvs\.$/, 4), notBehind(/\be\.g\.$/, 5), notBehind(/\bi\.e\.$/, 5));
/** `(?<=[.!])(?<!\bvs\.)(?<!\be\.g\.)(?<!\bi\.e\.)\s+` */
export const SPLIT_SENTENCES_NOT_ABBREVIATION = splitAfter(/[.!]/, /\s+/, NOT_AFTER_ABBREVIATION);
/** `(?<=[.!?])(?<!\bvs\.)(?<!\be\.g\.)(?<!\bi\.e\.)\s+(?=[A-Z"(])` */
export const SPLIT_SENTENCES_NOT_ABBREVIATION_CAP = splitAfter(/[.!?]/, /\s+(?=[A-Z"(])/, NOT_AFTER_ABBREVIATION);
/** `(?<=[.!?]|[.!?][”"’])(?<!vs\.)(?<!e\.g\.)(?<!i\.e\.)\s+(?=[A-Z"(])` — 0.8.351 (O-WEAPONS): a sentence that ends inside
 *  a closing quote ends there too (Symbol of Divine Reach's example sentence). */
export const SPLIT_SENTENCES_NOT_ABBREVIATION_CAP_CLOSEQUOTE = new LookbehindFree([[/\s+(?=[A-Z"(])/, both(either(afterChar(/[.!?]/), behind(/[.!?][”"’]$/, 2)), NOT_AFTER_ABBREVIATION)]], '');

/** `(?:^|(?<=[.!?]\s))` — the start of the text or of a sentence (one space after its stop). */
export const SENTENCE_START = either(atStart, behind(/[.!?]\s$/, 2));
