/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00: "How do I give my fighter the Belt of Vigor
 * he found in the strongbox?").
 *
 * The run's LOOT LIST. What a party finds in a delve (the objective's treasure, a room's chest) is put on the list by
 * the host (`AddLoot`, once per `source.key`). A party seat hands an item to a hero (`GiveLoot`): it is that hero's —
 * its delve inventory — for the rest of the run, worn at once when the seat's client sends `equip` (the slot was free),
 * else carried until `EquipLoot`. Taking it off (`EquipLoot` with `equip: null`) or handing it on puts the hero back
 * exactly: the numbers come off, the item's cards leave the bar and the cards it put away come back.
 *
 * The engine applies what `equip` says and checks nothing it cannot know: `delta` is the difference the SHEET's own math
 * makes with the item in its slot (the seat's client derives the character before and after — the builder's
 * `deriveCharacterSnapshot` — so the item's properties land the way the sheet counts them, stacking included), and
 * `powers` are the item's cards compiled by the same compiler the Start uses. Each number is bounded (`DELTA_LIMIT`).
 *
 * Keeping an item on the saved character is the OWNER's own client's write (nothing is written to a character without
 * that click); `KeepLoot` only records it here, so the run's summary can list what was kept.
 */
import type { CombatantId, Command, DefenseKey, Legality, LootEquip, LootEquipDelta, LootItem, LootView, PowerInstance } from '../types.js';
import type { Ctx } from './ctx.js';
import { usesAtSetup } from '../setup.js';

type AddLoot = Extract<Command, { type: 'AddLoot' }>;
type GiveLoot = Extract<Command, { type: 'GiveLoot' }>;
type EquipLoot = Extract<Command, { type: 'EquipLoot' }>;
type KeepLoot = Extract<Command, { type: 'KeepLoot' }>;

/** The largest change one worn item may make to one number (the biggest printed item bonuses are +6). */
export const DELTA_LIMIT = 10;
/** The slots the delve puts a found item in: the worn ones. A weapon, an implement, armour or a shield found mid-run is
 *  carried — the delve's hands and armour are the sheet's as seated (NOTED in the seat's give line). */
export const WEARABLE_LOOT_SLOTS: readonly string[] = ['neck', 'head', 'arms', 'hands', 'waist', 'feet', 'ring', 'ring2', 'tattoo'];
const DEFENSES: readonly DefenseKey[] = ['ac', 'fort', 'ref', 'will'];

function ok(): Legality { return { legal: true, reasons: [], cost: { action: 'none' }, provokes: [] }; }
function no(reason: string): Legality { return { legal: false, reasons: [reason], cost: { action: 'none' }, provokes: [] }; }

const inFight = (ctx: Ctx): boolean => ctx.s.phase === 'combat' || ctx.s.phase === 'surprise';

export function lootOf(state: { loot?: LootItem[] }): LootItem[] { return state.loot ?? []; }

/** A hero that can carry a find: the party's own player character, on the board, not dead. */
function heroRefusal(ctx: Ctx, id: CombatantId): string | null {
  const c = ctx.maybe(id);
  if (!c || c.status.removed) return 'no such hero';
  if (c.side !== 'party' || c.kind !== 'pc') return `${c.name} is not one of the party's heroes`;
  if (c.status.dead) return `${c.name} is dead`;
  return null;
}

/** Why a delta is out of bounds (a number that is not a whole number, or bigger than any item gives). */
export function deltaRefusal(d: LootEquipDelta | null | undefined): string | null {
  if (!d || typeof d !== 'object') return 'no numbers given';
  const bad = (v: unknown): boolean => typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > DELTA_LIMIT;
  for (const k of ['surgeValue', 'surgesPerDay', 'maxHp', 'speed', 'saveBonus', 'initiative'] as const) {
    if (d[k] !== undefined && bad(d[k])) return `${k} must be a whole number from −${DELTA_LIMIT} to +${DELTA_LIMIT}`;
  }
  for (const [k, v] of Object.entries(d.defenses ?? {})) {
    if (!DEFENSES.includes(k as DefenseKey)) return `${k} is not a defense`;
    if (bad(v)) return `${k} must be a whole number from −${DELTA_LIMIT} to +${DELTA_LIMIT}`;
  }
  for (const [k, v] of Object.entries(d.skills ?? {})) if (bad(v)) return `${k} must be a whole number from −${DELTA_LIMIT} to +${DELTA_LIMIT}`;
  return null;
}

function equipRefusal(ctx: Ctx, item: LootItem, heroId: CombatantId, equip: LootEquip): string | null {
  if (!item.slot || item.gp) return `${item.name} is not something the delve puts on — it is carried`;
  if (!WEARABLE_LOOT_SLOTS.includes(equip.slot)) return `the delve puts found items in a worn slot only (${WEARABLE_LOOT_SLOTS.join(', ')})`;
  const ringPair = (s: string) => (s === 'ring' || s === 'ring2') ? 'ring' : s;
  if (ringPair(equip.slot) !== ringPair(item.slot)) return `${item.name} is worn in the ${item.slot} slot`;
  const taken = lootOf(ctx.s).find(o => o.id !== item.id && o.heldBy === heroId && o.equipped?.slot === equip.slot);
  if (taken) return `${ctx.c(heroId).name} already wears ${taken.name} there — take it off first`;
  const why = deltaRefusal(equip.delta);
  if (why) return why;
  const hero = ctx.c(heroId);
  for (const id of equip.stowPowerIds ?? []) if (!hero.powers.some(p => p.def.id === id)) return `no such card to put away (${id})`;
  for (const p of equip.powers ?? []) if (!p || typeof p.id !== 'string' || typeof p.name !== 'string') return 'a malformed item card';
  return null;
}

// ── propose ──────────────────────────────────────────────────────────────

export function proposeLoot(ctx: Ctx, cmd: AddLoot | GiveLoot | EquipLoot | KeepLoot): Legality {
  switch (cmd.type) {
    case 'AddLoot': {
      if (!cmd.source || typeof cmd.source.key !== 'string' || !cmd.source.key) return no('a find needs a source');
      if (lootOf(ctx.s).some(o => o.source.key === cmd.source.key)) return no(`${cmd.source.label} is already on the loot list`);
      if (!Array.isArray(cmd.items) || !cmd.items.length) return no('nothing found');
      if (cmd.items.some(i => !i || typeof i.name !== 'string' || !i.name.trim())) return no('a find needs a name');
      return { legal: true, reasons: [], cost: { action: 'none' }, provokes: [] };
    }
    case 'GiveLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId);
      if (!item) return no('no such find');
      if (item.gp) return no('coin is the party\'s — it is not handed to one hero');
      const actor = ctx.maybe(cmd.actorId);
      if (!actor || actor.side !== 'party') return no('only the party hands out its finds');
      const why = heroRefusal(ctx, cmd.toId);
      if (why) return no(why);
      if (inFight(ctx)) return no('not during a fight — hand it over while exploring');
      if (ctx.s.phase === 'setup' || ctx.s.phase === 'ended') return no('the run is not under way');
      if (item.heldBy === cmd.toId && !cmd.equip) return no(`${ctx.c(cmd.toId).name} already has ${item.name}`);
      if (cmd.equip) { const e = equipRefusal(ctx, item, cmd.toId, cmd.equip); if (e) return no(e); }
      return ok();
    }
    case 'EquipLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId);
      if (!item) return no('no such find');
      if (!item.heldBy || item.heldBy !== cmd.actorId) return no(`${ctx.maybe(cmd.actorId)?.name ?? 'That hero'} does not have ${item.name}`);
      if (inFight(ctx)) return no('not during a fight — change what you wear while exploring');
      if (ctx.s.phase === 'setup' || ctx.s.phase === 'ended') return no('the run is not under way');
      if (cmd.equip === null) return item.equipped ? ok() : no(`${item.name} is not worn`);
      if (item.equipped) return no(`${item.name} is already worn`);
      const e = equipRefusal(ctx, item, cmd.actorId, cmd.equip);
      return e ? no(e) : ok();
    }
    case 'KeepLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId);
      if (!item) return no('no such find');
      if (item.heldBy !== cmd.actorId) return no(`give ${item.name} to the hero who keeps it first`);
      if ((item.keptBy ?? []).includes(cmd.actorId)) return no(`${item.name} is already kept`);
      return { legal: true, reasons: [], cost: { action: 'none' }, provokes: [] };
    }
  }
}

// ── the numbers ──────────────────────────────────────────────────────────

/** Add (sign 1) or take back (sign −1) a worn item's numbers. Hit points never rise with the maximum (an item does not
 *  heal); they are capped by it when it falls. */
export function applyDelta(c: import('../types.js').Combatant, d: LootEquipDelta, sign: 1 | -1): void {
  const n = (v: number | undefined) => sign * (v ?? 0);
  if (d.surgeValue) c.surgeValue = Math.max(0, c.surgeValue + n(d.surgeValue));
  if (d.surgesPerDay) { c.surgesPerDay = Math.max(0, c.surgesPerDay + n(d.surgesPerDay)); c.surges = Math.max(0, c.surges + n(d.surgesPerDay)); }
  if (d.maxHp) {
    c.maxHp = Math.max(1, c.maxHp + n(d.maxHp));
    c.bloodiedValue = Math.floor(c.maxHp / 2);
    if (c.hp > c.maxHp) c.hp = c.maxHp;
  }
  if (d.speed) c.speed = Math.max(0, c.speed + n(d.speed));
  if (d.saveBonus) c.saveBonus += n(d.saveBonus);
  if (d.initiative) c.initiativeBonus += n(d.initiative);
  for (const k of DEFENSES) { const v = d.defenses?.[k]; if (v) c.defenses[k] += sign * v; }
  for (const [k, v] of Object.entries(d.skills ?? {})) {
    if (!v) continue;
    c.skills = { ...c.skills, [k]: (c.skills[k] ?? 0) + sign * v };
    if (k.toLowerCase() === 'perception') c.perception += sign * v;
    if (k.toLowerCase() === 'stealth' && typeof c.stealth === 'number') c.stealth += sign * v;
  }
}

function wear(ctx: Ctx, item: LootItem, heroId: CombatantId, equip: LootEquip): void {
  const c = ctx.c(heroId);
  applyDelta(c, equip.delta, 1);
  const powerIds: string[] = [];
  for (const def of equip.powers ?? []) {
    const id = `${heroId}-${item.id}-${def.id}`;
    if (c.powers.some(p => p.def.id === id)) continue;
    const d = { ...structuredClone(def), id };
    const uses = usesAtSetup(d, c.abilities);
    c.powers.push({ def: d, expended: false, ...(uses != null ? { usesLeft: uses } : {}), sustaining: null });
    powerIds.push(id);
  }
  const stow = new Set(equip.stowPowerIds ?? []);
  const stowed: PowerInstance[] = c.powers.filter(p => stow.has(p.def.id));
  if (stowed.length) c.powers = c.powers.filter(p => !stow.has(p.def.id));
  item.equipped = {
    slot: equip.slot, delta: structuredClone(equip.delta), powerIds, stowed,
    ...(equip.notes?.length ? { notes: [...equip.notes] } : {}),
    ...(equip.replaces ? { replaces: equip.replaces } : {}),
  };
  ctx.emit({ type: 'LootEquipped', lootId: item.id, name: item.name, combatantId: heroId, slot: equip.slot, delta: structuredClone(equip.delta),
    powerIds, stowedPowerIds: stowed.map(p => p.def.id), ...(equip.notes?.length ? { notes: [...equip.notes] } : {}) });
}

function takeOff(ctx: Ctx, item: LootItem): void {
  const worn = item.equipped;
  if (!worn || !item.heldBy) return;
  const c = ctx.c(item.heldBy);
  applyDelta(c, worn.delta, -1);
  const gone = new Set(worn.powerIds);
  c.powers = c.powers.filter(p => !gone.has(p.def.id));
  for (const p of worn.stowed) if (!c.powers.some(q => q.def.id === p.def.id)) c.powers.push(p);
  item.equipped = null;
  ctx.emit({ type: 'LootUnequipped', lootId: item.id, name: item.name, combatantId: c.id });
}

// ── execute ──────────────────────────────────────────────────────────────

export function executeLoot(ctx: Ctx, cmd: AddLoot | GiveLoot | EquipLoot | KeepLoot): void {
  switch (cmd.type) {
    case 'AddLoot': {
      const list = ctx.s.loot ?? (ctx.s.loot = []);
      const added: LootItem[] = cmd.items.map((f, i) => ({
        ...structuredClone(f),
        name: f.name.trim(),
        id: `loot-${list.length + i + 1}`,
        source: { ...cmd.source },
        heldBy: null,
        keptBy: [],
      }));
      list.push(...added);
      ctx.emit({ type: 'LootFound', source: { ...cmd.source }, items: structuredClone(added) });
      return;
    }
    case 'GiveLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId)!;
      const from = item.heldBy ?? null;
      if (from !== cmd.toId) {
        if (item.equipped) takeOff(ctx, item);
        item.heldBy = cmd.toId;
        ctx.emit({ type: 'LootGiven', lootId: item.id, name: item.name, byId: cmd.actorId, toId: cmd.toId, fromId: from });
      }
      if (cmd.equip && !item.equipped) wear(ctx, item, cmd.toId, cmd.equip);
      return;
    }
    case 'EquipLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId)!;
      if (cmd.equip === null) takeOff(ctx, item);
      else wear(ctx, item, cmd.actorId, cmd.equip);
      return;
    }
    case 'KeepLoot': {
      const item = lootOf(ctx.s).find(o => o.id === cmd.lootId)!;
      item.keptBy = [...(item.keptBy ?? []), cmd.actorId];
      ctx.emit({ type: 'LootKept', lootId: item.id, name: item.name, byId: cmd.actorId });
      return;
    }
  }
}

/** The party's read of the list (`PlayerView.loot`). */
export function lootView(state: { loot?: LootItem[] }): LootView[] {
  return lootOf(state).map(o => ({
    id: o.id, name: o.name, source: { ...o.source },
    ...(o.entryId ? { entryId: o.entryId } : {}), ...(o.internalId ? { internalId: o.internalId } : {}),
    ...(o.level != null ? { level: o.level } : {}), ...(o.slot ? { slot: o.slot } : {}),
    ...(o.itemType ? { itemType: o.itemType } : {}), ...(o.note ? { note: o.note } : {}),
    ...(o.gp ? { gp: o.gp } : {}),
    heldBy: o.heldBy ?? null,
    equipped: !!o.equipped,
    ...(o.equipped ? { equippedSlot: o.equipped.slot } : {}),
    ...(o.equipped?.notes?.length ? { notes: [...o.equipped.notes] } : {}),
    ...(o.equipped?.replaces ? { replaces: o.equipped.replaces } : {}),
    keptBy: [...(o.keptBy ?? [])],
  }));
}

const DEFENSE_WORDS: Record<DefenseKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };
const signed = (v: number): string => (v >= 0 ? `+${v}` : `−${-v}`);

/** A worn item's numbers in words, for the log ("+1 healing surge value (now 8)" without the now: the line is the change). */
export function lootDeltaWords(d: LootEquipDelta): string[] {
  const out: string[] = [];
  if (d.surgeValue) out.push(`${signed(d.surgeValue)} healing surge value`);
  if (d.surgesPerDay) out.push(`${signed(d.surgesPerDay)} healing surge${Math.abs(d.surgesPerDay) === 1 ? '' : 's'} a day`);
  if (d.maxHp) out.push(`${signed(d.maxHp)} maximum hit points`);
  if (d.speed) out.push(`${signed(d.speed)} speed`);
  if (d.saveBonus) out.push(`${signed(d.saveBonus)} to saving throws`);
  if (d.initiative) out.push(`${signed(d.initiative)} initiative`);
  for (const k of DEFENSES) { const v = d.defenses?.[k]; if (v) out.push(`${signed(v)} ${DEFENSE_WORDS[k]}`); }
  for (const [k, v] of Object.entries(d.skills ?? {})) if (v) out.push(`${signed(v)} ${k}`);
  return out;
}
