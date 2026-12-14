/**
 * Opening a character must not write it back.
 *
 * The builder page tracks unsaved changes by hashing `serializePayload()`
 * against the hash it took when the character loaded, and quietly cloud-saves
 * a few seconds after that hash moves (UX audit 2026-08-22 — levelling a saved
 * character and navigating away used to lose everything since the last manual
 * Save).
 *
 * The load-time item-rules refresh moves that hash with nobody having touched
 * anything: it lands AFTER `lastSaved` is stamped, so merely OPENING a legacy
 * character queued a full-payload Firestore write. The page re-baselines on
 * the store's `payloadHealedAt` counter instead.
 *
 * These run the page's OWN statements — extracted from BuilderPage.vue and
 * executed against real Vue reactivity with a stub store — so the test cannot
 * drift from the shipped logic the way a re-implementation would.
 */
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ts from 'typescript';
import { ref, computed, watch, reactive, nextTick } from 'vue';

const source = fs.readFileSync('packages/client/src/pages/BuilderPage.vue', 'utf8');
const script = source.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const ast = ts.createSourceFile('builder.ts', script, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

/** The unsaved-changes and autosave statements, lifted verbatim. */
const WANTED_NAMES = ['lastSavedHash', 'hasUnsavedChanges', 'autosaveEligible', 'cloudAutosaveTimer'];
const wanted = ast.statements.filter(n =>
  (ts.isFunctionDeclaration(n) && ['computeHash', 'onBeforeUnload'].includes(n.name?.text ?? ''))
  || (ts.isVariableStatement(n) && n.declarationList.declarations.some(d => WANTED_NAMES.includes(d.name.getText(ast))))
  || (ts.isExpressionStatement(n) && /^watch\((\(\) => store\.(lastSaved|payloadHealedAt)|hasUnsavedChanges)\b/.test(n.getText(ast).replace(/\s+/g, ' ')))
);
const extracted = wanted.map(n => n.getText(ast)).join('\n');

// The three watches this behaviour rests on must all be present — if the page
// is refactored so one of them is named differently, this test fails loudly
// rather than silently proving nothing.
assert.match(extracted, /watch\(\(\) => store\.lastSaved/, 'the load/save baseline watch');
assert.match(extracted, /watch\(\(\) => store\.payloadHealedAt/, 'the heal re-baseline watch');
assert.match(extracted, /watch\(hasUnsavedChanges/, 'the cloud autosave watch');
assert.match(extracted, /function onBeforeUnload/, 'the tab-close guard');

const compiled = ts.transpileModule(extracted, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
}).outputText;

/** A stub store whose payload the test can move, plus a save() call log. */
function setup() {
  const saves: number[] = [];
  const timers: Array<{ fn: () => void; cleared: boolean }> = [];
  // Reactive, like the real Pinia store: the page's `computed` and `watch`
  // only see a change if the thing they read is tracked. A plain object here
  // would make every assertion below pass for the wrong reason.
  const store = reactive({
    lastSaved: null as Date | null,
    payloadHealedAt: 0,
    /** The payload as it stood the instant before the last heal. */
    payloadHashBeforeHeal: '',
    charId: 'char-1',
    characterName: 'Songblade Bard',
    saving: false,
    payload: { level: 10, itemRulesRev: 0, rules: [] as string[] },
    serializePayload() { return this.payload; },
    save() { saves.push(Date.now()); return Promise.resolve('char-1'); },
  });
  const ctx: Record<string, unknown> = {
    ref, computed, watch, console,
    store,
    auth: { currentUser: { uid: 'u1' } },
    setTimeout: (fn: () => void) => { const t = { fn, cleared: false }; timers.push(t); return t; },
    clearTimeout: (t: { cleared: boolean }) => { t.cleared = true; },
  };
  vm.createContext(ctx);
  vm.runInContext(compiled, ctx);
  // `const`/`let` at a script's top level live in the context's lexical
  // scope, not on the global object — read them by evaluating in the context.
  const dirty = (): boolean => vm.runInContext('hasUnsavedChanges.value', ctx) as boolean;
  /** Fire every armed (uncleared) autosave timer, as the clock would. */
  const runTimers = () => { for (const t of timers.splice(0)) if (!t.cleared) t.fn(); };
  /** The store's heal, in the order the real one does it: record what the
   *  payload was, replace it, then announce. */
  const heal = (next: typeof store.payload) => {
    store.payloadHashBeforeHeal = JSON.stringify(store.payload);
    store.payload = next;
    store.payloadHealedAt++;
  };
  /** Would the tab-close warning fire right now? */
  const unloadBlocks = (): boolean => {
    let prevented = false;
    vm.runInContext('__e', Object.assign(ctx, { __e: { preventDefault: () => { prevented = true; }, returnValue: '' } }));
    vm.runInContext('onBeforeUnload(__e)', ctx);
    return prevented;
  };
  return { dirty, store, saves, runTimers, heal, unloadBlocks };
}

/** The store reactivity the page watches is plain object mutation here, so the
 *  watchers are driven the way Vue drives them: a tick per change. */
const settle = async () => { for (let i = 0; i < 4; i++) await nextTick(); };

test('CONTROL: the baseline is live, so the assertions below mean something', async () => {
  // Without this, a broken baseline (one that never gets taken) would make
  // every "stays clean" assertion pass for the wrong reason.
  const { dirty, store, saves, runTimers, heal, unloadBlocks } = setup();
  store.lastSaved = new Date();
  await settle();
  assert.equal(dirty(), false, 'a freshly loaded character is clean');

  store.payload = { level: 11, itemRulesRev: 0, rules: [] };
  await settle();
  assert.equal(dirty(), true, 'and an edit really does register as dirty');
  runTimers();
  await settle();
  assert.equal(saves.length, 1, 'and really does reach the cloud autosave');
});

test('a load-time heal leaves the document clean and writes nothing', async () => {
  const { dirty, store, saves, runTimers, heal, unloadBlocks } = setup();

  // The character loads: the page takes its baseline hash.
  store.lastSaved = new Date();
  await settle();
  assert.equal(dirty(), false, 'a freshly loaded character is clean');

  // The item-rules refresh lands: the payload really did change (the songblade
  // gained its marker, and the save records the revision it came from) …
  heal({ level: 10, itemRulesRev: 1, rules: ['_ImplementForPower'] });
  await settle();

  // … and the page treats it as what it is — not a user edit.
  assert.equal(dirty(), false,
    'a heal nobody asked for does not make the document dirty');
  runTimers();
  await settle();
  assert.deepEqual(saves, [], 'and no cloud autosave was queued or fired');
});

test('a real edit after a heal saves the refreshed rules with it', async () => {
  const { dirty, store, saves, runTimers, heal, unloadBlocks } = setup();
  store.lastSaved = new Date();
  await settle();

  heal({ level: 10, itemRulesRev: 1, rules: ['_ImplementForPower'] });
  await settle();

  // Now the player does something.
  store.payload = { level: 11, itemRulesRev: 1, rules: ['_ImplementForPower'] };
  await settle();
  assert.equal(dirty(), true, 'a user edit is still dirty');

  runTimers();
  await settle();
  assert.equal(saves.length, 1, 'the autosave fires for the edit');
  assert.equal(store.payload.itemRulesRev, 1,
    'and what it writes carries the healed rules — they were never rolled back, only un-flagged');
});

test('a heal before the character is loaded is ignored', async () => {
  const { dirty, store, saves, runTimers, heal, unloadBlocks } = setup();
  // No baseline yet (no lastSaved): an unsaved draft has no cloud document to
  // dirty, and `lastSavedHash` is empty.
  heal({ level: 10, itemRulesRev: 1, rules: ['_ImplementForPower'] });
  await settle();
  assert.equal(dirty(), false);
  runTimers();
  await settle();
  assert.deepEqual(saves, []);
});

// ── the race: an edit already in flight when the heal lands ───────────────

test('an edit made BEFORE the heal keeps its dirty status and its guards', async () => {
  // The window is real: the refresh is one HTTP round trip behind the load,
  // and a player who starts typing immediately is inside it. Re-baselining
  // over that edit clears the one flag the autosave timer, the route-leave
  // guard and the beforeunload warning all read — so it would be lost on the
  // next close with nothing shown.
  const { dirty, store, saves, runTimers, heal, unloadBlocks } = setup();
  store.lastSaved = new Date();
  await settle();
  assert.equal(dirty(), false);
  assert.equal(unloadBlocks(), false, 'nothing to warn about yet');

  // The player edits …
  store.payload = { level: 11, itemRulesRev: 0, rules: [] };
  await settle();
  assert.equal(dirty(), true);

  // … and the refresh lands on top of it.
  heal({ level: 11, itemRulesRev: 1, rules: ['_ImplementForPower'] });
  await settle();

  assert.equal(dirty(), true,
    'the pending edit keeps the document dirty — the heal does not clear it');
  assert.equal(unloadBlocks(), true,
    'so closing the tab still warns');
  runTimers();
  await settle();
  assert.equal(saves.length, 1, 'and the autosave still fires for the edit');
  assert.deepEqual(store.payload, { level: 11, itemRulesRev: 1, rules: ['_ImplementForPower'] },
    'what it writes carries both the edit and the healed rules');
});

test('the guards go quiet again once a clean heal is re-baselined', async () => {
  const { dirty, store, runTimers, heal, unloadBlocks } = setup();
  store.lastSaved = new Date();
  await settle();

  heal({ level: 10, itemRulesRev: 1, rules: ['_ImplementForPower'] });
  await settle();
  assert.equal(dirty(), false);
  assert.equal(unloadBlocks(), false,
    'a character the player only opened does not warn them on the way out');
  runTimers();
});
