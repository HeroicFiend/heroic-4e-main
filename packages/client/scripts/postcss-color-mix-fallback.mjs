/**
 * 0.8.353 (O-OPS-C): a PostCSS fallback for `color-mix()` on browsers that lack it (Safari 16.0–16.1, Chrome < 111,
 * Firefox < 113 — the build's cssTarget reaches all of them).
 *
 * Why a block and not a plain fallback declaration: nearly every color-mix() here mixes a CSS variable
 * (`color-mix(in srgb, var(--accent) 20%, transparent)`). A declaration holding var() is never dropped at parse time,
 * so on a browser without color-mix it does not fall back to an earlier declaration — it becomes "invalid at computed
 * value time" and the property resets (backgrounds go transparent, borders turn the text colour, text inherits).
 * Lightning CSS (Vite's CSS minifier) can lower a color-mix() of literal colours, but not one over variables.
 *
 * So for every rule with such a declaration this plugin adds, right after the rule and inside the same parent,
 *   @supports not (color: color-mix(in srgb, currentColor, transparent)) { <same selector> { prop: <fallback> } }
 * The condition uses currentColor so the minifier cannot fold it into a literal colour.
 *
 * The fallback for one color-mix(in <space>, A [p%], B [q%]) is the component with the larger share (ties: the
 * first). Text-like properties (color, fill, stroke, caret-color, -webkit-text-fill-color) never fall back to
 * `transparent`: they take the other component, so text tinted toward transparent stays readable. A nested
 * color-mix() is resolved inside out. Only calls over var() / currentColor are handled; literal ones are left for
 * the minifier, which lowers them exactly. Calls inside @keyframes are skipped (no @supports there).
 */

export const FALLBACK_CONDITION = 'not (color: color-mix(in srgb, currentColor, transparent))';
const TEXT_PROPS = new Set(['color', 'fill', 'stroke', 'caret-color', '-webkit-text-fill-color']);
const NEEDLE = 'color-mix(';

/** Split on commas that are not inside parentheses. */
function splitTopLevel(s) {
  const out = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { out.push(s.slice(start, i)); start = i + 1; }
  }
  out.push(s.slice(start));
  return out.map(x => x.trim());
}

/** Index of the parenthesis closing the one at `open`, or -1. */
function closingParen(s, open) {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    else if (s[i] === ')') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

const PCT_TAIL = /\s+(\d+(?:\.\d+)?)%$/;
const PCT_HEAD = /^(\d+(?:\.\d+)?)%\s+/;

/** "var(--a) 20%" → { color: 'var(--a)', pct: 20 }; "30% red" → { color: 'red', pct: 30 }; "red" → pct null. */
function component(raw) {
  let m = raw.match(PCT_TAIL);
  if (m) return { color: raw.slice(0, m.index).trim(), pct: Number(m[1]) };
  m = raw.match(PCT_HEAD);
  if (m) return { color: raw.slice(m[0].length).trim(), pct: Number(m[1]) };
  return { color: raw.trim(), pct: null };
}

const isTransparent = (c) => c.trim().toLowerCase() === 'transparent';

/** The fallback colour for the inside of one color-mix(...) call (nested calls already resolved). */
export function pickFallback(inner, prop = '') {
  const parts = splitTopLevel(inner);
  if (parts.length !== 3) return null;
  const a = component(parts[1]);
  const b = component(parts[2]);
  let pa = a.pct;
  let pb = b.pct;
  if (pa == null && pb == null) { pa = 50; pb = 50; }
  else if (pa == null) pa = 100 - pb;
  else if (pb == null) pb = 100 - pa;
  let pick = pa >= pb ? a : b;
  const other = pick === a ? b : a;
  if (TEXT_PROPS.has(prop.toLowerCase()) && isTransparent(pick.color) && !isTransparent(other.color)) pick = other;
  return pick.color;
}

const dynamic = (s) => /var\(|currentcolor/i.test(s);

/**
 * Replace every color-mix(...) over var()/currentColor in a declaration value by its fallback (inside out).
 * Returns null when the value has none.
 */
export function fallbackValue(value, prop = '') {
  if (!value.toLowerCase().includes(NEEDLE)) return null;
  let out = value;
  let changed = false;
  for (let guard = 0; guard < 50; guard++) {
    const lower = out.toLowerCase();
    // the innermost call first: the last opening that has no other color-mix( inside it
    let at = -1;
    for (let i = lower.indexOf(NEEDLE); i !== -1; i = lower.indexOf(NEEDLE, i + 1)) {
      const close = closingParen(out, i + NEEDLE.length - 1);
      if (close === -1) break;
      if (!lower.slice(i + NEEDLE.length, close).includes(NEEDLE)) { at = i; break; }
    }
    if (at === -1) break;
    const open = at + NEEDLE.length - 1;
    const close = closingParen(out, open);
    const inner = out.slice(open + 1, close);
    if (!dynamic(inner)) {
      // literal mix: the minifier lowers it exactly; mask it so the loop moves on, restore after
      out = `${out.slice(0, at)}\u0000${out.slice(at + 1)}`;
      continue;
    }
    const pick = pickFallback(inner, prop);
    if (pick == null) { out = `${out.slice(0, at)}\u0000${out.slice(at + 1)}`; continue; }
    out = out.slice(0, at) + pick + out.slice(close + 1);
    changed = true;
  }
  out = out.replace(/\u0000/g, 'c');
  return changed ? out : null;
}

function insideKeyframes(node) {
  for (let p = node.parent; p; p = p.parent) {
    if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return true;
  }
  return false;
}

/** @type {import('postcss').PluginCreator<void>} */
export default function colorMixFallback() {
  return {
    postcssPlugin: 'heroic4e-color-mix-fallback',
    OnceExit(root, { AtRule, Rule, Declaration }) {
      const work = [];
      root.walkRules((rule) => {
        if (insideKeyframes(rule)) return;
        const isOurs = (n) => n?.type === 'atrule' && n.name === 'supports' && n.params === FALLBACK_CONDITION;
        // our own copies, and rules already followed by one (PostCSS can call OnceExit again after we change the tree)
        if (isOurs(rule.parent) || isOurs(rule.next())) return;
        const decls = [];
        rule.each((node) => {
          if (node.type !== 'decl') return;
          const fb = fallbackValue(node.value, node.prop);
          if (fb != null) decls.push({ prop: node.prop, value: fb, important: node.important });
        });
        if (decls.length) work.push({ rule, decls });
      });
      for (const { rule, decls } of work) {
        const copy = new Rule({ selector: rule.selector });
        for (const d of decls) copy.append(new Declaration(d));
        const block = new AtRule({ name: 'supports', params: FALLBACK_CONDITION });
        block.append(copy);
        rule.after(block);
      }
    },
  };
}
colorMixFallback.postcss = true;
