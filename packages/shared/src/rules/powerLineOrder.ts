/**
 * 0.8.367 (RITQlUX3 — Thundering Armor): A POWER'S LINES IN THE ORDER THE BOOK PRINTS THEM.
 *
 * The compendium keeps a power's lines as JSONB, which stores no key order, so every renderer rebuilt the order
 * from a fixed list: Target, Attack, Hit, Miss, Effect, then the secondary blocks. Three kinds of power print in
 * another order, and the fixed list turned each around:
 *
 *  - 'primary-target': a Primary Target that has no attack of its own (no "Primary Attack", and the plain
 *    "Attack" is not followed by a separate "Secondary Attack") plus a Secondary Target. The Effect is what the
 *    primary target gets, and the attack is the SECONDARY target's: Primary Target / Effect / Secondary Target /
 *    Attack / Hit (Thundering Armor, Earth's Embrace, Divine Intervention, Crown of Light, Granite Armor …).
 *  - 'before-target': an Effect that says it happens before the attack or introduces it — "Before the attack, you
 *    shift 2 squares", "make the following attack", "You shift your speed and make an attack". The book prints that
 *    Effect above the attack (Comeback Smite, Mordenkainen's Sword, Spectral Charge …).
 *  - 'secondary-only': a follow-up power whose only attack is labelled Secondary (Thunderclap Armor Attack: Secondary
 *    Target / Secondary Attack / Hit). Its target and attack come before its Hit.
 *
 * A power with its own "Primary Attack" is never the first two kinds: its Effect follows its Hit, even when it
 * introduces the secondary attack.
 *
 * Where the wording gives no cue (308 powers, mostly an Effect printed above the attack), the printed order is STORED:
 * migration 105 writes it into `entries.field_order` from the Character Builder XML, the API sends it beside `fields`
 * as `fieldOrder`, and `withStoredOrder` hands it to `inBookOrder`, which applies it after the rule above.
 */
export type BookOrderKind = 'primary-target' | 'before-target' | 'secondary-only' | null;

const EFFECT_LEADS_ATTACK: RegExp[] = [
  /(?:^|[.;:]\s+)Before (?:making |you make )?(?:the|your|this) (?:primary |first )?attack\b/i,
  /\bthe following (?:melee |ranged )?attack\b/i,
  /(?:^|[.;:]\s+)(?:You |Then you |Then )?make (?:an|the) (?:melee |ranged )?attack\b(?!s? (?:one|two|three) more| again)/,
  /\b(?:shift|move|teleport|jump|fly)\b[^.]*\bbefore (?:making |you make )?(?:the|your|this) attack\b/i,
  /\bthen (?:you )?makes? (?:an|the) (?:melee |ranged )?attack\b/i,
];

const hasLine = (f: Record<string, string>, k: string) => typeof f[k] === 'string' && f[k].trim().length > 0;
const SECONDARY_TARGET = /^\s*Secondary Targets?$/;
const SECONDARY_BLOCK = /^\s*Secondary (?:Targets?|Attack Type|Attack)$/;

export function bookOrderKind(f: Record<string, string>): BookOrderKind {
  const keys = Object.keys(f).filter(k => hasLine(f, k));
  const secondaryTarget = keys.some(k => SECONDARY_TARGET.test(k));
  const secondaryAttack = keys.some(k => /^\s*Secondary Attack$/.test(k));
  const primaryLine = ['Target', 'Targets', 'Primary Target', 'Attack', 'Primary Attack'].some(k => hasLine(f, k));
  if (!primaryLine && (secondaryTarget || secondaryAttack)) return 'secondary-only';
  if (!hasLine(f, 'Effect') || hasLine(f, 'Primary Attack')) return null;
  if (hasLine(f, 'Primary Target') && secondaryTarget && !(hasLine(f, 'Attack') && secondaryAttack)) return 'primary-target';
  if (!hasLine(f, 'Attack')) return null;
  return EFFECT_LEADS_ATTACK.some(r => r.test(f['Effect'])) ? 'before-target' : null;
}

/**
 * Put a power's stat lines (any list carrying the compendium field `key`) in the order the book prints them. The
 * list comes in the fixed order the renderers build (Target, Attack, Hit, Miss, Effect, extra lines); this moves
 * the lines `bookOrderKind` names to where the book has them, and returns the list untouched for every other power.
 * Every renderer that draws a power's lines runs its list through here — the builder picker and drawer, the sheet
 * card (and the printed sheet, which draws the same card), the table card, the compendium page and the studio card.
 */
export function inBookOrder<T extends { key: string }>(items: T[], f: Record<string, string>): T[] {
  return inStoredOrder(derivedBookOrder(items, f), f);
}

/** The reserved key the API puts a power's STORED printed order under (migration 105, column `entries.field_order`):
 *  the labels of its attack lines in the order the book prints them, kept only for the powers whose order the rule
 *  above cannot read from the wording. */
export const STORED_ORDER_KEY = '_order';

export function storedLineOrder(f: Record<string, unknown> | null | undefined): string[] | null {
  const o = f ? (f as Record<string, unknown>)[STORED_ORDER_KEY] : null;
  return Array.isArray(o) && o.length && o.every(k => typeof k === 'string') ? (o as string[]) : null;
}

/** The API sends the stored order NEXT to `fields` (`fieldOrder`), never inside it: `fields` feeds the engine's
 *  compiler and source ledger and dozens of key loops. A renderer hands its fields here before ordering them: the
 *  copy carries the order as a non-enumerable `_order`, which `inBookOrder` reads and no key loop or JSON sees. */
export function withStoredOrder(f: Record<string, string>, order: readonly string[] | null | undefined): Record<string, string> {
  if (!Array.isArray(order) || !order.length) return f;
  return Object.defineProperty({ ...f }, STORED_ORDER_KEY, { value: order.slice(), enumerable: false });
}

/** The stored order wins over the derived one, label by label: the lines it names take, in its order, the places
 *  those same lines hold in the derived order; every other line keeps its derived place, and a stored label the
 *  entry does not have is ignored (production's patched `fields` may have a label the mirror lacks, or lack one). */
function inStoredOrder<T extends { key: string }>(items: T[], f: Record<string, string>): T[] {
  const stored = storedLineOrder(f);
  if (!stored) return items;
  const rank = new Map<string, number>();
  stored.forEach((k, i) => { if (!rank.has(k)) rank.set(k, i); });
  const at: number[] = [];
  items.forEach((it, i) => { if (rank.has(it.key)) at.push(i); });
  if (at.length < 2) return items;
  const moved = at.map(i => items[i]).sort((a, b) => rank.get(a.key)! - rank.get(b.key)!);
  const out = items.slice();
  at.forEach((pos, j) => { out[pos] = moved[j]; });
  return out;
}

function derivedBookOrder<T extends { key: string }>(items: T[], f: Record<string, string>): T[] {
  const kind = bookOrderKind(f);
  if (!kind) return items;
  const out = items.slice();
  const at = (pred: (k: string) => boolean) => out.findIndex(it => pred(it.key));
  const pull = (pred: (k: string) => boolean): T[] => {
    const got: T[] = [];
    for (let i = out.length - 1; i >= 0; i--) if (pred(out[i].key)) got.unshift(...out.splice(i, 1));
    return got;
  };
  if (kind === 'secondary-only') {
    const block = pull(k => SECONDARY_BLOCK.test(k));
    let i = at(k => k === 'Hit' || k === 'Miss' || k === 'Effect');
    if (i < 0) i = out.length;
    out.splice(i, 0, ...block);
    return out;
  }
  const effect = pull(k => k === 'Effect');
  if (!effect.length) return items;
  if (kind === 'before-target') {
    let i = at(k => k === 'Target' || k === 'Targets');
    if (i < 0) i = at(k => k === 'Attack');
    if (i < 0) return items;
    out.splice(i, 0, ...effect);
    return out;
  }
  // 'primary-target': Primary Target, its Effect, then the secondary target's block with the plain Attack/Hit/Miss.
  const plain = pull(k => k === 'Attack' || k === 'Hit' || k === 'Miss');
  const p = at(k => k === 'Primary Target');
  out.splice(p + 1, 0, ...effect);
  let s = at(k => SECONDARY_TARGET.test(k));
  if (s < 0) { out.push(...plain); return out; }
  // Keep the secondary attack's own range line ("Close burst 1 centered on the primary target") with its target.
  while (s + 1 < out.length && /^\s*(Secondary Attack Type|Close|Area|Melee|Ranged|Personal)\b/i.test(out[s + 1].key)) s++;
  out.splice(s + 1, 0, ...plain);
  return out;
}
