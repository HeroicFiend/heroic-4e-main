/**
 * The hybrid pairing rule for encounter, daily and utility powers (PHB3 p.135, "Hybrid Characters"):
 *
 *   "When you reach a new level and gain an encounter attack power, a daily attack power, or a utility power, you
 *    can choose that power from either class. However, if you have at least two powers in the same category
 *    (at-will attack, encounter attack, daily attack, or utility), at least one of those powers must come from
 *    each of your hybrid classes."
 *
 * The Powers step refused a pick that broke it (a toast on Take) but still LISTED it, so a hybrid's level-3
 * encounter picker offered both classes when only one could be taken (0Ru6bJMHrWT2V6kXvZvi:
 * Berith the Bard|Barbarian, level-3 encounter and level-5 daily). 0.8.330: one function answers both
 * questions — which candidates the slot refuses (the picker hides them) and why (the toast and the note) — so
 * the list and the refusal cannot disagree.
 *
 * Same reading as the refusal it replaces: a pick in the category counts for its class when it is one of the two
 * halves (skill powers, racial and theme utilities count for neither); granted powers of the category count for
 * their class; nothing binds while another slot of the category is still empty (it can still supply the
 * missing class), and a category with a single slot never binds.
 */

export interface PairingInput {
  /** The two hybrid halves, lowercased. Anything but two leaves the rule off. */
  parents: readonly string[];
  /** Every slot of the category, in order: the half of the pick (lowercased), `null` for a pick that is no
   *  half (a skill power), `undefined` for an empty slot. The active slot's entry is ignored — the candidate
   *  stands in for it. */
  slots: ReadonlyArray<string | null | undefined>;
  /** Index of the slot being filled (or changed). */
  activeIndex: number;
  /** Halves of GRANTED powers of this category (granted powers occupy no slot but count — PHB3 counts the
   *  powers you have). Non-half entries are ignored. */
  granted?: readonly string[];
}

export interface PairingVerdict {
  /** The half this slot may not take, or null. */
  blockedHalf: string | null;
  /** True when a pick from neither half (a skill power) is refused too — every other pick is already from one
   *  class and two or more of them are filled. */
  blocksNonHalf: boolean;
  /** The half this slot has to come from when anything is blocked. */
  requiredHalf: string | null;
}

const OPEN: PairingVerdict = { blockedHalf: null, blocksNonHalf: false, requiredHalf: null };

export function hybridPairingVerdict(input: PairingInput): PairingVerdict {
  const parents = input.parents.map(p => p.toLowerCase());
  if (parents.length !== 2 || input.slots.length < 2) return OPEN;
  let empties = 0;
  const halves: string[] = [];
  input.slots.forEach((s, i) => {
    if (i === input.activeIndex) return;
    if (s === undefined) { empties++; return; }
    if (s !== null && parents.includes(s.toLowerCase())) halves.push(s.toLowerCase());
  });
  for (const g of input.granted ?? []) if (parents.includes(g.toLowerCase())) halves.push(g.toLowerCase());
  // An open slot can still bring the other class — nothing binds this pick yet.
  if (empties > 0 || halves.length === 0) return OPEN;
  const distinct = new Set(halves);
  if (distinct.size !== 1) return OPEN;
  const only = halves[0];
  return {
    blockedHalf: only,
    blocksNonHalf: halves.length >= 2,
    requiredHalf: parents.find(p => p !== only) ?? null,
  };
}

/** Would the slot refuse this candidate? `candidateHalf` is the half the power counts for, or any other class
 *  name / null for a power that counts for neither (a skill power's "class" is its skill). */
export function pairingRefuses(verdict: PairingVerdict, candidateHalf: string | null | undefined): boolean {
  if (!verdict.blockedHalf) return false;
  const c = candidateHalf ? candidateHalf.toLowerCase() : null;
  if (c === verdict.blockedHalf) return true;
  if (c !== null && c === verdict.requiredHalf) return false;
  return verdict.blocksNonHalf;
}

/** SB1 (Discord): an Essentials half's powers are stored under its PARENT class — a hybrid Sentinel's
 *  at-wills are Druid powers — so a power's class maps back to the half it satisfies before the pairing rules
 *  compare it with the half names. `halves` and `queryClasses` are the store's `hybridClassNames` and
 *  `hybridQueryClassNames` (same choice keys, same order). A class that is no half comes back as itself,
 *  lowercased. 0.8.331: moved here from PowersStep so the Retrain wizard reads a power's half the same way. */
export function hybridHalfOf(
  powerClass: string | null | undefined,
  halves: readonly string[] | null | undefined,
  queryClasses: readonly string[] | null | undefined,
): string | null {
  if (!powerClass) return null;
  const cn = powerClass.toLowerCase();
  const h = (halves ?? []).map(c => c.toLowerCase());
  const q = (queryClasses ?? []).map(c => c.toLowerCase());
  const i = q.indexOf(cn);
  return i >= 0 && h[i] ? h[i] : cn;
}

export interface SlotPairingInput {
  /** The two hybrid halves, lowercased. */
  parents: readonly string[];
  /** 'At-Will' | 'Encounter' | 'Daily' | 'Utility' — the category the slots belong to. */
  usage: string;
  /** The level each slot of the category was earned at, in slot order (missing = 1st). */
  slotLevels: ReadonlyArray<number | null | undefined>;
  /** The half of each slot's pick (hybridHalfOf), `null` for a pick that is no half, `undefined` when empty. */
  pickHalves: ReadonlyArray<string | null | undefined>;
  /** The slot being filled, changed or retrained. */
  activeIndex: number;
  /** Granted powers (hybridHalfOf-mapped class) with their category; only `usage`'s count. */
  granted?: ReadonlyArray<{ category: string; className: string }>;
}

/**
 * 0.8.331: the PHB3 p.135 verdict for one slot of one category, read from the slots themselves — what the Powers
 * step's encounter / daily / utility picker asks, and what the Retrain wizard asks for any power slot (it let a
 * retrain break the pairing). At-wills: the rule binds the two STARTING (1st-level) at-wills — those gained later
 * (psionic augmentation, PHB3 p.137) choose freely — so only the level-1 slots are read, and a later slot is open.
 */
export function slotPairingVerdict(input: SlotPairingInput): PairingVerdict {
  const parents = input.parents.map(p => p.toLowerCase());
  const asSlot = (h: string | null | undefined): string | null | undefined =>
    h === undefined ? undefined : h && parents.includes(h.toLowerCase()) ? h.toLowerCase() : null;
  const granted = (input.granted ?? []).filter(g => g.category === input.usage).map(g => g.className);
  let indices = input.pickHalves.map((_, i) => i);
  if (input.usage === 'At-Will') {
    indices = indices.filter(i => (input.slotLevels[i] ?? 1) <= 1);
    if (!indices.includes(input.activeIndex)) return OPEN;
  }
  return hybridPairingVerdict({
    parents,
    slots: indices.map(i => asSlot(input.pickHalves[i])),
    activeIndex: indices.indexOf(input.activeIndex),
    granted,
  });
}

/**
 * 0.8.331: the verdict for a slot read straight from the saved picks — the Retrain wizard's question ("may this
 * slot's power be swapped for that one?"). It let a retrain break the pairing the Powers step enforces (open since
 * 0.8.330). Each pick maps to its half through hybridHalfOf; a pick saved without its class (an older autosave)
 * is UNKNOWN and reads as an open slot, so it never makes the rule refuse something it should not. Granted powers
 * count for their half, as on the Powers step (granted non-attack powers are already out — grantedCategory).
 */
export function pairingVerdictForPicks(input: {
  halves: readonly string[] | null | undefined;
  queryClasses: readonly string[] | null | undefined;
  usage: string;
  slotLevels: ReadonlyArray<number | null | undefined>;
  /** The pick in each slot of the category, in slot order. */
  picks: ReadonlyArray<{ className?: string | null } | null | undefined>;
  activeIndex: number;
  granted?: ReadonlyArray<{ category: string; className: string }>;
}): PairingVerdict {
  const halves = (input.halves ?? []).map(h => h.toLowerCase());
  if (halves.length !== 2) return OPEN;
  const half = (c: string | null | undefined) => hybridHalfOf(c, input.halves, input.queryClasses);
  return slotPairingVerdict({
    parents: halves,
    usage: input.usage,
    slotLevels: input.slotLevels,
    pickHalves: input.slotLevels.map((_, i) => {
      const p = input.picks[i];
      if (!p || !p.className) return undefined;
      return half(p.className);
    }),
    activeIndex: input.activeIndex,
    granted: (input.granted ?? []).map(g => ({ category: g.category, className: half(g.className) ?? g.className })),
  });
}

/** Coverage of the hybrid halves by the STARTING (1st-level) at-will picks in slots other than `idx`. */
export interface AtWillGap {
  /** Halves no other level-1 at-will (nor a granted at-will attack) comes from. */
  missing: string[];
  /** Level-1 at-will slots left to place, `idx` included. */
  slotsLeft: number;
}

/**
 * The hybrid at-will rule (PHB3 p.135: two or more at-will attacks need one from each class) for level-1 at-will slot
 * `idx`: which halves are not covered by the OTHER level-1 at-wills or a granted at-will attack, and how many level-1
 * slots remain. Null when the rule cannot bind this slot (fewer than two level-1 at-will slots, or `idx` is a later
 * slot — psionic at-wills at 3/7 choose freely). Moved from the Powers step in 0.8.363 so the multiclass swap note
 * (zkYg1hhH) reads every slot the way the picker reads the open one.
 */
export function hybridAtWillGapAt(input: {
  parents: readonly string[];
  level1Indices: readonly number[];
  /** The half of the pick in slot i (lowercased), or null when empty or from neither half. */
  halfAt: (i: number) => string | null;
  grantedAtWillHalves: readonly string[];
}, idx: number): AtWillGap | null {
  const l1 = input.level1Indices;
  if (l1.length < 2 || !l1.includes(idx)) return null;
  const parents = input.parents.map(c => c.toLowerCase());
  const covered = new Set<string>();
  let otherFilled = 0;
  for (const i of l1) {
    if (i === idx) continue;
    const half = input.halfAt(i);
    if (half) { otherFilled++; covered.add(half); }
  }
  for (const g of input.grantedAtWillHalves) if (parents.includes(g.toLowerCase())) covered.add(g.toLowerCase());
  return { missing: parents.filter(p => !covered.has(p)), slotsLeft: l1.length - otherFilled };
}

/** The halves a slot with this gap must come from — when the slots left are exactly what the missing halves need —
 *  or null when it may take anything (a power of either class, or a multiclass swap). */
export function requiredHalvesForGap(gap: AtWillGap | null, parentCount: number): string[] | null {
  if (!gap || gap.missing.length === 0) return null;
  return gap.missing.length >= gap.slotsLeft && gap.missing.length < parentCount ? gap.missing : null;
}
