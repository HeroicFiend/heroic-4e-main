/**
 * Population provenance (Update 1, S10 D8 — "Session H"): is a run's engine record the SEED's delve?
 *
 * The server's replay-verify proves the play (every command and die re-run through the engine lands on the
 * published state) but, until now, took the setup on trust: a record whose monsters had been swapped for weak
 * ones would replay perfectly. This module checks the parts of the setup the seed decides and the server can
 * recompute without a database:
 *
 *   1. LAYOUT   — every combat room's floor is the seed's plan's (delvePlan, shared with the client).
 *   2. GARRISON — each combat room's monsters follow the seed's slot plan: no role the plan did not call for,
 *                 never more of a role than planned (a thin room may hold fewer — the composer drops what
 *                 does not fit), every level inside the slot's band.
 *   3. CURVE    — each monster's numbers sit where the MM3 curve puts a monster of its level and role
 *                 (`curveCheck`, the pool's own hygiene gate): a hollowed-out statblock is not the seed's.
 *
 * Records from generator versions before 7 predate the shared layout and are not checked (a note, never a
 * refusal). Everything here is pure; the server calls it inside replayVerify.
 */

import type { EncounterSetup, MonsterSetup } from '../combat/types.js';
import { curveCheck, type ProvingTier } from './budget.js';
import { delvePlan, delveSlotPlans } from './delveLayout.js';

export const PROVENANCE_MIN_GEN_VERSION = 7;

export interface ProvenanceRun {
  seed: number;
  level: number;
  partySize: number;
  tier: string;
  delveGenVersion: number;
  /** Engine room ids of the combat rooms in delve order (`room-<planId>`), as stamped at Start. */
  rooms: string[];
  twist?: string | null;
}

export interface ProvenanceVerdict {
  problems: string[];
  /** Why nothing was checked (an older generator), when nothing was. */
  note?: string;
  checked: { rooms: number; monsters: number };
}

const same = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) return false;
  const s = new Set(a);
  return b.every(k => s.has(k));
};

export function populationProvenance(setup: EncounterSetup, run: ProvenanceRun): ProvenanceVerdict {
  if (!(run.delveGenVersion >= PROVENANCE_MIN_GEN_VERSION)) {
    return { problems: [], note: `generator v${run.delveGenVersion}: layout provenance is checked from v${PROVENANCE_MIN_GEN_VERSION}`, checked: { rooms: 0, monsters: 0 } };
  }
  const problems: string[] = [];
  // 0.8.314: the RUN's generator version, not the current one — v10 moved the room floor, and a v7–v9 record
  // still has to verify against the layout its own seed laid.
  const plan = delvePlan(run.seed, run.delveGenVersion);
  const planRooms = new Map(plan.rooms.map(r => [`room-${r.id}`, r]));
  const bfRooms = new Map(setup.battlefield.rooms.map(r => [r.id, r]));
  let monstersChecked = 0;

  if (run.rooms.length !== 3) problems.push(`the run names ${run.rooms.length} combat rooms, not 3`);

  // 1. Layout.
  for (const id of run.rooms) {
    const pr = planRooms.get(id);
    const br = bfRooms.get(id);
    if (!pr) { problems.push(`${id} is not a room of the seed's layout`); continue; }
    if (!br) { problems.push(`${id} is not in the engine's battlefield`); continue; }
    if (!same(pr.cells, br.cells)) problems.push(`${id}'s floor is not the seed's (${br.cells.length} cells vs the plan's ${pr.cells.length})`);
  }

  // 2 + 3. Garrisons.
  const slotPlans = delveSlotPlans({ seed: run.seed, level: run.level, partySize: run.partySize, tier: run.tier as ProvingTier, twist: run.twist });
  const monsters = setup.combatants.filter((c): c is MonsterSetup => c.kind === 'monster' && c.side === 'enemy');
  run.rooms.forEach((id, i) => {
    const slots = slotPlans[i] ?? [];
    const planned = new Map<string, { count: number; min: number; max: number }>();
    for (const s of slots) {
      const cur = planned.get(s.groupRole) ?? { count: 0, min: Infinity, max: -Infinity };
      cur.count += s.count; cur.min = Math.min(cur.min, s.levelMin); cur.max = Math.max(cur.max, s.levelMax);
      planned.set(s.groupRole, cur);
    }
    const here = monsters.filter(m => m.roomId === id);
    const seen = new Map<string, number>();
    for (const m of here) {
      monstersChecked += 1;
      const g = String(m.groupRole ?? 'standard').toLowerCase();
      seen.set(g, (seen.get(g) ?? 0) + 1);
      const p = planned.get(g);
      if (!p) { problems.push(`${id}: ${m.name} is a ${g} the seed's slot plan did not call for`); continue; }
      if (m.level < p.min || m.level > p.max) problems.push(`${id}: ${m.name} is level ${m.level}, outside the slot's ${p.min}–${p.max}`);
      const curve = curveCheck({ level: m.level, groupRole: g, role: m.role, hp: m.maxHp, ac: m.defenses.ac, fortitude: m.defenses.fort, reflex: m.defenses.ref, will: m.defenses.will });
      if (!curve.ok) problems.push(`${id}: ${m.name} is off the curve for its level (${curve.reasons.slice(0, 2).join('; ')})`);
    }
    for (const [g, n] of seen) {
      const p = planned.get(g);
      if (p && n > p.count) problems.push(`${id}: ${n} ${g}s where the seed's slot plan has ${p.count}`);
    }
    if (here.length === 0 && slots.length > 0) problems.push(`${id}: no garrison where the seed's slot plan has ${slots.reduce((s, x) => s + x.count, 0)} bodies`);
  });

  return { problems, checked: { rooms: run.rooms.length, monsters: monstersChecked } };
}
