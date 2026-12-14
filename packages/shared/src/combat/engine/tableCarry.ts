/**
 * 0.8.353 (V-CTABLE2 — V-TABLE-B's NOTED leftovers): two table conditions that rode into "Run with the engine" only as
 * a labelled note now come in as the engine's own rule where the board allows it.
 *
 *   TableCarry { carry: 'grabbed', byId }  — a grab the table recorded with its grabber (the token's condition source
 *       names a creature in the fight). Applied as the engine's real hold — the `grabbed` condition held by `byId`
 *       ("while grabbed", escape, the grabber's free hand, the grab ending when the two part) — when the grabber can
 *       hold it NOW: it can act, it reaches the creature with line of effect, and it has a hand free. Otherwise the
 *       NOTED chip (V-TABLE-B's `custom` + `tableCarry: 'grabbed'`) with a Note that says why.
 *   TableCarry { carry: 'hidden' }  — a creature the table marked hidden. Hidden from each enemy it could hide from
 *       on this board (`canBecomeHiddenFrom`: out of sight, superior cover, total concealment — the engine's Stealth
 *       rule, RC p.152), one `hidden` condition per such enemy (`data.vsId`), with no Stealth number (a Search then
 *       faces 10 + its Stealth bonus, the rule for a creature set up hidden). Enemies that see it plainly are named
 *       in a Note; if every enemy does, the NOTED chip.
 *
 * Host only (engine.ts HOST_ONLY, the client's seat gate). No action is spent. Legal in any phase but 'ended', on a
 * living creature. A record carrying it replays bit for bit (the board decides, and the board is in the record).
 */

import type { Command, Legality } from '../types.js';
import type { Ctx } from './ctx.js';
import { addCondition } from './effects.js';
import { canBecomeHiddenFrom } from './movement.js';
import { canAct } from '../conditions.js';
import { distanceBetween, footprintCells, hasLineOfEffect } from '../geometry.js';
import { freeHandsForGrab } from '../modifiers.js';

type TableCarryCmd = Extract<Command, { type: 'TableCarry' }>;

const ok = (): Legality => ({ legal: true, reasons: [], cost: { action: 'none' }, provokes: [] });
const no = (...reasons: string[]): Legality => ({ legal: false, reasons, cost: { action: 'none' }, provokes: [] });

export function proposeTableCarry(ctx: Ctx, cmd: TableCarryCmd): Legality {
  if (ctx.s.phase === 'ended') return no('the encounter has ended');
  const t = ctx.maybe(cmd.targetId);
  if (!t || t.status.dead || t.status.removed) return no('no such creature in the fight');
  if (t.kind === 'object') return no(`${t.name} is an object`);
  if (cmd.carry === 'grabbed') {
    if (!cmd.byId || cmd.byId === cmd.targetId) return no('a grab needs the creature that holds it');
  } else if (cmd.carry !== 'hidden') return no('only a grab or hidden is carried this way');
  return ok();
}

/** The words on the NOTED chip — the same as the client's `notedLabel` (proving/tableConditions). */
function noted(ctx: Ctx, cmd: TableCarryCmd, why: string): void {
  const t = ctx.c(cmd.targetId);
  const label = cmd.carry === 'grabbed' ? 'Grabbed (noted from the table)' : 'Hidden (noted from the table)';
  addCondition(ctx, t, 'custom', cmd.duration ?? 'encounter', { sourceId: null, sourceLabel: 'from the table', data: { label, tableCarry: cmd.carry } });
  ctx.note(`${t.name}: ${cmd.carry === 'grabbed' ? 'grabbed' : 'hidden'} rides in as a note — ${why}`, 'info');
}

/** Why `g` cannot hold `t` right now, or null when it can. */
export function grabHoldRefusal(ctx: Ctx, gId: string, tId: string): string | null {
  const g = ctx.maybe(gId);
  const t = ctx.maybe(tId);
  if (!g || !t) return 'the grabber is not in the fight';
  if (g.status.dead || g.status.removed) return `${g.name} is not on the board`;
  if (!canAct(g)) return `${g.name} cannot act, so it cannot hold a grab`;
  if (distanceBetween(g, t) > g.reach) return `${g.name} is not within reach of ${t.name}`;
  if (!footprintCells(g.pos, g.sizeCells).some(a => hasLineOfEffect(ctx.terrain(), a, t.pos, t.sizeCells))) return `${g.name} has no line of effect to ${t.name}`;
  if (!g.status.grabbing.includes(t.id) && freeHandsForGrab(g) <= 0) return `${g.name} has no hand free to hold it`;
  return null;
}

export function executeTableCarry(ctx: Ctx, cmd: TableCarryCmd): void {
  const t = ctx.c(cmd.targetId);
  if (cmd.carry === 'grabbed') {
    const why = grabHoldRefusal(ctx, cmd.byId!, t.id);
    if (why) { noted(ctx, cmd, why); return; }
    const g = ctx.c(cmd.byId!);
    if (t.conditions.some(x => x.kind === 'grabbed' && x.sourceId === g.id)) return;
    const held = addCondition(ctx, t, 'grabbed', { kind: 'whileGrabbed', byId: g.id }, { sourceId: g.id, sourceLabel: cmd.label ?? 'from the table', data: { grabRange: g.reach } });
    if (!held) { noted(ctx, cmd, `${t.name} cannot be grabbed`); return; }
    if (!g.status.grabbing.includes(t.id)) g.status.grabbing.push(t.id);
    ctx.emit({ type: 'Grabbed', targetId: t.id, byId: g.id });
    ctx.note(`${t.name} is grabbed by ${g.name} (carried from the table)`, 'info');
    return;
  }
  // hidden
  const foes = ctx.living().filter(e => e.side !== t.side && e.kind !== 'object');
  if (!foes.length) {
    t.status.hidden = true;
    addCondition(ctx, t, 'hidden', 'permanent', { sourceId: t.id, sourceLabel: 'hidden (from the table)' });
    ctx.emit({ type: 'Hidden', combatantId: t.id });
    return;
  }
  const from = foes.filter(e => canBecomeHiddenFrom(ctx, e, t));
  if (!from.length) {
    noted(ctx, cmd, `every enemy sees ${t.name} plainly (hiding needs superior cover, total concealment or being out of sight)`);
    return;
  }
  t.status.hidden = true;
  for (const e of from) {
    if (t.conditions.some(x => x.kind === 'hidden' && x.data?.vsId === e.id)) continue;
    addCondition(ctx, t, 'hidden', 'permanent', { sourceId: t.id, sourceLabel: `from ${e.name} (from the table)`, data: { vsId: e.id } });
  }
  ctx.emit({ type: 'Hidden', combatantId: t.id });
  const seen = foes.filter(e => !from.includes(e));
  if (seen.length) ctx.note(`${t.name} is hidden from ${from.map(e => e.name).join(', ')} — not from ${seen.map(e => e.name).join(', ')}, who see it plainly`, 'info');
}
