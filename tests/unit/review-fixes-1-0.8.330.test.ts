/**
 * 0.8.330 review fixes (lane pn-review-fixes-1) — the seat (heroSetup).
 *
 *  A4. Rogue Weapon Talent (Hybrid): the builder stamps the +1 riders under "Rogue Weapon Talent (Hybrid)"; the compiled
 *      feature's key is "rider:Rogue Weapon Talent". The claim compared them whole, so a hybrid rogue was seated with both
 *      untyped +1s (+2 with a dagger, +1 with any other weapon). The kukri and the parrying dagger the rule nodes name are
 *      in the compiled scope.
 *
 * Run: node --import tsx --test tests/unit/review-fixes-1-0.8.330.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

const seat = { id: 'rogue', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const RWT_TEXT = 'When you wield a shuriken, your weapon damage die increases by one size. In addition, you gain a +1 bonus to weapon attack rolls with daggers.';

function seatWith(featureName: string, riders: HeroStamp['attackRiders']) {
  const stamp: HeroStamp = {
    maxHp: 30, surgesPerDay: 6, surgeValue: 7, speed: 6,
    abilities: { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 12, Cha: 14 },
    defenses: { ac: 16, fortitude: 12, reflex: 16, will: 13 },
    attackRiders: riders,
  };
  return buildHeroSetup(
    { name: 'Rogue', level: 1, className: 'Hybrid Rogue|Hybrid Fighter', payload: { version: 3, level: 1, selectedEquipment: [], selectedFeats: [] } },
    stamp, new Map(), seat,
    { features: [{ id: 'ID_FMP_CLASS_FEATURE_2470', name: featureName, kind: 'classFeature' as const, text: RWT_TEXT, hasBuilderRules: true }], items: [] },
  );
}

describe('0.8.330 review A4 — Rogue Weapon Talent (Hybrid) is counted once', () => {
  it('the hybrid\'s stamped riders are claimed by the compiled feature: one attack +1, scoped to the dagger, kukri and parrying dagger', () => {
    const built = seatWith('Rogue Weapon Talent (Hybrid)', [
      { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent (Hybrid)', w: 'any', requires: 'weapon', tags: ['dagger'] },
      { t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent (Hybrid)', w: 'weapon', requires: 'weapon' },
    ]);
    const rwt = built.setup.modifiers?.filter(m => /Rogue Weapon Talent/.test(m.source) && m.applies === 'attack') ?? [];
    assert.equal(rwt.length, 1, JSON.stringify(rwt.map(m => [m.source, m.stackingKey])));
    assert.deepEqual(rwt[0].predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['weapon'] }, { kind: 'weaponName', any: ['dagger', 'kukri', 'parrying dagger'] }] });
  });

  it('an older stamp that names the element kind ("(Class Feature)") is claimed too', () => {
    const built = seatWith('Rogue Weapon Talent', [{ t: 'attack', v: 1, type: 'untyped', src: 'Rogue Weapon Talent (Class Feature)', w: 'weapon', requires: 'weapon' }]);
    const rwt = built.setup.modifiers?.filter(m => /Rogue Weapon Talent/.test(m.source) && m.applies === 'attack') ?? [];
    assert.equal(rwt.length, 1, JSON.stringify(rwt.map(m => [m.source, m.stackingKey])));
  });
});

// ── B1: "You gain one more use of <power> per encounter, but you can still use it only once per turn" ─────────────
describe('0.8.330 review B1 — an extra use of a power CARD lands on the card', () => {
  const vampStamp: HeroStamp = {
    maxHp: 30, surgesPerDay: 2, surgeValue: 7, speed: 6,
    abilities: { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 12, Cha: 16 },
    defenses: { ac: 16, fortitude: 12, reflex: 16, will: 13 }, attackRiders: [],
    grantedPowers: [{ id: 'g-bd', name: 'Blood Drinker' }],
  };
  const bloodDrinker = { fields: { 'Power Usage': 'Encounter', 'Action Type': 'No Action', 'Attack Type': 'Personal', Keywords: 'Healing',
    Trigger: 'You hit an enemy with a vampire melee at-will attack power.', Effect: 'The target takes 1d10 extra damage from the triggering attack, and you gain a healing surge.' } };
  const improved = { id: 'ID_IBD', name: 'Improved Blood Drinker', kind: 'classFeature' as const, text: 'You gain one more use of blood drinker per encounter, but you can use it only once per turn.', hasBuilderRules: false };
  const seatOf = (withCard: boolean) => buildHeroSetup(
    { name: 'Vamp', level: 5, className: 'Vampire', payload: { version: 3, level: 5, selectedEquipment: [], selectedFeats: [] } },
    withCard ? vampStamp : { ...vampStamp, grantedPowers: [] }, new Map(withCard ? [['g-bd', bloodDrinker]] : []), seat, { features: [improved], items: [] });

  it('Blood Drinker: two uses an encounter, once per turn; the feature line names the card', () => {
    const built = seatOf(true);
    const bd = built.setup.powers.find(p => p.name === 'Blood Drinker');
    assert.ok(bd, built.setup.powers.map(p => p.name).join(', '));
    assert.deepEqual(bd.usage, { kind: 'encounter', uses: 2 });
    assert.equal(bd.trigger?.filter?.oncePerAnyTurn, true);
    const line = built.lines.find(l => l.source === 'Improved Blood Drinker');
    assert.equal(line?.verdict, 'automated');
    assert.match(line?.note ?? '', /on the Blood Drinker card/);
  });

  it('no Blood Drinker card on the sheet: the line is a note, not "automated"', () => {
    const built = seatOf(false);
    const line = built.lines.find(l => l.source === 'Improved Blood Drinker');
    assert.equal(line?.verdict, 'noted', JSON.stringify(line));
  });
});

// ── B3: a feature-keyed line appended after a "Level N:" tier list ─────────────────────────────────────────────────
import { withFeatureRiderLines, withAddedPowerText } from '../../packages/client/src/proving/heroSetup.ts';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import { collectPowerTextAdditions, POWER_TEXT_FIELD } from '../../packages/shared/src/rules/powerTextAdditions.ts';

describe('0.8.330 review B3 — Ardent Surge with Mantle of Clarity: the tiers are the card\'s, the mantle\'s line is its own', () => {
  const EFFECT = 'The target can spend a healing surge and regain 1d6 additional hit points.\r\tLevel 6: 2d6 additional hit points.\r\tLevel 11: 3d6 additional hit points.\r\tLevel 16: 4d6 additional hit points.\r\tLevel 21: 5d6 additional hit points.\r\tLevel 26: 6d6 additional hit points.';
  const FIELDS = { Effect: EFFECT, ' Mantle of Clarity': 'The target gains a +1 bonus to all defenses until the end of your next turn.' };
  const compile = (level: number) => {
    const effectLine = withFeatureRiderLines(EFFECT, FIELDS, [{ name: 'Mantle of Clarity' }], undefined, level);
    return compilePcPower({ id: 'as', name: 'Ardent Surge', usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
      keywords: ['Healing', 'Psionic'], className: 'ardent', level: 1, target: 'You or one ally', attackLine: null, hitLine: null, missLine: null, effectLine,
      triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Feature' } as never,
    { level, abilities: { str: 10, con: 14, dex: 10, int: 10, wis: 14, cha: 18 }, weaponDieExpr: '1d8' } as never);
  };
  const kinds = (level: number) => compile(level).def.effect.map(e => e.kind);

  it('at 5th level the mantle\'s +1 to defenses rides the surge (it had been dropped)', () => {
    const k = kinds(5);
    assert.ok(k.includes('defenseBonus') || k.includes('modifier'), JSON.stringify(compile(5).def.effect));
    assert.ok(k.includes('spendSurge') || k.includes('heal'), JSON.stringify(compile(5).def.effect));
  });

  it('at 26th level the surge (6d6) is still there beside the mantle (it had been replaced by the mantle)', () => {
    const def = compile(26).def;
    assert.ok(JSON.stringify(def.effect).includes('6d6'), JSON.stringify(def.effect));
    assert.ok(def.effect.some(e => e.kind === 'defenseBonus' || e.kind === 'modifier'), JSON.stringify(def.effect));
  });

  it('the parts are resolved on their own; with no level they are joined as printed', () => {
    const joined = withFeatureRiderLines(EFFECT, FIELDS, [{ name: 'Mantle of Clarity' }], undefined, 26)!;
    assert.ok(!/Level \d+:/.test(joined) && /6d6/.test(joined), joined);
    assert.ok(/\+1 bonus to all defenses/.test(joined), joined);
    assert.ok(/Level 26:/.test(withFeatureRiderLines(EFFECT, FIELDS, [{ name: 'Mantle of Clarity' }])!), 'no level: as printed');
    const rows = collectPowerTextAdditions([{ name: 'Elation Feat', rules: [{ tag: 'modify' as const, attrs: { type: 'Power', name: 'Ardent Surge', Field: POWER_TEXT_FIELD, value: 'The target gains a +1 bonus to attack rolls until the end of your next turn.' } }] }]);
    const added = withAddedPowerText(EFFECT, { name: 'Ardent Surge' }, rows, 6);
    assert.ok(added && !/Level \d+:/.test(added) && /2d6/.test(added) && /Elation Feat: The target gains a \+1 bonus to attack rolls/.test(added), String(added));
  });
});
