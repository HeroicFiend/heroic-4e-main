/**
 * pass69 (the party's short rest): the surge spend at a short rest is the seat's
 * call, not the host's. The engine opens a `restSurges` decision carrying that
 * seat's surges, surge value, hit points and the most that would restore
 * anything (plus a dismissed animal companion's recall, when there is one); the
 * delve banner has to render the arithmetic and send the answer back.
 *
 * The words and the arithmetic live in `restSurgesBanner` (engineUi.ts), beside
 * the move window's own banner model, and are tested here directly. The half
 * that turns a pressed chip into a command lives in `VttPage.vue`, so that arm
 * is sliced out of its own source and evaluated — the way
 * choose-effect-banner.test.ts pins GAP-7's.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { restSurgesBanner } from '../../packages/client/src/components/proving/engineUi.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

// Line endings are the editor's business: these assertions are about the shape of the code, and a working
// copy checked out with CRLF must read the same as one with LF.
const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');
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

type RestDecision = Extract<Decision, { kind: 'restSurges' }>;

/** A hero at 10 of 40 hit points with 8 surges of 10: three are worth spending. */
const hurt: RestDecision = {
  id: 'dc-a', kind: 'restSurges', forId: 'ana',
  surges: 8, surgeValue: 10, hp: 10, maxHp: 40, maxUseful: 3,
  defaultSurges: 3, defaultRecall: false, defaultChoice: 'host',
};

/** The same hero, whose Sentinel animal is dismissed and could be called back. */
const withPet: RestDecision = { ...hurt, recall: { companionId: 'ash', label: 'Ash' }, defaultRecall: true };

test('every surge count worth spending is a chip, labelled with the hit points it lands on', () => {
  const beat = restSurgesBanner(hurt, 'Ana');

  assert.match(beat.title, /Short rest/);
  assert.match(beat.title, /Ana/, 'the banner names the hero the window belongs to');
  assert.match(beat.sub, /10\/40 hp/);
  assert.match(beat.sub, /8 surges left at 10 hp each/);
  assert.match(beat.sub, /Encounter powers return either way/, 'the rest happens whatever the seat spends');

  assert.deepEqual(beat.options.map(o => o.key), ['0', '1', '2', '3', 'host'], '0..maxUseful, then the delve\'s answer');
  assert.match(beat.options[0].label, /Spend nothing \(10\/40 hp\)/);
  assert.equal(beat.options[1].label, '1 surge → 20/40 hp');
  assert.equal(beat.options[2].label, '2 surges → 30/40 hp');
  assert.equal(beat.options[3].label, '3 surges → 40/40 hp', 'the last surge value is capped at maximum');
  assert.equal(beat.options[3].primary, true, 'the host default is the highlighted chip');
  assert.equal(beat.options[4].label, 'Let the delve decide');
});

test('a hero at full hit points is still asked, and can only say no', () => {
  const beat = restSurgesBanner({ ...hurt, hp: 40, maxUseful: 0, defaultSurges: 0 }, 'Ana');
  assert.deepEqual(beat.options.map(o => o.key), ['0', 'host']);
  assert.match(beat.options[0].label, /Spend nothing \(40\/40 hp\)/);
});

test('a nameless seat still gets a title', () => {
  assert.match(restSurgesBanner(hurt, null).title, /Short rest/);
});

test('a dismissed animal companion adds the same counts again, each with its extra surge', () => {
  const beat = restSurgesBanner(withPet, 'Ana');

  assert.match(beat.sub, /Ash is dismissed/);
  assert.deepEqual(beat.options.map(o => o.key), ['0', '1', '2', '3', '0+r', '1+r', '2+r', '3+r', 'host']);
  assert.equal(beat.options[4].label, 'No hit points, +1 surge to call Ash back');
  assert.equal(beat.options[5].label, '1 surge → 20/40 hp, +1 surge to call Ash back');
  // The recall labels are sentences, not words: they must wrap rather than clip.
  for (const o of beat.options.filter(x => x.key.endsWith('+r'))) assert.equal(o.wrap, true, `${o.label} must wrap`);
});

test('the recall chips stop where the surges do', () => {
  // One surge left, one worth spending: it can buy hit points OR the recall, never both.
  const beat = restSurgesBanner({ ...withPet, surges: 1, hp: 30, maxUseful: 1, defaultSurges: 1 }, 'Ana');
  assert.deepEqual(beat.options.map(o => o.key), ['0', '1', '0+r', 'host'], 'no "1+r": that is two surges');
});

test('an animal still on the board never appears: it heals free', () => {
  const beat = restSurgesBanner(hurt, 'Ana');
  assert.ok(!beat.options.some(o => o.key.endsWith('+r')));
  assert.doesNotMatch(beat.sub, /dismissed/);
});

test('pressing a chip sends ChooseRestSurges; "Let the delve decide" resolves to the default', () => {
  const arm = caseArm(script, 'restSurges', 'async function provingBannerChoose');
  const choose = new Function('d', 'key', 'actorId',
    `let cmd; switch (d.kind) { case 'restSurges':${arm} } return cmd;`);

  assert.deepEqual(choose(hurt, '2', 'ana'),
    { type: 'ChooseRestSurges', actorId: 'ana', decisionId: 'dc-a', surges: 2 });
  assert.deepEqual(choose(hurt, '0', 'ana'),
    { type: 'ChooseRestSurges', actorId: 'ana', decisionId: 'dc-a', surges: 0 });
  assert.deepEqual(choose(withPet, '1+r', 'ana'),
    { type: 'ChooseRestSurges', actorId: 'ana', decisionId: 'dc-a', surges: 1, recall: true });
  assert.deepEqual(choose(withPet, '0+r', 'ana'),
    { type: 'ChooseRestSurges', actorId: 'ana', decisionId: 'dc-a', surges: 0, recall: true });
  // The fallback is the engine's own default (the delve's standing 80% policy), not a count.
  assert.deepEqual(choose(hurt, 'host', 'ana'),
    { type: 'ResolveDecision', actorId: 'ana', decisionId: 'dc-a', choice: 'default' });
});

test('the banner arm renders through the shared model, not words of its own', () => {
  const arm = caseArm(script, 'restSurges', 'const provingDecisionBeat');
  assert.match(arm, /restSurgesBanner\(d, me\?\.name \?\? null\)/);
});

test('a rest window is answered through the guarded path, and gets its own clock', () => {
  assert.match(script, /if \(d\.kind === 'restSurges'\) \{[\s\S]{0,900}?const res = await provingSend\(cmd\);/,
    'the rest answer must go through provingSend, not the in-flight bypass');
  // …and the other branch keeps the exact wording delve-seat-send-guard.test.ts allows through unguarded.
  assert.match(script, /\} else \{\n\s+const res = await engineClient\.send\(cmd\);/);
  // The banner counts down the same number the host arms the real clock with.
  assert.match(script, /function provingWindowMsFor\(d: Decision\): number \{[\s\S]*?REST_WINDOW_MS/);
  const host = readFileSync(
    new URL('../../packages/client/src/composables/useEncounterHost.ts', import.meta.url), 'utf8');
  // 0.8.317 (round 2): the dominator's window (`dominatedAction`) shares the long clock. Review: pinned exactly — the
  // row had accepted the old form too, so it could not tell whether the change was there.
  assert.match(host, /d\.kind === 'restSurges' \|\| d\.kind === 'dominatedAction' \? Math\.max\(ms, REST_WINDOW_MS\) : ms/);
  // And every seat's window is armed at once — a rest opens one per seat.
  assert.match(host, /case 'seatDecision':[\s\S]*?for \(const d of s\.pendingDecisions\) armDeadline\(d\);/);
});
