/**
 * 0.8.351 (lane O-ITEMS) — engine readers for the item lines owed since 0.8.349 (D-ITEMS), kept in their own module so
 * the engine files only call them.
 *
 * (1) THE BURST A TRIGGERED BODY NAMES. "Trigger: An enemy attack hits your Will. Effect: Each enemy in a close burst 1
 *     centered on you takes psychic damage …" (Phrenic Armor), "You and each ally in a close burst 1 centered on you gain
 *     a +2 bonus to saving throws …" (Bolstering Weapon), "Each enemy in a close burst 1 centered on you gains vulnerable
 *     5 psychic (save ends)" (Staff of Scourging Revelation). The response's `eachEnemyInArea` / `eachAllyInArea` /
 *     `eachCreatureInArea` are resolved against `EffectEnv.areaCells`, which a power USE fills from its plan; a trigger's
 *     body had none, so these bodies reached nobody (the window was offered and spent the daily for nothing). The cells
 *     are the trigger's own burst (`then.area`, the augment tier's when one was paid) or the power's close burst, centred
 *     on the owner where it answers.
 */

import type { AreaSpec, Cell, Combatant, Duration, DurationShorthand, Effect, PowerDef, TriggerDef } from '../types.js';
import { canOccupy, chebyshev, closeBurstCells } from '../geometry.js';
import { lightAt } from '../lightVision1106.js';
import type { Ctx } from './ctx.js';
import { addCondition, applyEffects, endCondition, teleportTo } from './effects.js';
import { conditionModifiers, evalPredicate, selfEval } from '../modifiers.js';

/**
 * (7) SKALD'S ARMOR. "The triggering enemy instead targets a creature of your choice adjacent to you." The window offers
 * one option per creature the re-aim may pick (triggers.ts `redirectPickOptions`); the seat's answer names it, and the
 * answer's execution reads it here (set for the one answer, cleared after it). Every automatic path keeps the engine's
 * pick (an enemy beside the wearer, fewest hit points first).
 */
const redirectPicks = new WeakMap<Ctx, Map<string, string>>();
export function chooseRedirect(ctx: Ctx, ownerId: string, targetId: string | null): void {
  let m = redirectPicks.get(ctx);
  if (!m) { m = new Map(); redirectPicks.set(ctx, m); }
  if (targetId) m.set(ownerId, targetId); else m.delete(ownerId);
}
export function chosenRedirect(ctx: Ctx, ownerId: string): Combatant | null {
  const id = redirectPicks.get(ctx)?.get(ownerId);
  const c = id ? ctx.maybe(id) : null;
  return c && !c.status.dead && !c.status.removed ? c : null;
}

/**
 * (4) GLOVES OF ICE. "Choose one: Your cold attacks gain a +4 bonus to damage rolls, or your cold attacks ignore 10 of the
 * target's resistance to cold. You can switch between properties as a minor action."
 *
 * `pierceResistEntries`: the attacker's `resistPierce` modifiers whose predicate holds (the item's mode) and whose damage
 * type the packet carries lower the target's matching resistances by their value, never below 0 — a partial
 * `ignoreResist`. `setItemMode`: the switch; the first printed property is the item's state with no switch made, so
 * switching back to it removes the switch.
 */
export function pierceResistEntries(ctx: Ctx, entries: Array<{ type: string; value: number; label: string }>, sourceId: string | null, types: string[], powerKeywords?: readonly string[]): void {
  const src = sourceId ? ctx.maybe(sourceId) : null;
  if (!src) return;
  // 0.8.353 (O-ITEMS2): the attack's power keywords, for "your cold attacks" (a packet with no power behind it has none).
  const ec = { ...selfEval(src), effectKeywords: [...(powerKeywords ?? [])] };
  for (const m of [...src.modifiers, ...conditionModifiers(src)]) {
    if (m.applies !== 'resistPierce' || m.value <= 0) continue;
    if (m.predicate.kind !== 'always' && evalPredicate(m.predicate, ec).applies !== true) continue;
    const of = (m.damageType ?? []).map(t => t.toLowerCase()).filter(t => types.includes(t));
    for (const e of entries) {
      // "resist N all" is a resistance to cold too (a packet of the pierced type alone).
      if (!of.includes(e.type.toLowerCase()) && !(e.type.toLowerCase() === 'all' && of.length > 0 && types.every(t => of.includes(t)))) continue;
      const left = Math.max(0, e.value - m.value);
      if (left === e.value) continue;
      e.label = `${e.label} (${m.source} ignores ${e.value - left})`;
      e.value = left;
    }
  }
}

/**
 * (5) SHADOWDANCE ARMOR. The light where the actor stands: dim when its square is a dim-light square of the map
 * (`Battlefield.concealment` — painted by the DM or the generator; the terrain's `concealment` set also holds an
 * obscuring zone's squares) or totally obscured; bright otherwise. The zone covers the actor's space and every square
 * around it (an area burst 1 on the actor), the owner exempt (it "can see perfectly" there).
 */
export function shroudZoneFor(ctx: Ctx, actor: Combatant, duration: Duration | DurationShorthand, label: string): Effect {
  const t = ctx.terrain();
  const own = Array.from({ length: actor.sizeCells * actor.sizeCells }, (_, i) => `${actor.pos.x + (i % actor.sizeCells)},${actor.pos.y + Math.floor(i / actor.sizeCells)}`);
  // 0.8.353 (O-ITEMS2, plan decision 11): the light layer too — a square of the map's dim light or darkness, or under a
  // zone of dim light or darkness (lightVision1106.ts), is not bright light.
  const dim = own.some(k => t.concealment.has(k) || t.totalConcealment.has(k) || lightAt(t.light, k) !== 'bright');
  ctx.note(`${label}: ${actor.name} stands in ${dim ? 'dim light — the squares around become dark' : 'bright light — the squares around become dim light'}`, 'info');
  const size = Math.max(1, Math.ceil(actor.sizeCells / 2));
  return {
    kind: 'zone', shape: { kind: 'areaBurst', size, within: 0 }, duration: duration as Duration | DurationShorthand,
    label: dim ? `${label} (darkness)` : `${label} (dim light)`,
    // 0.8.353 (O-ITEMS2): the shroud is LIGHT — "shrouded in dim light" conceals only from a viewer without low-light vision
    // or darkvision; "become dark, blocking line of sight" is darkness that blocks every line (darkvision does not help:
    // the squares stay totally obscured, as before). The wearer "can see perfectly" in either (`exceptOwner`).
    effects: dim ? { blocksSight: true, totalConcealment: true, light: 'dark', exceptOwner: true, filter: 'creature' } : { light: 'dim', exceptOwner: true, filter: 'creature' },
  } as Effect;
}

/**
 * (6) INSPIRING PRESENCE. "If the ally can see multiple warlord allies who have this class feature, the ally regains hit
 * points from only one of them (the ally's choice)." Several owners' copies answer one event (`filter.oneAmongOwners`);
 * when the creature the event is about (the ally that spent the action point) is a seat that can be asked, every copy is
 * set aside and the ally's seat gets a `chooseEffect` window — one branch per warlord, the largest heal first (the branch
 * every automatic path, a timeout or `ResolveDecision` takes, as before). Returns whether it asked.
 */
export function askOneAmongOwners(ctx: Ctx, candidates: Array<{ owner: Combatant; trigger: TriggerDef; power: PowerDef | null; key: string }>,
  best: Map<string, { owner: Combatant; trigger: TriggerDef }>, healOf: (t: TriggerDef) => number, p: { subjectId: string }): boolean {
  const subject = ctx.maybe(p.subjectId);
  if (!subject || ctx.s.options.autoPlayerReactions) return false;
  const seat = subject.ownerId ? (ctx.maybe(subject.ownerId) ?? subject) : subject;
  if (!(seat.controller.startsWith('player:') || seat.controller === 'host')) return false;
  let asked = false;
  for (const key of best.keys()) {
    const copies = candidates.filter(c => c.key === key && c.trigger.filter?.oneAmongOwners);
    if (copies.length < 2) continue;
    // Each copy's heal, from the ally's side (a heal of the triggering ally is a heal of the ally itself).
    const options = [...copies].sort((a, b) => healOf(b.trigger) - healOf(a.trigger)).map(c => ({
      label: `${c.owner.name}'s ${c.trigger.label}: regain ${healOf(c.trigger)} hit points`,
      then: (c.trigger.then.effects ?? []).map(e => (e.kind === 'heal' && (e.who === 'triggeringAlly' || e.who === 'triggering') ? { ...e, who: 'self' } : e)) as Effect[],
    }));
    for (let i = candidates.length - 1; i >= 0; i--) if (copies.includes(candidates[i])) candidates.splice(i, 1);
    const choose = { kind: 'choose', who: 'self', then: [], options } as Effect;
    applyEffects(ctx, [choose], { actorId: subject.id, targetId: subject.id, label: copies[0].trigger.label, powerName: `${copies[0].trigger.label} — whose?`, where: 'trigger' } as Parameters<typeof applyEffects>[2]);
    asked = true;
  }
  return asked;
}

/**
 * (8) RESTORATIVE INFUSION. "As a minor action, the target can transfer any number of these temporary hit points to an
 * ally within 5 squares of him or her." The ally picked, a seat that can be asked chooses how many: every number when
 * there are 12 or fewer to give, otherwise all of them, each multiple of 5 below that, and 1–4. The first option — all of
 * them — is what every automatic path takes (as before). Returns the window's pause, or null when nobody is asked.
 */
export function askTransferAmount(ctx: Ctx, actor: Combatant, to: Combatant, e: Extract<Effect, { kind: 'transferTempHp' }>, all: number,
  env: Parameters<typeof applyEffects>[2], label: string): ReturnType<typeof applyEffects> {
  const seat = actor.ownerId ? (ctx.maybe(actor.ownerId) ?? actor) : actor;
  if (all <= 1 || ctx.s.options.autoPlayerReactions || !(seat.controller.startsWith('player:') || seat.controller === 'host')) return null;
  const amounts = all <= 12 ? Array.from({ length: all }, (_, i) => all - i)
    : [all, ...Array.from({ length: Math.floor((all - 1) / 5) }, (_, i) => (Math.floor((all - 1) / 5) - i) * 5).filter(n => n < all), 4, 3, 2, 1];
  const options = [...new Set(amounts)].map(n => ({
    label: n === all ? `Pass all ${n} to ${to.name}` : `Pass ${n} to ${to.name}`,
    then: [{ ...e, amount: n, who: 'target' } as Effect],
  }));
  return applyEffects(ctx, [{ kind: 'choose', who: 'self', then: [], options } as Effect], { ...env, targetId: to.id, label, powerName: `${label} — how many?` });
}

export function setItemMode(ctx: Ctx, c: Combatant, item: string, mode: string, isDefault: boolean, label: string): void {
  for (const x of c.conditions.filter(x => x.kind === 'custom' && x.data?.itemMode?.item === item)) endCondition(ctx, c, x.id, 'effect');
  if (!isDefault) addCondition(ctx, c, 'custom', 'untilExtendedRest', { sourceId: c.id, sourceLabel: label, data: { itemMode: { item, mode }, text: `${item}: ${mode}` } });
  ctx.note(`${c.name} switches ${item} to ${mode}`, 'info');
}

/**
 * (2) ARMOR OF TRANSPORT. "Augment 1: You also teleport each ally adjacent to your starting space to different squares
 * adjacent to your destination space." Runs after the actor's own teleport: the allies that stood beside the square it
 * left (`history.lastTeleportFrom`) each land on a different free square beside it, the square nearest the ally's old
 * place relative to the actor first (the formation kept where it can be). An ally with no free square left stays.
 */
export function teleportAlliesAlong(ctx: Ctx, actor: Combatant, label: string): void {
  const from = actor.history.lastTeleportFrom;
  if (!from) { ctx.note(`${label}: ${actor.name} has not teleported — no ally goes along`, 'info'); return; }
  const t = ctx.terrain();
  const near = (c: Combatant, cell: Cell): boolean => {
    for (let dy = 0; dy < c.sizeCells; dy++) for (let dx = 0; dx < c.sizeCells; dx++) if (chebyshev({ x: c.pos.x + dx, y: c.pos.y + dy }, cell) <= 1) return true;
    return false;
  };
  const allies = Object.values(ctx.s.combatants).filter(c => c.id !== actor.id && c.side === actor.side && !c.status.dead && !c.status.removed
    && c.kind !== 'object' && near(c, from)).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const ring: Cell[] = [];
  for (let y = actor.pos.y - 1; y <= actor.pos.y + actor.sizeCells; y++) for (let x = actor.pos.x - 1; x <= actor.pos.x + actor.sizeCells; x++) {
    if (x >= actor.pos.x && x < actor.pos.x + actor.sizeCells && y >= actor.pos.y && y < actor.pos.y + actor.sizeCells) continue;
    ring.push({ x, y });
  }
  for (const ally of allies) {
    const want = { x: actor.pos.x + (ally.pos.x - from.x), y: actor.pos.y + (ally.pos.y - from.y) };
    const options = ring.filter(c => canOccupy(ctx.s, t, ally, c).ok).sort((a, b) => chebyshev(a, want) - chebyshev(b, want) || a.y - b.y || a.x - b.x);
    const to = options[0];
    if (!to || !teleportTo(ctx, ally, to)) { ctx.note(`${label}: no free square beside ${actor.name} for ${ally.name} — ${ally.name} stays`, 'info'); continue; }
    ctx.note(`${label}: ${ally.name} teleports along with ${actor.name}`, 'good');
  }
}

const AREA_WHO = new Set(['eachEnemyInArea', 'eachAllyInArea', 'eachCreatureInArea']);

/** The cells a trigger's body reads for its "each … in the burst" effects; undefined when the body names no burst. */
export function triggerAreaCells(ctx: Ctx, owner: Combatant, trigger: TriggerDef, power: PowerDef | null): Cell[] | undefined {
  const fx = trigger.then.effects ?? [];
  if (!fx.some(e => AREA_WHO.has(String((e as { who?: unknown }).who ?? '')))) return undefined;
  const area: AreaSpec | undefined = trigger.then.area ?? (power?.area?.kind === 'closeBurst' ? power.area : undefined);
  if (!area || area.kind !== 'closeBurst') return undefined;
  return closeBurstCells(ctx.terrain(), owner.pos, owner.sizeCells, area.size);
}

/**
 * (3) ONCE A DAY. "The first time you use this power each day, you regain the use of the power if it reduces the target
 * to 0 hit points." (Brand of Death's Gate) — the refund is marked with a `custom` condition that lasts until the extended
 * rest (it outlives the encounter and a short rest), and a later use's refund looks for it.
 */
export function dailyRefundTaken(c: Combatant, powerId: string): boolean {
  return c.conditions.some(x => x.kind === 'custom' && x.data?.dailyRefundOf === powerId);
}

export function markDailyRefund(ctx: Ctx, c: Combatant, power: PowerDef): void {
  addCondition(ctx, c, 'custom', 'untilExtendedRest', { sourceId: c.id, sourceLabel: power.name, data: { dailyRefundOf: power.id, text: `${power.name}: its once-a-day refund is spent` } });
}
