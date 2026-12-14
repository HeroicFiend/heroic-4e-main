/**
 * 0.8.362 (lane E2, MZCJpKooRgEWcgLIKSh3: "Wolf companion won't let me control its movement saying that it's
 * controlled by another player, it has a separate turn on the init tracker but it won't take any actions on its own").
 *
 * A sentinel's animal companion (and every creature the hero's own sheet seats that "acts on your turn": a ranger's
 * beast, a fey beast, an Animal Master's animal) — HotFL, Wolf Companion: "You take actions so that it can act, and its
 * initiative is the same as yours during an encounter." The engine already seats it that way (`acts: 'ownersTurn'`: it is
 * skipped in the order, and its moves are paid from its owner's actions), but the delve's drag refused every token that
 * was not the seat's hero ("belongs to another player"), and the tracker listed the creature as a turn of its own at its
 * own initiative. These two pure readers are what the page asks instead.
 */

export interface SeatViewCombatant {
  id: string;
  name: string;
  ownerId?: string | null;
  companion?: { acts?: 'ownTurn' | 'ownersTurn' } | null;
  initiative?: number | null;
}

/** What a drag of `tokenId` by the seat whose hero is `meId` is: not an owned creature (the page's other rules apply),
 *  a Move the engine judges (the creature is the actor; its owner's actions pay), or a refusal with the words to say. */
export type OwnedCompanionDrag = { kind: 'notOwned' } | { kind: 'move'; name: string } | { kind: 'refuse'; why: string };

export function ownedCompanionDrag(
  combatants: readonly SeatViewCombatant[],
  meId: string,
  tokenId: string,
  s: { inCombat: boolean; myTurn: boolean },
): OwnedCompanionDrag {
  const c = combatants.find(x => x.id === tokenId);
  if (!c || !c.ownerId || c.ownerId !== meId || c.companion?.acts !== 'ownersTurn') return { kind: 'notOwned' };
  if (!s.inCombat) return { kind: 'refuse', why: `${c.name} follows you while you explore — move your hero and it comes along.` };
  if (!s.myTurn) return { kind: 'refuse', why: `It isn't your turn — ${c.name} acts on your turn, with your actions.` };
  return { kind: 'move', name: c.name };
}

/**
 * The tracker's rows in the engine's order, with each creature that acts on its owner's turn moved to just after its
 * owner and given the owner's initiative ("its initiative is the same as yours"). A creature whose owner is not in the
 * order keeps its place. `initiative` holds only the changed counts.
 */
export function trackerOrder(order: readonly string[], combatants: readonly SeatViewCombatant[]): { order: string[]; initiative: Record<string, number> } {
  const byId = new Map(combatants.map(c => [c.id, c]));
  const riders = (ownerId: string): string[] => order.filter(id => {
    const c = byId.get(id);
    return !!c && c.ownerId === ownerId && c.companion?.acts === 'ownersTurn';
  });
  const placed = new Set<string>();
  const out: string[] = [];
  const initiative: Record<string, number> = {};
  for (const id of order) {
    const c = byId.get(id);
    const rides = !!c?.ownerId && c.companion?.acts === 'ownersTurn' && order.includes(c.ownerId);
    if (rides || placed.has(id)) continue;
    out.push(id); placed.add(id);
    for (const r of riders(id)) {
      if (placed.has(r)) continue;
      out.push(r); placed.add(r);
      const own = byId.get(id)?.initiative;
      if (own != null && byId.get(r)?.initiative !== own) initiative[r] = own;
    }
  }
  return { order: out, initiative };
}
