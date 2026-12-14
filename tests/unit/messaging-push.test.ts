/**
 * Campaign messaging, 0.8.349 (plans/proving-grounds/lanes/m-msg-1103.md):
 *   - web push: who a new message alerts, what the alert says, which tokens die (functions/messagingPushCore.js),
 *     the device's opt-in state and the token doc (packages/client/src/utils/pushNotifications.ts), and the
 *     service worker's push / notificationclick handlers (packages/client/public/sw.js, run in a vm)
 *   - orphaned attachments: the sweep's candidates and verdicts (messagingPushCore.js) and the client's discard
 *     paths (packages/client/src/utils/messagingFiles.ts)
 *   - the DM handout share that now rides in the send's transaction: who gets added (materialGrantAdditions)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import * as push from '../../functions/messagingPushCore.js';
import {
  pushStateOf, messagingSenderIdFrom, isSafeInAppLink, isUsableToken, pushTokenFields, pushTokenStorageKey,
  pushStateText, pushStateChip, pushHideTextUpdate, readsPushHideText, PUSH_HIDE_TEXT_FIELD, type PushEnvironment,
} from '../../packages/client/src/utils/pushNotifications.js';
import { discardableAttachmentPaths, materialGrantAdditions } from '../../packages/client/src/utils/messagingFiles.js';

// ── Fixtures ────────────────────────────────────────────────────────────────────────────

const campaign = { name: 'Curse of Strahd', dmUid: 'dm', dmUsername: 'Dmitri', memberUids: ['dm', 'p1', 'p2', 'p3'] };
const members = { dm: { role: 'dm', username: 'Dmitri' }, p1: { role: 'player', username: 'Kael' } };
const group = { kind: 'group', title: 'Party', participantUids: ['dm', 'p1', 'p2', 'gone'] };
const direct = { kind: 'direct', title: null, participantUids: ['dm', 'p1'] };
const msg = (over: Record<string, unknown> = {}) => ({
  senderUid: 'p1', senderName: 'forged name', kind: 'text', text: 'hello there', attachments: [], mentions: [],
  deleted: false, ...over,
});
const tok = (id: string) => [{ id, token: id }];

// ── Push recipients and content ────────────────────────────────────────────────────────

test('push candidates: participants still in the campaign, never the sender; quiet messages push to nobody', () => {
  assert.deepEqual(push.pushCandidates({ thread: group, message: msg(), campaign }), ['dm', 'p2']);
  assert.deepEqual(push.pushCandidates({ thread: group, message: msg({ kind: 'system', senderUid: 'system' }), campaign }), []);
  assert.deepEqual(push.pushCandidates({ thread: group, message: msg({ legacy: true }), campaign }), []);
  assert.deepEqual(push.pushCandidates({ thread: null, message: msg(), campaign }), []);
});

test('planMessagePush: one send per token, muted skipped unless mentioned, a shared token sends once', () => {
  const plan = push.planMessagePush({
    cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg(), campaign, members,
    inboxRows: { p2: { muted: true } },
    tokensByUid: { dm: [{ id: 'tA', token: 'tA' }, { id: 'tB', token: 'tB' }], p2: tok('tC'), p1: tok('tSelf') },
  });
  assert.equal(plan.skip, null);
  assert.deepEqual(plan.sends.map(s => s.message.token), ['tA', 'tB']);
  assert.deepEqual(plan.sends.map(s => s.tokenPath), ['users/dm/pushTokens/tA', 'users/dm/pushTokens/tB']);

  const mentioned = push.planMessagePush({
    cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg({ mentions: ['p2'] }), campaign, members,
    inboxRows: { p2: { muted: true } }, tokensByUid: { p2: tok('tC') },
  });
  assert.deepEqual(mentioned.sends.map(s => s.uid), ['p2'], 'a mention gets through a mute, as with the bell');

  const dup = push.planMessagePush({
    cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg(), campaign, members,
    tokensByUid: { dm: tok('same'), p2: tok('same') },
  });
  assert.equal(dup.sends.length, 1, 'one device, one alert');

  for (const [message, skip] of [[msg({ kind: 'system', senderUid: 'system' }), 'quiet'], [msg({ deleted: true }), 'deleted']] as const) {
    assert.equal(push.planMessagePush({ cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message, campaign, tokensByUid: { dm: tok('t') } }).skip, skip);
  }
  assert.equal(push.planMessagePush({ cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg(), campaign, tokensByUid: {} }).skip, 'no-recipients');
  // a token id that can't be a path segment is never used
  assert.equal(push.planMessagePush({ cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg(), campaign, tokensByUid: { dm: [{ id: 'a/b', token: 'a/b' }] } }).sends.length, 0);
});

test('push content: campaign + conversation title, the member-row sender name, 100-character body, the thread link', () => {
  const g = push.pushContent({ cid: 'cA', tid: 'g1', thread: group, message: msg(), campaign, members });
  assert.equal(g.title, 'Curse of Strahd · Party');
  assert.equal(g.body, 'Kael: hello there', 'the member-row name, never the claim on the message');
  assert.equal(g.link, '/campaign/cA?tab=messages&thread=g1');
  assert.equal(g.tag, 'h4e-msg-cA-g1');

  const d = push.pushContent({ cid: 'cA', tid: 'direct__dm__p1', thread: direct, message: msg(), campaign, members });
  assert.equal(d.title, 'Curse of Strahd · Kael', 'a direct is titled by its sender');
  assert.equal(d.body, 'hello there');
  assert.equal(d.link, '/campaign/cA?tab=messages&thread=direct__dm__p1');

  const team = push.pushContent({ cid: 'cA', tid: 'dmteam', thread: { kind: 'dmteam', participantUids: ['dm'] }, message: msg({ senderUid: 'dm' }), campaign, members });
  assert.equal(team.title, 'Curse of Strahd · DM team');
  assert.equal(team.body, 'Dmitri: hello there');

  const long = push.pushContent({ cid: 'cA', tid: 'direct__dm__p1', thread: direct, message: msg({ text: 'x'.repeat(500) }), campaign, members });
  assert.equal(long.body.length, push.PUSH_BODY_MAX);
  assert.ok(long.body.endsWith('…'));

  const photo = push.pushContent({ cid: 'cA', tid: 'direct__dm__p1', thread: direct, message: msg({ text: '', attachments: [{ path: 'p', name: 'a.png', contentType: 'image/png' }] }), campaign, members });
  assert.equal(photo.body, '📷 Photo');
});

test('the FCM message is webpush data only, every value a string', () => {
  const content = push.pushContent({ cid: 'cA', tid: 'g1', thread: group, message: msg(), campaign, members });
  const m = push.fcmMessageFor('tok', content, { cid: 'cA', tid: 'g1', mid: 'm1' });
  assert.equal(m.token, 'tok');
  assert.equal(m.webpush.headers.Urgency, 'high');
  assert.equal(m.webpush.headers.TTL, String(push.PUSH_TTL_SECONDS));
  assert.equal(m.webpush.data.kind, 'h4e-message');
  for (const v of Object.values(m.webpush.data)) assert.equal(typeof v, 'string');
  assert.equal((m as Record<string, unknown>).notification, undefined, 'no notification block: sw.js renders the alert');
});

test('dead tokens: only not-registered / invalid tokens are deleted', () => {
  const sends = [{ tokenPath: 'users/a/pushTokens/1' }, { tokenPath: 'users/a/pushTokens/2' }, { tokenPath: 'users/b/pushTokens/3' }, { tokenPath: 'users/b/pushTokens/4' }];
  const responses = [
    { success: true },
    { success: false, error: { code: 'messaging/registration-token-not-registered' } },
    { success: false, error: { code: 'messaging/internal-error' } },
    { success: false, error: { code: 'messaging/invalid-registration-token' } },
  ];
  assert.deepEqual(push.deadTokenPaths(sends, responses), ['users/a/pushTokens/2', 'users/b/pushTokens/4']);
  assert.equal(push.isDeadTokenError('messaging/quota-exceeded'), false);
});

// ── Sweep ──────────────────────────────────────────────────────────────────────────────

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-11-03T12:00:00Z');
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();

test('sweep candidates: well-formed, older than a day, unstamped; grouped per conversation, oldest first', () => {
  const groups = push.sweepCandidates([
    { name: 'campaign-messages/cA/g1/u1/a.png', timeCreated: at(2 * DAY), metadata: { uploaderUid: 'p1' } },
    { name: 'campaign-messages/cA/g1/u2/b.png', timeCreated: at(3 * DAY), metadata: {} },
    { name: 'campaign-messages/cA/g1/u3/c.png', timeCreated: at(2 * DAY), metadata: { messageId: 'm9' } },   // stamped
    { name: 'campaign-messages/cA/g1/u4/d.png', timeCreated: at(DAY / 2), metadata: {} },                   // too young
    { name: 'campaign-messages/cB/t/u5/e.pdf', timeCreated: at(5 * DAY), metadata: {} },
    { name: 'campaign-messages/cA/g1/../x.png', timeCreated: at(5 * DAY), metadata: {} },                   // bad shape
    { name: 'campaign-messages/cA/g1/u6/sub/f.png', timeCreated: at(5 * DAY), metadata: {} },               // bad shape
    { name: 'map-backgrounds/u/x.png', timeCreated: at(5 * DAY), metadata: {} },                             // not ours
  ], NOW);
  assert.deepEqual(groups.map(g => `${g.cid}/${g.tid}`), ['cB/t', 'cA/g1']);
  assert.deepEqual(groups[1].objects.map(o => o.path), ['campaign-messages/cA/g1/u1/a.png', 'campaign-messages/cA/g1/u2/b.png']);
  assert.equal(groups[1].since, NOW - 3 * DAY);
  assert.equal(push.parseAttachmentObjectPath('campaign-messages/cA/g1/u1/a.png')?.fileName, 'a.png');
  assert.equal(push.parseAttachmentObjectPath('campaign-messages/cA/__x__/u1/a.png'), null);
});

test('sweep verdicts: referenced by a live message → stamped; soft-deleted, unreferenced or gone conversation → deleted', () => {
  const P = (u: string) => `campaign-messages/cA/g1/${u}/a.png`;
  const candidates = [{ path: P('u1') }, { path: P('u2') }, { path: P('u3') }, { path: 'campaign-messages/cA/OTHER/u4/a.png' }];
  const messages = [
    { id: 'm1', data: { deleted: false, attachments: [{ path: P('u1') }] } },
    { id: 'm2', data: { deleted: true, attachments: [{ path: P('u2') }] } },
    { id: 'm3', data: { deleted: false, attachments: [{ path: 'campaign-messages/cA/OTHER/u4/a.png' }] } },
  ];
  const plan = push.planAttachmentSweep({ cid: 'cA', tid: 'g1', candidates, threadExists: true, messages });
  assert.deepEqual(plan.stamp, [{ path: P('u1'), messageId: 'm1' }]);
  assert.deepEqual(plan.delete, [P('u2'), P('u3')], 'a path outside the conversation is neither stamped nor deleted');
  const gone = push.planAttachmentSweep({ cid: 'cA', tid: 'g1', candidates, threadExists: false, messages });
  assert.deepEqual(gone.stamp, []);
  assert.deepEqual(gone.delete, [P('u1'), P('u2'), P('u3')]);
});

// ── Client: the opt-in ─────────────────────────────────────────────────────────────────

test('push state: support, configuration, permission, worker, then the stored token', () => {
  const env = (over: Partial<PushEnvironment> = {}): PushEnvironment => ({
    hasNotification: true, hasServiceWorker: true, hasPushManager: true, permission: 'default', vapidKey: 'BK',
    hasApp: true, hasWorker: true, storedToken: null, ...over,
  });
  assert.equal(pushStateOf(env({ hasPushManager: false })), 'unsupported');
  assert.equal(pushStateOf(env({ vapidKey: '' })), 'unconfigured');
  assert.equal(pushStateOf(env({ hasApp: false })), 'unconfigured');
  assert.equal(pushStateOf(env({ permission: 'denied' })), 'denied');
  assert.equal(pushStateOf(env({ hasWorker: false })), 'no-worker');
  assert.equal(pushStateOf(env()), 'off');
  assert.equal(pushStateOf(env({ permission: 'granted' })), 'off', 'permission alone is not opting in');
  assert.equal(pushStateOf(env({ storedToken: 't' })), 'off', 'a stored token without permission is off');
  assert.equal(pushStateOf(env({ permission: 'granted', storedToken: 't' })), 'on');
  assert.equal(pushStateText('unconfigured'), null);
  assert.equal(pushStateText('unsupported'), null);
  assert.match(pushStateText('unsupported', true) ?? '', /Home Screen/);
});

test('sender id from the app id; token doc fields; safe in-app links; usable tokens', () => {
  assert.equal(messagingSenderIdFrom('1:733754592397:web:490faf82acf77eb1e826c4'), '733754592397');
  assert.equal(messagingSenderIdFrom(''), undefined);
  assert.equal(messagingSenderIdFrom('nonsense'), undefined);
  assert.deepEqual(pushTokenFields('tok', 'x'.repeat(300)), { token: 'tok', userAgent: 'x'.repeat(200) });
  assert.equal(pushTokenStorageKey('u1'), 'h4e.push.token.u1');
  assert.equal(isSafeInAppLink('/campaign/cA?tab=messages&thread=g1'), true);
  for (const bad of ['//evil.example/x', 'https://evil.example/', 'javascript:alert(1)', '/\\evil', '', null]) assert.equal(isSafeInAppLink(bad), false, String(bad));
  assert.equal(isUsableToken('abc:DEF_-1'), true);
  for (const bad of ['', 'a/b', '.', '..', '__x__', 7]) assert.equal(isUsableToken(bad), false, String(bad));
});

// ── Client: discard and the handout share ──────────────────────────────────────────────

test('discarded uploads: only this conversation, safe segments, once each', () => {
  const ok = 'campaign-messages/cA/g1/u1/a.png';
  assert.deepEqual(discardableAttachmentPaths('cA', 'g1', [
    { path: ok }, { path: ok }, { path: 'campaign-messages/cA/g2/u1/a.png' }, { path: 'campaign-messages/cA/g1/../g2/a.png' },
    { path: 'campaign-messages/cA/g1/' }, { path: 'campaign-messages/cA/g1/u\\a.png' }, { path: 7 }, {},
  ]), [ok]);
  assert.deepEqual(discardableAttachmentPaths('cA', 'g1', null), []);
});

test('handout grant: recipients not already on the list; never anything for a handout shared with all', () => {
  assert.deepEqual(materialGrantAdditions(['p1'], ['p1', 'p2', 'p2', '']), ['p2']);
  assert.deepEqual(materialGrantAdditions('all', ['p1']), []);
  assert.deepEqual(materialGrantAdditions(undefined, ['p1']), ['p1']);
  assert.deepEqual(materialGrantAdditions(['p1', 'p2'], ['p1', 'p2']), []);
});

test('the send writes the handout grant in the same transaction as the message, and no longer before it', () => {
  const src = readFileSync('packages/client/src/firebaseMessaging.ts', 'utf8');
  const fn = src.slice(src.indexOf('export async function sendMessage('), src.indexOf('function messageWrite('));
  assert.match(fn, /runTransaction\(/);
  assert.ok(fn.indexOf('tx.set(messageRef') < fn.indexOf('tx.update(materialRef'), 'the message and the grant share one commit');
  const pane = readFileSync('packages/client/src/components/messaging/ConversationPane.vue', 'utf8');
  assert.doesNotMatch(pane, /shareMaterialWith/, 'no access write ahead of the send');
  assert.match(pane, /conv\.send\(draft, grantMaterialTo\.length/);
});

// ── Service worker ─────────────────────────────────────────────────────────────────────

interface FakeClient { url: string; focused: boolean; visibilityState: string; posted: unknown[]; focus: () => Promise<void>; postMessage: (m: unknown) => void }

function loadWorker(clients: FakeClient[]) {
  const listeners: Record<string, (e: unknown) => void> = {};
  const shown: Array<{ title: string; options: Record<string, unknown> }> = [];
  const opened: string[] = [];
  const self = {
    location: { origin: 'https://heroic4e.com' },
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners[type] = fn; },
    registration: { showNotification: async (title: string, options: Record<string, unknown>) => { shown.push({ title, options }); } },
    clients: {
      matchAll: async () => clients,
      openWindow: async (u: string) => { opened.push(u); },
      claim: async () => {},
    },
    skipWaiting: async () => {},
  };
  vm.runInNewContext(readFileSync('packages/client/public/sw.js', 'utf8'), { self, caches: {}, fetch: () => {}, URL, Headers, Response, console });
  const fire = async (type: string, event: Record<string, unknown>) => {
    let p: Promise<unknown> = Promise.resolve();
    listeners[type]({ ...event, waitUntil: (x: Promise<unknown>) => { p = x; } });
    await p;
  };
  return { listeners, shown, opened, fire };
}
const client = (over: Partial<FakeClient> = {}): FakeClient => {
  const c: FakeClient = { url: 'https://heroic4e.com/characters', focused: false, visibilityState: 'hidden', posted: [], focus: async () => {}, postMessage: (m) => { c.posted.push(m); }, ...over };
  return c;
};
/** The worker runs in another realm: compare its objects as plain data. */
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const pushEvent = (payload: unknown) => ({ data: { json: () => payload } });
const fcmPayload = { from: '733754592397', priority: 'high', data: { kind: 'h4e-message', title: 'Curse of Strahd · Party', body: 'Kael: hi', link: '/campaign/cA?tab=messages&thread=g1', tag: 'h4e-msg-cA-g1' } };

test('sw push: an FCM data message becomes one notification with the conversation link', async () => {
  const w = loadWorker([client()]);
  assert.ok(w.listeners.push && w.listeners.notificationclick && w.listeners.fetch, 'the caching handlers are still there');
  await w.fire('push', pushEvent(fcmPayload));
  assert.equal(w.shown.length, 1);
  assert.equal(w.shown[0].title, 'Curse of Strahd · Party');
  assert.equal(w.shown[0].options.body, 'Kael: hi');
  assert.equal(w.shown[0].options.tag, 'h4e-msg-cA-g1');
  assert.deepEqual(plain(w.shown[0].options.data), { link: '/campaign/cA?tab=messages&thread=g1' });
});

test('sw push: nothing when a tab is in front, nothing for a push that is not ours, /messages for an unsafe link', async () => {
  const front = loadWorker([client({ focused: true, visibilityState: 'visible' })]);
  await front.fire('push', pushEvent(fcmPayload));
  assert.equal(front.shown.length, 0);
  const other = loadWorker([]);
  await other.fire('push', pushEvent({ data: { title: 'x' } }));
  await other.fire('push', { data: { json: () => { throw new Error('not json'); } } });
  assert.equal(other.shown.length, 0);
  const evil = loadWorker([]);
  await evil.fire('push', pushEvent({ data: { ...fcmPayload.data, link: 'https://evil.example/' } }));
  assert.deepEqual(plain(evil.shown[0].options.data), { link: '/messages' });
});

test('sw notificationclick: an open tab routes in place; no tab opens the conversation', async () => {
  const tab = client();
  const w = loadWorker([client({ url: 'https://elsewhere.example/' }), tab]);
  let closed = false;
  await w.fire('notificationclick', { notification: { close: () => { closed = true; }, data: { link: '/campaign/cA?tab=messages&thread=g1' } } });
  assert.ok(closed);
  assert.deepEqual(plain(tab.posted), [{ type: 'h4e:open-link', link: '/campaign/cA?tab=messages&thread=g1' }]);
  assert.deepEqual(w.opened, []);

  const none = loadWorker([]);
  await none.fire('notificationclick', { notification: { close: () => {}, data: { link: '//evil.example' } } });
  assert.deepEqual(none.opened, ['/messages']);
});

// ── Token ownership (functions/messagingJobs.js claimPushToken) ─────────────────────────

test('claimPushToken: the latest registration keeps a shared device, whichever trigger runs first', async () => {
  const { claimPushToken } = await import('../../functions/messagingJobs.js');
  const fakeDb = (rows: Array<{ uid: string; at: number }>) => {
    const live = new Set(rows.map(r => r.uid));
    return {
      live,
      collectionGroup: () => ({
        where: () => ({
          get: async () => ({
            docs: rows.filter(r => live.has(r.uid)).map(r => ({
              get: (k: string) => (k === 'updatedAt' ? new Date(r.at) : 'tok'),
              ref: { parent: { parent: { id: r.uid } }, delete: async () => { live.delete(r.uid); } },
            })),
          }),
        }),
      }),
    };
  };
  const rows = [{ uid: 'old', at: 1000 }, { uid: 'new', at: 2000 }];
  for (const order of [['old', 'new'], ['new', 'old']]) {
    const db = fakeDb(rows);
    for (const uid of order) await claimPushToken({ db, uid, token: 'tok', updatedAt: new Date(rows.find(r => r.uid === uid)!.at) });
    assert.deepEqual([...db.live], ['new'], `order ${order.join(' then ')}`);
  }
  const tie = fakeDb([{ uid: 'a', at: 5 }, { uid: 'b', at: 5 }]);
  await claimPushToken({ db: tie, uid: 'a', token: 'tok', updatedAt: new Date(5) });
  await claimPushToken({ db: tie, uid: 'b', token: 'tok', updatedAt: new Date(5) });
  assert.deepEqual([...tie.live], ['b'], 'a tie keeps exactly one (the larger uid)');
});

// ── 0.8.351 (O-OPS-A, decision 25): hide message text, per-conversation push mute, old markers, the VTT chip ──

test('0.8.351 hide message text: that recipient gets only the sender and "New message"; the others the full alert', () => {
  const plan = push.planMessagePush({
    cid: 'cA', tid: 'g1', mid: 'm1', thread: group, message: msg({ text: 'the secret door is behind the tapestry' }),
    campaign, members, tokensByUid: { dm: tok('tDm'), p2: tok('tP2') }, prefsByUid: { p2: { hideText: true } },
  });
  const byTok = Object.fromEntries(plan.sends.map(s => [s.message.token, s.message.webpush.data]));
  assert.equal(byTok.tP2.body, 'New message');
  assert.equal(byTok.tP2.title, 'Kael', 'the member-row name, not the forged one; no campaign or group name');
  assert.ok(!JSON.stringify(byTok.tP2).includes('tapestry') && !JSON.stringify(byTok.tP2).includes('Curse of Strahd'));
  assert.equal(byTok.tP2.link, '/campaign/cA?tab=messages&thread=g1', 'the click still opens the conversation');
  assert.equal(byTok.tP2.tag, byTok.tDm.tag, 'same tag: alerts still collapse per conversation');
  assert.ok(byTok.tDm.body.includes('tapestry'), 'a recipient who did not hide text is unchanged');
  assert.equal(push.hidesPushText({ pushHideText: true }), true);
  assert.equal(push.hidesPushText({ pushHideText: 'yes' }), false);
  assert.equal(push.hidesPushText(null), false);
  const anon = push.pushContentHidden({ cid: 'cA', tid: 'g1', message: msg({ senderUid: 'nobody', senderName: '' }), campaign, members: {} });
  assert.equal(anon.title, 'Heroic 4e');
});

test('0.8.351 per-conversation push mute: no device alert at all, even for a mention; the bell mute stays as before', () => {
  const base = { cid: 'cA', tid: 'g1', mid: 'm1', thread: group, campaign, members, tokensByUid: { dm: tok('tDm'), p2: tok('tP2') } };
  const muted = push.planMessagePush({ ...base, message: msg({ mentions: ['p2'] }), inboxRows: { p2: { pushMuted: true } } });
  assert.deepEqual(muted.sends.map(s => s.uid), ['dm']);
  const only = push.planMessagePush({ ...base, message: msg(), inboxRows: { dm: { pushMuted: true }, p2: { pushMuted: true } } });
  assert.equal(only.skip, 'push-muted');
  assert.deepEqual(only.sends, []);
  const bellMute = push.planMessagePush({ ...base, message: msg({ mentions: ['p2'] }), inboxRows: { p2: { muted: true, pushMuted: false } } });
  assert.deepEqual(bellMute.sends.map(s => s.uid), ['dm', 'p2'], 'the bell mute still lets a mention through');
});

test('0.8.351 old push markers: only the marker shape, only older than seven days', () => {
  const now = Date.UTC(2026, 10, 20);
  const day = 24 * 3600 * 1000;
  assert.equal(push.isPushMarkerPath('campaigns/cA/threads/g1/pushed/m1'), true);
  for (const p of ['campaigns/cA/threads/g1/messages/m1', 'campaigns/cA/pushed/m1', 'users/u/pushed/m1',
    'campaigns/cA/threads/g1/pushed/m1/x', 'campaigns/cA/threads/../pushed/m1', 'campaigns\\cA/threads/g1/pushed/m1', null]) {
    assert.equal(push.isPushMarkerPath(p), false, String(p));
  }
  const docs = [
    { path: 'campaigns/cA/threads/g1/pushed/old', at: new Date(now - 8 * day) },
    { path: 'campaigns/cA/threads/g1/pushed/edge', at: new Date(now - 7 * day) },
    { path: 'campaigns/cA/threads/g1/pushed/young', at: new Date(now - 6 * day) },
    { path: 'campaigns/cA/threads/g1/pushed/notime', at: null },
    { path: 'campaigns/cA/threads/g1/messages/old', at: new Date(now - 30 * day) },
    { path: 'campaigns/cA/threads/g1/pushed/ts', at: { seconds: (now - 9 * day) / 1000, nanoseconds: 0 } },
  ];
  assert.deepEqual(push.planPushMarkerSweep(docs, new Date(now)), [
    'campaigns/cA/threads/g1/pushed/old', 'campaigns/cA/threads/g1/pushed/edge',
    'campaigns/cA/threads/g1/pushed/notime', 'campaigns/cA/threads/g1/pushed/ts',
  ]);
  assert.equal(push.PUSH_MARKER_MAX_AGE_MS, 7 * day);
});

test('0.8.351 the VTT chip: On / Off / Blocked, nothing without web push; the hide-text write', () => {
  assert.equal(pushStateChip('on')?.label, 'On');
  assert.equal(pushStateChip('off')?.label, 'Off');
  assert.equal(pushStateChip('denied')?.label, 'Blocked');
  assert.equal(pushStateChip('denied')?.tone, 'blocked');
  assert.equal(pushStateChip('no-worker')?.label, 'Off');
  for (const s of ['unsupported', 'unconfigured', null] as const) assert.equal(pushStateChip(s), null, String(s));
  assert.deepEqual(pushHideTextUpdate(true), { pushHideText: true });
  assert.deepEqual(pushHideTextUpdate(false), { pushHideText: false });
  assert.equal(PUSH_HIDE_TEXT_FIELD, push.PUSH_HIDE_TEXT_FIELD, 'client and function read the same field');
  assert.equal(readsPushHideText({ pushHideText: true }), true);
  assert.equal(readsPushHideText({}), false);
  assert.equal(readsPushHideText(null), false);
});

test('0.8.351 wiring: rules let the owner flip pushMuted; the marker index; the daily sweep; the compact panel', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const inbox = rules.slice(rules.indexOf('match /inbox/{rowId}'), rules.indexOf('match /pushTokens/{tokenId}'));
  assert.match(inbox, /hasOnly\(\['muted', 'hidden', 'pushMuted', 'unread', 'mentioned'\]\)/);
  assert.match(inbox, /request\.resource\.data\.get\('pushMuted', false\) is bool/);
  const idx = JSON.parse(readFileSync(new URL('../../firestore.indexes.json', import.meta.url), 'utf8'));
  const pushed = idx.fieldOverrides.find((o: { collectionGroup: string; fieldPath: string }) => o.collectionGroup === 'pushed' && o.fieldPath === 'at');
  assert.ok(pushed?.indexes.some((i: { queryScope: string; order: string }) => i.queryScope === 'COLLECTION_GROUP' && i.order === 'ASCENDING'));
  const fn = readFileSync(new URL('../../functions/messaging.js', import.meta.url), 'utf8');
  const sweep = fn.slice(fn.indexOf('export const sweepMessageAttachments'));
  assert.ok(sweep.indexOf('runAttachmentSweep(') > 0 && sweep.indexOf('runPushMarkerSweep(') > sweep.indexOf('runAttachmentSweep('));
  assert.match(fn, /console\.log\('messaging: push', \{ skip: r\.skip \?\? null,/);
  const jobs = readFileSync(new URL('../../functions/messagingJobs.js', import.meta.url), 'utf8');
  assert.match(jobs, /collectionGroup\('pushed'\)\.where\('at', '<', cutoff\)\.orderBy\('at'\)/);
  const view = readFileSync(new URL('../../packages/client/src/components/messaging/MessagesView.vue', import.meta.url), 'utf8');
  assert.match(view, /<PushOptIn :compact="compact" \/>/);
  const opt = readFileSync(new URL('../../packages/client/src/components/messaging/PushOptIn.vue', import.meta.url), 'utf8');
  assert.match(opt, /v-if="compact && chip"/);
  assert.match(opt, /data-test="push-hide-text"/);
  const settings = readFileSync(new URL('../../packages/client/src/components/messaging/ConversationSettings.vue', import.meta.url), 'utf8');
  assert.match(settings, /data-test="push-mute"[^>]*:checked="row\?\.pushMuted === true"/);
});
