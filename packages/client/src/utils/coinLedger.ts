/**
 * The coin purse — what the character actually carries, in gp/sp/cp.
 *
 * (tracker jGBVebglwiJNd88tKH9h): "the only way to change gold is
 * Edit → starting gold, and that fights the computed 'spent' figure." Loot,
 * a tavern bill and a bribe are not a change to the character's STARTING
 * budget, so this keeps them apart: starting gold stays exactly what the
 * builder's Equipment step decided, gear spend stays computed from the
 * inventory, and everything play adds or takes rides in a ledger of its own.
 *
 *   purse = starting − spent + ledger
 *
 * Coins are stored as whole gp/sp/cp per entry and only normalised for
 * display (100 cp = 10 sp = 1 gp). Arithmetic runs in copper so a 2.5 gp
 * price and a 7 cp bribe cannot drift.
 *
 * 0.8.325 (Discord: "having all the currency of 4e would be nice …
 * pp and ad are nice for end game to avoid the RP of sacks of 1 million gold
 * pieces"): platinum pieces and astral diamonds (PHB p.212: 1 ad = 100 pp,
 * 1 pp = 100 gp) are denominations of their own. They are NEVER made out of
 * gold on their own — 480 gp stays 480 gp — only a ledger entry (loot, or
 * "Change coins") puts them in the purse. The other way does happen: gear
 * bought in gold with no gold left is paid by breaking platinum, then a
 * diamond, the way a character would make change. Both fields are optional
 * and present only when not zero, so every save and every purse without them
 * reads exactly as before.
 *
 * Pure and data-in/data-out so it can be tested without a store.
 */

export interface CoinDelta {
  gp: number;
  sp: number;
  cp: number;
  /** 0.8.325: platinum pieces (1 pp = 100 gp). Absent = none. */
  pp?: number;
  /** 0.8.325: astral diamonds (1 ad = 100 pp = 10,000 gp). Absent = none. */
  ad?: number;
}

/** 0.8.325: the five coins, largest first, and their worth in copper. */
export type CoinDenom = 'ad' | 'pp' | 'gp' | 'sp' | 'cp';
export const COIN_DENOMS: readonly CoinDenom[] = ['ad', 'pp', 'gp', 'sp', 'cp'];
export const COIN_RATE_CP: Readonly<Record<CoinDenom, number>> = { ad: 1000000, pp: 10000, gp: 100, sp: 10, cp: 1 };

export interface CoinTxn {
  /** Epoch ms. Ordering and display only — never arithmetic. */
  ts: number;
  delta: CoinDelta;
  /** What it was for. Optional, and never `undefined` on the way to
   *  Firestore — callers spread-omit an empty note. */
  note?: string;
  /** 0.8.351 (B-RULES2, decision 12): a STASH movement, not a gain or a spend — `delta` positive puts those coins
   *  in the stash (out of the purse: left at home, in a bank, on the mule), negative takes them back out. The
   *  character's wealth does not change; only what they carry (and so what the coins weigh). Absent = a play entry. */
  stash?: true;
  /** 0.8.367 (lane L): the coin award this entry came from (a campaign's loot sale, a handed-out parcel or treasury, a
   *  claimed money row). A ledger that already holds the ref is not paid again: accepting twice adds nothing. */
  ref?: string;
}

export const ZERO_COINS: CoinDelta = { gp: 0, sp: 0, cp: 0 };

const int = (n: unknown): number => {
  const v = Number(n);
  return Number.isFinite(v) ? Math.trunc(v) : 0;
};

/** One coin amount as copper (platinum and diamonds at their PHB worth). */
export function toCopper(delta: Partial<CoinDelta> | null | undefined): number {
  return int(delta?.ad) * 1000000 + int(delta?.pp) * 10000
    + int(delta?.gp) * 100 + int(delta?.sp) * 10 + int(delta?.cp);
}

/** 0.8.325: the platinum and diamonds of an amount, spread-omitted when zero (Firestore never sees `pp: 0`). */
function highCoins(pp: number, ad: number): Pick<CoinDelta, 'pp' | 'ad'> {
  return { ...(pp ? { pp } : {}), ...(ad ? { ad } : {}) };
}

/** Copper back into gp/sp/cp. A negative purse carries its sign on every
 *  non-zero term, so "−1 gp 5 sp" reads as one debt and not as a sum. */
export function fromCopper(copper: number): CoinDelta {
  const sign = copper < 0 ? -1 : 1;
  let rest = Math.abs(Math.trunc(copper));
  const gp = Math.floor(rest / 100); rest -= gp * 100;
  const sp = Math.floor(rest / 10); rest -= sp * 10;
  // `+ 0` on every term: -1 * 0 is -0, which formats as "-0 sp" and fails a
  // deepEqual against 0 (0.8.314 review).
  return { gp: sign * gp + 0, sp: sign * sp + 0, cp: sign * rest + 0 };
}

/** The ledger's net effect, un-normalised (the entries as entered). */
export function sumLedger(entries: readonly CoinTxn[] | null | undefined): CoinDelta {
  const out = { ...ZERO_COINS };
  let pp = 0, ad = 0;
  for (const e of entries ?? []) {
    out.gp += int(e?.delta?.gp);
    out.sp += int(e?.delta?.sp);
    out.cp += int(e?.delta?.cp);
    pp += int(e?.delta?.pp);
    ad += int(e?.delta?.ad);
  }
  return { ...out, ...highCoins(pp, ad) };
}

export interface PurseInput {
  /** The Equipment step's budget, in gp. */
  startingGold: number;
  /** computeSpentGold over the inventory, in gp. */
  spentGold: number;
  entries?: readonly CoinTxn[] | null;
}

export interface Purse extends CoinDelta {
  /** The whole purse (CARRIED coins) in gp, fractions included — for the one-number reads. */
  totalGp: number;
  /** The ledger's own net, so a sheet can show "+120 gp from play". Stash movements are not in it. */
  ledger: CoinDelta;
  /** 0.8.351 (B-RULES2): coins in the stash — owned, not carried, weigh nothing on the sheet. All zero when none. */
  stash: CoinDelta;
  /** The stash in gp. */
  stashGp: number;
}

/** 0.8.351: one pool of coins (gold/silver/copper as copper, platinum, diamonds) made whole — a diamond or platinum
 *  debt is paid in the coin below it, and gold owed breaks a diamond, then as few platinum pieces as cover it. */
function settlePool(lowIn: number, ppIn: number, adIn: number): { low: number; pp: number; ad: number } {
  let low = lowIn, pp = ppIn, ad = adIn;
  if (ad < 0) { pp += ad * 100; ad = 0; }
  if (pp < 0) { low += pp * 10000; pp = 0; }
  if (low < 0 && ad > 0) {
    const shortPp = Math.max(0, Math.ceil(-low / 10000) - pp);
    const broken = Math.min(ad, Math.ceil(shortPp / 100));
    ad -= broken; pp += broken * 100;
  }
  if (low < 0 && pp > 0) {
    const broken = Math.min(pp, Math.ceil(-low / 10000));
    pp -= broken; low += broken * 10000;
  }
  return { low, pp, ad };
}

export function computePurse(input: PurseInput): Purse {
  const base = Math.round((Number(input.startingGold) || 0) * 100)
    - Math.round((Number(input.spentGold) || 0) * 100);
  const all = input.entries ?? [];
  const ledger = sumLedger(all.filter(e => !e?.stash));
  // 0.8.351 (B-RULES2): the stash — what was put away, less what was taken back, never below nothing of a coin.
  const stashSum = sumLedger(all.filter(e => e?.stash));
  const st = settlePool(int(stashSum.gp) * 100 + int(stashSum.sp) * 10 + int(stashSum.cp), int(stashSum.pp), int(stashSum.ad));
  const stash = { low: Math.max(0, st.low), pp: Math.max(0, st.pp), ad: Math.max(0, st.ad) };
  // Gold, silver and copper are one normalised pool (the budget, the gear and the ledger's small coins); platinum
  // and diamonds are held as entered. What sits in the stash is not in the purse.
  const carried = settlePool(
    base + int(ledger.gp) * 100 + int(ledger.sp) * 10 + int(ledger.cp) - stash.low,
    int(ledger.pp) - stash.pp,
    int(ledger.ad) - stash.ad,
  );
  const total = carried.low + carried.pp * 10000 + carried.ad * 1000000;
  const stashTotal = stash.low + stash.pp * 10000 + stash.ad * 1000000;
  return {
    ...fromCopper(carried.low), ...highCoins(carried.pp, carried.ad), totalGp: total / 100, ledger,
    stash: { ...fromCopper(stash.low), ...highCoins(stash.pp, stash.ad) }, stashGp: stashTotal / 100,
  };
}

/**
 * 0.8.325 ("Change coins"): the ledger entry that trades `amount` coins of one denomination for the most whole coins
 * of another they are worth — 250 gp into platinum is 2 pp for 200 gp (the 50 gp stay), 1 ad into platinum is 100 pp.
 * Null when nothing would change hands (the same coin, a zero amount, or too little for one coin of the other kind).
 */
export function exchangeDelta(amount: number, from: CoinDenom, to: CoinDenom): Partial<CoinDelta> | null {
  const n = int(amount);
  if (n <= 0 || from === to) return null;
  const got = Math.floor((n * COIN_RATE_CP[from]) / COIN_RATE_CP[to]);
  if (got <= 0) return null;
  const used = (got * COIN_RATE_CP[to]) / COIN_RATE_CP[from];
  return { [from]: -used, [to]: got } as Partial<CoinDelta>;
}

/**
 * The purse as a line. Silver and copper only appear when they are not zero —
 * a heroic-tier character with 480 gp should not read "480 gp 0 sp 0 cp".
 */
export function formatCoins(
  coins: CoinDelta,
  opts: { zero?: string; separator?: string; locale?: string } = {},
): string {
  const parts: string[] = [];
  // Default locale on purpose: this is the line the SHEET prints, and a
  // French player should read their purse the French way. Only the .dnd4e
  // export pins en-US (see carriedMoneyLine).
  // 0.8.325: the big coins first, the way CB writes them ("8 ad; 81 pp; 40 gp").
  if (coins.ad) parts.push(`${coins.ad.toLocaleString(opts.locale)} ad`);
  if (coins.pp) parts.push(`${coins.pp.toLocaleString(opts.locale)} pp`);
  if (coins.gp) parts.push(`${coins.gp.toLocaleString(opts.locale)} gp`);
  if (coins.sp) parts.push(`${coins.sp} sp`);
  if (coins.cp) parts.push(`${coins.cp} cp`);
  if (parts.length === 0) return opts.zero ?? '0 gp';
  return parts.join(opts.separator ?? ' ');
}

/**
 * The purse as the Character Builder writes `<Details><CarriedMoney>`:
 * denominations descending, "; " between them, thousands grouped, and an
 * EMPTY string when the purse is empty (CB writes the field as two spaces
 * rather than "0 gp"). The parity fixtures read
 * "8 ad; 81 pp; 40 gp" and "2,625,000 gp". 0.8.325: platinum and diamonds
 * the purse really holds go out as themselves; none is ever invented from
 * gold.
 */
export function carriedMoneyLine(coins: CoinDelta | null | undefined): string {
  if (!coins) return '';
  // A DEBT is ours, not CB's. Nothing documents how the offline Character
  // Builder parses this field, and "-12 gp; -5 sp" is at best ignored and at
  // worst a load failure, so a negative purse goes out as the empty field CB
  // writes for no money. The debt stays on our own sheet, where it means
  // something.
  if (toCopper(coins) < 0) return '';
  // en-US grouping, pinned: the field is read by the offline Character
  // Builder, and a French runtime's NBSP grouping is not a number it parses.
  return formatCoins(coins, { zero: '', separator: '; ', locale: 'en-US' });
}

/**
 * Read a CarriedMoney line back (our own exports, and real CB saves).
 *
 * CB writes up to five denominations. 0.8.325: astral diamonds and platinum
 * are kept as themselves (they used to fold into gold at the PHB rates);
 * gold, silver and copper normalise as before. Anything it cannot read at
 * all comes back null, which the importer treats as "no coin in the file" —
 * never as zero coin.
 */
export function parseCoinLine(line: string | null | undefined): CoinDelta | null {
  if (typeof line !== 'string') return null;
  const text = line.trim();
  if (!text) return null;
  let copper = 0;
  let pp = 0;
  let ad = 0;
  let seen = 0;
  // "8 ad; 81 pp; 40 gp", "2,625,000 gp", "480 gp 3 sp 7 cp" — separators and
  // spacing vary between CB versions and ours, so read the pairs, not the shape.
  for (const m of text.matchAll(/(-?[\d,]+)\s*(ad|pp|gp|sp|cp)\b/gi)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (!Number.isFinite(n)) continue;
    const denom = m[2].toLowerCase() as CoinDenom;
    if (denom === 'ad') ad += n;
    else if (denom === 'pp') pp += n;
    else copper += n * COIN_RATE_CP[denom];
    seen++;
  }
  if (seen === 0) return null;
  return { ...fromCopper(Math.trunc(copper)), ...highCoins(Math.trunc(pp), Math.trunc(ad)) };
}

/** Read a persisted ledger defensively: a legacy save has no field at all,
 *  and a hand-edited one can hold anything. Never yields undefined members. */
export function normalizeLedger(raw: unknown): CoinTxn[] {
  if (!Array.isArray(raw)) return [];
  const out: CoinTxn[] = [];
  for (const row of raw) {
    if (!row || typeof row !== 'object') continue;
    const r = row as { ts?: unknown; delta?: unknown; note?: unknown; stash?: unknown; ref?: unknown };
    const delta = r.delta as Partial<CoinDelta> | undefined;
    const gp = int(delta?.gp), sp = int(delta?.sp), cp = int(delta?.cp);
    const pp = int(delta?.pp), ad = int(delta?.ad);
    if (gp === 0 && sp === 0 && cp === 0 && pp === 0 && ad === 0) continue;
    const note = typeof r.note === 'string' ? r.note.trim() : '';
    out.push({
      ts: Number.isFinite(Number(r.ts)) ? Number(r.ts) : 0,
      delta: { gp, sp, cp, ...highCoins(pp, ad) },
      ...(note ? { note } : {}),
      ...(r.stash === true ? { stash: true as const } : {}),
      ...(typeof r.ref === 'string' && r.ref ? { ref: r.ref } : {}),
    });
  }
  return out;
}
