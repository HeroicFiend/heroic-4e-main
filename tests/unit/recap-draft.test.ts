/**
 * Recap drafting (roadmap A6) — window selection + template content.
 * The draft must reflect the LAST session only, and never invent events.
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { buildRecapDraft, lastSessionWindow } from '../../packages/client/src/utils/recapDraft.js';
import type { FirestoreCampaignLogEntry } from '../../packages/shared/src/types.js';

const e = (type: string, message = '', actorName = 'DM', targetName: string | null = null): FirestoreCampaignLogEntry => ({
  id: `${type}-${message}`, type: type as FirestoreCampaignLogEntry['type'],
  actorUid: 'u', actorName, targetCharId: null, targetName, message, timestamp: null,
});

test('window: last session only — earlier sessions excluded', () => {
  const log = [
    e('session-start', 'one'), e('encounter-start', 'Old fight'), e('session-end'),
    e('session-start', 'two'), e('encounter-start', 'Irontooth'), e('xp', 'awarded 500 XP'),
  ];
  const { window, fromSession } = lastSessionWindow(log);
  assert.ok(fromSession);
  assert.ok(window.some(x => x.message === 'Irontooth'));
  assert.ok(!window.some(x => x.message === 'Old fight'), 'previous session excluded');
});

test('window: no session markers → whole tail, flagged', () => {
  const { window, fromSession } = lastSessionWindow([e('xp', 'awarded 100 XP')]);
  assert.equal(fromSession, false);
  assert.equal(window.length, 1);
});

test('draft content: fights, close calls (deduped), xp — and nothing invented', () => {
  const draft = buildRecapDraft([
    e('session-start'),
    e('encounter-start', 'Kobolds at the ford'),
    e('death-save', 'rolled 14', 'Mira', 'Mira'),
    e('death-save', 'rolled 3', 'Mira', 'Mira'),
    e('xp', 'awarded 625 XP (Kobolds at the ford) to Mira, Balin', 'DM'),
    e('session-end'),
  ]);
  assert.ok(draft.fromSession);
  assert.match(draft.text, /Kobolds at the ford/);
  const closeCalls = draft.text.split('\n').find(l => l.includes('Close calls')) ?? '';
  assert.match(closeCalls, /Mira/);
  assert.equal((closeCalls.match(/Mira/g) ?? []).length, 1, 'death-saver deduped in the close-calls line');
  assert.match(draft.text, /625 XP/);
  assert.ok(!/Milestones/.test(draft.text), 'no milestone section when none happened');
  assert.ok(!/Level ups/.test(draft.text), 'no level-up section when none happened');
});
