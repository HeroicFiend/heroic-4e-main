/**
 * 0.8.314 ("Improved Razor Storm still bursts 1").
 *
 * A handful of feats do not ADD a power and do not modify one: they say "Replace your <power> power with the
 * following power", and the replacement is a separate compendium entry with Display "Feat Power", no class and
 * no grant relationship back to the feat. Nothing in the data links the two — the feat's only machine-readable
 * hint is that sentence in its description — so the builder grants nothing and the sheet keeps the printed
 * original. Glint, a bladeling fighter holding Improved Razor Storm, played the racial Razor Storm all delve:
 * burst 1 for 1d6, where the feat's power is burst 2 for 1d8 with ongoing damage.
 *
 * 0.8.315: the one-row registry is now a READER. The sentence itself is the link, and it is printed in two
 * shapes: "Replace your <A> power with the following power" (the replacement carries the FEAT's own name —
 * Improved Razor Storm the feat ↔ Improved Razor Storm the power) and "Replace your <A> [racial] power with
 * the <B> power" (the replacement is named outright — Krinth Heritage → Demonic Aggression, Shade Heritage →
 * Shade Step). The replacement is then fetched BY NAME through the search API the client already uses, so a
 * pair nobody has listed still reaches the seat. `FEAT_POWER_SWAPS` stays as a fallback for rows the sentence
 * cannot carry.
 *
 * What the reader deliberately does NOT take: the slot swaps. "The argent falcon feat power replaces one of
 * your 6th-level or higher utility powers", "This new power replaces the daily attack power you gained at 1st
 * level", "replaces your level 22 utility power" (Warforged Fortification) — those name a SLOT, not a power,
 * and which card goes is the builder's choice, not a pair anything here can resolve. 41 such entries stand on
 * prod and every one of them is left alone (`namesAPower` rejects them).
 *
 * To add a row: confirm on prod that the feat's description says it replaces the power, and that the
 * replacement entry exists (`/api/search?q=<name>` then `/api/entries/<id>`).
 */

export interface FeatPowerSwap {
  /** The feat's name, lowercase, as the sheet's feature list carries it. */
  feat: string;
  /** The printed power it replaces, lowercase. */
  replaces: string;
  /** The replacement's printed name, for the log and the card — and what it is fetched by. */
  powerName: string;
  /** The replacement power's compendium internal id, when a registry row names one (what `entry-details`
   *  takes). A row read off the printed sentence has none and is looked up by `powerName`. */
  powerId?: string;
}

export const FEAT_POWER_SWAPS: readonly FeatPowerSwap[] = [
  // ID_FMP_FEAT_1059 (Manual of the Planes, prereq Bladeling): "Replace your razor storm power with the
  // following power." The replacement is ID_FMP_POWER_5600 — Close burst 2, minor action, 1d8 + ability
  // damage and ongoing 5 (save ends), against the same "+2 vs. Reflex" the racial power rolls. The reader
  // below finds this pair on its own; the row stays as the belt for a description that fails to load.
  { feat: 'improved razor storm', replaces: 'razor storm', powerId: 'ID_FMP_POWER_5600', powerName: 'Improved Razor Storm' },
];

const norm = (s: string | null | undefined): string => String(s ?? '').trim().toLowerCase();

/** The words a power's NAME can be made of. A slot ("level 22 utility", "one of your 6th-level or higher
 *  utility", "daily attack power you gained at 1st level") is not a name and is never read as one. */
function namesAPower(raw: string): boolean {
  const s = norm(raw).replace(/^(?:the|your)\s+/, '');
  if (!s || s.length > 40) return false;
  if (/\d/.test(s)) return false;
  if (/\b(?:level|levels|one|any|each|either|all|other|another|following|first|second|third|higher|lower|class|daily|encounter|utility|at-will|attack|racial|feat)\b/.test(s)) return false;
  if (!/^[a-z][a-z' -]*$/.test(s)) return false;
  return s.split(/\s+/).length <= 4;
}

/** A power name inside the sentence, non-greedy and short. */
const NAME = String.raw`([A-Za-z][A-Za-z' -]{2,38}?)`;
const SWAP_PATTERNS: Array<{ re: RegExp; replaces: 1; named?: 2 }> = [
  // "Replace your razor storm power with the following power." → the replacement carries the feat's own name.
  { re: new RegExp(String.raw`\breplaces?\s+(?:your|the)\s+${NAME}\s+(?:racial\s+)?power\s+with\s+the\s+following\s+power\b`, 'i'), replaces: 1 },
  // "…, which replaces your razor storm power" / "The following power replaces your razor storm power."
  { re: new RegExp(String.raw`\bfollowing\s+power\s+replaces\s+(?:your|the)\s+${NAME}\s+(?:racial\s+)?power\b`, 'i'), replaces: 1 },
  // "Replace your shadow jaunt racial power with the shade step power." → the replacement is named outright.
  { re: new RegExp(String.raw`\breplaces?\s+(?:your|the)\s+${NAME}\s+(?:racial\s+)?power\s+with\s+the\s+${NAME}\s+power\b`, 'i'), replaces: 1, named: 2 },
];

/**
 * The swap a feat's printed description declares, or null. `featName` is the feat's own name — it is the
 * replacement's name in the "with the following power" shape, which is how the compendium links the two.
 */
export function readFeatPowerSwap(featName: string | null | undefined, text: string | null | undefined): FeatPowerSwap | null {
  const feat = norm(featName);
  const blob = String(text ?? '').replace(/\s+/g, ' ');
  if (!feat || !blob) return null;
  for (const p of SWAP_PATTERNS) {
    const m = p.re.exec(blob);
    if (!m) continue;
    const replaces = norm(m[p.replaces]).replace(/^(?:the|your)\s+/, '');
    if (!namesAPower(replaces)) continue;
    const named = p.named ? m[p.named].trim() : null;
    if (p.named && (!named || !namesAPower(named))) continue;
    const powerName = named ?? String(featName).trim();
    if (norm(powerName) === replaces) continue; // a sentence that replaces a power with itself says nothing
    return { feat, replaces, powerName };
  }
  return null;
}

/** Every swap this build's features declare — read from the printed text first, then the named registry for
 *  a feat whose description did not load or whose pair the sentence cannot carry. One row per feat. */
export function featPowerSwapsFrom(features: Iterable<{ name: string; text?: string | null }>): FeatPowerSwap[] {
  const out: FeatPowerSwap[] = [];
  const seen = new Set<string>();
  const list = [...features];
  for (const f of list) {
    const read = readFeatPowerSwap(f.name, f.text ?? null);
    if (!read || seen.has(read.feat)) continue;
    // A registry row for the same feat contributes its known compendium id, which saves the lookup.
    const known = FEAT_POWER_SWAPS.find(s => s.feat === read.feat && s.replaces === read.replaces);
    seen.add(read.feat);
    out.push(known?.powerId ? { ...read, powerId: known.powerId } : read);
  }
  const have = new Set(list.map(f => norm(f.name)));
  for (const row of FEAT_POWER_SWAPS) {
    if (seen.has(row.feat) || !have.has(row.feat)) continue;
    seen.add(row.feat);
    out.push(row);
  }
  return out;
}

/** The key the replacement's fields are cached under, so the id lookup and the build agree without the build
 *  having to know which compendium id (or none) the pair resolved to. */
export function featPowerSwapDetailKey(swap: FeatPowerSwap): string {
  return `swap:${norm(swap.powerName)}`;
}

/** The swap that applies to this sheet card, or null. */
export function featPowerSwapFor(powerName: string | null | undefined, swaps: readonly FeatPowerSwap[]): FeatPowerSwap | null {
  const name = norm(powerName);
  if (!name) return null;
  return swaps.find(s => s.replaces === name) ?? null;
}

/** The compile-input overrides the replacement's own card carries. `null` when its fields never arrived (the
 *  entry-details call failed): the seat keeps the printed power rather than losing it. */
export function featPowerSwapFields(swap: FeatPowerSwap, fields: Record<string, string> | undefined): {
  name: string; usage: string | null; usageRaw: string | null; actionType: string | null;
  attackType: string | null; rangeLine: string | null; keywords: string[]; target: string | null;
  attackLine: string | null; hitLine: string | null; missLine: string | null; effectLine: string | null;
  triggerLine: string | null; specialLine: string | null; type: string | null;
} | null {
  if (!fields || Object.keys(fields).length === 0) return null;
  const pick = (...keys: string[]): string | null => {
    for (const k of keys) { const v = fields[k]; if (v != null && String(v).trim()) return String(v).trim(); }
    return null;
  };
  // A row that arrived with neither a Hit nor an Effect line is not a playable card — seating it would trade
  // the printed power for one that does nothing. The printed power stands, and the sheet says so.
  if (!pick('Hit') && !pick('Effect')) return null;
  const attackType = pick('Attack Type', '_AttackTypeDetail');
  return {
    name: swap.powerName,
    usage: pick('Power Usage'), usageRaw: pick('Power Usage'), actionType: pick('Action Type'),
    attackType, rangeLine: pick('_AttackTypeDetail', 'Attack Type'),
    keywords: (pick('Keywords') ?? '').split(',').map(s => s.trim()).filter(Boolean),
    target: pick('Target', 'Targets'),
    attackLine: pick('Attack'), hitLine: pick('Hit'), missLine: pick('Miss'),
    effectLine: pick('Effect'), triggerLine: pick('Trigger'), specialLine: pick('Special'),
    type: pick('Power Type'),
  };
}
