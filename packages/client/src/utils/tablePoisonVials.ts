/**
 * 0.8.353 (B-HYB3 — "The table without the delve engine has no vials"): the campaign table's by-hand power bar gets the
 * assassin poison vials the character prepared, as the same item cards a carried potion gets (utils/itemPowerCards):
 * one counted card per poison (`consumed:poison:<item id>`), its text the item's weapon application ("You apply the
 * poison to your melee weapon … the next creature you hit … takes 6 extra poison damage, and it is dazed (save ends)").
 * Using one marks it used, as a potion is; the table applies nothing by itself (the player applies the damage and the
 * condition with the table's controls). A new day's vials come back at an extended rest (usePowerUsage).
 *
 * Read from `cachedStats.poisonUse` (the builder's stamp — a character last saved before 0.8.353 has none, and gets no
 * vials until it is saved again) and the character's top-level `preparedPoisons`.
 */
import { itemPowerBlocks, parseItemPowerBlock } from '@heroic4e/shared/combat/compileItemPower.js';
import type { CarriedItemPower } from './itemPowerCards.js';
import { preparedFromStamp, stampOf } from './poisonUseStamp.js';

export const POISON_CARD_PREFIX = 'consumed:poison:';

/** The vial cards for one character document. `fieldsOf(itemId)` reads a poison item's card fields. */
export async function tablePoisonVials(
  doc: { cachedStats?: unknown; preparedPoisons?: unknown } | null | undefined,
  fieldsOf: (itemId: string) => Promise<Record<string, string> | null>,
): Promise<CarriedItemPower[]> {
  const stamp = stampOf(doc?.cachedStats);
  if (!stamp) return [];
  const prepared = preparedFromStamp(stamp, doc);
  const out: CarriedItemPower[] = [];
  for (const v of prepared.vials) {
    let fields: Record<string, string> | null = null;
    try { fields = await fieldsOf(v.itemId); } catch { fields = null; }
    // One field holds both of the card's powers (the weapon application, then the food-and-drink use): split as the
    // sheet does, and take the weapon application.
    const blocks = fields ? itemPowerBlocks(fields) : [];
    const block = blocks.find(b => /\bapply (?:the|this) poison\b/i.test(b.text)) ?? blocks[0];
    if (!block) continue;
    const name = stamp.recipes.find(r => r.recipeId === v.recipeId)?.itemName ?? v.recipeName.replace(/\s+Recipe$/i, '');
    const { input } = parseItemPowerBlock(block.text, name, block.keyUsage);
    out.push({
      usage: 'consumable',
      actionType: (input.actionType ?? 'Minor Action').replace(/\s+Action$/i, ''),
      keywords: input.keywords,
      text: input.effectLine ?? block.text,
      cardId: `${POISON_CARD_PREFIX}${v.itemId}`,
      rowId: `poison:${v.itemId}`,
      itemName: `${name} (assassin poison)`,
      quantity: v.count,
    });
  }
  return out;
}

/** The public entry's card fields (the table reads any entry this way). */
export async function poisonItemFields(itemId: string): Promise<Record<string, string> | null> {
  const { api } = await import('../api/client.js');
  const { entry } = await api.getEntry(itemId);
  return (entry as unknown as { fields?: Record<string, string> }).fields ?? null;
}
