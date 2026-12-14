/**
 * 0.8.361 (JRrLkXkzPyMUYnBYnFkM — "Vampire Bloodline power swap feats not working").
 *
 * About ninety feats say "you can swap one <usage> power you know of level N or higher for <this feat's power>":
 * the Vampiric Heritage bloodline feats (Mist Form, Bloodied Regeneration, Dominating Gaze), the weapon Novice /
 * Expert / Specialist feats of Dark Sun, the familiar feats, Call to the Wild, Thief's Backstab. The data carries
 * the offer as `<replace optional power-replace="Mist Form:utility,10+">` — a power's NAME and the kind of slot it
 * may take. The interpreter has always kept those rows (`ctx.replacements`), and nothing read them: the feat could
 * be taken and its power was offered in no slot.
 *
 * This is the reader. The Powers step asks it which feat powers a slot may take and lists them with the class's.
 * The other shapes of `power-replace` are not slot offers and are not read here: `ID:ID` is a definite swap the
 * interpreter applies itself, and `Name:ID_…` names the one power replaced (proving/featPowerSwaps.ts).
 */
export interface SlotSwapOffer {
  /** The feat power's printed name — what it is looked up by. */
  powerName: string;
  /** The slots it may take: a usage, or `attack` for "an attack power" (encounter or daily). */
  usage: 'at-will' | 'encounter' | 'daily' | 'utility' | 'attack';
  /** The lowest slot level it may take (1 when the row gives none). */
  minLevel: number;
  /** True when the row names one level ("utility,22") and not a floor ("utility,10+"). */
  exact: boolean;
  /** The feat that makes the offer. */
  sourceEntryId: string;
}

const SLOT_SPEC = /^(.+?):\s*(at-will|encounter|daily|utility|attack)\s*(?:,\s*(\d+)\s*(\+)?)?$/i;

export function readSlotSwap(spec: string | null | undefined, sourceEntryId = ''): SlotSwapOffer | null {
  const m = SLOT_SPEC.exec(String(spec ?? '').trim());
  if (!m || /^ID_/.test(m[1].trim())) return null;
  return {
    powerName: m[1].trim(),
    usage: m[2].toLowerCase() as SlotSwapOffer['usage'],
    minLevel: m[3] ? Number(m[3]) : 1,
    exact: !!m[3] && !m[4],
    sourceEntryId,
  };
}

/** The offers a slot of this usage and level may take. `usage` is the Powers step's tab name. */
export function slotSwapOffersFor(
  replacements: ReadonlyArray<{ powerReplace?: string; sourceEntryId?: string }>,
  usage: string, slotLevel: number,
): SlotSwapOffer[] {
  const tab = usage.toLowerCase();
  const out: SlotSwapOffer[] = [];
  for (const r of replacements) {
    const offer = readSlotSwap(r.powerReplace, r.sourceEntryId ?? '');
    if (!offer) continue;
    const usageFits = offer.usage === tab || (offer.usage === 'attack' && (tab === 'encounter' || tab === 'daily'));
    if (!usageFits) continue;
    if (offer.exact ? slotLevel !== offer.minLevel : slotLevel < offer.minLevel) continue;
    if (!out.some(o => o.powerName.toLowerCase() === offer.powerName.toLowerCase())) out.push(offer);
  }
  return out;
}
