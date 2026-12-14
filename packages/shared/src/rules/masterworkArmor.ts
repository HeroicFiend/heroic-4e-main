/**
 * Masterwork armor — the automatic upgrade by enhancement bonus.
 *
 * PRINTED RULE (PHB p.212, "Masterwork Armor"). Every masterwork row in the
 * retained compendium prints two lines the mundane bases do not:
 *
 *     Minimum Enhancement Value: +N
 *     Cost: Special
 *
 * "Cost: Special" is the printed marker that you never buy the suit
 * separately — the cost of masterwork armor is included in the cost of the
 * magic armor of the appropriate level. A suit of magic armor whose
 * enhancement bonus reaches a masterwork type's Minimum Enhancement Value
 * IS that masterwork type, and carries its (higher) armor bonus. The
 * official Character Builder applied this automatically; this builder did
 * not, so "+6 Plate Armor" derived AC off plate's printed 8 instead of
 * godplate's 14 — six points of AC missing at the top of the ladder.
 *
 * THE LADDER, verbatim from the retained rows (Player's Handbook, category
 * 'armor', read from the read-only compendium — Armor Category / Armor Bonus
 * / Minimum Enhancement Bonus / Check / Speed fields):
 *
 *   Cloth   ID_FMP_ARMOR_1  AC 0  ->  ID_FMP_ARMOR_10 Feyweave    +4  AC 1
 *                                 ->  ID_FMP_ARMOR_11 Starweave   +6  AC 2
 *   Leather ID_FMP_ARMOR_2  AC 2  ->  ID_FMP_ARMOR_12 Feyleather  +4  AC 3
 *                                 ->  ID_FMP_ARMOR_13 Starleather +6  AC 4
 *   Hide    ID_FMP_ARMOR_3  AC 3  ->  ID_FMP_ARMOR_14 Darkhide    +4  AC 4
 *                                 ->  ID_FMP_ARMOR_15 Elderhide   +6  AC 5
 *   Chain   ID_FMP_ARMOR_4  AC 6  ->  ID_FMP_ARMOR_16 Forgemail   +4  AC 9
 *                                 ->  ID_FMP_ARMOR_17 Spiritmail  +6  AC 12
 *   Scale   ID_FMP_ARMOR_5  AC 7  ->  ID_FMP_ARMOR_18 Wyrmscale   +4  AC 10
 *                                 ->  ID_FMP_ARMOR_19 Elderscale  +6  AC 13
 *   Plate   ID_FMP_ARMOR_6  AC 8  ->  ID_FMP_ARMOR_20 Warplate    +4  AC 11
 *                                 ->  ID_FMP_ARMOR_21 Godplate    +6  AC 14
 *
 * Two things the printed rows settle that guesswork gets wrong:
 *
 *   - The PHB ladder starts at +4, NOT +3. Feyleather's printed minimum is
 *     +4; there is no +3 and no +5 rung in the Player's Handbook at all, so
 *     a +3 or +5 suit sits on the rung below (the +4 rung, or the plain
 *     base under +4).
 *   - Check penalty and speed penalty are IDENTICAL to the base on every
 *     rung (godplate is still Check -2 / Speed -1, like plate). The upgrade
 *     is an armor-bonus change and nothing else. checkPenalty/speedPenalty
 *     are carried here so that stays asserted rather than assumed.
 *
 * SCOPE — the PHB ladder only. Adventurer's Vault and Dark Sun print further
 * masterwork types on the same families (Drowmesh +3, Finemail +2, Anathema
 * +5, Pitmail +6 ...), and several carry benefits of their own beyond AC
 * (Drowmesh "+1 Reflex", Dragonscale "+2 Fortitude", Earthhide "+1
 * Fortitude"). Those are distinct items a player chooses, and their rule
 * nodes fire only when the player picks them; handing one out automatically
 * would grant a benefit nobody selected. The twelve PHB rows carry no
 * benefit but the armor bonus — verified against their retained rule nodes:
 * one Armor-typed "Armor Class" statadd, the base's own Armor Penalty and
 * Speed statadds, and the non-proficiency penalties keyed to the same base
 * category — so upgrading to them grants exactly what the rule promises and
 * nothing more. A player who wants Drowmesh still picks Drowmesh directly.
 */

/** One masterwork type on a family's ladder, as printed. */
export interface MasterworkRung {
  /** Retained compendium row this rung is read from. */
  internalId: string;
  name: string;
  /** Printed "Minimum Enhancement Value". */
  minEnhancement: number;
  /** Printed "AC Bonus". */
  armorBonus: number;
  /** Printed "Check" — equal to the base on every PHB rung. */
  checkPenalty: number;
  /** Printed "Speed" — equal to the base on every PHB rung. */
  speedPenalty: number;
}

/** One armor family: its mundane base and the masterwork types above it. */
export interface MasterworkLadder {
  /** Armor Category as the builder stores it (lowercased). */
  category: string;
  baseInternalId: string;
  baseName: string;
  baseArmorBonus: number;
  baseCheckPenalty: number;
  baseSpeedPenalty: number;
  /** Ascending by minEnhancement. */
  rungs: readonly MasterworkRung[];
}

export const MASTERWORK_ARMOR_LADDERS: readonly MasterworkLadder[] = [
  {
    category: 'cloth',
    baseInternalId: 'ID_FMP_ARMOR_1', baseName: 'Cloth Armor (Basic Clothing)',
    baseArmorBonus: 0, baseCheckPenalty: 0, baseSpeedPenalty: 0,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_10', name: 'Feyweave', minEnhancement: 4, armorBonus: 1, checkPenalty: 0, speedPenalty: 0 },
      { internalId: 'ID_FMP_ARMOR_11', name: 'Starweave', minEnhancement: 6, armorBonus: 2, checkPenalty: 0, speedPenalty: 0 },
    ],
  },
  {
    category: 'leather',
    baseInternalId: 'ID_FMP_ARMOR_2', baseName: 'Leather Armor',
    baseArmorBonus: 2, baseCheckPenalty: 0, baseSpeedPenalty: 0,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_12', name: 'Feyleather', minEnhancement: 4, armorBonus: 3, checkPenalty: 0, speedPenalty: 0 },
      { internalId: 'ID_FMP_ARMOR_13', name: 'Starleather', minEnhancement: 6, armorBonus: 4, checkPenalty: 0, speedPenalty: 0 },
    ],
  },
  {
    category: 'hide',
    baseInternalId: 'ID_FMP_ARMOR_3', baseName: 'Hide Armor',
    baseArmorBonus: 3, baseCheckPenalty: -1, baseSpeedPenalty: 0,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_14', name: 'Darkhide', minEnhancement: 4, armorBonus: 4, checkPenalty: -1, speedPenalty: 0 },
      { internalId: 'ID_FMP_ARMOR_15', name: 'Elderhide', minEnhancement: 6, armorBonus: 5, checkPenalty: -1, speedPenalty: 0 },
    ],
  },
  {
    category: 'chain',
    baseInternalId: 'ID_FMP_ARMOR_4', baseName: 'Chainmail',
    baseArmorBonus: 6, baseCheckPenalty: -1, baseSpeedPenalty: -1,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_16', name: 'Forgemail', minEnhancement: 4, armorBonus: 9, checkPenalty: -1, speedPenalty: -1 },
      { internalId: 'ID_FMP_ARMOR_17', name: 'Spiritmail', minEnhancement: 6, armorBonus: 12, checkPenalty: -1, speedPenalty: -1 },
    ],
  },
  {
    category: 'scale',
    baseInternalId: 'ID_FMP_ARMOR_5', baseName: 'Scale Armor',
    baseArmorBonus: 7, baseCheckPenalty: 0, baseSpeedPenalty: -1,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_18', name: 'Wyrmscale', minEnhancement: 4, armorBonus: 10, checkPenalty: 0, speedPenalty: -1 },
      { internalId: 'ID_FMP_ARMOR_19', name: 'Elderscale', minEnhancement: 6, armorBonus: 13, checkPenalty: 0, speedPenalty: -1 },
    ],
  },
  {
    category: 'plate',
    baseInternalId: 'ID_FMP_ARMOR_6', baseName: 'Plate Armor',
    baseArmorBonus: 8, baseCheckPenalty: -2, baseSpeedPenalty: -1,
    rungs: [
      { internalId: 'ID_FMP_ARMOR_20', name: 'Warplate', minEnhancement: 4, armorBonus: 11, checkPenalty: -2, speedPenalty: -1 },
      { internalId: 'ID_FMP_ARMOR_21', name: 'Godplate', minEnhancement: 6, armorBonus: 14, checkPenalty: -2, speedPenalty: -1 },
    ],
  },
];

/** 'Chainmail' (the Full Text "Type:" spelling) is the Armor Category 'Chain'. */
const CATEGORY_ALIASES: Readonly<Record<string, string>> = { chainmail: 'chain' };

/**
 * Which masterwork rungs a given enhancement bonus qualifies for on one
 * family's ladder, best first.
 *
 * (0.8.314 wave): "one does not buy masterwork armor and magic armor
 * separately; buying magic armor at a level where masterwork is available
 * should be automatic — you should buy the magic armor and then the builder
 * should ask you what kind of masterwork it is that are legal at that level
 * of enchantment." On the PHB ladder the answer per family is never
 * ambiguous — the rungs are +4 and +6, so a suit reaches at most one of them
 * and the builder can say which without asking. This returns the whole
 * qualifying list anyway, so a caller can ask when a future ladder does put
 * two rungs on the same minimum.
 */
export function masterworkRungsAt(
  category: string | null | undefined,
  enhancement: number | null | undefined,
): MasterworkRung[] {
  const ladder = masterworkLadderFor(category);
  if (!ladder) return [];
  const enh = Number(enhancement ?? 0);
  if (!Number.isFinite(enh) || enh <= 0) return [];
  return ladder.rungs
    .filter(r => r.minEnhancement <= enh)
    .sort((a, b) => b.armorBonus - a.armorBonus);
}

/** The rung a fresh suit of this family lands on at this enhancement, or null
 *  while the bonus is below the ladder's first rung (+4 in the PHB). */
export function masterworkRungFor(
  category: string | null | undefined,
  enhancement: number | null | undefined,
): MasterworkRung | null {
  return masterworkRungsAt(category, enhancement)[0] ?? null;
}

export function masterworkLadderFor(category: string | null | undefined): MasterworkLadder | null {
  const key = String(category ?? '').trim().toLowerCase();
  if (!key) return null;
  const canonical = CATEGORY_ALIASES[key] ?? key;
  return MASTERWORK_ARMOR_LADDERS.find(l => l.category === canonical) ?? null;
}

/**
 * Is this the family's mundane base, or one of its own printed rungs?
 *
 * The upgrade may only move a suit ALONG the ladder it is printed on. It must
 * never move a suit ONTO a ladder it was never on, because armor bonus and
 * category alone do not identify an armor: 38 masterwork rows from
 * Adventurer's Vault and Dark Sun share a category AND an armor bonus with a
 * PHB base or rung (Drowmesh ID_FMP_ARMOR_26 and Inix Leather
 * ID_FMP_ARMOR_70 are Leather/AC 2, exactly like plain leather; Baazrag Bone
 * ID_FMP_ARMOR_96 and Rimefire Plate ID_FMP_ARMOR_44 are Plate/AC 8, exactly
 * like plain plate). Matching on those two fields alone silently relabelled a
 * Drowmesh +6 as "Starleather (masterwork)" and handed it 2 points of AC
 * nobody printed, while its own "+1 Reflex" statadd went on firing under a
 * name the reader could no longer see.
 *
 * The membership test is the retained internalId, checked against the ladder
 * rows this file already cites, rather than the row's printed "Minimum
 * Enhancement Value". That field would be the more semantic signal, but it
 * reaches neither EquippedItem nor the persisted inventory row today — it is
 * not in the equipment-details SELECT — so a guard built on it would read
 * undefined on every character already saved and fail open on exactly the
 * rows it exists to protect. The ids are on every row, including legacy
 * saves, and they are not an approximation: within these six categories
 * exactly six rows print no Minimum Enhancement Value (ID_FMP_ARMOR_1..6),
 * and every other row is a masterwork.
 */
function isOnLadder(ladder: MasterworkLadder, internalId: string | null | undefined): boolean {
  if (!internalId) return false;
  return internalId === ladder.baseInternalId || ladder.rungs.some(r => r.internalId === internalId);
}

/** Every armor bonus this family's printed ladder can legitimately show. */
function printedSteps(ladder: MasterworkLadder): number[] {
  return [ladder.baseArmorBonus, ...ladder.rungs.map(r => r.armorBonus)];
}

/**
 * The masterwork type a suit of magic armor is automatically upgraded to,
 * or null when it stays exactly what it is.
 *
 * Returns null — deliberately — when:
 *   - the category has no printed PHB ladder (shields, Studded Leather and
 *     the other Mordenkainen's variants, homebrew families);
 *   - the equipped row is not itself on that ladder. Every masterwork from
 *     another source (Drowmesh, Snakeskin, Rimefire Plate, Baazrag Bone …)
 *     is a distinct armor with its own benefits and stays exactly what the
 *     player picked, and a base-less magic armor row ("Magic Armor +4",
 *     Armor: "Any") is not on any ladder either. See isOnLadder;
 *   - the enhancement bonus does not reach any rung (below +4);
 *   - the armor's own armor bonus is not the printed step its own row
 *     carries — a data patch or homebrew override that moved it off the
 *     ladder takes it out of the ladder's reach;
 *   - the armor already shows at least the rung's armor bonus. This is the
 *     no-double-apply guard AND the "keep the player's explicit choice"
 *     guard in one: a character who picked Feyleather (AC 3) and enchanted
 *     it +3 or +4 stays Feyleather and nothing changes, while the same suit
 *     at +6 correctly climbs its OWN ladder to Starleather (AC 4).
 */
export function resolveMasterworkArmor(input: {
  internalId?: string | null;
  category?: string | null;
  armorBonus?: number | null;
  enhancement?: number | null;
}): MasterworkRung | null {
  const ladder = masterworkLadderFor(input.category);
  if (!ladder) return null;
  if (!isOnLadder(ladder, input.internalId)) return null;

  const enhancement = Number(input.enhancement ?? 0);
  if (!Number.isFinite(enhancement) || enhancement <= 0) return null;

  const current = Number(input.armorBonus ?? 0);
  if (!Number.isFinite(current)) return null;
  if (!printedSteps(ladder).includes(current)) return null;

  // Best rung the enhancement qualifies for. Ties keep the earlier rung,
  // which is also the lower minimum — the ladder ascends in both.
  let best: MasterworkRung | null = null;
  for (const rung of ladder.rungs) {
    if (rung.minEnhancement > enhancement) continue;
    if (!best || rung.armorBonus > best.armorBonus) best = rung;
  }
  if (!best || best.armorBonus <= current) return null;
  return best;
}
