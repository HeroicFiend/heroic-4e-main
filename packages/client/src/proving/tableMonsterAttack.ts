/**
 * 0.8.367 (lane C): where a DM's press on a monster's printed attack goes at a campaign table.
 *
 * The monster panel (components/vtt/MonsterPanel.vue) and the whole stat block over the table roll a power BY HAND: the
 * dice land in the log and the DM applies the result. In a fight the TABLE runs that roll never reached the engine — no
 * action spent, no encounter power expended, no riders, and the next mirror could undo the damage. Here the press is
 * read against the fight: a creature the fight seats, that the DM plays, on its turn, with a card the engine compiled
 * under that name, opens that card in the Monsters panel (TableEnginePanel) with the engine's legal targets — the same
 * `targetOptions` / `propose()` the panel's own cards use, so one rule decides. Anything else says why, and the page
 * offers the by-hand roll in the same breath: the DM is never locked out.
 *
 * Pure: nothing here dispatches.
 */

import type { EncounterState } from '@heroic4e/shared/combat/types.js';
import { dmViewRow } from './tableMonsters';

export type MonsterAttackRoute =
  /** Roll it by hand, as before (not a table-run fight here, the creature is not in it, or the DM chose by hand). */
  | { kind: 'hand' }
  /** Another tab (the DM's own or a co-DM's) runs this fight. */
  | { kind: 'elsewhere' }
  /** Open it on the Monsters panel: `pick` is the engine power id, or `basic:<Kind>` for Bull Rush / Grab / Total Defense. */
  | { kind: 'engine'; creatureId: string; pick: string }
  /** The engine will not take it now; `why` says so, in words, and the by-hand roll is offered beside it. */
  | { kind: 'refused'; why: string };

export interface MonsterAttackAsk {
  tokenId: string;
  powerName: string;
  /** A campaign table running its fight through the engine (not a delve). */
  engineTable: boolean;
  /** This tab runs the fight (it hosts). */
  hosting: boolean;
  /** The fight seats this token (alive, not removed). */
  seated: boolean;
  /** The DM's choice: this panel's attacks roll by hand. */
  byHand: boolean;
}

const norm = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const BASIC: Record<string, 'BullRush' | 'Grab' | 'TotalDefense'> = { 'bull rush': 'BullRush', grab: 'Grab', 'total defense': 'TotalDefense' };
const TRIGGERED = new Set(['immediateInterrupt', 'immediateReaction', 'opportunity']);

export function monsterAttackRoute(s: EncounterState | null, ask: MonsterAttackAsk): MonsterAttackRoute {
  if (!ask.engineTable || ask.byHand || !ask.seated) return { kind: 'hand' };
  if (!ask.hosting) return { kind: 'elsewhere' };
  const c = s?.combatants[ask.tokenId];
  if (!s || !c) return { kind: 'hand' };
  if (c.controller === 'brain') {
    return { kind: 'refused', why: `The table plays ${c.name} — untick "The table plays it" on the Monsters panel to pick its attacks yourself.` };
  }
  if (c.controller !== 'host') {
    return { kind: 'refused', why: `${c.name} is played from its player's seat — its attacks are theirs (or "Act as" it on its token to use one for them).` };
  }
  const name = norm(ask.powerName);
  if (name === 'opportunity attack') {
    return { kind: 'refused', why: `${c.name}'s opportunity attack is offered on your banner when a creature provokes it.` };
  }
  const turnId = s.turnIndex >= 0 ? s.order[s.turnIndex] ?? null : null;
  const fighting = s.phase === 'combat' || s.phase === 'surprise';
  const onTurn = fighting && turnId === c.id;
  const basic = BASIC[name];
  if (basic) {
    if (!onTurn) return { kind: 'refused', why: `It is not ${c.name}'s turn — the table takes its ${ask.powerName} on its turn.` };
    return { kind: 'engine', creatureId: c.id, pick: `basic:${basic}` };
  }
  const p = (dmViewRow(s, c.id)?.powers ?? []).find(x => norm(x.name) === name);
  if (!p) return { kind: 'refused', why: `${ask.powerName} is not among the cards the fight made for ${c.name}.` };
  if (!onTurn) {
    return {
      kind: 'refused',
      why: TRIGGERED.has(String(p.action))
        ? `${p.name} waits for its trigger — the fight offers it on your banner when the trigger opens.`
        : `It is not ${c.name}'s turn — the table uses ${p.name} on its turn.`,
    };
  }
  if (!p.usable) return { kind: 'refused', why: `${c.name} cannot use ${p.name} now: ${p.whyNot ?? 'not usable now'}.` };
  return { kind: 'engine', creatureId: c.id, pick: p.id };
}

/**
 * 0.8.367 (lane C follow-up): the Monsters panel's "used" marks for a creature the fight the table runs seats — the powers
 * the ENGINE holds as spent (an encounter power it used, a recharge power not yet recharged), by name, so a card the fight
 * spent shows spent and a recharged one shows ready. The token's own `usedPowers` (the by-hand bookkeeping) is not read
 * then: the fight rolls the recharges and spends the powers. Null = the fight does not seat it (the token's list rules).
 */
export function engineSpentPowers(
  s: EncounterState | null,
  view: { combatants: ReadonlyArray<{ id: string; powers?: ReadonlyArray<{ name: string; expended: boolean }> }> } | null,
  tokenId: string,
): string[] | null {
  const c = s?.combatants[tokenId];
  if (c) return c.powers.filter(p => p.expended).map(p => p.def.name);
  const row = view?.combatants.find(x => x.id === tokenId);
  if (row?.powers) return row.powers.filter(p => p.expended).map(p => p.name);
  return null;
}
