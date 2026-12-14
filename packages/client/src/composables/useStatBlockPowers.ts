/**
 * The character's powers as the print pages read them — one `StatBlockPower` per sheet power: the sheet's own
 * card (computed numbers, riders), the usage word the compendium gives it, and whether it is a basic attack.
 * The MM3 stat block (0.8.312) built this inline; the custom print sheet (0.8.317) prints the same powers, so
 * both read it from here and cannot drift apart.
 */
import { computed, type Ref } from 'vue';
import type { useSheetData } from './useSheetData.js';
import type { useSheetPowerCards } from './useSheetPowerCards.js';
import type { StatBlockPower } from '../utils/mm3Block.js';

export function usageOf(p: { usage: string | null; type: string | null }): StatBlockPower['usage'] {
  if ((p.type ?? '').toLowerCase() === 'utility') return 'utility';
  const u = (p.usage ?? '').toLowerCase();
  if (u.startsWith('at-will') || u.startsWith('at will')) return 'at-will';
  if (u.startsWith('encounter')) return 'encounter';
  if (u.startsWith('daily')) return 'daily';
  return 'other';
}

export function useStatBlockPowers(
  sheet: ReturnType<typeof useSheetData>,
  cards: ReturnType<typeof useSheetPowerCards>,
  ready: Ref<boolean>,
) {
  // 0.8.312: the book circles the basic attacks — the sheet's Melee/Ranged Basic Attack cards, and any
  // card the compendium says can be used as one (Eldritch Bolt, Magic Missile).
  const basicOf = (p: { id: string; name: string }): StatBlockPower['basic'] => {
    if (/^melee basic attack$/i.test(p.name)) return 'melee';
    if (/^ranged basic attack$/i.test(p.name)) return 'ranged';
    const b = (cards.powerDetailMap.value.get(p.id)?.basicAttack ?? '').toLowerCase();
    return b.startsWith('melee') ? 'melee' : b.startsWith('ranged') ? 'ranged' : null;
  };
  // The sheet's power rows carry no usage of their own (the pick slot knows it, the row does not); the compendium
  // detail does. The book prints "✦ Daily" on the line, so the card gets the detail's word when it has none.
  return computed((): StatBlockPower[] => (ready.value
    ? sheet.powers.value.map(p => {
      const card = cards.buildPowerCard(p);
      const detail = cards.powerDetailMap.value.get(p.id);
      const usage = card.usage ?? detail?.powerUsage ?? p.usage ?? null;
      return { card: { ...card, usage }, usage: usageOf({ usage, type: p.type ?? detail?.fields?.['Power Type'] ?? null }), basic: basicOf(p) };
    })
    : []));
}
