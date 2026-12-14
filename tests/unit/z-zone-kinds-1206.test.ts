/**
 * 0.8.365 (lane Z — JDcwN44n: "zones the table does not read"). The zone's sentences read by KIND, for both
 * tables (shared zoneKinds1206 inside parseZoneText; the by-hand table's utils/zoneTiming; the delve's compilePcPower).
 * One or two printed examples per kind. Texts are the compendium's (local mirror, 2026-12-05).
 * Scoreboard: scripts/qa-tmp/r365/zone-scoreboard.mts. Before 211 acts / 100 standing / 21 by hand / 193 unread of 525.
 *
 * Run: node --import tsx --test tests/unit/z-zone-kinds-1206.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { zoneTimingOf, zoneTextFromFields, zoneTextForOwner, zoneActionLine, unreadZoneLine } from '../../packages/client/src/utils/zoneTiming.ts';
import { parseZoneText } from '../../packages/shared/src/combat/effectText.ts';
import { liftZoneSentences1206, normalizeZoneText1206 } from '../../packages/shared/src/combat/zoneKinds1206.ts';

const CLOCK = 'The burst creates a zone that lasts until the end of your next turn.';

test('the card: an attack made from another power\'s zone makes none; the zone starts at its own sentence, in any field', () => {
  assert.equal(zoneTextFromFields({ Requirement: 'The Grease power must be active in order to use this power.', Hit: 'You knock the target prone.' }).kind, 'fromZone');
  const guard = zoneTextFromFields({ Hit: '1[W] + Strength modifier damage, and the squares adjacent to the target become a zone of shifting ground until the end of your next turn.' });
  assert.equal(guard.kind, 'zone');
  const star = zoneTextFromFields({ Hit: '2d8 + Charisma modifier damage.', ' Star Pact (Binder)': 'The burst also creates a zone of difficult terrain that lasts until the end of your next turn.' });
  assert.equal(star.field, 'Star Pact (Binder)');
  assert.equal(zoneTextFromFields({ Effect: 'Your spirit companion disappears. The burst creates a zone that lasts until the end of your next turn.' }).text, CLOCK);
});

test('an action the zone gives its owner, and one it gives the creatures inside', () => {
  const t = zoneTimingOf(`${CLOCK} You can move the zone up to 3 squares as a move action.`);
  assert.deepEqual(t.actions?.map(a => `${a.who}/${a.action}`), ['owner/move']);
  assert.equal(t.standing, true);
  assert.equal(zoneActionLine('Kira', 'Cyclone Scourge', t.actions![0]), 'Cyclone Scourge — Kira may act (a move action): You can move the zone up to 3 squares as a move action');
  const blink = zoneTimingOf(`${CLOCK} While within the zone, you and your allies gain a +2 power bonus to AC and Reflex and can teleport 2 squares as a move action.`);
  assert.deepEqual(blink.actions?.map(a => `${a.who}/${a.action}`), ['allyOrSelf/move']);
});

test("the power's own line, printed among the zone's, is the power's (Ashfall Evasion, Web of Lies)", () => {
  const ash = liftZoneSentences1206('The burst creates a zone that lasts until the start of your next turn, and you are removed from play until the zone ends.');
  assert.deepEqual(ash.own, ['You are removed from play until the zone ends']);
  const web = liftZoneSentences1206('4d10 + Charisma modifier psychic damage, and you create a zone that lasts until the end of your next turn.');
  assert.deepEqual(web.own, ['4d10 + Charisma modifier psychic damage']);
});

test('a zone that does nothing by itself says so', () => {
  const t = zoneTimingOf(CLOCK);
  assert.equal(t.inert, true);
  assert.match(unreadZoneLine('Orc', 'Wall', t, CLOCK), /the zone itself does nothing to a creature inside/);
});

test('wording put into the words the reader reads (defense list, "until the zone ends", "damage equal to", highest ability)', () => {
  const tower = parseZoneText(`${CLOCK} While within the zone, you and your allies gain resist 10 psychic, a +4 power bonus to Will, and a +2 power bonus to AC, Fortitude, and Reflex.`, { split: true });
  assert.deepEqual(tower.notAutomated, []);
  // 0.8.365 (lane Z2, after main's merge): "a +2 power bonus to AC, Fortitude, and Reflex" may be one bonus over three
  // defenses or three bonuses — the defenses covered are what counts.
  const wi = tower.effects.whileInside ?? [];
  assert.equal(wi.filter(e => e.kind === 'resist').length, 1);
  assert.deepEqual(wi.flatMap(e => (e.kind === 'defenseBonus' ? (Array.isArray(e.which) ? e.which : [e.which]).map(w => `${w}+${e.value}`) : [])).sort(), ['ac+2', 'fort+2', 'ref+2', 'will+4']);
  const cordon = parseZoneText('The blast creates a radiant cordon zone that lasts until the start of your next turn. Any enemy that exits the zone on its turn becomes blinded until the zone ends.', { split: true });
  assert.equal(JSON.stringify(cordon.effects.onLeave), '[{"kind":"condition","condition":"blinded","duration":"sont"}]');
  assert.match(normalizeZoneText1206('takes fire damage equal to 2d10 + 4.'), /takes 2d10 \+ 4 fire damage/);
  assert.match(zoneTextForOwner('regeneration equal to 10 + your highest ability modifier', 20, { Strength: 18, Wisdom: 12 }), /regeneration equal to 14\b/);
});

test('a clause with its own reason is cut from a sentence whose other clauses are read (Cleansing Rain, Death\'s Bounty)', () => {
  const rain = parseZoneText('The burst creates a rainy zone that lasts until the end of the encounter. While within the zone, you and any allies gain resist 10 fire and resist 10 acid and a +2 power bonus to saving throws against ongoing fire damage and ongoing acid damage.', { split: true });
  assert.equal(rain.effects.whileInside?.filter(e => e.kind === 'resist').length, 2);
  // 0.8.365 (lane Z2): the save bonus against ongoing fire and acid is read now (a save modifier scoped to those keywords).
  assert.deepEqual(rain.notAutomated, []);
  assert.ok(rain.effects.whileInside?.some(e => e.kind === 'modifier' && e.modifier.applies === 'save'));
  const kill = parseZoneText('The blast creates a zone of death that lasts until the end of the encounter. You gain a +1 bonus to attack rolls and a +4 bonus to damage rolls against any enemy within the zone.', { split: true });
  assert.equal(kill.effects.whileInside, undefined, 'a scope at the end of a same-kind list is the whole list\'s — not a bonus to every attack');
});

test('a person\'s call keeps its own reason: a choice, an event the table does not see', () => {
  const t = zoneTimingOf(`${CLOCK} Choose acid, cold, fire, lightning, or thunder. Any enemy that starts its turn within the zone takes 5 damage of the chosen type.`);
  assert.equal(t.read, false);
  assert.ok(t.byHand?.every(h => /by hand: a choice made when the power is used/.test(h)));
  const ev = zoneTimingOf(`${CLOCK} Whenever an enemy within the zone deals damage with an attack, that enemy is immobilized (save ends).`);
  // 0.8.365 (lane Z3): the event is read (the delve's engine answers it); the by-hand table leaves it with the DM.
  assert.match(ev.byHand?.[0] ?? '', /^Whenever an enemy within the zone deals damage with an attack, .* — by hand at this table \(the delve's engine answers it\)$/);
  assert.match(unreadZoneLine('Orc', 'Nature\'s Vengeance', ev, ''), /^Orc is in Nature's Vengeance — by hand: /);
});

test('a gap of the tables says so with its exact reason, and the wrong reading is gone (Temple of Light, Sanctifying Word)', () => {
  const temple = parseZoneText(`${CLOCK} Whenever you hit a creature that is within the zone, that attack deals 1d6 extra radiant damage.`, { split: true });
  // 0.8.365 (lane Z2): both are read now — a grant to you against creatures in the zone, and a tick for undead only.
  assert.deepEqual(temple.notAutomated, []);
  assert.equal(temple.effects.grants?.[0].by, 'self');
  assert.equal(temple.effects.grants?.[0].targetIn, true);
  const undead = parseZoneText(`${CLOCK} Any undead creature that ends its turn within the zone takes 5 radiant damage.`, { split: true });
  assert.equal(undead.effects.onEndTurn, undefined, 'not a tick for every creature');
  assert.deepEqual(undead.sides?.[0].only, { creatureType: ['undead'] });
  assert.equal(undead.sides?.[0].onEndTurn?.length, 1);
  assert.deepEqual(undead.notAutomated, []);
});

test('the maker is exempt where printed; "the space you leave" is the trail', () => {
  const gloom = parseZoneText(`${CLOCK} Creatures except you are blinded while they are entirely within the zone.`, { split: true });
  assert.equal(gloom.effects.exceptOwner, true);
  const doom = parseZoneText('The space you leave becomes a zone that lasts until the end of your next turn.');
  assert.deepEqual(doom.notAutomated, []);
});
