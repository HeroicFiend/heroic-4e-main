/**
 * Campaign messaging in the VTT (plans/messaging/MESSAGING-PLAN.md, step 4): /w and /note parsing, who a /w goes
 * to under the D1–D5 matrix, the "Roll to DM" roll message, this session's private lines merged into the chat,
 * and which inbox changes earn an arrival toast. Plus source guards: nothing private is written to the shared
 * log or dice collections any more, no message text through v-html, and the VTT's messaging block sits below
 * what it reads (the 0.8.272–0.8.276 TDZ lesson).
 *
 * Run: node --import tsx --test tests/unit/vtt-messaging.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  parseChatCommand, planWhisper, rollPayloadFrom, rollSummary, privateLineFrom, privateLinesFor, mergeChatItems,
  inboxArrivals, lastSenderUidFor, timeMs, threadFromId, lineLabel, chooserText, WHISPER_USAGE, NOTE_DM_ONLY, NOTE_USAGE,
  type PrivateChatLine, type LocalChatLine,
} from '../../packages/client/src/components/vtt/vttMessaging.ts';
import { displayName } from '../../packages/client/src/utils/messagingView.ts';

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

// ── /w and /note parsing ─────────────────────────────────────

test('parseChatCommand: /w name text, quoted names, /whisper, and malformed lines never go public', () => {
  assert.deepEqual(parseChatCommand('/w Kael meet me upstairs', { isDm: false }), { kind: 'whisper', name: 'Kael', text: 'meet me upstairs' });
  assert.deepEqual(parseChatCommand('/W kael hi', { isDm: false }), { kind: 'whisper', name: 'kael', text: 'hi' });
  assert.deepEqual(parseChatCommand('/whisper Mira psst', { isDm: false }), { kind: 'whisper', name: 'Mira', text: 'psst' });
  assert.deepEqual(parseChatCommand('/w "Mira Stone" the door is trapped', { isDm: false }), { kind: 'whisper', name: 'Mira Stone', text: 'the door is trapped' });
  assert.deepEqual(parseChatCommand('/w “Mira Stone” ok', { isDm: false }), { kind: 'whisper', name: 'Mira Stone', text: 'ok' });
  // a half-typed whisper is a usage notice, not a public chat line
  assert.deepEqual(parseChatCommand('/w Kael', { isDm: false }), { kind: 'usage', text: WHISPER_USAGE });
  assert.deepEqual(parseChatCommand('/w', { isDm: false }), { kind: 'usage', text: WHISPER_USAGE });
  assert.deepEqual(parseChatCommand('/w "Mira Stone"', { isDm: false }), { kind: 'usage', text: WHISPER_USAGE });
  // /wave is chat, not a whisper
  assert.deepEqual(parseChatCommand('/wave hello', { isDm: false }), { kind: 'chat', text: '/wave hello' });
  assert.deepEqual(parseChatCommand('  hello table  ', { isDm: false }), { kind: 'chat', text: 'hello table' });
  assert.equal(parseChatCommand('   ', { isDm: false }), null);
});

test('parseChatCommand: /note is the DM team\'s; a player\'s /note is refused instead of posted publicly', () => {
  assert.deepEqual(parseChatCommand('/note the lich is on floor 3', { isDm: true }), { kind: 'note', text: 'the lich is on floor 3' });
  assert.deepEqual(parseChatCommand('/note', { isDm: true }), { kind: 'usage', text: NOTE_USAGE });
  assert.deepEqual(parseChatCommand('/note secret plan', { isDm: false }), { kind: 'usage', text: NOTE_DM_ONLY });
  assert.deepEqual(parseChatCommand('/notes are fun', { isDm: false }), { kind: 'chat', text: '/notes are fun' });
});

// ── /w resolution + the matrix ───────────────────────────────

const DM = 'uDM', CO = 'uCO', KAEL = 'uKael', MIRA = 'uMira', MIRA2 = 'uMira2', SPEC = 'uSpec';
const members = [
  { uid: DM, username: 'dungeonmaster', role: 'dm' as const },
  { uid: CO, username: 'coop', role: 'co-dm' as const },
  { uid: KAEL, username: 'kael_player', role: 'player' as const },
  { uid: MIRA, username: 'mira_x', role: 'player' as const },
  { uid: MIRA2, username: 'otherperson', role: 'player' as const },
  { uid: SPEC, username: 'watcher', role: 'spectator' as const },
];
const chars = new Map<string, string[]>([
  [KAEL, ['Kael Dawnblade']],
  [MIRA, ['Mira Stone']],
  [MIRA2, ['Mira Vex']],
  [DM, ['Old Tom']],
]);
const plan = (name: string, me: string, extra: Partial<{ myCanChat: boolean; playerMessaging: boolean }> = {}) => planWhisper({
  name, me, myRole: members.find(m => m.uid === me)!.role, myCanChat: extra.myCanChat ?? true,
  playerMessaging: extra.playerMessaging ?? false, members, characterNames: chars,
});

test('planWhisper: username, character full name and first name; D1 decides player to player', () => {
  // player → DM always
  assert.deepEqual(plan('dungeonmaster', KAEL), { kind: 'send', uid: DM });
  assert.deepEqual(plan('old tom', KAEL), { kind: 'send', uid: DM });
  // player → player: off by default (D1) …
  assert.equal(plan('Kael Dawnblade', MIRA).kind, 'error');
  assert.match((plan('kael', MIRA) as { text: string }).text, /Players can message each other only when the DM turns it on/);
  // … on when the DM allows it
  assert.deepEqual(plan('kael', MIRA, { playerMessaging: true }), { kind: 'send', uid: KAEL });
  // DM → anyone
  assert.deepEqual(plan('kael_player', DM), { kind: 'send', uid: KAEL });
  assert.deepEqual(plan('watcher', CO), { kind: 'send', uid: SPEC });
});

test('planWhisper: D4 spectators, D5 muted, yourself, nobody, and /w DM', () => {
  assert.match((plan('watcher', KAEL, { playerMessaging: true }) as { text: string }).text, /Only the DM team can message spectators/);
  assert.match((plan('kael', SPEC, { playerMessaging: true }) as { text: string }).text, /Spectators can message the DM team only/);
  assert.deepEqual(plan('coop', SPEC), { kind: 'send', uid: CO });
  assert.match((plan('dungeonmaster', KAEL, { myCanChat: false }) as { text: string }).text, /turned chat off for you/);
  assert.deepEqual(plan('kael_player', KAEL), { kind: 'error', text: "That's you." });
  const nobody = plan('Zed', KAEL) as { kind: string; text: string };
  assert.equal(nobody.kind, 'error');
  assert.match(nobody.text, /Nobody in this campaign is called “Zed”/);
  // "/w DM …" with nobody of that name → the DM conversation
  assert.deepEqual(plan('DM', KAEL), { kind: 'dm' });
  assert.deepEqual(plan('dm', DM), { kind: 'dm' });
});

test('planWhisper: an ambiguous name asks which one, with each candidate\'s characters and block', () => {
  const p = plan('Mira', KAEL, { playerMessaging: true });
  assert.equal(p.kind, 'choose');
  const cands = (p as { candidates: Array<{ uid: string; username: string; characterNames: string[]; blockText: string | null }> }).candidates;
  assert.deepEqual(cands.map(c => c.uid).sort(), [MIRA, MIRA2].sort());
  assert.deepEqual(cands.find(c => c.uid === MIRA)!.characterNames, ['Mira Stone']);
  assert.equal(cands.every(c => c.blockText === null), true);
  // D1 off: still a chooser (the typed name is ambiguous), each candidate carries why it's blocked
  const off = plan('Mira', KAEL) as { kind: string; candidates: Array<{ blockText: string | null }> };
  assert.equal(off.kind, 'choose');
  assert.equal(off.candidates.every(c => /Players can message each other/.test(c.blockText ?? '')), true);
  // your own name drops out of an ambiguous match: Mira typing "Mira" means the other Mira
  assert.deepEqual(plan('Mira', MIRA, { playerMessaging: true }), { kind: 'send', uid: MIRA2 });
  assert.match(chooserText('Mira'), /More than one person here goes by “Mira”/);
});

test('planWhisper: a username that is also another member\'s character name asks which one (no silent pick)', () => {
  const people = [
    { uid: DM, username: 'dungeonmaster', role: 'dm' as const },
    { uid: 'uKaelUser', username: 'kael', role: 'player' as const },
    { uid: 'uMiraUser', username: 'mira', role: 'player' as const },
  ];
  const p = planWhisper({
    name: 'Kael', me: DM, myRole: 'dm', myCanChat: true, playerMessaging: false, members: people,
    characterNames: new Map([['uMiraUser', ['Kael']]]),
  });
  assert.equal(p.kind, 'choose');
  assert.deepEqual((p as { candidates: Array<{ uid: string }> }).candidates.map(c => c.uid).sort(), ['uKaelUser', 'uMiraUser']);
  // the page reads the party's character names on every /w (cached), not only when no username matches
  const page = src('pages/VttPage.vue');
  const send = page.slice(page.indexOf('async function sendWhisper('), page.indexOf('async function whisperTo('));
  assert.match(send, /characterNames: await whisperCharacterNames\(true\)/);
});

// ── Roll to DM ───────────────────────────────────────────────

test('rollPayloadFrom: kept dice, the flat modifier total, the total and the label, inside the rules\' limits', () => {
  const roll = {
    expression: '1d20+1d6+2-1', results: [14, 3], total: 18, label: 'Stealth',
    groups: [{ dice: [{}], modifier: 0 }, { dice: [{}], modifier: 0 }, { dice: [], modifier: 2 }, { dice: [], modifier: -1 }],
  };
  assert.deepEqual(rollPayloadFrom(roll), { expression: '1d20+1d6+2-1', dice: [14, 3], modifier: 1, total: 18, label: 'Stealth' });
  assert.equal(rollPayloadFrom({ ...roll, label: null }).label, null);
  assert.equal(rollPayloadFrom({ ...roll, label: '' }).label, null);
  const long = rollPayloadFrom({ ...roll, label: 'x'.repeat(300), expression: 'd'.repeat(300), results: Array.from({ length: 150 }, () => 1) });
  assert.equal(long.label!.length <= 120, true);
  assert.equal(long.expression.length, 200);
  assert.equal(long.dice.length, 100);
  assert.equal(rollSummary(rollPayloadFrom(roll)), '🎲 Stealth: 1d20+1d6+2-1 = [14]+[3]+2-1 = 18');
  assert.equal(rollSummary({ expression: '5', dice: [], total: 5, label: null }), '🎲 5 = 5');
});

// ── Private lines + merging ──────────────────────────────────

const ts = (ms: number) => ({ toMillis: () => ms });
const msg = (id: string, senderUid: string, senderName: string, at: number | null, extra: Record<string, unknown> = {}) => ({
  id, senderUid, senderName, createdAt: at == null ? null : ts(at), kind: 'text' as const, text: `m-${id}`,
  attachments: [], share: null, roll: null, deleted: false, ...extra,
});
const nameOf = (uid: string) => ({ [DM]: 'dungeonmaster', [KAEL]: 'kael_player', [MIRA]: 'mira_x' } as Record<string, string>)[uid] ?? 'A former member';

test('privateLineFrom: "to X" / "from X" for direct, the title for groups, "DM team", rolls, deletes; system lines skipped', () => {
  const direct = { id: `direct__${DM}__${KAEL}`, kind: 'direct' as const, participantUids: [DM, KAEL], title: null };
  const mine = privateLineFrom(msg('a', KAEL, 'kael_player', 1000), direct, KAEL, nameOf)!;
  assert.equal(mine.label, 'to dungeonmaster');
  assert.equal(mine.direction, 'to');
  assert.equal(mine.id, `${direct.id}/a`);
  const theirs = privateLineFrom(msg('b', DM, 'dungeonmaster', 2000), direct, KAEL, nameOf)!;
  assert.equal(theirs.label, 'from dungeonmaster');
  assert.equal(theirs.text, 'm-b');
  const group = { id: 'g1', kind: 'group' as const, participantUids: [DM, KAEL, MIRA], title: 'Party plans' };
  assert.equal(privateLineFrom(msg('c', MIRA, 'mira_x', 3000), group, KAEL, nameOf)!.label, 'Party plans');
  const team = { id: 'dmteam', kind: 'dmteam' as const, participantUids: [DM, CO], title: null };
  assert.equal(privateLineFrom(msg('d', CO, 'coop', 4000), team, DM, nameOf)!.label, 'DM team');
  const roll = privateLineFrom(msg('e', KAEL, 'kael_player', 5000, { kind: 'roll', text: '', roll: { expression: '1d20+5', dice: [12], modifier: 5, total: 17, label: null } }), direct, DM, nameOf)!;
  assert.equal(roll.isRoll, true);
  assert.equal(roll.text, '🎲 1d20+5 = [12]+5 = 17');
  assert.equal(roll.label, 'from kael_player');
  const del = privateLineFrom(msg('f', KAEL, 'kael_player', 6000, { deleted: true, text: '' }), direct, KAEL, nameOf)!;
  assert.equal(del.text, 'Message deleted');
  assert.equal(del.deleted, true);
  assert.equal(privateLineFrom(msg('g', 'system', 'system', 7000, { kind: 'system' }), group, KAEL, nameOf), null);
  // an attachment-only message reads as its preview
  assert.equal(privateLineFrom(msg('h', DM, 'dungeonmaster', 8000, { text: '', attachments: [{ path: 'p', name: 'map.pdf', contentType: 'application/pdf', size: 1 }] }), direct, KAEL, nameOf)!.text, '📄 map.pdf');
});

test('a direct conversation whose other member left still names them from the id', () => {
  const t = { id: `direct__${DM}__${KAEL}`, kind: 'direct' as const, participantUids: [KAEL], title: null };
  assert.equal(lineLabel(t, 'to', KAEL, 'kael_player', nameOf), 'to dungeonmaster');
  assert.deepEqual(threadFromId('dmteam').kind, 'dmteam');
  assert.deepEqual(threadFromId(`direct__${DM}__${KAEL}`).participantUids, [DM, KAEL]);
  assert.equal(threadFromId('abc123').kind, 'group');
  assert.equal(lineLabel(threadFromId('abc123'), 'from', KAEL, 'mira_x', nameOf), 'Group conversation');
});

// The page's resolver: member rows first, then the thread's departedNames, the stored name last (displayName).
const memberNames: Record<string, string> = { [DM]: 'dungeonmaster', [KAEL]: 'kael_player', [MIRA]: 'mira_x', [CO]: 'coop' };
const nameFor = (uid: string, hints?: { departed?: Record<string, string> | null; stored?: string | null }) =>
  displayName(uid, { memberName: u => memberNames[u] ?? null, ready: true }, hints);

test('a private line is named from the sender\'s uid, not the senderName it stored (no "from the DM" forgeries)', () => {
  const direct = { id: `direct__${KAEL}__${MIRA}`, kind: 'direct' as const, participantUids: [KAEL, MIRA], title: null };
  const forged = privateLineFrom(msg('a', MIRA, 'dungeonmaster', 1000), direct, KAEL, nameFor)!;
  assert.equal(forged.label, 'from mira_x');
  assert.equal(forged.senderName, 'mira_x');
  const group = { id: 'g1', kind: 'group' as const, participantUids: [DM, KAEL, MIRA], title: 'Party plans' };
  assert.equal(privateLineFrom(msg('b', MIRA, 'dungeonmaster', 2000), group, KAEL, nameFor)!.senderName, 'mira_x');
  // someone who has since left: their departedNames entry, marked
  const gone = { id: `direct__${KAEL}__uGone`, kind: 'direct' as const, participantUids: [KAEL], title: null, departedNames: { uGone: 'Tor' } };
  assert.equal(privateLineFrom(msg('c', 'uGone', 'dungeonmaster', 3000), gone, KAEL, nameFor)!.label, 'from Tor (left)');
  assert.equal(lineLabel(gone, 'to', KAEL, 'kael_player', nameFor), 'to Tor (left)');
  // nothing knows the uid: the stored name is the last resort
  assert.equal(privateLineFrom(msg('d', 'uUnknown', 'old name', 4000), group, KAEL, nameFor)!.senderName, 'old name');
});

test('privateLinesFor: delivered messages replace their pending line; unstamped last; sorted by time', () => {
  const tid = `direct__${DM}__${KAEL}`;
  const pending: PrivateChatLine[] = [
    { id: `${tid}/p1`, threadId: tid, messageId: 'p1', at: 1500, direction: 'to', label: 'to dungeonmaster', senderName: 'kael_player', text: 'hi', isRoll: false, deleted: false, state: 'sending', kind: 'direct' },
    { id: `${tid}/p2`, threadId: tid, messageId: 'p2', at: 9000, direction: 'to', label: 'to dungeonmaster', senderName: 'kael_player', text: 'later', isRoll: false, deleted: false, state: 'failed', kind: 'direct' },
  ];
  const lines = privateLinesFor({
    threads: [{ id: tid, kind: 'direct', participantUids: [DM, KAEL], title: null }],
    messagesByThread: { [tid]: [msg('p1', KAEL, 'kael_player', 1600), msg('x', DM, 'dungeonmaster', 1000), msg('y', DM, 'dungeonmaster', null)] },
    me: KAEL, nameOf, pending,
  });
  assert.deepEqual(lines.map(l => l.messageId), ['x', 'p1', 'p2', 'y']);
  assert.equal(lines.find(l => l.messageId === 'p1')!.state, undefined); // the delivered one, not the pending copy
  assert.equal(lines.find(l => l.messageId === 'p2')!.state, 'failed');
});

test('mergeChatItems: log, private and local lines on one timeline; pending server stamps sort last', () => {
  const entries = [
    { id: 'l1', type: 'chat', message: 'hello', timestamp: ts(1000) },
    { id: 'l2', type: 'chat', message: 'pending', timestamp: null },
    { id: 'l3', type: 'damage', message: 'ouch', timestamp: ts(3000) },
  ] as never[];
  const priv: PrivateChatLine[] = [{ id: 't/m', threadId: 't', messageId: 'm', at: 2000, direction: 'from', label: 'from x', senderName: 'x', text: 'psst', isRoll: false, deleted: false, kind: 'direct' }];
  const local: LocalChatLine[] = [{ kind: 'error', id: 'e1', at: 2500, text: 'Nobody…' }];
  const items = mergeChatItems(entries, priv, local);
  assert.deepEqual(items.map(i => i.key), ['log:l1', 'pm:t/m', 'local:e1', 'log:l3', 'log:l2']);
  assert.deepEqual(mergeChatItems(entries).map(i => i.type), ['log', 'log', 'log']);
});

test('timeMs reads Timestamps, {seconds}, Dates and numbers', () => {
  assert.equal(timeMs(ts(42)), 42);
  assert.equal(timeMs({ seconds: 2, nanoseconds: 5_000_000 }), 2005);
  assert.equal(timeMs(new Date(7)), 7);
  assert.equal(timeMs(9), 9);
  assert.equal(timeMs(null), null);
  assert.equal(timeMs({}), null);
});

// ── Arrival toasts ───────────────────────────────────────────

test('inboxArrivals: a rising unread count toasts unless muted (without a mention), hidden, your own, or priming', () => {
  const row = (threadId: string, unread: number, extra: Record<string, unknown> = {}) => ({
    campaignId: 'c1', threadId, unread, muted: false, mentioned: false, hidden: false, lastSenderName: 'mira_x', preview: 'hi there', ...extra,
  });
  const primed = inboxArrivals(new Map(), [row('t1', 3)], { campaignId: 'c1', myName: 'kael_player', prime: true });
  assert.equal(primed.arrivals.length, 0);
  assert.equal(primed.next.get('t1'), 3);

  const rose = inboxArrivals(primed.next, [row('t1', 4), row('t2', 1), row('t3', 1, { campaignId: 'other' })], { campaignId: 'c1', myName: 'kael_player' });
  assert.deepEqual(rose.arrivals, [
    { threadId: 't1', text: 'New message from mira_x: hi there' },
    { threadId: 't2', text: 'New message from mira_x: hi there' },
  ]);
  assert.equal(rose.next.has('t3'), false);

  const quiet = inboxArrivals(new Map([['a', 0], ['b', 0], ['c', 0], ['d', 2]]), [
    row('a', 1, { muted: true }),
    row('b', 1, { hidden: true }),
    row('c', 1, { lastSenderName: 'kael_player' }),
    row('d', 0),
  ], { campaignId: 'c1', myName: 'kael_player' });
  assert.equal(quiet.arrivals.length, 0);
  const mentioned = inboxArrivals(new Map([['a', 0]]), [row('a', 1, { muted: true, mentioned: true, preview: '' })], { campaignId: 'c1', myName: 'kael_player' });
  assert.deepEqual(mentioned.arrivals, [{ threadId: 'a', text: 'New message from mira_x' }]);
});

test('inboxArrivals: the toast names the sender from their uid (the thread\'s lastMessage), not the stored name', () => {
  const row = (threadId: string, unread: number, extra: Record<string, unknown> = {}) => ({
    campaignId: 'c1', threadId, unread, muted: false, mentioned: false, hidden: false,
    lastSenderName: 'dungeonmaster', preview: 'give me the gold', lastMessageAt: ts(5000), ...extra,
  });
  const threads = [
    { id: 't1', lastMessageAt: ts(5000), lastMessage: { senderUid: MIRA, kind: 'text' } },
    { id: 't2', lastMessageAt: ts(5000), lastMessage: { senderUid: KAEL, kind: 'text' } },
    { id: 't3', lastMessageAt: ts(4000), lastMessage: { senderUid: MIRA, kind: 'text' } },
  ];
  const opts = { campaignId: 'c1', myName: 'kael_player', myUid: KAEL, nameOf: nameFor, lastSenderUid: (r: { threadId: string; lastMessageAt?: unknown }) => lastSenderUidFor(r, threads) };
  const out = inboxArrivals(new Map([['t1', 0], ['t2', 0], ['t3', 0]]), [row('t1', 1), row('t2', 1), row('t3', 1)], opts);
  assert.deepEqual(out.arrivals, [
    // Mira stored "dungeonmaster": the toast says Mira
    { threadId: 't1', text: 'New message from mira_x: give me the gold' },
    // t2 is your own message (by uid), whatever name it stored: no toast
    // t3's thread shows a different (older) message: the stored name is the last resort
    { threadId: 't3', text: 'New message from dungeonmaster: give me the gold' },
  ]);
  // someone storing YOUR name doesn't silence their toast
  const spoof = inboxArrivals(new Map([['t1', 0]]), [row('t1', 1, { lastSenderName: 'kael_player' })], opts);
  assert.deepEqual(spoof.arrivals.map(a => a.text), ['New message from mira_x: give me the gold']);
  assert.equal(lastSenderUidFor({ threadId: 'nope', lastMessageAt: ts(1) }, threads), null);
  assert.equal(lastSenderUidFor({ threadId: 't1', lastMessageAt: null }, threads), null);
});

// ── Source guards ────────────────────────────────────────────

test('nothing private is written to the shared log or dice collections any more', () => {
  const page = src('pages/VttPage.vue');
  const dice = src('composables/useDice.ts');
  // the rules refuse these; a stale path would fail loudly at the table
  assert.doesNotMatch(page, /\[Whisper to \$\{/, 'VttPage must not write "[Whisper to …]" log lines');
  assert.doesNotMatch(page, /actorName: 'DM',\s*\n\s*targetCharId/, 'VttPage must not write DM /note lines to the log');
  assert.doesNotMatch(page, /isPrivate: (rollerPrivate|isPrivate|true)/);
  assert.doesNotMatch(dice, /isPrivate: opts/);
  assert.doesNotMatch(dice, /isPrivate: true/);
  // the hidden attacker's rolls stay local
  assert.match(page, /localOnly: rollerPrivate/);
  assert.match(dice, /if \(opts\?\.localOnly\) return;/);
});

test('no message text goes through v-html in the VTT messaging surfaces', () => {
  for (const f of ['components/vtt/VttChat.vue', 'components/vtt/VttMessagesPanel.vue', 'components/vtt/DiceRoller.vue']) {
    assert.doesNotMatch(src(f), /v-html/, f);
  }
});

test('the VTT messaging block sits below everything it reads at setup (TDZ)', () => {
  const lines = src('pages/VttPage.vue').split('\n');
  const at = (re: RegExp) => {
    const i = lines.findIndex(l => re.test(l));
    assert.ok(i >= 0, `not found: ${re}`);
    return i;
  };
  const block = at(/^const messagingOn = computed\(/);
  for (const dep of [/^const isProving = computed\(/, /^const tableMode = computed\(/, /^const toast = useToast\(\)/,
    /^const openPanels = ref</, /^const mobileTab = ref</, /^const campaign = ref</, /^const dice = useDice\(/,
    /^const partyCharacters = ref</, /^const hiddenCharIds = computed\(/]) {
    assert.ok(at(dep) < block, `${dep} must be declared above the messaging block`);
  }
  assert.ok(at(/^watch\(\[messagingOn, currentUserId\]/) > block);
  assert.ok(at(/^watch\(\[\(\) => messagingStore\.rows/) > block);
  // the arrival toast reads myThreads (the sender's uid): it sits below it
  assert.ok(at(/^watch\(\[\(\) => messagingStore\.rows/) > at(/^const myThreads = ref</));
});

test('the VTT\'s private lines: a clock running ahead can\'t hide them, and they keep arriving past 200', () => {
  const page = src('pages/VttPage.vue');
  // sessionStart comes from this device's clock: 15 minutes of margin
  assert.match(page, /const MESSAGING_SESSION_MARGIN_MS = 15 \* 60_000;/);
  assert.match(page, /const messagingSessionStart = new Date\(Date\.now\(\) - MESSAGING_SESSION_MARGIN_MS\);/);
  // the newest 200 since then (an ascending limit(200) stopped at the 200th)
  const data = src('firebaseMessaging.ts');
  const since = data.slice(data.indexOf('export function watchMessagesSince'), data.indexOf('export async function fetchPageBefore'));
  assert.match(since, /orderBy\('createdAt', 'asc'\), limitToLast\(200\)/);
  assert.doesNotMatch(since, /[^T]limit\(200\)/);
});

test('the VTT sends /w, /note and Roll to DM under your member-row name, like the Messages panel', () => {
  const page = src('pages/VttPage.vue');
  const post = page.slice(page.indexOf('async function postPrivate('), page.indexOf('async function postToDmConversation('));
  assert.match(post, /sendMessage\(campaignId, tid, mid, \{ uid: me, name: messaging\.myName\.value \}, draft\)/);
  assert.doesNotMatch(post, /currentUserName/);
});
