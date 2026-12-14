import { useBuilderV3Store } from '../stores/builder-v3.js';
import { versatileForcedTwoHanded } from '@heroic4e/shared/rules/smallWielder.js';
import { implementProficiencyTypes } from '../utils/weaplimentRules.js';
import {
  inferEquipmentSlot,
  IMPLEMENT_TYPES,
  SLOT_LABELS,
  displaySlotLabel,
  type SlotInferInput,
} from './equipmentSlot.js';

// Re-export so existing imports of these constants from useEquipmentSlots
// keep working. Single source of truth lives in equipmentSlot.ts now.
export { IMPLEMENT_TYPES, SLOT_LABELS };

// ── Composable ───────────────────────────────────────────────

export function useEquipmentSlots() {
  const store = useBuilderV3Store();

  /** Determine which equipment slot an item should go into. Delegates to
   *  the shared inferEquipmentSlot helper. */
  function inferSlot(item: SlotInferInput): string | undefined {
    return inferEquipmentSlot(item);
  }

  /** Check if an equipment slot is already occupied. */
  function isSlotOccupied(slot: string): boolean {
    return store.selectedEquipmentList.some(e => e.equippedSlot === slot);
  }

  /** Check if an item is currently in the equipment list. */
  function isSelected(item: { id: string }): boolean {
    return store.selectedEquipmentList.some(e => e.id === item.id);
  }

  /** Count how many copies of an item are in the equipment list. */
  function ownedCount(item: { id: string }): number {
    return store.selectedEquipmentList.filter(e => e.id === item.id).length;
  }

  /** Get the display label for an equipment slot. */
  function slotLabel(slot: string | undefined): string {
    return displaySlotLabel(slot);
  }

  /** Remove an item from the equipment list. Stacked consumables decrement
   *  by one; the row disappears when the last copy goes. */
  function removeItem(item: { id: string }): void {
    const existing = store.selectedEquipmentList.find(e => e.id === item.id);
    if (existing && (existing.quantity ?? 1) > 1) {
      store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
        e.id === item.id ? { ...e, quantity: (e.quantity ?? 1) - 1 } : e));
      return;
    }
    store.setSelectedEquipment(store.selectedEquipmentList.filter(e => e.id !== item.id));
  }

  /**
   * Swap an item between its primary slot and the alternate slot.
   * (e.g., Dantrag's Bracers: Arms <-> Feet from _AlternateSlot modify rule.)
   */
  function swapAlternateSlot(item: any): void {
    const alt = item.alternateSlot;
    if (!alt) return;
    const altSlotLower = alt.toLowerCase();
    const currentSlot = (item.equippedSlot || '').toLowerCase();
    const newSlot = currentSlot === altSlotLower ? inferSlot(item as any) : altSlotLower;
    if (!newSlot) return;
    // Check if target slot is occupied by another item
    const conflict = store.selectedEquipmentList.find(
      e => e.id !== item.id && e.equippedSlot === newSlot,
    );
    if (conflict) {
      store.setSelectedEquipment(store.selectedEquipmentList.map(e => {
        if (e.id === item.id) return { ...e, equippedSlot: newSlot };
        if (e.id === conflict.id) return { ...e, equippedSlot: undefined };
        return e;
      }));
    } else {
      store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
        e.id === item.id ? { ...e, equippedSlot: newSlot } : e,
      ));
    }
  }

  /**
   * Check if a stored item can be used as both weapon and implement.
   * Matches ALL weapon groups against the character's implement proficiencies
   * (e.g., Quarterstaff has weaponGroup "Staff" and Wizard has "Implement Proficiency (Staff)").
   */
  function canBeWeaponOrImplement(item: any): boolean {
    if (item.equippedSlot !== 'mainHand' && item.equippedSlot !== 'implement') return false;
    // 0.8.339 (Discord — "Hellfire Staff +1 can't be wielded as a quarterstaff"): a magic STAFF is a quarterstaff
    // too (PHB p.242: a staff implement can be wielded as a quarterstaff; the Character Builder seats it in the main
    // hand). The sheet already swings a staff in the main hand as a quarterstaff (usePowerMath `standInStats`), so the
    // switch only has to be offered: the row had no weapon group and never showed it.
    if (!item.weaponGroup) return isStaffImplement(item);
    const groups = item.weaponGroup.toLowerCase().split(',').map((g: string) => g.trim());
    // The same reading the Implement browser uses: the printed grant's plural
    // ("Ki Focuses") beside the singular the row's Group carries ("Ki Focus").
    const types = implementProficiencyTypes(store.proficiencies);
    return groups.some((g: string) => types.has(g));
  }

  /** 0.8.339: a Staff implement (its group, its magic item type or its name says so) with no weapon stats of its own. */
  function isStaffImplement(item: any): boolean {
    const words = [item.implementGroup, item.magicItemType, item.implementEquiv].filter((x): x is string => typeof x === 'string').map(x => x.toLowerCase());
    if (words.some(w => /\bstaff\b/.test(w))) return true;
    return !words.length && /\bstaff\b/i.test(String(item.name ?? '')) && !item.weaponCategory;
  }

  /** Toggle an item between weapon and implement mode. */
  function toggleEquipmentMode(item: any): void {
    const currentMode = item.equipmentMode || 'weapon';
    const newMode = currentMode === 'weapon' ? 'implement' : 'weapon';
    const newSlot = newMode === 'implement' ? 'implement' : 'mainHand';
    store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
      e.id === item.id ? { ...e, equipmentMode: newMode, equippedSlot: newSlot } : e,
    ));
  }

  /** Check if a stored item is a versatile weapon (1H/2H toggleable). A
   *  Small wielder has no toggle: the grip is two-handed by rule (PH p.215). */
  function isVersatileWeapon(item: any): boolean {
    if (!item.weaponProperties) return false;
    if (item.equippedSlot !== 'mainHand') return false;
    if (versatileForcedTwoHanded(store.size, item)) return false;
    return item.weaponProperties.toLowerCase().includes('versatile');
  }

  /** Toggle a versatile weapon between 1H and 2H mode. */
  function toggleVersatileMode(item: any): void {
    const currentMode = item.versatileMode || '1h';
    const newMode: '1h' | '2h' = currentMode === '1h' ? '2h' : '1h';
    let updated = store.selectedEquipmentList.map(e =>
      e.id === item.id ? { ...e, versatileMode: newMode } : e,
    );
    if (newMode === '2h') {
      // A two-handed grip needs both hands, but the displaced off-hand and
      // shield UNEQUIP into owned inventory — the old filter() DELETED them
      // outright, gold and enchants included (tracker RXja88CR).
      // Same owned-but-unslotted shape swapAlternateSlot uses on conflict.
      updated = updated.map(e =>
        (e.equippedSlot === 'offHand' || e.equippedSlot === 'shield')
          ? { ...e, equippedSlot: undefined }
          : e,
      );
    }
    store.setSelectedEquipment(updated);
  }

  return {
    inferSlot,
    isSlotOccupied,
    isSelected,
    ownedCount,
    slotLabel,
    removeItem,
    swapAlternateSlot,
    canBeWeaponOrImplement,
    toggleEquipmentMode,
    isVersatileWeapon,
    toggleVersatileMode,
    IMPLEMENT_TYPES,
    SLOT_LABELS,
  };
}
