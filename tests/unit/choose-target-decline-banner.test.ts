/**
 * 0.8.318 (owed round, tracker tJ5w8K3pmwH4uXucoe3B): Specter of Doubt's "Each Failed Saving Throw: You CAN make
 * the following secondary attack as a free action" — the engine now opens its `chooseTarget` window with `canDecline`
 * (even for one enemy in reach), and the delve banner has to offer the decline and send it back.
 *
 * Pinned straight out of `VttPage.vue`'s source, evaluated (not grepped): the banner model's `chooseTarget` arm and the
 * arm of the choose handler that turns a pressed button into a command. The engine's default ("Engine picks", and a
 * lapsed window) is still the attack.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

const offer = {
  id: 'dc-s', kind: 'chooseTarget', forId: 'ardent', reason: 'Specter of Doubt: choose the enemy to attack, or make no attack',
  candidates: ['goblin'], defaultChoice: 'engine', canDecline: true, declineLabel: 'Make no attack',
};
const plain = { id: 'dc-p', kind: 'chooseTarget', forId: 'ardent', reason: 'Cleave: choose the enemy', candidates: ['a', 'b'], defaultChoice: 'engine' };

test('the banner offers the decline only when the window says it may be declined', () => {
  const arm = caseArm(script, 'chooseTarget', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'nameOf', 'sideOfIsMine', `switch (d.kind) { case 'chooseTarget':${arm}
}`);
  const nameOf = (id: string) => id[0].toUpperCase() + id.slice(1);
  const beat = model(offer, { kind: 'decision', id: offer.id }, nameOf, () => false);
  assert.equal(beat.title, offer.reason);
  assert.deepEqual(beat.options.map((o: { key: string; label: string }) => [o.key, o.label]), [['goblin', 'Goblin'], ['engine', 'Engine picks'], ['decline', 'Make no attack']]);
  const other = model(plain, { kind: 'decision', id: plain.id }, nameOf, () => false);
  assert.ok(!other.options.some((o: { key: string }) => o.key === 'decline'), 'an ordinary pick has no decline');
});

test('pressing the decline sends ChooseTarget with decline; a creature and "Engine picks" are unchanged', () => {
  const arm = caseArm(script, 'chooseTarget', 'async function provingBannerChoose');
  const choose = new Function('d', 'key', 'actorId', `let cmd; switch (d.kind) { case 'chooseTarget':${arm}
} return cmd;`);
  assert.deepEqual(choose(offer, 'decline', 'ardent'), { type: 'ChooseTarget', actorId: 'ardent', decisionId: 'dc-s', decline: true });
  assert.deepEqual(choose(offer, 'goblin', 'ardent'), { type: 'ChooseTarget', actorId: 'ardent', decisionId: 'dc-s', targetId: 'goblin' });
  assert.deepEqual(choose(offer, 'engine', 'ardent'), { type: 'ResolveDecision', actorId: 'ardent', decisionId: 'dc-s', choice: 'default' });
});
