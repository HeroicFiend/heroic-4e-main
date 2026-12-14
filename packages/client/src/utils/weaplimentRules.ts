/**
 * Weapliment declarations for a SAVED character, resolved live.
 *
 * A save snapshots each item's `rawRules` at equip time, so a declaration the
 * equipment-details service only started deriving later — the weapliment
 * marker, tracker JHhqTb2p83JS511SnInX — never reaches a character that was
 * saved before it. The builder brings those rows forward on its next load and
 * records the revision; every OTHER surface reads the saved payload directly
 * and would wait forever for a builder visit that may never come.
 *
 * So the delve seat and the ordinary VTT both ask the service themselves,
 * through this module. The rules are the same on both:
 *
 *   BOUNDED   — only equipped rows in a slot an implement can be held in,
 *               only rows whose saved rules declare nothing of their own,
 *               only official rows, chunked to the route's 30-id limit, and
 *               every request capped in time and attempts. A caller that
 *               awaits this must never be able to hang on it.
 *   DEGRADING — a failure returns the saved rules and a sentence to show.
 *               It is never a refusal: the character is perfectly playable
 *               with the declaration it has been missing all along.
 *   READ-ONLY — nothing here writes to the payload. The patched build is a
 *               view handed to the power math; the save is untouched, and a
 *               surface that never saves never persists any of it.
 */

import type { RuleNode } from '@heroic4e/shared';
import { fetchWithRetry } from '../api/fetch-retry.js';
import { baseEntryId } from '../utils/entryId.js';

/** The slots an item can be the character's implement from. Mirrors
 *  `selectHeldImplement`'s own order in usePowerUsage. */
export const IMPLEMENT_SLOTS = new Set(['implement', 'mainHand', 'offHand', 'weapon']);

const HOMEBREW_RE = /^homebrew:/;

/** Does this row's own rules carry a class-scoped implement declaration?
 *  `_ImplementForPower` / `_ImplementForClass` is the corpus's marker, and
 *  the equipment-details service derives one from a row's printed sentence. */
export function declaresImplementScope(rawRules: unknown): boolean {
  if (!Array.isArray(rawRules)) return false;
  return rawRules.some(n => {
    const node = n as { tag?: string; attrs?: Record<string, string> } | null;
    if (node?.tag !== 'modify') return false;
    const field = String(node.attrs?.['Field'] ?? node.attrs?.['field'] ?? '').trim();
    return field === '_ImplementForPower' || field === '_ImplementForClass';
  });
}

/** Equipment rows as every payload generation stores them. */
type EquipRow = Record<string, unknown> & { enchantment?: Record<string, unknown> };

function equippedRows(payload: unknown): EquipRow[] {
  const rows = (payload as { selectedEquipment?: unknown } | null)?.selectedEquipment;
  return Array.isArray(rows) ? rows as EquipRow[] : [];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/**
 * The entry ids worth asking the service about: equipped, in a slot an
 * implement can be held in, official, and declaring nothing already. An
 * enchantment is asked about beside its base — a weapliment composed through
 * the enchant flow carries the declaration on the ENCHANTMENT.
 */
export function unmarkedImplementCandidates(payload: unknown): string[] {
  // `_ImplementEquiv` is the OTHER half of the same declaration — 170 corpus
  // rows whose implement typing exists nowhere in their rule nodes (the
  // Songbow family's "Instrument"). A row that already carries one, on
  // itself or its enchantment, has nothing to ask about either.
  const typed = (row: EquipRow) => !!str(row.implementEquiv) || !!str(row.enchantment?.implementEquiv);
  return [...new Set(equippedRows(payload)
    .filter(row => IMPLEMENT_SLOTS.has(str(row.equippedSlot) ?? '')
      && !typed(row)
      && !declaresImplementScope(row.rawRules)
      && !declaresImplementScope(row.enchantment?.rawRules))
    .flatMap(row => [str(row.id), str(row.enchantment?.id)])
    .filter((x): x is string => !!x && !HOMEBREW_RE.test(x))
    .map(baseEntryId))];
}

/** The equipment-details service's CURRENT rule nodes for these entries.
 *  Chunked to the route's 30-id limit; every attempt capped in time, and the
 *  attempts capped in number, so no caller can hang on a dead connection. */
export async function fetchCurrentItemRules(ids: string[]): Promise<Array<{ id: string; rawRules: RuleNode[]; implementEquiv: string | null }>> {
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  const out: Array<{ id: string; rawRules: RuleNode[]; implementEquiv: string | null }> = [];
  for (let i = 0; i < ids.length; i += 30) {
    const res = await fetchWithRetry(`${base}/api/interpreter/equipment-details`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 30) }),
    }, { timeoutMs: 6000, retries: 1, backoffMs: 400 });
    if (!res.ok) throw new Error(`equipment-details ${res.status}`);
    const data = await res.json() as { items?: Array<{ id?: string; rawRules?: unknown; implementEquiv?: unknown }> };
    for (const it of data.items ?? []) {
      if (typeof it.id === 'string' && Array.isArray(it.rawRules)) {
        out.push({ id: it.id, rawRules: it.rawRules as RuleNode[], implementEquiv: typeof it.implementEquiv === 'string' && it.implementEquiv ? it.implementEquiv : null });
      }
    }
  }
  return out;
}

export interface ResolvedWeapliments {
  /** Entry id → the service's current rules, for the rows that DECLARE one.
   *  Rows that declare nothing are left out: the saved rules already say so,
   *  and carrying the rest would be churn. */
  itemRules: Record<string, RuleNode[]>;
  /** Entry id → the implement TYPE the row counts as (`_ImplementEquiv`),
   *  for rows that carry one. The character's implement proficiency still
   *  gates it — this says WHICH implement the item is, not that it is one. */
  itemImplementEquiv: Record<string, string>;
  /** A sentence to show when the lookup could not be made. */
  warning?: string;
}

/**
 * Ask the service what the character's equipped rows declare TODAY.
 *
 * Never throws. An empty result means "nothing to add" — which is also what a
 * failure leaves behind, with `warning` set so the surface can say so.
 */
export async function resolveWeaplimentRules(payload: unknown): Promise<ResolvedWeapliments> {
  const ids = unmarkedImplementCandidates(payload);
  if (ids.length === 0) return { itemRules: {}, itemImplementEquiv: {} };
  try {
    const itemRules: Record<string, RuleNode[]> = {};
    const itemImplementEquiv: Record<string, string> = {};
    for (const row of await fetchCurrentItemRules(ids)) {
      if (declaresImplementScope(row.rawRules)) itemRules[row.id] = row.rawRules;
      if (row.implementEquiv) itemImplementEquiv[row.id] = row.implementEquiv;
    }
    return { itemRules, itemImplementEquiv };
  } catch (e) {
    return {
      itemRules: {}, itemImplementEquiv: {},
      warning: `could not re-read this build's equipment rules (${(e as Error).message}) — an item saved before its implement declaration existed may not be bound as the implement`,
    };
  }
}

/**
 * The build as the power math should see it: the same payload with the
 * service's current rules on the rows that declare one, plus (when the caller
 * has them) the hybrid halves' `_BaseClass` mapping the authored rows need.
 *
 * The payload itself is never mutated — this is a view, and the object handed
 * back shares every part neither of those two things touches.
 */
export function withWeaplimentRules<T>(
  payload: T,
  resolved: Pick<ResolvedWeapliments, 'itemRules'> & Partial<Pick<ResolvedWeapliments, 'itemImplementEquiv'>> | undefined,
  hybridBaseClassIds?: Record<string, string>,
): T {
  const itemRules = resolved?.itemRules ?? {};
  const equiv = resolved?.itemImplementEquiv ?? {};
  const hasAny = Object.keys(itemRules).length > 0 || Object.keys(equiv).length > 0;
  if (!hasAny && !hybridBaseClassIds) return payload;
  const record = (payload ?? {}) as unknown as Record<string, unknown>;
  const rows = record.selectedEquipment as EquipRow[] | undefined;
  /** One half of a composed item — the base row or its enchantment. */
  const patch = (half: EquipRow | undefined): EquipRow | undefined => {
    const id = half && str(half.id) ? baseEntryId(str(half.id)!) : null;
    if (!half || !id) return half;
    const rules = itemRules[id];
    // Only ADDS: a typing the row already carries is what the player saved,
    // and nothing here overwrites it.
    const typing = !str(half.implementEquiv) ? equiv[id] : undefined;
    if (!rules && !typing) return half;
    return { ...half, ...(rules ? { rawRules: rules } : {}), ...(typing ? { implementEquiv: typing } : {}) };
  };
  const patched = hasAny && Array.isArray(rows) ? rows.map(row => {
    const own = patch(row);
    const ench = patch(row.enchantment);
    if (own === row && ench === row.enchantment) return row;
    return { ...(own ?? row), ...(ench && ench !== row.enchantment ? { enchantment: ench } : {}) };
  }) : rows;
  return {
    ...record,
    ...(hybridBaseClassIds ? { hybridBaseClassIds } : {}),
    ...(patched ? { selectedEquipment: patched } : {}),
  } as unknown as T;
}

// ── what this character may browse as an implement ────────────────────────

/** The implement TYPES a character is proficient with, lowercased.
 *  "Implement Proficiency (Holy Symbol)" → "holy symbol". */
export function implementProficiencyTypes(proficiencies: readonly string[]): Set<string> {
  const out = new Set<string>();
  for (const p of proficiencies) {
    const m = /^Implement\s+Proficiency\s*\(\s*([^)]+?)\s*\)$/i.exec(p.trim());
    if (!m) continue;
    // Every ki-focus class prints the grant in the PLURAL — "Implement Proficiency
    // (Ki Focuses)" for the monk, the vampire and their hybrids — while the rows
    // file the type in the singular ("Ki Focus"), so the printed form alone asked
    // for no ki focus and admitted none (g8cIakWsFjdXwyK9V8JJ: a
    // vampire's implement browse offered holy symbols only). The singular rides
    // beside the printed form; a grant already singular adds nothing new.
    const printed = m[1].trim().toLowerCase();
    out.add(printed);
    out.add(singularImplementType(printed));
  }
  return out;
}

/** "ki focuses" → "ki focus", "holy symbols" → "holy symbol"; a form that is
 *  already singular ("ki focus", "staff", "tome") comes back as it is. Plain
 *  English number, not a list of implement names. */
export function singularImplementType(type: string): string {
  const t = type.trim().toLowerCase();
  if (/(?:ss|us|is)$/.test(t)) return t;
  if (/(?:[sxz]|ch|sh)es$/.test(t)) return t.slice(0, -2);
  if (/[^s]s$/.test(t)) return t.slice(0, -1);
  return t;
}

/** A browse row, as /api/builder/equipment returns it. */
export interface BrowseRow {
  id?: string;
  internalId?: string | null;
  name?: string;
  category?: string | null;
  magicItemType?: string | null;
  itemSlot?: string | null;
  /** The row's Group ("Staff", "Orb", "Light Blade") — where 31 of the 39 superior implements file their type. */
  weaponGroup?: string | null;
}

/**
 * A superior implement (PHB3) is usable only with Superior Implement Training for THAT implement. The feat
 * variants are named "Superior Implement Training (Mindwarp staff)"; the character's selected and granted
 * names are what the browser checks. (Discord, 2026-09-12): a user's Mindwarp staff, feat and staff
 * proficiency in hand, was never listed.
 */
export function superiorImplementProficiency(itemName: string, featNames: Iterable<string>): boolean {
  const name = itemName.trim().toLowerCase();
  if (!name) return false;
  const want = `superior implement training (${name})`;
  const feats = [...featNames].map(n => String(n).trim().toLowerCase());
  if (feats.includes(want)) return true;
  // An enchantment composes a DISPLAY name over the base ("Accurate orb of
  // Resilient Tenacity +1"), and callers that only have that name would
  // otherwise read the training as absent the moment the orb was enchanted
  // (0.8.308, m6rai8zCpEpFujka8QYR). The base name survives inside
  // the composed one — either in front of the "of …" phrase or behind the
  // enchantment's adjective — so the feat's own parenthetical is looked for
  // as a whole phrase. Only superior implements reach this check, so there is
  // no other kind of item a stray match could wave through.
  for (const feat of feats) {
    const inside = /^superior implement training \((.+)\)$/.exec(feat)?.[1];
    if (!inside) continue;
    const escaped = inside.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`(?:^|\\s)${escaped}(?:\\s|$)`).test(name)) return true;
  }
  return false;
}

/** What the equipment-details service says about one row, when asked. */
export interface RowDeclaration {
  /** The implement type it counts as (`_ImplementEquiv`), lowercased. */
  implementEquiv?: string | null;
  /** Classes its printed sentence scopes it to, lowercased. */
  implementFor?: readonly string[] | null;
}

/**
 * Could THIS character use THIS row as an implement?
 *
 * Five ways, and no hand-written list of item names behind any of them:
 *
 *  1. it is a printed implement of a type the character is proficient with
 *     (`magicItemType` — Wand, Orb, Staff, Tome, Holy Symbol, Ki Focus…);
 *  2. it is a SUPERIOR implement, whose row files the type in `itemSlot`;
 *  3. the row's own declaration says so — `_ImplementEquiv` matching a
 *     proficiency, or a printed sentence scoping it to this class. That is
 *     the weapon-implement case (songblades and the rest), and it comes from
 *     the same declaration service the sheet reads;
 *  4. one of the character's own FEATURES names it — Totem Blade by weapon
 *     id, Bow Caster by weapon name.
 *
 * Honest by construction: a Fighter has no implement proficiency, no
 * class-scoped declaration and no implement-granting feature, so nothing
 * passes and the Implement browser is empty rather than full of armour.
 */
export function canUseAsImplement(
  row: BrowseRow,
  opts: {
    implementTypes: ReadonlySet<string>;
    classNames?: readonly string[];
    grantTargets?: ReadonlySet<string>;
    declaration?: RowDeclaration | null;
  },
): boolean {
  const type = (row.magicItemType ?? '').trim().toLowerCase();
  if (type && opts.implementTypes.has(type)) return true;

  // 2 — a superior implement files its type in the slot for ki focuses only ("Ki Focus"); the other 31
  // rows file "Off-hand" there and carry the type as their Group ("Staff", "Orb", "Rod", "Holy Symbol",
  // "Totem", "Wand", "Tome"), so the slot alone admitted no staff at all (a user's Mindwarp staff,
  // Discord 2026-09-12). Weapon-shaped ones ("Accurate dagger", Group "Light Blade") are typed by their
  // declaration below.
  if ((row.category ?? '') === 'superior-implement') {
    const slot = (row.itemSlot ?? '').trim().toLowerCase();
    if (slot && opts.implementTypes.has(slot)) return true;
    const group = (row.weaponGroup ?? '').trim().toLowerCase();
    if (group && opts.implementTypes.has(group)) return true;
  }

  // 5 — a weapon whose GROUP is an implement type the character holds: a staff is also a quarterstaff
  //     (Rules Compendium p.274), and the power math already binds a Staff-group weapon in the implement slot
  //     to Implement Proficiency (Staff). The browser said no because the row is filed as a weapon
  //     (NS9wk21sBnRdVzBWfp3B: a druid's implement browser had no quarterstaff).
  if ((row.category ?? '') === 'weapon') {
    const group = (row.weaponGroup ?? '').trim().toLowerCase();
    if (group && opts.implementTypes.has(group)) return true;
  }

  const equiv = (opts.declaration?.implementEquiv ?? '').trim().toLowerCase();
  if (equiv && equiv.split(',').some(t => opts.implementTypes.has(t.trim()))) return true;

  const scoped = (opts.declaration?.implementFor ?? []).map(c => c.trim().toLowerCase());
  if (scoped.length && (opts.classNames ?? []).some(c => scoped.includes(c.trim().toLowerCase()))) return true;

  const targets = opts.grantTargets;
  if (targets?.size) {
    const id = (row.internalId ?? '').trim().toLowerCase();
    const name = (row.name ?? '').trim().toLowerCase();
    if ((id && targets.has(id)) || (name && targets.has(name))) return true;
    // A feature names the BASE weapon ("Longbow"); the row is usually the
    // enchanted composite ("Magic Longbow +3"), so a contained name counts.
    if (name && [...targets].some(t => !t.startsWith('id_') && name.includes(t))) return true;
  }
  return false;
}

/** The service's declaration for these browse rows, keyed by entry id.
 *  Never throws: an unreadable service simply declares nothing, and the
 *  browser falls back to what the rows say about themselves. */
export async function fetchRowDeclarations(ids: string[]): Promise<Record<string, RowDeclaration>> {
  const out: Record<string, RowDeclaration> = {};
  if (ids.length === 0) return out;
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  try {
    for (let i = 0; i < ids.length; i += 30) {
      const res = await fetchWithRetry(`${base}/api/interpreter/equipment-details`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 30) }),
      }, { timeoutMs: 6000, retries: 1, backoffMs: 400 });
      if (!res.ok) break;
      const data = await res.json() as { items?: Array<{ id?: string; implementEquiv?: unknown; implementFor?: unknown; rawRules?: unknown }> };
      for (const it of data.items ?? []) {
        if (typeof it.id !== 'string') continue;
        out[it.id] = {
          implementEquiv: typeof it.implementEquiv === 'string' ? it.implementEquiv : null,
          implementFor: Array.isArray(it.implementFor) ? it.implementFor.filter((c): c is string => typeof c === 'string') : null,
        };
      }
    }
  } catch { /* the browser degrades to the rows' own fields */ }
  return out;
}

/**
 * The rows a character's own FEATURES name, resolved exactly.
 *
 * Totem Blade names 34 weapons by INTERNAL ID; Bow Caster and the rest name
 * theirs by NAME. Neither shape appears in an implement-slot query, so they
 * are fetched by identity rather than hoped for in a page of results — one
 * batch for the ids, one small query per name.
 *
 * Never throws: a target that cannot be resolved is simply not offered.
 */
export async function fetchGrantedImplementRows(
  targets: ReadonlySet<string>,
  level: number,
): Promise<BrowseRow[]> {
  if (targets.size === 0) return [];
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  const ids = [...targets].filter(t => t.startsWith('id_'));
  const names = [...targets].filter(t => !t.startsWith('id_'));
  const rows: BrowseRow[] = [];

  if (ids.length) {
    try {
      // entry-details takes internal ids (the equipment route takes uuids).
      for (let i = 0; i < ids.length; i += 150) {
        const res = await fetchWithRetry(`${base}/api/builder/entry-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: ids.slice(i, i + 150).map(x => x.toUpperCase()) }),
        }, { timeoutMs: 6000, retries: 1, backoffMs: 400 });
        if (!res.ok) break;
        const data = await res.json() as { entries?: Array<Record<string, unknown>> };
        for (const e of data.entries ?? []) {
          if (typeof e.id === 'string' && typeof e.name === 'string') {
            rows.push({
              id: e.id, internalId: typeof e.internalId === 'string' ? e.internalId : null,
              name: e.name, category: typeof e.category === 'string' ? e.category : null,
              magicItemType: typeof e.magicItemType === 'string' ? e.magicItemType : null,
              itemSlot: typeof e.itemSlot === 'string' ? e.itemSlot : null,
            });
          }
        }
      }
    } catch { /* unresolved targets are simply not offered */ }
  }

  for (const name of names) {
    try {
      const res = await fetchWithRetry(
        `${base}/api/builder/equipment?nameExact=${encodeURIComponent(name)}&limit=1&level=${Math.max(1, level)}`,
        undefined, { timeoutMs: 6000, retries: 1, backoffMs: 400 });
      if (!res.ok) continue;
      const data = await res.json() as { items?: BrowseRow[] };
      for (const it of data.items ?? []) if (it?.id) rows.push(it);
    } catch { /* same */ }
  }
  return rows;
}
