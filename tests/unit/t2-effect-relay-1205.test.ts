/**
 * 0.8.363 (lane T2 item 1 — hjjxujOo): a player's power or feature that lays a timed effect on a creature that
 * player may not write (another player's hero, a monster) — the runepriest's Rune of Protection "+1 to all defenses"
 * on an ally was only named in the log. It is now an 'effect' relay (utils/tableRelay effectRelay), landed by a DM tab
 * or by the token's own owner; the token rules are not loosened.
 *   1. the client's keys, bounds and slot ids are the rules' (firestore.rules validEffectRelay);
 *   2. the body is cut to the bounds; the landing reads it back; who may land it;
 *   3. the table's paths: a rider effect on another player's hero is relayed with its numbers; the owner's screen lands
 *      it on their own token with the numbers and the note.
 * The rule side of every cell is scripts/check-vtt-rules.mjs ("T2: effect relays", emulator).
 *
 * Run: node --import tsx --test tests/unit/t2-effect-relay-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  TABLE_DMS, RELAY_KEYS, RELAY_LIMITS, EFFECT_BONUS_KEYS, EFFECT_RESIST_KEYS, effectRelay, effectRelayDocIds, effectRelayDocId,
  customEffectId, mayLandEffect, relayLanding, relayKeysRefused,
} from '../../packages/client/src/utils/tableRelay.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const RULES = read('firestore.rules');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert(node, name);
  return node.getText(VTT_AST);
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const listIn = (src: string) => [...src.matchAll(/'([^']+)'/g)].map(m => m[1]);

// ── 1. the rules hold the same lists ─────────────────────────────────────────────────────────────────────────────────
test('firestore.rules validEffectRelay accepts exactly the keys, numbers and slots the client sends', () => {
  const at = RULES.indexOf('0.8.363 (lane T2 item 1)');
  const block = RULES.slice(at, RULES.indexOf('end 0.8.363 (T2)', at));
  assert.ok(block.length > 500, 'the effect block is in firestore.rules');
  const keys = block.match(/relayKeysOk\(\[([^\]]*)\]\)/)![1];
  assert.deepEqual(['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt', ...listIn(keys)].sort(), [...RELAY_KEYS.effect].sort());
  assert.deepEqual(listIn(block.match(/m\.keys\(\)\.hasOnly\(\[('all', 'ac'[^\]]*)\]\)/)![1]), [...EFFECT_BONUS_KEYS]);
  assert.deepEqual(listIn(block.match(/m\.keys\(\)\.hasOnly\(\[('all', 'acid'[^\]]*)\]\)/)![1]), [...EFFECT_RESIST_KEYS]);
  for (const k of EFFECT_BONUS_KEYS) assert.match(block, new RegExp(`effectNum\\(m, '${k}', ${RELAY_LIMITS.maxBonus}\\)`), k);
  for (const k of EFFECT_RESIST_KEYS) assert.match(block, new RegExp(`effectNum\\(m, '${k}', ${RELAY_LIMITS.maxResist}\\)`), k);
  const slots = [...block.match(/function effectSlotIds\(\) \{[\s\S]*?return \[([\s\S]*?)\];/)![1].matchAll(/'fx-' \+ u \+ '-(\d)'/g)].map(m => Number(m[1]));
  assert.deepEqual(slots, Array.from({ length: RELAY_LIMITS.effectSlots }, (_, n) => n));
  assert.deepEqual(effectRelayDocIds('u1'), slots.map(n => `fx-u1-${n}`));
  assert.match(block, /d\.note\.size\(\) <= 300/);
  assert.equal(RELAY_LIMITS.note, 300);
  // not loosened: the token block still lets only a DM or the owner write a token (0.8.367 lane S narrowed the owner's
  // update further: it may not change `summonOf`)
  assert.match(RULES, /allow update: if isDMorCoDM\(\)\s*\|\| \(isCampaignMember\(\) && resource\.data\.ownerId == request\.auth\.uid(\s*&& !request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasAny\(\['summonOf'\]\))?\);/);
});

// ── 2. the body, the landing, who lands it ───────────────────────────────────────────────────────────────────────────
const B = { fromUid: 'p1', fromName: 'Artur', tokenId: 'tRyn', tokenName: 'Ryn' };
const rune = {
  ...B, conditionId: customEffectId('Rune of Mending (Rune of Protection)'), source: 'Artur', duration: 'untilEndOfNextTurn' as const,
  whose: 'tArtur', toUid: 'p2', custom: { label: 'Rune of Mending (Rune of Protection)', note: 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.' },
  bonuses: { all: 1 },
};

test('effectRelay: only the kind\'s keys, addressed to the owner or the DMs, every bound held', () => {
  const body = effectRelay(rune);
  assert.deepEqual(relayKeysRefused(body), []);
  assert.equal(body.toUid, 'p2');
  assert.equal(body.conditionId, 'custom:rune-of-mending-rune-of-protection');
  assert.deepEqual(body.bonuses, { all: 1 });
  assert.equal(effectRelay({ ...rune, toUid: null }).toUid, TABLE_DMS);
  const wild = effectRelay({ ...rune, custom: { label: 'x'.repeat(200), note: 'y'.repeat(900) }, bonuses: { all: 40, ac: 1.7, initiative: 3, will: 0 }, resist: { fire: 99, shadow: 5, cold: -7 } });
  assert.equal((wild.customLabel as string).length, RELAY_LIMITS.name);
  assert.equal((wild.note as string).length, RELAY_LIMITS.note);
  assert.deepEqual(wild.bonuses, { all: 10, ac: 1 }, 'out-of-list keys and zeros dropped, the rest bounded');
  assert.deepEqual(wild.resist, { fire: 50, cold: -7 });
  const named = effectRelay({ ...B, conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' });
  assert.equal('bonuses' in named || 'customLabel' in named || 'whose' in named, false);
});

test('relayLanding reads an effect back; refuses an unknown id, a nameless custom effect, a bad duration', () => {
  const board = [{ id: 'tRyn', name: 'Ryn', x: 1, y: 1, characterId: 'c2' }];
  const asP = (b: Record<string, unknown>) => b as unknown as Parameters<typeof relayLanding>[0];
  assert.deepEqual(relayLanding(asP(effectRelay(rune)), board), {
    ok: true,
    action: {
      kind: 'add-effect', tokenId: 'tRyn', conditionId: 'custom:rune-of-mending-rune-of-protection', source: 'Artur',
      duration: 'untilEndOfNextTurn', whose: 'tArtur', custom: { label: rune.custom.label, note: rune.custom.note },
      bonuses: { all: 1 }, resist: null,
      // 0.8.365 (lane R2): the extras, none sent
      conditions: null, ongoing: null, regeneration: null, nextAttack: null,
    },
  });
  const named = relayLanding(asP(effectRelay({ ...B, conditionId: 'slowed', source: 'Artur', duration: 'saveEnds' })), board);
  assert.equal(named.ok && named.action.kind === 'add-effect' && named.action.custom, null);
  const why = (b: Record<string, unknown>) => { const v = relayLanding(asP(b), board); assert.equal(v.ok, false); return (v as { reason: string }).reason; };
  assert.match(why({ ...effectRelay(rune), conditionId: 'owned' }), /unknown effect/);
  assert.match(why({ ...effectRelay(rune), customLabel: '' }), /no name/);
  assert.match(why({ ...effectRelay(rune), duration: 'forever' }), /unknown duration/);
  assert.match(why({ ...effectRelay(rune), tokenId: 'tGone' }), /no longer on the map/);
});

test('mayLandEffect: a DM tab lands any; a player only one addressed to them on their own token', () => {
  const p = { kind: 'effect', toUid: 'p2' };
  assert.equal(mayLandEffect(p, { ownerId: 'p2' }, { uid: 'dm', isDm: true }), true);
  assert.equal(mayLandEffect(p, { ownerId: 'p2' }, { uid: 'p2', isDm: false }), true);
  assert.equal(mayLandEffect(p, { ownerId: 'p2' }, { uid: 'p3', isDm: false }), false);
  assert.equal(mayLandEffect({ kind: 'effect', toUid: TABLE_DMS }, { ownerId: 'dm' }, { uid: 'p2', isDm: false }), false);
  assert.equal(mayLandEffect({ kind: 'condition', toUid: 'p2' }, { ownerId: 'p2' }, { uid: 'p2', isDm: false }), false);
  assert.equal(mayLandEffect(p, undefined, { uid: 'dm', isDm: true }), false);
  assert.equal(effectRelayDocId('abc', 3), 'fx-abc-3');
});

// ── 3. the table's paths ─────────────────────────────────────────────────────────────────────────────────────────────
test("a rune's rider effect on another player's hero is relayed with its numbers, and lands on the actor directly", async () => {
  // 0.8.363 (T2 item 3): the laying loop is layTimedEffect, shared with the features that act at second wind.
  const code = transpile(`${vttDecl('layTimedEffect')}\n${vttDecl('landRiderEffect')}`);
  const added: string[] = []; const relayed: unknown[] = []; const logs: string[] = [];
  const me = { id: 'tArtur', name: 'Artur', characterId: 'c1', ownerId: 'p1' };
  const ryn = { id: 'tRyn', name: 'Ryn', characterId: 'c2', ownerId: 'p2', isPlayerControlled: true };
  const deps = {
    riderOptionOf: () => ({ feature: 'Rune of Protection', text: 'x' }),
    riderEffectOf: () => ({ who: 'selfAndAllies', duration: 'untilEndOfNextTurn', bonuses: { all: 1 }, text: 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.' }),
    selectedCharacterToken: () => me, myToken: { value: me }, effectsTokens: { value: [me, ryn] },
    isDm: { value: false }, tokenSync: { mayWrite: (_: string, id: string) => id === 'tArtur' },
    tokenEffects: { addCondition: async (t: { id: string }, id: string, d: { type: string }, s: string, b: unknown, c: { label: string }) => { added.push(`${t.id} ${id} ${d.type} ${s} ${JSON.stringify(b)} ${c.label}`); } },
    relayEffectTo: async (t: { id: string }, e: unknown) => { relayed.push([t.id, e]); return 'sent'; },
    customEffectId, engine: null, store: { tokensOnActiveFloor: () => [] }, tokenViewAsDm: { value: false },
    logDoorEvent: async (m: string) => { logs.push(m); },
  };
  const fn = new Function(...Object.keys(deps), `${code}; return landRiderEffect;`)(...Object.values(deps));
  fn({ name: 'Rune of Mending' }, null);
  await flush();
  assert.deepEqual(added, ['tArtur custom:rider-rune-of-mending untilEndOfNextTurn Artur {"all":1} Rune of Mending (Rune of Protection)']);
  assert.deepEqual(relayed, [['tRyn', {
    conditionId: 'custom:rune-of-mending-rune-of-protection', source: 'Artur', duration: 'untilEndOfNextTurn', whose: 'tArtur',
    custom: { label: 'Rune of Mending (Rune of Protection)', note: 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.' },
    bonuses: { all: 1 }, resist: null,
  }]]);
  assert.match(logs[0], /Artur, Ryn \(sent to their player\)/);
});

test("the owner's screen lands an effect on their own hero with its numbers and note; another player's screen does not", async () => {
  const code = transpile(vttDecl('landEffectRelay'));
  const run = async (uid: string, isDm: boolean) => {
    const added: unknown[] = []; const claimed: string[] = [];
    const ryn = { id: 'tRyn', name: 'Ryn', x: 1, y: 1, characterId: 'c2', ownerId: 'p2' };
    const deps = {
      store: { tokens: [ryn], gridWidth: 20, gridHeight: 20, tokensOnActiveFloor: () => [] },
      mayLandEffect, relayLanding, currentUserId: { value: uid }, isDm: { value: isDm },
      // 0.8.367 (lane C): no fight the table runs here — the board.
      relayFightPlace: () => 'board', landRelayInFight: async () => {},
      tableRelaySeen: new Set<string>(), autoApprovedPrompts: new Set<string>(), campaignId: 'cT',
      claimVttPrompt: async (_: string, id: string) => { claimed.push(id); return { id, ...effectRelay(rune) }; },
      tokenEffects: { addCondition: async (...a: unknown[]) => { added.push(a.slice(1)); } },
      engine: null, tokenViewAsDm: { value: false }, logDoorEvent: async () => {}, toast: { info: () => {} },
      conditionName: (id: string) => id,
    };
    const fn = new Function(...Object.keys(deps), `${code}; return landEffectRelay;`)(...Object.values(deps));
    await fn({ id: 'fx-p1-1', ...effectRelay(rune) });
    return { added, claimed };
  };
  const owner = await run('p2', false);
  assert.deepEqual(owner.claimed, ['fx-p1-1']);
  assert.deepEqual(owner.added, [[
    'custom:rune-of-mending-rune-of-protection', { type: 'untilEndOfNextTurn', whose: 'tArtur' }, 'Artur', { all: 1 },
    { label: rune.custom.label, note: rune.custom.note }, undefined, undefined,
  ]]);
  const other = await run('p3', false);
  assert.deepEqual([other.claimed, other.added], [[], []], 'not theirs to claim');
  const dm = await run('dm', true);
  assert.equal(dm.added.length, 1, 'a DM tab lands it for a player who is away (play-by-post)');
});
