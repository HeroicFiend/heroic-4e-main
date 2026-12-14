/**
 * Campaign messaging (plans/messaging/MESSAGING-PLAN.md): the shared permission matrix and text helpers.
 *
 * The matrix cases mirror scripts/check-messaging-rules.mjs, which proves the same answers against the
 * deployed rule text in the emulator. If one side changes, change both.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  messagingBlock, canMessage, canStartGroup, needsPlayerMessaging, sendBlock, messagingRole,
  directThreadId, directThreadUids, inboxRowId, messageBellId, attachmentPrefix,
  parseMentions, previewOf, linkSegments, clip, parseLegacyWhisper, isLegacyDmNote, resolveWhisperTarget,
  REACTION_KEYS, MESSAGE_MAX_CHARS, ATTACHMENT_MAX_BYTES,
} from '../../packages/shared/src/messaging.js';

test('D1–D5 matrix: the cases the rules matrix proves', () => {
  const m = (fromRole: any, toRole: any, playerMessaging = false, fromCanChat = true) =>
    messagingBlock({ fromRole, toRole, playerMessaging, fromCanChat });
  // player → co-DM / DM: always (rules: "player→co-DM direct" ALLOW)
  assert.equal(m('player', 'co-dm'), null);
  assert.equal(m('player', 'dm'), null);
  // player → spectator: never (rules: "player→spectator direct (D4)" DENY)
  assert.equal(m('player', 'spectator', true), 'to-spectator');
  // player → player: only with D1 (rules: D1 off DENY, D1 on ALLOW)
  assert.equal(m('player', 'player', false), 'players-off');
  assert.equal(m('player', 'player', true), null);
  // spectator → DM team only (rules: spectator→co-DM ALLOW, spectator→player DENY)
  assert.equal(m('spectator', 'co-dm'), null);
  assert.equal(m('spectator', 'player', true), 'spectator-dm-only');
  // the DM team reaches everyone, spectators included
  assert.equal(m('dm', 'spectator'), null);
  assert.equal(m('co-dm', 'player'), null);
  // D5: a muted member sends nothing (rules: "muted player" DENY, "spectator without chat" DENY)
  assert.equal(m('player', 'dm', true, false), 'cannot-chat');
  assert.equal(m('dm', 'player', true, false), 'cannot-chat');
  assert.equal(canMessage({ fromRole: 'player', toRole: 'player', playerMessaging: true, fromCanChat: true }), true);
  assert.equal(messagingBlock({ fromRole: 'dm', toRole: 'dm', playerMessaging: true, fromCanChat: true, sameUser: true }), 'self');
});

test('groups: the DM team always, a player with D1, a spectator never', () => {
  assert.equal(canStartGroup({ role: 'dm', canChat: true, playerMessaging: false }), true);
  assert.equal(canStartGroup({ role: 'co-dm', canChat: true, playerMessaging: false }), true);
  assert.equal(canStartGroup({ role: 'player', canChat: true, playerMessaging: false }), false);
  assert.equal(canStartGroup({ role: 'player', canChat: true, playerMessaging: true }), true);
  assert.equal(canStartGroup({ role: 'spectator', canChat: true, playerMessaging: true }), false);
  assert.equal(canStartGroup({ role: 'player', canChat: false, playerMessaging: true }), false);
});

test('needsPlayerMessaging: the value the rules compute at create', () => {
  assert.equal(needsPlayerMessaging('direct', { participantRoles: ['player', 'co-dm'], creatorRole: 'player' }), false);
  assert.equal(needsPlayerMessaging('direct', { participantRoles: ['player', 'player'], creatorRole: 'player' }), true);
  assert.equal(needsPlayerMessaging('group', { participantRoles: ['player', 'player', 'dm'], creatorRole: 'player' }), true);
  assert.equal(needsPlayerMessaging('group', { participantRoles: ['dm', 'player'], creatorRole: 'dm' }), false);
  assert.equal(needsPlayerMessaging('dmteam', { participantRoles: ['dm'], creatorRole: 'dm' }), false);
  assert.equal(messagingRole('u1', 'u1', 'player'), 'dm');
  assert.equal(messagingRole('u2', 'u1', null), 'player');
  assert.equal(messagingRole('u2', 'u1', 'spectator'), 'spectator');
});

test('sendBlock mirrors the message-create rule', () => {
  const direct = { kind: 'direct' as const, participantUids: ['dm', 'p1'], needsPlayerMessaging: false };
  assert.equal(sendBlock({ thread: direct, uid: 'p1', canChat: true, playerMessaging: false }), null);
  assert.equal(sendBlock({ thread: direct, uid: 'p2', canChat: true, playerMessaging: false }), 'not-participant');
  assert.equal(sendBlock({ thread: { ...direct, participantUids: ['dm'] }, uid: 'dm', canChat: true, playerMessaging: false }), 'alone');
  assert.equal(sendBlock({ thread: direct, uid: 'p1', canChat: false, playerMessaging: false }), 'cannot-chat');
  const players = { kind: 'direct' as const, participantUids: ['p1', 'p2'], needsPlayerMessaging: true };
  assert.equal(sendBlock({ thread: players, uid: 'p1', canChat: true, playerMessaging: false }), 'players-off');
  assert.equal(sendBlock({ thread: players, uid: 'p1', canChat: true, playerMessaging: true }), null);
  assert.equal(sendBlock({ thread: direct, uid: 'p1', canChat: true, playerMessaging: true, proving: true }), 'proving');
});

test('ids: one direct conversation per pair, sorted', () => {
  assert.equal(directThreadId('p1', 'dm'), 'direct__dm__p1');
  assert.equal(directThreadId('dm', 'p1'), 'direct__dm__p1');
  assert.deepEqual(directThreadUids('direct__dm__p1'), ['dm', 'p1']);
  assert.equal(directThreadUids('dmteam'), null);
  assert.equal(directThreadUids('abc'), null);
  assert.equal(inboxRowId('c1', 'direct__a__b'), 'c1__direct__a__b');
  assert.equal(messageBellId('c1', 'dmteam'), 'msg__c1__dmteam');
  assert.equal(attachmentPrefix('c1', 't1'), 'campaign-messages/c1/t1/');
  assert.deepEqual([...REACTION_KEYS], ['up', 'heart', 'laugh', 'wow', 'sad', 'd20']);
  assert.equal(MESSAGE_MAX_CHARS, 4000);
  assert.equal(ATTACHMENT_MAX_BYTES, 10 * 1024 * 1024);
});

test('parseMentions: longest name, word boundaries, names with spaces, no emails', () => {
  const people = [
    { uid: 'a', name: 'Mira' }, { uid: 'b', name: 'Mira Stone' }, { uid: 'c', name: 'Kael' },
  ];
  assert.deepEqual(parseMentions('hey @Mira Stone, ready?', people), ['b']);
  assert.deepEqual(parseMentions('@mira and @KAEL', people).sort(), ['a', 'c']);
  assert.deepEqual(parseMentions('@Miranda is not Mira', people), []);
  assert.deepEqual(parseMentions('mail someone@kael.example', people), []);
  assert.deepEqual(parseMentions('(@Kael)', people), ['c']);
});

test('previewOf: text, attachments, shares, rolls, deleted', () => {
  const base = { kind: 'text' as const, text: '', attachments: [], share: null, roll: null, deleted: false };
  assert.equal(previewOf({ ...base, text: '  hello\n\nthere ' }), 'hello there');
  assert.equal(previewOf({ ...base, text: 'x'.repeat(300) }).length, 140);
  assert.equal(previewOf({ ...base, attachments: [{ path: 'p', name: 'a.png', contentType: 'image/png', size: 1 }] }), '📷 Photo');
  assert.equal(previewOf({ ...base, attachments: [{ path: 'p', name: 'map.pdf', contentType: 'application/pdf', size: 1 }] }), '📄 map.pdf');
  assert.equal(previewOf({ ...base, kind: 'roll', roll: { expression: '1d20+5', dice: [14], modifier: 5, total: 19, label: 'Stealth' } }), '🎲 Stealth: 1d20+5 = 19');
  assert.equal(previewOf({ ...base, kind: 'share', share: { type: 'material', id: 'm', title: 'Old map' } }), 'Shared a handout: Old map');
  assert.equal(previewOf({ ...base, text: 'secret', deleted: true }), 'Message deleted');
  assert.equal(clip('a  b', 10), 'a b');
});

test('linkSegments: http(s) only, trailing punctuation outside, parentheses balanced', () => {
  assert.deepEqual(linkSegments('see https://heroic4e.com/entry/1.'), [
    { type: 'text', text: 'see ' },
    { type: 'link', text: 'https://heroic4e.com/entry/1', href: 'https://heroic4e.com/entry/1' },
    { type: 'text', text: '.' },
  ]);
  assert.deepEqual(linkSegments('javascript:alert(1)'), [{ type: 'text', text: 'javascript:alert(1)' }]);
  const wiki = linkSegments('(https://en.wikipedia.org/wiki/Foo_(bar))');
  assert.equal(wiki.find(s => s.type === 'link')?.text, 'https://en.wikipedia.org/wiki/Foo_(bar)');
  assert.deepEqual(linkSegments('<b>hi</b>'), [{ type: 'text', text: '<b>hi</b>' }]);
});

test('legacy whispers and DM notes', () => {
  assert.deepEqual(parseLegacyWhisper({ message: '[Whisper to Kael] meet me', targetName: 'Kael' }), { recipientName: 'Kael', text: 'meet me' });
  assert.deepEqual(parseLegacyWhisper({ message: '[Whisper to Mira Stone] line1\nline2', targetName: null }), { recipientName: 'Mira Stone', text: 'line1\nline2' });
  assert.equal(parseLegacyWhisper({ message: 'hello' }), null);
  assert.equal(isLegacyDmNote({ type: 'note', actorName: 'DM' }), true);
  assert.equal(isLegacyDmNote({ type: 'note', actorName: 'Goblin' }), false);
  // a door/monster line always carries `tone`, even from a user whose name is "DM" (the log guard agrees)
  assert.equal(isLegacyDmNote({ type: 'note', actorName: 'DM', tone: null }), false);
});

test('resolveWhisperTarget: exact username or full character name, then first name; ambiguity reported', () => {
  const members = [
    { uid: 'u1', username: 'aldric', characterNames: ['Kael Stormborn'] },
    { uid: 'u2', username: 'mira', characterNames: ['Kaelin', 'Tor'] },
    { uid: 'u3', username: 'Tor', characterNames: [] },
  ];
  assert.deepEqual(resolveWhisperTarget('Aldric', members), { uid: 'u1' });
  assert.deepEqual(resolveWhisperTarget('kael stormborn', members), { uid: 'u1' });
  assert.deepEqual(resolveWhisperTarget('Kael', members), { uid: 'u1' });
  // u3's username and u2's character are equally exact: ask which, never pick the username silently
  assert.deepEqual(resolveWhisperTarget('tor', members), { ambiguous: ['u2', 'u3'] });
  assert.equal(resolveWhisperTarget('nobody', members), null);
  const twins = [
    { uid: 'u1', username: 'a', characterNames: ['Sam Oak'] },
    { uid: 'u2', username: 'b', characterNames: ['Sam Ash'] },
  ];
  assert.deepEqual(resolveWhisperTarget('Sam', twins), { ambiguous: ['u1', 'u2'] });
  // an exact match (either kind) beats a first-name match on someone else
  const mixed = [
    { uid: 'u1', username: 'sam', characterNames: [] },
    { uid: 'u2', username: 'b', characterNames: ['Sam Ash'] },
  ];
  assert.deepEqual(resolveWhisperTarget('Sam', mixed), { uid: 'u1' });
  const charBeatsFirst = [
    { uid: 'u1', username: 'x', characterNames: ['Sam'] },
    { uid: 'u2', username: 'y', characterNames: ['Sam Ash'] },
  ];
  assert.deepEqual(resolveWhisperTarget('sam', charBeatsFirst), { uid: 'u1' });
  // one member matching by both username and character name is still one member
  assert.deepEqual(resolveWhisperTarget('Kael', [{ uid: 'u9', username: 'kael', characterNames: ['Kael'] }]), { uid: 'u9' });
});
