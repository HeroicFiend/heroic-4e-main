/**
 * The power groups' open/closed state on the Digital, Dense and Classic sheets. Every group starts open except
 * "Basic Actions" (mKZD36FJ), which starts closed until the player opens it — and then stays open on every
 * sheet view (preferences.basicActionsOpen). Other groups' state lasts the visit, as before.
 */
import { reactive } from 'vue';
import { usePreferencesStore } from '../stores/preferences.js';
import { BASIC_ACTIONS_GROUP } from '../utils/basicActions.js';

export function useSheetGroupCollapse() {
  const prefs = usePreferencesStore();
  const collapsedGroups = reactive(new Set<string>(prefs.basicActionsOpen ? [] : [BASIC_ACTIONS_GROUP]));
  function toggleGroup(group: string) {
    if (collapsedGroups.has(group)) collapsedGroups.delete(group);
    else collapsedGroups.add(group);
    if (group === BASIC_ACTIONS_GROUP) prefs.basicActionsOpen = !collapsedGroups.has(group);
  }
  return { collapsedGroups, toggleGroup };
}
