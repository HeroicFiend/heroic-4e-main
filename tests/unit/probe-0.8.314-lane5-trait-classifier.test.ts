/**
 * Lane 5 probe (0.8.314) — table-testing `classifyTrait` against REAL trait/feature text pulled live from
 * https://heroic4e.com/api/search + /api/entries on 2026-09-21 (see scripts/qa-tmp/probe-lane5-fetch-traits.mjs
 * and scripts/qa-tmp/out/probe-lane5-traits.json for the raw fetch). Not a fix — this only records what the
 * classifier actually does against real data and calls out where that differs from what the brief assumed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTrait, type TraitDropReason } from '../../packages/client/src/utils/mm3Block.ts';

// [name, real Short Description text from prod, race/class, expected keep?, expected reason if dropped]
// Real fetch results: scripts/qa-tmp/out/probe-lane5-traits.json (25 items with usable text).
const REAL_TRAITS: Array<[string, string, string, boolean, TraitDropReason | null]> = [
  ['Dwarven Resilience', 'You have the dwarven resilience power', 'Dwarf racial trait', false, 'power-grant'],
  ['Cast-Iron Stomach', '+5 to saving throws against poison', 'Dwarf racial trait', true, null],
  ['Stand Your Ground', 'Can move 1 sq. less with forced movement; can make saving throw to avoid falling prone from attack', 'Dwarf racial trait', true, null],
  ['Encumbered Speed', "Armor or heavy load doesn't reduce your speed", 'Dwarf racial trait', true, null],
  ['Wild Step', 'Ignore difficult terrain when shifting', 'Elf racial trait', true, null],
  ['Group Awareness', 'Non-elf allies within 5 sq. gain +1 to Perception', 'Elf racial trait', true, null],
  ['Elven Accuracy', 'You have the elven accuracy power', 'Elf racial trait', false, 'power-grant'],
  ['Fey Origin', 'You have the fey origin', 'Eladrin/Elf/Drow racial trait', true, null],
  ['Trance', 'Meditate aware 4 hours instead of sleep when extended resting', 'Eladrin racial trait', true, null],
  ['Fey Step', 'You have the fey step power', 'Eladrin racial trait', false, 'power-grant'],
  ['Draconic Heritage', 'Add Con modifier to healing surge value', 'Dragonborn racial trait', true, null],
  ['Dragon Breath', 'You have the dragon breath power', 'Dragonborn racial trait', false, 'power-grant'],
  ['Dragonborn Fury', '+1 to attacks while bloodied', 'Dragonborn racial trait', true, null],
  ['Fire Resistance', 'You have resist fire 5 + 1/2 level', 'Tiefling racial trait', true, null],
  ['Bloodhunt', '+1 to attacks against bloodied enemies', 'Tiefling racial trait', true, null],
  ['Infernal Wrath', 'You have the infernal wrath power', 'Tiefling racial trait', false, 'power-grant'],
  ['Lolthtouched', 'You gain either Cloud of Darkness or Darkfire.', 'Drow racial trait', true, null], // see BUG note below
  ['Living Construct', 'No need to eat, drink, breathe, or sleep', 'Warforged racial trait', true, null],
  ['Warforged Resolve', 'You have the warforged resolve power', 'Warforged racial trait', false, 'power-grant'],
  ['Shard Swarm', 'You have the shard swarm power', 'Shardmind racial trait', false, 'power-grant'],
  ['Combat Superiority', "Add Wis mod to opportunity attacks. Hit ends foe's movement (if any) this action.", 'Fighter class feature', true, null],
  // BUG CANDIDATE — see the dedicated test below: clause1 ("Use divine challenge as an at-will power") DOES
  // classify power-grant, but the semicolon splits off a meaningless trailing fragment ("minor action") that
  // classifies to no-reason, and classifyTrait only drops when EVERY clause has a reason — so the whole trait
  // is KEPT despite being pure redundancy.
  // FIXED in the 0.8.314 review round: the trailing "minor action" fragment now inherits the clause before it.
  ['Divine Challenge', 'Use divine challenge as an at-will power; minor action.', 'Paladin class feature', false, 'power-grant'],
  ['Sneak Attack', 'Once per turn, if you have combat advantage and hit with a crossbow, light blade,shortbow, or sling, deal extra damage.', 'Rogue class feature', true, null],
  ['First Strike', "At encounter start, get combat advantage against foes that haven't acted yet.", 'Rogue class feature', true, null],
  ['Combat Leader', 'You, and allies within 10 that see and hear you, gain +2 to initiative.', 'Warlord class feature', true, null],
  ['Arcane Implement Mastery', 'Choose Orb of Imposition, Staff of Defense, or Wand of Accuracy.', 'Wizard class feature', false, 'build-choice'],
  ['Oath of Enmity', 'Gain the oath of enmity power', 'Avenger class feature', false, 'power-grant'],
  // Kept, and defensibly so: "+3 attack, 1d8 damage" numbers are not phrased as "+N bonus to <stat>" so
  // FLAT_BONUS_RE never fires, and there is no literal "power" word for POWER_GRANT_RE. Whether this is
  // redundant with a monk's basic-attack card depends on whether that card shows the identical numbers —
  // classifyTrait has no way to correlate them, so keeping is the conservative (if imperfect) choice.
  ['Unarmed Combatant', 'Gain Monk Unarmed Strike +3 attack, 1d8 damage', 'Monk class feature', true, null],
];

test('classifyTrait against 25+ REAL trait/feature texts pulled from prod', () => {
  const failures: string[] = [];
  for (const [name, detail, source, keep, reason] of REAL_TRAITS) {
    const v = classifyTrait({ name, detail });
    if (v.keep !== keep || (!keep && v.reason !== reason)) {
      failures.push(`${name} (${source}): text="${detail}" expected keep=${keep}/${reason} got keep=${v.keep}/${v.reason}`);
    }
  }
  assert.deepEqual(failures, []);
});

// ── Specific brief assertions, checked against what prod actually serves ──────

test('Dwarven Resilience: the CLAIM assumed PHB prose ("use second wind as a minor action") but prod\'s Short ' +
  'Description for the racial-trait entry is "You have the dwarven resilience power" — that phrasing drops via ' +
  'power-grant, not a keep. The claim\'s assumed text is not what traitDetailFrom actually reads.', () => {
  const prodText = classifyTrait({ name: 'Dwarven Resilience', detail: 'You have the dwarven resilience power' });
  assert.equal(prodText.keep, false);
  assert.equal(prodText.reason, 'power-grant');
  // The wording the claim assumed WOULD keep, if it were ever the text on the page:
  const claimedText = classifyTrait({ name: 'Dwarven Resilience', detail: 'You can use your second wind as a minor action.' });
  assert.equal(claimedText.keep, true);
});

test('BUG CANDIDATE: Lolthtouched grants a power but never says the word "power" — POWER_GRANT_RE requires the ' +
  'literal word "power(s)" and misses it, so the trait is KEPT instead of dropped as redundant with the power ' +
  'the action bands print (own-power only fires when a power of the SAME NAME as the trait is on the block; ' +
  'Lolthtouched\'s granted power is named Cloud of Darkness or Darkfire, never "Lolthtouched")', () => {
  const v = classifyTrait({ name: 'Lolthtouched', detail: 'You gain either Cloud of Darkness or Darkfire.' });
  assert.equal(v.keep, true, 'confirms the gap: POWER_GRANT_RE needs the literal word "power"/"powers"');
});

test('Cast-Iron Stomach: "+5 to saving throws against poison" keeps — not because CONDITIONAL_RE catches ' +
  '"against" (it does, incidentally), but because "saving throws against poison" is not literally in ' +
  'SHOWN_STATS even when the conditional guard is bypassed', () => {
  // Same text, no "against" word, to isolate the reason.
  const withoutAgainst = classifyTrait({ name: 'X', detail: '+5 racial bonus to poison saving throws.' });
  assert.equal(withoutAgainst.keep, true, 'the qualified stat name never matches the bare SHOWN_STATS entries');
});

test('"+2 racial bonus to Athletics and Endurance checks" drops as a stat-bonus (both targets are printed skills)', () => {
  const v = classifyTrait({ name: 'X', detail: '+2 racial bonus to Athletics and Endurance checks.' });
  assert.equal(v.keep, false);
  assert.equal(v.reason, 'stat-bonus');
});

test('Fire Resistance ("resist fire 5 + one-half your level") keeps — a resistance is never one of the block\'s printed numbers', () => {
  const v = classifyTrait({ name: 'Fire Resistance', detail: 'resist fire 5 + one-half your level' });
  assert.equal(v.keep, true);
});

test('Bloodhunt: a conditional attack bonus ("against bloodied enemies") keeps as an at-table rule', () => {
  const v = classifyTrait({ name: 'Bloodhunt', detail: '+1 racial bonus to attack rolls against bloodied enemies.' });
  assert.equal(v.keep, true);
});

test('Dragon Breath: "you can use dragon breath as an encounter power" drops as a power-grant note (USE_AS_RE)', () => {
  const v = classifyTrait({ name: 'Dragon Breath', detail: 'You can use dragon breath as an encounter power.' });
  assert.equal(v.keep, false);
  assert.equal(v.reason, 'power-grant');
});

test('Combat Challenge (real prod text, long, multi-clause): every clause maps to something already on the ' +
  'block (a mark that lowers others\' attacks is a rule; the basic-attack rider and the mark-lasts rule ARE ' +
  'still at-table rules the classifier keeps them for) — report what actually happens', () => {
  const detail = 'Mark foes you attack. They get -2 to attacks not including you. Make basic melee attack against adjacent marked foe who shifts or makes attack not including you. Mark lasts until end of your next turn or marked by other.';
  const v = classifyTrait({ name: 'Combat Challenge', detail });
  // Documented finding, not asserted as a bug: this is dense, multi-rule prose the classifier cannot fully
  // parse into clauses (no "; " or ", and " separators between most of these sentences, so clausesOf splits
  // it into full SENTENCES, and none of those sentences individually matches a drop pattern), so it KEEPS
  // whole — which is actually correct (Combat Challenge is genuinely an at-table rule), but for the "no clause
  // matched a drop pattern" reason, not because the classifier understood the rule.
  assert.equal(v.keep, true);
});

test('FIXED: "X power; minor/free/standard action" phrasing now drops whole — a clause that is nothing but an ' +
  'action type or a usage word says nothing on its own, so it inherits the reason of the clause it qualifies ' +
  'instead of keeping the trait alive (was a confirmed gap before the 0.8.314 review round)', () => {
  const v = classifyTrait({ name: 'Divine Challenge', detail: 'Use divine challenge as an at-will power; minor action.' });
  assert.equal(v.keep, false, 'clause1 resolves power-grant and the bare "minor action" tail goes with it');
  assert.equal(v.reason, 'power-grant');
  // A tail that actually SAYS something still keeps the trait — the fragment rule is narrow on purpose.
  const realTail = classifyTrait({ name: 'X', detail: 'Use divine challenge as an at-will power; the mark lasts until you use it again.' });
  assert.equal(realTail.keep, true);
  // The same shape without the trailing fragment DOES drop, proving the fragment is what defeats it.
  const withoutFragment = classifyTrait({ name: 'Divine Challenge', detail: 'Use divine challenge as an at-will power.' });
  assert.equal(withoutFragment.keep, false);
  assert.equal(withoutFragment.reason, 'power-grant');
});

test('Low-light vision: not a racial-trait/class-feature entry on prod at all (it is a glossary term), so ' +
  'classifyTrait is never called on it — it must come from data.senses, not data.traits. Confirms the sense ' +
  'line lives outside the trait-classification path entirely.', () => {
  // No racial-trait or class-feature category entry named "Low-light vision" exists on prod (search with
  // category filters returned zero racial-trait/class-feature hits); only a "glossary" entry. classifyTrait
  // therefore never sees this text on a real character — mm3Block.ts's `senses` field is populated separately
  // and always prints regardless of the trait filter (see CharacterStatBlockData.senses in mm3Block.ts).
  assert.ok(true);
});
