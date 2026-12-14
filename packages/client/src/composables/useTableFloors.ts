/**
 * useTableFloors — 0.8.351 (V-TABLE-B, owed item 22, plan decision 26): a campaign table's floors during "Run with the
 * engine".
 *
 * The engine fights on one floor at a time (engine/floors.ts). Start seats the other floors' creatures AWAY. This
 * composable, on the hosting DM tab only, keeps the engine and the map agreeing about who is where:
 *
 *   - the DM switches the table's floor (the floor chips; a co-DM's switch reaches the host through the map runtime):
 *     `SwitchFloor` — the battlefield is the new floor's, the creatures whose tokens stand on it arrive at their
 *     squares, every other creature goes away;
 *   - a token reaches the fight's floor from another one (the panel's "Bring to this floor", or any writer of a token's
 *     `floor`): `SetAway` brings it on at its square; a token leaving the fight's floor: `SetAway` sends it away.
 *
 * The engine's commands carry the battlefield and the squares, so a table record replays them (ENGINE-SEMANTICS
 * "0.8.351 — V-TABLE-B"). Pure Vue + the host's dispatch; no Firestore of its own.
 */
import { computed, watch } from 'vue';
import type { Battlefield, Command, EncounterState } from '@heroic4e/shared/combat/types.js';

export interface FloorToken { id: string; x: number; y: number; floor?: number; elevation?: number }

export interface TableFloorsDeps {
  /** This tab hosts the run (the lease holder, a DM). */
  hosting: () => boolean;
  state: () => EncounterState | null;
  /** The host's own dispatch (the result's legality). */
  dispatch: (cmd: Command) => Promise<{ legality: { legal: boolean; reasons: string[] } }>;
  /** The floor the table shows. */
  activeFloor: () => number;
  /** Every token of the map, every floor. */
  tokens: () => FloorToken[];
  /** The battlefield of the floor the table shows now (`tableBattlefield`). */
  battlefield: () => Battlefield;
  /** Move a token to a floor (its doc and the local store). */
  setTokenFloor: (id: string, floor: number) => Promise<void>;
  floorName: (floor: number) => string;
  log: (text: string) => void;
  warn: (text: string) => void;
}

/** The commands that make the engine agree with the map: one `SwitchFloor` when the table shows another floor, else one
 *  `SetAway` per creature whose token is on a different floor from the engine's reading. Pure (tests). */
export function floorCommands(s: EncounterState, activeFloor: number, tokens: readonly FloorToken[], battlefield: () => Battlefield): Command[] {
  const fight = s.battlefield.floor ?? 0;
  const tok = new Map(tokens.map(t => [t.id, t]));
  const live = Object.values(s.combatants).filter(c => c.kind !== 'object' && !c.status.dead && (c.status.away != null || !c.status.removed));
  if (activeFloor !== fight) {
    const arrive: Array<{ id: string; pos: { x: number; y: number; elev: number } }> = [];
    const away: string[] = [];
    for (const c of live) {
      const t = tok.get(c.id) ?? (c.ownerId ? tok.get(c.ownerId) : undefined);
      if (t && (t.floor ?? 0) === activeFloor) {
        const own = tok.get(c.id);
        arrive.push({ id: c.id, pos: own ? { x: own.x, y: own.y, elev: own.elevation ?? 0 } : { x: c.pos.x, y: c.pos.y, elev: c.pos.elev ?? 0 } });
      } else if (c.status.away == null) away.push(c.id);
    }
    // None of the party stands on the floor the DM is looking at: the fight stays on its own floor (the engine refuses it
    // too — the fight is where the party is), and per-token moves wait until the table shows the fight's floor again.
    if (!arrive.some(a => s.combatants[a.id]?.side === 'party')) return [];
    return [{ type: 'SwitchFloor', actorId: 'host', floor: activeFloor, battlefield: battlefield(), arrive, away }];
  }
  const out: Command[] = [];
  for (const c of live) {
    const t = tok.get(c.id);
    if (!t) continue;
    const f = t.floor ?? 0;
    if (c.status.away != null && f === fight) out.push({ type: 'SetAway', actorId: 'host', targetId: c.id, away: null, pos: { x: t.x, y: t.y, elev: t.elevation ?? 0 } });
    else if (c.status.away == null && f !== fight) out.push({ type: 'SetAway', actorId: 'host', targetId: c.id, away: f });
    else if (c.status.away != null && f !== c.status.away) out.push({ type: 'SetAway', actorId: 'host', targetId: c.id, away: f });
  }
  return out;
}

export function useTableFloors(deps: TableFloorsDeps) {
  let busy = false;
  let again = false;
  let toldStay: string | null = null;

  async function reconcile(): Promise<void> {
    if (!deps.hosting()) return;
    if (busy) { again = true; return; }
    busy = true;
    try {
      do {
        again = false;
        const s = deps.state();
        if (!s || s.phase === 'ended') return;
        const cmds = floorCommands(s, deps.activeFloor(), deps.tokens(), deps.battlefield);
        const shown = deps.activeFloor();
        const fight = s.battlefield.floor ?? 0;
        if (shown !== fight && !cmds.length) {
          const key = `${fight}>${shown}`;
          if (toldStay !== key) { toldStay = key; deps.warn(`None of the party is on ${deps.floorName(shown)} — the fight stays on ${deps.floorName(fight)}.`); }
          return;
        }
        toldStay = null;
        for (const cmd of cmds) {
          const res = await deps.dispatch(cmd);
          if (!res.legality.legal) {
            // A window still open: the move waits for it (the watcher below runs again when the window closes).
            if (deps.state()?.suspended || (deps.state()?.pendingDecisions.length ?? 0) > 0) return;
            deps.warn(`The engine kept the floors as they were: ${res.legality.reasons[0] ?? 'refused'}`);
            return;
          }
          if (cmd.type === 'SwitchFloor') deps.log(`The fight moves to ${deps.floorName(cmd.floor)}: ${cmd.arrive.length} creature${cmd.arrive.length === 1 ? '' : 's'} here, the rest wait on their floors.`);
        }
      } while (again);
    } finally {
      busy = false;
    }
  }

  // The floor shown, the engine's floor, and every token's floor (a token moved between floors).
  watch(
    () => [deps.hosting(), deps.activeFloor(), deps.state()?.battlefield.floor ?? 0,
      // A floor move refused while a window was open is sent again once the windows close.
      !!deps.state()?.suspended, deps.state()?.pendingDecisions.length ?? 0,
      deps.tokens().map(t => `${t.id}:${t.floor ?? 0}`).join('|')].join('#'),
    () => { void reconcile(); },
  );

  /** The creatures waiting on other floors (the DM panel's "Away" list). */
  const away = computed(() => {
    const s = deps.state();
    if (!s || !deps.hosting()) return [] as Array<{ id: string; name: string; floor: number; floorName: string }>;
    return Object.values(s.combatants)
      .filter(c => c.status.away != null && !c.status.dead)
      .map(c => ({ id: c.id, name: c.name, floor: c.status.away as number, floorName: deps.floorName(c.status.away as number) }));
  });

  /** "Bring to this floor": the token moves to the floor the fight is on, and the engine brings the creature on. */
  async function bringHere(id: string): Promise<void> {
    await deps.setTokenFloor(id, deps.activeFloor());
    await reconcile();
  }

  return { away, bringHere, reconcile };
}

export type TableFloors = ReturnType<typeof useTableFloors>;
