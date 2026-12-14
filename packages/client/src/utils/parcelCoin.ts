/**
 * 0.8.366 (ujjgJfqs — "More Randomized Treasure"): the monetary parcels of the DMG (pp. 126-129) read
 * as parts — coins, gems, art objects, potions — so the planner can give a parcel any of its printed forms and vary
 * the coin without changing what a level's treasure is worth.
 *
 * Before this the planner gave every level six parcels of fixed shares of twice an item's price (30/25/15/15/10/5 %),
 * labelled "N gp (coins, gems, or art)": not the printed parcels (level 1 printed 200/180/120/120/60/40 gp, it gave
 * 216/180/108/108/72/36), always the same round amounts, never a gem, an art object or a potion.
 */
import { DMG_TREASURE_PARCELS } from '../data/dmgTreasureParcels.js';
import type { Rng } from './treasureParcels.js';

export type CoinUnit = 'cp' | 'sp' | 'gp' | 'pp' | 'ad';
export type PotionKind = 'healing' | 'vitality' | 'recovery' | 'life';
export type ParcelPart =
  | { kind: 'coin'; unit: CoinUnit; n: number }
  | { kind: 'gem'; n: number; each: number }
  | { kind: 'art'; n: number; each: number }
  | { kind: 'potion'; n: number; potion: PotionKind };

/** gp per coin (PHB p.222: 10 cp = 1 sp, 10 sp = 1 gp, 100 gp = 1 pp; DMG p.124: 1 astral diamond = 10,000 gp). */
export const UNIT_GP: Record<CoinUnit, number> = { cp: 0.01, sp: 0.1, gp: 1, pp: 100, ad: 10000 };
/** The prices the printed parcels balance their potions at (the compendium now lists a potion of life at 125,000 gp;
 *  the DMG's parcels count it at 100,000). The loot pool sells a potion at the compendium entry's price. */
export const POTION_GP: Record<PotionKind, number> = { healing: 50, vitality: 1000, recovery: 25000, life: 100000 };

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30,
};
const NUM_WORD = Object.fromEntries(Object.entries(WORDS).map(([w, n]) => [n, w]));
const num = (s: string) => Number(s.replace(/,/g, ''));
const count = (s: string): number | null => (/^\d/.test(s) ? num(s) : WORDS[s] ?? null);

/** One printed alternative ("one 100 gp gem + 200 sp") as parts; null when a part is not one of the printed kinds. */
export function parseAlternative(text: string): ParcelPart[] | null {
  const parts: ParcelPart[] = [];
  for (const raw of text.split('+')) {
    const t = raw.trim();
    let m = /^([\d,]+) (cp|sp|gp|pp|ad)$/.exec(t);
    if (m) { parts.push({ kind: 'coin', unit: m[2] as CoinUnit, n: num(m[1]) }); continue; }
    m = /^(\w+) ([\d,]+) gp (gems?|art objects?)$/.exec(t);
    if (m && count(m[1]) != null) {
      parts.push({ kind: m[3].startsWith('gem') ? 'gem' : 'art', n: count(m[1]) as number, each: num(m[2]) });
      continue;
    }
    m = /^(\w+) potions? of (healing|vitality|recovery|life)$/.exec(t);
    if (m && count(m[1]) != null) { parts.push({ kind: 'potion', n: count(m[1]) as number, potion: m[2] as PotionKind }); continue; }
    return null;
  }
  return parts;
}

export function partValue(p: ParcelPart): number {
  switch (p.kind) {
    case 'coin': return p.n * UNIT_GP[p.unit];
    case 'gem': case 'art': return p.n * p.each;
    case 'potion': return p.n * POTION_GP[p.potion];
  }
}
/** gp value, rounded to the copper. */
export function partsValue(parts: readonly ParcelPart[]): number {
  return Math.round(parts.reduce((s, p) => s + partValue(p), 0) * 100) / 100;
}

const grouped = (n: number) => n.toLocaleString('en-US');
const countWord = (n: number) => NUM_WORD[n] ?? grouped(n);
export function formatPart(p: ParcelPart): string {
  switch (p.kind) {
    case 'coin': return `${grouped(p.n)} ${p.unit}`;
    case 'gem': return `${countWord(p.n)} ${grouped(p.each)} gp gem${p.n === 1 ? '' : 's'}`;
    case 'art': return `${countWord(p.n)} ${grouped(p.each)} gp art object${p.n === 1 ? '' : 's'}`;
    case 'potion': return `${countWord(p.n)} potion${p.n === 1 ? '' : 's'} of ${p.potion}`;
  }
}
export function formatParts(parts: readonly ParcelPart[]): string {
  return parts.map(formatPart).join(' + ');
}
/** "1,500 gp" / "12.5 gp" / "4,500 pp": a gp value written for a person. */
export function formatGp(gp: number): string {
  return `${gp.toLocaleString('en-US', { maximumFractionDigits: 2 })} gp`;
}

export interface PrintedParcel {
  /** 5…10, as printed. */
  number: number;
  /** gp value of the parcel (its coin form). */
  value: number;
  /** The printed alternatives that are worth the parcel's value, coin form first (print errors left out). */
  alternatives: ParcelPart[][];
  /** Every printed alternative as printed. */
  printed: string[];
}

/** The six printed monetary parcels for a party level (1-30). */
export function printedParcels(level: number): PrintedParcel[] {
  const l = Math.max(1, Math.min(30, Math.round(level) || 1));
  return DMG_TREASURE_PARCELS[l].parcels.map((alts, i) => {
    const parsed = alts.map(parseAlternative);
    const value = parsed[0] ? partsValue(parsed[0]) : 0;
    return {
      number: i + 5,
      value,
      alternatives: parsed.filter((p): p is ParcelPart[] => !!p && partsValue(p) === value),
      printed: [...alts],
    };
  });
}

/** The printed total for a level, in gp. */
export function printedTotalGp(level: number): number {
  const l = Math.max(1, Math.min(30, Math.round(level) || 1));
  const m = /^([\d,]+) (gp|pp)$/.exec(DMG_TREASURE_PARCELS[l].total);
  return m ? num(m[1]) * UNIT_GP[m[2] as CoinUnit] : 0;
}

/** The coin unit a level's treasure is counted in: gold through the paragon tier, platinum in the epic (DMG p.124). */
function mainUnit(level: number): 'gp' | 'pp' {
  return level >= 21 ? 'pp' : 'gp';
}

export interface GivenParcel {
  number: number;
  parts: ParcelPart[];
  value: number;
  printedValue: number;
  /** The other printed forms, for the DM to swap to by hand. */
  others: string[];
}

/**
 * The parcels as given. Plain: each printed parcel in its coin form. With `vary`:
 *  - each parcel takes one of its printed forms at random (coins; gems and art objects; potions — DMG p.126 "Mix");
 *  - the coin in the parcels that have any is moved about between them by up to about an eighth, to amounts that are
 *    not round (still whole coins of the level's own coin), the level's total kept to the coin — DMG p.125: what a
 *    level's treasure is worth is the rule, how it is spread is the DM's;
 *  - at levels 1-5, where silver still turns up (DMG p.124), part of a coin pile may be silver.
 */
export function giveParcels(level: number, opts: { vary?: boolean; rng?: Rng; dropParcel5?: boolean } = {}): GivenParcel[] {
  const rng = opts.rng ?? Math.random;
  const printed = printedParcels(level).filter(p => !(opts.dropParcel5 && p.number === 5));
  const out: GivenParcel[] = printed.map(p => {
    const alt = opts.vary ? p.alternatives[Math.floor(rng() * p.alternatives.length)] : p.alternatives[0];
    const parts = (alt ?? p.alternatives[0]).map(x => ({ ...x }));
    return {
      number: p.number, parts, value: p.value, printedValue: p.value,
      others: p.printed.filter(s => s !== formatParts(parts)),
    };
  });
  if (!opts.vary) return out;
  varyCoin(out, level, rng);
  return out;
}

function coinIn(p: GivenParcel, unit: CoinUnit): Extract<ParcelPart, { kind: 'coin' }> | undefined {
  return p.parts.find((x): x is Extract<ParcelPart, { kind: 'coin' }> => x.kind === 'coin' && x.unit === unit);
}

function varyCoin(parcels: GivenParcel[], level: number, rng: Rng): void {
  const unit = mainUnit(level);
  const withCoin = parcels.filter(p => (coinIn(p, unit)?.n ?? 0) >= 10);
  if (withCoin.length >= 2) {
    const before = withCoin.map(p => coinIn(p, unit)!.n);
    // The largest pile takes up the difference, so the level's total is kept to the coin.
    const biggest = withCoin.reduce((a, b) => (coinIn(b, unit)!.n > coinIn(a, unit)!.n ? b : a));
    let moved = 0;
    for (const p of withCoin) {
      if (p === biggest) continue;
      const c = coinIn(p, unit)!;
      const swing = Math.max(1, Math.round(c.n * (0.03 + rng() * 0.09))) * (rng() < 0.5 ? -1 : 1);
      const next = Math.max(1, c.n + swing);
      moved += next - c.n;
      c.n = next;
    }
    const big = coinIn(biggest, unit)!;
    // A round difference would leave the largest pile round: nudge one more coin across.
    if ((big.n - moved) % 10 === 0 && withCoin.length > 1) {
      const other = coinIn(withCoin.find(p => p !== biggest)!, unit)!;
      other.n += 1; moved += 1;
    }
    big.n -= moved;
    if (big.n < 1) withCoin.forEach((p, i) => { coinIn(p, unit)!.n = before[i]; });
  }
  if (level <= 5) {
    for (const p of parcels) {
      const c = coinIn(p, 'gp');
      if (!c || c.n < 20 || rng() < 0.5) continue;
      const toSilver = Math.max(1, Math.round(c.n * (0.1 + rng() * 0.2)));
      c.n -= toSilver;
      const sp = p.parts.find((x): x is Extract<ParcelPart, { kind: 'coin' }> => x.kind === 'coin' && x.unit === 'sp');
      if (sp) sp.n += toSilver * 10; else p.parts.push({ kind: 'coin', unit: 'sp', n: toSilver * 10 });
    }
  }
  for (const p of parcels) {
    p.parts = p.parts.filter(x => !(x.kind === 'coin' && x.n <= 0));
    p.value = partsValue(p.parts);
    p.others = printedParcels(level).find(q => q.number === p.number)?.printed ?? [];
  }
}

/** Re-roll one parcel: another of its printed forms, keeping what it is worth now (a varied coin amount stays). */
export function rerollParcel(level: number, number: number, currentValue: number, rng: Rng = Math.random, vary = true): GivenParcel | null {
  const p = printedParcels(level).find(q => q.number === number);
  if (!p) return null;
  const alt = p.alternatives[Math.floor(rng() * p.alternatives.length)].map(x => ({ ...x }));
  const unit = mainUnit(level);
  // A parcel whose coin was varied keeps its varied worth: the difference rides on the new form's coin (or is added
  // as coin when the form has none and the difference is more; a form with no coin to take it from stays printed).
  const delta = Math.round((currentValue - p.value) / UNIT_GP[unit]);
  if (delta !== 0) {
    const c = alt.find((x): x is Extract<ParcelPart, { kind: 'coin' }> => x.kind === 'coin' && x.unit === unit);
    if (c && c.n + delta > 0) c.n += delta;
    else if (!c && delta > 0) alt.push({ kind: 'coin', unit, n: delta });
  }
  const given: GivenParcel = { number, parts: alt, value: partsValue(alt), printedValue: p.value, others: p.printed };
  if (vary && level <= 5) {
    const c = coinIn(given, 'gp');
    if (c && c.n >= 20 && rng() < 0.5) {
      const toSilver = Math.max(1, Math.round(c.n * (0.1 + rng() * 0.2)));
      c.n -= toSilver;
      given.parts.push({ kind: 'coin', unit: 'sp', n: toSilver * 10 });
    }
  }
  given.value = partsValue(given.parts);
  return given;
}
