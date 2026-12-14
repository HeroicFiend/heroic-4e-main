/**
 * 0.8.366 (ujjgJfqs — "More Randomized Treasure"): the Essentials way of making treasure, beside the
 * DMG's parcels. The table is "Treasure by Party Level" — the Rules Compendium p.298, the same table as the Essentials
 * Dungeon Master's Book pp. 248-250 — and the compendium holds it (glossary entry "Treasure by Party Level", source
 * RC). The planner reads that entry and parses it here, so the numbers are the printed ones.
 *
 * The rule, as printed: "To generate a single treasure … roll a d20 once for each line of the part of the table that
 * corresponds to the level of the party … Typically, you'll roll once for coins, once for gems, once for art objects,
 * and once for magic items. If the d20 roll falls within the range shown on the table, the hoard includes that kind of
 * treasure." A row prints its lines as "(range) amount" clauses; the clauses of one line share its one roll (level 1's
 * coins: "(11–14) 2d6 × 100 sp; (15+) 2d6 × 10 gp").
 */
import type { Rng } from './treasureParcels.js';
import type { CoinUnit } from './parcelCoin.js';
import { UNIT_GP } from './parcelCoin.js';

export type TreasureLine = 'coins' | 'gems' | 'art' | 'item';

export interface Dice { count: number; sides: number }

export interface TreasureBand {
  lo: number;
  hi: number;
  /** The printed clause. */
  text: string;
  /** coins: dice × mult of unit; gems/art: dice (or a fixed number) worth `each` gp; item: level dice + plus, n items. */
  dice?: Dice;
  fixed?: number;
  mult?: number;
  unit?: CoinUnit;
  each?: number;
  levelDice?: Dice;
  levelPlus?: number;
  items?: number;
}

export type TreasureTable = Record<number, Partial<Record<TreasureLine, TreasureBand[]>>>;

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4 };
const num = (s: string) => Number(s.replace(/,/g, ''));
const DICE = /^(\d+)d(\d+)$/;

function amount(s: string): { dice?: Dice; fixed?: number } | null {
  const d = DICE.exec(s);
  if (d) return { dice: { count: Number(d[1]), sides: Number(d[2]) } };
  if (WORDS[s] != null) return { fixed: WORDS[s] };
  if (/^\d+$/.test(s)) return { fixed: Number(s) };
  return null;
}

/** One clause ("(11–14) 2d6 × 100 sp") as a band of its line; null when it is not one of the printed shapes. */
export function parseClause(clause: string): { line: TreasureLine; band: TreasureBand } | null {
  const c = clause.trim().replace(/;$/, '');
  const r = /^\((\d+)(?:\s*[–-]\s*(\d+)|(\+))?\)\s*(.+)$/.exec(c);
  if (!r) return null;
  const lo = Number(r[1]);
  const hi = r[2] ? Number(r[2]) : r[3] ? 20 : lo;
  const body = r[4].trim();
  const band: TreasureBand = { lo, hi, text: c };
  let m = /^(\d+d\d+) × ([\d,]+) (cp|sp|gp|pp|ad)$/.exec(body);
  if (m) return { line: 'coins', band: { ...band, ...amount(m[1]), mult: num(m[2]), unit: m[3] as CoinUnit } };
  m = /^(\w+) gems? worth ([\d,]+) gp$/.exec(body);
  if (m && amount(m[1])) return { line: 'gems', band: { ...band, ...amount(m[1])!, each: num(m[2]) } };
  m = /^(\w+) (?:art )?objects? worth ([\d,]+) gp$/.exec(body);
  if (m && amount(m[1])) return { line: 'art', band: { ...band, ...amount(m[1])!, each: num(m[2]) } };
  m = /^(one|two) (?:magic )?items? of level (?:(\d+d\d+) \+ (\d+)|(\d+))$/.exec(body);
  if (m) {
    const items = WORDS[m[1]];
    if (m[2]) return { line: 'item', band: { ...band, items, levelDice: amount(m[2])!.dice, levelPlus: Number(m[3]) } };
    return { line: 'item', band: { ...band, items, levelPlus: Number(m[4]) } };
  }
  return null;
}

/** The compendium entry's HTML as a table by party level. Clauses it cannot read are reported, not guessed. */
export function parseTreasureTable(html: string): { table: TreasureTable; unread: string[] } {
  const table: TreasureTable = {};
  const unread: string[] = [];
  const rowRe = /<tr><td>(\d+)<td>([^<]*)/g;
  let m: RegExpExecArray | null;
  while ((m = rowRe.exec(html))) {
    const level = Number(m[1]);
    const row: Partial<Record<TreasureLine, TreasureBand[]>> = {};
    for (const clause of m[2].split(';').map(s => s.trim()).filter(Boolean)) {
      const parsed = parseClause(clause.replace(/&#8211;|&ndash;/g, '–').replace(/&times;/g, '×'));
      if (!parsed) { unread.push(`${level}: ${clause}`); continue; }
      (row[parsed.line] ??= []).push(parsed.band);
    }
    table[level] = row;
  }
  return { table, unread };
}

export interface RolledLine {
  line: TreasureLine;
  /** The d20 roll for the line. */
  d20: number;
  /** Null when the roll missed every band (nothing of that kind). */
  band: TreasureBand | null;
  /** What is in the hoard: "130 gp", "two 100 gp gems", "a magic item of level 4". */
  text: string | null;
  /** gp value (coins, gems, art). */
  value?: number;
  /** Item level(s) for the item line. */
  itemLevels?: number[];
}

const roll = (d: Dice, rng: Rng) => {
  let s = 0;
  for (let i = 0; i < d.count; i++) s += 1 + Math.floor(rng() * d.sides);
  return s;
};
const WORD_OF: Record<number, string> = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten' };

/** Roll one line of a level's row: one d20, the band it falls in, then that band's amount. */
export function rollLine(line: TreasureLine, bands: readonly TreasureBand[], rng: Rng): RolledLine {
  const d20 = 1 + Math.floor(rng() * 20);
  const band = bands.find(b => d20 >= b.lo && d20 <= b.hi) ?? null;
  if (!band) return { line, d20, band: null, text: null };
  if (line === 'coins') {
    const n = roll(band.dice!, rng) * (band.mult ?? 1);
    return { line, d20, band, text: `${n.toLocaleString('en-US')} ${band.unit}`, value: n * UNIT_GP[band.unit!] };
  }
  if (line === 'gems' || line === 'art') {
    const n = band.dice ? roll(band.dice, rng) : band.fixed ?? 1;
    const what = line === 'gems' ? `gem${n === 1 ? '' : 's'}` : `art object${n === 1 ? '' : 's'}`;
    return { line, d20, band, text: `${WORD_OF[n] ?? n} ${band.each!.toLocaleString('en-US')} gp ${what}`, value: n * band.each! };
  }
  const levels = Array.from({ length: band.items ?? 1 }, () => Math.min(30, (band.levelDice ? roll(band.levelDice, rng) : 0) + (band.levelPlus ?? 0)));
  return { line, d20, band, text: levels.map(l => `a magic item of level ${l}`).join(' and '), itemLevels: levels };
}

/** One treasure for a party level: each line of the row rolled once, in the printed order coins, gems, art, item. */
export function rollTreasure(table: TreasureTable, level: number, rng: Rng = Math.random): RolledLine[] {
  const row = table[Math.max(1, Math.min(30, Math.round(level) || 1))] ?? {};
  return (['coins', 'gems', 'art', 'item'] as TreasureLine[])
    .filter(l => row[l]?.length)
    .map(l => rollLine(l, row[l]!, rng));
}
