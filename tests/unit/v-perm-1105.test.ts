/**
 * 0.8.351 (lane V-PERM): the permission leftovers of C-PERM (OWED-1105 item 24) — the client side.
 *   1. relays to every DM of the table (utils/tableRelay.ts) and the DM tab's claim-then-write (VttPage landTableRelay);
 *   2. the rules' relay whitelist and the client's are the same lists (firestore.rules ↔ RELAY_KEYS / condition ids);
 *   3. a player's forced move of a monster goes to the DMs; a token with no character gets its temporary hit points
 *      through the DMs; an effect-only card's conditions on a monster go to the DMs;
 *   4. a player's death save on the tracker is kept on the live doc, and the tracker reads it on both sides;
 *   5. a hidden character's token carries `hidden` on its own document (hiddenCharacterTokens.ts);
 *   6. the map share follows campaign membership (meta.campaignIds) and an editor save never wipes it;
 *   7. the token sync carries tempHp and hiddenWithCharacter both ways.
 * The rule side of every cell is scripts/check-vtt-rules.mjs (emulator).
 *
 * Run: node --import tsx --test tests/unit/v-perm-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  TABLE_DMS, RELAY_KEYS, RELAY_CONDITION_IDS, RELAY_KINDS, designateRelay, forcedMoveRelay, tempHpRelay, conditionRelay,
  relayLanding, relayKeysRefused,
} from '../../packages/client/src/utils/tableRelay.ts';
import { hiddenCharacterTokenPatches, placeHidden } from '../../packages/client/src/utils/hiddenCharacterTokens.ts';
import { tokenWriteAllowed, isPermissionDenied } from '../../packages/client/src/utils/vttPermissions.ts';
import { cleanRevealSteps } from '../../packages/client/src/utils/creatureView.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RULES = read('firestore.rules');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_SCRIPT = VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT_SCRIPT, ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function declarationIn(ast: ts.SourceFile, name: string): string {
  const node = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name
    || ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(ast) === name));
  assert(node, name);
  return node.getText(ast);
}
const vttDecl = (name: string) => declarationIn(VTT_AST, name);
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const B = { fromUid: 'p1', fromName: 'Artur', tokenId: 'tOrc', tokenName: 'Orc Raider' };

// ── 1. the relay bodies ──────────────────────────────────────────────────────────────────────────────────────────────
test('every relay body is addressed to the table\'s DMs and carries only its kind\'s keys', () => {
  const bodies = [
    designateRelay({ ...B, conditionId: 'curse', source: 'Artur' }),
    forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 5, y: 3 }, moveType: 'push', distance: 2 }),
    tempHpRelay({ ...B, amount: 5, source: 'Inspiring Word' }),
    conditionRelay({ ...B, op: 'add', conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' }),
    conditionRelay({ ...B, op: 'add', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur' }),
  ];
  for (const b of bodies) {
    assert.equal(b.toUid, TABLE_DMS);
    assert.deepEqual(relayKeysRefused({ ...b, createdAt: 'ts' }), [], `${b.kind}: ${Object.keys(b).join(',')}`);
  }
  assert.deepEqual(relayKeysRefused({ kind: 'forced-move', toUid: TABLE_DMS, currentHp: 0 }), ['currentHp']);
  assert.ok(!('whose' in bodies[3]), 'no whose key when the duration is not turn-bound');
  const long = designateRelay({ ...B, fromName: 'x'.repeat(200), conditionId: 'curse', source: 'y'.repeat(200) });
  assert.ok(String(long.fromName).length <= 80 && String(long.source).length <= 80 && String(long.label).length <= 200);
});

// ── 2. the rules hold the same lists ─────────────────────────────────────────────────────────────────────────────────
test('firestore.rules accepts exactly the relay keys and condition ids the client sends', () => {
  const block = RULES.slice(RULES.indexOf('0.8.351 (V-PERM): relay prompts'), RULES.indexOf('end 0.8.351 (V-PERM)', RULES.indexOf('0.8.351 (V-PERM): relay prompts')));
  assert.ok(block.length > 100, 'the relay block is in firestore.rules');
  const common = block.match(/\['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt'\]/);
  assert.ok(common, 'common keys');
  const ids = [...block.match(/function relayConditionIds\(\) \{\s*return \[([\s\S]*?)\];/)![1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(ids, [...RELAY_CONDITION_IDS]);
  // 0.8.363 (T2): 'effect' has a block of its own (validEffectRelay — tests/unit/t2-effect-relay-1205.test.ts pins it).
  for (const kind of RELAY_KINDS.filter(k => k !== 'effect')) {
    const m = block.match(new RegExp(`d\\.kind == '${kind}' && relayKeysOk\\(\\[([^\\]]*)\\]\\)`));
    assert.ok(m, kind);
    const extra = [...m![1].matchAll(/'([^']+)'/g)].map(x => x[1]);
    assert.deepEqual([...RELAY_KEYS[kind]].sort(), ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt', ...extra].sort(), kind);
  }
  assert.match(RULES, /request\.resource\.data\.get\('toUid', ''\) != 'table-dms' \|\| request\.resource\.data\.get\('kind', ''\) == 'effect'\s*\|\| validTableRelay\(\)/);
});

// ── the DM tab's checks ──────────────────────────────────────────────────────────────────────────────────────────────
const orc = { id: 'tOrc', name: 'Orc Raider', x: 3, y: 3, activeConditions: [{ conditionId: 'curse', source: 'Artur' }] };
const ally = { id: 'tGuard', name: 'Town Guard', x: 1, y: 1 };
const hero = { id: 'tKael', name: 'Kael', x: 0, y: 0, characterId: 'c1' };
const board = [orc, ally, hero];
const asPrompt = (b: Record<string, unknown>) => b as unknown as Parameters<typeof relayLanding>[0];

test('relayLanding: a designation, a push within its distance, temporary hit points on an NPC, a condition', () => {
  assert.deepEqual(relayLanding(asPrompt(designateRelay({ ...B, conditionId: 'quarry', source: 'Artur' })), board),
    { ok: true, action: { kind: 'designate', tokenId: 'tOrc', conditionId: 'quarry', source: 'Artur' } });
  assert.deepEqual(relayLanding(asPrompt(forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 5, y: 4 }, moveType: 'push', distance: 2 })), board, { width: 12, height: 10 }),
    { ok: true, action: { kind: 'move', tokenId: 'tOrc', x: 5, y: 4, moveType: 'push', squares: 2 } });
  assert.deepEqual(relayLanding(asPrompt(tempHpRelay({ ...B, tokenId: 'tGuard', tokenName: 'Town Guard', amount: 6, source: 'Inspiring Word' })), board),
    { ok: true, action: { kind: 'temp-hp', tokenId: 'tGuard', amount: 6, source: 'Inspiring Word' } });
  assert.deepEqual(relayLanding(asPrompt(conditionRelay({ ...B, op: 'add', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur' })), board),
    { ok: true, action: { kind: 'add-condition', tokenId: 'tOrc', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur' } });
  assert.deepEqual(relayLanding(asPrompt(conditionRelay({ ...B, op: 'remove', conditionId: 'curse', source: 'Artur', duration: 'encounter' })), board),
    { ok: true, action: { kind: 'remove-condition', tokenId: 'tOrc', conditionId: 'curse' } });
});

test('relayLanding refuses what the board says is stale or out of bounds', () => {
  const why = (b: Record<string, unknown>, grid?: { width: number; height: number }) => {
    const v = relayLanding(asPrompt(b), board, grid);
    assert.equal(v.ok, false, JSON.stringify(b));
    return (v as { reason: string }).reason;
  };
  assert.match(why({ ...designateRelay({ ...B, conditionId: 'curse', source: 'Artur' }), tokenId: 'tGone' }), /no longer on the map/);
  assert.match(why(designateRelay({ ...B, conditionId: 'owned', source: 'Artur' })), /unknown designation/);
  assert.match(why(forcedMoveRelay({ ...B, from: { x: 2, y: 3 }, to: { x: 4, y: 3 }, moveType: 'push', distance: 2 })), /has moved since/);
  assert.match(why(forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 7, y: 3 }, moveType: 'push', distance: 2 })), /more than the push 2/);
  assert.match(why(forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 3, y: 3 }, moveType: 'slide', distance: 2 })), /already stands/);
  assert.match(why(forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 4, y: 3 }, moveType: 'push', distance: 2 }), { width: 4, height: 4 }), /off the map/);
  assert.match(why({ ...forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 4, y: 3 }, moveType: 'push', distance: 2 }), moveType: 'teleport' }), /unknown forced movement/);
  assert.match(why(tempHpRelay({ ...B, tokenId: 'tKael', tokenName: 'Kael', amount: 5, source: 'x' })), /is a character/);
  assert.match(why({ ...tempHpRelay({ ...B, amount: 5, source: 'x' }), amount: 0 }), /out of range/);
  assert.match(why(conditionRelay({ ...B, op: 'remove', conditionId: 'curse', source: 'Mira', duration: 'encounter' })), /no curse from Mira/);
  assert.match(why({ ...conditionRelay({ ...B, op: 'add', conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' }), duration: 'forever' }), /unknown duration/);
  assert.match(why({ kind: 'apply-damage', toUid: TABLE_DMS, tokenId: 'tOrc', fromUid: 'p1', fromName: 'x' }), /not a relay/);
});

// ── the DM tab claims, checks and writes (VttPage landTableRelay) ────────────────────────────────────────────────────
function landHarness(claimed: Record<string, unknown> | null) {
  const code = transpile(vttDecl('landTableRelay'));
  const calls: string[] = [];
  const tokens = [{ ...orc, activeConditions: [...orc.activeConditions], statusEffects: [] as string[] }, { ...ally, statusEffects: [] as string[] }];
  const deps = {
    claimVttPrompt: async (_c: string, id: string) => { calls.push(`claim ${id}`); return claimed; },
    campaignId: 'cT', relayLanding,
    // 0.8.367 (lane C): no fight the table runs here — every relay lands on the board.
    relayFightPlace: () => 'board', tableRelaySeen: new Set<string>(), landRelayInFight: async () => {},
    store: { tokens, gridWidth: 12, gridHeight: 10, tokensOnActiveFloor: () => tokens },
    toast: { info: (m: string) => calls.push(`toast ${m}`) },
    applyDesignation: (t: { id: string }, c: string, s: string) => calls.push(`designate ${t.id} ${c}<${s}`),
    tokenSync: { pushTokenMove: async (id: string, x: number, y: number) => { calls.push(`move ${id} ${x},${y}`); return true; } },
    checkTrapSpring: () => {}, engine: null, tokenViewAsDm: { value: true }, fogSync: null,
    tokenEffects: {
      grantTempHp: async (t: { id: string }, a: number, s: string) => { calls.push(`temp ${t.id} ${a} ${s}`); },
      addCondition: async (t: { id: string }, c: string, d: { type: string; whose?: string }, s: string) => { calls.push(`add ${t.id} ${c} ${d.type}${d.whose ? `/${d.whose}` : ''} ${s}`); },
      removeCondition: async (t: { id: string }, c: string) => { calls.push(`remove ${t.id} ${c}`); },
    },
  };
  const land = new Function(...Object.keys(deps), `${code}; return landTableRelay;`)(...Object.values(deps));
  return { land, calls, tokens };
}

test('the DM tab lands a claimed relay — and lands nothing when another DM tab claimed it first', async () => {
  let h = landHarness({ id: 'r1', ...designateRelay({ ...B, conditionId: 'curse', source: 'Artur' }) });
  await h.land({ id: 'r1' }); await flush();
  assert.deepEqual(h.calls, ['claim r1', 'designate tOrc curse<Artur']);

  h = landHarness({ id: 'r2', ...forcedMoveRelay({ ...B, from: { x: 3, y: 3 }, to: { x: 4, y: 5 }, moveType: 'slide', distance: 2 }) });
  await h.land({ id: 'r2' }); await flush();
  assert.deepEqual(h.calls, ['claim r2', 'move tOrc 4,5']);
  assert.deepEqual([h.tokens[0].x, h.tokens[0].y], [4, 5]);

  h = landHarness({ id: 'r3', ...tempHpRelay({ ...B, tokenId: 'tGuard', tokenName: 'Town Guard', amount: 5, source: 'Inspiring Word' }) });
  await h.land({ id: 'r3' }); await flush();
  assert.deepEqual(h.calls, ['claim r3', 'temp tGuard 5 Inspiring Word']);

  h = landHarness({ id: 'r4', ...conditionRelay({ ...B, op: 'add', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur' }) });
  await h.land({ id: 'r4' }); await flush();
  assert.deepEqual(h.calls, ['claim r4', 'add tOrc dazed untilEndOfNextTurn/tArtur Artur']);

  h = landHarness({ id: 'r5', ...conditionRelay({ ...B, op: 'add', conditionId: 'dazed', source: 'Artur', duration: 'untilEndOfNextTurn' }) });
  await h.land({ id: 'r5' }); await flush();
  assert.deepEqual(h.calls, ['claim r5', 'add tOrc dazed encounter Artur'], 'a turn-bound duration with no turn to end it lasts the encounter');

  h = landHarness(null);
  await h.land({ id: 'r6' }); await flush();
  assert.deepEqual(h.calls, ['claim r6'], 'claimed elsewhere: nothing written');

  h = landHarness({ id: 'r7', ...forcedMoveRelay({ ...B, from: { x: 1, y: 1 }, to: { x: 2, y: 1 }, moveType: 'push', distance: 1 }) });
  await h.land({ id: 'r7' }); await flush();
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[1], /^toast Artur's forced movement was not applied — Orc Raider has moved since/);
});

test('every DM tab watches the relays: the owner, a co-DM, a non-owner dm row — never a delve', () => {
  const sync = vttDecl('syncTableRelayWatch');
  // 0.8.367 (lane C): during a fight the table runs too (its relays go into the fight); never a delve.
  assert.match(sync, /isDm\.value && !isDelve\.value/);
  assert.match(sync, /watchVttPrompts\(campaignId, TABLE_DMS,/);
  assert.match(VTT_SCRIPT, /watch\(\[isDm, isProving, isDelve, currentUserId\], syncTableRelayWatch\);/);
  // The watch reads isProving at once, so it must sit below its declaration (a TDZ at setup otherwise).
  assert.ok(VTT_SCRIPT.indexOf('watch([isDm, isProving, isDelve, currentUserId], syncTableRelayWatch);')
    > VTT_SCRIPT.indexOf('const isProving = computed('), 'below isProving');
  assert.match(VTT, /const isDm = computed\(\(\) => isOwner\.value \|\| vttSession\.isCoDM\.value \|\| vttSession\.memberRole\.value === 'dm'\);/);
  assert.match(vttDecl('relayDesignation'), /designateRelay\(/);
});

// ── 3. the player's side ─────────────────────────────────────────────────────────────────────────────────────────────
test("a player's push of a monster: moved on their screen, relayed to the DMs, never written", async () => {
  const code = transpile(vttDecl('commitForcedMove'));
  const sent: any[] = []; const pushed: string[] = []; const logs: string[] = [];
  const monster = { id: 'tOrc', name: 'Orc Raider', x: 3, y: 3 };
  const queue = { value: { tokenIds: ['tOrc'], type: 'push', distance: 2, attackerTokenId: 'tArtur' } as any };
  const deps = {
    forcedMoveQueue: queue, forcedMoveCurrent: { get value() { return queue.value ? monster : null; } },
    isDm: { value: false }, tokenSync: { mayWrite: () => false, pushTokenMove: async (id: string) => { pushed.push(id); return true; } },
    currentUserId: { value: 'p1' }, selectedCharName: { value: 'Artur' }, currentUserName: { value: 'P' },
    relayToTableDms: async (b: any) => { sent.push(b); return true; }, forcedMoveRelay,
    engine: null, store: { tokensOnActiveFloor: () => [] }, tokenViewAsDm: { value: false },
    logDoorEvent: async (m: string) => { logs.push(m); },
  };
  const commit = new Function(...Object.keys(deps), `${code}; return commitForcedMove;`)(...Object.values(deps));
  commit(5, 3); await flush();
  assert.deepEqual(pushed, [], 'no token write from the player');
  assert.deepEqual([monster.x, monster.y], [5, 3], 'their screen shows it at once');
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].kind, sent[0].toUid, sent[0].x, sent[0].y, sent[0].fromX, sent[0].fromY, sent[0].moveType, sent[0].distance],
    ['forced-move', TABLE_DMS, 5, 3, 3, 3, 'push', 2]);
  assert.equal(queue.value, null);
  assert.ok(logs.some(l => /Orc Raider is pushed/.test(l)));
});

test("the player's own resolution queues the push and the DM's approve no longer queues it too", () => {
  const q = vttDecl('queuePlayerForcedMove');
  assert.match(q, /playerPlacesForcedMove\.add\(res\)/);
  assert.match(vttDecl('onRequestApplyDamage'), /playerPlacesForcedMove\.has\(res\) \? \{ forcedMoveByPlayer: true \}/);
  assert.match(vttDecl('approveApplyPrompt'), /hitTokens\.length > 0 && !p\.forcedMoveByPlayer/);
  // queued BEFORE the request is sent (the request reads the flag synchronously)
  const i = VTT_SCRIPT.indexOf('if (!isDm.value && !isProving.value) queuePlayerForcedMove(res);');
  const j = VTT_SCRIPT.indexOf('if (!isDm.value && !isProving.value) void onRequestApplyDamage(false);');
  assert.ok(i > 0 && j > i);
});

test('temporary hit points on a token with no character go to the DMs when this screen may not write it', async () => {
  const code = transpile(vttDecl('landTempHp'));
  const sent: any[] = []; const granted: string[] = []; const toasts: string[] = [];
  const guard = { id: 'tGuard', name: 'Town Guard', ownerId: 'dm', tempHp: 0 } as any;
  const mk = (mayWrite: boolean, dm = false) => new Function(...Object.keys(deps(mayWrite, dm)), `${code}; return landTempHp;`)(...Object.values(deps(mayWrite, dm)));
  const deps = (mayWrite: boolean, dm: boolean) => ({
    selectedCharId: { value: 'c1' }, combatResources: {}, persistLiveState: () => {}, logDoorEvent: async () => {},
    currentUserId: { value: 'p1' }, myCharacters: { value: [] }, isDm: { value: dm },
    tokenSync: { mayWrite: () => mayWrite },
    tokenEffects: { grantTempHp: async (t: any, a: number) => { granted.push(`${t.id} ${a}`); } },
    relayToTableDms: async (b: any) => { sent.push(b); return true; }, tempHpRelay,
    selectedCharName: { value: 'Mira' }, currentUserName: { value: 'P' },
    toast: { info: (m: string) => toasts.push(m), warn: (m: string) => toasts.push(m) },
    campaign: { value: { dmUid: 'dm' } }, sendVttPrompt: async () => {}, campaignId: 'cT',
    // 0.8.367 (lane C): no fight the table runs here.
    isEngineTable: { value: false }, tableEngineSeats: () => false, tableEngineExtraEdit: () => false,
  });
  await mk(false)(guard, 5, 'Inspiring Word'); await flush();
  assert.deepEqual(granted, []);
  assert.equal(guard.tempHp, 5, 'shown on this screen');
  assert.deepEqual([sent[0].kind, sent[0].toUid, sent[0].tokenId, sent[0].amount], ['temp-hp', TABLE_DMS, 'tGuard', 5]);
  await mk(true)({ ...guard, id: 'tMine', tempHp: 0 }, 4, 'x'); await flush();
  assert.deepEqual(granted, ['tMine 4'], 'a token this screen owns is written directly');
  await mk(false, true)({ ...guard, id: 'tDm', tempHp: 0 }, 3, 'x'); await flush();
  assert.deepEqual(granted, ['tMine 4', 'tDm 3'], 'the DM writes directly');
});

test("an effect-only card's conditions on a selected monster go to the DMs (and the DM writes them directly)", async () => {
  const code = transpile(vttDecl('landCardConditions'));
  const parse = (await import('../../packages/shared/src/rules/hitEffects.ts')).parseHitEffects;
  const run = (mayWrite: boolean, dm: boolean, targets: any[]) => {
    const sent: any[] = []; const added: string[] = []; const toasts: string[] = []; const relayed: any[] = [];
    const me = { id: 'tArtur', name: 'Artur', ownerId: 'p1' };
    const deps = {
      parseHitEffects: parse, selectedCharacterToken: () => me, myToken: { value: me },
      effectsTokens: { value: targets }, currentUserId: { value: 'p1' }, selectedCharName: { value: 'Artur' }, currentUserName: { value: 'P' },
      isDm: { value: dm }, tokenSync: { mayWrite: () => mayWrite },
      tokenEffects: { addCondition: async (t: any, c: string, d: any, s: string) => { added.push(`${t.id} ${c} ${d.type}${d.whose ? `/${d.whose}` : ''} ${s}`); } },
      relayToTableDms: async (b: any) => { sent.push(b); return true; }, conditionRelay,
      relayEffectTo: async (t: any, e: any) => { relayed.push([t.id, e]); return 'sent'; },
      engine: null, store: { tokensOnActiveFloor: () => [] }, tokenViewAsDm: { value: false },
      toast: { info: (m: string) => toasts.push(m) },
    };
    const fn = new Function(...Object.keys(deps), `${code}; return landCardConditions;`)(...Object.values(deps));
    fn({ name: 'Hindering Call', effectLine: null }, { Effect: 'The target is slowed until the end of your next turn.' });
    return { sent, added, toasts, relayed };
  };
  const monster = () => ({ id: 'tOrc', name: 'Orc Raider', ownerId: 'dm', statusEffects: [] as string[], activeConditions: [] as any[] });
  const m1 = monster();
  let r = run(false, false, [m1]); await flush();
  assert.deepEqual(r.added, []);
  assert.deepEqual([r.sent[0].kind, r.sent[0].op, r.sent[0].conditionId, r.sent[0].duration, r.sent[0].whose], ['condition', 'add', 'slowed', 'untilEndOfNextTurn', 'tArtur']);
  assert.deepEqual(m1.statusEffects, ['slowed'], 'shown on this screen at once');
  r = run(true, true, [monster()]); await flush();
  assert.deepEqual(r.added, ['tOrc slowed untilEndOfNextTurn/tArtur Artur']);
  assert.deepEqual(r.sent, []);
  r = run(false, false, []); await flush();
  assert.deepEqual([r.sent, r.added], [[], []], 'nothing selected: nothing lands');
  r = run(false, false, [{ id: 'tMira', name: 'Mira', ownerId: 'p2', characterId: 'c2', statusEffects: [] }]); await flush();
  assert.deepEqual(r.sent, []);
  // 0.8.363 (T2 item 1): another player's hero — an 'effect' relay to that player's screen (or a DM tab), not a by-hand note.
  assert.deepEqual(r.relayed, [['tMira', { conditionId: 'slowed', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur' }]]);
  assert.match(r.toasts[0], /sent to Mira — it lands when their player \(or the DM\) has the table open/);
});

// ── 4. death saves ───────────────────────────────────────────────────────────────────────────────────────────────────
const TRACKER = read('packages/client/src/components/campaign/InitiativeTracker.vue');
const TRACKER_AST = ts.createSourceFile('Tracker.ts', TRACKER.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
function trackerHarness(props: Record<string, unknown>) {
  const code = transpile(['localDeathFails', 'liveFails', 'failsToDie', 'deathFails', 'rollDeathSave'].map(n => declarationIn(TRACKER_AST, n)).join('\n'));
  const emitted: unknown[][] = []; const updates: unknown[] = [];
  const deps = {
    ref: (v: unknown) => ({ value: v }), props,
    emit: (...a: unknown[]) => emitted.push(a),
    tracker: { updateCombatant: async (id: string, patch: unknown) => { updates.push([id, patch]); } },
  };
  return { ...new Function(...Object.keys(deps), `${code}; return { deathFails, rollDeathSave, localDeathFails };`)(...Object.values(deps)), emitted, updates };
}
const row = { id: 'r1', name: 'Kael', charId: null, tokenId: 'tKael', deathSaveFails: 0 };

test("the tracker reads a character's failed death saves from its live doc (by character or by token)", () => {
  let h = trackerHarness({ isDm: true, liveDeathFails: { 'tok:tKael': 2 } });
  assert.equal(h.deathFails(row), 2);
  h = trackerHarness({ isDm: true, liveDeathFails: { c9: 1 } });
  assert.equal(h.deathFails({ ...row, charId: 'c9', tokenId: null }), 1);
  h = trackerHarness({ isDm: true, liveDeathFails: {} });
  assert.equal(h.deathFails({ ...row, deathSaveFails: 1 }), 1, 'no live value: the encounter row as before');
  h = trackerHarness({ isDm: true, liveDeathFails: { 'tok:tKael': 0 } });
  assert.equal(h.deathFails({ ...row, deathSaveFails: 2 }), 0, 'a known live value wins (healed and reset)');
});

test("a player's 💀 Death Save goes to the page (rolled and kept on the live doc), not the encounter doc", async () => {
  const h = trackerHarness({ isDm: false, relayPlayerDeathSaves: true });
  await h.rollDeathSave(row);
  assert.deepEqual(h.updates, []);
  assert.deepEqual(h.emitted, [['player-death-save', { id: 'r1', name: 'Kael', charId: null, tokenId: 'tKael' }]]);
  const dm = trackerHarness({ isDm: true });
  await dm.rollDeathSave({ ...row, charId: 'c1' });
  assert.equal(dm.updates.length, 1, 'the DM still writes the encounter row');
  assert.equal((dm.emitted.find(e => e[0] === 'death-fails') ?? [])[0], 'death-fails', 'and the page mirrors it to the live doc');
});

test("the page rolls a player's tracker death save through the drawer's path and reads failures from the live docs", async () => {
  const code = transpile(['trackerRowCharId', 'onTrackerPlayerDeathSave'].map(vttDecl).join('\n'));
  const calls: string[] = [];
  const deps = {
    store: { tokens: [{ id: 'tKael', characterId: 'c1' }] }, selectedCharId: { value: 'c1' },
    onRollDeathSave: async () => { calls.push('drawer roll'); return { roll: 7, outcome: 'slips closer to death' }; },
    combatLog: { record: (e: any) => { calls.push(`log ${e.kind} ${e.check.total}`); } },
    initiative: { encounter: { value: { round: 2 } } }, toast: { info: (m: string) => calls.push(`toast ${m}`) },
    myCharacters: { value: [{ id: 'c1' }, { id: 'c2' }] },
  };
  const fn = new Function(...Object.keys(deps), `${code}; return onTrackerPlayerDeathSave;`)(...Object.values(deps));
  await fn({ id: 'r1', name: 'Kael', charId: null, tokenId: 'tKael' });
  assert.deepEqual(calls, ['drawer roll', 'log death-save 7']);
  calls.length = 0;
  await fn({ id: 'r2', name: 'Mira', charId: 'c2', tokenId: null });
  assert.match(calls[0], /Pick Mira in your character list first/);
  // persistLiveState carries deathSaves; the DM's live watcher publishes the failures the tracker reads
  // (V-CTABLE: the persist writes the fields this screen changed — localLiveVitals carries the death saves.)
  assert.match(vttDecl('persistLiveState'), /writeLiveVitals\(charId, generation\)/);
  assert.match(vttDecl('localLiveVitals'), /deathSaves: \{ \.\.\.combatResources\.deathSaves\.value \}/);
  assert.match(VTT_SCRIPT, /dmLiveDeathFails\.value = fails;/);
  assert.match(VTT, /:live-death-fails="liveDeathFails"/);
  assert.match(VTT, /@player-death-save="onTrackerPlayerDeathSave"/);
});

// ── 5. hidden characters ─────────────────────────────────────────────────────────────────────────────────────────────
test("a hidden character's tokens are flagged; revealing un-flags only what hiding flagged", () => {
  const hidden = new Set(['cNpc', 'cMira']);
  const tokens = [
    { id: 'a', characterId: 'cNpc', hidden: false },                                   // the DM's NPC → flag
    { id: 'b', characterId: 'cMira', hidden: false, hiddenWithCharacter: false },      // a PLAYER's character → flag too
    { id: 'c', characterId: 'cKael', hidden: true, hiddenWithCharacter: true },        // revealed → un-flag
    { id: 'd', characterId: 'cKael', hidden: true, hiddenWithCharacter: false },       // hidden by hand → stays
    { id: 'e', characterId: null, hidden: false },                                     // a monster → untouched
    { id: 'f', characterId: 'cNpc', hidden: true, hiddenWithCharacter: true },         // already right
  ];
  assert.deepEqual(hiddenCharacterTokenPatches(tokens, hidden), [
    { tokenId: 'a', patch: { hidden: true, hiddenWithCharacter: true } },
    { tokenId: 'b', patch: { hidden: true, hiddenWithCharacter: true } },
    { tokenId: 'c', patch: { hidden: false, hiddenWithCharacter: false } },
  ]);
  assert.equal(placeHidden('cMira', hidden, false), true, 'any hidden character, not only the DM-owned one');
  assert.equal(placeHidden('cMira', hidden, true), false, 'never in a delve');
  assert.equal(placeHidden('cKael', hidden, false), false);
  assert.match(vttDecl('hiddenForDm'), /placeHidden\(charId, hiddenCharacterSet\(campaign\.value\), isProving\.value\)/);
});

// ── 6. the map share follows membership ──────────────────────────────────────────────────────────────────────────────
test('shareMap stamps the campaign on the map, the owner heals older maps, and an editor save never wipes it', () => {
  const camp = read('packages/client/src/firebaseCampaigns.ts');
  const share = camp.slice(camp.indexOf('export async function shareMap'), camp.indexOf('export async function unshareMap'));
  assert.match(share, /'meta\.campaignIds': arrayUnion\(campaignId\)/);
  const unshare = camp.slice(camp.indexOf('export async function unshareMap'), camp.indexOf('export async function stampMapCampaigns'));
  assert.match(unshare, /'meta\.campaignIds': arrayRemove\(campaignId\)/);
  assert.match(camp, /export async function stampMapCampaigns\(campaignId: string, mapIds: readonly string\[\]\)/);
  assert.match(VTT_SCRIPT, /if \(isOwner\.value && !isProving\.value && candidates\.length > 0\) \{\s*void stampMapCampaigns\(campaignId, candidates\)/);
  const maps = read('packages/client/src/api/editorMaps.ts');
  assert.match(maps, /if \(k === 'visibility' \|\| k === 'sharedWith' \|\| k === 'campaignIds' \|\| v === undefined\) continue;/);
  assert.match(RULES, /\|\| sharedViaCampaign\(\)\n\s*\);/);
});

test('a relay claim is a transaction that reads and deletes (two DM tabs: one lands it)', () => {
  const camp = read('packages/client/src/firebaseCampaigns.ts');
  const claim = camp.slice(camp.indexOf('export async function claimVttPrompt'));
  // 0.8.369: the prompt the transaction READ is shown to `accept` before the delete — one it turns down is left in place.
  assert.match(claim, /runTransaction\(getDb\(\), async \(tx\) => \{\s*const snap = await tx\.get\(ref\);\s*if \(!snap\.exists\(\)\) return null;\s*const prompt = \{ id: snap\.id, \.\.\.snap\.data\(\) \} as VttPrompt;\s*if \(accept && !accept\(prompt\)\) return null;\s*tx\.delete\(ref\);\s*return prompt;/);
});

test('0.8.369: a player\'s screen claims an effect relay only when the prompt it reads is still theirs to land', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  const land = vtt.slice(vtt.indexOf('async function landEffectRelay'));
  // A DM tab takes whatever the slot holds (as before); a player's screen asks the table's own rule about the prompt read.
  assert.match(land, /claimVttPrompt\(campaignId, seen\.id, me\.isDm \? undefined : q => mayLandEffect\(q, store\.tokens\.find\(t => t\.id === q\.tokenId\), me\)\)/);
});

// ── 7. the token sync carries tempHp and hiddenWithCharacter ─────────────────────────────────────────────────────────
test('a token\'s temporary hit points and hidden-with-character flag reach the other screens', async () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const upserts: any[] = []; const writes: any[] = [];
  let listener: ((s: unknown) => void) | null = null;
  const modules: Record<string, unknown> = {
    vue: { ref: (v: unknown) => ({ value: v }) },
    'firebase/firestore': {
      collection: () => ({}), doc: (_d: unknown, ...segs: string[]) => ({ path: segs.join('/') }), serverTimestamp: () => '<ts>',
      // 0.8.365 (lane TB): the real call is `onSnapshot(q, { includeMetadataChanges: true }, next, error)`.
      onSnapshot: (_r: unknown, ...args: unknown[]) => { listener = args.find(a => typeof a === 'function') as (s: unknown) => void; return () => {}; },
      setDoc: async (ref: { path: string }, data: unknown) => { writes.push({ path: ref.path, data }); }, deleteDoc: async () => {},
    },
    '../firebase.js': { getDb: () => ({}) },
    '../stores/mapEditor.js': { useMapEditorStore: () => ({ tokens: [], upsertToken: (t: unknown) => upserts.push(t), removeToken() {} }) },
    '../utils/vttPermissions.js': { tokenWriteAllowed, isPermissionDenied },
    '../utils/creatureView.js': { cleanRevealSteps }, // 0.8.363 (lane D)
  };
  const exports: Record<string, any> = {};
  new Function('require', 'exports', code)((m: string) => modules[m], exports);
  const sync = exports.useTokenSync('cT', { uid: () => 'dm', runsTable: () => true });
  sync.startSync();
  (listener as any)({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => [
    { type: 'added', doc: { id: 'tGuard', data: () => ({ name: 'Town Guard', ownerId: 'dm', tempHp: 6 }) } },
    { type: 'added', doc: { id: 'tNpc', data: () => ({ name: 'Spy', ownerId: 'dm', characterId: 'cNpc', hidden: true, hiddenWithCharacter: true }) } },
    { type: 'added', doc: { id: 'tOld', data: () => ({ name: 'Old', ownerId: 'dm' }) } },
  ] });
  assert.deepEqual(upserts.map(t => [t.id, t.tempHp, t.hidden, t.hiddenWithCharacter]),
    [['tGuard', 6, false, false], ['tNpc', 0, true, true], ['tOld', 0, false, false]]);
  await sync.addToken({ id: 'tNew', name: 'Wolf', x: 0, y: 0, size: 'medium', color: 1, initials: 'W', statusEffects: [], elevation: 0, hidden: true, hiddenWithCharacter: true, ownerId: 'dm', visionRange: 0, isPlayerControlled: false, tempHp: 3 });
  // 0.8.363 (lane T1): the DM's tab also fills `hidden` on the two documents above that lack it — find the token's own write.
  const added = writes.find(w => w.path.endsWith('/tNew'));
  assert.deepEqual([added.data.tempHp, added.data.hiddenWithCharacter], [3, true]);
});
