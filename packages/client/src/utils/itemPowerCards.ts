/**
 * 0.8.344 (tracker mdZNdqj2NjsJTxJgqZjG — "Potions don't seem to work"): a carried item's limited-use
 * power on the play-session powers bar. A delve puts item powers and consumables on its own bar (the engine's), but a
 * campaign's table listed only the character's picked and granted powers, so a Potion of Vigor (official, or a
 * homebrew copy with its own price) had no card to use at the table, and the Gear tab offered nothing either.
 *
 * Each carried item whose printed power is a consumable, daily or encounter power gets one card, read off the item's
 * own power line ("Power (Consumable): Minor Action. Drink this potion and spend a healing surge. …"). Using it marks
 * it used for the session, like a used daily power; a stack of potions counts down one at a time, and a potion that
 * was drunk stays drunk through rests (it is gone; the character's inventory itself is not changed — remove it there
 * when you are done with it). At-will item properties get no card: nothing to track.
 */
import type { VttPower } from '../composables/usePowerUsage.js';
import { baseEntryId } from './entryId.js';

/** One carried item's power, as the bar needs it. */
export interface CarriedItemPower {
  /** The card's id: `consumed:<row id>` for a consumable (counted), `item:<row id>:<n>` otherwise. */
  cardId: string;
  /** The inventory row it belongs to (the Gear tab's row). */
  rowId: string;
  itemName: string;
  usage: 'consumable' | 'daily' | 'encounter';
  /** "Minor", "Standard", "Free", "Immediate Interrupt" … — null when the line names no action. */
  actionType: string | null;
  /** The printed words in the power's parentheses after the usage word ("Healing"). */
  keywords: string[];
  /** What the power does, the action sentence removed. */
  text: string;
  /** How many the row carries (consumables count down from it). */
  quantity: number;
}

const POWER_KEY = /(^|\s)Power($|\s|\()/;
const HEAD_RE = /^\s*(?:[A-Za-z]+\s+)?Power\s*\(([^)]*)\)\s*:?\s*/;
const ACTION_RE = /^\s*(Standard|Move|Minor|Free|No|Opportunity)\s+Action\b\.?\s*|^\s*Immediate\s+(Interrupt|Reaction)\b\.?\s*/i;

function usageOf(words: string): CarriedItemPower['usage'] | null {
  if (/consumable/i.test(words)) return 'consumable';
  if (/daily/i.test(words)) return 'daily';
  if (/encounter/i.test(words)) return 'encounter';
  return null;
}

/** The limited-use powers printed on one item's fields, in field order. */
export function printedItemPowers(fields: Record<string, string> | null | undefined): Array<Omit<CarriedItemPower, 'cardId' | 'rowId' | 'itemName' | 'quantity'>> {
  const out: Array<Omit<CarriedItemPower, 'cardId' | 'rowId' | 'itemName' | 'quantity'>> = [];
  for (const [key, raw] of Object.entries(fields ?? {})) {
    if (!POWER_KEY.test(key) || typeof raw !== 'string' || !raw.trim()) continue;
    // The usage words sit in the key ("Power (Daily ✦ Healing)") or at the head of the text ("Power (Consumable): …").
    let body = raw.trim();
    let words = /\(([^)]*)\)/.exec(key)?.[1] ?? '';
    const head = HEAD_RE.exec(body);
    if (head) { words = `${words} ${head[1]}`; body = body.slice(head[0].length); }
    const usage = usageOf(words);
    if (!usage) continue;
    let actionType: string | null = null;
    const action = ACTION_RE.exec(body);
    if (action) {
      actionType = action[1] ? action[1][0].toUpperCase() + action[1].slice(1).toLowerCase() : `Immediate ${action[2][0].toUpperCase()}${action[2].slice(1).toLowerCase()}`;
      body = body.slice(action[0].length);
    }
    const keywords = words.split(/[✦•,]/).map(w => w.trim())
      .filter(w => w && !/^(consumable|daily|encounter|at-will)$/i.test(w));
    out.push({ usage, actionType, keywords: [...new Set(keywords)], text: body.trim() });
  }
  return out;
}

/** Inventory rows that can carry a printed power: magic items, homebrew entries, and rows with an enchantment. */
export function itemRowsWithPowers(build: unknown): Array<Record<string, unknown>> {
  const rows = (build as { selectedEquipment?: unknown } | null)?.selectedEquipment;
  if (!Array.isArray(rows)) return [];
  return (rows as Array<Record<string, unknown>>).filter(r => {
    if (typeof r.id !== 'string' || !r.id || typeof r.name !== 'string') return false;
    const id = String(r.internalId ?? r.id);
    return !!r.magicItemType || id.startsWith('homebrew:') || !!(r.enchantment as { id?: string } | undefined)?.id;
  });
}

/**
 * 0.8.351 (lane O-ITEMS — lIaMPYTEGukkq3SOTukQ, Bracers of Archery: its daily's "used" state). The campaign table marks an
 * item power used under `item:<row id>:<n>` (`carriedItemPowers`, the power read off the enchantment's card when it prints
 * one, else the item's own) and keeps it in the character's live doc (`powersUsed`), which a reload reads back; the
 * sheet's session cards had marked the same daily under `item:<row id>#<card id>#<n>`, so a daily used at the table read
 * as unused on the sheet (and the other way round). The sheet now marks the card the table reads under the table's key.
 * `tableCardId` = the card id the table reads for the row (`tableCardFor`); any other card keeps the sheet's own key.
 */
export function itemPowerUseKey(rowId: string, cardId: string, index: number, tableCardId: string | null): string {
  return tableCardId === cardId ? `item:${rowId}:${index}` : `item:${rowId}#${cardId}#${index}`;
}

/** The card the table reads a row's powers from: the enchantment's when it prints a power, else the item's own. */
export function tableCardFor(cards: ReadonlyArray<{ cardId: string; enchantment: boolean; hasPowers: boolean }>): string | null {
  return cards.find(c => c.enchantment && c.hasPowers)?.cardId ?? cards.find(c => !c.enchantment && c.hasPowers)?.cardId ?? null;
}

/** The ids to read a row's fields by: its own entry, then its enchantment's (where a composite item keeps its power). */
export function itemRowFieldIds(row: Record<string, unknown>): string[] {
  const own = typeof row.internalId === 'string' && row.internalId ? row.internalId : baseEntryId(row.id as string);
  const ench = (row.enchantment as { id?: string; internalId?: string } | undefined);
  const enchId = ench?.internalId || ench?.id;
  return [enchId, own].filter((x): x is string => typeof x === 'string' && !!x);
}

/** Every carried item's limited-use power, given each row's fields (looked up by the ids itemRowFieldIds names). */
export function carriedItemPowers(build: unknown, fieldsById: ReadonlyMap<string, Record<string, string>>): CarriedItemPower[] {
  const out: CarriedItemPower[] = [];
  for (const row of itemRowsWithPowers(build)) {
    const rowId = row.id as string;
    let powers: ReturnType<typeof printedItemPowers> = [];
    for (const id of itemRowFieldIds(row)) {
      powers = printedItemPowers(fieldsById.get(id));
      if (powers.length) break;
    }
    const quantity = Math.max(1, Math.floor(Number(row.quantity ?? 1)) || 1);
    powers.forEach((p, i) => out.push({
      ...p,
      cardId: p.usage === 'consumable' ? `consumed:${rowId}${i ? `:${i}` : ''}` : `item:${rowId}:${i}`,
      rowId,
      itemName: row.name as string,
      quantity,
    }));
  }
  return out;
}

/** The bar card for one carried item power. `left` is how many of a consumable stack remain (null: not counted). */
export function itemPowerVttCard(p: CarriedItemPower, left: number | null = null): VttPower {
  const usageRaw = p.usage === 'consumable' ? 'Consumable' : p.usage === 'daily' ? 'Daily' : 'Encounter';
  const count = p.usage === 'consumable' && p.quantity > 1 ? ` — ${left ?? p.quantity} of ${p.quantity} left` : '';
  return {
    id: p.cardId,
    name: `${p.itemName}${count}`,
    // A consumable sits with the daily cards: used once, it stays used.
    usage: p.usage === 'encounter' ? 'encounter' : 'daily',
    usageRaw,
    type: 'Item',
    level: null,
    actionType: p.actionType,
    attackType: null,
    keywords: p.keywords,
    className: null,
    displayText: `Item power (${usageRaw})`,
    target: null,
    attackLine: null,
    hitLine: null,
    missLine: null,
    effectLine: p.text || null,
    triggerLine: null,
    specialLine: null,
    flavor: null,
    computedAttackBonus: null,
    computedAttackExpression: null,
    computedDamageExpression: null,
    targetDefense: null,
    itemRowId: p.rowId,
    itemQuantity: p.usage === 'consumable' ? p.quantity : undefined,
  };
}

/** Read the fields of every row that can carry a power: homebrew from the save's own snapshot first (a private pack
 *  another player cannot read), else the entry itself. Never throws; a row whose card does not load gets no card. */
export async function fetchCarriedItemFields(build: unknown): Promise<Map<string, Record<string, string>>> {
  const map = new Map<string, Record<string, string>>();
  const ids = [...new Set(itemRowsWithPowers(build).flatMap(itemRowFieldIds))];
  if (ids.length === 0) return map;
  const snapshot = ((build as { homebrewSnapshot?: { entries?: unknown[] } } | null)?.homebrewSnapshot?.entries ?? []) as Array<{ internalId?: string; specifics?: Record<string, string> }>;
  const { api } = await import('../api/client.js');
  await Promise.all(ids.map(async (id) => {
    const snap = id.startsWith('homebrew:') ? snapshot.find(e => e?.internalId === id)?.specifics : undefined;
    if (snap && Object.keys(snap).length) { map.set(id, snap); return; }
    try {
      const { entry } = await api.getEntry(id);
      const fields = (entry as unknown as { fields?: Record<string, string> }).fields;
      if (fields && Object.keys(fields).length) map.set(id, fields);
    } catch { /* this row stays without a card */ }
  }));
  return map;
}
