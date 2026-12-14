/**
 * 0.8.353 (B-RULES4 item 5; owed from B-RULES3 item 2): ONE ranking of wielded implements with no star, for the sheet's
 * power math (composables/usePowerMath implItem) and the resolver the table and the delve seat read
 * (composables/usePowerUsage selectHeldImplement). 0 = a superior implement (its properties are why it was bought), 1 =
 * any other non-mundane implement (a magic rod, a magic staff, a weapliment), 2 = a mundane PHB gear implement (Wand
 * Implement, Holy Symbol, Ki Focus… — RC "Implements": no enhancement, nothing to add). Callers break ties by slot.
 */
import { mundaneImplementType } from './implementCapable.js';

const SUPERIOR_PROPS = /accurate|deadly|energized|unerring|undeniable|unstoppable|empowered crit/i;

export function implementTiebreak(e: { internalId?: unknown; weaponProperties?: unknown; magicItemType?: unknown; name?: unknown }): number {
  const internalId = typeof e.internalId === 'string' ? e.internalId : '';
  if (internalId.includes('SUPERIOR_IMPLEMENT') || SUPERIOR_PROPS.test(typeof e.weaponProperties === 'string' ? e.weaponProperties : '')) return 0;
  const mundane = mundaneImplementType({
    internalId,
    name: typeof e.name === 'string' ? e.name : '',
    magicItemType: typeof e.magicItemType === 'string' ? e.magicItemType : '',
  });
  return mundane ? 2 : 1;
}
