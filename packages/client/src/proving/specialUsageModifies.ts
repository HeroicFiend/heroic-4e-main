/**
 * 0.8.351 (T-HEXBLADE — gJcDgpSVemcIsXq3p9QW): the `modify Field="Special"` rules a build's features write
 * onto a power card as a USAGE sentence. Improved Pact Weapon (Hexblade, level 3) prints "You gain one more use per
 * encounter of the pact weapon encounter attack power that you gained at 1st level, but you can still use it only once
 * per turn." — a sentence that names no card — and carries one rule per pact:
 *
 *   modify name="ID_FMP_POWER_13747" type="Power" Field="Special"
 *          value="You can use this power twice per encounter, but only once per turn."
 *          requires="ID_WOG_HEXBLADE_TRAIT_PACKAGE_4"
 *
 * The delve seat read `modify` rules from the build's ROOTS only and skipped any gated on `requires`, so this one (on a
 * granted level-3 feature, gated on the chosen pact) never reached Well of Light: one use per encounter. This walks the
 * grant graph from the roots — honouring each grant's `Level` and a `requires` that names element ids — and returns
 * the Special-usage modifies whose own `requires` the build meets. A `requires` with anything but element ids in it
 * (a worn-item category, an expression) is a scope this path cannot test: it fails closed, as the roots loop does.
 *
 * Pure: the bundle in, the rules out (no fetch), so a test drives it from a recorded bundle.
 */
import type { EntryWithRules } from '@heroic4e/shared/interpreter/types.js';
import { parseUsageRule } from '@heroic4e/shared/combat/effectText.js';

export interface SpecialUsageModify {
  /** The card the rule names, lowercase — an internal id ("id_fmp_power_13747") or a power name ("power strike"). */
  powerKey: string;
  /** The same reference as the rule writes it (an internal id keeps its case for a bundle lookup). */
  powerRef: string;
  /** The usage sentence the card's Special becomes. */
  value: string;
  /** The element the rule is on (its internal id) and its name, for the seat's line and the dedupe against text readers. */
  sourceId: string;
  sourceName: string;
}

const attr = (a: Record<string, unknown> | undefined, key: string): string => {
  if (!a) return '';
  const hit = Object.keys(a).find(k => k.toLowerCase() === key);
  return hit ? String(a[hit] ?? '').trim() : '';
};

/** A `requires` the build meets: every id it names is held ("!ID" — not held). Null when it names anything else. */
export function requiresMet(requires: string, has: ReadonlySet<string>): boolean | null {
  const s = requires.trim();
  if (!s) return true;
  if (/[|()]/.test(s)) return null;
  const tokens = s.split(/\s*[,&]\s*/).filter(Boolean);
  if (tokens.length === 0) return true;
  for (const raw of tokens) {
    const neg = raw.startsWith('!');
    const id = neg ? raw.slice(1).trim() : raw;
    if (!/^(?:ID_[A-Z0-9_()'\-]+|homebrew:\S+)$/i.test(id)) return null;
    if (has.has(id) === neg) return false;
  }
  return true;
}

/** The elements the build holds at `level`: its roots and everything their grants reach (Level and id-`requires` honoured).
 *  A grant whose `requires` is not made of element ids is followed when `openOnUnknown` (the seat's feature walk, which
 *  has always followed it) and not otherwise (a usage rule fails closed). */
export function heldElements(bundle: readonly EntryWithRules[], rootIds: readonly string[], level: number, openOnUnknown = false): Set<string> {
  const byId = new Map(bundle.map(e => [e.internalId, e]));
  const has = new Set(rootIds);
  // A grant gated on an element reached later in the walk is picked up on the next pass.
  for (let pass = 0; pass < 4; pass++) {
    const before = has.size;
    let frontier = [...has];
    const visited = new Set<string>();
    for (let depth = 0; depth < 8 && frontier.length; depth++) {
      const next: string[] = [];
      for (const id of frontier) {
        if (visited.has(id)) continue;
        visited.add(id);
        for (const n of byId.get(id)?.rules ?? []) {
          if (n.tag !== 'grant') continue;
          const a = n.attrs as Record<string, unknown> | undefined;
          const tid = attr(a, 'name');
          if (!tid) continue;
          const lvl = parseInt(attr(a, 'level') || '0', 10) || 0;
          if (lvl > level) continue;
          const req = attr(a, 'requires');
          if (req) { const met = requiresMet(req, has); if (met === false || (met === null && !openOnUnknown)) continue; }
          has.add(tid);
          next.push(tid);
        }
      }
      frontier = next;
    }
    if (has.size === before) break;
  }
  return has;
}

/** The Special-usage modifies the build's held elements write, gated on their own `requires`. */
export function specialUsageModifies(
  bundle: readonly EntryWithRules[], rootIds: readonly string[], level: number,
): SpecialUsageModify[] {
  const has = heldElements(bundle, rootIds, level);
  const out: SpecialUsageModify[] = [];
  for (const el of bundle) {
    if (!has.has(el.internalId)) continue;
    for (const n of el.rules ?? []) {
      if (n.tag !== 'modify') continue;
      const a = n.attrs as Record<string, unknown> | undefined;
      if (attr(a, 'type').toLowerCase() !== 'power') continue;
      if (attr(a, 'field').toLowerCase() !== 'special') continue;
      const name = attr(a, 'name');
      const value = attr(a, 'value');
      if (!name || name.toLowerCase() === 'this' || !value) continue;
      // "You can use power strike twice per encounter" names its card; "this power" is the card the rule names by id.
      const rule = parseUsageRule(value, /^ID_/i.test(name) ? null : name);
      if (!rule?.per || !(rule.uses && rule.uses > 0)) continue;
      const req = attr(a, 'requires');
      if (req && requiresMet(req, has) !== true) continue;
      out.push({ powerKey: name.toLowerCase(), powerRef: name, value, sourceId: el.internalId, sourceName: el.name });
    }
  }
  return out;
}
