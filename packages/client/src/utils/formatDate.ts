/**
 * Shared date formatting utilities.
 * Handles ISO strings, Date objects, Firestore timestamps, and epoch numbers.
 */

/** Format a Firestore timestamp, Date, ISO string, or epoch to a short date (e.g. "Mar 29, 2026"). */
export function formatDateShort(val: unknown): string {
  if (!val) return '\u2014';
  try {
    const d = toDate(val);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  } catch { return '\u2014'; }
}

/** Format an ISO date string to a long date (e.g. "March 29, 2026"). Handles UTC timezone offset. */
export function formatDateLong(iso: string): string {
  // Append T12:00 to avoid UTC midnight displaying as previous day in local timezone
  return new Date(iso + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' });
}

/** Format a date-like value as a relative phrase ("3h ago", "yesterday",
 *  "2 weeks ago"), falling back to the short date once it's over ~a month. */
export function formatDateRelative(val: unknown): string {
  if (!val) return '—';
  try {
    const d = toDate(val);
    const secs = Math.floor((Date.now() - d.getTime()) / 1000);
    if (secs < 60) return 'just now';
    const mins = Math.floor(secs / 60);
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    const days = Math.floor(hours / 24);
    if (days === 1) return 'yesterday';
    if (days < 7) return `${days} days ago`;
    if (days < 35) {
      const weeks = Math.round(days / 7);
      return `${weeks} week${weeks === 1 ? '' : 's'} ago`;
    }
    return formatDateShort(val);
  } catch { return '—'; }
}

/** Convert various date-like values to a Date object. */
function toDate(val: unknown): Date {
  if (val instanceof Date) return val;
  if (typeof val === 'string') return new Date(val);
  if (typeof val === 'object' && val !== null && 'toDate' in val) {
    return (val as { toDate(): Date }).toDate();
  }
  return new Date(val as number);
}
