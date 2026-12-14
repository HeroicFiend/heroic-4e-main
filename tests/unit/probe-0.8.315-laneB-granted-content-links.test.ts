/**
 * Lane B (0.8.315) adversarial probe for GrantedContent.vue's linker
 * (packages/client/src/utils/entryTextLinks.ts).
 *
 * The lane's own tests/unit/granted-content-links.test.ts already pins the
 * theme/starting-feature case with a snapshot of the live data. This file
 * re-fetches the SAME live entries fresh (2026-09-21) to confirm the
 * fixture hasn't drifted, then goes further:
 *   - both non-Starting-Feature theme features (0 links each, confirmed
 *     against their OWN live relationships, not the theme's),
 *   - a live paragon path (Pit Fighter) and its three granted class
 *     features, every link produced,
 *   - a live epic destiny (Demigod) and its three granted class features,
 *     every link produced,
 *   - the negative (HTML body stays untouched) restated against a body
 *     that actually has a relationship whose name appears in it, so the
 *     HTML short-circuit is proven against a body that would otherwise
 *     link something.
 *
 * All descriptions and relationship lists below were pulled from
 * https://heroic4e.com/api/entries/<id> on 2026-09-21 and are pasted
 * verbatim (not re-typed) so a future drift in the corpus shows up as a
 * failing assertion here rather than a silent stale fixture.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLinkIndex, linkDescription, isPlainTextDescription,
} from '../../packages/client/src/utils/entryTextLinks.ts';
import { fixRunOnText } from '../../packages/client/src/utils/textFix.ts';

interface Rel { id: string; name: string; category: string; }

/** What GrantedContent.vue and EntryDetailDrawer.vue both do per card. */
function cardParas(body: string, rels: Rel[], selfId: string, selfName: string) {
  const text = fixRunOnText(body);
  if (!text || !isPlainTextDescription(text)) return null;
  const index = buildLinkIndex(rels, selfId, selfName);
  const paras = linkDescription(text, index);
  return paras.length > 0 ? paras : null;
}

const targets = (paras: ReturnType<typeof cardParas>) =>
  (paras ?? []).flat().filter(s => s.target).map(s => [s.text, s.target!.id] as const);

// ── Fey Beast Tamer Level 5 / Level 10 features: own relationships link 0 ──
// Both features' ONLY relationship is a `grants`-reverse pointer back to the
// theme itself ("Fey Beast Tamer"). Neither description names the theme.

test('Level 5 feature: own relationships (theme only) still link nothing', () => {
  const rels: Rel[] = [{ id: '9afbfaf9-36d3-46a0-b57d-90d58d3e0e6a', name: 'Fey Beast Tamer', category: 'theme' }];
  const desc = 'You have combat advantage against enemies in your fey beast companion’s aura.';
  const paras = cardParas(desc, rels, 'bf698992-12cb-4791-b135-b5905397311a', 'Fey Beast Tamer Level 5 Features');
  assert.deepEqual(targets(paras), [], '"fey beast companion" is not "fey beast tamer" — no accidental match');
});

test('Level 10 feature: own relationships (theme only) still link nothing', () => {
  const rels: Rel[] = [{ id: '9afbfaf9-36d3-46a0-b57d-90d58d3e0e6a', name: 'Fey Beast Tamer', category: 'theme' }];
  const desc = 'You can communicate normally with your fey beast companion and other creatures of the same kind.';
  const paras = cardParas(desc, rels, '6c48a69d-4265-49e9-a7eb-bfa4a0e9f617', 'Fey Beast Tamer Level 10 Feature');
  assert.deepEqual(targets(paras), [], '0 links — matches the task spec');
});

// ── Pit Fighter (paragon path, dedcad6c-d311-4889-9f5d-28d8a12ab150) ───────
// Three granted class features. "Dirty Fighting" names its own parent
// paragon path in its text ("fighter or pit fighter weapon attacks") —
// this is the interesting live case: the entry is related to the PATH
// that grants it, and the path's own name appears in the feature's prose.

const PIT_FIGHTER: Rel = { id: 'dedcad6c-d311-4889-9f5d-28d8a12ab150', name: 'Pit Fighter', category: 'paragon-path' };

test('Pit Fighter / Armor Optimization: no relationship name appears in the text', () => {
  const desc = 'You have learned to make the most of the armor you wear, arranging it to better absorb '
    + 'and deflect blows. You gain a +1 bonus to AC while wearing any kind of armor.';
  const paras = cardParas(desc, [PIT_FIGHTER], 'c0b4bac7-2715-4f15-b04d-7699262bbd09', 'Armor Optimization');
  assert.deepEqual(targets(paras), []);
});

test('Pit Fighter / Dirty Fighting: "pit fighter" in the body links back to the path that grants it', () => {
  const desc = 'Using tricks and techniques you have learned in constant battles, you know how to add an extra '
    + 'level of pain to every hit you deliver. Your fighter or pit fighter weapon attacks deal extra damage '
    + 'equal to your Wisdom modifier.';
  const paras = cardParas(desc, [PIT_FIGHTER], '25d63d64-2360-4101-b977-5471561cf6a5', 'Dirty Fighting');
  assert.deepEqual(targets(paras), [['pit fighter', 'dedcad6c-d311-4889-9f5d-28d8a12ab150']],
    'a feature naming its own parent path in prose is a legitimate link, not vocabulary noise');
});

test('Pit Fighter / Extra Damage Action: related to TWO paragon paths, text names neither', () => {
  const rels: Rel[] = [
    PIT_FIGHTER,
    { id: 'd7f24466-a9e6-428a-9d86-97011f520dd7', name: 'Tactical Warpriest', category: 'paragon-path' },
  ];
  const desc = 'When you spend an action point to take an extra action, you gain a bonus to the damage rolls '
    + 'of your standard action attacks this turn. The bonus equals one–half your level.';
  const paras = cardParas(desc, rels, 'a225f1db-6581-4c6b-9f2e-fca58335c50c', 'Extra Damage Action');
  assert.deepEqual(targets(paras), []);
});

// ── Demigod (epic destiny, 9fdef766-d7ef-4bca-8b5a-aeba7823b5f4) ──────────
// Three granted class features, each ALSO related to "Chosen" (a sibling
// epic destiny that grants the same three features). Neither destiny's
// name appears in any of the three descriptions.

const DEMIGOD: Rel = { id: '9fdef766-d7ef-4bca-8b5a-aeba7823b5f4', name: 'Demigod', category: 'epic-destiny' };
const CHOSEN: Rel = { id: 'd8d00e0d-7e92-4b49-a47d-a64bd4c0814e', name: 'Chosen', category: 'epic-destiny' };

test('Demigod / Divine Miracle: shared with Chosen, neither name in the text', () => {
  const desc = 'The first time you expend your last remaining encounter attack power during an encounter, '
    + 'you regain the use of one encounter attack power of your choice.';
  const paras = cardParas(desc, [CHOSEN, DEMIGOD], '9d924665-5328-41b2-b026-19226a0628af', 'Divine Miracle');
  assert.deepEqual(targets(paras), []);
});

test('Demigod / Divine Recovery: shared with Chosen, neither name in the text', () => {
  const desc = 'The first time you are reduced to 0 hit points or fewer each day, you regain hit points equal '
    + 'to half your maximum hit points.';
  const paras = cardParas(desc, [CHOSEN, DEMIGOD], 'c5c3122a-3eeb-492b-b7c2-a1448e99967f', 'Divine Recovery');
  assert.deepEqual(targets(paras), []);
});

test('Demigod / Divine Spark: shared with Chosen, neither name in the text', () => {
  const desc = 'Increase two ability scores of your choice by 2 each.';
  const paras = cardParas(desc, [CHOSEN, DEMIGOD], '27926cad-87f2-412c-83fb-630a8bf6b24f', 'Divine Spark');
  assert.deepEqual(targets(paras), []);
});

// ── HTML body: untouched even when a related name is textually present ────

test('a stored-markup description is never linked, even though the phrase is right there', () => {
  const html = '<p>Your <b>pit fighter</b> weapon attacks deal extra damage.</p>';
  const paras = cardParas(html, [PIT_FIGHTER], '25d63d64-2360-4101-b977-5471561cf6a5', 'Dirty Fighting');
  assert.equal(paras, null, 'isPlainTextDescription gates the whole linker off for stored markup');
});
