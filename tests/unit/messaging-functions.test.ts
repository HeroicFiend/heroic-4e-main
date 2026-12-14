/**
 * Campaign messaging Cloud Functions (plans/messaging/MESSAGING-PLAN.md, Lane A): the pure planners in
 * functions/messagingCore.js, driven with plain objects and a tiny fake db, plus the parity test that pins
 * the core's copies of the shared helpers to packages/shared/src/messaging.ts.
 *
 * The same behaviour runs for real against the emulators in scripts/check-messaging-functions.mjs.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as shared from '../../packages/shared/src/messaging.js';
// @ts-ignore — plain JS module without types (functions/ has no build step)
import * as core from '../../functions/messagingCore.js';

const C = core as any;

// ── A tiny fake db: applies the planners' writes (with the sentinels) to a Map ──────────
function fakeDb(seed: Record<string, any> = {}) {
  const docs = new Map<string, any>(Object.entries(seed).map(([k, v]) => [k, structuredClone(v)]));
  const DELETE = Symbol('delete');
  const resolve = (prev: any, v: any) => {
    if (v && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date)) {
      if ('__increment' in v) return (typeof prev === 'number' ? prev : 0) + v.__increment;
      if ('__arrayRemove' in v) return (Array.isArray(prev) ? prev : []).filter((x: any) => !v.__arrayRemove.includes(x));
      if ('__arrayUnion' in v) return [...new Set([...(Array.isArray(prev) ? prev : []), ...v.__arrayUnion])];
      if ('__delete' in v) return DELETE;
    }
    return v;
  };
  return {
    docs,
    get: (p: string) => docs.get(p) ?? null,
    set(p: string, data: any) {
      const out: any = {};
      for (const [k, v] of Object.entries(data)) { const r = resolve(undefined, v); if (r !== DELETE) out[k] = r; }
      docs.set(p, out);
    },
    update(p: string, data: any) {
      const cur = docs.get(p);
      if (!cur) throw new Error(`update of missing ${p}`);
      for (const [k, v] of Object.entries(data)) { const r = resolve(cur[k], v); if (r === DELETE) delete cur[k]; else cur[k] = r; }
    },
    delete(p: string) { docs.delete(p); },
  };
}

/**
 * Run planMessageCreated against the fake db, the way the trigger's transaction does: the fan-out marker makes a
 * redelivery a no-op; the reply quote is rebuilt from the original in the same thread.
 */
function deliver(db: ReturnType<typeof fakeDb>, cid: string, tid: string, mid: string, message: any, campaign: any, members: any, now = new Date('2026-09-30T12:00:00Z')) {
  if (!db.get(C.messagePath(cid, tid, mid))) db.set(C.messagePath(cid, tid, mid), message);
  const thread = db.get(C.threadPath(cid, tid));
  const uids = C.uniq(thread?.participantUids);
  const inboxRows: any = {}; const bellDocs: any = {};
  for (const u of uids) { inboxRows[u] = db.get(C.inboxPath(u, cid, tid)); bellDocs[u] = db.get(C.bellPath(u, cid, tid)); }
  const replyId = C.replyTargetId(message.replyTo, mid);
  const plan = C.planMessageCreated({
    cid, tid, mid, thread, message, campaign, members, inboxRows, bellDocs, now,
    fanoutDone: db.get(C.fanoutPath(cid, tid, mid)) != null,
    replyOriginal: replyId ? db.get(C.messagePath(cid, tid, replyId)) : null,
  });
  if (plan.skip) return plan;
  db.set(plan.fanoutWrite.path, plan.fanoutWrite.data);
  if (plan.threadUpdate) db.update(C.threadPath(cid, tid), plan.threadUpdate);
  for (const w of plan.inboxWrites) (w.exists ? db.update(w.path, w.data) : db.set(w.path, w.data));
  for (const w of plan.bellWrites) db.set(w.path, w.data);
  if (plan.typingDelete) db.delete(plan.typingDelete);
  if (plan.replyToUpdate) db.update(C.messagePath(cid, tid, mid), { replyTo: plan.replyToUpdate });
  return plan;
}

const CAMPAIGN = { name: 'Curse of Strahd', dmUid: 'dm', dmUsername: 'Dmitri', memberUids: ['dm', 'codm', 'p1', 'p2', 'spec'] };
const MEMBERS: any = {
  dm: { role: 'dm', username: 'dmitri-row' },
  codm: { role: 'co-dm', username: 'Cora' },
  p1: { role: 'player', username: 'Kael' },
  p2: { role: 'player', username: 'Mira' },
  spec: { role: 'spectator', username: 'Sid' },
};
const msg = (senderUid: string, over: any = {}) => ({
  senderUid, senderName: MEMBERS[senderUid]?.username ?? senderUid, createdAt: new Date('2026-09-30T12:00:00Z'),
  kind: 'text', text: 'hello', attachments: [], share: null, roll: null, replyTo: null, mentions: [], reactions: {},
  editedAt: null, deleted: false, ...over,
});
const thread = (kind: string, participantUids: string[], over: any = {}) => ({
  campaignId: 'c1', kind, participantUids, needsPlayerMessaging: false, title: kind === 'group' ? 'Party' : null,
  createdBy: participantUids[0], createdAt: new Date('2026-09-01T00:00:00Z'), lastMessageAt: null, lastMessage: null,
  messageCount: 0, ...over,
});

// ── Parity with packages/shared/src/messaging.ts ────────────────────────────────────────

test('parity: the core copies behave exactly like shared/messaging.ts', () => {
  const s = shared as any;
  const messages = [
    { kind: 'text', text: 'hi   there\n\nfriend', attachments: [], share: null, roll: null, deleted: false },
    { kind: 'text', text: 'x'.repeat(500), attachments: [], share: null, roll: null, deleted: false },
    { kind: 'text', text: 'gone', attachments: [], share: null, roll: null, deleted: true },
    { kind: 'roll', text: '', attachments: [], share: null, roll: { expression: '1d20+5', dice: [14], modifier: 5, total: 19, label: 'Stealth' }, deleted: false },
    { kind: 'roll', text: '', attachments: [], share: null, roll: { expression: '2d6', dice: [3, 4], modifier: 0, total: 7 }, deleted: false },
    { kind: 'share', text: 'look', attachments: [], share: { type: 'material', id: 'm', title: 'Map of Barovia' }, roll: null, deleted: false },
    { kind: 'share', text: '', attachments: [], share: { type: 'character', id: 'c', title: 'Kael' }, roll: null, deleted: false },
    { kind: 'share', text: '', attachments: [], share: { type: 'entry', id: 'e', title: 'Fireball' }, roll: null, deleted: false },
    { kind: 'text', text: '', attachments: [{ path: 'p', name: 'a.png', contentType: 'image/png', size: 1 }], share: null, roll: null, deleted: false },
    { kind: 'text', text: '', attachments: [{ path: 'p', name: 'rules '.repeat(40) + '.pdf', contentType: 'application/pdf', size: 1 }], share: null, roll: null, deleted: false },
    { kind: 'text', text: '', attachments: [{ path: 'p', name: 'a.png', contentType: 'image/png', size: 1 }, { path: 'q', name: 'b.pdf', contentType: 'application/pdf', size: 1 }], share: null, roll: null, deleted: false },
    { kind: 'text', text: '', attachments: [], share: null, roll: null, deleted: false },
    { kind: 'system', text: 'Kael joined the conversation', attachments: [], share: null, roll: null, deleted: false },
  ];
  for (const m of messages) assert.equal(C.previewOf(m), s.previewOf(m), JSON.stringify(m).slice(0, 80));
  for (const [t, max] of [['a  b', 140], ['x'.repeat(200), 140], ['  ', 140], ['abcdef', 4], [null, 10]] as const) {
    assert.equal(C.clip(t, max), s.clip(t, max));
  }
  for (const [a, b] of [['u1', 'u2'], ['zed', 'abe'], ['same', 'same']]) assert.equal(C.directThreadId(a, b), s.directThreadId(a, b));
  for (const id of ['direct__a__b', 'direct__a', 'dmteam', 'direct____b', 'group__a__b', 'direct__a__b__c']) {
    assert.deepEqual(C.directThreadUids(id), s.directThreadUids(id));
  }
  assert.equal(C.inboxRowId('c', 't'), s.inboxRowId('c', 't'));
  assert.equal(C.messageBellId('c', 't'), s.messageBellId('c', 't'));
  assert.equal(C.attachmentPrefix('c', 't'), s.attachmentPrefix('c', 't'));
  for (const tid of ['dmteam', 'direct__a__b', 'weird id&x=1']) assert.equal(C.conversationLink('c9', tid), s.conversationLink('c9', tid));
  for (const r of ['dm', 'co-dm', 'player', 'spectator', null, undefined]) assert.equal(C.isDmTeamRole(r), s.isDmTeamRole(r));
  for (const [uid, dm, row] of [['a', 'a', 'player'], ['b', 'a', null], ['b', 'a', 'co-dm'], ['b', 'a', undefined]]) {
    assert.equal(C.messagingRole(uid, dm, row), s.messagingRole(uid, dm, row));
  }
  const roles = ['dm', 'co-dm', 'player', 'spectator'];
  for (const kind of ['direct', 'group', 'dmteam']) {
    for (const a of roles) for (const b of roles) for (const creator of roles) {
      const opts = { participantRoles: [a, b], creatorRole: creator };
      assert.equal(C.needsPlayerMessaging(kind, opts), s.needsPlayerMessaging(kind, opts), `${kind} ${a} ${b} ${creator}`);
    }
  }
  const entries = [
    { message: '[Whisper to Mira] meet me', targetName: 'Mira' },
    { message: '[Whisper to Mira Vale] two\nlines', targetName: 'Mira Vale' },
    { message: '[Whisper to Bob]no space', targetName: null },
    { message: '[Whisper to Bob] mismatched', targetName: 'Robert' },
    { message: '[Whisper to ] empty' },
    { message: 'hello table' },
    { message: 42 },
    {},
  ];
  for (const e of entries) assert.deepEqual(C.parseLegacyWhisper(e), s.parseLegacyWhisper(e));
  for (const e of [{ type: 'note', actorName: 'DM' }, { type: 'note', actorName: 'Goblin' }, { type: 'chat', actorName: 'DM' }, {}]) {
    assert.equal(C.isLegacyDmNote(e), s.isLegacyDmNote(e));
  }
  const cands = [
    { uid: 'p1', username: 'Kael', characterNames: ['Kael Stormborn', 'Sam Brook'] },
    { uid: 'p2', username: 'mira', characterNames: ['Mira Vale', 'Sam Hill', 'Tor'] },
    { uid: 'dm', username: 'Dmitri', characterNames: [] },
    { uid: 'p3', username: 'Tor', characterNames: ['Kaelin Ash'] },
    { uid: 'p4', username: 'sam', characterNames: [] },
  ];
  for (const n of ['kael', ' Mira Vale ', 'mira', 'Sam', 'sam brook', 'nobody', '', 'DMITRI', 'Kael Stormborn', 'tor', 'TOR', 'kaelin', 'ash', 'Hill']) {
    assert.deepEqual(C.resolveWhisperTarget(n, cands), s.resolveWhisperTarget(n, cands), n);
  }
  // the core and shared agree on the new rule: username and full character name are equally exact
  assert.deepEqual(C.resolveWhisperTarget('tor', cands), { ambiguous: ['p2', 'p3'] });
  assert.deepEqual(C.resolveWhisperTarget('Sam', cands), { uid: 'p4' }, 'an exact username beats first-name matches');
  assert.equal(C.DM_TEAM_THREAD_ID, s.DM_TEAM_THREAD_ID);
  assert.equal(C.SYSTEM_SENDER_UID, s.SYSTEM_SENDER_UID);
  assert.equal(C.PREVIEW_MAX, s.PREVIEW_MAX);
  assert.equal(C.MESSAGES_STORAGE_ROOT, s.MESSAGES_STORAGE_ROOT);
  assert.equal(C.MESSAGE_MAX_CHARS, s.MESSAGE_MAX_CHARS);
  assert.equal(C.GROUP_TITLE_MAX, s.GROUP_TITLE_MAX);
});

// ── 1. onThreadMessageCreated ───────────────────────────────────────────────────────────

test('message created: thread last message, inbox rows (sender 0, others +1), bells, typing', () => {
  const db = fakeDb({ [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'p2']) });
  const plan = deliver(db, 'c1', 'g1', 'm1', msg('p1', { text: 'hi all' }), CAMPAIGN, MEMBERS);
  const t = db.get(C.threadPath('c1', 'g1'));
  assert.equal(t.messageCount, 1);
  assert.deepEqual(t.lastMessage, { id: 'm1', senderUid: 'p1', senderName: 'Kael', preview: 'hi all', kind: 'text' });
  const row = (u: string) => db.get(C.inboxPath(u, 'c1', 'g1'));
  assert.equal(row('p1').unread, 0);
  assert.equal(row('dm').unread, 1);
  assert.equal(row('p2').unread, 1);
  assert.deepEqual(row('dm').participantNames, ['Dmitri', 'Kael', 'Mira']);   // the owner by dmUsername
  assert.deepEqual(row('dm').participantUids, ['dm', 'p1', 'p2']);
  assert.equal(row('dm').title, 'Party');
  assert.equal(row('dm').muted, false);
  assert.equal(row('dm').preview, 'hi all');
  assert.equal(row('dm').lastSenderName, 'Kael');
  assert.equal(row('dm').campaignName, 'Curse of Strahd');
  assert.equal(db.get(C.bellPath('p1', 'c1', 'g1')), null, 'no bell for the sender');
  const bell = db.get(C.bellPath('dm', 'c1', 'g1'));
  assert.equal(bell.title, 'New message from Kael in Curse of Strahd');
  assert.equal(bell.count, 1);
  assert.equal(bell.read, false);
  assert.equal(bell.type, 'message');
  assert.equal(bell.link, '/campaign/c1?tab=messages&thread=g1');
  assert.equal(bell.campaignId, 'c1');
  assert.equal(bell.body, 'hi all');
  assert.equal(plan.typingDelete, 'campaigns/c1/threads/g1/typing/p1');

  deliver(db, 'c1', 'g1', 'm2', msg('p1', { text: 'again', createdAt: new Date('2026-09-30T12:01:00Z') }), CAMPAIGN, MEMBERS);
  assert.equal(row('dm').unread, 2);
  assert.equal(db.get(C.bellPath('dm', 'c1', 'g1')).title, '2 new messages from Kael in Curse of Strahd');
  assert.equal(db.get(C.threadPath('c1', 'g1')).messageCount, 2);

  // a second sender: the grouped title names the conversation
  deliver(db, 'c1', 'g1', 'm3', msg('p2', { text: 'me too', createdAt: new Date('2026-09-30T12:02:00Z') }), CAMPAIGN, MEMBERS);
  const b3 = db.get(C.bellPath('dm', 'c1', 'g1'));
  assert.equal(b3.count, 3);
  assert.deepEqual(b3.senderNames, ['Kael', 'Mira']);
  assert.equal(b3.title, '3 new messages in Party (Curse of Strahd)');
  assert.equal(row('p1').unread, 1);   // p1 got Mira's message

  // the recipient read the bell: the next one starts at 1
  db.update(C.bellPath('dm', 'c1', 'g1'), { read: true });
  deliver(db, 'c1', 'g1', 'm4', msg('p1', { text: 'x', createdAt: new Date('2026-09-30T12:03:00Z') }), CAMPAIGN, MEMBERS);
  assert.equal(db.get(C.bellPath('dm', 'c1', 'g1')).count, 1);
  assert.equal(db.get(C.bellPath('dm', 'c1', 'g1')).title, 'New message from Kael in Curse of Strahd');
});

test('message created: muted rows keep muted, get no bell unless mentioned; hidden rows come back', () => {
  const db = fakeDb({
    [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'p2']),
    [C.inboxPath('p2', 'c1', 'g1')]: { campaignId: 'c1', unread: 0, muted: true, hidden: true, mentioned: false },
  });
  deliver(db, 'c1', 'g1', 'm1', msg('p1'), CAMPAIGN, MEMBERS);
  const r = db.get(C.inboxPath('p2', 'c1', 'g1'));
  assert.equal(r.muted, true, 'muted is never overwritten');
  assert.equal(r.unread, 1);
  assert.equal(r.hidden, false, 'a new message un-hides');
  assert.equal(db.get(C.bellPath('p2', 'c1', 'g1')), null, 'muted: no bell');
  deliver(db, 'c1', 'g1', 'm2', msg('p1', { text: '@Mira look', mentions: ['p2'], createdAt: new Date('2026-09-30T12:05:00Z') }), CAMPAIGN, MEMBERS);
  const bell = db.get(C.bellPath('p2', 'c1', 'g1'));
  assert.equal(bell.title, 'Kael mentioned you in Curse of Strahd');
  assert.equal(db.get(C.inboxPath('p2', 'c1', 'g1')).mentioned, true);
  assert.equal(db.get(C.inboxPath('p2', 'c1', 'g1')).muted, true);
  // mentions only flag the named recipient, never the sender
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'g1')).mentioned, false);
});

test('message created: system lines and legacy messages never raise unread, mention, bell or un-hide', () => {
  const db = fakeDb({
    [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1'], { lastMessageAt: new Date('2026-09-30T10:00:00Z'), lastMessage: { id: 'old', senderUid: 'dm', senderName: 'Dmitri', preview: 'newer', kind: 'text' } }),
    [C.inboxPath('p1', 'c1', 'g1')]: { campaignId: 'c1', unread: 2, muted: false, hidden: true, mentioned: false, preview: 'newer' },
  });
  const sys = C.systemLine('Mira joined the conversation', new Date('2026-09-30T11:00:00Z'));
  const plan = deliver(db, 'c1', 'g1', 'sys1', sys, CAMPAIGN, MEMBERS);
  assert.equal(plan.bellWrites.length, 0);
  assert.equal(plan.typingDelete, null);
  const row = db.get(C.inboxPath('p1', 'c1', 'g1'));
  assert.equal(row.unread, 2);
  assert.equal(row.hidden, true);
  assert.equal(row.preview, 'Mira joined the conversation');
  assert.equal(row.lastSenderName, '');
  const dmRow = db.get(C.inboxPath('dm', 'c1', 'g1'));
  assert.equal(dmRow.unread, 0, 'a new row from a system line starts at 0');
  assert.equal(db.get(C.threadPath('c1', 'g1')).lastMessage.kind, 'system');

  // a legacy message older than the thread's last: counted, but it neither moves the preview nor notifies
  const legacy = msg('p1', { text: 'old whisper', legacy: true, createdAt: new Date('2026-08-01T00:00:00Z'), mentions: ['dm'] });
  const p2 = deliver(db, 'c1', 'g1', 'legacy-log-1', legacy, CAMPAIGN, MEMBERS);
  assert.equal(p2.bellWrites.length, 0);
  const t = db.get(C.threadPath('c1', 'g1'));
  assert.equal(t.messageCount, 2);
  assert.equal(t.lastMessage.id, 'sys1', 'an older legacy message never takes over the preview');
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'g1')).unread, 0);
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'g1')).mentioned, false);
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'g1')).preview, 'Mira joined the conversation');
  assert.equal(p2.typingDelete, null);
});

test('message created: only current members get rows; a missing thread or campaign skips', () => {
  const db = fakeDb({ [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'kicked']) });
  deliver(db, 'c1', 'g1', 'm1', msg('dm'), CAMPAIGN, MEMBERS);
  assert.equal(db.get(C.inboxPath('kicked', 'c1', 'g1')), null);
  assert.equal(db.get(C.bellPath('kicked', 'c1', 'g1')), null);
  assert.deepEqual(db.get(C.inboxPath('p1', 'c1', 'g1')).participantNames, ['Dmitri', 'Kael', 'Former member']);
  assert.equal(C.planMessageCreated({ cid: 'c1', tid: 'x', mid: 'm', thread: null, message: msg('dm'), campaign: CAMPAIGN }).skip, 'thread-missing');
  assert.equal(C.planMessageCreated({ cid: 'c1', tid: 'x', mid: 'm', thread: thread('group', ['dm']), message: msg('dm'), campaign: null }).skip, 'campaign-missing');
});

test('message created: dmteam and direct titles; long names stay under 120 characters', () => {
  const long = { ...CAMPAIGN, name: 'The Extremely Long Campaign Name That Goes On And On Forever And Ever' };
  const t = C.bellTitle({ count: 999, senderNames: ['A'.repeat(90), 'B'.repeat(90)], thread: { kind: 'group', title: 'G'.repeat(80) }, campaignName: long.name });
  assert.ok(t.length <= 120, `${t.length}: ${t}`);
  assert.ok(C.bellTitle({ count: 5, senderNames: ['N'.repeat(80)], thread: { kind: 'direct' }, campaignName: long.name }).length <= 120);
  assert.equal(C.bellTitle({ count: 2, senderNames: ['Cora', 'Dmitri'], thread: { kind: 'dmteam', title: null }, campaignName: 'CoS' }), '2 new messages in the DM team (CoS)');
  assert.equal(C.bellTitle({ count: 2, senderNames: ['Cora', 'Dmitri'], thread: { kind: 'direct', title: null }, campaignName: 'CoS' }), '2 new messages in your conversation (CoS)');
  const db = fakeDb({ [C.threadPath('c1', 'dmteam')]: thread('dmteam', ['dm', 'codm'], { createdBy: 'system' }) });
  deliver(db, 'c1', 'dmteam', 'm1', msg('codm'), CAMPAIGN, MEMBERS);
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'dmteam')).title, 'DM team');
  const db2 = fakeDb({ [C.threadPath('c1', 'direct__dm__p1')]: thread('direct', ['dm', 'p1']) });
  deliver(db2, 'c1', 'direct__dm__p1', 'm1', msg('dm', { senderName: 'Dmitri' }), CAMPAIGN, MEMBERS);
  assert.equal(db2.get(C.inboxPath('p1', 'c1', 'direct__dm__p1')).title, null);
  assert.equal(db2.get(C.bellPath('p1', 'c1', 'direct__dm__p1')).title, 'New message from Dmitri in Curse of Strahd');
});

test('message created: a redelivered trigger (same message id) changes nothing', () => {
  const db = fakeDb({ [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'p2']) });
  const first = deliver(db, 'c1', 'g1', 'm1', msg('p1'), CAMPAIGN, MEMBERS);
  assert.equal(first.skip, null);
  assert.ok(db.get(C.fanoutPath('c1', 'g1', 'm1')), 'the marker is written with the fan-out');
  const again = deliver(db, 'c1', 'g1', 'm1', msg('p1'), CAMPAIGN, MEMBERS);
  assert.equal(again.skip, 'already-delivered');
  assert.equal(db.get(C.inboxPath('dm', 'c1', 'g1')).unread, 1);
  assert.equal(db.get(C.threadPath('c1', 'g1')).messageCount, 1);
  assert.equal(db.get(C.bellPath('dm', 'c1', 'g1')).count, 1);
  assert.equal(C.fanoutPath('c1', 'g1', 'm1'), 'campaigns/c1/threads/g1/fanout/m1');
});

test('message created: bells, rows and the thread show the member-row name, never a forged senderName', () => {
  const db = fakeDb({ [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'p2']) });
  deliver(db, 'c1', 'g1', 'm1', msg('p1', { senderName: 'The DM' }), CAMPAIGN, MEMBERS);
  assert.equal(db.get(C.bellPath('dm', 'c1', 'g1')).title, 'New message from Kael in Curse of Strahd');
  assert.deepEqual(db.get(C.bellPath('dm', 'c1', 'g1')).senderNames, ['Kael']);
  assert.equal(db.get(C.inboxPath('p2', 'c1', 'g1')).lastSenderName, 'Kael');
  assert.equal(db.get(C.threadPath('c1', 'g1')).lastMessage.senderName, 'Kael');
  // the owner by dmUsername (not the forged claim, not the row)
  deliver(db, 'c1', 'g1', 'm2', msg('dm', { senderName: 'Kael', createdAt: new Date('2026-09-30T12:01:00Z') }), CAMPAIGN, MEMBERS);
  assert.equal(db.get(C.inboxPath('p1', 'c1', 'g1')).lastSenderName, 'Dmitri');
  // a uid with no member row: the stored name is all there is
  assert.equal(C.trustedSenderName('ghost', 'Ghost', CAMPAIGN, MEMBERS), 'Ghost');
  assert.equal(C.trustedSenderName('system', 'x', CAMPAIGN, MEMBERS), '');
});

test('message created: a reply quote is rebuilt from the real original (or blanked when there is none)', () => {
  const db = fakeDb({ [C.threadPath('c1', 'g1')]: thread('group', ['dm', 'p1', 'p2']) });
  deliver(db, 'c1', 'g1', 'orig', msg('dm', { text: 'meet at dawn', senderName: 'Dmitri' }), CAMPAIGN, MEMBERS);
  // forged quote: another name and made-up text
  const forged = deliver(db, 'c1', 'g1', 'r1', msg('p1', { replyTo: { id: 'orig', senderName: 'Kael', preview: 'the DM said attack the king' }, createdAt: new Date('2026-09-30T12:01:00Z') }), CAMPAIGN, MEMBERS);
  assert.deepEqual(forged.replyToUpdate, { id: 'orig', senderName: 'Dmitri', preview: 'meet at dawn' });
  assert.deepEqual(db.get(C.messagePath('c1', 'g1', 'r1')).replyTo, { id: 'orig', senderName: 'Dmitri', preview: 'meet at dawn' });
  // an honest quote needs no write
  const honest = deliver(db, 'c1', 'g1', 'r2', msg('p1', { replyTo: { id: 'orig', senderName: 'Dmitri', preview: 'meet at dawn' }, createdAt: new Date('2026-09-30T12:02:00Z') }), CAMPAIGN, MEMBERS);
  assert.equal(honest.replyToUpdate, null);
  // a quote of a message that doesn't exist (or of another conversation's id): blanked
  const ghost = deliver(db, 'c1', 'g1', 'r3', msg('p1', { replyTo: { id: 'nope', senderName: 'Dmitri', preview: 'fake' }, createdAt: new Date('2026-09-30T12:03:00Z') }), CAMPAIGN, MEMBERS);
  assert.deepEqual(ghost.replyToUpdate, { id: 'nope', senderName: '', preview: '' });
  // an unsafe id is never read, only blanked
  assert.equal(C.replyTargetId({ id: '../../x' }, 'm'), null);
  assert.equal(C.replyTargetId({ id: 'm' }, 'm'), null, 'a message quoting itself');
  assert.equal(C.replyTargetId({ id: 'orig' }, 'm'), 'orig');
  // a deleted original quotes as deleted
  assert.deepEqual(C.normalizeReplyTo({ id: 'orig' }, msg('dm', { deleted: true, text: '' }), CAMPAIGN, MEMBERS), { id: 'orig', senderName: 'Dmitri', preview: 'Message deleted' });
});

// ── 2. onThreadMessageUpdated ───────────────────────────────────────────────────────────

test('message updated: soft delete removes only this conversation\'s own attachment paths', () => {
  const before = msg('p1', {
    attachments: [
      { path: 'campaign-messages/c1/g1/u1/a.png' },
      { path: 'campaign-messages/c1/g2/u1/theirs.png' },            // another conversation
      { path: 'campaign-messages/c1/g1/../g2/u1/theirs.png' },      // traversal
      { path: 'campaign-messages/c1/g1' },                          // the prefix itself
      { path: 'campaign-messages/c1/g1/u2/b.pdf' },
      { path: 'campaign-messages/c1/g1//x.png' },
      { path: 'campaign-messages/c1/g1/u1/a.png' },                 // duplicate
      { path: 42 }, null,
    ],
  });
  const after = { ...before, deleted: true, text: '', attachments: [] };
  const plan = C.planMessageUpdated({ cid: 'c1', tid: 'g1', mid: 'm1', before, after, thread: null });
  assert.deepEqual(plan.storageDeletes, ['campaign-messages/c1/g1/u1/a.png', 'campaign-messages/c1/g1/u2/b.pdf']);
  // an edit is not a delete
  assert.deepEqual(C.planMessageUpdated({ cid: 'c1', tid: 'g1', mid: 'm1', before, after: { ...before, text: 'edited' }, thread: null }).storageDeletes, []);
  // a directory-like tid prefix can't match a longer tid ("g1" vs "g10")
  assert.deepEqual(C.safeAttachmentPaths('c1', 'g1', [{ path: 'campaign-messages/c1/g10/u/x.png' }]), []);
});

test('message updated: the last message refreshes the preview on the thread, rows and bells showing it', () => {
  const t = thread('group', ['dm', 'p1', 'p2'], { lastMessage: { id: 'm9', senderUid: 'p1', senderName: 'Kael', preview: 'secret plan', kind: 'text' } });
  const before = msg('p1', { text: 'secret plan' });
  const after = { ...before, deleted: true, text: '' };
  const plan = C.planMessageUpdated({
    cid: 'c1', tid: 'g1', mid: 'm9', before, after, thread: t, campaign: CAMPAIGN,
    inboxRows: { dm: { preview: 'secret plan' }, p1: { preview: 'secret plan' }, p2: null },
    bellDocs: { dm: { body: 'secret plan' }, p2: { body: 'an older message' } },
  });
  assert.equal(plan.threadUpdate.lastMessage.preview, 'Message deleted');
  assert.equal(plan.threadUpdate.lastMessage.id, 'm9');
  assert.deepEqual(plan.inboxWrites.map((w: any) => [w.uid, w.data.preview]), [['dm', 'Message deleted'], ['p1', 'Message deleted']]);
  assert.ok(plan.inboxWrites.every((w: any) => !('unread' in w.data)));
  assert.deepEqual(plan.bellWrites.map((w: any) => [w.uid, w.data.body]), [['dm', 'Message deleted']]);
  assert.equal(plan.storageOwnerUid, 'p1', 'a soft delete names whose uploads it may remove');
  // not the last message: nothing to refresh
  const other = C.planMessageUpdated({ cid: 'c1', tid: 'g1', mid: 'm1', before, after: { ...before, text: 'edit' }, thread: t, campaign: CAMPAIGN, inboxRows: { dm: {} } });
  assert.equal(other.threadUpdate, null);
  assert.equal(other.inboxWrites.length, 0);
  // reactions alone: nothing matters; neither does the functions' own reply-quote write
  assert.equal(C.messageUpdateMatters(before, { ...before, reactions: { up: ['dm'] } }), false);
  assert.equal(C.messageUpdateMatters(before, { ...before, replyTo: { id: 'm1', senderName: 'Dmitri', preview: 'x' } }), false);
  assert.equal(C.messageUpdateMatters(before, { ...before, text: 'edited' }), true);
  assert.equal(C.messageUpdateMatters(before, after), true);
});

test('message updated: an edit reaches only CURRENT campaign members (a stale row of a departed uid gets nothing)', () => {
  const t = thread('group', ['dm', 'p1', 'gone'], { lastMessage: { id: 'm9', senderUid: 'dm', senderName: 'Dmitri', preview: 'old', kind: 'text' } });
  const before = msg('dm', { text: 'old' });
  const after = { ...before, text: 'the new secret' };
  const plan = C.planMessageUpdated({
    cid: 'c1', tid: 'g1', mid: 'm9', before, after, thread: t, campaign: CAMPAIGN,
    inboxRows: { dm: { preview: 'old' }, p1: { preview: 'old' }, gone: { preview: 'old' } },
    bellDocs: { p1: { body: 'old' }, gone: { body: 'old' } },
  });
  assert.deepEqual(plan.inboxWrites.map((w: any) => w.uid), ['dm', 'p1']);
  assert.deepEqual(plan.bellWrites.map((w: any) => w.uid), ['p1']);
  // no campaign (deleted meanwhile): nobody's row is written
  const none = C.planMessageUpdated({ cid: 'c1', tid: 'g1', mid: 'm9', before, after, thread: t, campaign: null, inboxRows: { dm: {}, p1: {} }, bellDocs: {} });
  assert.equal(none.inboxWrites.length, 0);
});

test('message updated: a soft delete removes an attachment only when its metadata names the sender', () => {
  assert.equal(C.mayDeleteAttachment({ metadata: { uploaderUid: 'p1' } }, 'p1'), true);
  assert.equal(C.mayDeleteAttachment({ metadata: { uploaderUid: 'dm' } }, 'p1'), false, "someone else's upload, path copied");
  assert.equal(C.mayDeleteAttachment({ metadata: {} }, 'p1'), false);
  assert.equal(C.mayDeleteAttachment({}, 'p1'), false);
  assert.equal(C.mayDeleteAttachment(null, 'p1'), false);
  assert.equal(C.mayDeleteAttachment({ metadata: { uploaderUid: '' } }, ''), false);
});

test('message updated: replies quoting an edited or deleted message get the new preview', () => {
  const replies = [
    { id: 'r1', data: msg('p1', { replyTo: { id: 'm9', senderName: 'Dmitri', preview: 'the old secret' } }) },
    { id: 'r2', data: msg('p2', { replyTo: { id: 'm9', senderName: 'Dmitri', preview: 'the old secret' }, deleted: true, text: '' }) },
    { id: 'r3', data: msg('p2', { replyTo: { id: 'other', senderName: 'Kael', preview: 'x' } }) },
    { id: 'r4', data: msg('p2', { replyTo: null }) },
  ];
  const edited = C.planReplyRefresh({ cid: 'c1', tid: 'g1', mid: 'm9', after: msg('dm', { text: 'the new text' }), replies });
  assert.deepEqual(edited.map((w: any) => [w.path, w.data.replyTo]), [
    ['campaigns/c1/threads/g1/messages/r1', { id: 'm9', senderName: 'Dmitri', preview: 'the new text' }],
    ['campaigns/c1/threads/g1/messages/r2', { id: 'm9', senderName: 'Dmitri', preview: 'the new text' }],
  ]);
  const deleted = C.planReplyRefresh({ cid: 'c1', tid: 'g1', mid: 'm9', after: msg('dm', { text: '', deleted: true }), replies });
  assert.ok(deleted.every((w: any) => w.data.replyTo.preview === 'Message deleted'));
  // already up to date: nothing to write (and the write it causes changes no preview: no loop)
  const done = C.planReplyRefresh({ cid: 'c1', tid: 'g1', mid: 'm9', after: msg('dm', { text: 'the old secret' }), replies });
  assert.equal(done.length, 0);
});

// ── 3. onThreadWritten ──────────────────────────────────────────────────────────────────

test('thread created: rows for every participant of a group/dmteam, only the creator of a direct', () => {
  const g = C.planThreadWritten({ cid: 'c1', tid: 'g1', before: null, after: thread('group', ['dm', 'p1', 'p2']), campaign: CAMPAIGN, members: MEMBERS, eventId: 'e1' });
  assert.deepEqual(g.inboxWrites.map((w: any) => w.uid), ['dm', 'p1', 'p2']);
  assert.ok(g.inboxWrites.every((w: any) => !w.exists && w.data.unread === 0 && w.data.muted === false && w.data.hidden === false));
  assert.equal(g.lines.length, 0, 'no system line on create');
  const d = C.planThreadWritten({ cid: 'c1', tid: 'direct__dm__p1', before: null, after: thread('direct', ['dm', 'p1'], { createdBy: 'p1' }), campaign: CAMPAIGN, members: MEMBERS, eventId: 'e2' });
  assert.deepEqual(d.inboxWrites.map((w: any) => w.uid), ['p1']);
  const team = C.planThreadWritten({ cid: 'c1', tid: 'dmteam', before: null, after: thread('dmteam', ['dm', 'codm'], { createdBy: 'system' }), campaign: CAMPAIGN, members: MEMBERS, eventId: 'e3' });
  assert.deepEqual(team.inboxWrites.map((w: any) => [w.uid, w.data.title]), [['dm', 'DM team'], ['codm', 'DM team']]);
  // an existing row (muted) is refreshed, never reset
  const again = C.planThreadWritten({ cid: 'c1', tid: 'g1', before: null, after: thread('group', ['dm', 'p1']), campaign: CAMPAIGN, members: MEMBERS, inboxRows: { dm: { muted: true } }, eventId: 'e4' });
  const dmW = again.inboxWrites.find((w: any) => w.uid === 'dm');
  assert.equal(dmW.exists, true);
  assert.ok(!('muted' in dmW.data) && !('unread' in dmW.data));
});

test('thread updated: joined / left / renamed lines, rows and cleanup; own writes do nothing', () => {
  const before = thread('group', ['dm', 'p1', 'p2']);
  const after = { ...before, participantUids: ['dm', 'p1', 'codm', 'spec'], title: 'Heroes' };
  const plan = C.planThreadWritten({
    cid: 'c1', tid: 'g1', before, after, campaign: CAMPAIGN, members: MEMBERS,
    inboxRows: { dm: { muted: true }, p1: {} }, eventId: 'evt/1', eventTime: '2026-09-30T12:00:00.000Z',
  });
  assert.deepEqual(plan.lines.map((l: any) => l.data.text), [
    'Mira left the conversation', 'Cora and Sid joined the conversation', 'Renamed to "Heroes"',
  ]);
  assert.deepEqual(plan.lines.map((l: any) => l.id), ['sys-evt_1-left', 'sys-evt_1-joined', 'sys-evt_1-renamed']);
  for (const l of plan.lines) {
    assert.equal(l.data.kind, 'system'); assert.equal(l.data.senderUid, 'system'); assert.equal(l.data.senderName, '');
    assert.deepEqual(l.data.attachments, []); assert.deepEqual(l.data.mentions, []); assert.deepEqual(l.data.reactions, {});
    assert.equal(l.data.share, null); assert.equal(l.data.roll, null); assert.equal(l.data.replyTo, null);
    assert.equal(l.data.editedAt, null); assert.equal(l.data.deleted, false);
  }
  assert.ok(plan.lines[0].data.createdAt < plan.lines[1].data.createdAt, 'lines keep their order');
  assert.deepEqual(plan.deletes, [
    'users/p2/inbox/c1__g1', 'users/p2/notifications/msg__c1__g1', 'campaigns/c1/threads/g1/reads/p2', 'campaigns/c1/threads/g1/typing/p2',
  ]);
  const byUid = Object.fromEntries(plan.inboxWrites.map((w: any) => [w.uid, w]));
  assert.equal(byUid.dm.exists, true);
  assert.equal(byUid.dm.data.title, 'Heroes');
  assert.ok(!('muted' in byUid.dm.data));
  assert.deepEqual(byUid.dm.data.participantNames, ['Dmitri', 'Kael', 'Cora', 'Sid']);
  assert.equal(byUid.codm.exists, false);
  assert.equal(byUid.codm.data.unread, 0);
  // the same event again = the same ids (a retried trigger rewrites, never duplicates)
  const again = C.planThreadWritten({ cid: 'c1', tid: 'g1', before, after, campaign: CAMPAIGN, members: MEMBERS, eventId: 'evt/1', eventTime: '2026-09-30T12:00:00.000Z' });
  assert.deepEqual(again.lines.map((l: any) => [l.id, l.data.createdAt.getTime()]), plan.lines.map((l: any) => [l.id, l.data.createdAt.getTime()]));
  // the functions' own writes (lastMessage, counts, flags) change nothing
  assert.equal(C.threadChangeMatters(before, { ...before, lastMessage: { id: 'x' }, messageCount: 4, needsPlayerMessaging: true }), false);
  assert.equal(C.planThreadWritten({ cid: 'c1', tid: 'g1', before, after: { ...before, messageCount: 3 }, campaign: CAMPAIGN, members: MEMBERS, eventId: 'e' }).skip, 'no-change');
  assert.equal(C.threadChangeMatters(before, { ...before, participantUids: ['p2', 'p1', 'dm'] }), false, 'order alone is no change');
  // C2: the removed participant is remembered by name; no changedBy to clear
  assert.deepEqual(plan.threadUpdate, { departedNames: { p2: 'Mira' } });
  assert.equal(C.threadChangeMatters(before, { ...before, departedNames: { p2: 'Mira' }, changedBy: 'dm' }), false, 'our own C1/C2 writes loop nowhere');
});

test('thread updated: lines name the actor (changedBy), and changedBy is cleared after', () => {
  const before = thread('group', ['dm', 'p1', 'p2', 'codm'], { createdBy: 'dm' });
  const run = (after: any, members = MEMBERS) => C.planThreadWritten({
    cid: 'c1', tid: 'g1', before, after, campaign: CAMPAIGN, members, inboxRows: {}, eventId: 'e', eventTime: '2026-09-30T12:00:00.000Z',
  });
  const texts = (p: any) => p.lines.map((l: any) => l.data.text);
  // rename with an actor
  const rename = run({ ...before, title: 'Heroes', changedBy: 'p2' });
  assert.deepEqual(texts(rename), ['Mira renamed the conversation to “Heroes”']);
  assert.deepEqual(rename.threadUpdate, { changedBy: { __delete: true } });
  // added by the DM
  const add = run({ ...before, participantUids: [...before.participantUids, 'spec'], changedBy: 'dm' });
  assert.deepEqual(texts(add), ['Dmitri added Sid']);
  // removed by the DM, two at once
  const rem = run({ ...before, participantUids: ['dm', 'codm'], changedBy: 'dm' });
  assert.deepEqual(texts(rem), ['Dmitri removed Kael and Mira']);
  assert.deepEqual(rem.threadUpdate.departedNames, { p1: 'Kael', p2: 'Mira' });
  // a self-leave
  const leave = run({ ...before, participantUids: ['dm', 'p1', 'codm'], changedBy: 'p2' });
  assert.deepEqual(texts(leave), ['Mira left the conversation']);
  assert.deepEqual(leave.threadUpdate, { departedNames: { p2: 'Mira' }, changedBy: { __delete: true } });
  // no changedBy: the neutral wording
  const plain = run({ ...before, participantUids: ['dm', 'p1', 'codm', 'spec'], title: 'X' });
  assert.deepEqual(texts(plain), ['Mira left the conversation', 'Sid joined the conversation', 'Renamed to "X"']);
  // a changedBy that wasn't in the conversation before counts as none (never pinned on an outsider)
  const outsider = run({ ...before, title: 'Y', changedBy: 'spec' });
  assert.deepEqual(texts(outsider), ['Renamed to "Y"']);
  // the manager alone in the group adds someone
  const both = C.planThreadWritten({ cid: 'c1', tid: 'g1', before: thread('group', ['dm']), after: thread('group', ['dm', 'p1'], { changedBy: 'dm' }), campaign: CAMPAIGN, members: MEMBERS, eventId: 'e' });
  assert.deepEqual(texts(both), ['Dmitri added Kael']);
  assert.equal(C.changeActor(before, { changedBy: 'p1' }), 'p1');
  assert.equal(C.changeActor(before, { changedBy: 'nobody' }), null);
  assert.equal(C.changeActor(before, {}), null);
});

test('thread updated: departedNames forgets whoever is back in; a row-less removal keeps the name already written', () => {
  const before = thread('group', ['dm', 'p1'], { departedNames: { p2: 'Mira', gone: 'Tor' } });
  const back = C.planThreadWritten({ cid: 'c1', tid: 'g1', before, after: { ...before, participantUids: ['dm', 'p1', 'p2'] }, campaign: CAMPAIGN, members: MEMBERS, eventId: 'e' });
  assert.deepEqual(back.threadUpdate, { departedNames: { gone: 'Tor' } });
  // the member removal already wrote the name of a uid with no row: nothing more to write
  const members = { ...MEMBERS }; delete members.p1;
  const rowless = C.planThreadWritten({
    cid: 'c1', tid: 'g1', before: thread('group', ['dm', 'p1']), after: thread('group', ['dm'], { departedNames: { p1: 'Kael' } }),
    campaign: { ...CAMPAIGN, memberUids: ['dm'] }, members, eventId: 'e',
  });
  assert.equal(rowless.threadUpdate, null);
  assert.equal(rowless.lines.length, 0);
});

test('inbox rows carry departedNames, so /messages and the header name a member who left ("Mira (left)")', () => {
  // a group leave: the thread update adds Mira, and the remaining rows get the map as it will be
  const before = thread('group', ['dm', 'p1', 'p2']);
  const left = C.planThreadWritten({
    cid: 'c1', tid: 'g1', before, after: { ...before, participantUids: ['dm', 'p1'], changedBy: 'p2' },
    campaign: CAMPAIGN, members: MEMBERS, inboxRows: { dm: {}, p1: {} }, eventId: 'e',
  });
  assert.deepEqual(left.threadUpdate.departedNames, { p2: 'Mira' });
  assert.ok(left.inboxWrites.length > 0);
  assert.ok(left.inboxWrites.every((w: any) => w.data.departedNames?.p2 === 'Mira'));
  // a campaign kick: the removal already wrote the name on the thread; the rows copy it
  const members = { ...MEMBERS }; delete members.p1;
  const kicked = C.planThreadWritten({
    cid: 'c1', tid: 'direct__dm__p1', before: thread('direct', ['dm', 'p1']), after: thread('direct', ['dm'], { departedNames: { p1: 'Kael' } }),
    campaign: { ...CAMPAIGN, memberUids: ['dm'] }, members, inboxRows: { dm: {} }, eventId: 'e',
  });
  assert.equal(kicked.inboxWrites.find((w: any) => w.uid === 'dm')?.data.departedNames?.p1, 'Kael');
});

test('system lines never sort before the message they follow (whole-second event times)', () => {
  const last = new Date('2026-09-30T12:00:05.600Z');
  assert.equal(C.lineTime('2026-09-30T12:00:05Z', { lastMessageAt: last }), last.getTime() + 1);
  assert.equal(C.lineTime('2026-09-30T12:00:07Z', { lastMessageAt: last }), Date.parse('2026-09-30T12:00:07Z'));
  assert.equal(C.lineTime('2026-09-30T12:00:07Z', { lastMessageAt: null }), Date.parse('2026-09-30T12:00:07Z'));
  const before = thread('group', ['dm', 'p1']);
  const after = { ...before, participantUids: ['dm', 'p1', 'p2'], lastMessageAt: last };
  const plan = C.planThreadWritten({ cid: 'c1', tid: 'g1', before, after, campaign: CAMPAIGN, members: MEMBERS, eventId: 'e', eventTime: '2026-09-30T12:00:05Z' });
  assert.ok(plan.lines[0].data.createdAt.getTime() > last.getTime());
  const kicked = C.planThreadRemoval({ cid: 'c1', tid: 'g1', uid: 'p2', name: 'Mira', thread: after, eventId: 'e', eventTime: '2026-09-30T12:00:05Z' });
  assert.ok(kicked.line.data.createdAt.getTime() > last.getTime());
});

test('thread updated: a removed uid without a member row gets no line (onCampaignMemberDeleted writes it)', () => {
  const before = thread('direct', ['p1', 'p2']);
  const after = { ...before, participantUids: ['p1'] };
  const members = { ...MEMBERS }; delete members.p2;
  const plan = C.planThreadWritten({ cid: 'c1', tid: 'direct__p1__p2', before, after, campaign: { ...CAMPAIGN, memberUids: ['dm', 'p1'] }, members, inboxRows: { p1: {} }, eventId: 'e' });
  assert.equal(plan.lines.length, 0);
  assert.ok(plan.deletes.includes('users/p2/inbox/c1__direct__p1__p2'));
  assert.ok(plan.deletes.includes('users/p2/notifications/msg__c1__direct__p1__p2'));
  assert.deepEqual(plan.inboxWrites.map((w: any) => w.uid), ['p1']);
  // a late event never re-creates a row for someone a later change already removed
  const late = C.planThreadWritten({
    cid: 'c1', tid: 'g1', before: thread('group', ['dm', 'p1']), after: thread('group', ['dm', 'p1', 'p2']),
    fresh: thread('group', ['dm', 'p1']), campaign: CAMPAIGN, members: MEMBERS, inboxRows: { dm: {}, p1: {} }, eventId: 'e',
  });
  assert.deepEqual(late.inboxWrites.map((w: any) => w.uid), ['dm', 'p1']);
  assert.equal(late.lines[0].data.text, 'Mira joined the conversation');
});

test('thread deleted: recursive delete, the attachment prefix, every before-participant\'s row and bell', () => {
  const plan = C.planThreadWritten({ cid: 'c1', tid: 'g1', before: thread('group', ['dm', 'p1']), after: null, eventId: 'e' });
  assert.equal(plan.recursiveDelete, true);
  assert.equal(plan.storagePrefix, 'campaign-messages/c1/g1/');
  assert.deepEqual(plan.deletes, ['users/dm/inbox/c1__g1', 'users/dm/notifications/msg__c1__g1', 'users/p1/inbox/c1__g1', 'users/p1/notifications/msg__c1__g1']);
});

// ── 4. onCampaignMemberDeleted ──────────────────────────────────────────────────────────

test('member deleted: out of every conversation with a line; their rows and message bells go', () => {
  const threads = [{ id: 'g1', data: thread('group', ['dm', 'p2']) }, { id: 'direct__p1__p2', data: thread('direct', ['p1', 'p2']) }, { id: 'g9', data: thread('group', ['dm', 'p1']) }];
  const plan = C.planMemberDeleted({
    cid: 'c1', uid: 'p2', row: { username: 'Mira', role: 'player' }, campaign: { ...CAMPAIGN, memberUids: ['dm', 'p1'] },
    threads,
    inboxRows: [{ id: 'c1__g1', data: { campaignId: 'c1' } }, { id: 'c1__direct__p1__p2', data: { campaignId: 'c1' } }],
    bells: [{ id: 'msg__c1__g1', data: { campaignId: 'c1' } }, { id: 'other', data: { campaignId: 'c1' } }],
  });
  assert.equal(plan.name, 'Mira');
  assert.deepEqual(plan.threadIds, ['g1', 'direct__p1__p2']);
  assert.deepEqual(plan.deletes, ['users/p2/inbox/c1__g1', 'users/p2/inbox/c1__direct__p1__p2', 'users/p2/notifications/msg__c1__g1']);
  // each removal is planned over the fresh thread (the trigger's transaction), line + departedNames in one commit
  const db = fakeDb(Object.fromEntries(threads.map(t => [C.threadPath('c1', t.id), t.data])));
  for (const tid of plan.threadIds) {
    const r = C.planThreadRemoval({ cid: 'c1', tid, uid: 'p2', name: plan.name, thread: db.get(C.threadPath('c1', tid)), eventId: 'ev', eventTime: '2026-09-30T12:00:00Z' });
    db.update(C.threadPath('c1', tid), r.threadUpdate);
    db.set(r.line.path, r.line.data);
  }
  assert.deepEqual(db.get('campaigns/c1/threads/direct__p1__p2').participantUids, ['p1'], 'the direct keeps one participant (read-only through the rules)');
  assert.deepEqual(db.get('campaigns/c1/threads/g1').departedNames, { p2: 'Mira' });
  assert.equal(db.get('campaigns/c1/threads/g1/messages/sys-ev-left-campaign-p2').text, 'Mira left the campaign');
  // the second trigger (the memberUids change) for the same departure, and any retry: already out, no second line
  for (const tid of plan.threadIds) {
    assert.equal(C.planThreadRemoval({ cid: 'c1', tid, uid: 'p2', name: 'Mira', thread: db.get(C.threadPath('c1', tid)), eventId: 'other-event' }), null);
  }
  assert.equal(C.planMemberDeleted({ cid: 'c', uid: 'x', campaign: { kind: 'proving' } }).skip, 'proving');
});

test('member removed from memberUids: which uids left, and the name a row-less member is remembered by', () => {
  assert.deepEqual(C.memberUidsRemoved({ memberUids: ['dm', 'p1', 'p2', 'p3'] }, { memberUids: ['dm', 'p2'] }), ['p1', 'p3']);
  assert.deepEqual(C.memberUidsRemoved({ memberUids: ['dm'] }, { memberUids: ['dm', 'p1'] }), []);
  assert.deepEqual(C.memberUidsRemoved({}, { memberUids: [] }), []);
  // the row, else the owner's dmUsername, else the name their own inbox rows knew, else their profile
  assert.equal(C.departedNameFor({ uid: 'p1', row: { username: 'Kael' }, campaign: CAMPAIGN }), 'Kael');
  assert.equal(C.departedNameFor({ uid: 'dm', row: null, campaign: CAMPAIGN }), 'Dmitri');
  const rows = [{ id: 'c1__g1', data: { participantUids: ['dm', 'p3'], participantNames: ['Dmitri', 'Tor'] } }];
  assert.equal(C.departedNameFor({ uid: 'p3', row: null, campaign: CAMPAIGN, inboxRows: rows }), 'Tor');
  const formerRows = [{ id: 'c1__g1', data: { participantUids: ['dm', 'p3'], participantNames: ['Dmitri', 'Former member'] } }];
  assert.equal(C.departedNameFor({ uid: 'p3', row: null, campaign: CAMPAIGN, inboxRows: formerRows }), 'A member');
  assert.equal(C.departedNameFor({ uid: 'p3', row: null, campaign: CAMPAIGN, inboxRows: formerRows, profile: { username: 'tor99' } }), 'tor99');
  // the planner asks for the profile only when it knows nothing better
  const p = C.planMemberDeleted({ cid: 'c1', uid: 'p3', row: null, campaign: CAMPAIGN, threads: [{ id: 'g1', data: thread('group', ['dm', 'p3']) }], inboxRows: formerRows });
  assert.equal(p.name, null);
  assert.equal(C.planMemberDeleted({ cid: 'c1', uid: 'p3', row: null, campaign: CAMPAIGN, inboxRows: formerRows, profile: { username: null } }).name, 'A member');
  // a removal without a name still reads sensibly
  assert.equal(C.planThreadRemoval({ cid: 'c1', tid: 'g1', uid: 'p3', name: null, thread: thread('group', ['dm', 'p3']), eventId: 'e' }).line.data.text, 'A member left the campaign');
});

// ── 5. onCampaignMemberWritten ──────────────────────────────────────────────────────────

test('member written: the DM team conversation is created, then kept equal to the owner + co-DMs', () => {
  const now = new Date('2026-09-30T00:00:00Z');
  const created = C.planDmTeamSync({ cid: 'c1', campaign: CAMPAIGN, members: MEMBERS, dmteam: null, now });
  assert.deepEqual(created.create, {
    campaignId: 'c1', kind: 'dmteam', participantUids: ['dm', 'codm'], needsPlayerMessaging: false, title: null,
    createdBy: 'system', createdAt: now, lastMessageAt: null, lastMessage: null, messageCount: 0,
  });
  const promoted = { ...MEMBERS, p1: { ...MEMBERS.p1, role: 'co-dm' } };
  assert.deepEqual(C.planDmTeamSync({ cid: 'c1', campaign: CAMPAIGN, members: promoted, dmteam: { participantUids: ['dm', 'codm'] }, now }).update, { participantUids: ['dm', 'codm', 'p1'] });
  const demoted = { ...MEMBERS, codm: { ...MEMBERS.codm, role: 'player' } };
  assert.deepEqual(C.planDmTeamSync({ cid: 'c1', campaign: CAMPAIGN, members: demoted, dmteam: { participantUids: ['dm', 'codm'] }, now }).update, { participantUids: ['dm'] });
  assert.deepEqual(C.planDmTeamSync({ cid: 'c1', campaign: CAMPAIGN, members: MEMBERS, dmteam: { participantUids: ['codm', 'dm'] }, now }), { create: null, update: null });
  assert.deepEqual(C.planDmTeamSync({ cid: 'c1', campaign: { ...CAMPAIGN, kind: 'proving' }, members: MEMBERS, dmteam: null, now }), { create: null, update: null });
  // a co-DM row whose uid already left memberUids isn't on the team
  assert.deepEqual(C.dmTeamUids({ ...CAMPAIGN, memberUids: ['dm', 'p1'] }, MEMBERS), ['dm']);
});

test('member written: needsPlayerMessaging recomputed; a rejoin restores the directs named for them', () => {
  const promoted = { ...MEMBERS, p2: { ...MEMBERS.p2, role: 'co-dm' } };
  const threads = [
    { id: 'direct__p1__p2', data: thread('direct', ['p1', 'p2'], { needsPlayerMessaging: true }) },
    { id: 'gp', data: thread('group', ['p2', 'p1'], { needsPlayerMessaging: true, createdBy: 'p2' }) },
    { id: 'direct__dm__p2', data: thread('direct', ['dm', 'p2'], { needsPlayerMessaging: false }) },
    { id: 'dmteam', data: thread('dmteam', ['dm'], { createdBy: 'system' }) },
  ];
  const up = C.planMemberThreads({ cid: 'c1', uid: 'p2', campaign: CAMPAIGN, members: promoted, isCreate: false, memberThreads: threads });
  assert.deepEqual(up, [
    { path: 'campaigns/c1/threads/direct__p1__p2', data: { needsPlayerMessaging: false } },
    { path: 'campaigns/c1/threads/gp', data: { needsPlayerMessaging: false } },
  ]);
  // demoting back flips them again
  const down = C.planMemberThreads({
    cid: 'c1', uid: 'p2', campaign: CAMPAIGN, members: MEMBERS, isCreate: false,
    memberThreads: [{ id: 'direct__p1__p2', data: thread('direct', ['p1', 'p2'], { needsPlayerMessaging: false }) }],
  });
  assert.deepEqual(down, [{ path: 'campaigns/c1/threads/direct__p1__p2', data: { needsPlayerMessaging: true } }]);
  // rejoin: back into direct__p1__p2 (p1 still a member), not into direct__p2__zgone (other gone), not twice
  const rejoin = C.planMemberThreads({
    cid: 'c1', uid: 'p2', campaign: CAMPAIGN, members: MEMBERS, isCreate: true, memberThreads: [],
    directThreads: [
      { id: 'direct__p1__p2', data: thread('direct', ['p1'], { needsPlayerMessaging: true }) },
      { id: 'direct__p2__zgone', data: thread('direct', ['zgone'], { needsPlayerMessaging: true }) },
      { id: 'direct__dm__p2', data: thread('direct', ['dm', 'p2']) },
      { id: 'direct__dm__p1', data: thread('direct', ['dm']) },
    ],
  });
  assert.deepEqual(rejoin, [{ path: 'campaigns/c1/threads/direct__p1__p2', data: { participantUids: ['p1', 'p2'] } }]);
  assert.deepEqual(C.planMemberThreads({ cid: 'c1', uid: 'p2', campaign: { ...CAMPAIGN, kind: 'proving' }, members: MEMBERS, isCreate: true, directThreads: [{ id: 'direct__p1__p2', data: thread('direct', ['p1']) }] }), []);
});

// ── 6. onCampaignDeleted + storage bucket ───────────────────────────────────────────────

test('campaign deleted: every former member and conversation participant is swept', () => {
  assert.deepEqual(C.campaignCleanupUids({ memberUids: ['dm', 'p1'] }, [{ data: { participantUids: ['p1', 'left1'] } }, { data: { participantUids: ['system', 'dm'] } }]), ['dm', 'p1', 'left1']);
});

// ── 7. onMessageReportCreated ───────────────────────────────────────────────────────────

test('message report: the verified snapshot only for a current member in the conversation', () => {
  const t = thread('direct', ['dm', 'p1']);
  const m = msg('dm', { text: 'the real words', senderName: 'Kael', attachments: [{ path: 'p', name: 'map.png', contentType: 'image/png', size: 1 }], editedAt: new Date('2026-09-30T12:05:00Z') });
  const now = new Date('2026-09-30T13:00:00Z');
  const snap = C.planReportSnapshot({ reporterUid: 'p1', campaign: CAMPAIGN, thread: t, message: m, members: { dm: MEMBERS.dm }, now });
  assert.equal(snap.text, 'the real words');
  assert.equal(snap.senderUid, 'dm');
  assert.equal(snap.senderName, 'Dmitri', 'the member-row / owner name, not the claim on the message');
  assert.deepEqual(snap.attachmentNames, ['map.png']);
  assert.equal(snap.sentAt.toISOString(), '2026-09-30T12:00:00.000Z');
  assert.equal(snap.deleted, false);
  assert.equal(snap.editedAt.toISOString(), '2026-09-30T12:05:00.000Z');
  assert.equal(snap.verifiedAt, now);
  assert.equal(snap.error, undefined);
  // a member who isn't in the conversation, an ex-member still listed, an outsider: the error doc, no text
  for (const [uid, camp] of [['p2', CAMPAIGN], ['p1', { ...CAMPAIGN, memberUids: ['dm'] }], ['outsider', CAMPAIGN]] as const) {
    const e = C.planReportSnapshot({ reporterUid: uid, campaign: camp, thread: t, message: m, now });
    assert.deepEqual(e, { error: 'The reporter is not in this conversation.', verifiedAt: now }, uid);
  }
  assert.deepEqual(C.planReportSnapshot({ reporterUid: 'p1', campaign: CAMPAIGN, thread: t, message: null, now }), { error: 'The message was not found.', verifiedAt: now });
  assert.equal(C.planReportSnapshot({ reporterUid: 'p1', campaign: null, thread: t, message: m, now }).error, 'The reporter is not in this conversation.');
  // a roll message still tells the admin what it was
  assert.equal(C.planReportSnapshot({ reporterUid: 'p1', campaign: CAMPAIGN, thread: t, message: msg('dm', { kind: 'roll', text: '', roll: { expression: '1d20', dice: [3], modifier: 0, total: 3, label: 'Stealth' } }), now }).roll, 'Stealth: 1d20 = 3');
});

test('message report: where it points (parentId <cid>/<tid>, targetId the message)', () => {
  assert.deepEqual(C.parseReportTarget({ targetType: 'message', parentId: 'c1/direct__dm__p1', targetId: 'm1' }), { cid: 'c1', tid: 'direct__dm__p1', mid: 'm1' });
  assert.equal(C.parseReportTarget({ targetType: 'pack', parentId: 'c1/t', targetId: 'm1' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: 'c1', targetId: 'm1' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: 'c1/t/x', targetId: 'm1' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: 'c1/..', targetId: 'm1' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: 'c1/t', targetId: 'a/b' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: 'c1/t', targetId: '__x__' }), null);
  assert.equal(C.parseReportTarget({ targetType: 'message', parentId: null, targetId: 'm1' }), null);
  assert.equal(C.reportSnapshotPath('r1'), 'reports/r1/private/snapshot');
});

test('legacy DM notes: a line with a tone key is a door/monster line (the rules make the same call)', () => {
  assert.equal(C.isLegacyDmNote({ type: 'note', actorName: 'DM' }), true);
  assert.equal(C.isLegacyDmNote({ type: 'note', actorName: 'DM', tone: null }), false);
  assert.equal(C.isLegacyDmNote({ type: 'note', actorName: 'DM', tone: 'hit' }), false);
});

test('storage bucket: FIREBASE_CONFIG.storageBucket, else <project>.firebasestorage.app', () => {
  assert.equal(C.resolveBucketName({ FIREBASE_CONFIG: JSON.stringify({ projectId: 'p', storageBucket: 'p.appspot.com' }) }), 'p.appspot.com');
  assert.equal(C.resolveBucketName({ FIREBASE_CONFIG: JSON.stringify({ projectId: 'heroic4e-2cd02' }) }), 'heroic4e-2cd02.firebasestorage.app');
  assert.equal(C.resolveBucketName({ GCLOUD_PROJECT: 'x' }), 'x.firebasestorage.app');
  assert.equal(C.resolveBucketName({ FIREBASE_CONFIG: '/tmp/cfg.json' }, () => JSON.stringify({ storageBucket: 'f.firebasestorage.app' })), 'f.firebasestorage.app');
  assert.equal(C.resolveBucketName({ FIREBASE_CONFIG: '{not json' , GCLOUD_PROJECT: 'y' }), 'y.firebasestorage.app');
});

// ── Step 9: the legacy migration planner ────────────────────────────────────────────────

test('legacy migration: whispers, notes, private rolls and the dmteam backfill land where the plan says', () => {
  const ts = (iso: string) => new Date(iso);
  const campaign = { name: 'Old', dmUid: 'dm', dmUsername: 'Dmitri', memberUids: ['dm', 'codm', 'p1', 'p2'] };
  const members = { dm: { role: 'dm', username: 'Dmitri' }, codm: { role: 'co-dm', username: 'Cora' }, p1: { role: 'player', username: 'kaelplayer' }, p2: { role: 'player', username: 'mira' } };
  const characterNames = { p1: ['Kael Stormborn', 'Sam Brook'], p2: ['Mira Vale', 'Sam Hill'] };
  const log = (id: string, data: any) => ({ id, data: { type: 'chat', targetCharId: null, targetName: null, ...data } });
  const plan = C.planLegacyMigration({
    cid: 'cL', campaign, members, characterNames, now: ts('2026-09-30T00:00:00Z'),
    existingThreadIds: ['direct__dm__p1'],
    logEntries: [
      log('l1', { actorUid: 'p1', actorName: 'Kael', targetName: 'Mira', message: '[Whisper to Mira] meet me at the docks', timestamp: ts('2026-09-01T10:00:00Z') }),
      log('l2', { actorUid: 'dm', actorName: 'Dmitri', targetName: 'kaelplayer', message: '[Whisper to kaelplayer] you feel cold', timestamp: ts('2026-09-01T11:00:00Z') }),
      log('l3', { actorUid: 'p2', actorName: 'Mira', targetName: 'Bob', message: '[Whisper to Bob] hello?', timestamp: ts('2026-09-01T12:00:00Z') }),
      log('l4', { actorUid: 'p1', actorName: 'Kael', targetName: 'Kael Stormborn', message: '[Whisper to Kael Stormborn] note to self', timestamp: ts('2026-09-01T13:00:00Z') }),
      log('l5', { type: 'note', actorUid: 'dm', actorName: 'DM', message: 'The mayor is a vampire', timestamp: ts('2026-09-01T14:00:00Z') }),
      log('l6', { type: 'note', actorUid: 'dm', actorName: 'Goblin', message: 'The door opens.' }),
      log('l7', { actorUid: 'p1', actorName: 'Kael', message: 'hello table' }),
      log('l8', { actorUid: 'dm', actorName: 'Dmitri', targetName: 'Sam', message: '[Whisper to Sam] which one?', timestamp: ts('2026-09-01T15:00:00Z') }),
      log('l9', { actorUid: 'p2', actorName: 'Mira', targetName: 'Bob', message: '[Whisper to Bob] again', timestamp: ts('2026-09-01T16:00:00Z') }),
    ],
    diceDocs: [
      { id: 'd1', data: { rollerUid: 'p1', rollerName: 'Kael', expression: '1d20+5', results: [12], total: 17, label: 'Stealth', isPrivate: true, timestamp: ts('2026-09-02T00:00:00Z') } },
      { id: 'd2', data: { rollerUid: 'codm', rollerName: 'Cora', expression: '2d6', results: [3, 4], total: 7, label: null, isPrivate: true } },
      { id: 'd3', data: { rollerUid: 'p1', rollerName: 'Kael', expression: '1d20', results: [5], total: 5, isPrivate: false } },
      { id: 'd4', data: { rollerUid: 'p2', rollerName: 'Mira', expression: '1d20', results: [9], total: 9, isPrivate: true } },
    ],
  });
  assert.equal(plan.skip, null);
  assert.deepEqual(plan.counts, {
    whispersResolved: 2, whispersUnresolved: 4, notes: 1, rollsDmTeam: 1, rollsPlayer: 2,
    dmteamBackfill: 1, threadsCreated: 5, skipped: 0,
  });
  const where = Object.fromEntries(plan.messages.map((m: any) => [m.id, m.tid]));
  assert.equal(where['legacy-log-l1'], 'direct__p1__p2');
  assert.equal(where['legacy-log-l2'], 'direct__dm__p1');
  assert.equal(where['legacy-log-l3'], C.legacyWhisperGroupId('p2', 'Bob'));
  assert.equal(where['legacy-log-l9'], C.legacyWhisperGroupId('p2', 'Bob'), 'one group per sender and name');
  assert.equal(where['legacy-log-l4'], C.legacyWhisperGroupId('p1', 'Kael Stormborn'), 'self-targeted');
  assert.equal(where['legacy-log-l8'], C.legacyWhisperGroupId('dm', 'Sam'), 'ambiguous');
  assert.equal(where['legacy-log-l5'], 'dmteam');
  assert.equal(where['legacy-dice-d1'], 'direct__dm__p1');
  assert.equal(where['legacy-dice-d2'], 'dmteam');
  assert.equal(where['legacy-dice-d4'], 'direct__dm__p2');
  assert.ok(!('legacy-log-l6' in where) && !('legacy-log-l7' in where) && !('legacy-dice-d3' in where));
  const byId = Object.fromEntries(plan.messages.map((m: any) => [m.id, m]));
  const l1 = byId['legacy-log-l1'].data;
  assert.equal(l1.legacy, true); assert.equal(l1.text, 'meet me at the docks'); assert.equal(l1.senderUid, 'p1');
  assert.equal(l1.senderName, 'Kael'); assert.equal(l1.createdAt.toISOString(), '2026-09-01T10:00:00.000Z');
  assert.equal(l1.kind, 'text'); assert.equal(l1.deleted, false); assert.deepEqual(l1.reactions, {});
  assert.deepEqual(byId['legacy-dice-d1'].data.roll, { expression: '1d20+5', dice: [12], modifier: 5, total: 17, label: 'Stealth' });
  assert.equal(byId['legacy-dice-d1'].data.kind, 'roll');
  assert.equal(byId['legacy-dice-d1'].source, 'dice');
  assert.equal(byId['legacy-dice-d1'].sourceId, 'd1');
  assert.deepEqual(byId['legacy-dice-d2'].data.roll, { expression: '2d6', dice: [3, 4], modifier: 0, total: 7, label: null });
  const creates = Object.fromEntries(plan.threadCreates.map((t: any) => [t.tid, t.data]));
  assert.ok(!('direct__dm__p1' in creates), 'an existing conversation is reused, never overwritten');
  assert.deepEqual(creates.dmteam.participantUids, ['dm', 'codm']);
  assert.equal(creates.dmteam.createdBy, 'system');
  assert.deepEqual(creates.direct__p1__p2.participantUids, ['p1', 'p2']);
  assert.equal(creates.direct__p1__p2.needsPlayerMessaging, true);
  assert.equal(creates.direct__p1__p2.createdBy, 'p1');
  assert.equal(creates.direct__dm__p2.needsPlayerMessaging, false);
  const bob = creates[C.legacyWhisperGroupId('p2', 'Bob')];
  assert.equal(bob.kind, 'group'); assert.equal(bob.title, 'Whispers to Bob (old chat)');
  assert.deepEqual(bob.participantUids, ['p2']); assert.equal(bob.needsPlayerMessaging, true);
  assert.equal(creates[C.legacyWhisperGroupId('dm', 'Sam')].needsPlayerMessaging, false);
  for (const t of Object.values(creates) as any[]) {
    assert.deepEqual([t.lastMessageAt, t.lastMessage, t.messageCount], [null, null, 0]);
    assert.ok(!t.participantUids.includes(undefined));
  }
  // group ids never collide with direct / dmteam ids
  assert.ok(!/^(direct__|dmteam)/.test(C.legacyWhisperGroupId('p2', 'Bob')));
});

test('legacy migration: a departed sender, a proving run, and a campaign with nothing to move', () => {
  const campaign = { name: 'Old', dmUid: 'dm', dmUsername: 'Dmitri', memberUids: ['dm', 'p1'] };
  const members = { dm: { role: 'dm', username: 'Dmitri' }, p1: { role: 'player', username: 'kael' } };
  const plan = C.planLegacyMigration({
    cid: 'c', campaign, members, now: new Date(), existingThreadIds: ['dmteam'],
    logEntries: [{ id: 'w', data: { actorUid: 'gone', actorName: 'Ghost', message: '[Whisper to kael] boo', targetName: 'kael' } }],
    diceDocs: [{ id: 'd', data: { rollerUid: 'gone', rollerName: 'Ghost', expression: '1d4', results: [2], total: 2, isPrivate: true } }],
  });
  const creates = Object.fromEntries(plan.threadCreates.map((t: any) => [t.tid, t.data]));
  assert.deepEqual(creates['direct__gone__p1'].participantUids, ['p1'], "a departed sender's direct stays with the recipient");
  assert.deepEqual(creates['direct__dm__gone'].participantUids, ['dm']);
  assert.equal(plan.counts.dmteamBackfill, 0);
  assert.equal(C.planLegacyMigration({ cid: 'p', campaign: { ...campaign, kind: 'proving' }, members }).skip, 'proving');
  const empty = C.planLegacyMigration({ cid: 'c', campaign, members, existingThreadIds: ['dmteam'], logEntries: [], diceDocs: [] });
  assert.equal(empty.messages.length + empty.threadCreates.length, 0);
});
