/**
 * Shared entry detail modal state with back-navigation history.
 * Used by all sheet layouts (Responsive, Dense, Classic) so the
 * click-to-modal behaviour is consistent across every sheet mode.
 */

import { ref, computed } from 'vue';

export function useEntryModal() {
  const entryStack = ref<{ id: string; name: string }[]>([]);
  const currentEntry = computed(() => entryStack.value[entryStack.value.length - 1] ?? null);

  function openEntry(id: string | undefined, name = '') {
    if (!id) return;
    entryStack.value = [{ id, name }];
  }

  function onModalNavigate(id: string) {
    entryStack.value = [...entryStack.value, { id, name: '' }];
  }

  function onModalBack() {
    entryStack.value = entryStack.value.slice(0, -1);
  }

  function closeModal() {
    entryStack.value = [];
  }

  return { entryStack, currentEntry, openEntry, onModalNavigate, onModalBack, closeModal };
}
