/**
 * 0.8.353 (lane O-ITEMS2) — light and vision (plan decision 11), and the item lines 0.8.351 (O-ITEMS) left by hand:
 * Psychokinetic Weapon's thrown-anyway basic attack, Twinned Spell's second use aimed by the seat, Gloves of Ice's "your
 * cold attacks" as the Cold keyword, Skald's Armor's re-aimed attack still needing reach (confirmed), Ghost Dance Weapon's
 * total-concealment property, Nimble Shoes' skill swap, Nightmare's Keen Senses' free search, the Diadem's telepathy,
 * Staff of Scourging Revelation's critical line. Card text as production prints it (https://heroic4e.com/api/entries/<id>,
 * read 2026-11-06); the internal ids are beside each fixture.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-items2-1106.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { concealmentOfLight, lightConcealment, lightLayerOf, visionFromText, visionOf, zoneLightOf } from '../../src/combat/lightVision1106.js';
import { variableResistanceTrait1106 } from '../../src/combat/readers/monster-traits-1106.js';
import { itemDailyAllowance } from '../../src/rules/itemDailyBudget.js';
import type { PowerDef, WeaponInfo, Zone } from '../../src/combat/types.js';
import { arena, encounter, evs, key, longsword, mba, monster, pc, power, runner } from './harness.js';

const shot = (id = 'pw-shot', extra: Partial<PowerDef> = {}): PowerDef => power({
  id, name: 'Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }], ...extra,
});
const termsOf = (events: ReturnType<ReturnType<typeof runner>['do']>): string[] => (evs(events, 'AttackResolved')[0]?.terms ?? []).map(t => t.label);

// ── 1. The sight layer ─────────────────────────────────────────────────────────────────────────────────────────────

test('light layer: the map\'s dim and dark squares, then zones — dim, then bright (lights them), then darkness (wins); a zone\'s maker exempt where it says so', () => {
  const layer = lightLayerOf({ dimLight: ['1,1', '2,2'], darkness: ['3,3', '4,4'] }, [
    { cells: ['5,5', '1,1'], ownerId: 'a', effects: { light: 'dim' } },
    { cells: ['2,2', '3,3'], ownerId: 'b', effects: { light: 'bright' } },
    { cells: ['3,3', '6,6'], ownerId: 'c', effects: { light: 'dark', exceptOwner: true } },
  ]);
  assert.deepEqual(Object.fromEntries([...layer.levels].sort()), { '1,1': 'dim', '3,3': 'dark', '4,4': 'dark', '5,5': 'dim', '6,6': 'dark' });
  assert.deepEqual([...(layer.exempt.get('6,6') ?? [])], ['c']);
});

test('RC p.220-221: dim light conceals from normal vision only; darkness totally from all but darkvision', () => {
  assert.equal(concealmentOfLight('dim', 'normal'), 'partial');
  assert.equal(concealmentOfLight('dim', 'lowLight'), 'none');
  assert.equal(concealmentOfLight('dim', 'darkvision'), 'none');
  assert.equal(concealmentOfLight('dark', 'normal'), 'total');
  assert.equal(concealmentOfLight('dark', 'lowLight'), 'total');
  assert.equal(concealmentOfLight('dark', 'darkvision'), 'none');
  assert.equal(concealmentOfLight('bright', 'normal'), 'none');
});

test('zone clauses with their own light (prod text): Hunger of Hadar, Invoke the Absolute Dark, Twilight Torch, Brilliant Censure, Dispel the Darkness; a creature that sheds light is not a zone\'s', () => {
  // ID_FMP_POWER_62 Hunger of Hadar, Invoke the Absolute Dark, ID_FMP_POWER_14017 Twilight Torch, Brilliant Censure,
  // ID_FMP_POWER_16479 Dispel the Darkness ("The aura is brightly lit"), Light (the cantrip sheds light: not a zone's).
  assert.equal(zoneLightOf('The burst creates a zone of darkness until the end of your next turn, blocking line of sight'), 'dark');
  assert.equal(zoneLightOf('The burst creates a zone of darkness that lasts until the end of your next turn'), 'dark');
  assert.equal(zoneLightOf('The burst creates a zone of dim light that lasts until the end of your next turn or until you use this power again'), 'dim');
  assert.equal(zoneLightOf('The burst creates a zone of bright light that lasts until the end of the encounter'), 'bright');
  assert.equal(zoneLightOf('Squares in the zone are brightly lit'), 'bright');
  // An aura's light is not read: auras are not in the terrain the light layer is built from (it stays noted, honestly).
  assert.equal(zoneLightOf('The aura is brightly lit'), null);
  assert.equal(zoneLightOf('The target sheds bright light until the end of the encounter or until you use this power again'), null);
  assert.equal(zoneLightOf('The zone is heavily obscured'), null);
  const z = parseZoneText('The burst creates a zone of darkness until the end of your next turn, blocking line of sight. Each enemy that starts its turn in the zone takes 2d10 cold damage.');
  assert.equal(z.effects.light, 'dark');
  assert.equal(z.effects.blocksSight, true);
  assert.ok(!z.notAutomated.some(n => /darkness/i.test(n)), z.notAutomated.join(' | '));
});

test('vision from the stat block and the race: "Perception +11; Darkvision" (Drow Warrior), "low-light vision", Dwarf "Low-light"', () => {
  assert.equal(visionFromText(['darkvision']), 'darkvision');
  assert.equal(visionFromText('Perception +11; Darkvision'), 'darkvision');
  assert.equal(visionFromText(['low-light vision']), 'lowLight');
  assert.equal(visionFromText('Low-light'), 'lowLight');
  assert.equal(visionFromText('Normal'), null);
  const m = compileMonster({ name: 'Drow Warrior', level: 11, role: 'lurker', size: 'medium', hp: 83, ac: 24, fortitude: 20, reflex: 22, will: 19, speed: 6,
    initiative: 13, perception: 11, senses: ['darkvision'], powers: [], traits: [] } as never);
  assert.equal(m.passives.vision, 'darkvision');
});

function darkRun(opts: { bf?: Parameters<typeof arena>[2]; archerVision?: 'lowLight' | 'darkvision'; orcAt?: { x: number; y: number } } = {}) {
  const r = runner(encounter({ battlefield: arena(14, 10, opts.bf ?? {}), combatants: [
    pc('archer', { pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 30, powers: [shot()], ...(opts.archerVision ? { vision: opts.archerVision } : {}) }),
    monster('orc', { pos: { x: (opts.orcAt ?? { x: 7, y: 5 }).x, y: (opts.orcAt ?? { x: 7, y: 5 }).y, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
  ] }));
  r.start();
  return r;
}

test('in play: an orc in a square of darkness — total concealment (−5) against a hero with normal or low-light vision, none against darkvision', () => {
  for (const vision of [undefined, 'lowLight'] as const) {
    const r = darkRun({ bf: { darkness: [key(7, 5)] }, ...(vision ? { archerVision: vision } : {}) });
    r.d20(10);
    const terms = termsOf(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] }));
    assert.ok(terms.includes('total concealment'), `${vision ?? 'normal'}: ${terms.join(', ')}`);
  }
  const r = darkRun({ bf: { darkness: [key(7, 5)] }, archerVision: 'darkvision' });
  r.d20(10);
  const terms = termsOf(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] }));
  assert.ok(!terms.some(t => /concealment/.test(t)), terms.join(', '));
});

test('in play: an orc in dim light — concealment (−2) against normal vision, none against low-light vision', () => {
  const r = darkRun({ bf: { dimLight: [key(7, 5)] } });
  r.d20(10);
  assert.ok(termsOf(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] })).includes('concealment'));
  const r2 = darkRun({ bf: { dimLight: [key(7, 5)] }, archerVision: 'lowLight' });
  r2.d20(10);
  assert.ok(!termsOf(r2.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] })).some(t => /concealment/.test(t)));
});

test('in play: a hero standing in darkness attacks an orc without darkvision — the orc cannot see it (combat advantage); one with darkvision can', () => {
  for (const orcVision of [undefined, 'darkvision'] as const) {
    const r = runner(encounter({ battlefield: arena(14, 10, { darkness: [key(1, 5)] }), combatants: [
      pc('archer', { pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 30, powers: [shot()] }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, ...(orcVision ? { passives: { vision: orcVision } } : {}) } as never),
    ] }));
    r.start();
    r.d20(10);
    const ev = evs(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] }), 'AttackResolved')[0];
    const ca = (ev.terms ?? []).some(t => /combat advantage/i.test(t.label));
    assert.equal(ca, !orcVision, `${orcVision ?? 'normal'}: ${(ev.terms ?? []).map(t => t.label).join(', ')}`);
  }
});

test('a zone of darkness from a power: the orc inside is totally concealed from the normal-sighted archer (the zone, not the map)', () => {
  const r = darkRun();
  r.state.zones.push({ id: 'z1', label: 'Invoke the Absolute Dark', ownerId: 'orc', cells: [key(7, 5), key(8, 5)], effects: { light: 'dark' } as Zone['effects'],
    duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true });
  const t = buildTerrain(r.state.battlefield, r.state.zones);
  assert.equal(lightConcealment(t.light, r.at('archer'), r.at('orc')), 'total');
  r.d20(10);
  assert.ok(termsOf(r.do({ type: 'UsePower', actorId: 'archer', powerId: 'pw-shot', targetIds: ['orc'] })).includes('total concealment'));
});

test('a card that grants darkvision for a while counts (Unseelie Eyes: a custom condition granting the trait)', () => {
  const r = darkRun();
  assert.equal(visionOf(r.at('archer')), 'normal');
  r.at('archer').conditions.push({ id: 'c1', kind: 'custom', duration: { kind: 'untilEndOfEncounter' }, data: { grantsTrait: 'darkvision' } } as never);
  assert.equal(visionOf(r.at('archer')), 'darkvision');
});

// ── 2. Shadowdance Armor's shroud is light now ─────────────────────────────────────────────────────────────────────

// ID_FMP_MAGIC_ITEM_7230
const SHADOWDANCE = { id: 'sd', name: 'Shadowdance Armor +1', enhancement: 1, level: 3, hasBuilderRules: true,
  fields: { Enhancement: '+1 AC', Property: "Your area and ranged attacks don't provoke opportunity attacks.",
    Power: 'Power (Daily): Free Action. Trigger: You move more than 3 squares. Effect: In bright light, your space and all adjacent squares become shrouded in dim light until the end of your next turn. If you were already in dim light, your space and all adjacent squares become dark, blocking line of sight, until the end of your next turn. You can see perfectly in this area of dim light or darkness.' } };

test('in play: Shadowdance Armor in bright light — a zone of dim LIGHT: the orc with low-light vision sees the rogue plainly, a normal-sighted one does not; a square of the map\'s dim light makes it darkness', () => {
  const armor = compileItem(SHADOWDANCE, { level: 5, abilities: { str: 10, con: 10, dex: 18, int: 10, wis: 10, cha: 10 } }).powers[0].def;
  const run = (bf: Parameters<typeof arena>[2]) => {
    const r = runner(encounter({ battlefield: arena(16, 10, bf), combatants: [
      pc('rogue', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(8), armor], speed: 6 }),
      monster('orcN', { pos: { x: 13, y: 4, elev: 0 }, initiativeBonus: 1 }),
      monster('orcL', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: 0, passives: { vision: 'lowLight' } } as never),
    ] }));
    r.start(); r.untilTurn('rogue');
    r.do({ type: 'Move', actorId: 'rogue', path: [{ x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 4 }] } as never);
    return r;
  };
  const r = run({});
  const z = r.state.zones.find(x => /dim light/.test(x.label));
  assert.ok(z, r.state.zones.map(x => x.label).join(','));
  assert.equal(z!.effects.light, 'dim');
  assert.equal(z!.effects.concealment, undefined, 'no longer concealment for every viewer');
  const t = buildTerrain(r.state.battlefield, r.state.zones);
  assert.equal(lightConcealment(t.light, r.at('orcN'), r.at('rogue')), 'partial');
  assert.equal(lightConcealment(t.light, r.at('orcL'), r.at('rogue')), 'none');
  const r2 = run({ dimLight: ['7,4', '8,4', '6,4', '7,3', '7,5'] });
  const dark = r2.state.zones.find(x => /darkness/.test(x.label));
  assert.ok(dark && dark.effects.light === 'dark' && dark.effects.blocksSight && dark.effects.exceptOwner, JSON.stringify(dark?.effects));
});

// ── 3. Psychokinetic Weapon ────────────────────────────────────────────────────────────────────────────────────────

// ID_FMP_MAGIC_ITEM_8654 (+1, prints the 5/10 sentence) and ID_FMP_MAGIC_ITEM_8656 (+3, does not)
const PSYCHOKINETIC = (plus: number, rangeSentence: boolean) => ({ id: `pk${plus}`, name: `Psychokinetic Weapon +${plus}`, enhancement: plus, level: 2, hasBuilderRules: true,
  fields: { Enhancement: `+${plus} attack rolls and damage rolls`, Critical: '+1d8 damage', Weapon: 'Any melee',
    Power: `Power (Encounter • Augmentable): Standard Action. Make a ranged basic attack using this weapon, even if it doesn't have the light thrown or the heavy thrown property.${rangeSentence ? " If the weapon doesn't have a range specified, its range is 5/10 for this attack." : ''} The weapon returns to your hand after the attack.\r\rAugment 2: The attack deals 1[W] extra damage.` } });

test('Psychokinetic Weapon: the card is a ranged 5/10 attack whose use is the ranged basic attack with this weapon as if thrown; nothing noted (+1 and +3)', () => {
  for (const [plus, sentence] of [[1, true], [3, false]] as const) {
    const c = compileItem(PSYCHOKINETIC(plus, sentence), { level: 4, abilities: { str: 16, con: 12, dex: 14, int: 10, wis: 10, cha: 10 } });
    assert.deepEqual(c.notAutomated, [], `+${plus}`);
    const d = c.powers[0].def;
    assert.deepEqual(d.area, { kind: 'ranged', range: 5, long: 10 });
    assert.deepEqual(d.effect, [{ kind: 'usePower', power: '$rba', who: 'target', withItem: `Psychokinetic Weapon +${plus}`, thrownAnyway: { range: 5, long: 10 } }]);
    assert.ok(d.augments?.[0].effect?.[0].kind === 'usePower' && (d.augments[0].effect[0] as { thrownAnyway?: unknown }).thrownAnyway, 'the tier rides the same swing');
  }
});

test('in play: Psychokinetic Weapon with a longsword — a ranged basic attack at an orc 4 squares away, made with the longsword, Dexterity-based; refused without the item', () => {
  const c = compileItem(PSYCHOKINETIC(1, true), { level: 4, abilities: { str: 16, con: 12, dex: 14, int: 10, wis: 10, cha: 10 } });
  const card = c.powers[0].def;
  const sword: WeaponInfo = { ...longsword, name: 'Longsword', enchantmentName: 'Psychokinetic Weapon +1', enhancement: 1 } as WeaponInfo;
  const rbaCard = power({ id: 'pw-rba', name: 'Ranged Basic Attack', basic: 'ranged', keywords: ['weapon'], area: { kind: 'ranged', range: 10, long: 20, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 2, kind: 'ranged' }, weaponBound: { base: 2 }, hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }] } as Partial<PowerDef> & { name: string });
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('fighter', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, level: 4, weapon: sword, abilities: { str: 16, con: 12, dex: 14, int: 10, wis: 10, cha: 10 }, powers: [mba(8), rbaCard, card] }),
    monster('orc', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 80, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  r.start(); r.untilTurn('fighter');
  assert.equal(r.check({ type: 'UsePower', actorId: 'fighter', powerId: 'pw-rba', targetIds: ['orc'] }).legal, false, 'the bare ranged basic attack needs a thrown weapon');
  r.d20(15);
  const events = r.do({ type: 'UsePower', actorId: 'fighter', powerId: card.id, targetIds: ['orc'] });
  const att = evs(events, 'AttackResolved');
  assert.equal(att.length, 1, events.map(e => e.body.type).join(','));
  // base 2 + Dex 2 + proficiency 2 (the seat's guess when the card prints none) + enhancement 1 = 7
  assert.equal(att[0].terms?.[0].value, 7, (att[0].terms ?? []).map(t => `${t.label} ${t.value}`).join(', '));
  assert.ok(r.at('orc').hp < 80, 'it hit');
});

// ── 4. Twinned Spell: the second use is aimed by the seat ───────────────────────────────────────────────────────────

const ctx = { level: 20, abilities: { str: 18, con: 16, dex: 14, int: 20, wis: 14, cha: 12 }, weaponDieExpr: '1d8' };
function compile(input: Partial<PcPowerInput> & { name: string }) {
  return compilePcPower({
    id: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Free Action',
    attackType: 'Personal', rangeLine: 'Personal', keywords: [], className: null,
    target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
    specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    ...input,
  }, ctx);
}
// ID_FMP_POWER_9269 (Resourceful Magician Attack 11)
const TWINNED = { name: 'Twinned Spell', keywords: ['Arcane'], usage: 'Encounter',
  triggerLine: 'You hit or miss with an arcane at-will attack power, or you hit no targets with a melee or ranged arcane encounter attack power.',
  effectLine: 'You regain the use of and immediately use the triggering power.' };
const missile = (): PowerDef => power({ name: 'Magic Missile Probe', keywords: ['arcane', 'force', 'implement'], usage: { kind: 'atWill' },
  area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 10, kind: 'ranged' },
  hit: [{ kind: 'damage', damage: { flat: 5, type: ['force'] } }] });

test('in play: Twinned Spell at a player seat — the second Magic Missile asks which creature (the first use\'s target first); answering the goblin hits the goblin', () => {
  const twin = compile(TWINNED).def;
  const mm = missile();
  const r = runner(encounter({ battlefield: arena(14, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', controller: 'player:w', powers: [mba(8), mm, twin] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    monster('goblin', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.d20(15, 15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: mm.id, targetIds: ['orc'] });
  const offer = r.state.pendingDecisions.find(d => d.forId === 'wiz');
  assert.ok(offer, 'Twinned Spell is offered');
  if (offer!.kind !== 'chooseEffect') r.do({ type: 'Interrupt', actorId: 'wiz', decisionId: offer!.id, powerId: twin.id });
  const aim = r.state.pendingDecisions.find(d => d.forId === 'wiz' && d.kind === 'chooseEffect');
  assert.ok(aim && aim.kind === 'chooseEffect', r.state.pendingDecisions.map(d => `${d.kind}:${'reason' in d ? d.reason : ''}`).join(' | '));
  assert.deepEqual(aim.options.map(o => o.label), ['orc (the first use\'s target)', 'goblin']);
  r.do({ type: 'ChooseEffect', actorId: 'wiz', decisionId: aim.id, option: '1' });
  assert.equal(r.at('orc').hp, 95);
  assert.equal(r.at('goblin').hp, 95, 'the second missile hit the goblin');
});

test('Twinned Spell with automatic reactions: the second use goes where it went before (no window)', () => {
  const twin = compile(TWINNED).def;
  const mm = missile();
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [mba(8), mm, twin] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    monster('goblin', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.d20(15, 15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: mm.id, targetIds: ['orc'] });
  assert.equal(r.state.pendingDecisions.length, 0);
  assert.equal(r.at('orc').hp, 90);
});

// ── 5. Gloves of Ice: "your cold attacks" are Cold-keyword attacks ──────────────────────────────────────────────────

// ID_FMP_MAGIC_ITEM_6825
const GLOVES = { id: 'gloves', name: 'Gloves of Ice (epic tier)', level: 28, hasBuilderRules: false,
  fields: { Property: "Choose one: Your cold attacks gain a +4 bonus to damage rolls, or your cold attacks ignore 10 of the target's resistance to cold. You can switch between properties as a minor action.", 'Item Slot': 'Hands' } };

test('in play: Gloves of Ice in the pierce mode — a Cold-keyword ray ignores 10 of resist 15 cold; a frost-damage swing without the Cold keyword does not', () => {
  const c = compileItem(GLOVES, { level: 28, abilities: { str: 10, con: 10, dex: 10, int: 20, wis: 10, cha: 10 } });
  const ray = power({ name: 'Ray of Frost Probe', keywords: ['arcane', 'cold', 'implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 20, type: ['cold'] } }] });
  const frost = power({ name: 'Frost Blade Probe', keywords: ['weapon'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 20, type: ['cold'] } }] });
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [mba(8), ray, frost, c.powers[0].def], modifiers: c.property!.modifiers, actionPoints: 1 }),
    monster('elemental', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200, passives: { resist: [{ type: 'cold', value: 15 }] } } as never),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: c.powers[0].def.id });
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: frost.id, targetIds: ['elemental'] });
  assert.equal(r.at('elemental').hp, 200 - (20 - 15), 'no Cold keyword: the full resist 15 applies');
  r.do({ type: 'SpendActionPoint', actorId: 'wiz' });
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: ray.id, targetIds: ['elemental'] });
  assert.equal(r.at('elemental').hp, 195 - (20 - 5), 'Cold keyword: resist 15 counts as 5');
});

// ── 6. Skald's Armor: the re-aimed attack still needs reach (confirmed, unchanged) ───────────────────────────────────

// ID_FMP_MAGIC_ITEM_4736 (Skald's Armor +1)
const SKALDS_ARMOR = { id: 'skald', name: "Skald's Armor +1", enhancement: 1, level: 3, hasBuilderRules: true,
  fields: { Power: 'Power (Daily): Immediate Interrupt. Trigger: An enemy targets you with a melee attack. Effect: The triggering enemy instead targets a creature of your choice adjacent to you.',
    Property: 'You gain a +2 item bonus to Bluff checks and Diplomacy checks.', Enhancement: '+1 AC', Armor: 'Leather, chain' } };

test("in play: Skald's Armor — redirected onto an ally beside the bard but out of the orc's reach, the swing is lost (nobody is hit)", () => {
  const armor = compileItem(SKALDS_ARMOR, { level: 10, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 } }).powers[0].def;
  const r = runner(encounter({ options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
    pc('bard', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 40, controller: 'player:b', powers: [mba(8), armor], defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    pc('warden', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 2, maxHp: 60, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    // An enemy beside the bard (the window opens only with one — the engine's own pick); the warden is the seat's choice.
    monster('orcB', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
  ] }));
  r.start(); r.untilTurn('orcA');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['bard'] });
  const win = r.state.pendingDecisions.find(d => d.forId === 'bard' && 'options' in d) as { id: string; options: Array<{ powerId: string; redirectTo?: string }> } | undefined;
  assert.ok(win);
  assert.ok(win.options.some(o => o.powerId === armor.id && o.redirectTo === 'warden'), JSON.stringify(win.options));
  r.d20(15);
  r.do({ type: 'Interrupt', actorId: 'bard', decisionId: win.id, powerId: armor.id, targetIds: ['warden'] });
  assert.equal(r.at('bard').hp, 40);
  assert.equal(r.at('warden').hp, 60, 'two squares from the orc: out of its reach');
  assert.equal(r.at('orcB').hp, 40);
});

// ── 7. Ghost Dance Weapon's property; Nimble Shoes; Keen Senses; the Diadem; Scourging Revelation ───────────────────

// ID_FMP_MAGIC_ITEM_9757
const GHOST_DANCE = { id: 'gd', name: 'Ghost Dance Weapon +1', enhancement: 1, level: 3, hasBuilderRules: true,
  fields: { Enhancement: '+1 attack rolls and damage rolls', Weapon: 'Any Melee', Critical: '+1d6 damage per plus, or +1d10 damage per plus with opportunity attacks',
    Property: 'Whenever you make an attack with this weapon while you have total concealment, you gain a +2 item bonus to all defenses until the start of your next turn.',
    Power: "Power (Daily • Augmentable): Immediate Reaction. Trigger: You take damage from a melee attack by an enemy marked by you. Effect: Make a melee basic attack using this weapon against the triggering enemy. You then shift a number of squares equal to the weapon's enhancement bonus. Augment 2: The attack deals 1[W] extra damage." } };

test('Ghost Dance Weapon: the property reads (own weapon, while totally concealed); in play +2 to all defenses only when the swing comes out of darkness the orc cannot see into', () => {
  const c = compileItem(GHOST_DANCE, { level: 4, abilities: { str: 16, con: 12, dex: 14, int: 10, wis: 10, cha: 10 } });
  assert.deepEqual(c.notAutomated, []);
  const t = c.property!.triggers[0];
  assert.equal(t.when, 'attackMade');
  assert.equal(t.filter?.whileTotallyConcealed, true);
  for (const dark of [true, false]) {
    const blade: WeaponInfo = { ...longsword, name: 'Longsword', enchantmentName: 'Ghost Dance Weapon +1', enhancement: 1 } as WeaponInfo;
    const r = runner(encounter({ battlefield: arena(10, 10, dark ? { darkness: [key(2, 2)] } : {}), combatants: [
      pc('monk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon: blade, triggers: c.property!.triggers }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 80 }),
    ] }));
    r.start(); r.untilTurn('monk');
    const ac0 = r.at('monk').defenses.ac;
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'monk', powerId: r.at('monk').powers[0].def.id, targetIds: ['orc'] });
    const bonus = r.at('monk').conditions.some(x => /Ghost Dance/.test(x.sourceLabel ?? '')) ;
    assert.equal(bonus, dark, `dark=${dark}: ${JSON.stringify(r.at('monk').conditions.map(x => x.sourceLabel))}`);
    void ac0;
  }
});

// ID_FMP_MAGIC_ITEM_9662, 9932, 9665, 9647
const NIMBLE = { id: 'ns', name: 'Nimble Shoes (paragon tier)', level: 12, hasBuilderRules: true, fields: { Property: 'When you would make an Athletics check, you can make an Acrobatics check instead.',
  Power: 'Power (Daily • Augmentable): Immediate Reaction. Trigger: An attack knocks you prone. Effect: You stand up.Augment 1: You cannot be knocked prone and you can ignore forced movement until the end of your next turn.' } };
const KEEN = { id: 'ks', name: "Nightmare's Keen Senses (paragon tier)", level: 12, hasBuilderRules: true, fields: { Property: 'You can make a Perception check to locate a hidden enemy as a free action once on your turn.',
  Power: 'Power (Daily * Augmentable, Psychic): No Action. Trigger: You would make a melee attack against a target with partial concealment or superior concealment. Effect: Your attack ignores concealment.\tAugment 1: As above, and you gain combat advantage for this attack.' } };
const DIADEM = { id: 'dd', name: 'Diadem of Exquisite Communication (paragon tier)', level: 12, hasBuilderRules: true, fields: { Property: 'While you have at least 1 power point, you have telepathy 5.',
  Power: 'Power (Daily • Augmentable): Free Action. Trigger: An enemy attack targets your Will. Effect: The triggering enemy grants you combat advantage until the end of your next turn.Augment 1 (Psychic): The enemy also takes psychic damage equal to your Constitution, Intelligence, or Charisma modifier (whichever is highest).' } };
const SCOURGING = { id: 'sr', name: 'Staff of Scourging Revelation +1', enhancement: 1, level: 3, hasBuilderRules: true, fields: { Enhancement: '+1 attack rolls and damage rolls',
  Critical: "The target gains vulnerability to psychic damage equal to twice the staff 's enhancement bonus (save ends).",
  Power: 'Power (Daily • Augmentable, Psychic): Free Action. Trigger: You hit an enemy with a psychic or a radiant attack using this staff. Effect: Each enemy in a close burst 1 centered on you gains vulnerable 5 psychic (save ends).Augment 1: The size of the burst increases to 2.' } };
const ICTX = { level: 14, abilities: { str: 10, con: 16, dex: 18, int: 18, wis: 14, cha: 12 } };

test('the four property/critical lines: Nimble Shoes swap, Keen Senses free search, the Diadem\'s telepathy (no play effect, with its rule), Scourging Revelation\'s crit vulnerability 2', () => {
  const n = compileItem(NIMBLE, ICTX);
  assert.deepEqual(n.notAutomated, []);
  assert.deepEqual(n.property!.modifiers.map(m => [m.applies, m.skill, m.insteadSkill]), [['skillInstead', 'Athletics', 'Acrobatics']]);
  const k = compileItem(KEEN, ICTX);
  assert.deepEqual(k.notAutomated, []);
  assert.ok(k.property!.features.includes('freeSearchOncePerTurn'));
  const d = compileItem(DIADEM, ICTX);
  assert.deepEqual(d.notAutomated, []);
  const tele = d.lines.find(l => /telepathy/.test(l.text));
  assert.equal(tele?.verdict, 'noPlayEffect');
  const s = compileItem(SCOURGING, ICTX);
  assert.deepEqual(s.notAutomated, []);
  assert.deepEqual(s.critRiders?.map(e => e.kind === 'vulnerable' ? [e.value, e.type] : e.kind), [[2, 'psychic']]);
});

test('in play: Nimble Shoes — a jump is an Acrobatics check when Acrobatics is the better skill', () => {
  const n = compileItem(NIMBLE, ICTX);
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('rogue', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, skills: { Acrobatics: 12, Athletics: 2 }, modifiers: n.property!.modifiers }),
    monster('orc', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start(); r.untilTurn('rogue');
  r.d20(10);
  const events = r.do({ type: 'Jump', actorId: 'rogue', path: [{ x: 3, y: 2 }] } as never);
  const roll = evs(events, 'RollMade').find(e => e.kind === 'skill');
  assert.ok(roll && /Acrobatics/.test(roll.label ?? ''), JSON.stringify(roll));
  assert.equal(roll!.value, 22);
});

test("in play: Nightmare's Keen Senses — the search is free once on the owner's turn, then a minor action", () => {
  const k = compileItem(KEEN, ICTX);
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('psion', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, features: k.property!.features }),
    monster('orc', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start(); r.untilTurn('psion');
  r.at('orc').status.hidden = true;
  r.at('orc').conditions.push({ id: 'h1', kind: 'hidden', duration: { kind: 'untilEndOfEncounter' }, data: { vsId: 'psion', stealth: 40 } } as never);
  const first = r.check({ type: 'Search', actorId: 'psion' });
  assert.equal(first.legal, true, first.reasons.join(' | '));
  r.d20(1);
  r.do({ type: 'Search', actorId: 'psion' });
  assert.equal(r.at('psion').actions.minor, 1, 'the minor action is still there');
  r.d20(1);
  r.do({ type: 'Search', actorId: 'psion' });
  assert.equal(r.at('psion').actions.minor, 0, 'the second search costs the minor action');
});

// ── 8. Variable Resistance: the Monster Builder trait in the compendium's other wordings ───────────────────────────


const builderFiend = (description: string, name = 'Variable Resistance') => ({
  id: 'hb-fiend', name: 'Bone Imp', level: 12, role: 'skirmisher', groupRole: 'standard', size: 'medium', hp: 120,
  ac: 26, fortitude: 24, reflex: 24, will: 22, speed: 6, traits: [{ id: 't1', name, description }], powers: [],
}) as never;

test('Monster Builder trait, MM3 wording (Abyssal Eviscerator\'s power pasted into a trait): the triggered power, 2/encounter', () => {
  const r = variableResistanceTrait1106({ name: 'Variable Resistance', description: 'Trigger: The fiend takes acid, cold, fire, lightning, or thunder damage. Effect (Free Action): The fiend gains resist 10 to the triggering damage type until the end of the encounter or until it uses variable resistance again. ✦ 2/Encounter' }, 'Bone Imp');
  assert.equal(r?.shape, 'mm3');
  assert.equal(r?.uses, 2);
  const c = compileMonster(builderFiend('Trigger: The fiend takes acid, cold, fire, lightning, or thunder damage. Effect (Free Action): The fiend gains resist 10 to the triggering damage type until the end of the encounter or until it uses variable resistance again. ✦ 2/Encounter'));
  assert.deepEqual(c.coverage.misses, []);
  const p = c.powers.find(x => x.name === 'Variable Resistance')!;
  assert.deepEqual(p.usage, { kind: 'encounter', uses: 2 });
  assert.equal(p.trigger?.when, 'takesDamage');
});

test('Monster Builder trait, Resist-line wording ("Resist 15 variable (2/encounter)", "Resist 10 variable", an own type list)', () => {
  assert.deepEqual([variableResistanceTrait1106({ name: 'VR', description: 'Resist 15 variable (2/encounter).' })?.uses, variableResistanceTrait1106({ name: 'VR', description: 'Resist 10 variable' })?.uses], [2, 1]);
  const own = variableResistanceTrait1106({ name: 'VR', description: '15 variable (1/encounter, acid, cold, fire, lightning, or poison only)' }, 'Bone Imp');
  assert.equal(own?.power?.triggerCondition, 'The Bone Imp takes acid, cold, fire, lightning, or poison damage.');
  const c = compileMonster(builderFiend('Resist 15 variable (2/encounter)'));
  assert.deepEqual(c.coverage.misses, []);
  assert.deepEqual(c.powers.find(x => x.name === 'Variable Resistance')?.usage, { kind: 'encounter', uses: 2 });
});

test('Monster Builder trait, the scathebeast\'s wording: the variable resistance lifts, the growth stays on the trait by hand; the flux slaad\'s is recognised and left by hand', () => {
  const scathe = 'Resist 5 variable. Each time a scathebeast resists damage, its resistance to that damage type increases by 5 until the end of the encounter.';
  const r = variableResistanceTrait1106({ name: 'Variable Resistance', description: scathe });
  assert.equal(r?.shape, 'scathebeast');
  const c = compileMonster(builderFiend(scathe));
  assert.ok(c.powers.some(x => x.name === 'Variable Resistance' && x.trigger?.when === 'takesDamage'));
  assert.ok(c.coverage.misses.some(x => /resists damage, its resistance to that damage type increases/i.test(x.text)), JSON.stringify(c.coverage.misses));
  const flux = 'A flux slaad starts the encounter with vulnerable 10 to one of the following six damage types, randomly determined: 1—cold, 2—fire, 3—lightning, 4—necrotic, 5—psychic, or 6—thunder. It has resist 5 to the other five types.';
  assert.equal(variableResistanceTrait1106({ name: 'Slaad Vulnerability Shift', description: flux })?.power, null);
  const f = compileMonster(builderFiend(flux, 'Slaad Vulnerability Shift'));
  assert.ok(!f.powers.some(x => x.name === 'Variable Resistance'));
});

// ── 9. The magic item daily allowance (PHB p.226) ──────────────────────────────────────────────────────────────────

test('item daily allowance: 1 heroic, 2 paragon, 3 epic, +1 per milestone; the engine refuses past it', () => {
  assert.deepEqual([itemDailyAllowance(5, 0), itemDailyAllowance(11, 0), itemDailyAllowance(21, 0), itemDailyAllowance(15, 2)], [1, 2, 3, 4]);
  const daily = (id: string): PowerDef => power({ id, name: id, usage: { kind: 'itemDaily' }, action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'tempHp', amount: 1, who: 'self' } as never] });
  const r = runner(encounter({ battlefield: arena(10, 8), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, level: 12, powers: [mba(8), daily('bracers'), daily('cloak'), daily('belt')] }),
    monster('orc', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start(); r.untilTurn('hero');
  r.do({ type: 'UsePower', actorId: 'hero', powerId: 'bracers' });
  r.do({ type: 'UsePower', actorId: 'hero', powerId: 'cloak' });
  const third = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'belt' });
  assert.equal(third.legal, false);
  assert.ok(third.reasons.some(x => /item daily/.test(x)), third.reasons.join(' | '));
});
