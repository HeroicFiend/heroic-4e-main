/**
 * 0.8.363 (rA5d7pgd — "Situational attacks (e.g. from Form Dailies) should not show up unless they're usable").
 *
 * Form of Winter's Herald Attack sat in the encounter row of the table's power bar while Form of Winter's Herald, the
 * daily that grants it, had not been used. Its card says why it should not: "Requirement: The power Form of Winter's
 * Herald must be active in order to use this power." 238 power rows print that line (local compendium, 2026-12-05) and
 * more print the same dependency another way — "must be activated", "You must have the Storm Child power activated",
 * "This power follows the use of the power Static Mote", "You have hit an enemy with the Dancing Bolts power this round".
 *
 * The dependency is read from the data, two ways, and only ever against a power the character has on the bar:
 *  1. the child's Requirement line names the parent power (the longest bar name it contains, as whole words);
 *  2. the parent's own text names the child and the child's name is the parent's name and more — how a form grants its
 *     attack when the attack prints no Requirement ("Form of the Icewrought Sentinel Attack").
 * A child folds under its parent's row: offered there while the parent is active (used this encounter or day, or an
 * at-will whose follow-up can come at any time), out of the way but one click open while it is not.
 */

export interface FoldablePower {
  id: string;
  name: string;
  /** The printed Requirement line, when the card has one. */
  requirement?: string | null;
  /** The card's printed lines (Effect, Hit, Special …), searched for the name of a power it grants. */
  text?: string | null;
}

/** "Word of Diminishment (Rune of Destruction)" → "word of diminishment": a seat's variant card is its power. */
function baseName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*$/, '').trim().toLowerCase();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function namesWhole(haystack: string, name: string): boolean {
  return new RegExp(`(?:^|[^a-z0-9'])${escapeRe(name)}(?=$|[^a-z0-9'])`, 'i').test(haystack);
}

/** Does the Requirement name this power AS a power it depends on — "the power X", "the X power", "X must be active(ated)",
 *  "X is active"? A bar name anywhere else in the line is a coincidence: "You must be using a shield" is not the wizard's
 *  Shield, "a light blade" is not the Light cantrip, "in place of a melee basic attack" is a charge. A line that wants the
 *  other power NOT running ("must be unexpended") is the opposite of a child and never folds. */
function requirementNames(req: string, name: string): boolean {
  if (/\bunexpended\b|\bmust not be activ/i.test(req)) return false;
  const n = escapeRe(name);
  return new RegExp(`\\bthe (?:power|feature) ${n}(?=$|[^a-z0-9'])|(?:^|[^a-z0-9'])${n} (?:power\\b|must be activ|is activ)`, 'i').test(req);
}

/** The id of the power on the bar this one depends on, or null. */
export function parentOf(child: FoldablePower, bar: readonly FoldablePower[]): string | null {
  const childFull = child.name.trim().toLowerCase();
  // A child printed as "<parent> (Secondary Power)" keeps its whole name: stripping the bracket would make it its parent.
  const childBase = /\((?:secondary|primary|tertiary)[^)]*\)\s*$/i.test(child.name) ? childFull : baseName(child.name);
  const req = (child.requirement ?? '').toLowerCase();
  let best: { id: string; len: number } | null = null;
  for (const p of bar) {
    if (p.id === child.id) continue;
    const pb = baseName(p.name);
    if (pb.length < 4 || pb === childBase || p.name.trim().toLowerCase() === childFull) continue;
    // 1. the Requirement names it.
    if (req && requirementNames(req, pb)) {
      if (!best || pb.length > best.len) best = { id: p.id, len: pb.length };
      continue;
    }
    // 2. it grants the child by name, and the child is its family ("<parent> Attack").
    if (childBase.startsWith(`${pb} `) && p.text && namesWhole(p.text.toLowerCase(), childBase)) {
      if (!best || pb.length > best.len) best = { id: p.id, len: pb.length };
    }
  }
  return best?.id ?? null;
}

/** Every child on the bar keyed by its parent's id; a child whose parent is itself a child folds under the top one. */
export function foldMap(bar: readonly FoldablePower[]): { parentOfChild: Map<string, string>; childrenOf: Map<string, string[]> } {
  const parentOfChild = new Map<string, string>();
  for (const c of bar) {
    const p = parentOf(c, bar);
    if (p) parentOfChild.set(c.id, p);
  }
  // Lift a grandchild to the top parent; a cycle (two cards naming each other) folds neither.
  for (const [c, p0] of [...parentOfChild]) {
    let p = p0; const seen = new Set([c]);
    while (parentOfChild.has(p) && !seen.has(p)) { seen.add(p); p = parentOfChild.get(p)!; }
    if (seen.has(p)) { parentOfChild.delete(c); continue; }
    parentOfChild.set(c, p);
  }
  const childrenOf = new Map<string, string[]>();
  for (const [c, p] of parentOfChild) childrenOf.set(p, [...(childrenOf.get(p) ?? []), c]);
  return { parentOfChild, childrenOf };
}
