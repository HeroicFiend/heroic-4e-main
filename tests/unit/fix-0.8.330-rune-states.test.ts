/**
 * 0.8.330 — the runepriest's runes are a choice made at each use, not two riders at once.
 *
 * Rune Master: "When you are going to use a runic power, you first choose one of the runes noted in the power—either
 * the rune of destruction or the rune of protection—and then use the power, applying the chosen rune's effects." Every
 * runepriest has both rune features, so `withFeatureRiderLines` had folded BOTH keyed lines (" Rune of Destruction",
 * " Rune of Protection") onto the Effect line of every runic card: both applied on every use, on a miss too, and a
 * "Level N:" tier in the first rune swallowed the second (Rune of Mending lost both runes below 26th level). The seat
 * now offers one card per rune, one power between them. The fields are the mirror's (40 of the 41 runic cards print
 * both runes; Gathering Storm Intonation prints one).
 *
 * Run: node --import tsx --test tests/unit/fix-0.8.330-rune-states.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, featureRiderChoiceGroups, featureRiderOptions, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { createEncounter, execute, propose } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { arenaSetup } from '../../packages/shared/src/proving/sim.ts';
import { quickMonsterSetup } from '../../packages/shared/src/proving/monsterKits.ts';
import type { Effect, PowerDef } from '../../packages/shared/src/combat/types.ts';

const RUNE_MASTER = 'Some of your powers have the runic keyword. When you are going to use a runic power, you first choose one of the runes noted in the power—either the rune of destruction or the rune of protection—and then use the power, applying the chosen rune\'s effects. The moment you choose the rune, you enter its rune state. You remain in that rune state until you enter another rune state or until the end of the encounter. Whenever you enter the rune state of the rune of destruction or the rune of protection, you gain an additional benefit. The benefit lasts while you\'re in the rune state.';
const FEATURES = [
  { id: 'ID_FMP_CLASS_FEATURE_RM', name: 'Rune Master', kind: 'classFeature' as const, text: RUNE_MASTER, hasBuilderRules: false },
  { id: 'ID_FMP_CLASS_FEATURE_RD', name: 'Rune of Destruction', kind: 'classFeature' as const, text: 'Allies gain a +1 bonus to attack rolls against enemies that are adjacent to you or to any other runepriests who are in this rune state.', hasBuilderRules: false },
  { id: 'ID_FMP_CLASS_FEATURE_RP', name: 'Rune of Protection', kind: 'classFeature' as const, text: 'While adjacent to you, allies gain resist 2 to all damage. The resistance increases to 4 at 11th level and 6 at 21st level.', hasBuilderRules: false },
];

const CARD = {
  base: { 'Attack': 'Strength vs. AC', 'Target': 'One creature', 'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon' },
};
const DETAILS = new Map<string, { fields: Record<string, string> }>([
  ['p-dim', { fields: { ...CARD.base, 'Hit': '1[W] + Strength modifier damage.', 'Keywords': 'Divine, Runic, Weapon', 'Power Usage': 'At-Will',
    ' Rune of Protection': 'Until the end of your next turn, the target takes a penalty to damage rolls equal to your Constitution modifier.',
    ' Rune of Destruction': 'Until the end of your next turn, the target has vulnerable 2 to all damage, but vulnerable 5 against opportunity attacks.\rLevel 11: Vulnerable 4, but 7 against opportunity attacks.\rLevel 21: Vulnerable 6, but 10 against opportunity attacks.' } }],
  ['p-thunder', { fields: { ...CARD.base, 'Hit': '1[W] + Strength modifier thunder damage.', 'Keywords': 'Divine, Runic, Thunder, Weapon', 'Power Usage': 'Encounter',
    ' Rune of Protection': 'You push the target a number of squares equal to your Wisdom modifier, and it is dazed until the end of your next turn.',
    ' Rune of Destruction': 'Add your Wisdom modifier to the damage roll. The target grants combat advantage until the end of your next turn.' } }],
  ['p-mending', { fields: { 'Effect': 'The target can spend a healing surge.\rLevel 6: The target regains 1d6 additional hit points.\rLevel 11: The target regains 2d6 additional hit points.\rLevel 16: The target regains 3d6 additional hit points.\rLevel 21: The target regains 4d6 additional hit points.\rLevel 26: The target regains 5d6 additional hit points.',
    'Target': 'You or one ally in burst', 'Special': 'You can use this power twice per encounter, but only once per round. At 16th level, you can use this power three times per encounter, but only once per round.',
    'Keywords': 'Divine, Healing, Runic', 'Power Type': 'Feature', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5 (10 at 11th level, 15 at 21st level)', 'Power Usage': 'Encounter (Special)',
    ' Rune of Protection': 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.',
    ' Rune of Destruction': 'You and each ally in the burst gain a +2 power bonus to damage rolls (+4 power bonus at 11th level and +6 power bonus at 21st level) until the end of your next turn.' } }],
  ['p-storm', { fields: { ...CARD.base, 'Attack': 'Strength vs. Reflex', 'Keywords': 'Divine, Lightning, Runic, Weapon', 'Power Usage': 'Encounter',
    'Hit': '1[W] + Strength modifier lightning damage.',
    ' Rune of Destruction': 'The target takes lightning damage equal to your Constitution modifier.' } }],
]);

const stamp: HeroStamp = {
  maxHp: 40, surgesPerDay: 9, surgeValue: 10, speed: 5,
  abilities: { Str: 18, Con: 14, Dex: 10, Int: 10, Wis: 16, Cha: 10 },
  trainedSkills: [], initiative: 0, grantedPowers: [],
  defenses: { ac: 18, fortitude: 16, reflex: 12, will: 15 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
};
const seat = { id: 'tok-rp', characterId: 'char-rp', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
function runepriest(level: number) {
  const payload = {
    version: 3, level,
    selectedPowers: { a: { id: 'p-dim', name: 'Word of Diminishment' }, b: { id: 'p-thunder', name: 'Divine Rune of Thunder' }, c: { id: 'p-mending', name: 'Rune of Mending' }, d: { id: 'p-storm', name: 'Gathering Storm Intonation' } },
    selectedFeats: {}, selectedEquipment: [{ id: 'eq-1', name: 'Warhammer', equippedSlot: 'mainHand', weaponGroup: 'Hammer' }], trainedSkills: [],
  };
  return buildHeroSetup({ name: 'Thane', level, className: 'Runepriest', payload } as never, stamp, DETAILS as never, seat, { features: FEATURES, items: [] });
}
const card = (b: ReturnType<typeof runepriest>, name: string): PowerDef => {
  const p = b.setup.powers.find(x => x.name === name);
  assert.ok(p, `${name} is seated (${b.setup.powers.map(x => x.name).join(' | ')})`);
  return p!;
};
const kinds = (list: Effect[]) => list.map(e => e.kind);

describe('0.8.330 — the rune choice is read off Rune Master', () => {
  it('names the two runes as alternatives', () => {
    assert.deepEqual(featureRiderChoiceGroups(FEATURES), [['rune of destruction', 'rune of protection']]);
  });
  it('a card printing both runes offers both; one printing a single rune offers that one', () => {
    assert.deepEqual(featureRiderOptions(DETAILS.get('p-dim')!.fields, FEATURES).map(o => o.feature), ['Rune of Destruction', 'Rune of Protection']);
    assert.deepEqual(featureRiderOptions(DETAILS.get('p-storm')!.fields, FEATURES).map(o => o.feature), ['Rune of Destruction']);
    // Without Rune Master nothing is a choice (a character holding the rune features some other way folds them as before).
    assert.deepEqual(featureRiderOptions(DETAILS.get('p-dim')!.fields, FEATURES.slice(1)), []);
  });
});

describe('0.8.330 — one card per rune, each with its own rune only', () => {
  const b1 = runepriest(1);

  it('Word of Diminishment: Destruction is the vulnerability, Protection the damage penalty — on the hit, never both', () => {
    const d = card(b1, 'Word of Diminishment (Rune of Destruction)');
    const p = card(b1, 'Word of Diminishment (Rune of Protection)');
    assert.equal(d.id, 'p-dim', 'the first rune keeps the sheet card id');
    assert.equal(p.id, 'p-dim:option:rune-of-protection');
    assert.ok(!b1.setup.powers.some(x => x.name === 'Word of Diminishment'), 'the card with both runes is gone');
    const vuln = d.hit.filter((e): e is Extract<Effect, { kind: 'vulnerable' }> => e.kind === 'vulnerable');
    assert.deepEqual(vuln.map(v => [v.value, !!v.scope?.opportunity]), [[2, false], [5, true]]);
    assert.ok(!d.hit.some(e => e.kind === 'modifier'), 'no damage penalty on the Destruction card');
    assert.ok(p.hit.some(e => e.kind === 'modifier' && e.who === 'target' && e.modifier.applies === 'damage' && e.modifier.value === -2), JSON.stringify(p.hit));
    assert.ok(!p.hit.some(e => e.kind === 'vulnerable'), 'no vulnerability on the Protection card');
    // The book prints the runes under the Hit: nothing of either rune rides the Effect line (a miss applies none).
    assert.deepEqual(d.effect, []);
    assert.deepEqual(p.effect, []);
    assert.equal(d.variantGroup, p.variantGroup);
    assert.ok(d.variantGroup);
  });

  it("a rune's own Level tiers are read on their own (11th level: vulnerable 4, 7 against opportunity attacks)", () => {
    const d = card(runepriest(11), 'Word of Diminishment (Rune of Destruction)');
    const vuln = d.hit.filter((e): e is Extract<Effect, { kind: 'vulnerable' }> => e.kind === 'vulnerable');
    assert.deepEqual(vuln.map(v => v.value), [4, 7]);
  });

  it('Divine Rune of Thunder: the two runes draw on one encounter use', () => {
    const d = card(b1, 'Divine Rune of Thunder (Rune of Destruction)');
    const p = card(b1, 'Divine Rune of Thunder (Rune of Protection)');
    assert.deepEqual(d.usage, p.usage);
    assert.equal(d.usage.kind, 'encounter');
    assert.equal((d.usage as { pool?: string }).pool, 'option:p-thunder');
    assert.ok(kinds(p.hit).includes('forcedMove') && kinds(p.hit).includes('condition'), JSON.stringify(p.hit));
    assert.ok(!kinds(d.hit).includes('forcedMove'), 'no push on the Destruction card');
  });

  it("Rune of Mending: the runes are on the Effect (it has no Hit), its uses are shared, and the tier adds to the surge", () => {
    const b6 = runepriest(6);
    const d = card(b6, 'Rune of Mending (Rune of Destruction)');
    const p = card(b6, 'Rune of Mending (Rune of Protection)');
    assert.deepEqual(d.usage, { kind: 'encounter', pool: 'option:p-mending', uses: 2 });
    assert.deepEqual(p.usage, d.usage);
    assert.equal(d.oncePerRound, true);
    for (const c of [d, p]) {
      const heal = c.effect.find((e): e is Extract<Effect, { kind: 'heal' }> => e.kind === 'heal');
      assert.ok(heal?.surge && heal.dice === '1d6', `${c.name}: surge + 1d6 at 6th level (${JSON.stringify(c.effect)})`);
    }
    assert.ok(d.effect.some(e => e.kind === 'modifier' && e.modifier.applies === 'damage' && e.modifier.value === 2), JSON.stringify(d.effect));
    assert.ok(!d.effect.some(e => e.kind === 'defenseBonus'));
    assert.ok(p.effect.some(e => e.kind === 'defenseBonus' && e.value === 1), JSON.stringify(p.effect));
    assert.ok(!p.effect.some(e => e.kind === 'modifier'));
  });

  it('Gathering Storm Intonation prints one rune: one card, the rune on its hit', () => {
    const s = card(b1, 'Gathering Storm Intonation');
    assert.ok(!b1.setup.powers.some(x => /Gathering Storm Intonation \(/.test(x.name)));
    assert.equal(s.hit.filter(e => e.kind === 'damage').length, 2, JSON.stringify(s.hit));
  });

  it("a line one rune alone leaves unread is reported under that rune's name", () => {
    const noted = b1.lines.filter(l => l.verdict === 'noted' && l.source === 'Rune of Mending').map(l => l.note ?? l.text);
    assert.ok(noted.some(t => /^Rune of Destruction: \+4 power bonus at 11th level/.test(t)), JSON.stringify(noted));
  });

  it("the rune states' own benefits are reported, not standing auras (Rune of Protection's resist 2)", () => {
    assert.ok(!(b1.setup.auras ?? []).some(a => /rune of protection/i.test(a.label)), JSON.stringify(b1.setup.auras));
    for (const name of ['Rune of Destruction', 'Rune of Protection']) {
      const l = b1.lines.filter(x => x.source === name);
      assert.ok(l.length > 0 && l.every(x => x.verdict === 'noted' && /does not track the state/.test(x.note ?? '')), `${name}: ${JSON.stringify(l)}`);
    }
  });
});

describe('0.8.330 — at the table', () => {
  it('the seat picks the rune by the card; one power between them, once per round and one pool', () => {
    const b = runepriest(1);
    const mob = quickMonsterSetup(1, 'brute', 'standard', { id: 'mob-1', pos: { x: 4, y: 4, elev: 0 } });
    let state = createEncounter(arenaSetup(330, [b.setup], [mob]));
    const rng = seededRng(330);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    if (state.order[state.turnIndex] !== 'tok-rp') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    const d = card(b, 'Rune of Mending (Rune of Destruction)');
    const p = card(b, 'Rune of Mending (Rune of Protection)');
    const use = (id: string) => ({ type: 'UsePower' as const, actorId: 'tok-rp', powerId: id, targetIds: ['tok-rp'] });
    assert.equal(propose(state, use(d.id)).legal, true, propose(state, use(d.id)).reasons.join('|'));
    const res = execute(state, use(d.id), rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
    state = res.state;
    const again = propose(state, use(p.id));
    assert.equal(again.legal, false, 'the other rune is the same power, used this round');
    assert.ok(again.reasons.some(r => /once per round/.test(r)), again.reasons.join('|'));
  });
});
