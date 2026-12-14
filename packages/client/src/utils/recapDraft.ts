/**
 * Session recap drafting — the template half of roadmap A6 (deliberately
 * zero AI: counts and notable events from the campaign log, nothing
 * invented). Takes chronological log entries, finds the LAST session
 * window (final 'session-start' → its 'session-end', or the log's end if
 * the DM never formally ended), and compiles a wiki-text draft the DM
 * edits before publishing. The recap composer owns fetching + UI.
 */
import type { FirestoreCampaignLogEntry } from '@heroic4e/shared';

export interface RecapDraft {
  text: string;
  /** False when no session-start exists — the caller labels the draft
   *  "from recent activity" instead of "last session". */
  fromSession: boolean;
  eventCount: number;
}

/** Entries in the last session window (or the whole tail when none). */
export function lastSessionWindow(entries: readonly FirestoreCampaignLogEntry[]): {
  window: FirestoreCampaignLogEntry[];
  fromSession: boolean;
} {
  let start = -1;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i].type === 'session-start') { start = i; break; }
  }
  if (start === -1) return { window: [...entries], fromSession: false };
  let end = entries.length;
  for (let i = start + 1; i < entries.length; i++) {
    if (entries[i].type === 'session-end') { end = i + 1; break; }
  }
  return { window: entries.slice(start, end), fromSession: true };
}

export function buildRecapDraft(entries: readonly FirestoreCampaignLogEntry[]): RecapDraft {
  const { window, fromSession } = lastSessionWindow(entries);

  const encounters = window.filter(e => e.type === 'encounter-start');
  const xpAwards = window.filter(e => e.type === 'xp');
  const levelUps = window.filter(e => e.type === 'level-up');
  const milestones = window.filter(e => e.type === 'milestone');
  const rests = window.filter(e => e.type === 'rest');
  // Who hit the floor: death-save rollers, deduped, order preserved.
  const bloodied = [...new Set(
    window.filter(e => e.type === 'death-save')
      .map(e => e.targetName ?? e.actorName)
      .filter(Boolean),
  )];

  const lines: string[] = [];
  if (encounters.length) {
    lines.push('**Fights:**');
    for (const e of encounters) lines.push(`- ${e.message || 'An encounter'}`);
  }
  if (bloodied.length) {
    lines.push('', `**Close calls:** ${bloodied.join(', ')} went down and rolled death saves.`);
  }
  if (milestones.length) {
    lines.push('', `**Milestones:** ${milestones.length} reached.`);
  }
  if (rests.length) {
    lines.push('', `**Rests:** ${rests.map(r => r.message || 'a rest').join('; ')}.`);
  }
  if (xpAwards.length) {
    lines.push('', '**XP:**');
    for (const e of xpAwards) lines.push(`- ${e.actorName} ${e.message}`);
  }
  if (levelUps.length) {
    lines.push('', `**Level ups:** ${levelUps.map(e => e.targetName ?? e.actorName).filter(Boolean).join(', ')}`);
  }
  lines.push('', '_Draft from the session log — trim, add the story beats, and link people with [[Name]]._');

  return {
    text: lines.join('\n').trim(),
    fromSession,
    eventCount: window.length,
  };
}
