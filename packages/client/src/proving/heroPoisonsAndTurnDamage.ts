/**
 * 0.8.351 (B-HYB2 — OWED-1105 item 26): two readers the delve seat runs over the build's grant graph, kept out of
 * heroSetup.ts so other lanes' edits there stay import unions.
 *
 *  1. Striker tier damage — the `textstring "<conditions>:damage" condition="once per turn (<label>)"` channels the
 *     tier elements carry (Attack Finesse's +1d8/2d8/3d8 for the Executioner and the Hybrid Executioner), read by
 *     `turnDamageChannelsFrom` (shared/combat/turnDamageChannels.ts) and seated as hit triggers by buildHeroSetup.
 *  2. Assassin poisons — the recipes the build has learned (utils/assassinPoisons.ts: the Executioner's Poison Use and
 *     a hybrid's "Hybrid Poison Use N" daily-slot picks, one reader), seated as carried consumable vials of the poison
 *     item each recipe makes: the item compiler already reads "Minor Action. You apply the poison to your melee weapon …
 *     the next creature you hit … takes 6 extra poison damage, and it is dazed (save ends)."
 */
import type { EntryWithRules } from '@heroic4e/shared/interpreter/types.js';
import { turnDamageChannelsFrom, turnDamageTriggers, type TurnDamageChannel } from '@heroic4e/shared/combat/turnDamageChannels.js';
import type { TriggerDef } from '@heroic4e/shared/combat/types.js';
import type { SheetLine } from '@heroic4e/shared/combat/compileFeature.js';
import { asksForPoisonRecipe, poisonRecipePicks } from '../utils/assassinPoisons.js';
import { knownRecipes, poisonPlan, preparePoisons, savedPoisonChoice } from '../utils/poisonPreparation.js';
import { assassinPathClassNames } from './assassinPathPowers.js';
import type { FeatureSource, ItemSource } from './heroSetup.js';

interface DetailRow {
  id: string; internalId: string | null; name: string; category: string; level: number | null; fields: Record<string, string>;
}

export interface HeroPoisonSummary {
  /** Slot powers that are a recipe learned in place of a daily ("Hybrid Poison Use 5"): not a card for the bar. */
  inPlaceOfDaily: Array<{ powerId: string; slotIds: string[]; powerName: string; recipeName: string; poisonName: string }>;
  /** The vials the seat carries, by poison item name. */
  carried: Array<{ name: string; count: number }>;
  perDay: number;
  /** Recipes known but not carried today (the Executioner knows more than it prepares). */
  notCarried: string[];
  /** 0.8.353 (B-HYB3): the vials are the character's saved choice (`preparedPoisons`); false = the seat's default. */
  chosen?: boolean;
  /** 0.8.353: saved picks that could not be prepared, each with its reason. */
  refused?: string[];
  /** 0.8.353: how many recipes the build knows (a choice matters only when there are more than vials). */
  known?: number;
}

export async function heroPoisonsAndTurnDamage(input: {
  bundle: readonly EntryWithRules[];
  granted: ReadonlyArray<{ id: string }>;
  features: readonly FeatureSource[];
  payload: Record<string, unknown>;
  level: number;
  rowById: Map<string, DetailRow>;
  fetchRows: (ids: string[]) => Promise<DetailRow[]>;
  /** 0.8.353 (B-HYB3): the paragon path's prerequisite line (Attack Finesse's "assassin paragon path attack power"). */
  fetchPrereqs?: (id: string) => Promise<string | null>;
}): Promise<{ items: ItemSource[]; warnings: string[]; turnDamageChannels: TurnDamageChannel[]; poison: HeroPoisonSummary | null }> {
  const { bundle, granted, features, payload: p, rowById } = input;
  const warnings: string[] = [];
  const byId = new Map(bundle.map(e => [e.internalId, e]));

  // ── what the build holds, for a channel's `requires` ──
  const heldIds = new Set<string>([...granted.map(g => g.id), ...features.map(f => f.id)]);
  const heldNames = new Set(features.map(f => f.name.trim().toLowerCase()));
  const held = (req: string): boolean | null => {
    const r = req.trim();
    if (/^ID_/i.test(r)) return heldIds.has(r);
    const lower = r.toLowerCase();
    for (const n of heldNames) if (n === lower || n.startsWith(`${lower} (`)) return true;
    return false;
  };

  // ── 1. tier damage channels ──
  const elements = [...new Set([...granted.map(g => g.id), ...features.map(f => f.id)])]
    .map(id => byId.get(id)).filter((e): e is EntryWithRules => !!e)
    .map(e => ({ name: e.name, rules: e.rules }));
  const classNames = new Map<string, string>();
  const unresolved = new Set<string>();
  const className = (id: string): string | null => {
    const name = classNames.get(id) ?? byId.get(id)?.name ?? rowById.get(id)?.name ?? null;
    if (!name) unresolved.add(id);
    return name;
  };
  let turnDamageChannels = turnDamageChannelsFrom(elements, className, held);

  // ── 2. assassin poisons ──
  const selectedPowerIds = new Set<string>();
  const slotRows = new Map<string, { ids: string[]; name: string }>();
  for (const v of Object.values((p.selectedPowers as Record<string, unknown> | undefined) ?? {})) {
    const row = (v ?? {}) as { id?: unknown; internalId?: unknown; name?: unknown };
    const iid = typeof row.internalId === 'string' && row.internalId ? row.internalId
      : typeof row.id === 'string' && /^ID_/.test(row.id) ? row.id : null;
    if (!iid) continue;
    selectedPowerIds.add(iid);
    const r = slotRows.get(iid) ?? { ids: [], name: typeof row.name === 'string' ? row.name : iid };
    if (typeof row.id === 'string' && row.id) r.ids.push(row.id);
    r.ids.push(iid);
    slotRows.set(iid, r);
  }
  const picks = poisonRecipePicks(bundle, p.resolvedChoices as Record<string, unknown> | undefined, selectedPowerIds);

  // One extra read, only when there is something to read: the poison items' cards and any class a channel names.
  const want = [...new Set([...picks.map(k => k.itemId), ...unresolved])].filter(id => !rowById.has(id));
  if (want.length) {
    try {
      for (const row of await input.fetchRows(want)) {
        rowById.set(row.id, row);
        if (row.internalId) rowById.set(row.internalId, row);
        if (row.internalId && unresolved.has(row.internalId)) classNames.set(row.internalId, row.name);
      }
    } catch (e) {
      warnings.push(`could not read the build's poison cards (${(e as Error).message}) — prepared poisons are not on this seat`);
    }
    if (unresolved.size) { unresolved.clear(); turnDamageChannels = turnDamageChannelsFrom(elements, className, held); }
  }
  // 0.8.353 (B-HYB3): Attack Finesse (Hybrid Executioner) names "assassin paragon path attack power[s]" — the data's key
  // names the class id only, so the held path's powers join a channel when the path's prerequisite names that class.
  const pathId = typeof p.paragonPathInternalId === 'string' ? p.paragonPathInternalId : null;
  if (pathId && turnDamageChannels.some(c => c.powerClass?.length)) {
    try {
      const prereqs = await (input.fetchPrereqs ?? defaultFetchPrereqs)(pathId);
      const pathName = byId.get(pathId)?.name ?? rowById.get(pathId)?.name ?? null;
      turnDamageChannels = turnDamageChannels.map(c => {
        if (!c.powerClass?.length) return c;
        const extra = assassinPathClassNames({ channelClasses: c.powerClass, pathId, pathName, prereqs, bundle });
        return extra.length ? { ...c, powerClass: [...new Set([...c.powerClass, ...extra])] } : c;
      });
    } catch (e) {
      warnings.push(`could not read the paragon path's prerequisite (${(e as Error).message}) — its powers do not take the class's extra damage`);
    }
  }

  // 0.8.353 (B-HYB3): which poisons are prepared — the character's saved choice, else the seat's default.
  const levelOf = (recipeId: string): number | null => {
    const k = picks.find(x => x.recipeId === recipeId);
    const row = k ? rowById.get(k.itemId) : undefined;
    return row?.level ?? null;
  };
  const plan = picks.length ? poisonPlan(picks, features.filter(f => asksForPoisonRecipe(byId.get(f.id))).map(f => f.text), input.level) : null;
  const prepared = plan ? preparePoisons(picks, plan, levelOf, savedPoisonChoice(p)) : null;

  const items: ItemSource[] = [];
  let poison: HeroPoisonSummary | null = null;
  if (prepared) {
    const carried: HeroPoisonSummary['carried'] = [];
    for (const v of prepared.vials) {
      const row = rowById.get(v.itemId);
      if (!row) { warnings.push(`${v.recipeName}: no card found for the poison it makes — it is not on this seat`); continue; }
      items.push({ id: row.internalId ?? v.itemId, name: row.name, slot: null, enhancement: 0, level: row.level ?? null, category: row.category ?? 'item', quantity: v.count, fields: row.fields ?? {}, hasBuilderRules: false, assassinPoison: true });
      carried.push({ name: row.name, count: v.count });
    }
    poison = {
      inPlaceOfDaily: picks.filter(k => k.inPlaceOfDaily).map(k => ({
        powerId: k.providerId, slotIds: [...new Set(slotRows.get(k.providerId)?.ids ?? [k.providerId])],
        powerName: slotRows.get(k.providerId)?.name ?? k.providerId,
        recipeName: k.recipeName, poisonName: rowById.get(k.itemId)?.name ?? k.recipeName,
      })),
      carried, perDay: prepared.perDay, notCarried: prepared.notCarried,
      chosen: prepared.chosen, refused: prepared.refused, known: knownRecipes(picks).length,
    };
  }
  return { items, warnings, turnDamageChannels, poison };
}

/**
 * Seat the channels as hit triggers and say so on the Start: the tier element's own empty line ("no compendium text")
 * and the parent feature's "… extra damage …" sentence of the same label become automated lines naming the dice; the
 * rest of the feature's sentences keep their verdicts.
 */
export function applyTurnDamageChannels(channels: readonly TurnDamageChannel[], triggers: TriggerDef[], lines: SheetLine[]): void {
  if (!channels.length) return;
  triggers.push(...turnDamageTriggers(channels));
  const labels = new Map<string, TurnDamageChannel>();
  for (const c of channels) if (!labels.has(c.label.toLowerCase())) labels.set(c.label.toLowerCase(), c);
  const tierSources = new Set(channels.map(c => c.sourceName.toLowerCase()));
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    const src = l.source.toLowerCase();
    const label = [...labels.keys()].find(k => src === k || src.startsWith(`${k} (`));
    if (!label) continue;
    const c = labels.get(label)!;
    const note = `${c.label}: ${c.dice} extra damage once per turn on a hit with the weapons and attacks its data names — offered on the hit (use it now or save it for a later hit this turn)`;
    if (tierSources.has(src)) {
      lines[i] = { ...l, text: `${l.source}: +${c.dice} once per turn`, verdict: 'automated', via: 'builder', note };
      delete lines[i].family; delete lines[i].rule;
    } else if (/\bextra damage\b/i.test(l.text) && /\bonce per turn\b/i.test(l.text) && l.verdict !== 'automated') {
      lines[i] = { ...l, verdict: 'automated', via: 'builder', note };
      delete lines[i].family; delete lines[i].rule;
    }
  }
}

type AnyEffect = { kind: string; applyTo?: string; riders?: unknown[] };
const effectsOf = (def: { effect?: unknown[]; hit?: unknown[]; miss?: unknown[] }): AnyEffect[] =>
  [...(def.effect ?? []), ...(def.hit ?? []), ...(def.miss ?? [])] as AnyEffect[];

/** A consumable item power whose only effect is spending itself — nothing applied, no attack, no rider. */
export function isInertConsumableBlock(def: { usage?: { kind?: string }; attack?: unknown; effect?: unknown[]; hit?: unknown[]; miss?: unknown[] }): boolean {
  if (def.usage?.kind !== 'consumable' || def.attack) return false;
  const fx = effectsOf(def);
  return fx.length > 0 && fx.every(e => e.kind === 'consume' && !e.applyTo && !(e.riders?.length));
}

/** A consumable applied to a weapon whose effects ride the next hit (Bloodroot Poison, Kinetic Oil). */
export function isWeaponCoating(def: { effect?: unknown[]; hit?: unknown[]; miss?: unknown[] }): boolean {
  return effectsOf(def).some(e => e.kind === 'consume' && e.applyTo === 'weapon' && !!e.riders?.length);
}

/** The Start's word on the prepared poisons: what the belt carries, whose choice it is, and the recipes known but not
 *  carried. */
export function applyPoisonLines(poison: HeroPoisonSummary | null, lines: SheetLine[]): void {
  if (!poison || !poison.carried.length) return;
  const list = poison.carried.map(c => `${c.count > 1 ? `${c.count} × ` : ''}${c.name}`).join(', ');
  const whose = poison.chosen ? 'the poisons you prepared' : (poison.known ?? 0) > poison.perDay ? 'no choice saved, so the seat picked' : 'every recipe you know';
  lines.push({ source: 'Poison Use', kind: 'classFeature', text: `Prepared poisons on the belt: ${list} (${whose})`, verdict: 'automated', via: 'builder',
    note: `${poison.perDay} vial${poison.perDay === 1 ? '' : 's'} a day — apply one to your weapon as a minor action; its effect rides your next hit with that weapon this encounter. Only you can use them, and an item carries one assassin poison at a time (the delve refuses a second).` });
  for (const r of poison.refused ?? []) {
    lines.push({ source: 'Poison Use', kind: 'classFeature', text: `Prepared poison not carried: ${r}`, verdict: 'noted', via: 'grammar', family: 'consumable', note: r });
  }
  if (poison.notCarried.length) {
    const note = poison.chosen
      ? `Recipes known but not prepared today: ${poison.notCarried.join(', ')}`
      : `Recipes known but not on the belt today: ${poison.notCarried.join(', ')} — choose which poisons you prepare on your character sheet (Poisons prepared) or in the delve lobby; until then the seat carries ${poison.perDay} by default`;
    lines.push({ source: 'Poison Use', kind: 'classFeature', text: note, verdict: poison.chosen ? 'automated' : 'noted', via: poison.chosen ? 'builder' : 'grammar', ...(poison.chosen ? {} : { family: 'consumable' }), note } as SheetLine);
  }
}

/** The paragon path's prerequisite line from the public entry (`/api/entries/<id>` carries `prereqs`). */
export async function defaultFetchPrereqs(id: string): Promise<string | null> {
  const { api } = await import('../api/client.js');
  const { entry } = await api.getEntry(id);
  const e = entry as unknown as { prereqs?: string | null; printPrereqs?: string | null };
  return e.prereqs ?? e.printPrereqs ?? null;
}
