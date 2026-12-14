/**
 * lane V (9XbqSppc): "Selected parcels doesn't saved". The planner's list came straight from the campaign the
 * dashboard holds, which `useCampaign` hands out read-only (`readonly(currentCampaign)`). Ticking a box set
 * `distributed` on a read-only object — refused without a word in a production build — so the count never moved, the
 * "saving…" write sent the list unchanged, and a reload showed every box empty again. Freshly generated parcels were
 * the planner's own objects, so ticks right after Generate did save, which hid it.
 *
 * The planner now keeps plain copies of its own and changes them by replacing the row.
 *
 * 0.8.366 (rYdFbMDC — "Treasure Parcel Creator Only Uses One Character's Wishlist"): the item parcels
 * were filled by one fixed rule — every wish of the party in one list sorted by level, each parcel taking the first
 * wish at or under its level. Sorting kept the members' order within a level, so on a party whose wishlists each hold
 * one item of levels 2-5 (the reporter's: four lists exactly like that) the first member's list won every parcel; nothing was
 * random, so pressing again gave the same four, and a level change moved one. Neither earlier ticket in this area
 * touched it: 9XbqSppc (0.8.362) made ticks save, KEHaSnwt (0.8.363) gave the wishlist its own icon and drawer; the
 * fill rule was the one written with the planner (0.8.051) and never changed. `drawWishes` below replaces it: the
 * DMG's way (p.125: "making sure to place an item from a different character's list each time").
 */

export interface ParcelSuggestion {
  entryId: string;
  name: string;
  level: number | null;
  /** Whose wish (username). */
  username: string;
  uid?: string;
  internalId?: string;
  goldCost?: number | null;
  /** Other members who wished for the same item. */
  alsoFor?: string[];
}

export interface TreasureParcel {
  id: string;
  label: string;
  distributed: boolean;
  note?: string;
  suggestion?: ParcelSuggestion | null;
  /** 0.8.366: 'item' (a magic item of `level`) or 'money' (worth `value` gp). Older lists have neither. */
  kind?: 'item' | 'money';
  level?: number;
  /** gp value of a money parcel as given (after any varying). */
  value?: number;
  /** gp value of the printed parcel (DMG) before varying. */
  printedValue?: number;
  /** The other printed ways of giving the same parcel ("two 100 gp gems", …). */
  alternatives?: string[];
  /** Where it came from: the DMG parcel lists, or a roll on the Rules Compendium table (treasure number `group`). */
  source?: 'dmg' | 'rc';
  group?: number;
  /** For an RC roll: which line of the table (coins, gems, art, item). */
  line?: string;
  /** Put into the campaign's loot pool already. */
  pooled?: boolean;
  /** The party level it was made for (a re-roll of one row uses it). */
  partyLevel?: number;
  /** DMG parcel number (5-10) of a money parcel. */
  number?: number;
}

const OPTIONAL_KEYS = ['note', 'kind', 'level', 'value', 'printedValue', 'source', 'group', 'line', 'pooled', 'partyLevel', 'number'] as const;

/** Plain, writable copies of the parcels the campaign holds (read-only proxies or Firestore data). */
export function copyParcels(raw: ReadonlyArray<Readonly<TreasureParcel>> | null | undefined): TreasureParcel[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(p => p && typeof p.id === 'string').map(p => {
    const out: TreasureParcel = { id: p.id, label: String(p.label ?? ''), distributed: p.distributed === true };
    for (const k of OPTIONAL_KEYS) {
      const v = (p as Record<string, unknown>)[k];
      if (v !== undefined && v !== null) (out as unknown as Record<string, unknown>)[k] = v;
    }
    if (Array.isArray(p.alternatives)) out.alternatives = [...p.alternatives];
    if (p.suggestion !== undefined) {
      out.suggestion = p.suggestion
        ? { ...p.suggestion, ...(Array.isArray(p.suggestion.alsoFor) ? { alsoFor: [...p.suggestion.alsoFor] } : {}) }
        : null;
    }
    return out;
  });
}

/** The list with one parcel's tick flipped (a new row; nothing mutated). */
export function toggleParcel(list: readonly TreasureParcel[], id: string): TreasureParcel[] {
  return list.map(p => (p.id === id ? { ...p, distributed: !p.distributed } : p));
}

/** Same parcels, same ticks — a server echo that matches what the planner shows. */
export function sameParcels(a: readonly TreasureParcel[], b: readonly TreasureParcel[]): boolean {
  return a.length === b.length && a.every((p, i) => p.id === b[i].id && p.label === b[i].label
    && p.distributed === b[i].distributed && p.pooled === b[i].pooled
    && (p.suggestion?.entryId ?? null) === (b[i].suggestion?.entryId ?? null));
}

// ── Item parcels by party size (DMG p.125, "Character Group Size and Treasure Parcels") ──────────────────────────────

/** The magic item parcels' levels above the party level, for a party of `size` characters, and whether parcel 5 (the
 *  largest monetary parcel) is removed (a party of one). Five characters use the parcels as given: +4, +3, +2, +1. */
export function itemParcelOffsets(size: number): { offsets: number[]; dropParcel5: boolean } {
  const n = Math.max(1, Math.min(8, Math.round(size) || 5));
  switch (n) {
    case 8: return { offsets: [4, 3, 3, 2, 2, 1, 1], dropParcel5: false };
    case 7: return { offsets: [4, 3, 2, 2, 1, 1], dropParcel5: false };
    case 6: return { offsets: [4, 3, 2, 2, 1], dropParcel5: false };
    case 4: return { offsets: [4, 3, 1], dropParcel5: false };
    case 3: return { offsets: [4, 2], dropParcel5: false };
    case 2: return { offsets: [2], dropParcel5: false };
    case 1: return { offsets: [2], dropParcel5: true };
    default: return { offsets: [4, 3, 2, 1], dropParcel5: false };
  }
}

// ── Wishlist draw ─────────────────────────────────────────────────────────────────────────────────────────────────────

export interface WishCandidate {
  uid: string;
  username: string;
  entryId: string;
  name: string;
  level: number | null;
  internalId?: string;
  goldCost?: number | null;
}

export type Rng = () => number;

function pickRandom<T>(list: readonly T[], rng: Rng): T {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/**
 * Fill item parcels from the party's wishlists the DMG's way (p.125): an item from a different character's list each
 * time, before anyone's list is used twice; each parcel takes a wish as close to its own level as the lists allow
 * (never above it); among the members equally due and equally close, chance decides — so pressing again gives a
 * different fair draw. `taken` holds wishes already placed in other parcels (an entry id is placed once, whoever
 * else wished for it), `served` how many parcels each member already has (for re-rolling one parcel). Returns one
 * suggestion per parcel level, or null where no list has an item at or under that level.
 */
export function drawWishes(
  parcelLevels: readonly number[],
  wishes: readonly WishCandidate[],
  rng: Rng = Math.random,
  opts: { taken?: Iterable<string>; served?: ReadonlyMap<string, number>; avoid?: Iterable<string> } = {},
): Array<ParcelSuggestion | null> {
  const used = new Set<string>(opts.taken ?? []);
  const avoid = new Set<string>(opts.avoid ?? []);
  const served = new Map<string, number>(opts.served ?? []);
  const wantedBy = new Map<string, string[]>();
  for (const w of wishes) {
    const list = wantedBy.get(w.entryId) ?? [];
    if (!list.includes(w.username)) list.push(w.username);
    wantedBy.set(w.entryId, list);
  }
  return parcelLevels.map(parcelLevel => {
    const fits = (w: WishCandidate, avoiding: boolean) => w.level != null && w.level <= parcelLevel
      && !used.has(w.entryId) && (!avoiding || !avoid.has(w.entryId));
    let open = wishes.filter(w => fits(w, true));
    if (open.length === 0) open = wishes.filter(w => fits(w, false));
    if (open.length === 0) return null;
    // Least served first, then the closest level; random among what is left.
    const leastServed = Math.min(...open.map(w => served.get(w.uid) ?? 0));
    const due = open.filter(w => (served.get(w.uid) ?? 0) === leastServed);
    const bestLevel = Math.max(...due.map(w => w.level as number));
    const closest = due.filter(w => w.level === bestLevel);
    const pick = pickRandom(closest, rng);
    used.add(pick.entryId);
    served.set(pick.uid, (served.get(pick.uid) ?? 0) + 1);
    const others = (wantedBy.get(pick.entryId) ?? []).filter(u => u !== pick.username);
    const out: ParcelSuggestion = {
      entryId: pick.entryId, name: pick.name, level: pick.level, username: pick.username, uid: pick.uid,
    };
    if (pick.internalId) out.internalId = pick.internalId;
    if (pick.goldCost != null) out.goldCost = pick.goldCost;
    if (others.length) out.alsoFor = others;
    return out;
  });
}
