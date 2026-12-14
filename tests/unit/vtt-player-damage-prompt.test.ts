import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { applyDamageRelay, TABLE_DMS } from '../../packages/client/src/utils/tableRelay.ts';
import { applyPromptRiderSummary } from '../../packages/client/src/utils/applyPromptRiders.ts';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const ast = ts.createSourceFile('VttPage.ts', script, ts.ScriptTarget.Latest, true);
function declaration(name: string) {
  const node = ast.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name
    || ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(ast) === name));
  assert(node, name); return node.getText(ast);
}
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const requestCode = transpile(declaration('requestedDamageResults') + '\n' + declaration('withoutSkipped') + '\n' + declaration('onRequestApplyDamage'));
const approveCode = transpile(declaration('approveApplyPrompt'));
const relay = script.match(/attackResult\.value = res;\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*(if \(!isDm\.value && !isProving\.value\) void onRequestApplyDamage\(false\);)/)?.[1];
assert(relay, 'normal resolution must relay damage after publishing the result');
function result() {
  return { powerName: 'Twin Strike', targets: [
    { tokenId: 'goblin', hit: true, applyDamage: 8, damageRoll: { total: 5 } },
    { tokenId: 'orc', hit: false, applyDamage: 3, damageRoll: null },
  ], missHalf: true, effects: [], alwaysEffects: [], missEffects: [] };
}
function harness(send?: (payload: any) => Promise<void>) {
  const payloads: any[] = []; const toasts: string[] = [];
  const attackResult = { value: result() as any };
  const tokens = [{ id: 'goblin', currentHp: 30 }, { id: 'orc', currentHp: 30 }];
  const deps = {
    attackResult, campaign: { value: { dmUid: 'dm' } }, campaignId: 'campaign',
    currentUserId: { value: 'player' }, selectedCharName: { value: 'Archer' }, currentUserName: { value: 'Player' },
    attackDamageType: { value: 'fire' }, lastAttackerTokenId: { value: 'archer' },
    sendVttPrompt: async (_campaign: string, p: any) => { payloads.push(p); await send?.(p); },
    toast: { success: (m: string) => toasts.push(m), error: (m: string) => toasts.push(m) },
    // 0.8.351 (V-PERM): results whose forced movement the player places themselves (none here).
    playerPlacesForcedMove: new WeakSet<object>(),
    // 0.8.351 (V-PERM-B): the request goes to every DM of the table through applyDamageRelay.
    applyDamageRelay,
    // 0.8.365 (lane R): the user's own side of the card's lines lands from this screen; riders unticked stay off.
    store: { tokens }, landOwnLines: () => {}, settleNextAttacks: () => {}, attackSkips: { value: new Set<string>() },
    // (main's onRequestApplyDamage offers the attack's feature moments too — a dependency this harness lacked.)
    offerAttackFeatureMoments: () => {},
    // 0.8.367 (lane P): the request carries the attack's form and template for the DM's effect (none here).
    tableAttackFxLog: () => null, lastResolutionMeta: { value: null },
  };
  const request = new Function(...Object.keys(deps), `${requestCode}; return onRequestApplyDamage;`)(...Object.values(deps));
  const acknowledgements: string[] = [];
  const approveDeps = {
    store: { tokens }, tokenEffects: { async applyDamage(tok: any, damage: number) { tok.currentHp -= damage; } },
    isMinionToken: () => false, engine: undefined, applyHitEffectsToToken: () => {},
    resolveVttPrompt: async (_campaign: string, id: string) => { acknowledgements.push(id); },
    logDoorEvent: async () => {}, campaignId: 'campaign',
    // 0.8.353 (V-PERM-C): the approve's log line names the riders it put on.
    applyPromptRiderSummary, CONDITIONS_4E: {},
    // 0.8.363 (cPqkTY5A): the approval plays the attack's effects through the one function (engine/fx/attackEffects).
    attackFxTarget: (tok: any, outcome: string) => ({ tokenId: tok.id, outcome }), attackFxAttacker: () => null,
    playTableAttackFx: () => {}, attackFxBroadcast: () => null, isTokenConcealed: () => false, concealedCharacterIds: () => new Set(),
    // 0.8.367 (lane P): the request's form names the kind of effect.
    attackKindOf: () => 'other',
    // (main's approval lands a seated creature's damage in the fight the table runs — lane C, 0.8.367; none here.)
    relayFightPlace: () => 'token', landApplyInFight: async () => {},
    // 0.8.365 (lane R): riders the DM unticked on the card; next-attack riders the attack spent come off the target.
    promptSkips: { value: new Map() }, spendNextAttacksOn: () => {},
    // 0.8.367 (lane C): a target a table-run fight seats is landed in the fight; none here, so every target is the board's.
    relayFightPlace: () => 'board', landApplyInFight: async () => {},
  };
  const approve = new Function(...Object.keys(approveDeps), `${approveCode}; return approveApplyPrompt;`)(...Object.values(approveDeps));
  const resolve = (dm = false, proving = false) => new Function('isDm', 'isProving', 'onRequestApplyDamage', relay!)({ value: dm }, { value: proving }, request);
  return { request, approve, resolve, attackResult, payloads, toasts, tokens, acknowledgements };
}
async function flush() { for (let i = 0; i < 10; i++) await Promise.resolve(); }

test('normal player resolution sends DM approval without clicking; only approval changes HP', async () => {
  const h = harness(); const original = h.attackResult.value;
  h.resolve(); await flush();
  assert.equal(h.attackResult.value, original, 'player readout remains visible');
  assert.equal(h.payloads.length, 1);
  const p = h.payloads[0];
  assert.equal(p.kind, 'apply-damage'); assert.equal(p.toUid, TABLE_DMS); assert.equal(p.fromUid, 'player');
  assert.deepEqual(p.applyTargets, [{ tokenId: 'goblin', damage: 8, hit: true }, { tokenId: 'orc', damage: 3, hit: false }]);
  assert.equal(p.damageType, 'fire'); assert.equal(p.attackerTokenId, 'archer');
  assert.deepEqual(h.tokens.map(t => t.currentHp), [30, 30]);
  await h.approve({ ...p, id: 'prompt' });
  assert.deepEqual(h.tokens.map(t => t.currentHp), [22, 27]);
  assert.deepEqual(h.acknowledgements, ['prompt']);
});

test('automatic send and manual click cannot duplicate a pending or completed request', async () => {
  let complete!: () => void;
  const h = harness(() => new Promise<void>(r => { complete = r; }));
  const res = h.attackResult.value;
  h.resolve(); await h.request();
  assert.equal(h.payloads.length, 1); assert.equal(h.attackResult.value, null);
  complete(); await flush();
  h.attackResult.value = res; await h.request(); assert.equal(h.payloads.length, 1);
});

test('failed automatic send retains the result and allows manual retry', async () => {
  let fail = true;
  const h = harness(async () => { if (fail) throw new Error('offline'); });
  const res = h.attackResult.value;
  h.resolve(); await flush(); assert.equal(h.attackResult.value, res);
  fail = false; await h.request();
  assert.equal(h.payloads.length, 2); assert.equal(h.toasts.at(-1), 'Sent to the DM.');
});

test('DM and Proving resolutions do not auto-send; ordinary misses send nothing', async () => {
  const h = harness(); h.resolve(true); h.resolve(false, true); assert.equal(h.payloads.length, 0);
  h.attackResult.value = { ...result(), missHalf: false, targets: [{ tokenId: 'goblin', hit: false, applyDamage: null, damageRoll: null }] };
  h.resolve(); await flush(); assert.equal(h.payloads.length, 0);
});
