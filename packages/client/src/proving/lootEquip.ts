/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2): what wearing a found item changes on a hero, worked out through the paths the
 * Start already uses — so the item's properties land the way the sheet counts them.
 *
 *  - The NUMBERS: the hero's run copy (its clone's payload) is derived by the builder's own headless derivation
 *    (`deriveCharacterSnapshot`) twice — as it stands (with the finds it already wears), and with the item in its slot
 *    (and the hero's own item out of that slot, when the item replaces it). The difference of the two stamps
 *    (`stampDelta`) is what the engine adds: Belt of Vigor (heroic tier)'s "+1 item bonus to your healing surge value"
 *    is the stamp's surge value going from 7 to 8, with the sheet's own stacking.
 *  - The CARDS: the item's power blocks compiled by `compileItem`, the compiler the Start runs on every equipped item
 *    (a consumable block and a borrowed card are left to the sheet, as at the Start). An item replaced in its slot puts
 *    its own compiled cards away (`stowPowerIds`).
 *  - What the delve does NOT apply mid-run is said (`notes`): a property's triggers, auras, resistances or situational
 *    bonuses, which the Start compiles onto the hero's passives — out of reach once the hero is built.
 */
import type { AbilityKey, CombatantId, LootEquip, LootEquipDelta, LootView, PowerDef } from '@heroic4e/shared/combat/types.js';
import { compileItem } from '@heroic4e/shared/combat/compileItemPower.js';
import { freeSlotFor, isWearableFind } from './delveLoot.js';

/** The stamp fields a worn item can move (the builder's cachedStats). */
export interface StampNumbers {
  maxHp?: number; surgesPerDay?: number; surgeValue?: number; speed?: number; initiative?: number; savingThrowBonus?: number;
  defenses?: { ac: number; fortitude: number; reflex: number; will: number };
  skillMods?: Record<string, number>;
  /** "Str" … "Cha" (the compiler's item powers read them). */
  abilities?: Record<string, number>;
}

const ABILITIES: AbilityKey[] = ['str', 'con', 'dex', 'int', 'wis', 'cha'];
/** The stamp's "Str" … as the compiler's keys ("str" …); 10 for a missing one. */
export function abilitiesOf(stamp: StampNumbers | null | undefined): Record<AbilityKey, number> {
  const src = stamp?.abilities ?? {};
  const out = {} as Record<AbilityKey, number>;
  for (const k of ABILITIES) out[k] = src[k.charAt(0).toUpperCase() + k.slice(1)] ?? src[k] ?? src[k.toUpperCase()] ?? 10;
  return out;
}

/** After − before, in the engine's terms; zeros left out. */
export function stampDelta(before: StampNumbers, after: StampNumbers): LootEquipDelta {
  const d: LootEquipDelta = {};
  const num = (a: number | undefined, b: number | undefined): number => (typeof a === 'number' && typeof b === 'number' ? b - a : 0);
  const set = <K extends keyof LootEquipDelta>(k: K, v: number) => { if (v) (d as Record<string, unknown>)[k] = v; };
  set('surgeValue', num(before.surgeValue, after.surgeValue));
  set('surgesPerDay', num(before.surgesPerDay, after.surgesPerDay));
  set('maxHp', num(before.maxHp, after.maxHp));
  set('speed', num(before.speed, after.speed));
  set('saveBonus', num(before.savingThrowBonus, after.savingThrowBonus));
  set('initiative', num(before.initiative, after.initiative));
  if (before.defenses && after.defenses) {
    const defs: NonNullable<LootEquipDelta['defenses']> = {};
    const pairs: Array<['ac' | 'fort' | 'ref' | 'will', 'ac' | 'fortitude' | 'reflex' | 'will']> = [['ac', 'ac'], ['fort', 'fortitude'], ['ref', 'reflex'], ['will', 'will']];
    for (const [k, s] of pairs) { const v = num(before.defenses[s], after.defenses[s]); if (v) defs[k] = v; }
    if (Object.keys(defs).length) d.defenses = defs;
  }
  if (before.skillMods && after.skillMods) {
    const sk: Record<string, number> = {};
    for (const k of Object.keys(after.skillMods)) { const v = num(before.skillMods[k], after.skillMods[k]); if (v) sk[k] = v; }
    if (Object.keys(sk).length) d.skills = sk;
  }
  return d;
}

type Row = Record<string, unknown>;

/** The equipment row a found item becomes on the run copy — a compendium row, as the Gear step's pickers key theirs. */
export function lootRow(item: Pick<LootView, 'entryId' | 'internalId' | 'name' | 'itemType'>, slot: string | null): Row {
  return {
    id: item.entryId ?? item.internalId ?? item.name,
    internalId: item.internalId ?? item.entryId ?? item.name,
    name: item.name,
    ...(item.itemType ? { magicItemType: item.itemType } : {}),
    ...(slot ? { equippedSlot: slot } : {}),
    acquiredFree: true,
  };
}

/** The slots in use on the run copy: its own gear and the finds it wears. */
export function occupiedSlots(payload: Row, worn: ReadonlyArray<Pick<LootView, 'equippedSlot'>>): Set<string> {
  const rows = Array.isArray(payload.selectedEquipment) ? payload.selectedEquipment as Row[] : [];
  const out = new Set<string>();
  for (const r of rows) if (typeof r?.equippedSlot === 'string' && r.equippedSlot) out.add(r.equippedSlot);
  for (const w of worn) if (w.equippedSlot) out.add(w.equippedSlot);
  return out;
}

export interface EquipHero {
  id: CombatantId;
  name: string;
  level: number;
  className?: string | null;
  /** The hero's cards on the bar now (to put away the ones the replaced item gave). */
  powerIds: string[];
  /** Its run copy's payload (the clone the Start seated). */
  payload: Row;
  /** The finds it wears now. */
  worn: ReadonlyArray<Pick<LootView, 'id' | 'entryId' | 'internalId' | 'name' | 'itemType' | 'equippedSlot'>>;
}

export interface EquipDeps {
  derive: (payload: Row) => Promise<StampNumbers | null>;
  /** Card fields by compendium id (the batch entry-details read). */
  cards: (ids: string[]) => Promise<Array<{ id: string; internalId?: string | null; name: string; level?: number | null; fields: Record<string, string> }>>;
}

export type EquipPlan =
  | { kind: 'wear'; equip: LootEquip }
  | { kind: 'carry'; why: string };

/**
 * Plan putting `item` on `hero`. `replace`: the Equip button on a carried item — the hero's own item in that slot comes
 * off (its numbers out of the delta, its cards put away). Without it, a taken slot means the item is carried.
 */
export async function planLootEquip(hero: EquipHero, item: LootView, replace: boolean, deps: EquipDeps): Promise<EquipPlan> {
  if (!isWearableFind(item)) return { kind: 'carry', why: `It is carried: the delve puts on worn items only (neck, head, arms, hands, waist, feet, rings) — a weapon, implement, armour or shield found mid-run waits for the sheet (Keep on sheet).` };
  if (!item.entryId && !item.internalId) return { kind: 'carry', why: `${item.name} has no compendium card, so the delve cannot work out what it does.` };
  const base: Row = structuredClone(hero.payload);
  const rows = Array.isArray(base.selectedEquipment) ? [...base.selectedEquipment as Row[]] : [];
  for (const w of hero.worn) if (w.id !== item.id && w.equippedSlot) rows.push(lootRow(w, w.equippedSlot));
  base.selectedEquipment = rows;
  const occupied = occupiedSlots(base, []);
  let slot = freeSlotFor(item.slot, occupied);
  let replaced: Row | null = null;
  if (!slot) {
    const want = item.slot === 'ring2' ? 'ring' : item.slot!;
    const holders = rows.filter(r => r.equippedSlot === want || (want === 'ring' && r.equippedSlot === 'ring2'));
    const own = holders.find(r => !hero.worn.some(w => (w.entryId ?? w.internalId) === (r.id as string)));
    if (!replace) return { kind: 'carry', why: `${hero.name}'s ${want} slot is taken${own ? ` (${String(own.name)})` : ''} — it is carried; press Equip to wear it instead.` };
    if (!own) return { kind: 'carry', why: `${hero.name} wears another find in that slot — take it off first.` };
    replaced = own;
    slot = String(own.equippedSlot);
  }
  const after: Row = structuredClone(base);
  const afterRows = (after.selectedEquipment as Row[]).map(r => (replaced && r.id === replaced.id && r.equippedSlot === replaced.equippedSlot ? (() => { const { equippedSlot: _s, ...rest } = r; void _s; return rest; })() : r));
  afterRows.push(lootRow(item, slot));
  after.selectedEquipment = afterRows;
  const [before, withIt] = await Promise.all([deps.derive(base), deps.derive(after)]);
  if (!before || !withIt) return { kind: 'carry', why: `the sheet's math could not be worked out for ${hero.name} just now — ${item.name} is carried; try Equip again.` };
  const delta = stampDelta(before, withIt);

  // The cards: the item's own (compiled as the Start compiles them), and the replaced item's put away.
  const ids = [item.entryId ?? item.internalId!, ...(replaced ? [String(replaced.id).split('#')[0]] : [])];
  let cards: Awaited<ReturnType<EquipDeps['cards']>> = [];
  try { cards = await deps.cards(ids); } catch { cards = []; }
  const card = cards.find(c => c.id === item.entryId || c.internalId === item.internalId) ?? null;
  const ctx = { level: hero.level, abilities: abilitiesOf(before), className: hero.className ?? null };
  const powers: PowerDef[] = [];
  const notes: string[] = [];
  if (card && Object.keys(card.fields ?? {}).length) {
    const c = compileItem({ id: card.id, name: card.name, fields: card.fields, level: card.level ?? item.level ?? null, slot, category: 'item', hasBuilderRules: true }, ctx);
    for (const p of c.powers) {
      if (p.borrowedPowerId || p.def.usage.kind === 'consumable') continue;
      powers.push(p.def);
    }
    const prop = c.property;
    if (prop) {
      const parts: string[] = [];
      if (prop.triggers.length) parts.push('a triggered effect');
      if (prop.auras.length) parts.push('an aura');
      if (prop.resist.length || prop.vulnerable.length || (prop.immune ?? []).length) parts.push('a resistance');
      if (prop.regeneration) parts.push('regeneration');
      if (prop.modifiers.some(m => m.predicate.kind !== 'always')) parts.push('a situational bonus');
      if (parts.length) notes.push(`${item.name}'s property (${parts.join(', ')}) — apply it by hand; the sheet has it after Keep on sheet.`);
    }
  } else if (!card) {
    notes.push(`${item.name}'s card could not be read, so any power it has is not on the bar.`);
  }
  let stowPowerIds: string[] = [];
  if (replaced) {
    const rc = cards.find(c => c.id === String(replaced!.id).split('#')[0] || c.internalId === replaced!.internalId);
    if (rc && Object.keys(rc.fields ?? {}).length) {
      const compiled = compileItem({ id: rc.id, name: rc.name, fields: rc.fields, level: rc.level ?? null, slot, category: 'item', hasBuilderRules: true }, ctx);
      const defIds = compiled.powers.map(p => p.def.id);
      stowPowerIds = hero.powerIds.filter(id => /-item-\d+-/.test(id) && defIds.some(d => id.endsWith(`-${d}`)));
    }
  }
  return {
    kind: 'wear',
    equip: {
      slot, delta,
      ...(powers.length ? { powers } : {}),
      ...(stowPowerIds.length ? { stowPowerIds } : {}),
      ...(notes.length ? { notes } : {}),
      ...(replaced ? { replaces: String(replaced.name) } : {}),
    },
  };
}
