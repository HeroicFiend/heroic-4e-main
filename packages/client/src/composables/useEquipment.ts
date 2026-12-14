import { useBuilderV3Store } from '../stores/builder-v3.js';

export function useEquipment() {
  const store = useBuilderV3Store();

  function equipSlot(itemId: string, slot: string) {
    const items = store.selectedEquipmentList.map(e => ({
      ...e,
      equippedSlot: e.id === itemId ? slot : (e.equippedSlot === slot ? undefined : e.equippedSlot),
    }));
    store.setSelectedEquipment(items);
  }

  function unequipSlot(slot: string) {
    const items = store.selectedEquipmentList.map(e => ({
      ...e,
      equippedSlot: e.equippedSlot === slot ? undefined : e.equippedSlot,
    }));
    store.setSelectedEquipment(items);
  }

  /** Drop one of an item from the character entirely ("how do you get rid
   *  of gear?" — BCOKgIDv: outside the builder there was no
   *  exit, and a slot-stuck item from an old picker bug was unremovable).
   *  Stacks decrement; the last copy deletes the record, clearing any slot
   *  it occupied. */
  function removeItem(itemId: string) {
    const items = store.selectedEquipmentList
      .map(e => e.id === itemId ? { ...e, quantity: (e.quantity ?? 1) - 1 } : e)
      .filter(e => e.id !== itemId || (e.quantity ?? 0) > 0);
    store.setSelectedEquipment(items);
  }

  return { equipSlot, unequipSlot, removeItem };
}
