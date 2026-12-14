/**
 * 0.8.349 (lane C-PERM): the VTT route's Firestore writes, by role — the client side of the matrix
 * scripts/check-vtt-rules.mjs pins against the emulator.
 *
 * Telemetry: ten unhandled "Missing or insufficient permissions" on /campaign/:id/vtt in 14 days, five PLAYERS across
 * three campaigns. The writes were the ones a player's role cannot make — a monster's token (a user's Warlock's Curse
 * landed in the same second as one), the encounter document — fired and forgotten, so the rejection had no handler.
 *
 * Run: node --import tsx --test tests/unit/vtt-permissions-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  tokenWriteAllowed, tokenConcealedFromViewer, isTokenConcealed, runsTable, isPermissionDenied,
} from '../../packages/client/src/utils/vttPermissions.ts';
import { designateRelay } from '../../packages/client/src/utils/tableRelay.ts';
import { cleanClocks } from '../../packages/client/src/utils/heroPublicState.ts';
import { cleanRevealSteps } from '../../packages/client/src/utils/creatureView.ts';

// ── The mirror of the token rule (session/current/tokens) — the same cells check-vtt-rules.mjs asserts ──────────────
const P1 = { runsTable: false, uid: 'p1' };
const CELLS: Array<[string, Parameters<typeof tokenWriteAllowed>[0], Parameters<typeof tokenWriteAllowed>[1], boolean]> = [
  ['player moves their own token', 'update', { ...P1, remote: { ownerId: 'p1' } }, true],
  ["player writes a monster's conditions", 'update', { ...P1, remote: { ownerId: 'dm' } }, false],
  ['player writes a token with no ownerId', 'update', { ...P1, remote: { ownerId: null } }, false],
  ['player writes a token the server never sent (setDoc merge = create)', 'update', { ...P1, remote: null }, false],
  ['player creates a token', 'create', { ...P1, remote: null }, false],
  ['player deletes their own token', 'delete', { ...P1, remote: { ownerId: 'p1' } }, false],
  ['grantee moves the granted token', 'update', { runsTable: false, uid: 'p2', remote: { ownerId: 'p2' } }, true],
  ['signed-out writes anything', 'update', { runsTable: false, uid: null, remote: { ownerId: '' } }, false],
  ['co-DM writes a monster', 'update', { runsTable: true, uid: 'codm', remote: { ownerId: 'dm' } }, true],
  ['co-DM creates a token', 'create', { runsTable: true, uid: 'codm', remote: null }, true],
  ['owner deletes a token', 'delete', { runsTable: true, uid: 'dm', remote: { ownerId: 'p1' } }, true],
];
for (const [what, op, ctx, want] of CELLS) {
  test(`token rule mirror: ${what}`, () => assert.equal(tokenWriteAllowed(op, ctx), want));
}

test("runsTable: the owner, or a 'dm' / 'co-dm' member row — the rules' isDMorCoDM()", () => {
  assert.equal(runsTable({ dmUid: 'dm' }, 'dm', null), true);
  assert.equal(runsTable({ dmUid: 'dm' }, 'codm', 'co-dm'), true);
  assert.equal(runsTable({ dmUid: 'dm' }, 'dm2', 'dm'), true);
  assert.equal(runsTable({ dmUid: 'dm' }, 'p1', 'player'), false);
  assert.equal(runsTable({ dmUid: 'dm' }, 'p1', null), false, 'the role not yet arrived reads as a player');
  assert.equal(runsTable(null, null, 'dm'), false);
});

test('isPermissionDenied reads the SDK code and the message', () => {
  assert.equal(isPermissionDenied({ code: 'permission-denied' }), true);
  assert.equal(isPermissionDenied(new Error('Missing or insufficient permissions.')), true);
  assert.equal(isPermissionDenied({ code: 'unavailable' }), false);
  assert.equal(isPermissionDenied(null), false);
});

// ── A hidden character's token (the 0.8.314 owed item) ───────────────────────────────────────────────────────────
test("a hidden CHARACTER's token is kept off a player's board, like a hidden token", () => {
  const hidden = new Set(['npc']);
  const npcTok = { hidden: false, ownerId: 'dm', characterId: 'npc' };
  assert.equal(tokenConcealedFromViewer(npcTok, { isDMView: false, viewerUid: 'p1', hiddenCharacterIds: hidden }), true);
  assert.equal(tokenConcealedFromViewer(npcTok, { isDMView: false, viewerUid: 'p1', hiddenCharacterIds: new Set() }), false,
    'not hidden any more → seen again');
  assert.equal(tokenConcealedFromViewer(npcTok, { isDMView: true, viewerUid: 'codm', hiddenCharacterIds: hidden }), false,
    'the DM view (owner or co-DM) sees it');
  assert.equal(isTokenConcealed(npcTok, hidden), true, 'the DM view dims it');
});

test("a hidden PLAYER's character stays on its own player's board", () => {
  const tok = { hidden: false, ownerId: 'p1', characterId: 'c1' };
  const view = { isDMView: false, hiddenCharacterIds: new Set(['c1']) };
  assert.equal(tokenConcealedFromViewer(tok, { ...view, viewerUid: 'p1' }), false);
  assert.equal(tokenConcealedFromViewer(tok, { ...view, viewerUid: 'p2' }), true);
});

test('a hidden token keeps its old behaviour (owner sees it, the rest do not)', () => {
  const tok = { hidden: true, ownerId: 'p1', characterId: null };
  assert.equal(tokenConcealedFromViewer(tok, { isDMView: false, viewerUid: 'p1' }), false);
  assert.equal(tokenConcealedFromViewer(tok, { isDMView: false, viewerUid: 'p2' }), true);
  assert.equal(tokenConcealedFromViewer({ hidden: false, ownerId: 'dm' }, { isDMView: false, viewerUid: 'p2' }), false);
});

// ── useTokenSync: a write the role cannot make is not attempted, and nothing it does ever rejects ─────────────────────
function loadTokenSync() {
  const src = readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const writes: Array<{ op: string; path: string; data?: unknown }> = [];
  const store = { tokens: [] as Array<{ id: string }>, upserts: [] as string[], removed: [] as string[],
    upsertToken(t: { id: string }) { this.upserts.push(t.id); }, removeToken(id: string) { this.removed.push(id); } };
  let listener: ((snap: unknown) => void) | null = null;
  let failNext: unknown = null;
  const firestore = {
    collection: (..._a: unknown[]) => ({ kind: 'col' }),
    // 0.8.363 (lane T1): a player listens with two queries (`hidden == false`, `ownerId == uid`); these cases feed the
    // first (the shown tokens), as the one listener they were written for.
    query: (ref: unknown) => ref,
    where: () => ({}),
    doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
    serverTimestamp: () => '<ts>',
    // 0.8.365 (lane TB): the real call is `onSnapshot(q, { includeMetadataChanges: true }, next, error)`.
    onSnapshot: (_ref: unknown, ...args: unknown[]) => {
      const cb = args.find(a => typeof a === 'function') as (s: unknown) => void;
      listener ??= cb; return () => { if (listener === cb) listener = null; };
    },
    setDoc: async (ref: { path: string }, data: unknown) => {
      writes.push({ op: 'set', path: ref.path, data });
      if (failNext) { const e = failNext; failNext = null; throw e; }
    },
    deleteDoc: async (ref: { path: string }) => {
      writes.push({ op: 'delete', path: ref.path });
      if (failNext) { const e = failNext; failNext = null; throw e; }
    },
  };
  const modules: Record<string, unknown> = {
    vue: { ref: (v: unknown) => ({ value: v }) },
    'firebase/firestore': firestore,
    '../firebase.js': { getDb: () => ({}) },
    '../stores/mapEditor.js': { useMapEditorStore: () => store },
    '../utils/vttPermissions.js': { tokenWriteAllowed, isPermissionDenied },
    '../utils/heroPublicState.js': { cleanClocks }, // 0.8.363: the hero mirror's clocks
    '../utils/creatureView.js': { cleanRevealSteps }, // 0.8.363 (lane D): a creature's reveal steps
  };
  const exports: Record<string, unknown> = {};
  new Function('require', 'exports', code)((m: string) => {
    if (!(m in modules)) throw new Error(`unexpected import ${m}`);
    return modules[m];
  }, exports);
  const useTokenSync = exports.useTokenSync as (cid: string, opts?: unknown) => Record<string, (...a: any[]) => any>;
  const snapshot = (changes: Array<{ type: string; id: string; data?: Record<string, unknown> }>) => listener?.({
    metadata: { fromCache: false, hasPendingWrites: false },
    docChanges: () => changes.map(c => ({ type: c.type, doc: { id: c.id, data: () => c.data ?? {} } })),
  });
  return { useTokenSync, writes, store, snapshot, fail: (e: unknown) => { failNext = e; } };
}

test("a player's client does not write a token it does not own, and says so instead of throwing", async () => {
  const h = loadTokenSync();
  const refused: Array<{ op: string; tokenId: string; reason: string }> = [];
  const sync = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false, onRefused: (i: any) => refused.push(i) });
  sync.startSync();
  h.snapshot([
    { type: 'added', id: 'tP1', data: { ownerId: 'p1', name: 'Artur' } },
    { type: 'added', id: 'tMonster', data: { ownerId: 'dm', name: 'Orc Raider' } },
    { type: 'added', id: 'tBaked', data: { name: 'Goblin' } },
  ]);
  assert.equal(await sync.pushTokenUpdate('tMonster', { activeConditions: [{ conditionId: 'curse' }] }), false);
  assert.equal(await sync.pushTokenMove('tBaked', 1, 1), false, 'no ownerId on the server = refused by the rules');
  assert.equal(await sync.pushTokenUpdate('tNever', { x: 1 }), false, 'never sent by the server = a create');
  assert.equal(await sync.addToken({ id: 'tNew', name: 'x' }), false);
  assert.equal(await sync.removeToken('tP1'), false);
  assert.deepEqual(h.store.removed, ['tP1'], 'the local removal still happens');
  assert.equal(h.writes.length, 0, 'nothing the rules refuse was sent');
  assert.deepEqual(refused.map(r => `${r.op}:${r.tokenId}:${r.reason}`),
    ['update:tMonster:role', 'update:tBaked:role', 'update:tNever:role', 'create:tNew:role', 'delete:tP1:role']);
  assert.equal(await sync.pushTokenMove('tP1', 2, 2), true, 'their own token still writes');
  assert.equal(h.writes.length, 1);
});

test('a refused write resolves false, reaches onRefused as `rules`, and lets the next server snapshot through', async () => {
  const h = loadTokenSync();
  const refused: Array<{ reason: string }> = [];
  const sync = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false, onRefused: (i: any) => refused.push(i) });
  sync.startSync();
  h.snapshot([{ type: 'added', id: 'tP1', data: { ownerId: 'p1' } }]);
  h.store.upserts.length = 0;
  h.fail(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
  assert.equal(await sync.pushTokenMove('tP1', 9, 9), false);
  assert.deepEqual(refused.map(r => r.reason), ['rules']);
  h.snapshot([{ type: 'modified', id: 'tP1', data: { ownerId: 'p1', x: 1 } }]);
  assert.deepEqual(h.store.upserts, ['tP1'], 'the echo we waited for will not come — the real state is applied');
  h.fail(Object.assign(new Error('offline'), { code: 'unavailable' }));
  assert.equal(await sync.pushTokenUpdate('tP1', { currentHp: 3 }), false);
  assert.deepEqual(refused.map(r => r.reason), ['rules', 'error']);
});

test('a re-owned token (the DM hands it over) becomes the player\'s to write on the next snapshot', async () => {
  const h = loadTokenSync();
  const sync = h.useTokenSync('cT', { uid: () => 'p2', runsTable: () => false, onRefused: () => {} });
  sync.startSync();
  h.snapshot([{ type: 'added', id: 'tGranted', data: { ownerId: 'dm' } }]);
  assert.equal(sync.mayWrite('update', 'tGranted'), false);
  h.snapshot([{ type: 'modified', id: 'tGranted', data: { ownerId: 'p2' } }]);
  assert.equal(sync.mayWrite('update', 'tGranted'), true);
  h.snapshot([{ type: 'removed', id: 'tGranted' }]);
  assert.equal(sync.mayWrite('update', 'tGranted'), false);
});

test('the people running the table write every token; no options keeps the old always-try behaviour, minus the throw', async () => {
  const h = loadTokenSync();
  const dm = h.useTokenSync('cT', { uid: () => 'codm', runsTable: () => true, onRefused: () => {} });
  assert.equal(await dm.addToken({ id: 'tWolf' }), true);
  assert.equal(await dm.pushTokenUpdate('tAnything', { x: 1 }), true);
  assert.equal(await dm.removeToken('tWolf'), true);
  const legacy = h.useTokenSync('cT');
  h.fail(new Error('Missing or insufficient permissions.'));
  const warn = console.warn; console.warn = () => {};
  try { assert.equal(await legacy.pushTokenUpdate('tX', { x: 1 }), false, 'resolves, never rejects'); }
  finally { console.warn = warn; }
});

// ── VttPage: the designation, the prompt the DM lands, the log line ───────────────────────────────────────────────
const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const ast = ts.createSourceFile('VttPage.ts', script, ts.ScriptTarget.Latest, true);
function declaration(name: string): string {
  const node = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name
    || ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(ast) === name));
  assert(node, name); return node.getText(ast);
}
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;

function designationHarness(mayWrite: boolean) {
  const code = transpile(['DESIGNATIONS', 'tryDesignation', 'applyDesignation', 'applyDesignationLocally', 'relayDesignation',
    'relayToTableDms'].map(declaration).join('\n'));
  const monster = { id: 'tOrc', name: 'Orc Raider', x: 3, y: 1, floor: 0, statusEffects: [] as string[], activeConditions: [] as any[] };
  const old = { id: 'tSlinger', name: 'Halfling Slinger', x: 6, y: 1, floor: 0, statusEffects: ['curse'],
    activeConditions: [{ conditionId: 'curse', duration: { type: 'encounter' }, source: 'Artur' }] };
  const me = { id: 'tArtur', name: 'Artur', x: 1, y: 1, floor: 0, ownerId: 'p1', characterId: 'c1', isPlayerControlled: true, statusEffects: [] };
  const sent: any[] = []; const effects: string[] = []; const logs: string[] = []; const toasts: string[] = [];
  const deps = {
    // 0.8.351: V-SIGHT-SEAT's per-seat list is read by tryDesignation's target pick (none kept from this seat here).
    store: { tokens: [me, monster, old], currentFloor: 0, renderHiddenIds: new Set<string>() },
    selectedCharacterToken: () => me, myToken: { value: me }, effectsTokens: { value: [] },
    selectedCharName: { value: 'Artur' }, playerBuild: { value: { level: 3 } }, designationDiceFor: () => '1d6',
    toast: { warn: (m: string) => toasts.push(m), info: (m: string) => toasts.push(m), success: (m: string) => toasts.push(m) },
    tokenSync: { mayWrite: () => mayWrite },
    tokenEffects: {
      addCondition: async (t: any, c: string) => { effects.push(`add ${t.id} ${c}`); },
      removeCondition: async (t: any, c: string) => { effects.push(`remove ${t.id} ${c}`); },
    },
    logDoorEvent: async (m: string) => { logs.push(m); },
    campaign: { value: { dmUid: 'dm' } }, currentUserId: { value: 'p1' }, campaignId: 'cT',
    sendVttPrompt: async (_c: string, p: any) => { sent.push(p); },
    // 0.8.351 (V-PERM): the relay goes to every DM of the table (utils/tableRelay.ts).
    designateRelay,
  };
  const fn = new Function(...Object.keys(deps), `${code}; return { tryDesignation, applyDesignation };`)(...Object.values(deps));
  return { ...fn, monster, old, sent, effects, logs, toasts };
}
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };

test("a player's Warlock's Curse on a monster: marked on their screen, sent to the DM, never written to the monster", async () => {
  const h = designationHarness(false);
  assert.equal(h.tryDesignation({ name: "Warlock's Curse" }, [h.monster]), true);
  await flush();
  assert.deepEqual(h.effects, [], 'no token write from the player');
  assert.deepEqual(h.monster.activeConditions.map((c: any) => `${c.conditionId}<${c.source}`), ['curse<Artur'],
    'the rider dice read the local copy at once');
  assert.deepEqual(h.old.activeConditions, [], 'one curse per warlock: it moved off the old target here too');
  assert.equal(h.sent.length, 1);
  const p = h.sent[0];
  // 0.8.351 (V-PERM): addressed to every DM of the table ('table-dms'), not the owner's uid — a co-DM receives it too.
  assert.deepEqual([p.kind, p.toUid, p.fromUid, p.tokenId, p.conditionId, p.source], ['designate', 'table-dms', 'p1', 'tOrc', 'curse', 'Artur']);
  assert.ok(h.logs.some(l => /Artur designates Orc Raider as their curse/.test(l)));
});

test('the DM (or a co-DM) still writes the designation directly', async () => {
  const h = designationHarness(true);
  h.tryDesignation({ name: "Hunter's Quarry" }, [h.monster]);
  await flush();
  assert.deepEqual(h.sent, []);
  assert.deepEqual(h.effects, ['add tOrc quarry']);
});

test("the DM's client lands a player's designate prompt and resolves it", async () => {
  const code = transpile(declaration('startPromptWatch'));
  const tokens = [{ id: 'tOrc', name: 'Orc Raider', statusEffects: [], activeConditions: [] }];
  const landed: string[] = []; const resolved: string[] = []; const incoming = { value: [] as any[] };
  let cb: ((list: any[]) => void) | null = null;
  const deps = {
    promptsUnsub: null, currentUserId: { value: 'dm' }, campaignId: 'cT',
    watchVttPrompts: (_c: string, _u: string, f: (l: any[]) => void) => { cb = f; return () => {}; },
    isDm: { value: true }, autoApplyDamage: { value: false }, autoApprovedPrompts: new Set<string>(),
    store: { tokens, renderHiddenIds: new Set<string>() }, applyDesignation: (t: any, c: string, s: string) => landed.push(`${t.id} ${c}<${s}`),
    resolveVttPrompt: async (_c: string, id: string) => { resolved.push(id); },
    initiative: {}, logDoorEvent: async () => {}, tokenEffects: {}, approveApplyPrompt: async () => {},
    incomingPrompts: incoming,
  };
  // promptsUnsub is a parameter here, so the function's own assignment to it stays inside the harness.
  const start = new Function(...Object.keys(deps), `${code}; return startPromptWatch;`)(...Object.values(deps));
  start();
  assert.ok(cb, 'watching');
  cb!([{ id: 'pr1', kind: 'designate', toUid: 'dm', fromUid: 'p1', fromName: 'Artur', label: 'curse', tokenId: 'tOrc', conditionId: 'curse', source: 'Artur' }]);
  cb!([{ id: 'pr1', kind: 'designate', toUid: 'dm', fromUid: 'p1', fromName: 'Artur', label: 'curse', tokenId: 'tOrc', conditionId: 'curse', source: 'Artur' }]);
  assert.deepEqual(landed, ['tOrc curse<Artur'], 'landed once, even when the snapshot repeats');
  assert.deepEqual(resolved, ['pr1']);
  assert.deepEqual(incoming.value, [], 'not shown as a card the DM has to press');
});

test('a session log line that the rules or the network refuse is a warning, never an unhandled rejection', async () => {
  const code = transpile(declaration('logDoorEvent'));
  const deps = {
    getAuth: () => ({ currentUser: { uid: 'p1' } }), campaignId: 'cT', currentUserName: { value: 'Artur' },
    serverTimestamp: () => '<ts>',
    addLogEntry: async () => { throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }); },
  };
  const logDoorEvent = new Function(...Object.keys(deps), `${code}; return logDoorEvent;`)(...Object.values(deps));
  const warn = console.warn; const seen: unknown[] = []; console.warn = (...a: unknown[]) => seen.push(a);
  try { await logDoorEvent('Artur designates Orc Raider as their curse.'); } finally { console.warn = warn; }
  assert.equal(seen.length, 1);
});

test('the token sync is told who is looking (VttPage wiring)', () => {
  const decl = declaration('tokenSync');
  assert.match(decl, /useTokenSync\(campaignId, \{/);
  assert.match(decl, /runsTable: \(\) => runsTable\(campaign\.value, authStore\.currentUser\?\.uid, vttSession\.memberRole\.value\)/);
  assert.match(decl, /onRefused:/);
});
