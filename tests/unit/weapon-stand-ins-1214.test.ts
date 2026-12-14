/**
 * 0.8.369 (zscinBIK — a user's rogue with Versatile Duelist, a broadsword in hand and a dagger carried: the rogue's
 * powers "flag an equipment error with the broadsword equipped and calculate attack and damage using the character's
 * dagger instead"). Since 0.8.362 (C1KXpVa5) a power whose Requirement names a weapon is worked out with a weapon that
 * meets it; nothing asked the character's features, so a weapon a feature lets stand in lost to a carried one.
 *
 *  1. The reader (utils/weaponStandIns.ts) reads every stand-in sentence of the Dec 14 census, and no look-alike.
 *  2. The requirement (utils/requiredWeapon.ts) takes the stand-ins: the held broadsword wins over the carried dagger
 *     for a rogue power, not for another class's power, not for a two-handed heavy blade.
 *  3. The table's / delve seat's quick math (usePowerUsage) works the rogue's card out with the broadsword.
 *  4. The delve seat (heroSetup): the card is legal with the broadsword in hand, and Sneak Attack rides it; without the
 *     feature (what the user's rogue got) the card is refused for want of a light blade.
 *
 * Run: node --import tsx --test tests/unit/weapon-stand-ins-1214.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { standInCoversPower, weaponStandInsFrom, weaponStandInsOf, type WeaponStandIn } from '../../packages/client/src/utils/weaponStandIns.ts';
import { featureIdsOfBuild } from '../../packages/client/src/utils/weaponStandInsLoad.ts';
import { meetsWeaponRequirement, pickRequiredWeapon, weaponRequirementOf } from '../../packages/client/src/utils/requiredWeapon.ts';
import { usePowerUsage, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';
import { addSneakAttackStandIns, buildHeroSetup, withWeaponStandIns, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';

type TriggerDefLike = { also?: Array<{ when: string; filter?: Record<string, unknown> & { weaponName?: string[] }; then?: unknown }> };

// The one sentence of each feature that says what stands in (two where the second carries the first's weapons).
const VERSATILE_DUELIST = 'If a rogue power requires you to wield a light blade, you can use that power with a one-handed heavy blade and can also deal your Sneak Attack damage while using a one-handed heavy blade with that power.';
const RUTHLESS_RUFFIAN = 'You are proficient with the club and the mace, and you can use those weapons with Sneak Attack or any rogue power or rogue paragon path power that normally requires a light blade.';

const read = (name: string, text: string) => weaponStandInsOf({ name, text });
const one = (name: string, text: string): Omit<WeaponStandIn, 'source'> => {
  const r = read(name, text);
  assert.deepEqual(r.unread, [], `${name}: unread ${JSON.stringify(r.unread)}`);
  assert.equal(r.standIns.length, 1, `${name}: ${JSON.stringify(r.standIns)}`);
  const { source, ...rest } = r.standIns[0];
  assert.equal(source, name);
  return rest;
};

describe('the reader: each census shape', () => {
  it('Versatile Duelist: a one-handed heavy blade for a rogue power\'s light blade; Sneak Attack with that power', () => {
    assert.deepEqual(one('Versatile Duelist', VERSATILE_DUELIST),
      { groups: ['heavy blade'], names: [], oneHanded: true, for: ['light blade'], powerClass: 'rogue', sneakAttack: 'powers' });
  });
  it('Ruthless Ruffian: "those weapons" are the club and the mace; rogue and rogue paragon path powers; Sneak Attack', () => {
    assert.deepEqual(one('Ruthless Ruffian', RUTHLESS_RUFFIAN),
      { groups: [], names: ['club', 'mace'], for: ['light blade'], powerClass: 'rogue', paragon: true, sneakAttack: 'any' });
  });
  it('Lethal Hammer Training, Treetop Sniper, Moonbow Stalker', () => {
    assert.deepEqual(one('Lethal Hammer Training', 'You can use a warhammer or a throwing hammer with Sneak Attack or any rogue power that normally requires a light blade.'),
      { groups: [], names: ['warhammer', 'throwing hammer'], for: ['light blade'], powerClass: 'rogue', sneakAttack: 'any' });
    assert.deepEqual(one('Treetop Sniper', 'You can use any bow with Sneak Attack or any rogue power that normally requires a crossbow.'),
      { groups: ['bow'], names: [], for: ['crossbow'], powerClass: 'rogue', sneakAttack: 'any' });
    assert.deepEqual(one('Moonbow Stalker', 'In addition, you can use a shortbow with Sneak Attack and with any rogue power that normally requires a crossbow.'),
      { groups: [], names: ['shortbow'], for: ['crossbow'], powerClass: 'rogue', sneakAttack: 'any' });
  });
  it('Longsword Finesse, Street Thug, Tunnel Stalker: and "one die fewer" makes Sneak Attack dealt with them', () => {
    assert.deepEqual(one('Longsword Finesse', 'You can wield a longsword to deal Sneak Attack damage and to use rogue powers that require a light blade (you still cannot throw the longsword). You reduce Sneak Attack damage by one die when using a longsword.'),
      { groups: [], names: ['longsword'], for: ['light blade'], powerClass: 'rogue', sneakAttack: 'any', sneakDiceLess: 1 });
    assert.deepEqual(one('Street Thug', 'You can wield a mace with any rogue power that requires a light blade. You reduce Sneak Attack damage by one die when wielding a mace.'),
      { groups: [], names: ['mace'], for: ['light blade'], powerClass: 'rogue', sneakAttack: 'any', sneakDiceLess: 1 });
    assert.deepEqual(one('Tunnel Stalker', 'You can use any rogue power that requires a light blade while wielding an axe, a hammer, or a pick with one hand. You reduce Sneak Attack damage by one die when wielding one of these other weapons.'),
      { groups: ['axe', 'hammer', 'pick'], names: [], oneHanded: true, for: ['light blade'], powerClass: 'rogue', sneakAttack: 'any', sneakDiceLess: 1 });
  });
  it('Blowgun Training, Garrote Training: ranged / melee attack powers "that can be used with" the group', () => {
    assert.deepEqual(one('Blowgun Training', 'If you are a rogue, you can use the blowgun with the Sneak Attack class feature and any rogue ranged attack power that can be used with a crossbow or sling.'),
      { groups: [], names: ['blowgun'], for: ['crossbow', 'sling'], powerClass: 'rogue', attackKinds: ['ranged'], sneakAttack: 'any' });
    assert.deepEqual(one('Garrote Training', 'If you are a rogue, you can use the garrote with the Sneak Attack class feature and any rogue melee attack power that can be used with a light blade.'),
      { groups: [], names: ['garrote'], for: ['light blade'], powerClass: 'rogue', attackKinds: ['melee'], sneakAttack: 'any' });
  });
  it('Sneaky Staff: Sneak Attack in one sentence, the powers (not ranged or area) in the next — one stand-in', () => {
    assert.deepEqual(one('Sneaky Staff', 'You can gain the benefits of Sneak Attack and your Weapon Finesse class feature when you make a weapon attack with a quarterstaff, and you gain proficiency in the quarterstaff. In addition, you can use a quarterstaff with rogue powers that require a light blade and are not ranged or area powers.'),
      { groups: [], names: ['quarterstaff'], for: ['light blade'], sneakAttack: 'any', powerClass: 'rogue', attackKinds: ['melee', 'close'] });
  });
  it('Piercing Palm: Sneak Attack only', () => {
    assert.deepEqual(one('Piercing Palm', 'You can deal your Sneak Attack damage with your monk unarmed strike.'),
      { groups: [], names: ['monk unarmed strike'], for: [], sneakAttack: 'any' });
  });
  it('look-alikes are neither read nor reported unread', () => {
    for (const [name, text] of [
      ['Sneak Attack', 'When you make an attack with a light blade, a hand crossbow, a shortbow, or a sling and hit an enemy granting combat advantage to you, that enemy takes extra damage based on your level (see the Sneak Attack table).'],
      ['Critical Ambush', 'If you score a critical hit with a weapon that you can Sneak Attack with, you can apply your Sneak Attack damage if you have it available.'],
      ['Bleeding Backstab', 'Whenever you deal Sneak Attack damage to a target with a rogue daily attack power, the target takes ongoing 5 damage (save ends).'],
      ['Shield Defense', 'When you hit with a power that requires a shield, you gain a +1 bonus to AC and Reflex until the end of your next turn or until you stop using the shield.'],
      ['Two-Blade Warrior', 'You can wield a one-handed weapon in your off hand as though it were an off-hand weapon.'],
    ] as const) assert.deepEqual(read(name, text), { standIns: [], unread: [] }, name);
  });
  it('a stand-in sentence the reader cannot read is reported, not dropped', () => {
    const r = read('Made-up Feat', 'You can use a frobnicator with Sneak Attack or any rogue power that normally requires a light blade.');
    assert.deepEqual(r.standIns, []);
    assert.equal(r.unread.length, 1);
  });
  it('a hybrid\'s copy of a feature is read once', () => {
    const r = weaponStandInsFrom([{ name: 'Ruthless Ruffian', text: RUTHLESS_RUFFIAN }, { name: 'Ruthless Ruffian (Hybrid)', text: RUTHLESS_RUFFIAN }]);
    assert.equal(r.standIns.length, 1);
  });
  it('the build\'s feats and chosen features are the ids read on the table', () => {
    assert.deepEqual(featureIdsOfBuild({
      selectedFeats: [{ id: 'x', internalId: 'ID_FMP_FEAT_2078', name: 'Versatile Duelist' }],
      resolvedChoices: { 'Rogue Tactics:ID_FMP_CLASS_6': 'ID_FMP_CLASS_FEATURE_1031', 'Skill:ID_FMP_CLASS_6': 'Stealth', 'Power:x': 'ID_FMP_POWER_1' },
    }), ['ID_FMP_FEAT_2078', 'ID_FMP_CLASS_FEATURE_1031']);
  });
});

// ── the requirement ───────────────────────────────────────────────────────────────────────────────────────────────────
const VD: WeaponStandIn[] = weaponStandInsOf({ name: 'Versatile Duelist', text: VERSATILE_DUELIST }).standIns;
const ROGUE_POWER = { className: 'ID_FMP_CLASS_6', display: 'Rogue Attack 1', attackType: 'Melee weapon' };
const FIGHTER_POWER = { className: 'ID_FMP_CLASS_3', display: 'Fighter Attack 1', attackType: 'Melee weapon' };
const BLADE = weaponRequirementOf('You must be wielding a light blade.')!;
const broadsword = { name: 'Broadsword', groups: ['heavy blade'], twoHanded: false };
const greatsword = { name: 'Greatsword', groups: ['heavy blade'], twoHanded: true };
const dagger = { name: 'Dagger', groups: ['light blade'], twoHanded: false };
const view = <T,>(w: T) => w as never;

describe('the requirement takes the stand-ins', () => {
  it('without them (what the user\'s rogue got): the carried dagger, and the broadsword fails', () => {
    assert.deepEqual(pickRequiredWeapon(BLADE, [broadsword], [dagger], view), { use: 'carried', weapon: dagger });
    assert.equal(meetsWeaponRequirement(BLADE, broadsword), false);
  });
  it('with Versatile Duelist: the broadsword in hand, through the feature', () => {
    const ctx = { standIns: VD, power: ROGUE_POWER };
    assert.deepEqual(pickRequiredWeapon(BLADE, [broadsword], [dagger], view, ctx), { use: 'held', weapon: broadsword, via: 'Versatile Duelist' });
    assert.equal(meetsWeaponRequirement(BLADE, broadsword, ctx), true);
    // A held light blade still qualifies on its own (no `via`).
    assert.deepEqual(pickRequiredWeapon(BLADE, [dagger], [], view, ctx), { use: 'held', weapon: dagger });
  });
  it('not for another class\'s power, not for a two-handed heavy blade; an unknown grip is not guessed', () => {
    assert.deepEqual(pickRequiredWeapon(BLADE, [broadsword], [dagger], view, { standIns: VD, power: FIGHTER_POWER }), { use: 'carried', weapon: dagger });
    assert.deepEqual(pickRequiredWeapon(BLADE, [greatsword], [dagger], view, { standIns: VD, power: ROGUE_POWER }), { use: 'carried', weapon: dagger });
    assert.deepEqual(pickRequiredWeapon(BLADE, [{ name: 'Broadsword', groups: ['heavy blade'], twoHanded: null }], [dagger], view, { standIns: VD, power: ROGUE_POWER }), { use: 'unknown' });
  });
  it('scope: a paragon path power for Ruthless Ruffian; melee only for Garrote Training', () => {
    const rr = weaponStandInsOf({ name: 'Ruthless Ruffian', text: RUTHLESS_RUFFIAN }).standIns[0];
    assert.equal(standInCoversPower(rr, { className: 'ID_FMP_PARAGON_PATH_36', display: 'Cat Burglar Attack 11' }), true);
    assert.equal(standInCoversPower(rr, { className: 'Rogue', attackType: 'Melee weapon' }), true);
    assert.equal(standInCoversPower(rr, { className: 'Fighter' }), false);
    const garrote = weaponStandInsOf({ name: 'Garrote Training', text: 'If you are a rogue, you can use the garrote with the Sneak Attack class feature and any rogue melee attack power that can be used with a light blade.' }).standIns[0];
    assert.equal(standInCoversPower(garrote, { display: 'Rogue Attack 1', attackType: 'Melee or Ranged weapon' }), true);
    assert.equal(standInCoversPower(garrote, { display: 'Rogue Attack 1', attackType: 'Ranged weapon' }), false);
  });
});

// ── the reported character at the table / delve seat (usePowerUsage) ─────────────────────────────────────────────────────
const SCORES = { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 10, Cha: 14 };
const RIPOSTE: Record<string, string> = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon',
  Class: 'ID_FMP_CLASS_6', Display: 'Rogue Attack 1', Target: 'One creature', Attack: 'Dexterity vs. AC',
  Hit: '1[W] + Dexterity modifier damage.', Requirement: 'You must be wielding a light blade.',
};
const FIGHTER_BLADE: Record<string, string> = { ...RIPOSTE, Class: 'ID_FMP_CLASS_3', Display: 'Fighter Attack 1' };
const BROADSWORD = { id: 'w-bs', name: 'Broadsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', weaponCategory: 'Military Melee' };
const DAGGER = { id: 'w-dg', name: 'Dagger', weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponCategory: 'Simple Melee' };
const DETAILS = { riposte: RIPOSTE, fighter: FIGHTER_BLADE };

function tableCards(standIns: readonly WeaponStandIn[]): Map<string, VttPower> {
  const build = ref({
    id: 'b1', name: 'Rogue', className: 'Rogue', classInternalId: 'ID_FMP_CLASS_6', version: 3, level: 1,
    selectedPowers: { 'atwill-1': { id: 'riposte', name: 'Riposte Strike' }, 'atwill-2': { id: 'fighter', name: 'Fighter Blade Power' } },
    selectedFeats: [], selectedEquipment: [BROADSWORD, DAGGER], trainedSkills: [],
  } as never);
  const details = ref(new Map(Object.entries(DETAILS).map(([id, f]) => [id, { fields: f }])) as never);
  const u = usePowerUsage(build, details, ref(SCORES as never), undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { weaponStandIns: () => standIns });
  return new Map(u.sheetPowers.value.map(p => [p.name, p]));
}

describe('the table / delve seat quick math', () => {
  it('without the feature (what the user\'s rogue got): worked out with the carried dagger', () => {
    const c = tableCards([]).get('Riposte Strike')!;
    assert.equal(c.requiredWeaponName, 'Dagger');
    assert.equal(c.requiredWeaponVia, undefined);
    // Dex +4, half level 0, dagger proficiency +3.
    assert.equal(c.computedAttackBonus, 7);
    assert.match(c.computedDamageExpression ?? '', /^1d4\+4$/);
  });
  it('with Versatile Duelist: worked out with the broadsword in hand, and the card says through what', () => {
    const c = tableCards(VD).get('Riposte Strike')!;
    assert.equal(c.requiredWeaponName, 'Broadsword');
    assert.equal(c.requiredWeaponVia, 'Versatile Duelist');
    assert.equal(c.requiredWeaponNote, undefined);
    // Dex +4, broadsword proficiency +2.
    assert.equal(c.computedAttackBonus, 6);
    assert.match(c.computedDamageExpression ?? '', /^1d10\+4$/);
  });
  it('a fighter power that requires a light blade is not a rogue power: still the dagger', () => {
    const c = tableCards(VD).get('Fighter Blade Power')!;
    assert.equal(c.requiredWeaponName, 'Dagger');
    assert.equal(c.requiredWeaponVia, undefined);
  });
});

// ── the delve seat ────────────────────────────────────────────────────────────────────────────────────────────────────
describe('the delve seat (heroSetup) and the engine', () => {
  const seat = { id: 'tok-rogue', characterId: 'char-r', ownerUid: 'u1', pos: { x: 3, y: 3, elev: 0 }, controller: 'host' as const };
  const stamp: HeroStamp = {
    maxHp: 30, surgesPerDay: 6, surgeValue: 7, speed: 6,
    abilities: SCORES, trainedSkills: [], initiative: 20, grantedPowers: [],
    defenses: { ac: 16, fortitude: 12, reflex: 16, will: 13 }, savingThrowBonus: 0, skillMods: {}, attackRiders: [],
    proficiencies: ['Weapon Proficiency (Simple Melee)', 'Weapon Proficiency (Dagger)', 'Weapon Proficiency (Broadsword)'],
  };
  const payload = {
    version: 3, level: 1, className: 'Rogue', classInternalId: 'ID_FMP_CLASS_6',
    selectedPowers: { 'atwill-1': { id: 'riposte', name: 'Riposte Strike', className: 'Rogue' } },
    selectedFeats: [], selectedEquipment: [BROADSWORD, DAGGER], trainedSkills: [],
  };
  const details = new Map([['riposte', { fields: RIPOSTE }]]);
  const SNEAK = 'When you make an attack with a light blade, a hand crossbow, a shortbow, or a sling and hit an enemy granting combat advantage to you, that enemy takes extra damage based on your level (see the Sneak Attack table). You can deal this extra damage only once per turn.';
  const FIRST_STRIKE = 'At the start of an encounter, you have combat advantage against any creatures that have not yet acted in that encounter.';
  const sources = (withFeat: boolean) => ({
    features: [
      { id: 'ID_FMP_CLASS_FEATURE_322', name: 'Sneak Attack', kind: 'classFeature' as const, text: SNEAK, hasBuilderRules: false },
      { id: 'ID_FS', name: 'First Strike', kind: 'classFeature' as const, text: FIRST_STRIKE, hasBuilderRules: false },
      ...(withFeat ? [{ id: 'ID_FMP_FEAT_2078', name: 'Versatile Duelist', kind: 'feat' as const, text: VERSATILE_DUELIST, hasBuilderRules: true }] : []),
    ],
    items: [
      { id: 'w-bs', name: 'Broadsword', slot: 'mainHand', fields: { Group: 'Heavy Blade', Damage: '1d10', 'Hands Required': 'One-Handed', 'Weapon Category': 'Military Melee', 'Proficiency Bonus': '2', Properties: 'Versatile' }, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false },
      { id: 'w-dg', name: 'Dagger', slot: null, fields: { Group: 'Light Blade', Damage: '1d4', 'Hands Required': 'One-Handed', 'Weapon Category': 'Simple Melee', 'Proficiency Bonus': '3', Properties: 'Light Thrown, Off-hand', Range: '5/10' }, enhancement: 0, level: null, category: 'weapon', hasBuilderRules: false },
    ],
  });
  const build = (withFeat: boolean) => buildHeroSetup({ name: 'Rogue', level: 1, className: 'Rogue', payload }, stamp, details as never, seat, sources(withFeat) as never);

  it('the seated card\'s requirement takes the broadsword; Sneak Attack has a head for it on that card', () => {
    const built = build(true);
    const rs = built.setup.powers.find(p => p.name === 'Riposte Strike')!;
    assert.ok(rs, built.setup.powers.map(p => p.name).join(', '));
    assert.match(JSON.stringify(rs.requires), /"weaponGroup".*"heavy blade"/, JSON.stringify(rs.requires));
    const sneak = (built.setup.passives?.triggers ?? built.setup.triggers ?? []).find((t: { feature?: string }) => t.feature === 'sneakAttack') as never as { also?: Array<{ filter?: { weaponName?: string[]; powerIds?: string[] } }> };
    assert.ok(sneak, 'a Sneak Attack trigger');
    const head = sneak.also?.find(h => h.filter?.weaponName?.includes('Broadsword'));
    assert.ok(head, JSON.stringify(sneak.also));
    assert.deepEqual(head!.filter!.powerIds, [rs.id], '"with that power": only the cards the feature opened');
    assert.ok(built.lines.some(l => l.source === 'Versatile Duelist' && l.verdict === 'automated'), JSON.stringify(built.lines.filter(l => /Versatile/.test(l.source))));
  });

  it('Sneak Attack heads: one die fewer (Street Thug), the one-handed weapons held (Tunnel Stalker), any attack (Ruthless Ruffian)', () => {
    const card = () => ({ when: 'hit', label: 'Sneak Attack', feature: 'sneakAttack',
      filter: { requiresCA: true, weaponOnly: true, weaponGroups: ['light blade', 'sling'], weaponName: ['hand crossbow', 'shortbow'], oncePerTurn: true },
      then: { extraDamage: { dice: '3d6' } } }) as never as TriggerDefLike;
    const thug = weaponStandInsOf({ name: 'Street Thug', text: 'You can wield a mace with any rogue power that requires a light blade. You reduce Sneak Attack damage by one die when wielding a mace.' }).standIns;
    const t1 = card();
    assert.deepEqual(addSneakAttackStandIns([t1 as never], thug, [], new Map()), ['Street Thug']);
    assert.deepEqual(t1.also, [{ when: 'hit', filter: { requiresCA: true, weaponOnly: true, oncePerTurn: true, weaponName: ['mace'] }, then: { extraDamage: { dice: '2d6' } } }]);
    const stalker = weaponStandInsOf({ name: 'Tunnel Stalker', text: 'You can use any rogue power that requires a light blade while wielding an axe, a hammer, or a pick with one hand. You reduce Sneak Attack damage by one die when wielding one of these other weapons.' }).standIns;
    const t2 = card();
    const warhammer = { name: 'Warhammer', groups: ['hammer'], twoHanded: false } as never;
    const maul = { name: 'Maul', groups: ['hammer'], twoHanded: true } as never;
    addSneakAttackStandIns([t2 as never], stalker, [warhammer, maul], new Map());
    assert.deepEqual(t2.also?.[0].filter?.weaponName, ['Warhammer']);
    const t3 = card();
    addSneakAttackStandIns([t3 as never], weaponStandInsOf({ name: 'Ruthless Ruffian', text: RUTHLESS_RUFFIAN }).standIns, [], new Map());
    assert.deepEqual(t3.also?.[0].filter, { requiresCA: true, weaponOnly: true, oncePerTurn: true, weaponName: ['club', 'mace'] });
    assert.equal(t3.also?.[0].then, undefined, 'the card\'s own dice');
  });

  it('withWeaponStandIns leaves a card alone when the hand holds no stand-in', () => {
    const p = { kind: 'self.wielding', what: 'lightBlade' } as const;
    assert.equal(withWeaponStandIns(p, VD, { className: 'rogue', attackType: 'melee' }, () => false).predicate, p);
    assert.equal(withWeaponStandIns(p, VD, { className: 'fighter', attackType: 'melee' }, () => true).predicate, p);
  });

  it('in the engine: legal with the broadsword in hand and Sneak Attack rides the hit; refused without the feature', async () => {
    const { encounter, monster, runner, evs } = await import('../../packages/shared/tests/combat/harness.ts');
    const swing = (withFeat: boolean, power = 'Riposte Strike') => {
      const built = build(withFeat);
      const rs = built.setup.powers.find(p => p.name.toLowerCase() === power.toLowerCase())!;
      assert.ok(rs, built.setup.powers.map(p => p.name).join(', '));
      const hero = { ...built.setup, pos: { x: 2, y: 2, elev: 0 } };
      const r = runner(encounter({ combatants: [hero, monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: -20, maxHp: 200 })] }));
      r.start();
      r.untilTurn(hero.id);
      r.d20(19);
      try {
        return { events: r.do({ type: 'Attack', actorId: hero.id, powerId: rs.id, targetIds: ['orc'] }), error: null as string | null };
      } catch (e) {
        return { events: [], error: (e as Error).message };
      }
    };
    const without = swing(false);
    assert.ok(without.error && /light blade/i.test(without.error), `refused for want of a light blade: ${without.error}`);
    const withFeat = swing(true);
    assert.equal(withFeat.error, null, withFeat.error ?? '');
    const sneak = evs(withFeat.events, 'TriggerFired').filter((t: { label?: string }) => t.label === 'Sneak Attack');
    assert.equal(sneak.length, 1, JSON.stringify(evs(withFeat.events, 'TriggerFired')));
    const hit = evs(withFeat.events, 'AttackResolved')[0];
    assert.equal(hit.ca, true, 'First Strike: the orc has not acted');
    // "… while using a one-handed heavy blade WITH THAT POWER": a basic attack with the broadsword deals no Sneak Attack.
    const basic = swing(true, 'Melee Basic Attack');
    assert.equal(basic.error, null, basic.error ?? '');
    assert.equal(evs(basic.events, 'AttackResolved')[0].ca, true);
    assert.equal(evs(basic.events, 'TriggerFired').filter((t: { label?: string }) => t.label === 'Sneak Attack').length, 0);
  });
});
