/**
 * Lane V-PERM-C (0.8.353), plan decisions 7 and 8:
 *   1. "can spend a healing surge" for a character the DMs run goes to every DM of the table (surgeSpendRelay) in the
 *      shape firestore.rules accepts; a DM tab holds it as a choice and spends it in one transaction with the live doc;
 *   2. a lapsed table lease is taken over only when it is the very lease the tab watched lapse (leaseTakeoverAllowed);
 *   3. players see other players' heroes by state words (heroPublicState), the token mirror, the HP-number gate;
 *   4. a queued surge change lands exactly once and is never lost (claimQueuedSurge);
 *   5. the damage request's approval card spells out its riders (applyPromptRiders);
 *   7. the join route's homebrew grant reports its error (grantJoinReaders onError, the DM told once).
 * Run: node --import tsx --test tests/unit/v-perm-c-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { TABLE_DMS, promptRecipient } from '../../packages/client/src/utils/tableRelay.ts';
import { surgeSpendRelay, surgeRelayKeysRefused, spendSurgeLivePatch, SURGE_RELAY_KEYS, SURGE_RELAY_MAX_EXTRA } from '../../packages/client/src/utils/tableSurgeRelay.ts';
import { claimQueuedSurge, type LivePatchClaim } from '../../packages/client/src/utils/queuedSurgeClaim.ts';
import { leaseTakeoverAllowed } from '../../packages/client/src/composables/tableLeaseTakeover.ts';
import {
  heroWound, heroStateFromLive, heroStateFromVitals, heroStateOfToken, heroStateWords, heroHpVisible, sameHeroState,
} from '../../packages/client/src/utils/heroPublicState.ts';
import { heroClockOf } from '../../packages/client/src/utils/conditionTiming.ts';
import { applyPromptLines, applyPromptRiderSummary, riderText } from '../../packages/client/src/utils/applyPromptRiders.ts';
import { grantJoinReaders, joinGrantFailureText, notifyJoinGrantFailure } from '../../packages/server/src/services/homebrewVisibility.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RULES = read('firestore.rules');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_SCRIPT = VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT_SCRIPT, ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name
    || ts.isVariableStatement(s) && s.declarationList.declarations.some(d => d.name.getText(VTT_AST) === name));
  assert(node, name);
  return node.getText(VTT_AST);
}
function build<T = any>(names: string[], ret: string, deps: Record<string, unknown>): T {
  const code = transpile(names.map(vttDecl).join('\n'));
  return new Function(...Object.keys(deps), `${code}; return ${ret};`)(...Object.values(deps));
}
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const conditionLabel = (id: string) => id.charAt(0).toUpperCase() + id.slice(1);

// ── 1. the surge choice to the table's DMs ───────────────────────────────────────────────────────────────────────────
test('surgeSpendRelay: to every DM of the table, only the keys and bounds the rules accept', () => {
  const b = surgeSpendRelay({ fromUid: 'p1', fromName: 'Kael', tokenId: 'tSpy', tokenName: 'The Spy', extra: 4.8, source: 'Inspiring Word' });
  assert.deepEqual([b.kind, b.toUid, b.tokenId, b.amount], ['surge', TABLE_DMS, 'tSpy', 4]);
  assert.equal(b.label, 'Inspiring Word: The Spy can spend a healing surge (+4 HP)');
  assert.deepEqual(surgeRelayKeysRefused({ ...b, createdAt: 'ts' }), []);
  assert.deepEqual(surgeRelayKeysRefused({ ...b, charId: 'c' }), ['charId']);
  assert.equal(surgeSpendRelay({ fromUid: 'p', fromName: '', tokenId: 't', tokenName: 'T', extra: 5000, source: 's' }).amount, SURGE_RELAY_MAX_EXTRA);
  assert.equal(surgeSpendRelay({ fromUid: 'p', fromName: '', tokenId: 't', tokenName: 'T', extra: -3, source: 's' }).amount, 0);
  assert.equal(surgeSpendRelay({ fromUid: 'p', fromName: '', tokenId: 't', tokenName: 'T', extra: NaN, source: 's' }).amount, 0);
  const long = surgeSpendRelay({ fromUid: 'p', fromName: 'x'.repeat(200), tokenId: 't', tokenName: 'y'.repeat(300), extra: 1, source: 's' });
  assert.ok(long.fromName.length <= 80 && long.label.length <= 200);
});

test('firestore.rules: validSurgeSpendRelay holds the same keys and bound, and validTableRelay accepts it', () => {
  const start = RULES.indexOf('0.8.353 (V-PERM-C, plan decision 7): "can spend a healing surge"');
  const block = RULES.slice(start, RULES.indexOf('end 0.8.353 (V-PERM-C)', start));
  assert.ok(start > 0 && block.length > 200, 'the V-PERM-C block is in firestore.rules');
  const keys = [...block.match(/hasOnly\(\[([\s\S]*?)\]\)/)![1].matchAll(/'([^']+)'/g)].map(m => m[1]).sort();
  assert.deepEqual(keys, [...SURGE_RELAY_KEYS].sort());
  assert.match(block, new RegExp(`relayInt\\(d\\.get\\('amount', -1\\), 0, ${SURGE_RELAY_MAX_EXTRA}\\)`));
  assert.match(block, /exists\(\/databases\/\$\(database\)\/documents\/campaigns\/\$\(campaignId\)\/session\/\$\(docId\)\/tokens\/\$\(d\.tokenId\)\)/);
  // 0.8.363: validTableRelay gained an arm after this one (join initiative reaches the DM team).
  assert.match(RULES, /\|\| validSurgeSpendRelay\(d\)\s+\/\/ 0\.8\.363 \(lane V1\)\s+\|\| validJoinInitiativeRelay\(d\)\);/);
  // the co-DM's reach to the live doc the table stamped
  assert.match(RULES, /function isDmOfLiveCampaign\(\) \{[\s\S]*?isDmOfCampaign\(resource\.data\.campaignId\);/);
  assert.match(RULES, /\|\| isDmOfLiveCampaign\(\)\n\s*\|\| isLinkedCampaignDm\(\)/);
});

test('spendSurgeLivePatch: the surge value plus the extra, capped; dying and bloodied end; none left → null', () => {
  assert.deepEqual(spendSurgeLivePatch({ currentHp: -3, maxHp: 40, surgesUsed: 2, maxSurges: 8, surgeValue: 10, conditions: ['dying', 'bloodied', 'prone'] }, 4),
    { patch: { currentHp: 14, surgesUsed: 3, conditions: ['bloodied', 'prone'] }, healed: 14 });
  assert.deepEqual(spendSurgeLivePatch({ currentHp: 35, maxHp: 40, surgesUsed: 0, maxSurges: 8, surgeValue: 10, conditions: [] }, 0),
    { patch: { currentHp: 40, surgesUsed: 1, conditions: [] }, healed: 5 });
  assert.equal(spendSurgeLivePatch({ currentHp: 5, maxHp: 40, surgesUsed: 8, maxSurges: 8, surgeValue: 10 }, 0), null);
  assert.equal(spendSurgeLivePatch({ currentHp: 5, maxHp: 40, surgesUsed: 0, maxSurges: 8 }, 0)!.patch.currentHp, 15, 'a quarter of max when no surge value');
});

test('landHeal: "can spend a healing surge" for a character a DM runs goes to the table\'s DMs; a player\'s character to its player', () => {
  const body = vttDecl('landHeal');
  assert.match(body, /if \(promptRecipient\(t\.ownerId, isTableDmUid\) === TABLE_DMS\) \{ await sendSurgeRelay\(t, extra, source\); return(?: 'sent')?; \}/); // 0.8.353 (V-CTABLE2): landHeal returns what happened
  const isDm = (u: string) => u === 'dm' || u === 'codm';
  assert.equal(promptRecipient('dm', isDm), TABLE_DMS);
  assert.equal(promptRecipient('codm', isDm), TABLE_DMS);
  assert.equal(promptRecipient('', isDm), TABLE_DMS);
  assert.equal(promptRecipient('p2', isDm), 'p2');
});

test('every DM tab holds a surge choice for Spend / Dismiss (never lands it on arrival)', () => {
  const calls: string[] = [];
  const deps = {
    tableRelaySeen: new Set<string>(), tableDmPending: { value: [] as any[] }, autoApplyDamage: { value: true },
    approveTableApply: async (p: any) => { calls.push(`apply ${p.id}`); },
    landTableSurgeAdjust: async (p: any) => { calls.push(`adjust ${p.id}`); },
    landTableRelay: async (p: any) => { calls.push(`relay ${p.id}`); },
  };
  const route = build(['onTableDmPrompts'], 'onTableDmPrompts', deps);
  const list = [{ id: 'g1', kind: 'surge' }, { id: 'h1', kind: 'heal' }];
  route(list); route(list);
  assert.deepEqual(calls, ['relay h1']);
  assert.deepEqual(deps.tableDmPending.value.map((p: any) => p.id), ['g1']);
  route([]);
  assert.deepEqual(deps.tableDmPending.value, [], 'another DM answered it: gone');
  assert.match(VTT, /p\.kind === 'surge'" class="rr-roll" @click="p\.toUid === TABLE_DMS \? answerTableSurge\(p, true\) : answerSurgePrompt\(p, true\)"/);
  assert.match(VTT, /@click="p\.kind === 'surge' && p\.toUid === TABLE_DMS \? answerTableSurge\(p, false\) : answerSurgePrompt\(p, false\)"/);
});

function surgeHarness(opts: { claim?: any; live?: Record<string, unknown> | null; refuse?: boolean; selected?: string | null; noToken?: boolean }) {
  const calls: string[] = [];
  const live = opts.live === undefined ? { currentHp: 4, maxHp: 30, surgesUsed: 1, maxSurges: 6, surgeValue: 7, conditions: [] } : opts.live;
  let promptThere = true;
  const tok = { id: 'tSpy', name: 'The Spy', characterId: 'cSpy' };
  const deps = {
    tableRelaySeen: new Set<string>(), tableDmPending: { value: [{ id: 'g1' }, { id: 'g2' }] },
    store: { tokens: opts.noToken ? [] : [tok] }, campaignId: 'cT', selectedCharId: { value: opts.selected ?? null }, liveLoaded: true,
    claimVttPrompt: async (_c: string, id: string) => { calls.push(`claim ${id}`); const was = promptThere; promptThere = false; return was ? { id } : null; },
    claimWithLivePatch: async (_seen: any, charId: string, _t: any, patchOf: (l: any) => any) => {
      if (opts.refuse) return { status: 'refused' };
      if (!promptThere) return { status: 'gone' };
      if (!live) return { status: 'no-live' };
      const patch = patchOf(live);
      if (patch) Object.assign(live, patch);
      promptThere = false;
      calls.push(`landed ${charId}`);
      return { status: 'landed', patch };
    },
    spendSurgeLivePatch,
    combatResources: { spendSurge: (x: number) => { calls.push(`own surge +${x}`); return 9; } },
    persistLiveState: () => calls.push('persist'),
    logDoorEvent: async (m: string) => { calls.push(`log ${m}`); },
    toast: { info: (m: string) => calls.push(`toast ${m}`) },
  };
  const answer = build(['answerTableSurge'], 'answerTableSurge', deps);
  return { answer, calls, deps, live, promptThere: () => promptThere };
}

test('answerTableSurge: Spend lands on THAT character\'s live doc in the claim\'s transaction; refused stays; Dismiss lands nothing', async () => {
  const p = { id: 'g1', kind: 'surge', toUid: TABLE_DMS, tokenId: 'tSpy', amount: 3, fromName: 'Kael', label: 'Inspiring Word: The Spy can spend a healing surge (+3 HP)' };
  let h = surgeHarness({});
  await h.answer(p, true); await flush();
  assert.deepEqual(h.live, { currentHp: 14, maxHp: 30, surgesUsed: 2, maxSurges: 6, surgeValue: 7, conditions: [] });
  assert.ok(h.calls.includes('log The Spy spends a healing surge (+10 HP) — Inspiring Word.'));
  assert.deepEqual(h.deps.tableDmPending.value.map((x: any) => x.id), ['g2']);
  assert.equal(h.promptThere(), false);

  h = surgeHarness({ refuse: true });
  await h.answer(p, true); await flush();
  assert.equal(h.promptThere(), true, 'a tab the rules refuse leaves it for one they allow');
  assert.ok(h.calls.some(c => c.startsWith('toast This screen cannot write The Spy')));

  h = surgeHarness({ live: { currentHp: 4, maxHp: 30, surgesUsed: 6, maxSurges: 6 } });
  await h.answer(p, true); await flush();
  assert.ok(h.calls.includes('log The Spy has no healing surge left to spend (Inspiring Word).'));

  h = surgeHarness({ selected: 'cSpy' });
  await h.answer(p, true); await flush();
  assert.deepEqual(h.calls.slice(0, 3), ['claim g1', 'own surge +3', 'persist'], 'this screen\'s own drawer character: through its resources, after the claim');

  h = surgeHarness({});
  await h.answer(p, false); await flush();
  assert.deepEqual(h.calls, ['claim g1', 'log The Spy does not spend a healing surge (Inspiring Word).']);
  assert.equal(h.live!.surgesUsed, 1);

  h = surgeHarness({ noToken: true });
  await h.answer(p, true); await flush();
  assert.ok(h.calls.some(c => /the token is no longer on the map/.test(c)));
});

test('the DM\'s own "prompt a surge" for a character a DM of the table runs goes to the DMs (it spent from the drawer character)', () => {
  assert.match(vttDecl('onPromptSurgeForChar'), /if \(tok && promptRecipient\(target\.ownerUid, isTableDmUid\) === TABLE_DMS\) \{[\s\S]*?await sendSurgeRelay\(tok,/);
  assert.match(vttDecl('promptSurgeForSelection'), /const toDms = effectsTokens\.value\.filter\(t => t\.characterId && promptRecipient\(t\.ownerId, isTableDmUid\) === TABLE_DMS\);/);
});

// ── 2. the lease takeover ────────────────────────────────────────────────────────────────────────────────────────────
test('leaseTakeoverAllowed: only the lease this tab watched lapse; a fresh beat or another takeover refuses', () => {
  const ts = (ms: number) => ({ toMillis: () => ms });
  const run = (lease: any) => ({ state: 'active', hostLease: lease });
  assert.equal(leaseTakeoverAllowed(run({ clientId: 'owner', ts: ts(1000) }), { clientId: 'owner', tsMs: 1000 }, 'cora'), true, 'lapsed, unchanged');
  assert.equal(leaseTakeoverAllowed(run({ clientId: 'owner', ts: ts(1500) }), { clientId: 'owner', tsMs: 1000 }, 'cora'), false, 'the host beat again: it keeps the run');
  assert.equal(leaseTakeoverAllowed(run({ clientId: 'dana2', ts: ts(1600) }), { clientId: 'owner', tsMs: 1000 }, 'cora'), false, 'another DM tab took it first');
  assert.equal(leaseTakeoverAllowed(run({ clientId: 'cora', ts: ts(1600) }), null, 'cora'), true, 'own lease: a heartbeat');
  assert.equal(leaseTakeoverAllowed(run(null), null, 'cora'), true, 'no lease');
  assert.equal(leaseTakeoverAllowed({ state: 'ended', hostLease: null }, null, 'cora'), false, 'the run ended');
  assert.equal(leaseTakeoverAllowed(null, null, 'cora'), false);
  assert.equal(leaseTakeoverAllowed(run({ clientId: 'owner', ts: ts(1000) }), null, 'cora'), false, 'never watched: no takeover');
});

test('provingLeaseBeat: a table\'s foreign lapsed lease is taken in the transaction; a delve keeps its write', () => {
  const body = vttDecl('provingLeaseBeat');
  assert.match(body, /if \(foreign && !isDelve\.value\) \{[\s\S]*?if \(!await takeTableLease\(campaignId, provingClientId\.value, observed\)\) \{/);
  assert.match(body, /foreignFresh\) return;[\s\S]*?takeTableLease/, 'a live host keeps it (the freshness check comes first)');
  assert.match(body, /await \(isDelve\.value \? writeHostLease : writeTableLease\)\(campaignId, provingClientId\.value\)/);
  const src = read('packages/client/src/composables/tableLeaseTakeover.ts');
  assert.match(src, /runTransaction\(getDb\(\), async \(tx\) => \{[\s\S]*?if \(!leaseTakeoverAllowed\(te, observed, myClientId\)\) return false;[\s\S]*?tx\.update\(ref, \{ 'tableEngine\.hostLease'/);
});

// ── 3. other players' heroes ─────────────────────────────────────────────────────────────────────────────────────────
test('heroWound: bloodied at half, dying at 0, stable, unconscious from an effect, dead at −bloodied or three fails', () => {
  assert.equal(heroWound({ currentHp: 30, maxHp: 40 }), 'healthy');
  assert.equal(heroWound({ currentHp: 20, maxHp: 40 }), 'bloodied');
  assert.equal(heroWound({ currentHp: 0, maxHp: 40 }), 'dying');
  assert.equal(heroWound({ currentHp: -5, maxHp: 40, conditions: ['stabilized'] }), 'stable');
  assert.equal(heroWound({ currentHp: -20, maxHp: 40 }), 'dead');
  assert.equal(heroWound({ currentHp: -2, maxHp: 40, deathFailures: 3 }), 'dead');
  assert.equal(heroWound({ currentHp: 25, maxHp: 40, conditions: ['unconscious'] }), 'unconscious');
  assert.equal(heroWound({ currentHp: null, maxHp: 0 }), 'healthy');
});

test('the mirror from the live doc / own vitals; the token falls back to its own HP and icons', () => {
  const s = heroStateFromLive({ currentHp: 12, maxHp: 30, conditions: ['prone', 'bloodied', 'dazed', 'prone'], deathSaves: { failures: 0 } });
  assert.deepEqual(s, { wound: 'bloodied', conditions: ['dazed', 'prone'] });
  assert.deepEqual(heroStateFromVitals({ currentHp: 0, maxHp: 30, conditionIds: ['dying', 'slowed'], deathFailures: 1 }), { wound: 'dying', conditions: ['slowed'] });
  assert.equal(heroStateFromLive(null), null);
  assert.deepEqual(heroStateOfToken({ characterId: 'c', currentHp: 5, maxHp: 30, statusEffects: ['prone'], heroState: null }), { wound: 'bloodied', conditions: ['prone'] });
  assert.deepEqual(heroStateOfToken({ characterId: 'c', currentHp: 30, maxHp: 30, heroState: { wound: 'dying', conditions: ['slowed'] } }), { wound: 'dying', conditions: ['slowed'] });
  assert.ok(sameHeroState({ wound: 'healthy', conditions: ['a'] }, { wound: 'healthy', conditions: ['a'] }));
  assert.ok(!sameHeroState({ wound: 'healthy', conditions: ['a'] }, { wound: 'bloodied', conditions: ['a'] }));
  assert.ok(!sameHeroState(null, { wound: 'healthy', conditions: [] }));
  assert.deepEqual(heroStateWords({ wound: 'dying', conditions: ['prone'] }, conditionLabel), ['Dying (unconscious)', 'Prone']);
  assert.deepEqual(heroStateWords({ wound: 'healthy', conditions: [] }, conditionLabel), []);
});

test('heroHpVisible: the DM, the hero\'s own player, everyone only when the campaign shows party HP; monsters are not its call', () => {
  const kael = { characterId: 'cKael', ownerId: 'kael', isPlayerControlled: true };
  assert.equal(heroHpVisible(kael, { isDm: true, uid: 'dm' }), true);
  assert.equal(heroHpVisible(kael, { isDm: false, uid: 'kael' }), true);
  assert.equal(heroHpVisible(kael, { isDm: false, uid: 'lio', myCharacterIds: ['cKael'] }), true, 'a character of theirs on a DM-owned token');
  assert.equal(heroHpVisible(kael, { isDm: false, uid: 'lio' }), false);
  assert.equal(heroHpVisible(kael, { isDm: false, uid: 'lio', showOtherCharacterHP: true }), true);
  assert.equal(heroHpVisible(kael, { isDm: false, uid: 'lio', showOtherCharacterHP: null }), false, 'unset is not "already shows"');
  assert.equal(heroHpVisible({ ownerId: 'dm', isPlayerControlled: false }, { isDm: false, uid: 'lio' }), null);
});

test('the read path: the DM watcher and the player\'s own screen write heroState on the token; the token sync carries it both ways', () => {
  assert.match(VTT, /const heroState = heroStateFromLive\(live\);[\s\S]{0,600}if \(heroState && !isProving\.value && !sameHeroState\(tok\.heroState, heroState\)\) \{ tok\.heroState = heroState; updates\.heroState = heroState; \}/);
  const mirror = vttDecl('mirrorMyHeroToken');
  assert.match(mirror, /if \(!charId \|\| !me \|\| isDm\.value \|\| isProving\.value \|\| liveDisposed \|\| !liveLoaded \|\| liveCharacterId !== charId\) return;/);
  assert.match(mirror, /store\.tokens\.filter\(t => t\.characterId === charId && t\.ownerId === me\)/, 'only a token the player owns (the rules let them write it)');
  const sync = read('packages/client/src/composables/useTokenSync.ts');
  assert.match(sync, /heroState: token\.heroState \?\? null,/);
  assert.match(sync, /heroState: heroStateFromDoc\(data\.heroState\),/);
  // the mirror harness: a player's screen writes its own token once per change
  const pushes: any[] = [];
  const tok = { id: 'tKael', characterId: 'cKael', ownerId: 'kael', currentHp: 30, maxHp: 30, heroState: null } as any;
  const deps = {
    selectedCharId: { value: 'cKael' }, currentUserId: { value: 'kael' }, isDm: { value: false },
    isProving: { value: false }, liveDisposed: false, liveLoaded: true, liveCharacterId: 'cKael',
    heroStateFromVitals, sameHeroState, heroClockOf,
    combatResources: { currentHp: { value: 12 }, maxHp: { value: 30 }, tempHp: { value: 4 }, activeConditions: { value: [{ conditionId: 'prone' }] }, deathSaves: { value: { failures: 0 } } },
    store: { tokens: [tok, { id: 'tLio', characterId: 'cKael', ownerId: 'dm' }] },
    tokenSync: { pushTokenUpdate: (id: string, u: any) => { pushes.push([id, u]); } },
  };
  const code = transpile(vttDecl('mirrorMyHeroToken'));
  const run = new Function(...Object.keys(deps), `let heroMirrorTimer = null; ${code}; return mirrorMyHeroToken;`)(...Object.values(deps));
  run();
  // 0.8.363 (lane M, liqqmrZq): the temporary hit points ride along for the token's bar.
  assert.deepEqual(pushes, [['tKael', { heroState: { wound: 'bloodied', conditions: ['prone'] }, currentHp: 12, tempHp: 4 }]]);
  run();
  assert.equal(pushes.length, 1, 'nothing changed: no second write');
});

test('the UI: the token popup, the Tokens panel, the map bar and the floating numbers follow the gate', () => {
  const popup = read('packages/client/src/components/vtt/TokenInfoPopup.vue');
  assert.match(popup, /const showHp = computed\(\(\) => \(typeof props\.hpVisible === 'boolean' \? props\.hpVisible : \(props\.isDm \|\| props\.token\.isPlayerControlled\)\)\);/);
  assert.match(popup, /<div v-if="heroWords && heroWords\.length > 0" class="popup-section popup-hero-state" data-hero-state>/);
  assert.match(VTT, /:hp-visible="infoPopupHpVisible"\s*:state-words="infoPopupStateWords"/);
  const panel = read('packages/client/src/components/vtt/TokenPanel.vue');
  assert.match(panel, /<div v-if="!isDm && stateWordsOf\(token\)\.length > 0" class="token-conditions token-state" data-hero-state>/);
  assert.match(panel, /<div v-if="token\.maxHp !== null && isDm" class="token-hp">/, 'the panel never showed players numbers');
  assert.match(VTT, /stateWords: tableHeroStateWords\(t, true\) \?\? \[\],/);
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  assert.match(eng, /const hideHeroHp = !isDMView && !!token\.isPlayerControlled && pol\.hideOtherHeroHp/);
  assert.match(eng, /if \(token\.maxHp && token\.maxHp > 0 && !hideMonsterHp && !hideHeroHp\) \{/);
  assert.match(VTT, /if \(tableHeroHpVisible\(t\) === false\) continue;/);
  assert.match(VTT, /hideOtherHeroHp: !isDelve\.value && campaign\.value\?\.settings\?\.showOtherCharacterHP !== true,/);
  // the engine table's Targets panel drops another hero's numbers; a delve keeps the party's
  const now = build(['tableHeroNow'], 'tableHeroNow', {
    isDelve: { value: false }, isDm: { value: false }, currentUserId: { value: 'kael' }, campaign: { value: { settings: {} } },
  });
  assert.deepEqual(now({ side: 'party', controller: 'player:lio' }, { id: 'x', hp: 3, maxHp: 30, tempHp: 2, wound: 'bloodied' }), { id: 'x', wound: 'bloodied' });
  assert.deepEqual(now({ side: 'party', controller: 'player:kael' }, { id: 'x', hp: 3, maxHp: 30 }), { id: 'x', hp: 3, maxHp: 30 });
  assert.deepEqual(now({ side: 'enemy', controller: 'host' }, { id: 'x', wound: 'healthy' }), { id: 'x', wound: 'healthy' });
});

// ── 4. the queued surge change: once, never lost ─────────────────────────────────────────────────────────────────────
/** One prompt and one live doc behind a transaction: the claim + write is atomic, like claimVttPromptWithLivePatch. */
function store(live: Record<string, unknown> | null) {
  const s = { prompt: true as boolean, live, refused: false };
  const claimWithPatch = async (patchOf: (l: Record<string, unknown>) => Record<string, unknown> | null): Promise<LivePatchClaim> => {
    await Promise.resolve();
    if (s.refused) return { status: 'refused' };
    if (!s.prompt) return { status: 'gone' };
    if (!s.live) return { status: 'no-live' };
    const patch = patchOf(s.live);
    if (patch) s.live = { ...s.live, ...patch };
    s.prompt = false;
    return { status: 'landed', patch };
  };
  return { s, claimWithPatch };
}

test('claimQueuedSurge: two tabs of the player — applied once; the second finds it gone', async () => {
  const st = store({ surgesUsed: 2, maxSurges: 7 });
  const tab = () => claimQueuedSurge('cKael', -1, { claimWithPatch: st.claimWithPatch, seedLive: async () => true });
  const [a, b] = await Promise.all([tab(), tab()]);
  assert.deepEqual([a, b].sort(), ['gone', 'landed']);
  assert.equal(st.s.live!.surgesUsed, 3, 'one surge marked spent, not two');
  assert.equal(st.s.prompt, false);
});

test('claimQueuedSurge: no live doc → seeded, then landed in the claim; nothing to seed from → held, the prompt kept', async () => {
  let st = store(null);
  const out = await claimQueuedSurge('cLio', -1, { claimWithPatch: st.claimWithPatch, seedLive: async () => { st.s.live = { surgesUsed: 0, maxSurges: 6 }; return true; } });
  assert.equal(out, 'landed');
  assert.deepEqual(st.s.live, { surgesUsed: 1, maxSurges: 6 });
  st = store(null);
  assert.equal(await claimQueuedSurge('cLio', -1, { claimWithPatch: st.claimWithPatch, seedLive: async () => false }), 'held-no-baseline');
  assert.equal(st.s.prompt, true, 'never lost: it waits for the next tab that can');
  st = store({ surgesUsed: 0, maxSurges: 6 });
  st.s.refused = true;
  assert.equal(await claimQueuedSurge('cLio', 1, { claimWithPatch: st.claimWithPatch, seedLive: async () => true }), 'held-refused');
  assert.equal(st.s.prompt, true);
  st = store({ surgesUsed: 0, maxSurges: 6 });
  assert.equal(await claimQueuedSurge('cLio', 1, { claimWithPatch: st.claimWithPatch, seedLive: async () => true }), 'unchanged', '+1 at full: taken, nothing moves');
  assert.equal(st.s.prompt, false);
  assert.equal(await claimQueuedSurge(null, 1, { claimWithPatch: st.claimWithPatch, seedLive: async () => true }), 'ignored');
});

// ── 5. the approval card ─────────────────────────────────────────────────────────────────────────────────────────────
test('applyPromptLines: who is hit for how much, then each rider by when it lands', () => {
  const p = {
    applyTargets: [{ tokenId: 'tOrc', damage: 12, hit: true }, { tokenId: 'tGob', damage: 0, hit: false }, { tokenId: 'tGone', damage: 4, hit: true }],
    applyEffects: [{ kind: 'condition', conditionId: 'slowed', duration: { type: 'saveEnds' }, text: 'slowed (save ends)' }, { kind: 'forcedMovement', movement: { type: 'push', distance: 2 } }],
    missEffects: [{ kind: 'condition', conditionId: 'dazed', duration: { type: 'untilEndOfNextTurn' } }],
    alwaysEffects: [{ kind: 'ongoing', amount: 5, damageType: 'fire' }],
  };
  const names: Record<string, string> = { tOrc: 'Orc Raider', tGob: 'Goblin' };
  assert.deepEqual(applyPromptLines(p, id => names[id] ?? null, conditionLabel), [
    'Hit: Orc Raider 12, a token no longer on the map 4 · Miss: Goblin',
    'On a hit: slowed (save ends); push 2',
    "On a miss: Dazed (until the end of the attacker's next turn)",
    'Either way: ongoing 5 fire damage',
  ]);
  assert.equal(applyPromptRiderSummary(p, conditionLabel), "slowed (save ends); push 2; Dazed (until the end of the attacker's next turn); ongoing 5 fire damage");
  assert.deepEqual(applyPromptLines({ applyTargets: [{ tokenId: 'tOrc', damage: 7, hit: true }], applyEffects: [] }, () => 'Orc', conditionLabel), ['Hit: Orc 7']);
  assert.equal(riderText({ kind: 'condition', text: 'x'.repeat(300) }, conditionLabel)!.length, 80);
  assert.equal(riderText({ kind: 'mystery' } as any, conditionLabel), null);
  assert.match(VTT, /<ul v-if="p\.kind === 'apply-damage' && applyCardLines\(p\)\.length > 0" class="tp-detail" data-apply-detail>/);
  assert.match(vttDecl('approveApplyPrompt'), /const riders = applyPromptRiderSummary\(p, id => CONDITIONS_4E\[id\]\?\.label \?\? id\);/);
});

// ── 7. the join route's homebrew grant ───────────────────────────────────────────────────────────────────────────────
test('grantJoinReaders: an error reaches onError (the join still never fails); the DM is told once per campaign', async () => {
  const boom = { collection: () => { throw new TypeError('computeHiddenReaders is not a function'); } } as any;
  const errs: unknown[] = [];
  const n = await grantJoinReaders(boom, () => 'ts', 'cJ', { dmUid: 'dm', settings: { revealHomebrew: { all: true } } }, 'p3', (e) => errs.push(e));
  assert.equal(n, 0);
  assert.equal(errs.length, 1);
  assert.equal(joinGrantFailureText(errs[0]).kind, 'missing-function');
  assert.equal(joinGrantFailureText(new Error('deadline exceeded')).kind, 'error');
  // nothing revealed: no work, no error
  const quiet: unknown[] = [];
  assert.equal(await grantJoinReaders(boom, () => 'ts', 'cJ', { dmUid: 'dm', settings: {} }, 'p3', (e) => quiet.push(e)), 0);
  assert.equal(quiet.length, 0);
  // once: a fixed document id, created only when absent
  const made = new Map<string, unknown>();
  const db = { doc: (path: string) => ({ create: async (data: unknown) => { if (made.has(path)) throw new Error('ALREADY_EXISTS'); made.set(path, data); } }) } as any;
  assert.equal(await notifyJoinGrantFailure(db, () => 'ts', 'dm', 'cJ', 'Crypt', errs[0]), true);
  assert.equal(await notifyJoinGrantFailure(db, () => 'ts', 'dm', 'cJ', 'Crypt', errs[0]), false);
  assert.deepEqual([...made.keys()], ['users/dm/notifications/join-grant-failed-cJ']);
  const route = read('packages/server/src/routes/campaigns.ts');
  // The join route now reads the campaign once, before its decision (services/campaignJoin.ts), as `campaignDoc`.
  assert.match(route, /campaignDoc as Parameters<typeof grantJoinReaders>\[3\], uid, \(err\) => \{ grantError = err; \}\);/);
  assert.match(route, /if \(grantError\) \{\s*request\.log\.error\([\s\S]*?await notifyJoinGrantFailure\(/);
});
