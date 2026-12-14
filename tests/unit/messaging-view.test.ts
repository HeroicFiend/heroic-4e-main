/**
 * Campaign messaging (plans/messaging/MESSAGING-PLAN.md) — the messaging UI's pure logic
 * (packages/client/src/utils/messagingView.ts): list rows, grouping and filters, the merged timeline with
 * optimistic sends, read receipts, the typing line, reactions, search paging, @mentions, names resolved from uids
 * (never the stored senderName first; departedNames for people who left), the reply chip's live state, the admin
 * page's reported-message view, and the per-account optimistic sends. Plus source guards for the C1 / C3 contracts
 * with the rules and functions.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  toMillis, threadTitle, itemsFromThreads, itemsFromInbox, sortItems, filterItems, unreadBadge, groupByCampaign,
  mergeConversation, mergeOlder, receiptFor, nextTypingState, typingLabel, typingActive,
  reactionChips, reactionToggle, applyReaction, messageMatches, findMatches, loadUntil, splitHighlight,
  mentionQueryAt, mentionCandidates, insertMention, replyRefFor,
  displayName, leftName, departedNamesOf, replyViewFor, messageReportView, pendingSendKey, createPendingSends,
  FORMER_MEMBER, NAME_PENDING, REPORT_OWNER_ONLY,
  type ConversationMessage, type PendingSend,
} from '../../packages/client/src/utils/messagingView.js';

const ts = (ms: number) => ({ toMillis: () => ms });

function msg(id: string, at: number | null, over: Record<string, unknown> = {}): any {
  return {
    id, senderUid: 'a', senderName: 'Ann', createdAt: at == null ? null : ts(at), kind: 'text', text: `m ${id}`,
    attachments: [], share: null, roll: null, replyTo: null, mentions: [], reactions: {}, editedAt: null, deleted: false,
    ...over,
  };
}

const names: Record<string, string> = { me: 'Mira', a: 'Ann', b: 'Bo', c: 'Cy', dm: 'The DM' };
const nameOf = (u: string) => names[u] ?? 'A former member';

test('toMillis reads Timestamps, {seconds}, Dates and numbers; null stays null', () => {
  assert.equal(toMillis(ts(5)), 5);
  assert.equal(toMillis({ seconds: 2, nanoseconds: 5_000_000 }), 2005);
  assert.equal(toMillis(new Date(7)), 7);
  assert.equal(toMillis(9), 9);
  assert.equal(toMillis(null), null);
  assert.equal(toMillis(undefined), null);
});

test('titles: group title, DM team, the other person, a former member', () => {
  assert.equal(threadTitle('group', 'Night watch', ['Ann']), 'Night watch');
  assert.equal(threadTitle('group', '  ', ['Ann', 'Bo']), 'Ann, Bo');
  assert.equal(threadTitle('dmteam', null, ['Ann']), 'DM team');
  assert.equal(threadTitle('direct', null, ['Ann']), 'Ann');
  assert.equal(threadTitle('direct', null, []), 'A former member');
});

test('campaign list rows: threads joined with inbox rows; a left direct still names the other person', () => {
  const threads: any[] = [
    { id: 'direct__a__me', campaignId: 'c1', kind: 'direct', participantUids: ['a', 'me'], title: null, createdBy: 'me', createdAt: ts(1),
      lastMessageAt: ts(50), lastMessage: { id: 'x', senderUid: 'a', senderName: 'Ann', preview: 'hi', kind: 'text' }, needsPlayerMessaging: false, messageCount: 1 },
    { id: 'g1', campaignId: 'c1', kind: 'group', participantUids: ['me', 'a', 'b'], title: 'Watch', createdBy: 'me', createdAt: ts(60),
      lastMessageAt: null, lastMessage: null, needsPlayerMessaging: false, messageCount: 0 },
    { id: 'direct__me__zz', campaignId: 'c1', kind: 'direct', participantUids: ['me'], title: null, createdBy: 'me', createdAt: ts(2),
      lastMessageAt: ts(10), lastMessage: { id: 'y', senderUid: 'me', senderName: 'Mira', preview: 'bye', kind: 'text' }, needsPlayerMessaging: true, messageCount: 3 },
  ];
  const rows: Record<string, any> = {
    'direct__a__me': { campaignId: 'c1', campaignName: 'Strahd', threadId: 'direct__a__me', unread: 2, mentioned: true, muted: false, hidden: false },
  };
  const items = itemsFromThreads(threads, tid => rows[tid] ?? null, 'me', nameOf, 'Fallback');
  const direct = items.find(i => i.tid === 'direct__a__me')!;
  assert.equal(direct.title, 'Ann');
  assert.equal(direct.key, 'c1__direct__a__me');
  assert.equal(direct.unread, 2);
  assert.equal(direct.mentioned, true);
  assert.equal(direct.campaignName, 'Strahd');
  assert.equal(direct.lastSenderName, 'Ann');
  const group = items.find(i => i.tid === 'g1')!;
  assert.equal(group.title, 'Watch');
  assert.equal(group.subtitle, 'Ann, Bo');
  assert.equal(group.hasRow, false);
  assert.equal(group.lastAt, 60, 'no message yet: sorted by creation');
  assert.equal(group.campaignName, 'Fallback');
  const left = items.find(i => i.tid === 'direct__me__zz')!;
  assert.equal(left.title, 'A former member');
  assert.equal(left.readOnly, true);
  assert.equal(left.lastSenderName, 'You');
  assert.deepEqual(sortItems(items).map(i => i.tid), ['g1', 'direct__a__me', 'direct__me__zz']);
});

test('inbox rows: the other people, not you; flags carried', () => {
  const rows: any[] = [
    { id: 'c1__t1', campaignId: 'c1', campaignName: 'Strahd', threadId: 't1', kind: 'group', title: null,
      participantUids: ['me', 'a', 'b'], participantNames: ['Mira', 'Ann', 'Bo'], lastMessageAt: ts(9),
      preview: 'yo', lastSenderName: 'Ann', unread: 3, mentioned: false, muted: true, hidden: false },
    { id: 'c2__direct__me__a', campaignId: 'c2', campaignName: 'Tomb', threadId: 'direct__a__me', kind: 'direct', title: null,
      participantUids: ['a', 'me'], participantNames: ['Ann', 'Mira'], lastMessageAt: ts(20),
      preview: 'hey', lastSenderName: 'Ann', unread: 1, mentioned: false, muted: false, hidden: true },
  ];
  const items = itemsFromInbox(rows, 'me');
  assert.equal(items[0].title, 'Ann, Bo');
  assert.equal(items[0].muted, true);
  assert.equal(items[1].title, 'Ann');
  assert.equal(items[1].hidden, true);
  assert.equal(items[1].readOnly, false);
});

test('filter, badges and grouping by campaign', () => {
  const base = { cid: 'c1', campaignName: 'Strahd', kind: 'direct' as const, subtitle: '', preview: '', lastSenderName: '',
    mentioned: false, muted: false, hidden: false, hasRow: true, readOnly: false };
  const items = [
    { ...base, key: 'c1__a', tid: 'a', title: 'Ann', lastAt: 10, unread: 2 },
    { ...base, key: 'c2__b', tid: 'b', cid: 'c2', campaignName: 'Tomb', title: 'Bo', lastAt: 30, unread: 1, muted: true },
    { ...base, key: 'c1__c', tid: 'c', title: 'Cy', lastAt: 20, unread: 4, muted: true, mentioned: true, preview: 'dragon' },
  ];
  assert.deepEqual(filterItems(items, 'drag').map(i => i.tid), ['c']);
  assert.deepEqual(filterItems(items, 'tomb').map(i => i.tid), ['b']);
  assert.deepEqual(filterItems(items, '').length, 3);
  assert.deepEqual(unreadBadge(items[0]), { count: 2, dot: false });
  assert.deepEqual(unreadBadge(items[1]), { count: 0, dot: true }, 'muted: a dot, not a count');
  assert.deepEqual(unreadBadge(items[2]), { count: 4, dot: false }, 'muted but mentioned counts');
  const groups = groupByCampaign(items);
  assert.deepEqual(groups.map(g => g.campaignId), ['c2', 'c1'], 'newest activity first');
  assert.deepEqual(groups[1].items.map(i => i.tid), ['c', 'a']);
  assert.equal(groups[1].unread, 6);
  assert.equal(groups[0].unread, 0);
});

test('timeline: live wins over older pages; a landed send never shows twice or as failed', () => {
  const older = [msg('1', 100), msg('2', 200, { text: 'old copy' })];
  const live = [msg('2', 200, { text: 'live copy' }), msg('3', 300), msg('p1', null, { senderUid: 'me' })];
  const pending: PendingSend[] = [
    { id: 'p1', message: msg('p1', null), draft: { kind: 'text', text: 'x' }, status: 'sending', error: null, queuedAt: 1000 },
    { id: 'p2', message: msg('p2', null), draft: { kind: 'text', text: 'y' }, status: 'failed', error: 'Not sent.', queuedAt: 2000 },
    { id: '3', message: msg('3', null), draft: { kind: 'text', text: 'z' }, status: 'failed', error: 'Not sent.', queuedAt: 500 },
  ];
  const out = mergeConversation(older, live, pending);
  assert.deepEqual(out.map(m => m.id), ['1', '2', '3', 'p1', 'p2']);
  assert.equal(out[1].text, 'live copy');
  assert.equal(out[2].status, 'sent', 'the server has #3: the stale failure is ignored');
  assert.equal(out[3].status, 'sending');
  assert.equal(out[4].status, 'failed');
  assert.equal(out[4].error, 'Not sent.');
});

test('older live ranges merge de-duplicated and oldest first (a fold overlaps the ranges it replaces)', () => {
  assert.deepEqual(mergeOlder([msg('5', 50)], [msg('1', 100), msg('5', 50)]).map(m => m.id), ['5', '1']);
  // a range's newer copy of a message wins over an older copy with the same id
  const edited = { ...msg('1', 100), text: 'edited' };
  assert.equal(mergeOlder([], [msg('1', 100), edited]).find(m => m.id === '1')?.text, 'edited');
});

function conv(list: any[]): ConversationMessage[] {
  return mergeConversation([], list, []);
}

test('receipts: "Seen" in a direct once the other read reaches your last message', () => {
  const messages = conv([msg('1', 100, { senderUid: 'a' }), msg('2', 200, { senderUid: 'me' }), msg('3', 300, { senderUid: 'me' })]);
  const base = { kind: 'direct' as const, myUid: 'me', messages, participantUids: ['me', 'a'], nameOf };
  assert.equal(receiptFor({ ...base, reads: [] }), null);
  assert.equal(receiptFor({ ...base, reads: [{ uid: 'a', lastReadAt: ts(250), lastReadMessageId: '2' }] }), null, 'read up to #2 only');
  const seen = receiptFor({ ...base, reads: [{ uid: 'a', lastReadAt: ts(350), lastReadMessageId: '3' }] });
  assert.deepEqual(seen, { messageId: '3', label: 'Seen', names: ['Ann'] });
  // an id outside the loaded window falls back to the time
  assert.equal(receiptFor({ ...base, reads: [{ uid: 'a', lastReadAt: ts(400), lastReadMessageId: 'zzz' }] })?.label, 'Seen');
  // your own read never counts
  assert.equal(receiptFor({ ...base, reads: [{ uid: 'me', lastReadAt: ts(999), lastReadMessageId: '3' }] }), null);
});

test('receipts: "Seen by N" with names in a group; everyone when all have', () => {
  const messages = conv([msg('1', 100, { senderUid: 'me' })]);
  const base = { kind: 'group' as const, myUid: 'me', messages, participantUids: ['me', 'a', 'b'], nameOf };
  const one = receiptFor({ ...base, reads: [{ uid: 'a', lastReadAt: ts(150), lastReadMessageId: '1' }] });
  assert.deepEqual(one, { messageId: '1', label: 'Seen by 1', names: ['Ann'] });
  const all = receiptFor({ ...base, reads: [
    { uid: 'a', lastReadAt: ts(150), lastReadMessageId: '1' }, { uid: 'b', lastReadAt: ts(160), lastReadMessageId: '1' },
  ] });
  assert.equal(all?.label, 'Seen by everyone');
  assert.deepEqual(all?.names, ['Ann', 'Bo']);
  // a pending send is not "your last message" yet
  const pendingOnly = mergeConversation([], [], [{ id: 'p', message: msg('p', null, { senderUid: 'me' }), draft: { kind: 'text', text: 'x' }, status: 'sending', error: null, queuedAt: 1 }]);
  assert.equal(receiptFor({ ...base, messages: pendingOnly, reads: [] }), null);
});

test('typing: shown for 6 s after THIS client sees the signal change; stale docs ignored; never yourself', () => {
  const now = 1_000_000;
  let s = nextTypingState({}, [{ uid: 'a', at: new Date(now - 1000) }, { uid: 'b', at: new Date(now - 60_000) }, { uid: 'me', at: new Date(now) }], now);
  assert.equal(typingLabel(s, now, 'me', nameOf), 'Ann is typing…', 'b is an old doc; me is me');
  assert.equal(typingLabel(s, now + 6500, 'me', nameOf), null, 'expired after 6 s');
  // b writes again: its time changed, so it's live from now (clock skew doesn't matter)
  s = nextTypingState(s, [{ uid: 'a', at: new Date(now - 1000) }, { uid: 'b', at: new Date(now - 55_000) }], now + 1000);
  assert.equal(typingLabel(s, now + 1000, 'me', nameOf), 'Ann and Bo are typing…');
  assert.equal(typingActive(s, now + 1000, 'me'), true);
  s = nextTypingState(s, [{ uid: 'a', at: new Date(now + 1) }, { uid: 'b', at: new Date(now + 2) }, { uid: 'c', at: new Date(now + 3) }], now + 2000);
  assert.equal(typingLabel(s, now + 2000, 'me', nameOf), 'Several people are typing…');
  s = nextTypingState(s, [], now + 2100);
  assert.equal(typingLabel(s, now + 2100, 'me', nameOf), null, 'removed docs drop out');
  assert.equal(typingActive(s, now + 2100, 'me'), false);
});

test('reactions: chips in the fixed order, yours marked, toggling only your uid', () => {
  const reactions = { heart: ['a', 'me'], up: ['b'], sad: [] } as any;
  const chips = reactionChips(reactions, 'me', nameOf);
  assert.deepEqual(chips.map(c => c.key), ['up', 'heart']);
  assert.equal(chips[1].mine, true);
  assert.equal(chips[1].count, 2);
  assert.deepEqual(chips[1].names, ['Ann', 'You']);
  assert.equal(reactionToggle(reactions, 'heart', 'me'), false, 'already there: remove');
  assert.equal(reactionToggle(reactions, 'd20', 'me'), true);
  assert.deepEqual(applyReaction(reactions, 'heart', 'me', false).heart, ['a']);
  assert.deepEqual(applyReaction(reactions, 'up', 'me', true).up, ['b', 'me']);
  assert.deepEqual(applyReaction(reactions, 'up', 'me', true).heart, ['a', 'me'], "others' reactions untouched");
  assert.deepEqual(applyReaction(undefined, 'wow', 'me', true), { wow: ['me'] });
});

test('search: matches text, shares, rolls and file names; never deleted messages; newest first', () => {
  const list = conv([
    msg('1', 100, { text: 'The Dragon sleeps' }),
    msg('2', 200, { kind: 'share', text: '', share: { type: 'entry', id: 'e', title: 'Dragon Breath', sub: 'Power' } }),
    msg('3', 300, { deleted: true, text: '' }),
    msg('4', 400, { attachments: [{ path: 'p', name: 'dragon-map.png', contentType: 'image/png', size: 5 }], text: '' }),
    msg('5', 500, { kind: 'roll', text: '', roll: { expression: '1d20+5', dice: [12], modifier: 5, total: 17, label: 'Dragon save' } }),
  ]);
  assert.deepEqual(findMatches(list, 'dragon'), ['5', '4', '2', '1']);
  assert.equal(messageMatches(msg('x', 1, { deleted: true, text: 'dragon' }), 'dragon'), false);
  assert.deepEqual(findMatches(list, '   '), []);
});

test('search paging: keeps loading older pages until found, stops at the start or when a page adds nothing', async () => {
  let loaded = 1; const total = 5; let calls = 0;
  const found = await loadUntil(() => loaded >= 4, {
    atStart: () => loaded >= total, count: () => loaded, loadOlder: async () => { calls++; loaded++; },
  });
  assert.equal(found, true);
  assert.equal(calls, 3);

  loaded = 1; calls = 0;
  const miss = await loadUntil(() => false, {
    atStart: () => loaded >= total, count: () => loaded, loadOlder: async () => { calls++; loaded++; },
  });
  assert.equal(miss, false);
  assert.equal(calls, 4, 'stopped at the start');

  calls = 0;
  const stuck = await loadUntil(() => false, { atStart: () => false, count: () => 3, loadOlder: async () => { calls++; } });
  assert.equal(stuck, false);
  assert.equal(calls, 1, 'a page that adds nothing (offline) ends the loop');
});

test('highlight splits text around hits without losing characters', () => {
  assert.deepEqual(splitHighlight('Dragon and dragon', 'dragon'), [
    { text: 'Dragon', hit: true }, { text: ' and ', hit: false }, { text: 'dragon', hit: true },
  ]);
  assert.deepEqual(splitHighlight('abc', ''), [{ text: 'abc', hit: false }]);
  assert.equal(splitHighlight('a<b>c', 'b').map(p => p.text).join(''), 'a<b>c');
});

test('@mentions: the partial at the caret, candidates without you, insertion', () => {
  assert.deepEqual(mentionQueryAt('hi @mi', 6), { start: 3, query: 'mi' });
  assert.deepEqual(mentionQueryAt('@', 1), { start: 0, query: '' });
  assert.equal(mentionQueryAt('mail@host', 9), null, 'an @ inside a word is not a mention');
  assert.equal(mentionQueryAt('hi @mi\nthere', 12), null, 'a new line ends it');
  assert.equal(mentionQueryAt('hi @ x', 6), null, 'a space right after @ is not a mention');
  const people = [{ uid: 'me', name: 'Mira' }, { uid: 'a', name: 'Mirabel Stone' }, { uid: 'b', name: 'Old Mike' }, { uid: 'c', name: 'Cy' }];
  assert.deepEqual(mentionCandidates(people, 'mi', 'me').map(p => p.uid), ['a', 'b'], 'name start first, then a word start; you left out');
  const r = insertMention('hi @mi there', 3, 6, 'Mirabel Stone');
  assert.equal(r.text, 'hi @Mirabel Stone there');
  assert.equal(r.caret, 'hi @Mirabel Stone '.length);
});

test('reply refs stay within the rules and carry the resolved sender name, not the stored one', () => {
  const long = 'x'.repeat(300);
  const ref = replyRefFor(msg('9', 100, { senderName: 'A'.repeat(100), text: long }));
  assert.equal(ref.id, '9');
  assert.ok(ref.senderName.length <= 80);
  assert.ok(ref.preview.length <= 140);
  // a message that stored someone else's name is quoted under its sender's real name
  const forged = replyRefFor(msg('10', 100, { senderUid: 'a', senderName: 'The DM', text: 'hand over the gold' }), 'Ann');
  assert.equal(forged.senderName, 'Ann');
});

// ── Names: never the stored senderName first (impersonation), departedNames for people who left ──

const source = (ready = true) => ({ memberName: (u: string) => (u in names && u !== 'gone' ? names[u] : null), ready });

test('displayName: the member row wins over a stored name; a departed member reads "(left)"', () => {
  // Bo wrote senderName "The DM": Bo is shown
  assert.equal(displayName('b', source(), { stored: 'The DM' }), 'Bo');
  // someone who left: departedNames, marked
  assert.equal(displayName('zz', source(), { departed: { zz: 'Kael' }, stored: 'The DM' }), 'Kael (left)');
  assert.equal(leftName('Mira'), 'Mira (left)');
  // nobody knows the uid: the stored name, as the last resort, clipped
  assert.equal(displayName('zz', source(), { stored: '  Old Name ' }), 'Old Name');
  assert.ok(displayName('zz', source(), { stored: 'N'.repeat(200) }).length <= 80);
  assert.equal(displayName('zz', source()), FORMER_MEMBER);
  // members still loading: a placeholder, never the stored (possibly forged) name, and nobody "left" yet
  assert.equal(displayName('b', { memberName: () => null, ready: false }, { stored: 'The DM', departed: { b: 'Bo' } }), NAME_PENDING);
  // a member who is back (rejoined) is their member row, even with a stale departedNames entry
  assert.equal(displayName('a', source(), { departed: { a: 'Old Ann' } }), 'Ann');
});

test('departedNamesOf reads a thread or row defensively', () => {
  assert.deepEqual(departedNamesOf({ departedNames: { a: ' Ann ', b: '', c: 7 } }), { a: 'Ann' });
  assert.deepEqual(departedNamesOf({ departedNames: ['x'] }), {});
  assert.deepEqual(departedNamesOf(null), {});
  assert.deepEqual(departedNamesOf({}), {});
});

test('list rows: a direct whose other member left names them "(left)"; the last sender is the uid\'s name', () => {
  const nameFor = (u: string, hints?: { departed?: Record<string, string> | null; stored?: string | null }) =>
    displayName(u, source(), hints);
  const threads: any[] = [
    { id: 'direct__me__zz', campaignId: 'c1', kind: 'direct', participantUids: ['me'], title: null, createdBy: 'me', createdAt: ts(2),
      departedNames: { zz: 'Kael' },
      lastMessageAt: ts(10), lastMessage: { id: 'y', senderUid: 'zz', senderName: 'The DM', preview: 'bye', kind: 'text' }, needsPlayerMessaging: true, messageCount: 3 },
    { id: 'g1', campaignId: 'c1', kind: 'group', participantUids: ['me', 'b'], title: 'Watch', createdBy: 'me', createdAt: ts(60),
      lastMessageAt: ts(70), lastMessage: { id: 'z', senderUid: 'b', senderName: 'The DM', preview: 'psst', kind: 'text' }, needsPlayerMessaging: false, messageCount: 1 },
  ];
  const items = itemsFromThreads(threads, () => null, 'me', nameFor, 'Strahd');
  const left = items.find(i => i.tid === 'direct__me__zz')!;
  assert.equal(left.title, 'Kael (left)');
  assert.equal(left.lastSenderName, 'Kael (left)', 'not the stored "The DM"');
  assert.equal(left.readOnly, true);
  assert.equal(items.find(i => i.tid === 'g1')!.lastSenderName, 'Bo', 'a member who stored "The DM" is still Bo');
  // /messages rows: departedNames on the row, when it carries one
  const row: any = { id: 'c1__direct__me__zz', campaignId: 'c1', campaignName: 'Strahd', threadId: 'direct__me__zz', kind: 'direct', title: null,
    participantUids: ['me'], participantNames: ['Mira'], lastMessageAt: ts(10), preview: 'bye', lastSenderName: 'Kael',
    unread: 0, mentioned: false, muted: false, hidden: false };
  assert.equal(itemsFromInbox([row], 'me')[0].title, 'A former member');
  assert.equal(itemsFromInbox([{ ...row, departedNames: { zz: 'Kael' } }], 'me')[0].title, 'Kael (left)');
});

test('reply chips: the quoted message as it is now when loaded, the stored quote otherwise', () => {
  const quote = { id: '5', senderName: 'The DM', preview: 'original words' };
  const nameFor = (u: string, stored?: string | null) => displayName(u, source(), { stored });
  // not loaded: the stored quote
  assert.deepEqual(replyViewFor(quote, null, nameFor), { id: '5', senderName: 'The DM', preview: 'original words', deleted: false, live: false });
  // loaded and edited: its current text, its sender's member name (not the quoted "The DM")
  const edited = replyViewFor(quote, msg('5', 10, { senderUid: 'b', senderName: 'The DM', text: 'edited words', editedAt: ts(20) }), nameFor);
  assert.equal(edited.preview, 'edited words');
  assert.equal(edited.senderName, 'Bo');
  assert.equal(edited.live, true);
  // loaded and deleted
  const del = replyViewFor(quote, msg('5', 10, { senderUid: 'b', deleted: true, text: '' }), nameFor);
  assert.equal(del.preview, 'Message deleted');
  assert.equal(del.deleted, true);
  // a different message never stands in for the quoted one
  assert.equal(replyViewFor(quote, msg('6', 10, { text: 'other' }), nameFor).live, false);
  // the server quoted nothing (original not found): a plain line, not an empty chip
  assert.deepEqual(replyViewFor({ id: '7', senderName: '', preview: '' }, null, nameFor),
    { id: '7', senderName: 'Someone', preview: 'Original message unavailable', deleted: false, live: false });
});

// ── Reported messages on the admin page (C3) ──

test('message reports: the owner sees the verified copy, "Checking…" until it exists, or the error; anyone else sees no content', () => {
  const viewer = messageReportView(false, { status: 'ok', data: { text: 'secret' } });
  assert.equal(viewer.state, 'owner-only');
  assert.equal(viewer.text, REPORT_OWNER_ONLY);
  assert.equal(JSON.stringify(viewer).includes('secret'), false, 'no content for the QA viewer');
  assert.equal(messageReportView(true, undefined).state, 'checking');
  assert.equal(messageReportView(true, { status: 'loading' }).state, 'checking');
  assert.equal(messageReportView(true, { status: 'missing' }).state, 'checking');
  assert.equal(messageReportView(true, { status: 'denied' }).state, 'error');
  assert.match(messageReportView(true, { status: 'failed', message: 'offline' }).text, /offline/);
  const err = messageReportView(true, { status: 'ok', data: { error: 'message not found', verifiedAt: ts(5) } });
  assert.equal(err.state, 'error');
  assert.match(err.text, /message not found/);
  const ok = messageReportView(true, { status: 'ok', data: {
    text: 'rude words', senderUid: 'b', senderName: 'Bo', attachmentNames: ['a.png'], sentAt: ts(1000), deleted: false,
    editedAt: null, verifiedAt: { seconds: 2, nanoseconds: 0 },
  } });
  assert.equal(ok.state, 'verified');
  if (ok.state !== 'verified') return;
  assert.equal(ok.text, 'rude words');
  assert.equal(ok.senderName, 'Bo');
  assert.deepEqual(ok.attachmentNames, ['a.png']);
  assert.equal(ok.sentAt, 1000);
  assert.equal(ok.editedAt, null);
  assert.equal(ok.verifiedAt, 2000);
  assert.match(ok.note, /Checked against the conversation/);
  assert.equal(messageReportView(true, { status: 'ok', data: { sentAt: '2026-09-30T00:00:00.000Z' } }).state, 'verified');
  // a roll or a share has no text: its context comes along
  const roll = messageReportView(true, { status: 'ok', data: { text: '', kind: 'roll', roll: 'Stealth: 1d20+7 = 21', shareTitle: null } });
  assert.equal(roll.state === 'verified' && roll.roll, 'Stealth: 1d20+7 = 21');
  assert.equal(roll.state === 'verified' && roll.shareTitle, null);
});

// ── Optimistic sends belong to the account that typed them ──

test('pending sends: keyed by account and conversation; cleared when the signed-in account changes', () => {
  assert.equal(pendingSendKey('u1', 'c1', 't1'), 'u1|c1/t1');
  assert.equal(pendingSendKey('', 'c1', 't1'), '');
  assert.equal(pendingSendKey('u1', 'c1', ''), '');
  assert.notEqual(pendingSendKey('u1', 'c1', 't1'), pendingSendKey('u2', 'c1', 't1'));
  const store = createPendingSends(new Map<string, any[]>());
  assert.equal(store.reset('u1'), true, 'the first account');
  store.map.set(pendingSendKey('u1', 'c1', 't1'), [{ id: 'x' }]);
  assert.equal(store.reset('u1'), false, 'same account: kept');
  assert.equal(store.map.size, 1);
  assert.equal(store.reset(null), true, 'signed out: cleared');
  assert.equal(store.map.size, 0);
  store.map.set(pendingSendKey('u2', 'c1', 't1'), [{ id: 'y' }]);
  assert.equal(store.reset('u3'), true, 'another account in the tab: cleared');
  assert.equal(store.map.size, 0);
});

// ── Source guards: the contracts with the rules and functions (C1, C3) ──

const clientSrc = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');
const fnBody = (text: string, name: string) => {
  const at = text.indexOf(`export async function ${name}(`);
  assert.ok(at >= 0, `${name} not found`);
  const next = text.indexOf('\nexport ', at + 1);
  return text.slice(at, next < 0 ? undefined : next);
};

test('C1: every group title / participants write carries changedBy (the caller)', () => {
  const data = clientSrc('firebaseMessaging.ts');
  assert.match(fnBody(data, 'renameGroup'), /updateDoc\(threadRef\(cid, tid\), \{ title: title\.trim\(\), changedBy \}\)/);
  assert.match(fnBody(data, 'setGroupParticipants'), /participantUids: \[\.\.\.new Set\(participantUids\)\], changedBy \}/);
  assert.match(fnBody(data, 'leaveGroup'), /\{ participantUids: arrayRemove\(uid\), changedBy: uid \}/);
  const settings = clientSrc('components/messaging/ConversationSettings.vue');
  assert.match(settings, /renameGroup\(props\.cid, props\.tid, nameDraft\.value\.trim\(\), ctx\.myUid\.value\)/);
  assert.equal((settings.match(/setGroupParticipants\(props\.cid, props\.tid, [^\n]*, ctx\.myUid\.value\)/g) ?? []).length, 2);
  assert.match(settings, /leaveGroup\(props\.cid, props\.tid, ctx\.myUid\.value\)/);
});

test('C3: a message report carries no copy of the message; the owner reads the function\'s private snapshot', () => {
  const report = fnBody(clientSrc('firebaseMessaging.ts'), 'reportMessage');
  assert.doesNotMatch(report, /snapshot/);
  assert.match(report, /targetType: 'message'/);
  assert.match(report, /parentId: `\$\{input\.campaignId\}\/\$\{input\.threadId\}`/);
  assert.match(report, /contentUrl: null/);
  const fb = clientSrc('firebase.ts');
  const submit = fnBody(fb, 'submitContentReport');
  assert.doesNotMatch(submit, /snapshot/);
  assert.doesNotMatch(submit, /\.\.\.rest/, 'an explicit field list: nothing extra rides along');
  assert.match(fb, /doc\(getDb\(\), 'reports', reportId, 'private', 'snapshot'\)/);
  const admin = clientSrc('pages/AdminBugReportsPage.vue');
  assert.doesNotMatch(admin, /r\.snapshot/);
  assert.match(admin, /messageReportView\(isOwner\.value/);
  assert.match(admin, /if \(!isOwner\.value\) return;/, 'the QA viewer never asks for the private copy');
});
