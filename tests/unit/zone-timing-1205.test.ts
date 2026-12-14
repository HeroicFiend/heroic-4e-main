/**
 * 0.8.363 (JDcwN44n — Argent Rain at the by-hand table). Argent Rain (Order Adept theme power, prod
 * d4700a07…, 2026-12-05): "The burst creates a zone that lasts until the start of your next turn. Any creature that enters
 * the zone or ends its turn there takes 5 fire damage. A creature can take this damage only once per turn. Level 11: The
 * creature takes 10 fire damage. Level 21: The creature takes 15 fire damage".
 *
 * The table prompted every zone at the START of the turn of each creature standing in it. Now the zone's own text says
 * when (utils/zoneTiming → the delve engine's parseZoneText), the once-per-turn limit is one receipt, and the level tier
 * changes the amount without losing the sentence (shared applyLevelScaling).
 *
 * The shared reader is imported from source here: the client's `@heroic4e/shared` is the built package, rebuilt at release.
 *
 * Run: node --import tsx --test tests/unit/zone-timing-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { applyLevelScaling, parseZoneText } from '../../packages/shared/src/combat/effectText.ts';
import { zoneTimingOf, zoneReceiptKey, zoneTextForOwner } from '../../packages/client/src/utils/zoneTiming.ts';

const ARGENT_RAIN = 'The burst creates a zone that lasts until the start of your next turn. Any creature that enters the zone or ends its turn there takes 5 fire damage. A creature can take this damage only once per turn.\rLevel 11: The creature takes 10 fire damage\rLevel 21: The creature takes 15 fire damage';

test('Argent Rain acts on entry and at the end of a turn, never at the start, once per turn', () => {
  const t = zoneTimingOf(ARGENT_RAIN, 1);
  assert.equal(t.read, true);
  assert.deepEqual(t.ticks.map(k => `${k.moment}:${k.dmgExpr} ${k.type}/${k.filter}`), ['enter:5 fire/creature', 'end:5 fire/creature']);
  assert.equal(t.oncePerTurn, true);
  assert.equal(t.ticks.some(k => k.moment === 'start'), false);
});

test('the level tier swaps the amount and keeps the moments (Argent Rain at 11 and 21)', () => {
  for (const [level, amt] of [[1, '5'], [11, '10'], [21, '15']] as const) {
    const text = applyLevelScaling(ARGENT_RAIN, level);
    assert.match(text, new RegExp(`enters the zone or ends its turn there takes ${amt} fire damage`), `level ${level}`);
    const z = parseZoneText(text).effects;
    assert.equal(String(z.onEnter?.[0]?.kind === 'damage' && z.onEnter[0].damage?.dice), amt);
    assert.equal(String(z.onEndTurn?.[0]?.kind === 'damage' && z.onEndTurn[0].damage?.dice), amt);
    assert.equal(z.onStartTurn, undefined);
    assert.equal(z.oncePerTurn, true);
  }
});

test('one receipt per creature per turn across a once-per-turn zone\'s moments; entries once per turn; per round when printed', () => {
  const enter = zoneReceiptKey('z1', 't1', '3:2', 'enter', true);
  const end = zoneReceiptKey('z1', 't1', '3:2', 'end', true);
  assert.equal(enter, end);
  assert.notEqual(zoneReceiptKey('z1', 't1', '3:3', 'end', true), enter);
  assert.equal(zoneReceiptKey('z1', 't1', '3:2', 'start', false), null);
  assert.equal(zoneReceiptKey('z1', 't1', '3:2', 'enter', false), 'z1|t1|3:2|enter');
  assert.equal(zoneReceiptKey('z1', 't1', '3:2', 'enter', false, true), zoneReceiptKey('z1', 't1', '3:5', 'start', false, true));
});

test('the once-per limit is read in brackets inside the damage sentence and per round', () => {
  const stinking = 'The burst creates a zone that lasts until the end of your next turn. The zone is heavily obscured. Any creature that enters the zone or starts its turn there take 5 + your Intelligence modifier poison damage (a creature can take this damage only once per turn).';
  assert.equal(zoneTimingOf(stinking).oncePerTurn, true);
  const hadar = 'The burst creates a zone of darkness until the end of your next turn, blocking line of sight. Creatures that enter or start their turns in the zone take 2d10 necrotic damage. A creature can only take this damage once per round.';
  const h = zoneTimingOf(hadar);
  assert.equal(h.oncePerRound, true);
  assert.equal(h.oncePerTurn, false);
});

test('the placing hero\'s scores work out "+ your Intelligence modifier" and "damage equal to your … modifier"', () => {
  assert.match(zoneTextForOwner('Any creature that enters the zone or starts its turn there take 5 + your Intelligence modifier poison damage.', 1, { Int: 18 }), /take 9 poison damage/);
  assert.match(zoneTextForOwner('Any enemy that ends its turn in the zone takes 1d10 + your Wisdom modifier fire damage.', 1, { Wisdom: 16 }), /takes 1d10\+3 fire damage/);
  assert.match(zoneTextForOwner('Any creature that starts its turn in the zone takes cold damage equal to your Intelligence modifier.', 1, { int: 16 }), /takes 3 cold damage/);
  // No scores: the words stay.
  assert.match(zoneTextForOwner('takes 5 + your Intelligence modifier poison damage', 1, null), /your Intelligence modifier/);
});

// Twenty-three zone powers from the corpus (local compendium, 2026-12-05), each with the moments its text names. The
// moments come from the shared reader; the table's ticks are those fields (test 1).
const CORPUS: Array<[string, string, string[]]> = [
  ['Shard Storm', 'The burst creates a zone that lasts until the end of your next turn or until you leave it. The zone is difficult terrain for your enemies, and any enemy that ends its turn within the zone takes 10 damage.', ['end']],
  ['Imminent Demise', 'The attack creates a zone in a close burst 1. The zone lasts until the end of your next turn. Bloodied enemies that start their turn within the zone take 10 psychic damage.', ['start']],
  ['Hunger of Hadar', 'The burst creates a zone of darkness until the end of your next turn, blocking line of sight. Creatures that enter or start their turns in the zone take 2d10 necrotic damage. A creature can only take this damage once per round.', ['enter', 'start']],
  ['Stinking Cloud', 'The burst creates a zone that lasts until the end of your next turn. The zone is heavily obscured. Any creature that enters the zone or starts its turn there take 5 + your Intelligence modifier poison damage (a creature can take this damage only once per turn).', ['enter', 'start']],
  ['Acid Storm', 'The burst creates a zone that lasts until the end of your next turn or until you dismiss it as a minor action. The zone is heavily obscured and blocks line of sight. Any creature that enters the zone or starts its turn there takes 10 acid damage (a creature can take this damage only once per turn).', ['enter', 'start']],
  ['Freezing Cloud', 'The burst creates a zone that lasts until the end of your next turn or until you dismiss it as a minor action. Any creature that enters the zone or starts its turn there takes 5 cold damage (a creature can take this damage only once per turn).', ['enter', 'start']],
  ['Cloudkill', 'The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or ends its turn there takes 10 + your Intelligence modifier poison damage (a creature can take this damage only once per turn).', ['enter', 'end']],
  ['Acid Mire', 'The burst creates a zone of caustic slime that lasts until the end of your next turn. The zone is difficult terrain. Each creature that enters the zone or starts its turn there takes 5 acid damage.', ['enter', 'start']],
  ['Fire Storm', 'The burst creates a zone that lasts until the end your next turn. Any enemy that ends its turn in the zone takes 1d10 + your Wisdom modifier fire damage.', ['end']],
  ['Righteous Inferno', 'The burst creates a zone of fire that lasts until the end of your next turn. Enemies that enter the zone or start their turns there take 1d10 fire damage and grant combat advantage to you and your allies.', ['enter', 'start']],
  ['Necrotic Web', 'The burst creates a zone of difficult terrain that lasts until the end of the encounter. Any creature that starts its turn in the zone takes 4d6 necrotic damage, and it is slowed (save ends).', ['start']],
  ['Call Lightning', 'The burst creates a zone of rumbling thunder that lasts until the end of your next turn. While within the zone, any enemy takes a -2 penalty to attack rolls, and any enemy that leaves the zone takes 5 thunder damage.', ['leave']],
  ['Bubbling Acid', 'The burst creates a zone of bubbling acid that lasts until the end of the encounter. Each creature that enters the zone or starts its turn there takes 10 acid damage.', ['enter', 'start']],
  ['Feast of Souls', 'The burst creates a zone of hungry spirits that lasts until the end of your next turn. The zone is difficult terrain. Each creature that enters the zone or starts its turn there takes 1d8 + your Constitution modifier cold damage.', ['enter', 'start']],
  ['Predatory Shards', 'The burst creates a zone of magical shards that lasts until the end of the encounter. An enemy that starts its turn in the zone takes 5 force damage.', ['start']],
  ['Frostburn', 'The burst creates a zone of difficult terrain that lasts until the end of your next turn or until you dismiss it as a minor action. Any creature that starts its turn in the zone takes 5 cold and fire damage.', ['start']],
  ['Furnace of Sand', 'The burst creates a zone of red-hot swirling sand that lasts until the end of your next turn. All creatures are blinded while they are within the zone, and the area is lightly obscured. Each creature that enters the zone takes 1d10 + your Intelligence modifier fire damage.', ['enter']],
  ['Feast of Destruction', 'The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or ends its turn there takes 5 fire damage. Creatures cannot make saving throws against ongoing fire damage while within the zone.', ['enter', 'end']],
  ['Stinging Cloud', 'The burst creates a zone of stinging insects that lasts until the end of your next turn. Any creature that ends its turn within the zone takes 5 poison damage.', ['end']],
  ['Herald the Storm Unleashed', 'The burst creates a zone of lightning and thunder that lasts until the end of your next turn. Any creature that begins its turn within the zone takes 5 lightning damage. Any creature that leaves the zone takes 5 thunder damage.', ['start', 'leave']],
  ['Forest of Exclusion', 'The burst creates a zone that lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Any enemy that enters the zone or starts its turn there takes 5 force damage.', ['enter', 'start']],
  ['Argent Rain', ARGENT_RAIN.split('\r')[0], ['enter', 'end']],
  ['Torrential Storm', 'The blast creates a stormy zone that lasts until the end of your next turn. A creature hit by this attack that enters the zone on its turn takes 10 lightning damage.', ['enter']],
];

test(`${CORPUS.length} zone powers act at the moments their text names`, () => {
  const FIELD: Record<string, string> = { onEnter: 'enter', onStartTurn: 'start', onEndTurn: 'end', onLeave: 'leave' };
  const wrong: string[] = [];
  for (const [name, text, want] of CORPUS) {
    const z = parseZoneText(text).effects as Record<string, unknown>;
    const got = Object.keys(FIELD).filter(f => Array.isArray(z[f]) && (z[f] as unknown[]).length).map(f => FIELD[f]);
    if (got.join(',') !== want.join(',')) wrong.push(`${name}: got ${got.join(',') || 'nothing'}, want ${want.join(',')}`);
  }
  assert.deepEqual(wrong, []);
});
