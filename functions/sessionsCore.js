/**
 * 0.8.351 (F-SCHED): which notice a change to campaigns/{c}/sessions/{s} sends the campaign's players.
 * Pure (unit-tested in tests/unit/campaign-sessions-1105.test.ts and campaign-sessions-1106.test.ts); functions/sessions.js
 * is the trigger.
 *
 *  - a new session with times and none confirmed -> 'vote'      ("vote on a time")
 *  - a new session already confirmed, or a time confirmed later -> 'confirmed'
 *  - the times changed (optionsVersion went up) -> 'times-changed'
 *  - title / note edits, un-confirming, deletes, a new session with no times -> nothing
 *
 * 0.8.353 (F-SCHED2): the reset is per time (an edited time is a new option id), so 'times-changed' names the NEW times
 * and says the votes on the other times still count; and every notice carries its times — in the recipient's own time
 * zone when the function knows it (the zone their browser stamped on a vote of theirs), else as the UTC instant
 * ("2026-11-09 00:00 UTC"). A pre-0.8.351 value with no zone is printed as written, "(time zone not recorded)".
 */

const trunc = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

const ZONE_SUFFIX = /(?:[zZ]|[+-]\d{2}:?\d{2})$/;

/** Does the stored time name its zone (an instant)? */
export function hasZone(at) {
  return typeof at === 'string' && ZONE_SUFFIX.test(at.trim());
}

/**
 * One stored time for a notice: in `timeZone` (an IANA name) with the zone named, else the UTC instant; a bare
 * wall-clock value as written.
 */
export function formatInstant(at, timeZone) {
  if (typeof at !== 'string' || !at) return '';
  if (!hasZone(at)) return `${at.replace('T', ' ').slice(0, 16)} (time zone not recorded)`;
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return at;
  if (timeZone) {
    try {
      return new Date(ms).toLocaleString('en-US', {
        weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
        timeZone, timeZoneName: 'short',
      });
    } catch { /* an unknown zone: the instant below */ }
  }
  return `${new Date(ms).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** @returns {'vote'|'confirmed'|'times-changed'|null} */
export function planSessionNotice(before, after) {
  if (!after) return null;
  const optionCount = Object.keys(after.options ?? {}).length;
  if (!before) {
    if (after.chosenOptionId) return 'confirmed';
    return optionCount > 0 ? 'vote' : null;
  }
  if ((after.optionsVersion ?? 1) > (before.optionsVersion ?? 1)) return optionCount > 0 ? 'times-changed' : null;
  if (after.chosenOptionId && after.chosenOptionId !== before.chosenOptionId) return 'confirmed';
  return null;
}

const byTime = (a, b) => (Date.parse(a) || 0) - (Date.parse(b) || 0);

/**
 * The times a notice names. 'vote': every proposed time. 'confirmed': the confirmed time. 'times-changed': the times
 * that are new since the last version (a new option id, or — a 0.8.351 client — an id whose time moved) and how many
 * were removed.
 * @returns {{ times: string[], removed: number }}
 */
export function sessionNoticeTimes(kind, before, after) {
  const a = after?.options ?? {};
  const b = before?.options ?? {};
  if (kind === 'vote') return { times: Object.values(a).map((o) => o?.at).filter(Boolean).sort(byTime), removed: 0 };
  if (kind === 'confirmed') {
    const at = after?.chosenOptionId ? a[after.chosenOptionId]?.at : null;
    return { times: at ? [at] : [], removed: 0 };
  }
  if (kind === 'times-changed') {
    const times = Object.entries(a)
      .filter(([id, o]) => o?.at && (!(id in b) || b[id]?.at !== o.at))
      .map(([, o]) => o.at)
      .sort(byTime);
    const removed = Object.keys(b).filter((id) => !(id in a)).length;
    return { times, removed };
  }
  return { times: [], removed: 0 };
}

function listTimes(times, timeZone) {
  const shown = times.slice(0, 3).map((t) => formatInstant(t, timeZone));
  return times.length > 3 ? `${shown.join('; ')} and ${times.length - 3} more` : shown.join('; ');
}

/**
 * The notice's title and body. `extra.times` / `extra.removed` come from sessionNoticeTimes; `extra.timeZone` is the
 * recipient's zone (omit it and the times are printed as UTC instants).
 */
export function formatSessionNotice(kind, campaignName, session, extra = {}) {
  const camp = trunc(campaignName || 'Your campaign', 50);
  const title = trunc(session?.title || 'a session', 60);
  const times = Array.isArray(extra.times) ? extra.times : [];
  const removed = Number.isInteger(extra.removed) ? extra.removed : 0;
  const list = times.length ? listTimes(times, extra.timeZone) : '';
  switch (kind) {
    case 'vote':
      return {
        title: `${camp}: vote on a time for ${title}`,
        body: list
          ? trunc(`The DM proposed ${times.length === 1 ? 'a time' : 'times'}: ${list}. Pick the ones you can make on the campaign page.`, 300)
          : 'The DM proposed times — pick the ones you can make on the campaign page.',
      };
    case 'times-changed': {
      const parts = [];
      if (list) parts.push(`New ${times.length === 1 ? 'time' : 'times'}: ${list}.`);
      if (removed) parts.push(`${removed} ${removed === 1 ? 'time was' : 'times were'} removed.`);
      parts.push('Votes on the times that did not change still count — vote again on the new or changed ones on the campaign page.');
      return { title: `${camp}: times changed for ${title}`, body: trunc(parts.join(' '), 300) };
    }
    case 'confirmed':
      return {
        title: `${camp}: ${title} is scheduled`,
        body: list ? trunc(`${list} — see it on the campaign page.`, 300) : 'The DM confirmed a time — see it on the campaign page.',
      };
    default:
      return null;
  }
}
