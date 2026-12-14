/**
 * 0.8.363 (lane M) — cPqkTY5A: "animations when attacks are made". A first step in code: one function,
 * keyed by attack kind, that every attack path calls; a player's own off switch; a hidden attacker never revealed.
 *
 * Run: node --import tsx --test tests/unit/r363-m-attack-effects.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ATTACK_EFFECTS, CRIT_GOLD, ENEMY_PULSE, PARTY_PULSE, attackEffectSteps, attackFxBroadcast, attackKindOf, playAttackEffect,
  type AttackFxTarget,
} from '../../packages/client/src/engine/fx/attackEffects.ts';

test('the attack kind comes from the power\'s range line', () => {
  assert.equal(attackKindOf('Melee 1'), 'melee');
  assert.equal(attackKindOf('Ranged 10'), 'ranged');
  assert.equal(attackKindOf('Close blast 3'), 'close');
  assert.equal(attackKindOf('Area burst 1 within 10'), 'area');
  assert.equal(attackKindOf(null), 'other');
  assert.deepEqual(Object.keys(ATTACK_EFFECTS).sort(), ['area', 'close', 'melee', 'other', 'ranged']);
});

test('hit = flash, crit = gold flash + sparks, miss = "miss", natural 1 = "miss" + dust; the attacker pulses by side', () => {
  // 0.8.367 (lane P): a melee attack now swings at each target first (tests/unit/r367-p-attack-shapes.test.ts); the
  // impact is the same for every kind — read here on a kind with no shape.
  const steps = attackEffectSteps({
    kind: 'other',
    attacker: { tokenId: 'pc', hidden: false, side: 'party' },
    targets: [
      { tokenId: 'a', outcome: 'hit' }, { tokenId: 'b', outcome: 'crit' },
      { tokenId: 'c', outcome: 'miss' }, { tokenId: 'd', outcome: 'fumble' },
    ],
  });
  assert.deepEqual(steps, [
    { op: 'pulse', tokenId: 'pc', color: PARTY_PULSE },
    { op: 'flash', tokenId: 'a' },
    { op: 'flash', tokenId: 'b', color: CRIT_GOLD }, { op: 'burst', tokenId: 'b', kind: 'crit' },
    { op: 'float', tokenId: 'c', text: 'miss', kind: 'miss' },
    { op: 'float', tokenId: 'd', text: 'miss', kind: 'miss' }, { op: 'burst', tokenId: 'd', kind: 'fumble' },
  ]);
  const enemy = attackEffectSteps({ kind: 'ranged', attacker: { tokenId: 'gob', hidden: false, side: 'enemy' }, targets: [] });
  assert.deepEqual(enemy, [{ op: 'pulse', tokenId: 'gob', color: ENEMY_PULSE }]);
});

test('a hidden attacker is never revealed: no pulse on it; its target still flashes. A hidden target gets nothing', () => {
  for (const kind of ['melee', 'ranged', 'close', 'area', 'other'] as const) {
    const steps = attackEffectSteps({
      kind,
      attacker: { tokenId: 'lurker', hidden: true, side: 'enemy' },
      targets: [{ tokenId: 'pc', outcome: 'hit' }, { tokenId: 'unseen-ally', outcome: 'crit', hidden: true }],
    });
    assert.ok(steps.every(s => s.tokenId !== 'lurker'), `${kind}: the attacker is not drawn`);
    assert.ok(steps.every(s => s.tokenId !== 'unseen-ally'), `${kind}: a target this seat cannot see is not drawn`);
    assert.deepEqual(steps, [{ op: 'flash', tokenId: 'pc' }]);
  }
});

test('playAttackEffect drives the fx system; nothing at all when the viewer turned attack effects off', () => {
  const calls: string[] = [];
  const fx: AttackFxTarget = {
    attackPulse: (id, o) => calls.push(`pulse ${id} ${o?.color}`),
    hitFlash: (id, o) => calls.push(`flash ${id} ${o?.color ?? ''}`.trim()),
    burst: (id, k) => calls.push(`burst ${id} ${k}`),
    floatTextOverToken: (id, t) => calls.push(`float ${id} ${t}`),
  };
  const input = { kind: 'close' as const, attacker: { tokenId: 'w', hidden: false, side: 'party' as const }, targets: [{ tokenId: 'x', outcome: 'crit' as const }] };
  playAttackEffect(fx, input, false);
  assert.deepEqual(calls, []);
  playAttackEffect(fx, input, true);
  assert.deepEqual(calls, [`pulse w ${PARTY_PULSE}`, `flash x ${CRIT_GOLD}`, 'burst x crit']);
  assert.doesNotThrow(() => playAttackEffect(null, input, true), 'no map yet: nothing happens');
});

test('what the DM\'s screen tells every seat about a player\'s attack names nothing the players may not see', () => {
  const hidden = new Set(['lurker', 'invisible-imp']);
  const out = attackFxBroadcast({
    kind: 'ranged',
    attacker: { tokenId: 'lurker', hidden: false, side: 'party' },
    targets: [{ tokenId: 'gob', outcome: 'hit' }, { tokenId: 'invisible-imp', outcome: 'crit' }],
  }, id => hidden.has(id));
  assert.deepEqual(out, { kind: 'ranged', attacker: null, targets: [{ tokenId: 'gob', outcome: 'hit' }] });
  assert.equal(attackFxBroadcast({ kind: 'melee', attacker: null, targets: [{ tokenId: 'invisible-imp', outcome: 'miss' }] }, id => hidden.has(id)), null,
    'nothing to tell: nothing is written');
  const seen = attackFxBroadcast({ kind: 'melee', attacker: { tokenId: 'pc', hidden: false, side: 'party' }, targets: [{ tokenId: 'gob', outcome: 'miss' }] }, () => false);
  assert.deepEqual(seen?.attacker, { tokenId: 'pc', side: 'party' });
});

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('source: every attack path goes through the one function; the switch is the player\'s own; all under 0.7 s', () => {
  const vtt = read('packages/client/src/pages/VttPage.vue');
  assert.doesNotMatch(vtt, /engine\??\.fx\.hitFlash\(/, 'no attack flashes drawn outside attackEffects.ts');
  assert.doesNotMatch(vtt, /engine\??\.fx\.burst\(/);
  assert.doesNotMatch(vtt, /engine\??\.fx\.attackPulse\(/);
  // 0.8.367 (lane P): and the DM's auto-apply of an attack that missed everything (it applies nothing, it still shows).
  assert.equal((vtt.match(/playTableAttackFx\(\{/g) ?? []).length, 4, 'apply, the all-miss auto-apply, the replay of a logged attack, and the replay of a player\'s attack the DM applied');
  assert.match(vtt, /playTableAttackFx\(fxInput\);/, 'the DM approving a player\'s attack');
  assert.match(vtt, /if \(fxOut\) void import\('\.\.\/firebaseCampaigns\.js'\)\.then\(m => m\.publishAttackFx\(campaignId, fxOut\)\)/);
  assert.match(vtt, /return !tok \|\| isTokenConcealed\(tok, concealedCharacterIds\(\)\);/);
  // 0.8.367 (lane P fix): and a power used with no attack roll (PowerUsed with no attackId).
  assert.equal((vtt.match(/playAttackEffect\(engine\.fx, /g) ?? []).length, 3, 'the delve\'s engine events: declared, resolved, a no-roll use');
  assert.match(vtt, /attacker: attackFxAttacker\(e\.actor\?\.tokenId, e\.actor\?\.hidden === true\),/);
  assert.match(vtt, /case 'attack-fx': prefsStore\.attackEffects = !prefsStore\.attackEffects; break;/);
  const prefs = read('packages/client/src/stores/preferences.ts');
  assert.match(prefs, /const attackEffects = ref<boolean>\(stored\.attackEffects !== false\);/);
  const fx = read('packages/client/src/engine/fx/FxSystem.ts');
  assert.match(fx, /\(kind === 'damage' \|\| kind === 'miss'\) \? 0\.7 :/);
  // The flash (0.28 s), the shake (0.24 s), the pulse (0.55 s) and the crit sparks (0.65 s) were already under 0.7 s.
  assert.match(fx, /dur: this\.mode === 'reduced' \? 0\.18 : 0\.28/);
  assert.match(fx, /dur: kind === 'crit' \? 0\.65 : 0\.5,/);
});
