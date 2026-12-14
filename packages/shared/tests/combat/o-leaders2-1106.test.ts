/**
 * 0.8.353 — lane O-LEADERS2: the O-LEADERS by-hand / not-reached list (OWED-0.8.351-after.md).
 *
 * PRINTED TEXT (prod compendium, heroic4e.com/api/entries, read 2026-11-06)
 *   Holy Ardor (Avenger Attack 9, 720ebb80-f317-4b83-9f59-1373c301fb56) Effect: "The target takes ongoing 5 damage (save ends).
 *     Whenever the target takes this ongoing damage, you gain a power bonus to your next damage roll made before the end of
 *     your next turn against your oath of enmity target. The bonus equals your Wisdom modifier."
 *   Fey Command (feat, 46e076de-556c-4c81-93c5-4518bb6fac4e): "When an ally you can see spends an action point to make an
 *     attack, the ally can teleport 1 square before or after the attack."
 *   Cloak of Displacement (0bfda835-131e-457c-9096-831e330bc6c4) power: "… If the attack misses you, you can teleport 1 square."
 *   Epic Recovery (feat, ec1c3c4e-cdb1-4935-81ed-bc7aa272e18f): "You can use your second wind twice per encounter."
 *   Glorious Channeler (feat, 3811fbcf-8bf9-4d79-b73f-5aba03067f28): "Twice per encounter, you can use a Channel Divinity
 *     power, but not the same power twice."
 *   Manifest the Divine (class feature, 77b3b2b9-6e3c-448e-85f9-22b6f96bbf8a): "You can use each of your Channel Divinity powers
 *     once per encounter. In addition, you can select any Channel Divinity feat, even if you do not worship the required god."
 *   Artificer's Belt (2e49049f-2628-4c5f-8384-a42f3dc35f73): Power (Daily) Free Action "Trigger: You use your Healing Infusion
 *     class feature on an ally. Effect: The ally gains one additional use of a magic item daily power." Property: "You can use
 *     your Healing Infusion class feature twice in the same round."
 *   Renewing Action (ff8bf211-b79e-4fca-bfbc-12a3cf5ab643): "When you spend an action point to take an extra action, you also
 *     gain an extra use of your healing word power for this encounter."
 *   Righteous Action (c837da78-a018-45f1-bd2b-6ccdf0221198): "Whenever you spend an action point to make an extra attack and you
 *     hit with this attack, you gain an extra use of majestic word for the encounter. If your attack misses, one ally within 5
 *     squares of you who can see you regains hit points equal to your level + your Charisma modifier and can shift 1 square as
 *     a free action."
 *   Gambler's Word (feat, c678130e-91a3-4f43-b42a-49c1780f7ae1): "Once per encounter, when you score a critical hit, you gain an
 *     additional use of your healing word power during this encounter."
 *   Implacable Mettle (feat, be428f00-0f8c-4d5d-a440-2fb1cceefab6): "If the target of divine mettle fails the granted saving
 *     throw, you gain an additional use of Channel Divinity this encounter, and the target gains a +2 bonus to all defenses
 *     until the end of its next turn."
 *   Unveiled Action (2d86a729-3bbc-4a32-96df-ec0d0c744656): "When you spend an action point to take an extra action, you also
 *     gain an extra use of one of your Channel Divinity powers during this encounter."
 *   Spiritual Guidance (class feature, 37612ee2-7609-4667-9d7e-261debdc5469), Spare Infusion (feat, ed051b59-…): noted.
 *   Champion's Hauberk (fef2ca14-7c4c-4c57-8d2c-c324d6dada1d): "Power (Encounter): Free Action. You expend a use of your healing
 *     word power to use your Channel Divinity class feature an additional time during this encounter. You can't use the same
 *     Channel Divinity power twice in the same encounter."
 *   Crusader's Weapon (37710cfd-…) / Medic's Weapon (9d71dd72-…): "Power (Daily): Standard Action. Gain one additional use of
 *     Channel Divinity for this encounter."
 *   Rod of Divinity (338870b6-1e21-4612-82e2-0811516f07f0): "Power (Daily): Free. Trigger: hit with a divine attack power using
 *     this rod. Effect: You gain one extra use of your Channel Divinity class feature during this encounter."
 *   Symbol of Divinity (b22de4df-…), Star of Corellon (2fa50824-3192-4fc2-9992-21670385ccb1): "… Use this power when you hit with
 *     an attack using this holy symbol. Gain an additional use of your healing word power or your Channel Divinity class
 *     feature for this encounter." (Star)
 *   Untiring Virtue (feat, aba7c9cd-d41b-4d91-822e-41dc6403f979): "Whenever you reach a milestone, you gain one additional use
 *     of your ardent vow, lay on hands, or virtue's touch power for today."
 *   Lucky Start (feat, 7f766711-3224-4b55-ad61-51c6fa919faf), Sense Threat (racial trait, 3d094c15-adcf-4a4a-a6bd-a0b2bbf6a23c),
 *   Centered Intuition (feat, e342b9a1-856b-4383-a53b-a5685b218144), Improvise Ambush (5b737cb4-305a-472d-ab88-b39c88992e01),
 *   Helm of Able Defense (fdbafe11-5590-4bbc-92e6-91a3256a5a1b), Horn of Baldagyr (648139ee-a665-4295-954b-5e50ae9b8048),
 *   Staff of the Discerning Watcher (9abf9480-0603-4794-b86f-d47b1c9f30f4), Orb of Temporal Dissonance
 *   (2df1c316-fc92-466e-8dea-5dcfb297ff41) — quoted below.
 *   Fury's Advance (Avenger Attack 3, 3fffa07c-9e58-4624-a471-e28060d14969), Minor Action, Encounter: Hit "1[W] damage. You push
 *     the target 1 square, and it takes 3 damage for each of your allies adjacent to it after the push. …"
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders2-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import type { AbilityKey, Decision, Effect, PowerDef } from '../../src/combat/types.js';
import { encounter, evs, mba, monster, monsterAttack, pc, power, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 14, con: 14, dex: 12, int: 12, wis: 18, cha: 16 };
const feature = (name: string, text: string, kind = 'feat') => compileFeature({ id: name, name, kind, text, level: 15 } as never, { level: 15, abilities: AB, className: null } as never);
const item = (name: string, fields: Record<string, string>) => compileItem({ id: name, name, fields, enhancement: 2, level: 10 } as never, { level: 15, abilities: AB } as never);
const pcPower = (p: Partial<PcPowerInput> & { name: string }): PowerDef => compilePcPower({
  id: p.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard Action', attackType: 'Personal', rangeLine: 'Personal',
  keywords: [], className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, type: 'Utility', level: 10,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, ...p,
} as unknown as PcPowerInput, { level: 10, abilities: AB } as never).def;

const CD = 'channel divinity';
const cdCard = (name: string, extra: Partial<PowerDef> = {}): PowerDef => power({ name: `Channel Divinity: ${name}`, id: name.toLowerCase().replace(/\s+/g, '-'), action: 'minor', usage: { kind: 'encounter', uses: 1, pool: CD }, keywords: [CD], area: { kind: 'personal' } as never, targets: { count: 'self' } as never, effect: [], ...extra });
const healingWord = (uses = 2): PowerDef => power({ name: 'Healing Word', id: 'healing-word', action: 'minor', usage: { kind: 'encounter', uses }, area: { kind: 'personal' } as never, targets: { count: 'self' } as never, effect: [] });
const usesOf = (r: ReturnType<typeof runner>, who: string, id: string) => { const p = r.at(who).powers.find(x => x.def.id === id)!; return { left: p.usesLeft, expended: !!p.expended }; };

// ── Item 3: uses per encounter that stand ──────────────────────────────────────────────────────────────────────────────

describe('O-LEADERS2 — uses per encounter: Epic Recovery, Glorious Channeler, Manifest the Divine, Artificer\'s Belt', () => {
  it('compile: each reads (automated), the Manifest feat half is the builder\'s', () => {
    assert.deepEqual(feature('Epic Recovery', 'You can use your second wind twice per encounter.').features, ['secondWindTwice']);
    const gc = feature('Glorious Channeler', 'Twice per encounter, you can use a Channel Divinity power, but not the same power twice.');
    assert.equal(gc.verdict, 'automated');
    assert.deepEqual(gc.features, ['channelDivinityTwice', 'channelDivinityDistinct']);
    const md = feature('Manifest the Divine', 'You can use each of your Channel Divinity powers once per encounter. In addition, you can select any Channel Divinity feat, even if you do not worship the required god.', 'classFeature');
    assert.deepEqual(md.features, ['manifestTheDivine']);
    assert.ok(md.lines.some(l => l.verdict === 'noPlayEffect' && /select any Channel Divinity feat/.test(l.text)));
    assert.ok(!md.lines.some(l => l.verdict === 'noted'));
    const belt = item("Artificer's Belt", { Power: 'Power (Daily): Free Action. Trigger: You use your Healing Infusion class feature on an ally. Effect: The ally gains one additional use of a magic item daily power.', Property: 'You can use your Healing Infusion class feature twice in the same round.' });
    assert.equal(belt.verdict, 'automated', JSON.stringify(belt.lines));
    assert.deepEqual(belt.property?.features, ['healingInfusionTwicePerRound']);
    assert.deepEqual(belt.powers[0].def.trigger?.then.effects, [{ kind: 'extraUse', power: 'magic item daily', scope: 'day', who: 'triggering' }]);
  });

  it('Epic Recovery: second wind twice in an encounter, the third refused; without it the second is refused', () => {
    const play = (features: string[]) => {
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, hp: 5, features }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ] }));
      r.start();
      return r;
    };
    const r = play(['secondWindTwice']);
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').history.secondWindUsed, false);
    r.at('hero').actions.standard = 1;
    r.do({ type: 'SecondWind', actorId: 'hero' });
    assert.equal(r.at('hero').history.secondWindUsed, true);
    r.at('hero').actions.standard = 1;
    assert.equal(r.check({ type: 'SecondWind', actorId: 'hero' }).legal, false);
    const plain = play([]);
    plain.do({ type: 'SecondWind', actorId: 'hero' });
    plain.at('hero').actions.standard = 1;
    assert.equal(plain.check({ type: 'SecondWind', actorId: 'hero' }).legal, false);
  });

  const cleric = (features: string[], extra: PowerDef[] = []) => {
    const r = runner(encounter({ combatants: [
      pc('cleric', { className: 'cleric', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, features, powers: [cdCard('Divine Fortune'), cdCard('Turn Undead'), ...extra] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  };
  it('the plain pool: one Channel Divinity power per encounter (the second refused)', () => {
    const r = cleric([]);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' });
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'turn-undead' }).legal, false);
  });
  it('Glorious Channeler: two uses, never the same card twice', () => {
    const r = cleric(['channelDivinityTwice', 'channelDivinityDistinct']);
    assert.equal(r.at('cleric').usage.pools?.[CD], 2);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' });
    r.at('cleric').actions.minor = 1;
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' }).legal, false, 'the same card is shut');
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'turn-undead' });
    assert.equal(r.at('cleric').usage.pools?.[CD], 0);
  });
  it('Manifest the Divine: each Channel Divinity card its own use (no shared pool)', () => {
    const r = cleric(['manifestTheDivine']);
    assert.equal(r.at('cleric').usage.pools?.[CD], undefined);
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' });
    r.at('cleric').actions.minor = 1;
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'turn-undead' });
    r.at('cleric').actions.minor = 1;
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' }).legal, false);
  });
  it('Artificer\'s Belt property: the Healing Infusion pool\'s once-per-round is lifted', () => {
    const inf = (n: string) => power({ name: `Healing Infusion: ${n}`, id: n.toLowerCase(), action: 'minor', usage: { kind: 'encounter', uses: 2, pool: 'healingInfusion' }, oncePerRound: true, area: { kind: 'personal' } as never, targets: { count: 'self' } as never });
    const r = runner(encounter({ combatants: [
      pc('art', { className: 'artificer', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, features: ['healingInfusionTwicePerRound'], powers: [inf('Curative'), inf('Resistive')] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'art', powerId: 'curative' });
    r.at('art').actions.minor = 1;
    assert.equal(r.check({ type: 'UsePower', actorId: 'art', powerId: 'resistive' }).legal, true);
  });
});

// ── Item 4: event-driven extra uses ────────────────────────────────────────────────────────────────────────────────────

describe('O-LEADERS2 — "you gain an extra use of <power>" on the event the engine emits', () => {
  it('compile: the feature heads and their extra uses', () => {
    const ren = feature('Renewing Action', 'When you spend an action point to take an extra action, you also gain an extra use of your healing word power for this encounter.', 'classFeature');
    assert.deepEqual(ren.triggers.map(t => [t.when, t.filter?.apSpentOn ?? null, t.then.effects]), [['spendActionPoint', null, [{ kind: 'extraUse', power: 'healing word', scope: 'encounter', who: 'self' }]]]);
    const unv = feature('Unveiled Action', 'When you spend an action point to take an extra action, you also gain an extra use of one of your Channel Divinity powers during this encounter.', 'classFeature');
    assert.equal(unv.verdict, 'automated');
    assert.deepEqual((unv.triggers[0].then.effects![0] as { power: string }).power, CD);
    const gw = feature("Gambler's Word", 'Once per encounter, when you score a critical hit, you gain an additional use of your healing word power during this encounter.');
    assert.deepEqual([gw.triggers[0].when, gw.triggers[0].filter], ['crit', { oncePerEncounter: true }]);
    const im = feature('Implacable Mettle', 'If the target of divine mettle fails the granted saving throw, you gain an additional use of Channel Divinity this encounter, and the target gains a +2 bonus to all defenses until the end of its next turn.');
    assert.deepEqual(im.triggers[0].filter, { grantedSaveOf: ['divine mettle'] });
    const uv = feature('Untiring Virtue', "Whenever you reach a milestone, you gain one additional use of your ardent vow, lay on hands, or virtue's touch power for today.");
    assert.deepEqual(uv.features, ["milestoneUse:ardent vow|lay on hands|virtue's touch"]);
    for (const [n, t] of [['Spiritual Guidance', 'Instead of spending an action point to take an extra action, you can spend an action point to regain the use of an encounter power that has the radiant keyword, or you can gain an extra use of your Channel Divinity class feature.'],
      ['Spare Infusion', 'Once per day, you can expend your half-elf Dilettante power as a free action to use a Healing Infusion power one extra time during the encounter.']] as const) {
      assert.equal(feature(n, t).verdict, 'noted', n);
    }
  });

  it('Righteous Action: no longer "an enemy misses you" (WRONG before) — the action point\'s attack hits / misses every target', () => {
    const ra = feature('Righteous Action', 'Whenever you spend an action point to make an extra attack and you hit with this attack, you gain an extra use of majestic word for the encounter. If your attack misses, one ally within 5 squares of you who can see you regains hit points equal to your level + your Charisma modifier and can shift 1 square as a free action.', 'classFeature');
    assert.equal(ra.verdict, 'automated');
    assert.deepEqual(ra.triggers.map(t => [t.when, t.filter]), [['hit', { apAttack: true, oncePerAttack: true }], ['missedAll', { apAttack: true }]]);
    assert.ok(!ra.triggers.some(t => t.when === 'enemyMissesMe'));
  });

  it('items: Rod of Divinity\'s subjectless head, Star of Corellon\'s pick, Champion\'s Hauberk\'s price', () => {
    const rod = item('Rod of Divinity', { Power: 'Power (Daily): Free. Trigger: hit with a divine attack power using this rod. Effect: You gain one extra use of your Channel Divinity class feature during this encounter.' });
    assert.equal(rod.verdict, 'automated', JSON.stringify(rod.lines));
    assert.deepEqual(rod.powers[0].def.trigger?.filter, { keyword: ['divine'], weaponName: ['Rod of Divinity'] });
    const star = item('Star of Corellon', { Power: 'Power (Daily): Free Action. Use this power when you hit with an attack using this holy symbol. Gain an additional use of your healing word power or your Channel Divinity class feature for this encounter.' });
    const pick = star.powers[0].def.trigger!.then.effects![0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(pick.kind, 'choose');
    assert.deepEqual(pick.options!.map(o => (o.then[0] as { power: string }).power), ['healing word', CD]);
    const hb = item("Champion's Hauberk", { Power: "Power (Encounter): Free Action. You expend a use of your healing word power to use your Channel Divinity class feature an additional time during this encounter. You can't use the same Channel Divinity power twice in the same encounter." });
    assert.equal(hb.verdict, 'automated', JSON.stringify(hb.lines));
    assert.deepEqual(hb.powers[0].def.effect, [{ kind: 'extraUse', power: CD, scope: 'encounter', who: 'self', payWith: 'healing word', distinct: true }]);
    const cw = item("Crusader's Weapon", { Power: 'Power (Daily): Standard Action. Gain one additional use of Channel Divinity for this encounter.' });
    assert.deepEqual(cw.powers[0].def.effect, [{ kind: 'extraUse', power: CD, scope: 'encounter', who: 'self' }]);
  });

  it('Renewing Action in play: the action point gives Healing Word a third use', () => {
    const t = feature('Renewing Action', 'When you spend an action point to take an extra action, you also gain an extra use of your healing word power for this encounter.', 'classFeature').triggers;
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, triggers: t, powers: [healingWord(2)] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'SpendActionPoint', actorId: 'cleric' });
    assert.equal(usesOf(r, 'cleric', 'healing-word').left, 3);
  });

  it('Gambler\'s Word in play: a crit gives Healing Word back once; a second crit gives nothing', () => {
    const t = feature("Gambler's Word", 'Once per encounter, when you score a critical hit, you gain an additional use of your healing word power during this encounter.').triggers;
    const r = runner(encounter({ combatants: [
      pc('bard', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, triggers: t, powers: [mba(8, '1d8+3', { id: 'b-mba' }), healingWord(2)] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'b-mba', targetIds: ['orc'] });
    assert.equal(usesOf(r, 'bard', 'healing-word').left, 3);
    r.untilTurn('orc'); r.untilTurn('bard');
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'b-mba', targetIds: ['orc'] });
    assert.equal(usesOf(r, 'bard', 'healing-word').left, 3);
  });

  it('Righteous Action in play: the point\'s attack hits → Majestic Word +1; it misses → the ally beside regains level + Cha', () => {
    const t = feature('Righteous Action', 'Whenever you spend an action point to make an extra attack and you hit with this attack, you gain an extra use of majestic word for the encounter. If your attack misses, one ally within 5 squares of you who can see you regains hit points equal to your level + your Charisma modifier and can shift 1 square as a free action.', 'classFeature').triggers;
    const majestic = power({ name: 'Majestic Word', id: 'majestic-word', action: 'minor', usage: { kind: 'encounter', uses: 2 }, area: { kind: 'personal' } as never, targets: { count: 'self' } as never });
    const play = (d: number) => {
      const r = runner(encounter({ combatants: [
        pc('lord', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, triggers: t, powers: [mba(12, '1d8+3', { id: 'l-mba' }), majestic] }),
        pc('ally', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, hp: 5 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 20, fort: 20, ref: 20, will: 20 } }),
      ] }));
      r.start();
      r.do({ type: 'SpendActionPoint', actorId: 'lord' });
      r.d20(d);
      r.do({ type: 'Attack', actorId: 'lord', powerId: 'l-mba', targetIds: ['orc'] });
      return r;
    };
    const hit = play(18);
    assert.equal(usesOf(hit, 'lord', 'majestic-word').left, 3);
    assert.equal(hit.at('ally').hp, 5);
    const miss = play(2);
    assert.equal(usesOf(miss, 'lord', 'majestic-word').left, 2);
    assert.equal(miss.at('ally').hp, 5 + 15 + 3, 'level (the compile level, 15) + Charisma');
  });

  it('Champion\'s Hauberk in play: a Healing Word use pays for a second Channel Divinity — a different card', () => {
    const hb = item("Champion's Hauberk", { Power: "Power (Encounter): Free Action. You expend a use of your healing word power to use your Channel Divinity class feature an additional time during this encounter. You can't use the same Channel Divinity power twice in the same encounter." }).powers[0].def;
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [cdCard('Divine Fortune'), cdCard('Turn Undead'), healingWord(2), hb] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' });
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: hb.id });
    assert.equal(usesOf(r, 'cleric', 'healing-word').left, 1);
    assert.equal(r.at('cleric').usage.pools?.[CD], 1);
    r.at('cleric').actions.minor = 1;
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-fortune' }).legal, false, 'not the same power twice');
    assert.equal(r.check({ type: 'UsePower', actorId: 'cleric', powerId: 'turn-undead' }).legal, true);
  });

  it('Implacable Mettle in play: the ally fails the granted save → one more Channel Divinity and +2 to its defenses', () => {
    const t = feature('Implacable Mettle', 'If the target of divine mettle fails the granted saving throw, you gain an additional use of Channel Divinity this encounter, and the target gains a +2 bonus to all defenses until the end of its next turn.').triggers;
    const mettle = cdCard('Divine Mettle', { area: { kind: 'closeBurst', size: 10 } as never, targets: { count: 'one', filter: 'creature' } as never, effect: [{ kind: 'save', bonus: 3, who: 'target' } as Effect] });
    const r = runner(encounter({ combatants: [
      pc('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, triggers: t, powers: [mettle] }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, defenses: { ac: 18, fort: 16, ref: 14, will: 14 } }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } as never });
    r.d20(2);
    const ev = r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'divine-mettle', targetIds: ['ally'] });
    assert.ok(evs(ev, 'TriggerFired').some(x => x.label === 'Implacable Mettle'), JSON.stringify(evs(ev, 'Note').map(n => n.text)));
    assert.equal(r.at('cleric').usage.pools?.[CD], 1);
  });

  it('Untiring Virtue in play: a milestone gives Lay on Hands one more use today', () => {
    const loh = power({ name: 'Lay on Hands', id: 'loh', action: 'minor', usage: { kind: 'daily', uses: 2 }, area: { kind: 'personal' } as never, targets: { count: 'self' } as never });
    const r = runner(encounter({ combatants: [
      pc('pal', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, features: ["milestoneUse:ardent vow|lay on hands|virtue's touch"], powers: [loh] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    assert.equal(usesOf(r, 'pal', 'loh').left, 2);
    r.do({ type: 'Milestone', actorId: 'host' } as never);
    assert.equal(usesOf(r, 'pal', 'loh').left, 3);
  });
});

// ── Item 1: Holy Ardor's rider ──────────────────────────────────────────────────────────────────────────────────────────

describe('O-LEADERS2 — Holy Ardor (Avenger Attack 9): the ongoing damage grants the next damage roll a power bonus', () => {
  const ardor = () => pcPower({ name: 'Holy Ardor', usage: 'Daily', actionType: 'Standard Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Divine', 'Weapon'], className: 'Avenger', target: 'One creature', attackLine: 'Wisdom vs. AC', hitLine: '2[W] + Wisdom modifier damage.', effectLine: 'The target takes ongoing 5 damage (save ends). Whenever the target takes this ongoing damage, you gain a power bonus to your next damage roll made before the end of your next turn against your oath of enmity target. The bonus equals your Wisdom modifier.', type: 'Attack', level: 9, computedAttackBonus: 12, computedDamageExpression: '2d10+4', targetDefense: 'AC' });
  it('compiles: the grant (held for the encounter, the target\'s ongoing tick) and nothing noted', () => {
    const def = ardor();
    assert.deepEqual(def.notAutomated ?? [], []);
    const g = def.effect.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.deepEqual(g.trigger.filter, { onlySubject: 'target', ongoingOnly: true });
    assert.deepEqual((g.trigger.then.effects![0] as Extract<Effect, { kind: 'modifier' }>).modifier, { source: 'Holy Ardor', applies: 'damage', type: 'power', value: 4, predicate: { kind: 'target.designated', which: 'oath' } });
  });
  it('in play: the orc takes its ongoing 5 → the avenger\'s next damage against its oath target is +4, once', () => {
    const def = ardor();
    const r = runner(encounter({ combatants: [
      pc('avenger', { className: 'avenger', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 9, abilities: AB, powers: [def, mba(12, '1d8+4', { id: 'a-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.at('orc').designations.oathOf = 'avenger';
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'avenger', powerId: def.id, targetIds: ['orc'] });
    const tick = r.untilTurn('orc');
    void tick;
    const ticked = r.log.filter(e => e.body.type === 'TriggerFired' && (e.body as { label?: string }).label === 'Holy Ardor (the ongoing damage)');
    assert.equal(ticked.length, 1, JSON.stringify(r.log.filter(e => e.body.type === 'Note').map(e => (e.body as { text: string }).text).slice(-12)));
    r.d20(1); // the orc's save fails, its attack misses
    r.untilTurn('avenger');
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'avenger', powerId: 'a-mba', targetIds: ['orc'] });
    const roll = evs(ev, 'RollMade').find(x => x.kind === 'damageBonus');
    assert.ok(roll?.breakdown.some(b => b.value === 4 && /Holy Ardor/.test(b.label)), JSON.stringify(evs(ev, 'RollMade')));
    assert.ok(!r.at('avenger').conditions.some(c => c.kind === 'modifier' && /Holy Ardor/.test(c.sourceLabel ?? '')), 'spent by that roll');
  });
});

// ── Item 2: the seat's square ───────────────────────────────────────────────────────────────────────────────────────────

describe("O-LEADERS2 — the teleport after a reroll and Fey Command's: the seat picks the square", () => {
  type MoveD = Extract<Decision, { kind: 'moveDestination' }>;
  const moveWindow = (r: ReturnType<typeof runner>) => r.state.pendingDecisions.find((d): d is MoveD => d.kind === 'moveDestination');
  it('Cloak of Displacement: the reroll misses → after the swing, the hero\'s seat is offered the 1-square teleport (own square lit)', () => {
    const cloak = item('Cloak of Displacement +2', { 'Utility Power (Daily * Teleportation)': 'Immediate Interrupt.\rTrigger: You are hit by a melee or a ranged attack.\rEffect: The triggering attacker must reroll the attack roll and use the second result. If the attack misses you, you can teleport 1 square.' });
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, powers: [monsterAttack('Axe', 10, 'ac', '1d8+3', { basic: 'melee', id: 'axe' })] }),
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, controller: 'player:p1', defenses: { ac: 20, fort: 20, ref: 20, will: 20 }, powers: [cloak.powers[0].def] }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.d20(15, 2);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'axe', targetIds: ['hero'] });
    const hitWin = r.state.pendingDecisions.find(d => d.kind === 'attackHit');
    assert.ok(hitWin, JSON.stringify(r.state.pendingDecisions.map(d => d.kind)));
    r.do({ type: 'Interrupt', actorId: 'hero', decisionId: hitWin!.id, powerId: cloak.powers[0].def.id });
    const m = moveWindow(r);
    assert.ok(m, `the teleport window: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
    assert.equal(m!.forId, 'hero');
    assert.ok(m!.candidates.some(c => c.x === 5 && c.y === 5), 'stay put is lit');
    r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: m!.id, cell: { x: 4, y: 4 } });
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 4, y: 4 });
  });
  it('Fey Command: the fighter\'s seat is offered the teleport at the head of its action-point attack', () => {
    const fey = feature('Fey Command', 'When an ally you can see spends an action point to make an attack, the ally can teleport 1 square before or after the attack.');
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, level: 11, controller: 'player:p1', powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('lord', { className: 'warlord', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 11, abilities: AB, triggers: fey.triggers }),
      pc('cleric', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 5, level: 11 }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    const m = moveWindow(r);
    assert.ok(m, `the teleport window: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
    assert.equal(m!.forId, 'fighter');
    assert.ok(m!.candidates.some(c => c.x === 6 && c.y === 6), 'stay put is lit');
    const ev = r.do({ type: 'ChooseMoveDestination', actorId: 'fighter', decisionId: m!.id, cell: { x: 6, y: 5 } });
    assert.deepEqual({ x: r.at('fighter').pos.x, y: r.at('fighter').pos.y }, { x: 6, y: 5 });
    assert.equal(evs(ev, 'AttackResolved').length, 1, 'the attack goes on after the pick');
  });
});

// ── Item 5: initiative ──────────────────────────────────────────────────────────────────────────────────────────────────

describe('O-LEADERS2 — initiative: Lucky Start, Sense Threat, Improvise Ambush, Horn, Helm, the Watcher, the late window', () => {
  it('Lucky Start: the highest initiative → the first attack roll is rolled twice (the higher kept), the second is not', () => {
    const t = feature('Lucky Start', "If your initiative is the highest of any combatant's at the start of an encounter, when you make your first attack roll of the encounter you can roll twice and use either result.").triggers;
    const r = runner(encounter({ combatants: [
      pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, triggers: t, powers: [mba(6, '1d8+3', { id: 'r-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 300, defenses: { ac: 20, fort: 20, ref: 20, will: 20 } }),
    ] }));
    r.start();
    r.d20(3, 18);
    const ev = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'r-mba', targetIds: ['orc'] });
    assert.equal(evs(ev, 'AttackResolved')[0].natural, 18);
    r.untilTurn('orc'); r.untilTurn('rogue');
    r.d20(3, 18);
    const ev2 = r.do({ type: 'Attack', actorId: 'rogue', powerId: 'r-mba', targetIds: ['orc'] });
    assert.equal(evs(ev2, 'AttackResolved')[0].natural, 3);
  });
  it('Lucky Start: not the highest → nothing', () => {
    const t = feature('Lucky Start', "If your initiative is the highest of any combatant's at the start of an encounter, when you make your first attack roll of the encounter you can roll twice and use either result.").triggers;
    const r = runner(encounter({ combatants: [
      pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, triggers: t, powers: [mba(6, '1d8+3', { id: 'r-mba' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, maxHp: 300 }),
    ] }));
    r.start();
    assert.equal(r.at('rogue').conditions.some(c => /Lucky Start/.test(c.sourceLabel ?? '')), false);
  });
  it('Sense Threat: the Perception check beats the initiative → used; the ally behind gains +2', () => {
    const st = feature('Sense Threat', 'When you roll initiative, you can make a Perception check and use its result for your initiative check. When you do so, allies within 10 squares of you who have a lower initiative than yours gain a +2 racial bonus to their initiative. This benefit replaces elven accuracy.', 'racialTrait');
    assert.ok(!st.lines.some(l => l.verdict === 'noted'), JSON.stringify(st.lines));
    const r = runner(encounter({ combatants: [
      pc('elf', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, perception: 9, features: st.features }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ], options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } } }));
    r.d20(5, 6, 7, 15);
    r.start();
    assert.equal(r.state.initiative.elf, 24);
    assert.equal(r.state.initiative.ally, 6 + 1 + 2);
    assert.equal(r.state.order[0], 'elf');
  });
  it('Centered Intuition: the same number on both initiative dice adds +5; different numbers do not', () => {
    const ci = feature('Centered Intuition', 'When you roll initiative, you can roll twice and use either result. If you roll the same number both times, you gain a +5 bonus to your initiative check.');
    assert.equal(ci.verdict, 'automated', JSON.stringify(ci.lines));
    const roll = (a: number, b: number) => {
      const r = runner(encounter({ combatants: [
        pc('monk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 4, triggers: ci.triggers, features: ci.features }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ], options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } } }));
      r.d20(a, b, 10);
      r.start();
      return r.state.initiative.monk;
    };
    assert.equal(roll(7, 7), 7 + 4 + 5);
    assert.equal(roll(7, 12), 12 + 4);
  });
  it('Improvise Ambush: "You and each of your allies" — the ally gets the +5 too', () => {
    const def = pcPower({ name: 'Improvise Ambush', usage: 'Daily', actionType: 'Free Action', keywords: ['Martial'], triggerLine: 'You roll initiative at the start of an encounter and are not surprised.', effectLine: 'You and each of your allies gain a +5 power bonus to initiative checks for this encounter.' } as never);
    assert.deepEqual(def.trigger?.then.effects?.map(e => (e as { who?: string }).who), ['self', 'eachAlly']);
    const r = runner(encounter({ combatants: [
      pc('outlaw', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, powers: [def] }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    r.start();
    assert.equal(r.state.initiative.ally, 16);
    assert.deepEqual(r.state.order, ['outlaw', 'ally', 'orc']);
  });
  it('Horn of Baldagyr: the +2 to attack lasts until the end of each one\'s next turn (it lasted the encounter)', () => {
    const horn = item('Horn of Baldagyr', { Power: 'Power (Daily): No Action. Trigger: You roll initiative at the beginning of an encounter. Effect: You and each ally within 10 squares of you gain a +5 item bonus to initiative checks and a +2 power bonus to attack rolls on his or her first turn during the encounter.' });
    assert.equal(horn.verdict, 'automated', JSON.stringify(horn.lines));
    const effs = horn.powers[0].def.trigger!.then.effects!;
    assert.ok(effs.some(e => e.kind === 'attackBonus' && e.duration === 'eotnt'), JSON.stringify(effs));
  });
  it('Staff of the Discerning Watcher: take 10 — the low die becomes 10, a high one stays', () => {
    const staff = item('Staff of the Discerning Watcher', { Power: 'Power (Daily): Free Action. Trigger: You roll initiative. Effect: You and each ally within 5 squares of you can take 10 on the initiative check.' });
    assert.equal(staff.verdict, 'automated', JSON.stringify(staff.lines));
    const def = { ...staff.powers[0].def, trigger: { ...staff.powers[0].def.trigger!, auto: true } };
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 2, powers: [def] }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ], options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true } } }));
    r.d20(3, 17, 9);
    r.start();
    assert.equal(r.state.initiative.wiz, 12);
    assert.equal(r.state.initiative.ally, 18);
  });
  it('Orb of Temporal Dissonance: the burst carries to the allies\' reroll (it was by hand)', () => {
    const orb = item('Orb of Temporal Dissonance', { Power: 'Power (Daily): No Action, Close burst 10. Trigger: You roll initiative. Effect: You and each ally in the burst can reroll initiative and choose either result.' });
    assert.equal(orb.verdict, 'automated', JSON.stringify(orb.lines));
  });
  it('Helm of Able Defense: damage before the end of the first turn does not end the +2; damage after it does', () => {
    const helm = item('Helm of Able Defense', { Property: 'You gain a +1 item bonus to Will. At the start of each encounter, you gain a +2 bonus to all defenses until you take damage for the first time after the end of your first turn (not including a surprise round).' });
    assert.equal(helm.verdict, 'automated', JSON.stringify(helm.lines));
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, powers: [monsterAttack('Axe', 30, 'ac', '1d4', { basic: 'melee', id: 'axe' })] }),
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, hp: 200, triggers: helm.property!.triggers }),
    ] }));
    r.start();
    const bonus = () => r.at('hero').conditions.some(c => c.sourceLabel === 'Helm of Able Defense' || /Helm of Able Defense/.test(c.sourceLabel ?? ''));
    assert.ok(bonus(), 'the +2 lands as the fight begins');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'axe', targetIds: ['hero'] });
    assert.ok(bonus(), 'damage before the hero\'s first turn: kept');
    r.untilTurn('hero'); r.untilTurn('orc');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'axe', targetIds: ['hero'] });
    assert.ok(!bonus(), 'damage after the end of the first turn: ended');
  });
  it('a seat answering the initiative roll after the first turn began: the order moves (log says so)', () => {
    const def = pcPower({ name: 'Improvise Ambush', usage: 'Daily', actionType: 'Free Action', keywords: ['Martial'], triggerLine: 'You roll initiative at the start of an encounter and are not surprised.', effectLine: 'You and each of your allies gain a +5 power bonus to initiative checks for this encounter.' } as never);
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 6 }),
      monster('goblin', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 4 }),
      pc('outlaw', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 3, controller: 'player:p1', powers: [def] }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 2, controller: 'player:p1' }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    assert.deepEqual(r.state.order, ['orc', 'goblin', 'outlaw', 'ally']);
    const win = r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'outlaw');
    assert.ok(win, JSON.stringify(r.state.pendingDecisions.map(d => [d.kind, d.forId])));
    assert.equal(r.turn(), 'orc');
    const ev = r.do({ type: 'React', actorId: 'outlaw', decisionId: win!.id, powerId: def.id });
    assert.equal(r.state.initiative.outlaw, 18);
    assert.equal(r.state.initiative.ally, 17);
    assert.deepEqual(r.state.order, ['orc', 'outlaw', 'ally', 'goblin'], 'the two heroes act before the goblin this round');
    assert.ok(evs(ev, 'Note').some(n => /answered after the first turn began/.test(n.text)));
    // From the next round the whole order follows the results: the heroes before the orc.
    r.untilTurn('goblin'); r.endTurn();
    assert.deepEqual(r.state.order, ['outlaw', 'ally', 'orc', 'goblin']);
  });
});

// ── Item 6: Fury's Advance on main ─────────────────────────────────────────────────────────────────────────────────────

describe("O-LEADERS2 — Fury's Advance stays right on main: a minor action, 3 per adjacent ally after the push", () => {
  const FURY_HIT = '1[W] damage. You push the target 1 square, and it takes 3 damage for each of your allies adjacent to it after the push. You then shift 1 square to a square adjacent to the target.';
  const fury = () => pcPower({ name: "Fury's Advance", usage: 'Encounter', actionType: 'Minor Action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Divine', 'Weapon'], className: 'Avenger', target: 'One creature', attackLine: 'Wisdom vs. AC', hitLine: FURY_HIT, type: 'Attack', level: 3, computedAttackBonus: 9, targetDefense: 'AC' });
  const play = (allies: Array<{ x: number; y: number }>, ap = false) => {
    const def = fury();
    const r = runner(encounter({ combatants: [
      pc('avenger', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 3, abilities: AB, powers: [def, mba(9, '1d10+4', { id: 'av-mba' })] }),
      ...allies.map((p, i) => pc(`ally${i}`, { pos: { ...p, elev: 0 }, initiativeBonus: 10 - i })),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    if (ap) { r.d20(15); r.do({ type: 'Attack', actorId: 'avenger', powerId: 'av-mba', targetIds: ['orc'] }); r.do({ type: 'SpendActionPoint', actorId: 'avenger' }); }
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'avenger', powerId: def.id, targetIds: ['orc'] });
    return { r, def, dmg: evs(ev, 'DamageApplied').filter(d => d.targetId === 'orc').map(d => d.amount) };
  };
  it('compiles as a minor action with the per-ally count, nothing noted', () => {
    const def = fury();
    assert.equal(def.action, 'minor');
    assert.deepEqual(def.hit.filter(e => e.kind === 'damage' && e.damage.per).map(e => (e as Extract<Effect, { kind: 'damage' }>).damage.per), [{ of: 'allyAdjacentToTarget' }]);
  });
  it('no ally: only the 1[W] lands; two allies beside the pushed orc: 6 more; the standard action is still there', () => {
    const none = play([]);
    assert.equal(none.dmg.filter(n => n > 0).length, 1, none.dmg.join(','));
    assert.equal(none.r.at('avenger').actions.standard, 1, 'a minor action, the standard action unspent');
    const two = play([{ x: 8, y: 5 }, { x: 8, y: 6 }, { x: 5, y: 4 }]);
    assert.ok(two.dmg.includes(6), two.dmg.join(','));
  });
  it('after an action point spent on a basic attack, it is still made as a minor action (the point\'s standard is left)', () => {
    const { r, dmg } = play([{ x: 8, y: 5 }], true);
    assert.ok(dmg.includes(3), dmg.join(','));
    assert.equal(r.at('avenger').actions.standard, 1);
  });
});
