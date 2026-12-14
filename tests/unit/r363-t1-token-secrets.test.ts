/**
 * 0.8.363 (lane T1, item 1a — the gap lane D left): a token the DM has hidden must not reach a player's browser at all.
 *
 * firestore.rules /tokens now lets a player read a token only when it is not hidden, or when it is their own; the
 * client listens the way the rule can prove (useTokenSync): the DM team on one full listener, a player on two
 * (`hidden == false` and `ownerId == uid`). These tests pin the client half: which queries each role opens, that a hide
 * drops exactly that token from a player's store and a reveal brings it back, that a player's own hidden token stays,
 * that the DM's tab fills a missing `hidden` field, that every token it writes carries the field, and that a role
 * change re-listens and prunes what the new role may not hold. The rule half is in scripts/check-vtt-rules.mjs; the
 * two-seat probe reads a hidden token's document with the player's credentials (scripts/qa-tmp/r363/t1-table-probe.mjs).
 *
 * Run: node --import tsx --test tests/unit/r363-t1-token-secrets.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import ts from 'typescript';
import { tokenWriteAllowed, isPermissionDenied } from '../../packages/client/src/utils/vttPermissions.ts';
import { cleanClocks } from '../../packages/client/src/utils/heroPublicState.ts';
import { cleanRevealSteps } from '../../packages/client/src/utils/creatureView.ts';

type Change = { type: 'added' | 'modified' | 'removed'; id: string; data?: Record<string, unknown> };

function harness() {
  const src = readFileSync(new URL('../../packages/client/src/composables/useTokenSync.ts', import.meta.url), 'utf8');
  const code = ts.transpileModule(src, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
  const store = {
    tokens: [] as Array<{ id: string; name?: string; initials?: string }>,
    upsertToken(t: { id: string }) { const i = this.tokens.findIndex(x => x.id === t.id); if (i >= 0) this.tokens[i] = { ...this.tokens[i], ...t }; else this.tokens.push(t); },
    removeToken(id: string) { this.tokens = this.tokens.filter(t => t.id !== id); },
  };
  /** Open listeners by the query they were opened with: 'all', 'hidden==false', 'ownerId==<uid>'. */
  const listeners = new Map<string, { cb: (s: unknown) => void; err: (e: unknown) => void }>();
  const firestore = {
    collection: () => ({ q: 'all' }),
    query: (_ref: unknown, w: { q: string }) => ({ q: w.q }),
    where: (field: string, _op: string, value: unknown) => ({ q: `${field}==${value}` }),
    doc: (_db: unknown, ...segs: string[]) => ({ path: segs.join('/') }),
    serverTimestamp: () => '<ts>',
    // 0.8.365 (lane TB): the real call is `onSnapshot(q, { includeMetadataChanges: true }, next, error)`.
    onSnapshot: (ref: { q: string }, ...args: unknown[]) => {
      const [cb, err] = args.filter(a => typeof a === 'function') as [(s: unknown) => void, (e: unknown) => void];
      listeners.set(ref.q, { cb, err });
      return () => { listeners.delete(ref.q); };
    },
    setDoc: async (ref: { path: string }, data: Record<string, unknown>) => { writes.push({ path: ref.path, data }); },
    deleteDoc: async () => {},
  };
  const modules: Record<string, unknown> = {
    vue: { ref: (v: unknown) => ({ value: v }) },
    'firebase/firestore': firestore,
    '../firebase.js': { getDb: () => ({}) },
    '../stores/mapEditor.js': { useMapEditorStore: () => store },
    '../utils/vttPermissions.js': { tokenWriteAllowed, isPermissionDenied },
    '../utils/heroPublicState.js': { cleanClocks },
    '../utils/creatureView.js': { cleanRevealSteps },
  };
  const exports: Record<string, unknown> = {};
  new Function('require', 'exports', code)((m: string) => {
    if (!(m in modules)) throw new Error(`unexpected import ${m}`);
    return modules[m];
  }, exports);
  const useTokenSync = exports.useTokenSync as (cid: string, opts?: unknown) => Record<string, (...a: any[]) => any>;
  const deliver = (q: string, changes: Change[]) => {
    const l = listeners.get(q);
    assert(l, `no listener on ${q} (open: ${[...listeners.keys()].join(', ')})`);
    l.cb({ metadata: { fromCache: false, hasPendingWrites: false }, docChanges: () => changes.map(c => ({ type: c.type, doc: { id: c.id, data: () => c.data ?? {} } })) });
  };
  return { useTokenSync, writes, store, listeners, deliver };
}

const ids = (h: ReturnType<typeof harness>) => h.store.tokens.map(t => t.id).sort();

test("a player listens only with the two queries the rule can prove; the DM team with one full listener", () => {
  const h = harness();
  const p = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false });
  p.startSync();
  assert.deepEqual([...h.listeners.keys()].sort(), ['hidden==false', 'ownerId==p1']);
  assert.equal(p.syncMode(), 'player');
  p.stopSync();
  assert.equal(h.listeners.size, 0);
  const dm = h.useTokenSync('cT', { uid: () => 'dm', runsTable: () => true });
  dm.startSync();
  assert.deepEqual([...h.listeners.keys()], ['all']);
  assert.equal(dm.syncMode(), 'table');
});

test('a hide drops exactly that token from a player\'s store, a reveal brings it back', () => {
  const h = harness();
  const p = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false });
  p.startSync();
  h.deliver('hidden==false', [
    { type: 'added', id: 'tP1', data: { ownerId: 'p1', name: 'Artur', hidden: false } },
    { type: 'added', id: 'tOrc', data: { ownerId: 'dm', name: 'Orc Raider', hidden: false } },
    { type: 'added', id: 'tWolf', data: { ownerId: 'dm', name: 'Wolf', hidden: false } },
  ]);
  h.deliver('ownerId==p1', [{ type: 'added', id: 'tP1', data: { ownerId: 'p1', name: 'Artur', hidden: false } }]);
  assert.deepEqual(ids(h), ['tOrc', 'tP1', 'tWolf']);
  // The DM hides the orc: it leaves the `hidden == false` result set.
  h.deliver('hidden==false', [{ type: 'removed', id: 'tOrc', data: { ownerId: 'dm', name: 'Orc Raider', hidden: true } }]);
  assert.deepEqual(ids(h), ['tP1', 'tWolf'], 'only the orc went');
  assert.equal(p.isRemote('tOrc'), false, 'and the client no longer counts it as a server token');
  // Revealed again: it is added back.
  h.deliver('hidden==false', [{ type: 'added', id: 'tOrc', data: { ownerId: 'dm', name: 'Orc Raider', hidden: false } }]);
  assert.deepEqual(ids(h), ['tOrc', 'tP1', 'tWolf']);
});

test("a player's own token the DM hides stays on their screen (the owner listener still holds it)", () => {
  const h = harness();
  const p = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false });
  p.startSync();
  h.deliver('hidden==false', [{ type: 'added', id: 'tP1', data: { ownerId: 'p1', name: 'Artur', hidden: false } }]);
  h.deliver('ownerId==p1', [{ type: 'added', id: 'tP1', data: { ownerId: 'p1', name: 'Artur', hidden: false } }]);
  h.deliver('hidden==false', [{ type: 'removed', id: 'tP1' }]);
  h.deliver('ownerId==p1', [{ type: 'modified', id: 'tP1', data: { ownerId: 'p1', name: 'Artur', hidden: true } }]);
  assert.deepEqual(ids(h), ['tP1']);
  assert.equal(p.mayWrite('update', 'tP1'), true, 'still theirs to move');
  // Handed to somebody else while hidden: now nobody holds it here.
  h.deliver('ownerId==p1', [{ type: 'removed', id: 'tP1' }]);
  assert.deepEqual(ids(h), []);
});

test("a player's own moves still write, and a monster's still do not", async () => {
  const h = harness();
  const p = h.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false, onRefused: () => {} });
  p.startSync();
  h.deliver('hidden==false', [
    { type: 'added', id: 'tP1', data: { ownerId: 'p1', hidden: false } },
    { type: 'added', id: 'tOrc', data: { ownerId: 'dm', hidden: false } },
  ]);
  h.deliver('ownerId==p1', [{ type: 'added', id: 'tP1', data: { ownerId: 'p1', hidden: false } }]);
  assert.equal(await p.pushTokenMove('tP1', 2, 2), true);
  assert.equal(await p.pushTokenMove('tOrc', 2, 2), false);
  assert.equal(h.writes.length, 1);
});

test("the DM's tab fills a missing `hidden` (a player's `hidden == false` listener would never see the token)", async () => {
  const h = harness();
  const dm = h.useTokenSync('cT', { uid: () => 'dm', runsTable: () => true });
  dm.startSync();
  h.deliver('all', [
    { type: 'added', id: 'tOld', data: { ownerId: 'dm', name: 'Old token' } },
    { type: 'added', id: 'tNew', data: { ownerId: 'dm', name: 'New token', hidden: false } },
    { type: 'added', id: 'tSecret', data: { ownerId: 'dm', name: 'Lurker', hidden: true } },
  ]);
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(h.writes.map(w => [w.path.split('/').pop(), w.data.hidden]), [['tOld', false]]);
  // A player's client never writes it (it cannot read a document without it anyway).
  const h2 = harness();
  const p = h2.useTokenSync('cT', { uid: () => 'p1', runsTable: () => false });
  p.startSync();
  h2.deliver('ownerId==p1', [{ type: 'added', id: 'tP1', data: { ownerId: 'p1' } }]);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(h2.writes.length, 0);
});

test('every token the DM team writes whole carries a boolean `hidden`', async () => {
  const h = harness();
  const dm = h.useTokenSync('cT', { uid: () => 'dm', runsTable: () => true });
  await dm.addToken({ id: 'tA', name: 'A', statusEffects: [] });
  await dm.addToken({ id: 'tB', name: 'B', statusEffects: [], hidden: true });
  assert.deepEqual(h.writes.map(w => w.data.hidden), [false, true]);
});

test('a role change re-listens: a demoted DM tab loses the hidden tokens, a promoted player gains them', () => {
  const h = harness();
  let dmNow = true;
  const s = h.useTokenSync('cT', { uid: () => 'u1', runsTable: () => dmNow });
  s.startSync();
  h.deliver('all', [
    { type: 'added', id: 'tOrc', data: { ownerId: 'dm', hidden: false } },
    { type: 'added', id: 'tLurker', data: { ownerId: 'dm', hidden: true } },
  ]);
  assert.deepEqual(ids(h), ['tLurker', 'tOrc']);
  dmNow = false;
  s.syncRoleChanged();
  assert.deepEqual([...h.listeners.keys()].sort(), ['hidden==false', 'ownerId==u1']);
  h.deliver('hidden==false', [{ type: 'added', id: 'tOrc', data: { ownerId: 'dm', hidden: false } }]);
  assert.deepEqual(ids(h), ['tLurker', 'tOrc'], 'nothing pruned until both new listeners have answered');
  h.deliver('ownerId==u1', []);
  assert.deepEqual(ids(h), ['tOrc'], 'the hidden one is gone from the store');
  dmNow = true;
  s.syncRoleChanged();
  assert.deepEqual([...h.listeners.keys()], ['all']);
  h.deliver('all', [
    { type: 'added', id: 'tOrc', data: { ownerId: 'dm', hidden: false } },
    { type: 'added', id: 'tLurker', data: { ownerId: 'dm', hidden: true } },
  ]);
  assert.deepEqual(ids(h), ['tLurker', 'tOrc']);
});

test('a tab that thought it ran the table but is refused the full list listens as a player instead', () => {
  const h = harness();
  const s = h.useTokenSync('cT', { uid: () => 'u1', runsTable: () => true });
  s.startSync();
  const warn = console.warn; console.warn = () => {};
  try { h.listeners.get('all')!.err(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })); }
  finally { console.warn = warn; }
  assert.deepEqual([...h.listeners.keys()].sort(), ['hidden==false', 'ownerId==u1']);
  assert.equal(s.syncMode(), 'player');
});

// ── The other readers of the token documents ─────────────────────────────────────────────────────────────────────────
const SESSION_INIT = readFileSync(new URL('../../packages/client/src/composables/useSessionInitiative.ts', import.meta.url), 'utf8');
const TRACKER = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
const VTT = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

test("the sheet's initiative strip reads the tokens with the same two queries, and leaves out a row whose token it may not read", () => {
  assert.match(SESSION_INIT, /where\('hidden', '==', false\)/);
  assert.match(SESSION_INIT, /where\('ownerId', '==', uid\)/);
  assert.doesNotMatch(SESSION_INIT, /onSnapshot\(collection\(/, 'no unfiltered token listener left');
  assert.match(SESSION_INIT, /if \(c\.tokenId\) return null;/);
});

test("the player's initiative list and the TV view leave out a row naming a token the player was not sent", () => {
  assert.match(TRACKER, /if \(known && c\.tokenId && !known\.has\(c\.tokenId\) && c\.ownerId !== props\.currentUserId\) return \[\];/);
  assert.match(VTT, /if \(c\.tokenId && !isDm\.value\) return false;/);
  // 0.8.366 (lane M, 1lD3s05x): a campaign table never takes the map file's own list on any seat (the session's tokens
  // of the map in view are the table's; the map's own go up once, by the DM, as documents); a delve as before.
  assert.match(VTT, /const sessionTokens = !perMap && \(opts\.resumeSession \|\| !isDm\.value\) \? \[\.\.\.store\.tokens\] : null;/,
    "a player's screen never takes the map file's own token list");
  assert.match(VTT, /mapBaked = \[\.\.\.store\.tokens\];\s+store\.tokens\.splice\(0, store\.tokens\.length\);/);
  assert.match(VTT, /tokenSync\.syncRoleChanged\(\)/);
});

test('usePlayerView, which nothing called, is gone: the canvas\'s playerViewPolicy and tokenConcealedFromViewer are the one model', () => {
  assert.equal(existsSync(new URL('../../packages/client/src/composables/usePlayerView.ts', import.meta.url)), false);
});
