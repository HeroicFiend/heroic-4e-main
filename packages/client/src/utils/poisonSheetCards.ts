/**
 * 0.8.351 (B-HYB2 — RFacxYZDQIPg6sgB6tak: "a Hybrid Poison Use pick sits on the sheet as an empty daily"): the
 * daily slot a hybrid executioner filled with a poison recipe shows as the poison it makes — the card's own text says
 * "This power grants access to the Level 5 Poison Use class feature … It has no other effect. Consider hiding it on
 * your character sheet", and its fields were "No Action / Personal" with nothing else. The recipe pick comes from
 * utils/assassinPoisons.ts (the reader the delve seat uses too); the poison's card is the item's own "Power
 * (Consumable ✦ Poison)" block, parsed by the same shared reader as every item power on the sheet.
 */
import { itemPowerBlocks, parseItemPowerBlock } from '@heroic4e/shared/combat/compileItemPower.js';
import type { PoisonRecipePick } from './assassinPoisons.js';

export interface PoisonDailyBase {
  id: string; internalId?: string | null; name: string; level: number | null; className: string | null; slotLevel?: number | null;
}

export interface PoisonDailyCard extends PoisonDailyBase {
  usage: string; type: string; attackType: string | null; keywords: string[]; displayText: string;
  fields: Record<string, string>; itemName: string; powerClass?: string | null;
}

/** The card for `base` (the "Hybrid Poison Use N" pick) — null until the poison item's card has been read. */
export function poisonDailyCard(
  base: PoisonDailyBase, pick: PoisonRecipePick, itemName: string | null | undefined, itemFields: Record<string, string> | null | undefined,
): PoisonDailyCard | null {
  if (!itemFields || !Object.keys(itemFields).length) return null;
  const blocks = itemPowerBlocks(itemFields);
  if (!blocks.length) return null;
  // The weapon application is the combat one ("You apply the poison to your melee weapon …"); a food or drink use is
  // the out-of-combat one.
  const block = blocks.find(b => /\bapply (?:the|this) poison\b/i.test(b.text)) ?? blocks[0];
  const poisonName = itemName?.trim() || pick.recipeName.replace(/\s+Recipe$/i, '');
  const { input } = parseItemPowerBlock(block.text, poisonName, block.keyUsage);
  const fields: Record<string, string> = {
    'Power Usage': 'Daily',
    'Action Type': input.actionType ?? 'Minor Action',
  };
  if (input.keywords.length) fields['Keywords'] = input.keywords.join(', ');
  if (input.rangeLine) fields['Attack Type'] = input.rangeLine;
  if (input.target) fields['Target'] = input.target;
  if (input.attackLine) fields['Attack'] = input.attackLine;
  if (input.hitLine) fields['Hit'] = input.hitLine;
  if (input.effectLine) fields['Effect'] = input.effectLine;
  fields['Special'] = `Poison Use (Hybrid): you learned the ${pick.recipeName.replace(/\s+Recipe$/i, '')} recipe in place of this daily attack power, `
    + 'and you can prepare one vial of it per day. The vial is spent when you apply it.';
  return {
    ...base,
    name: `${base.name}: ${poisonName}`,
    usage: 'Daily',
    type: 'Utility',
    attackType: input.rangeLine ?? null,
    keywords: input.keywords,
    displayText: `Poison recipe in place of a daily · ${input.actionType ?? 'Minor Action'}`,
    fields,
    itemName: poisonName,
  };
}

/**
 * 0.8.353 (B-HYB3 — "An executioner's own recipes do not show as cards on the sheet"): one card per recipe the
 * Executioner's own Poison Use learned, read off the poison item's weapon-application block like the hybrid's card. A
 * daily-refreshed card (the vials are prepared at an extended rest); which recipes are prepared today is the sheet's
 * Poisons prepared panel.
 */
export function poisonRecipeCard(pick: PoisonRecipePick, itemName: string | null | undefined, itemFields: Record<string, string> | null | undefined): PoisonDailyCard | null {
  const base: PoisonDailyBase = { id: `poison-recipe:${pick.recipeId}`, internalId: null, name: pick.recipeName, level: null, className: null };
  const card = poisonDailyCard(base, pick, itemName, itemFields);
  if (!card) return null;
  const poisonName = card.itemName;
  return {
    ...card,
    name: poisonName,
    displayText: `Assassin poison (Poison Use) · ${card.fields['Action Type'] ?? 'Minor Action'}`,
    fields: {
      ...card.fields,
      Special: `Poison Use: you know the ${poisonName} recipe. At an extended rest you prepare your vials (choose them under Poisons prepared); `
        + 'a vial is spent when you apply it and expires at your next extended rest. Only you can use your assassin poisons, '
        + 'and an item can benefit from only one assassin poison at a time.',
    },
  };
}
