/**
 * The join route's decision (packages/server/src/services/campaignJoin.ts) and the client's invite codes
 * (packages/client/src/utils/inviteCode.ts).
 *
 * Rows: every refusal of decideJoin, the join and already-member answers, which maps and packs a join may open, the
 * joiner's name (claimed name only, cleaned), code normalising, and the client generator (format, alphabet, length,
 * cryptographic source) with the "needs a strong code" predicate. The server and client keep the same format.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  INVITE_CODE_ALPHABET as SERVER_ALPHABET, STRONG_INVITE_CODE_RE as SERVER_STRONG, RETIRED_INVITE_CODE_RE as SERVER_RETIRED,
  JOIN_MESSAGES, MAX_JOIN_GRANTS, allowedPackIdsOf, checkInviteCodeFormat, cleanDisplayName, decideJoin, isPlainDocId,
  normalizeInviteCode as serverNormalize, pickJoinerName, planJoinGrants, sharedMapIdsOf, type JoinInput,
} from '../../packages/server/src/services/campaignJoin.ts';
import {
  INVITE_CODE_ALPHABET, INVITE_CODE_INPUT_MAX, STRONG_INVITE_CODE_RE, RETIRED_INVITE_CODE_RE,
  generateInviteCode, isRetiredInviteCode, isStrongInviteCode, needsStrongInviteCode, normalizeInviteCode,
} from '../../packages/client/src/utils/inviteCode.ts';

const CODE = 'H4E-ABCDE-FGHJK';
const campaign = (over: Record<string, unknown> = {}) => ({
  name: 'c1', dmUid: 'dm', memberUids: ['dm', 'p1'], inviteCode: CODE, ...over,
});
const input = (over: Partial<JoinInput> = {}): JoinInput => ({
  code: CODE,
  codeDoc: { campaignId: 'c1', createdBy: 'dm' },
  campaignDoc: campaign(),
  dmMemberRow: { role: 'dm', username: 'dm', characterIds: [] },
  callerUid: 'newbie',
  ...over,
});
const refusal = (over: Partial<JoinInput>) => {
  const d = decideJoin(input(over));
  assert.equal(d.kind, 'refuse');
  return d as Extract<ReturnType<typeof decideJoin>, { kind: 'refuse' }>;
};

// ── decideJoin ───────────────────────────────────────────────────────────────────────────

test('join: a valid current code, the campaign shows it, owner on the roster with a dm row', () => {
  assert.deepEqual(decideJoin(input()), { kind: 'join', campaignId: 'c1', dmUid: 'dm' });
});

test('already a member: no write, the campaign id comes back', () => {
  assert.deepEqual(decideJoin(input({ callerUid: 'p1' })), { kind: 'already-member', campaignId: 'c1', dmUid: 'dm' });
  assert.equal(decideJoin(input({ callerUid: 'dm' })).kind, 'already-member');
});

test('refused: no caller', () => {
  const r = refusal({ callerUid: '' });
  assert.equal(r.status, 401);
  assert.equal(r.reason, 'no-caller');
});

test('refused: no code / an old short code / something that is not a code', () => {
  assert.deepEqual([refusal({ code: '' }).status, refusal({ code: '' }).reason], [400, 'missing-code']);
  const old = refusal({ code: 'H4E-ABCD' });
  assert.equal(old.status, 410);
  assert.equal(old.reason, 'retired-code');
  assert.match(old.error, /no longer valid/i);
  assert.match(old.error, /ask your DM/i);
  for (const junk of ['HELLO', 'H4E-ABCDE-FGHJ', 'H4E-ABCDE-FGHJKL', 'H4E-ABCDE-FGHJ0', 'H4E-ABCDE-FGHJI', 'h4e-abcde-fghjk', '../x', 'H4E-ABCDE/FGHJK']) {
    const r = refusal({ code: junk });
    assert.equal(r.status, 400, junk);
    assert.equal(r.reason, 'bad-format', junk);
  }
  assert.equal(checkInviteCodeFormat(CODE), null);
});

test('refused: the code document does not exist, or names no usable campaign', () => {
  for (const codeDoc of [null, undefined, {}, { campaignId: 7 }, { campaignId: '' }, { campaignId: 'a/b' }, 'c1', ['c1']]) {
    const r = refusal({ codeDoc });
    assert.equal(r.status, 404, JSON.stringify(codeDoc));
    assert.equal(r.reason, 'code-not-found');
    assert.equal(r.error, JOIN_MESSAGES.notFound);
  }
});

test('refused: the campaign is gone', () => {
  const r = refusal({ campaignDoc: null });
  assert.equal(r.status, 404);
  assert.equal(r.reason, 'campaign-missing');
});

test('refused: the campaign does not show this code (a code made for someone else\'s campaign, or a replaced code)', () => {
  for (const inviteCode of ['H4E-ZZZZZ-ZZZZZ', 'H4E-ABCD', null, undefined, CODE.toLowerCase()]) {
    const r = refusal({ campaignDoc: campaign({ inviteCode }) });
    assert.equal(r.status, 410, String(inviteCode));
    assert.equal(r.reason, 'code-replaced');
    assert.equal(r.error, JOIN_MESSAGES.retired);
  }
});

test('refused (409): the campaign is not set up by its owner', () => {
  const cases: Partial<JoinInput>[] = [
    { dmMemberRow: null },
    { dmMemberRow: { role: 'player' } },
    { dmMemberRow: { role: 'co-dm' } },
    { campaignDoc: campaign({ memberUids: ['p1'] }) },               // owner not on the roster
    { campaignDoc: campaign({ dmUid: '' }) },
    { campaignDoc: campaign({ dmUid: 7 }) },
    { campaignDoc: campaign({ dmUid: undefined }) },
    { campaignDoc: campaign({ memberUids: 'dm' }) },
    { campaignDoc: campaign({ memberUids: ['dm', 7] }) },
    { campaignDoc: campaign({ memberUids: undefined }) },
  ];
  for (const c of cases) {
    const r = refusal(c);
    assert.equal(r.status, 409, JSON.stringify(c));
    assert.equal(r.reason, 'integrity');
    assert.equal(r.error, JOIN_MESSAGES.integrity);
  }
});

test('refusal order: format first, then code, then campaign, then the tie, then integrity', () => {
  assert.equal(refusal({ code: 'H4E-ABCD', codeDoc: null }).reason, 'retired-code');
  assert.equal(refusal({ codeDoc: null, campaignDoc: null }).reason, 'code-not-found');
  assert.equal(refusal({ campaignDoc: null, dmMemberRow: null }).reason, 'campaign-missing');
  assert.equal(refusal({ campaignDoc: campaign({ inviteCode: 'H4E-ZZZZZ-ZZZZZ' }), dmMemberRow: null }).reason, 'code-replaced');
});

test('player-facing messages are plain and say what to do', () => {
  for (const m of Object.values(JOIN_MESSAGES)) {
    assert.ok(m.length > 10 && m.length < 160, m);
    assert.doesNotMatch(m, /firestore|document|uid|permission|integrity/i, m);
  }
});

// ── grants ───────────────────────────────────────────────────────────────────────────────

test('maps: only the owner\'s maps that carry this campaign in meta.campaignIds', () => {
  const g = planJoinGrants({
    campaignId: 'c1', dmUid: 'dm', packs: [],
    maps: [
      { id: 'mStamped', data: { meta: { campaignIds: ['c0', 'c1'] } } },
      { id: 'mOther', data: { meta: { campaignIds: ['c2'] } } },
      { id: 'mUnstamped', data: { meta: {} } },
      { id: 'mNoMeta', data: {} },
      { id: 'mBadIds', data: { meta: { campaignIds: 'c1' } } },
      { id: 'a/b', data: { meta: { campaignIds: ['c1'] } } },
    ],
  });
  assert.deepEqual(g.mapIds, ['mStamped']);
});

test('packs: only packs the campaign owner owns, and only when not already open to all', () => {
  const g = planJoinGrants({
    campaignId: 'c1', dmUid: 'dm', maps: [],
    packs: [
      { id: 'own', data: { ownerUid: 'dm', visibility: 'private' } },
      { id: 'ownShared', data: { ownerUid: 'dm', visibility: 'shared' } },
      { id: 'ownNoVis', data: { ownerUid: 'dm' } },
      { id: 'ownPublic', data: { ownerUid: 'dm', visibility: 'public' } },
      { id: 'ownUnlisted', data: { ownerUid: 'dm', visibility: 'unlisted' } },
      { id: 'victims', data: { ownerUid: 'victim', visibility: 'private' } },
      { id: 'noOwner', data: { visibility: 'private' } },
    ],
  });
  assert.deepEqual(g.packIds.sort(), ['own', 'ownNoVis', 'ownShared']);
});

test('the id lists the route reads are clean, unique and capped', () => {
  assert.deepEqual(sharedMapIdsOf({ sharedMapIds: ['m1', 'm1', '', 'a/b', 7, null, 'm2', '..', '__x__'] }), ['m1', 'm2']);
  assert.deepEqual(sharedMapIdsOf({ sharedMapIds: 'm1' }), []);
  assert.deepEqual(sharedMapIdsOf(null), []);
  assert.deepEqual(allowedPackIdsOf({ settings: { allowedPackIds: ['p1', 'p1', 'x/y'] } }), ['p1']);
  assert.deepEqual(allowedPackIdsOf({ settings: 'x' }), []);
  assert.deepEqual(allowedPackIdsOf({}), []);
  const many = Array.from({ length: 500 }, (_, i) => `m${i}`);
  assert.equal(sharedMapIdsOf({ sharedMapIds: many }).length, MAX_JOIN_GRANTS);
  assert.equal(isPlainDocId('abc'), true);
  assert.equal(isPlainDocId('x'.repeat(201)), false);
});

// ── the joiner's name ────────────────────────────────────────────────────────────────────

test('name: the claimed name, in the case the person chose when their profile matches it', () => {
  assert.equal(pickJoinerName(['ariadne'], 'Ariadne'), 'Ariadne');
  assert.equal(pickJoinerName(['ariadne'], 'ARIADNE'), 'ARIADNE');
});

test('name: profile text that is not a claimed name is ignored (no borrowing someone else\'s name)', () => {
  assert.equal(pickJoinerName(['ariadne'], 'TheRealDM'), 'ariadne');
  assert.equal(pickJoinerName([], 'TheRealDM'), 'Player');
  assert.equal(pickJoinerName([], null), 'Player');
  assert.equal(pickJoinerName([null, 7, ''], 'x'), 'Player');
});

test('name: with several claimed names, the profile\'s one wins; otherwise a stable pick', () => {
  assert.equal(pickJoinerName(['zed', 'bob'], 'Zed'), 'Zed');
  assert.equal(pickJoinerName(['zed', 'bob'], 'nobody'), 'bob');
});

test('name: control and formatting characters stripped, one line, capped', () => {
  assert.equal(cleanDisplayName('Ari\u0000\u0007ad‮ne'), 'Ariadne');
  assert.equal(cleanDisplayName('  two\nlines\there  '), 'two lines here');
  assert.equal(cleanDisplayName('a'.repeat(80)).length, 30);
  assert.equal(cleanDisplayName(5), '');
  assert.equal(pickJoinerName(['‮​'], '‮​'), 'Player');
  assert.equal(pickJoinerName(['x'.repeat(60)], null), 'x'.repeat(30));
});

// ── normalising ──────────────────────────────────────────────────────────────────────────

test('normalise: trim, upper-case, spaces out, prefix and dashes restored', () => {
  for (const norm of [serverNormalize, normalizeInviteCode]) {
    assert.equal(norm('  h4e-abcde-fghjk '), CODE);
    assert.equal(norm('ABCDEFGHJK'), CODE);
    assert.equal(norm('abcde-fghjk'), CODE);
    assert.equal(norm('H4EABCDEFGHJK'), CODE);
    assert.equal(norm('H4E- ABCDE -FGHJK'), CODE);
    assert.equal(norm('h4e-abcd'), 'H4E-ABCD');
    assert.equal(norm(undefined), '');
    assert.equal(norm(42), '');
  }
});

test('server and client agree on the format', () => {
  assert.equal(SERVER_ALPHABET, INVITE_CODE_ALPHABET);
  assert.equal(SERVER_STRONG.source, STRONG_INVITE_CODE_RE.source);
  assert.equal(SERVER_RETIRED.source, RETIRED_INVITE_CODE_RE.source);
});

// ── the client's generator ───────────────────────────────────────────────────────────────

test('generator: H4E-XXXXX-XXXXX from the 32-character alphabet', () => {
  assert.equal(INVITE_CODE_ALPHABET.length, 32);
  assert.equal(new Set(INVITE_CODE_ALPHABET).size, 32);
  assert.doesNotMatch(INVITE_CODE_ALPHABET, /[01OI]/);
  const seen = new Set<string>();
  for (let i = 0; i < 2000; i++) {
    const c = generateInviteCode();
    assert.match(c, /^H4E-[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    assert.equal(c.length, 15);
    assert.ok(isStrongInviteCode(c), c);
    for (const ch of c.slice(4).replace('-', '')) assert.ok(INVITE_CODE_ALPHABET.includes(ch), ch);
    seen.add(c);
  }
  assert.equal(seen.size, 2000, 'no repeats in 2000 codes');
  assert.ok(INVITE_CODE_INPUT_MAX >= 15);
});

test('generator: every byte maps evenly (byte & 31), drawn from the random source given', () => {
  const all = (b: number) => (bytes: Uint8Array) => { bytes.fill(b); return bytes; };
  assert.equal(generateInviteCode(all(0)), 'H4E-AAAAA-AAAAA');
  assert.equal(generateInviteCode(all(31)), 'H4E-99999-99999');
  assert.equal(generateInviteCode(all(32)), 'H4E-AAAAA-AAAAA');
  assert.equal(generateInviteCode(all(255)), 'H4E-99999-99999');
  // each of the 32 characters is reached by exactly 8 byte values
  const counts = new Map<string, number>();
  for (let b = 0; b < 256; b++) {
    const ch = generateInviteCode(all(b))[4];
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  assert.equal(counts.size, 32);
  for (const n of counts.values()) assert.equal(n, 8);
});

test('generator: the cryptographic source, never Math.random', () => {
  const src = readFileSync(new URL('../../packages/client/src/utils/inviteCode.ts', import.meta.url), 'utf8');
  assert.match(src, /crypto\.getRandomValues/);
  assert.doesNotMatch(src, /Math\.random/);
  const campaigns = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const codeSection = campaigns.slice(campaigns.indexOf('// ── Invite code generation'), campaigns.indexOf('// ── Campaign CRUD'));
  assert.doesNotMatch(codeSection, /Math\.random/);
  assert.doesNotMatch(campaigns, /isInviteCodeTaken|lookupInviteCode/, 'no client reads of existing code documents');
  const orig = Math.random;
  Math.random = () => { throw new Error('Math.random used'); };
  try { assert.ok(isStrongInviteCode(generateInviteCode())); } finally { Math.random = orig; }
});

test('needs a strong code: old, missing or odd codes yes; current ones no', () => {
  for (const c of ['H4E-ABCD', '', null, undefined, 42, 'H4E-ABCDE-FGHJ', 'h4e-abcde-fghjk']) {
    assert.equal(needsStrongInviteCode(c), true, String(c));
  }
  assert.equal(needsStrongInviteCode(CODE), false);
  assert.equal(needsStrongInviteCode(generateInviteCode()), false);
  assert.equal(isRetiredInviteCode('H4E-ABCD'), true);
  assert.equal(isRetiredInviteCode(CODE), false);
});
