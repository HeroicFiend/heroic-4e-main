/**
 * How a monster theme or functional template changes a monster, written as data (0.8.369).
 *
 * The book tables themselves are site content, loaded from the server (data/siteContent.ts), so what a template
 * or theme does cannot be code: it is a list of steps ("ops") with numbers that scale with the monster. This file
 * reads those steps. Any string in an op, and an option's display text, may hold `{{ expression }}` placeholders;
 * a string that is exactly one placeholder gives the expression's own value (so an attack bonus stays a number).
 *
 * The content comes from a database, so the expression language is closed: it reads only the names and calls only
 * the functions listed here, and refuses anything longer or deeper than the limits below.
 *   numbers, 'strings', + - * / %, comparisons (== != < <= > >=), && || !, a ? b : c, parentheses;
 *   names: level, str con dex int wis cha (scores), role, groupRole, type, origin, keywords;
 *   functions: tier(heroic, paragon, epic), floor, ceil, max, min, mod(score), has(list, value), oneOf(value, …).
 */
import type { Monster, MonsterPower, MonsterTrait } from '@heroic4e/shared';

export type ResistMode = 'max' | 'add' | 'missing';

export type MonsterOp =
  | { op: 'power'; power: Record<string, unknown> & { name: string } }
  | { op: 'trait'; name: string; description: string }
  /** max: raise an existing entry to this value or add it; add: always append; missing: only when absent. */
  | { op: 'resist'; type: string; value: number | string; mode: ResistMode }
  | { op: 'vulnerable'; type: string; value: number | string; mode: ResistMode }
  | { op: 'immune'; types: string[] }
  | { op: 'sense'; value: string }
  | { op: 'keyword'; value: string };

/** Refused beyond these: a longer expression or a deeper nesting is not something the books need. */
export const MAX_EXPRESSION_LENGTH = 400;
export const MAX_EXPRESSION_DEPTH = 32;
const MAX_FILL_DEPTH = 12;

// ── Expressions ──────────────────────────────────────────────────────────

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'name'; v: string }
  | { k: 'call'; f: string; args: Node[] }
  | { k: 'un'; op: string; a: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'if'; c: Node; a: Node; b: Node };

type Token = { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'name'; v: string } | { t: 'op'; v: string };

const OPS = ['===', '!==', '==', '!=', '<=', '>=', '&&', '||', '<', '>', '+', '-', '*', '/', '%', '!', '?', ':', '(', ')', ','];

/** The names an expression may read. */
export const EXPRESSION_NAMES: ReadonlySet<string> = new Set([
  'level', 'str', 'con', 'dex', 'int', 'wis', 'cha', 'role', 'groupRole', 'type', 'origin', 'keywords',
]);

type Value = number | string | boolean | readonly string[];

const num = (v: Value): number => (typeof v === 'number' ? v : Number(v));

/** The functions an expression may call, with how many arguments each takes. A Map: no inherited members. */
const FUNCTIONS = new Map<string, { min: number; max: number; fn: (s: ExprScope, args: Value[]) => Value }>([
  // 1st–10th, 11th–20th, 21st+ (the books' usual tier scaling)
  ['tier', { min: 3, max: 3, fn: (s, [h, p, e]) => (s.level >= 21 ? e : s.level >= 11 ? p : h) }],
  ['floor', { min: 1, max: 1, fn: (_s, [x]) => Math.floor(num(x)) }],
  ['ceil', { min: 1, max: 1, fn: (_s, [x]) => Math.ceil(num(x)) }],
  ['max', { min: 1, max: Infinity, fn: (_s, xs) => Math.max(...xs.map(num)) }],
  ['min', { min: 1, max: Infinity, fn: (_s, xs) => Math.min(...xs.map(num)) }],
  ['mod', { min: 1, max: 1, fn: (_s, [x]) => Math.floor((num(x) - 10) / 2) }],
  ['has', { min: 2, max: 2, fn: (_s, [list, x]) => Array.isArray(list) && list.includes(x as string) }],
  ['oneOf', { min: 2, max: Infinity, fn: (_s, [x, ...xs]) => xs.includes(x) }],
]);

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\n') { i++; continue; }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      let j = i;
      while (j < src.length && /[0-9.]/.test(src[j])) j++;
      const v = Number(src.slice(i, j));
      if (!Number.isFinite(v)) throw new Error(`bad number in "${src}"`);
      out.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let s = '';
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; } else { s += src[j]; j++; }
      }
      if (j >= src.length) throw new Error(`unclosed string in "${src}"`);
      out.push({ t: 'str', v: s });
      i = j + 1;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      let j = i;
      while (j < src.length && /[A-Za-z0-9_]/.test(src[j])) j++;
      out.push({ t: 'name', v: src.slice(i, j) });
      i = j;
      continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) throw new Error(`unexpected "${c}" in "${src}"`);
    out.push({ t: 'op', v: op === '===' ? '==' : op === '!==' ? '!=' : op });
    i += op.length;
  }
  return out;
}

const BINARY: Array<string[]> = [['||'], ['&&'], ['==', '!='], ['<', '<=', '>', '>='], ['+', '-'], ['*', '/', '%']];

/** Parses one expression. Unknown names and functions and wrong argument counts are refused here, not when run. */
function parse(src: string): Node {
  if (src.length > MAX_EXPRESSION_LENGTH) throw new Error(`expression longer than ${MAX_EXPRESSION_LENGTH} characters`);
  const toks = tokenize(src);
  let p = 0;
  let depth = 0;
  const enter = () => {
    if (++depth > MAX_EXPRESSION_DEPTH) throw new Error(`expression nested deeper than ${MAX_EXPRESSION_DEPTH}`);
  };
  const peek = () => toks[p];
  const isOp = (v: string) => toks[p]?.t === 'op' && toks[p].v === v;
  const expect = (v: string) => {
    if (!isOp(v)) throw new Error(`expected "${v}" in "${src}"`);
    p++;
  };
  function ternary(): Node {
    enter();
    const c = binary(0);
    let out = c;
    if (isOp('?')) {
      p++;
      const a = ternary();
      expect(':');
      const b = ternary();
      out = { k: 'if', c, a, b };
    }
    depth--;
    return out;
  }
  function binary(level: number): Node {
    if (level >= BINARY.length) return unary();
    let a = binary(level + 1);
    while (peek()?.t === 'op' && BINARY[level].includes(peek().v as string)) {
      const op = toks[p++].v as string;
      a = { k: 'bin', op, a, b: binary(level + 1) };
    }
    return a;
  }
  function unary(): Node {
    if (isOp('!') || isOp('-')) {
      enter();
      const op = toks[p++].v as string;
      const out: Node = { k: 'un', op, a: unary() };
      depth--;
      return out;
    }
    return primary();
  }
  function primary(): Node {
    const tok = toks[p++];
    if (!tok) throw new Error(`unexpected end of "${src}"`);
    if (tok.t === 'num') return { k: 'num', v: tok.v };
    if (tok.t === 'str') return { k: 'str', v: tok.v };
    if (tok.t === 'op' && tok.v === '(') {
      const e = ternary();
      expect(')');
      return e;
    }
    if (tok.t === 'name') {
      if (!isOp('(')) {
        if (!EXPRESSION_NAMES.has(tok.v)) throw new Error(`unknown name "${tok.v}"`);
        return { k: 'name', v: tok.v };
      }
      const f = FUNCTIONS.get(tok.v);
      if (!f) throw new Error(`unknown function "${tok.v}"`);
      p++;
      const args: Node[] = [];
      if (!isOp(')')) {
        args.push(ternary());
        while (isOp(',')) { p++; args.push(ternary()); }
      }
      expect(')');
      if (args.length < f.min || args.length > f.max) throw new Error(`${tok.v} takes ${f.min === f.max ? f.min : `at least ${f.min}`} argument(s), got ${args.length}`);
      return { k: 'call', f: tok.v, args };
    }
    throw new Error(`unexpected "${String(tok.v)}" in "${src}"`);
  }
  const node = ternary();
  if (p !== toks.length) throw new Error(`unexpected "${String(toks[p].v)}" in "${src}"`);
  return node;
}

/** The names an expression may read, taken from the monster as it stands. */
export interface ExprScope {
  level: number;
  str: number; con: number; dex: number; int: number; wis: number; cha: number;
  role: string; groupRole: string; type: string; origin: string;
  keywords: readonly string[];
}

export function monsterScope(m: Monster): ExprScope {
  const a = m.abilities ?? ({} as Monster['abilities']);
  return {
    level: m.level, str: a.str, con: a.con, dex: a.dex, int: a.int, wis: a.wis, cha: a.cha,
    role: m.role, groupRole: m.groupRole, type: m.type ?? '', origin: m.origin ?? '',
    keywords: m.keywords ?? [],
  };
}

function evaluate(n: Node, s: ExprScope): Value {
  switch (n.k) {
    case 'num': case 'str': return n.v;
    case 'name': return s[n.v as keyof ExprScope];
    case 'call': return FUNCTIONS.get(n.f)!.fn(s, n.args.map(a => evaluate(a, s)));
    case 'un': {
      const a = evaluate(n.a, s);
      return n.op === '!' ? !a : -num(a);
    }
    case 'if': return evaluate(n.c, s) ? evaluate(n.a, s) : evaluate(n.b, s);
    case 'bin': {
      if (n.op === '&&') return evaluate(n.a, s) && evaluate(n.b, s);
      if (n.op === '||') return evaluate(n.a, s) || evaluate(n.b, s);
      const a = evaluate(n.a, s);
      const b = evaluate(n.b, s);
      switch (n.op) {
        case '+': return typeof a === 'string' || typeof b === 'string' ? `${a}${b}` : num(a) + num(b);
        case '-': return num(a) - num(b);
        case '*': return num(a) * num(b);
        case '/': return num(a) / num(b);
        case '%': return num(a) % num(b);
        case '==': return a === b;
        case '!=': return a !== b;
        case '<': return num(a) < num(b);
        case '<=': return num(a) <= num(b);
        case '>': return num(a) > num(b);
        case '>=': return num(a) >= num(b);
      }
    }
  }
  throw new Error('bad expression');
}

const parsed = new Map<string, Node>();

function parsedNode(src: string): Node {
  let node = parsed.get(src);
  if (!node) {
    node = parse(src);
    parsed.set(src, node);
  }
  return node;
}

/** Evaluates one expression (no braces) against a scope. Parsed forms are kept, since previews re-run often. */
export function evalExpr(src: string, scope: ExprScope): Value {
  return evaluate(parsedNode(src), scope);
}

/** Splits a string into literal text and `{{ … }}` expressions; quotes inside an expression may hold braces. */
function segments(str: string): Array<{ text: string } | { expr: string }> {
  const out: Array<{ text: string } | { expr: string }> = [];
  let i = 0;
  while (i < str.length) {
    const open = str.indexOf('{{', i);
    if (open === -1) { out.push({ text: str.slice(i) }); break; }
    if (open > i) out.push({ text: str.slice(i, open) });
    let j = open + 2;
    let quote: string | null = null;
    while (j < str.length) {
      const c = str[j];
      if (quote) {
        if (c === '\\') j++;
        else if (c === quote) quote = null;
      } else if (c === "'" || c === '"') quote = c;
      else if (c === '}' && str[j + 1] === '}') break;
      j++;
    }
    if (j >= str.length) throw new Error('unclosed {{');
    out.push({ expr: str.slice(open + 2, j).trim() });
    i = j + 2;
  }
  return out;
}

/** Fills a text's placeholders. A text that is one placeholder and nothing else gives that value unchanged. */
export function renderTemplate(str: string, scope: ExprScope): Value {
  if (!str.includes('{{')) return str;
  const parts = segments(str);
  if (parts.length === 1 && 'expr' in parts[0]) return evalExpr(parts[0].expr, scope);
  return parts.map(p => ('expr' in p ? String(evalExpr(p.expr, scope)) : p.text)).join('');
}

/** Same as renderTemplate, always as text (for display). */
export function renderText(str: string, m: Monster): string {
  return String(renderTemplate(str, monsterScope(m)));
}

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Copies a value from the content with every string filled in; arrays and objects are new, never shared. */
function fill(v: unknown, scope: ExprScope, depth = 0): unknown {
  if (depth > MAX_FILL_DEPTH) return undefined;
  if (typeof v === 'string') return renderTemplate(v, scope);
  if (Array.isArray(v)) return v.map(x => fill(x, scope, depth + 1));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (UNSAFE_KEYS.has(k)) continue;
      out[k] = fill(x, scope, depth + 1);
    }
    return out;
  }
  return v;
}

/** True when the expression holds for the monster; an empty or missing check always holds. */
export function checkCondition(expr: string | undefined, m: Monster): boolean {
  if (!expr) return true;
  return !!evalExpr(expr, monsterScope(m));
}

// ── Steps ────────────────────────────────────────────────────────────────

/** Ids and sort order for what a step adds. Themes and templates keep separate counters (themes sort later). */
export interface GrantStyle { prefix: string; nextSort: () => number }

function slug(name: string): string {
  return name.toLowerCase().replace(/\W+/g, '-');
}

function makePower(style: GrantStyle, p: Record<string, unknown> & { name: string }): MonsterPower {
  return {
    id: `${style.prefix}-${slug(p.name)}-${Math.random().toString(36).slice(2, 7)}`,
    actionType: 'standard',
    usage: 'at-will',
    keywords: [],
    isBasicAttack: false,
    sortOrder: style.nextSort(),
    ...p,
  } as unknown as MonsterPower;
}

function makeTrait(style: GrantStyle, name: string, description: string): MonsterTrait {
  return { id: `${style.prefix}-trait-${slug(name)}-${Math.random().toString(36).slice(2, 5)}`, name, description };
}

function addTyped(list: Array<{ type: string; value: number }>, type: string, value: number, mode: ResistMode): void {
  const existing = list.find(r => r.type === type);
  if (mode === 'add' || !existing) list.push({ type, value });
  else if (mode === 'max') existing.value = Math.max(existing.value, value);
}

/** Runs the steps against the monster (mutates it). */
export function runOps(m: Monster, ops: readonly MonsterOp[] | undefined, style: GrantStyle): void {
  if (!ops?.length) return;
  const scope = monsterScope(m);
  const text = (s: string) => String(renderTemplate(s, scope));
  for (const op of ops) {
    switch (op.op) {
      case 'power':
        m.powers.push(makePower(style, fill(op.power, scope) as Record<string, unknown> & { name: string }));
        break;
      case 'trait':
        m.traits.push(makeTrait(style, String(renderTemplate(op.name, scope)), String(renderTemplate(op.description, scope))));
        break;
      case 'resist':
        addTyped(m.resistances, text(op.type), num(fill(op.value, scope) as Value), op.mode);
        break;
      case 'vulnerable':
        addTyped(m.vulnerabilities, text(op.type), num(fill(op.value, scope) as Value), op.mode);
        break;
      case 'immune':
        for (const t of op.types.map(text)) if (!m.immunities.includes(t)) m.immunities.push(t);
        break;
      case 'sense': {
        const v = text(op.value);
        if (!m.senses.includes(v)) m.senses.push(v);
        break;
      }
      case 'keyword': {
        const v = text(op.value);
        if (!m.keywords.includes(v)) m.keywords.push(v);
        break;
      }
    }
  }
}

// ── Checking content before use ──────────────────────────────────────────

const RESIST_MODES = new Set(['max', 'add', 'missing']);

/** Problems in one text's placeholders (empty when it reads). */
function textProblems(str: unknown, where: string, out: string[]): void {
  if (typeof str !== 'string') { out.push(`${where}: not text`); return; }
  if (!str.includes('{{')) return;
  try {
    for (const part of segments(str)) if ('expr' in part) parse(part.expr);
  } catch (e) {
    out.push(`${where}: ${(e as Error).message}`);
  }
}

/** Every string inside a value (for a power's fields), checked as text. */
function valueProblems(v: unknown, where: string, out: string[], depth = 0): void {
  if (depth > MAX_FILL_DEPTH) { out.push(`${where}: nested too deep`); return; }
  if (typeof v === 'string') textProblems(v, where, out);
  else if (Array.isArray(v)) v.forEach((x, i) => valueProblems(x, `${where}[${i}]`, out, depth + 1));
  else if (v && typeof v === 'object') {
    for (const [k, x] of Object.entries(v)) {
      if (UNSAFE_KEYS.has(k)) out.push(`${where}: key "${k}" is not allowed`);
      else valueProblems(x, `${where}.${k}`, out, depth + 1);
    }
  } else if (v !== null && typeof v !== 'number' && typeof v !== 'boolean') out.push(`${where}: unexpected value`);
}

const isText = (v: unknown): v is string => typeof v === 'string';
const isTextList = (v: unknown): v is string[] => Array.isArray(v) && v.every(isText);
const isAmount = (v: unknown) => typeof v === 'number' || typeof v === 'string';

function opsProblems(ops: unknown, where: string, out: string[]): void {
  if (!Array.isArray(ops)) { out.push(`${where}: steps are not a list`); return; }
  ops.forEach((op, i) => {
    const at = `${where}[${i}]`;
    if (!op || typeof op !== 'object') { out.push(`${at}: not a step`); return; }
    const o = op as Record<string, unknown>;
    switch (o.op) {
      case 'power': {
        const p = o.power as Record<string, unknown> | undefined;
        if (!p || typeof p !== 'object' || Array.isArray(p) || !isText(p.name)) out.push(`${at}: power needs an object with a name`);
        else valueProblems(p, `${at}.power`, out);
        break;
      }
      case 'trait':
        if (!isText(o.name) || !isText(o.description)) out.push(`${at}: trait needs a name and a description`);
        else { textProblems(o.name, `${at}.name`, out); textProblems(o.description, `${at}.description`, out); }
        break;
      case 'resist': case 'vulnerable':
        if (!isText(o.type)) out.push(`${at}: ${o.op} needs a type`);
        else textProblems(o.type, `${at}.type`, out);
        if (!isAmount(o.value)) out.push(`${at}: ${o.op} needs a value`);
        else if (isText(o.value)) textProblems(o.value, `${at}.value`, out);
        if (!RESIST_MODES.has(o.mode as string)) out.push(`${at}: ${o.op} mode must be max, add or missing`);
        break;
      case 'immune':
        if (!isTextList(o.types)) out.push(`${at}: immune needs a list of types`);
        else o.types.forEach((t, k) => textProblems(t, `${at}.types[${k}]`, out));
        break;
      case 'sense': case 'keyword':
        if (!isText(o.value)) out.push(`${at}: ${o.op} needs a value`);
        else textProblems(o.value, `${at}.value`, out);
        break;
      default:
        out.push(`${at}: unknown step kind "${String(o.op)}"`);
    }
  });
}

/**
 * The plain text fields a page prints or searches: `required` must be text, `optional` must be text when present.
 * The pages call string methods on some of them (the picker's search), so a missing one is a problem, not a blank.
 */
function textFields(o: Record<string, unknown>, required: readonly string[], optional: readonly string[], where: string, out: string[]): void {
  for (const key of required) if (!isText(o[key])) out.push(`${where}: needs ${key} as text`);
  for (const key of optional) if (o[key] !== undefined && !isText(o[key])) out.push(`${where}.${key}: not text`);
}

/** Yes/no fields: true or false when present. */
function flagFields(o: Record<string, unknown>, keys: readonly string[], where: string, out: string[]): void {
  for (const key of keys) if (o[key] !== undefined && typeof o[key] !== 'boolean') out.push(`${where}.${key}: not true or false`);
}

function conditionProblems(expr: unknown, where: string, out: string[]): void {
  if (expr === undefined) return;
  if (!isText(expr)) { out.push(`${where}: not text`); return; }
  try { parse(expr); } catch (e) { out.push(`${where}: ${(e as Error).message}`); }
}

/** Monster themes, functional templates and character templates, by their site content key. */
export type ContentKind = 'monster-themes' | 'monster-functional-templates' | 'character-templates';

/**
 * Everything in stored content that this version of the app could not read, without needing a monster: every
 * placeholder and prerequisite parsed, every step's kind and fields checked. Empty when the content is usable.
 */
export function contentProblems(kind: ContentKind, content: unknown): string[] {
  const out: string[] = [];
  if (kind === 'monster-themes') {
    if (!Array.isArray(content)) return ['not a list of themes'];
    content.forEach((t, i) => {
      const at = `theme ${isText(t?.id) ? t.id : i}`;
      if (!t || !isText(t.id) || !isText(t.name)) { out.push(`${at}: needs an id and a name`); return; }
      textFields(t, ['source', 'summary', 'lore'], ['bestFor', 'originChange', 'pickRule'], at, out);
      for (const key of ['skillMods', 'baseline'] as const) {
        if (t[key] === undefined) continue;
        if (!isText(t[key]?.text)) out.push(`${at}.${key}: needs a text`);
        opsProblems(t[key]?.ops, `${at}.${key}.ops`, out);
      }
      if (!Array.isArray(t.options)) { out.push(`${at}: options are not a list`); return; }
      t.options.forEach((o: Record<string, unknown>, j: number) => {
        const oat = `${at} option ${isText(o?.id) ? o.id : j}`;
        if (!o || !isText(o.id) || !isText(o.name)) { out.push(`${oat}: needs an id and a name`); return; }
        if (o.kind !== 'attack' && o.kind !== 'utility') out.push(`${oat}: kind must be attack or utility`);
        textFields(o, ['guidance'], [], oat, out);
        flagFields(o, ['leader'], oat, out);
        textProblems(o.text, `${oat}.text`, out);
        opsProblems(o.ops, `${oat}.ops`, out);
      });
    });
  } else if (kind === 'monster-functional-templates') {
    if (!Array.isArray(content)) return ['not a list of templates'];
    content.forEach((t, i) => {
      const at = `template ${isText(t?.id) ? t.id : i}`;
      if (!t || !isText(t.id) || !isText(t.name)) { out.push(`${at}: needs an id and a name`); return; }
      textFields(t, ['summary', 'roleLine', 'prerequisite'], ['group', 'keyword'], at, out);
      flagFields(t, ['noElite'], at, out);
      if (!t.defenses || typeof t.defenses !== 'object') out.push(`${at}: needs defenses`);
      else for (const [k, v] of Object.entries(t.defenses)) {
        if (!['ac', 'fortitude', 'reflex', 'will'].includes(k) || typeof v !== 'number') out.push(`${at}.defenses.${k}: not a defense bonus`);
      }
      if (!isAmount(t.hpPerLevel)) out.push(`${at}: needs hpPerLevel`);
      else if (isText(t.hpPerLevel)) textProblems(t.hpPerLevel, `${at}.hpPerLevel`, out);
      conditionProblems(t.prereq, `${at}.prereq`, out);
      if (t.promotion !== undefined) {
        if (!['standard', 'elite', 'solo', 'minion'].includes(t.promotion?.groupRole)) out.push(`${at}.promotion: unknown group role`);
        if (!isAmount(t.promotion?.hp)) out.push(`${at}.promotion: needs hp`);
        else if (isText(t.promotion.hp)) textProblems(t.promotion.hp, `${at}.promotion.hp`, out);
      }
      opsProblems(t.ops, `${at}.ops`, out);
    });
  } else if (kind === 'character-templates') {
    const c = content as Record<string, unknown> | null;
    if (!c || typeof c !== 'object') return ['not an object'];
    const meta = c.meta as Record<string, unknown> | undefined;
    if (!meta || !['name', 'source', 'summary', 'note'].every(k => isText(meta[k]))) out.push('meta: needs a name, source, summary and note');
    if (!Array.isArray(c.traits) || !c.traits.every(t => isText(t?.name) && isText(t?.text))) out.push('traits: each needs a name and a text');
    const powerOk = (p: Record<string, unknown> | undefined) => !!p && typeof p.level === 'number'
      && ['name', 'flavor', 'usage', 'action', 'range'].every(k => isText(p[k])) && isTextList(p.keywords) && isTextList(p.lines);
    if (!Array.isArray(c.powers) || !c.powers.every(powerOk)) out.push('powers: each needs a level, name, flavor, usage, keywords, action, range and lines');
    if (!Array.isArray(c.causesOfDeath) || !c.causesOfDeath.every(d => isText(d?.id) && isText(d?.name)
      && isText(d?.requirement) && isText(d?.benefit) && (d.power === undefined || powerOk(d.power)))) {
      out.push('causesOfDeath: each needs an id, name, requirement and benefit (and a well-formed power, if any)');
    }
  } else {
    out.push(`unknown content kind "${String(kind)}"`);
  }
  return out;
}
