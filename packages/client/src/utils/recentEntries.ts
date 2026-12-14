/**
 * Recently-viewed compendium entries — table-time lookups are the mobile
 * compendium's whole job, and mid-session you look the same things up
 * repeatedly (persona-audit sprint). localStorage, newest first, max 8.
 */

export interface RecentEntry {
  id: string;
  name: string;
  category: string | null;
}

const KEY = 'h4e-recent-entries';
const MAX = 8;

export function getRecentEntries(): RecentEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return [];
    const list = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(e => e && e.id && e.name).slice(0, MAX) : [];
  } catch { return []; }
}

export function pushRecentEntry(entry: RecentEntry): void {
  try {
    const list = getRecentEntries().filter(e => e.id !== entry.id);
    list.unshift(entry);
    localStorage.setItem(KEY, JSON.stringify(list.slice(0, MAX)));
  } catch { /* private mode — fine */ }
}
