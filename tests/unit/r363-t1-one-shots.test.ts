/**
 * 0.8.363 (lane T1, item 6 — the gap lane D left): the table's other one-shot prompts, read one by one (every
 * `new Set` / shown / dismissed / seen one-shot in VttPage.vue and components/vtt), and what each now does:
 *
 *  - the "Level N!" notice: remembered per character and level (promptKey.levelUp) — shown once, by the first screen
 *    that sees the XP, never again on a reload or another device; it used to show only on screens open at the moment
 *    the XP crossed the line, on every one of them.
 *  - "Roll initiative": the pending 'join-initiative' prompt is the record (watchSentVttPrompts); a roll the DM's tab
 *    has not taken is said as sent, not offered again after a reload.
 *  - a zone's sustain / expiry reminder at its owner's turn (the DM's toast): remembered per turn record — it came back
 *    on every reload of the DM's tab and in every DM tab.
 *  - the DM's three first-run steps: hidden on every device of the DM, not this browser alone.
 *  - already through the store (lane D): the read-aloud, a roll request, a granted free attack, a rest the DM called.
 *  - looked at and left: trap banners (shown only on the screen that springs the trap, as it springs; a sprung trap
 *    cannot spring again, so nothing brings the banner back), dice and effect replays and the HP floats (primed on the
 *    first snapshot), turn-boundary prompts (claimed by one DM tab per boundary, lane D), chat error lines (local).
 *
 * Run: node --import tsx --test tests/unit/r363-t1-one-shots.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { promptKey } from '../../packages/client/src/utils/rememberedPrompts.ts';

const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const tracker = readFileSync(new URL('../../packages/client/src/components/campaign/InitiativeTracker.vue', import.meta.url), 'utf8');
const camp = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');

test('the new keys are distinct and stable', () => {
  assert.equal(promptKey.levelUp('c1', 3), 'lvl:c1:3');
  assert.equal(promptKey.zoneTurn('17', 'z9', 'overdue'), 'zt:17:z9:overdue');
  assert.equal(promptKey.tableSteps(), 'steps:table');
  assert.notEqual(promptKey.levelUp('c1', 3), promptKey.levelUp('c1', 4));
});

test('the level-up notice is remembered per character and level, and waits for the store', () => {
  const at = page.indexOf('// ── Level-up nudge');
  const block = page.slice(at, at + 2600);
  assert.match(block, /prompts\.ready\.value\] as const/);
  assert.match(block, /const key = promptKey\.levelUp\(charId, myLevel \+ 1\);/);
  assert.match(block, /if \(xp >= nextAt && !prompts\.has\(key\)\) \{\s*void prompts\.remember\(key\);/);
  assert.doesNotMatch(block, /lastSeenXp/, 'no longer only the screen that saw the XP change');
});

test("a sent initiative roll is read from the pending prompt; the button is not offered again", () => {
  assert.match(camp, /export function watchSentVttPrompts\([\s\S]*?where\('fromUid', '==', fromUid\)/);
  assert.match(page, /const roll = list\.filter\(p => p\.kind === 'join-initiative'\)/);
  assert.match(page, /:initiative-sent="mySentInitiative"/);
  assert.match(tracker, /myTurnCombatantId\.value === null && props\.initiativeSent == null\);/);
  assert.match(tracker, /v-else-if="selfRollPending" class="self-roll-sent" data-testid="self-roll-sent"/);
});

test("the zone reminders at a turn are remembered per turn record, and the steps on every device", () => {
  assert.match(page, /const key = promptKey\.zoneTurn\(turnKey, p\.zone\.id, p\.state\);\s*if \(prompts\.has\(key\)\) continue;\s*void prompts\.remember\(key\);/);
  assert.match(page, /if \(!prompts\.has\(promptKey\.tableSteps\(\)\)\) void prompts\.remember\(promptKey\.tableSteps\(\)\);/);
  assert.match(page, /watch\(\(\) => prompts\.ready\.value && prompts\.has\(promptKey\.tableSteps\(\)\)/);
});

test('every watch these add reads only what is declared above it (a watch reads its sources as it is made)', () => {
  const script = page.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
  const at = (s: string) => script.indexOf(s);
  const prompts = at('const prompts = useRememberedPrompts(');
  for (const use of ['const key = promptKey.levelUp(', 'const key = promptKey.zoneTurn(', 'watch(() => prompts.ready.value && prompts.has(promptKey.tableSteps())']) {
    assert(prompts >= 0 && prompts < at(use), use);
  }
  assert(at('const selectedCharId = ref') < at('const key = promptKey.levelUp('));
  assert(at('const mySentInitiative = ref') > at('const isDm = computed'));
});
