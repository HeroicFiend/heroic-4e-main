/**
 * The delve host compiles every seated hero from its clone doc — the
 * builder's cachedStats stamp + the sheet's own power math — into the
 * engine's PcSetup. This pins the shape against a fixture so a stamp or
 * compiler drift shows up here before a tester meets it.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { isCarriedConsumable, buildHeroSetup, sheetSummaryLines, type HeroStamp } from '../../packages/client/src/proving/heroSetup.ts';
import { createEncounter, execute, propose } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { arenaSetup } from '../../packages/shared/src/proving/sim.ts';
import { quickMonsterSetup } from '../../packages/shared/src/proving/monsterKits.ts';

const stamp: HeroStamp = {
  maxHp: 31, surgesPerDay: 11, surgeValue: 7, speed: 5,
  abilities: { Str: 18, Con: 15, Dex: 12, Int: 10, Wis: 13, Cha: 8 },
  trainedSkills: ['Athletics', 'Endurance', 'Intimidate'],
  initiative: 2,
  grantedPowers: [{ id: 'g-mba', name: 'Melee Basic Attack' }, { id: 'g-cc', name: 'Combat Challenge' }],
  defenses: { ac: 20, fortitude: 17, reflex: 13, will: 12 },
  savingThrowBonus: 0,
  skillMods: { Athletics: 10, Perception: 2 },
  attackRiders: [],
};

const payload = {
  version: 3,
  level: 2,
  selectedPowers: {
    'atwill-1': { id: 'p-cleave', name: 'Cleave' },
    'atwill-2': { id: 'p-reaping', name: 'Reaping Strike' },
    'enc-1': { id: 'p-steel', name: 'Steel Serpent Strike' },
  },
  selectedFeats: {},
  selectedEquipment: [{ id: 'eq-1', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }, { id: 'eq-2', name: 'Heavy Shield', equippedSlot: 'offHand' }],
  trainedSkills: ['Athletics', 'Endurance', 'Intimidate'],
};

const fields = (f: Record<string, string>) => ({ fields: f });
const details = new Map([
  ['p-cleave', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage, and an enemy adjacent to you takes damage equal to your Strength modifier.' })],
  ['p-reaping', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.', Miss: 'Half damage.' })],
  ['p-steel', fields({ 'Power Usage': 'Encounter', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Martial, Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '2[W] + Strength modifier damage, and the target is slowed and cannot shift until the end of your next turn.' })],
  ['g-mba', fields({ 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon', Keywords: 'Weapon', Target: 'One creature', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' })],
]);

describe('proving hero setup', () => {
  const seat = { id: 'tok-borin', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const built = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload }, stamp, details, seat);

  it('carries the stamp into the setup', () => {
    const s = built.setup;
    assert.equal(s.id, 'tok-borin');
    assert.equal(s.characterId, 'char-1');
    assert.equal(s.controller, 'host');
    assert.equal(s.maxHp, 31);
    assert.equal(s.surges, 11);
    assert.equal(s.surgeValue, 7);
    assert.equal(s.speed, 5);
    assert.deepEqual(s.defenses, { ac: 20, fort: 17, ref: 13, will: 12 });
    assert.equal(s.abilities.str, 18);
    assert.equal(s.role, 'defender');
    assert.equal(s.initiativeBonus, 2);
    assert.equal(s.skills?.Athletics, 10);
    assert.equal(s.perception, 2);
    assert.equal(s.weapon?.name, 'Longsword');
    assert.ok(s.weapon?.groups.includes('heavy blade'));
  });

  it('compiles the sheet powers with the sheet math and keeps a melee basic attack', () => {
    const names = built.setup.powers.map(p => p.name);
    assert.ok(names.includes('Cleave'));
    assert.ok(names.includes('Reaping Strike'));
    assert.ok(names.includes('Steel Serpent Strike'));
    const mba = built.setup.powers.find(p => p.basic === 'melee');
    assert.ok(mba, 'a melee basic attack for OAs and charges');
    const cleave = built.setup.powers.find(p => p.name === 'Cleave')!;
    assert.equal(cleave.attack?.vs, 'ac');
    // Str +4, half level +1, longsword proficiency +3 = +8 on the sheet math.
    assert.equal(cleave.attack?.bonus, 8);
    assert.equal(cleave.usage.kind, 'atWill');
    const steel = built.setup.powers.find(p => p.name === 'Steel Serpent Strike')!;
    assert.equal(steel.usage.kind, 'encounter');
    assert.ok(steel.hit.some(e => e.kind === 'condition' && e.condition === 'slowed'));
  });

  it('brings the fighter class features (Combat Challenge) as triggers/features', () => {
    assert.ok((built.setup.features ?? []).includes('combatChallenge') || (built.setup.triggers ?? []).some(t => t.feature === 'combatChallenge'));
  });

  it('is a legal engine combatant that can attack an adjacent monster', () => {
    const mob = quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 4, y: 4, elev: 0 } });
    let state = createEncounter(arenaSetup(11, [built.setup], [mob]));
    const rng = seededRng(11);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    // Make it Borin's turn if the brute won initiative.
    if (state.order[state.turnIndex] !== 'tok-borin') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    const cleave = built.setup.powers.find(p => p.name === 'Cleave')!;
    const leg = propose(state, { type: 'Attack', actorId: 'tok-borin', powerId: cleave.id, targetIds: ['mob-1'] });
    assert.equal(leg.legal, true, leg.reasons.join('|'));
    assert.ok(leg.preview?.perTarget?.[0]);
    assert.equal(leg.preview!.perTarget![0].attackBonus, 8);
    const res = execute(state, { type: 'Attack', actorId: 'tok-borin', powerId: cleave.id, targetIds: ['mob-1'] }, rng);
    assert.equal(res.legality.legal, true);
    assert.ok(res.events.some(e => e.body.type === 'AttackResolved'));
  });
});

// ── Update 1, Phase 0: the build's features, traits, feats and items ──────

describe('proving hero setup — features, items and the verdict surface', () => {
  const seat = { id: 'tok-borin', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const sources = {
    features: [
      // A chosen class-feature option reaches the engine (B2) through the override table.
      { id: 'ID_FMP_CLASS_FEATURE_1028', name: 'Battlerager Vigor', kind: 'classFeature' as const, text: 'Whenever you hit an enemy with a melee or a close weapon attack, you gain temporary hit points equal to your Constitution modifier.', hasBuilderRules: true },
      // A racial trait through the grammar: a standing resistance.
      { id: 'ID_FMP_RACIAL_TRAIT_9', name: 'Cold Blood', kind: 'racialTrait' as const, text: 'You gain resist 5 cold.', hasBuilderRules: false },
      // A feat whose rider the stamp carries.
      { id: 'ID_FMP_FEAT_100', name: 'Weapon Focus', kind: 'feat' as const, text: 'You gain a +1 feat bonus to the damage rolls of weapon attacks that you make with a weapon from that group.', hasBuilderRules: true },
      // A theme feature the grammar reads as a trigger.
      { id: 'ID_FMP_CLASS_FEATURE_777', name: 'Sohei Discipline', kind: 'themeFeature' as const, text: 'Once per round, when you hit an enemy with a melee attack, the target takes 1d6 extra damage.', hasBuilderRules: false },
      // A path feature the grammar cannot read yet: noted with its family, never silent.
      { id: 'ID_FMP_CLASS_FEATURE_888', name: 'Bloodhound Action', kind: 'pathFeature' as const, text: 'When you spend an action point to take an extra action, you also gain a +2 bonus to attack rolls until the end of your next turn.', hasBuilderRules: false },
    ],
    items: [
      { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 2, category: 'weapon', hasBuilderRules: false, fields: { Properties: 'Versatile', Group: 'Heavy Blade', Damage: '1d8' },
        enchantment: { id: 'ench-1', name: 'Vicious Weapon +2', fields: { Enhancement: '+2 attack rolls and damage rolls', Critical: '+1d12 damage per plus' }, hasBuilderRules: true } },
      { id: 'eq-3', name: 'Bracers of Archery', slot: 'arms', enhancement: 0, category: 'item', hasBuilderRules: true, fields: { Property: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.', Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.' } },
    ],
  };
  const built = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload }, stamp, details, seat, sources);

  it('a chosen class-feature option reaches the engine (B2)', () => {
    assert.ok((built.setup.triggers ?? []).some(t => t.feature === 'battleragerVigor'), 'Battlerager Vigor trigger');
  });

  it('a racial trait\'s resistance lands on the combatant, deduped against the stamp', () => {
    assert.deepEqual(built.setup.resist, [{ type: 'cold', value: 5 }]);
  });

  it('a theme feature compiles to a trigger keyed by its name', () => {
    const t = (built.setup.triggers ?? []).find(x => x.feature === 'soheiDiscipline');
    assert.ok(t, 'Sohei Discipline trigger');
    assert.equal(t?.when, 'hit');
    assert.deepEqual(t?.filter, { attackKind: ['melee'], oncePerRound: true });
  });

  it('an item power is on the bar with the item-daily budget', () => {
    const p = built.setup.powers.find(x => x.name === 'Bracers of Archery (power)');
    assert.ok(p, 'item power on the bar');
    assert.deepEqual(p?.usage, { kind: 'itemDaily' });
    assert.ok(p?.id.startsWith('tok-borin-item-'));
  });

  it('the weapon rolls the enchantment\'s critical dice', () => {
    assert.equal(built.setup.weapon?.critDieExpr, '2d12');
  });

  it('every line has a verdict and nothing is silent: the noted lines carry families', () => {
    assert.ok(built.lines.length >= 8, `lines: ${built.lines.length}`);
    for (const l of built.lines) assert.ok(['automated', 'manual', 'noPlayEffect', 'noted'].includes(l.verdict), l.text);
    const notedLines = built.lines.filter(l => l.verdict === 'noted');
    for (const l of notedLines) assert.ok(l.family, `no family: ${l.text}`);
    // S2b: the Action feature family compiles now — Bloodhound Action is an automated spendActionPoint trigger on the setup.
    assert.ok(built.lines.some(l => l.source === 'Bloodhound Action' && l.verdict === 'automated'));
    assert.ok((built.setup.triggers ?? []).some(t => t.when === 'spendActionPoint' && t.label === 'Bloodhound Action'));
    // S4: the Longsword's printed "Versatile" is BUILT from the item data now (`weaponPropertiesFrom`),
    // so its line is the engine's, not a note. A family the grammar still cannot read is what pins the rule.
    assert.equal(built.lines.find(l => l.source === 'Longsword')?.verdict, 'automated');
    // SC1: Combat Challenge's RAW note is a DECIDED shape (the mark on an attack's first target) — an automated
    // override line that keeps its text as the note, not a gap. A family the grammar still cannot read pins the rule.
    assert.ok(built.lines.some(l => l.source === 'Combat Challenge' && l.verdict === 'automated' && l.via === 'override' && /first target/.test(l.note ?? '')));
    assert.ok(notedLines.some(l => typeof l.family === 'string' && l.family !== 'unclassified'), 'a noted line with a concept family');
    assert.equal(built.tally.noted, notedLines.length);
    assert.equal(built.notAutomated.length, notedLines.length);
    assert.ok(built.notAutomated.every(n => typeof n.family === 'string'));
  });

  it('the stamp\'s rider sentences are the builder\'s, not notes (Weapon Focus with rule nodes)', () => {
    const wf = built.lines.filter(l => l.source === 'Weapon Focus');
    assert.equal(wf.length, 1);
    assert.equal(wf[0].verdict, 'automated');
    assert.equal(wf[0].via, 'builder');
  });

  it('the Start summary groups the lines by verdict and names the family', () => {
    const lines = sheetSummaryLines('Borin', built);
    assert.match(lines[0], /^Borin's sheet — \d+ automated · \d+ manual controls? · \d+ no play effect · \d+ noted$/);
    // S2b: Bloodhound Action is automated. S4: so is the Longsword's weapon property. SC1: so is Combat Challenge's
    // choice of whom to mark (a decided shape, the first target) — the noted lines that remain each name a family.
    assert.ok(!lines.some(l => /noted \[condition\.markMulti\] · Combat Challenge/.test(l)), lines.filter(l => /Combat Challenge/.test(l)).join(' || '));
    assert.ok(lines.some(l => /noted \[[a-z]+\.[a-zA-Z]+\] · /.test(l)), lines.join('\n'));
    assert.ok(!lines.some(l => /noted \[item\.weaponProperty\] · Longsword/.test(l)));
    assert.ok(!lines.some(l => /noted \[[a-z.]+\] · Bloodhound Action/.test(l)));
  });

  it('a stale stamp with no riders still yields the feat text as a line, and the warning', () => {
    const stale = { ...stamp, attackRiders: undefined };
    const b2 = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload: { ...payload, selectedFeats: [{ id: 'f1', name: 'Weapon Focus' }] } }, stale, details, seat, { features: [{ id: 'ID_FMP_FEAT_100', name: 'Weapon Focus', kind: 'feat' as const, text: 'You gain a +1 feat bonus to the damage rolls of weapon attacks.', hasBuilderRules: false }], items: [] });
    assert.ok(b2.warnings.some(w => /feat attack bonuses are missing/.test(w)));
    const wf = b2.lines.find(l => l.source === 'Weapon Focus');
    // S2a: the grammar reads the feat from the build, so a pre-September stamp still rolls the +1 (a damage
    // modifier scoped to weapon attacks on the combatant) — the line is automated, the warning still shows.
    assert.equal(wf?.verdict, 'automated');
    assert.deepEqual((b2.setup.modifiers ?? []).filter(m => m.source === 'Weapon Focus'), [{ source: 'Weapon Focus', applies: 'damage', type: 'feat', value: 1, predicate: { kind: 'keyword', any: ['weapon'] } }]);
  });

  it('is still a legal engine combatant with the new data', () => {
    const mob = quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 4, y: 4, elev: 0 } });
    let state = createEncounter(arenaSetup(11, [built.setup], [mob]));
    const rng = seededRng(11);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    if (state.order[state.turnIndex] !== 'tok-borin') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    const cleave = built.setup.powers.find(p => p.name === 'Cleave')!;
    const res = execute(state, { type: 'Attack', actorId: 'tok-borin', powerId: cleave.id, targetIds: ['mob-1'] }, rng);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('|'));
  });
});

// ── Update 1, S2a (I4): the armor worn and the shield carried reach the combatant ──

describe('proving hero setup — S2a: armor category, shield and standing modifiers from the build', () => {
  const seat = { id: 'tok-borin', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const sources = {
    features: [
      // A feat without rule nodes whose bonus is scoped by the armor worn: the grammar compiles it.
      { id: 'ID_FMP_FEAT_200', name: 'Armor Specialization (Chainmail)', kind: 'feat' as const, text: 'You gain a +1 feat bonus to AC while wearing chainmail.', hasBuilderRules: false },
      // A feat with rule nodes: the stamp carries the unconditional defense bonus; the grammar must not double it.
      { id: 'ID_FMP_FEAT_201', name: 'Iron Will', kind: 'feat' as const, text: 'You gain a +2 feat bonus to Will.', hasBuilderRules: true },
      // A scoped damage bonus the stamp never carries ("when you charge").
      { id: 'ID_FMP_FEAT_202', name: 'Powerful Charge', kind: 'feat' as const, text: 'When you charge, you gain a +2 bonus to damage and a +2 bonus to bull rush attempts.', hasBuilderRules: true },
    ],
    items: [
      { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false, fields: { Properties: 'Versatile', Group: 'Heavy Blade', Damage: '1d8' } },
      { id: 'eq-2', name: 'Heavy Shield', slot: 'offHand', enhancement: 0, category: 'armor', hasBuilderRules: false, fields: { 'Armor Type': 'Shield', 'Armor Category': 'Heavy Shields', 'Armor Bonus': '2', 'Item Slot': 'Off-hand' } },
      { id: 'eq-4', name: 'Chainmail', slot: 'armor', enhancement: 0, category: 'armor', hasBuilderRules: false, fields: { 'Armor Type': 'Heavy', 'Armor Category': 'Chainmail', 'Armor Bonus': '6', 'Item Slot': 'Body' } },
    ],
  };
  const built = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload }, stamp, details, seat, sources);

  it('the armor category, its weight and the shield are on the setup', () => {
    assert.equal(built.setup.armorCategory, 'chainmail');
    assert.equal(built.setup.armorType, 'heavy');
    assert.equal(built.setup.shield, 'heavy');
  });

  it('a shield in the off hand is a shield, not an off-hand weapon', () => {
    assert.equal(built.setup.offHand?.name, 'Heavy Shield');
    assert.equal(built.setup.offHand?.shield, true);
    assert.equal(built.setup.weapon?.name, 'Longsword');
  });

  it('the armor-scoped feat is a standing modifier on the combatant and its line is automated', () => {
    const m = (built.setup.modifiers ?? []).find(x => x.source === 'Armor Specialization (Chainmail)');
    assert.deepEqual(m, { source: 'Armor Specialization (Chainmail)', applies: 'defense', type: 'feat', value: 1, predicate: { kind: 'self.armor', any: ['chainmail'] }, defenses: ['ac'] });
    assert.equal(built.lines.find(l => l.source === 'Armor Specialization (Chainmail)')?.verdict, 'automated');
  });

  it('a stamped defense bonus is not doubled; a situational damage bonus is the grammar\'s', () => {
    assert.ok(!(built.setup.modifiers ?? []).some(x => x.source === 'Iron Will'), 'the stamp already carries Iron Will');
    assert.equal(built.lines.find(l => l.source === 'Iron Will')?.via, 'builder');
    const charge = (built.setup.modifiers ?? []).find(x => x.source === 'Powerful Charge');
    assert.deepEqual(charge, { source: 'Powerful Charge', applies: 'damage', type: 'untyped', value: 2, predicate: { kind: 'charging' } });
  });

  it('the armor predicate evaluates against the setup in a real encounter', () => {
    const mob = quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 4, y: 4, elev: 0 } });
    let state = createEncounter(arenaSetup(11, [built.setup], [mob]));
    const rng = seededRng(11);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    const hero = state.combatants['tok-borin'];
    assert.equal(hero.armorCategory, 'chainmail');
    assert.equal(hero.shield, 'heavy');
    if (state.order[state.turnIndex] !== 'mob-1') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    const res = execute(state, { type: 'Attack', actorId: 'mob-1', powerId: state.combatants['mob-1'].powers[0].def.id, targetIds: ['tok-borin'] }, rng);
    const resolved = res.events.find(e => e.body.type === 'AttackResolved')?.body as { defenseTerms: Array<{ label: string }> } | undefined;
    assert.ok(resolved, 'the brute attacked');
    assert.ok(resolved!.defenseTerms.some(t => t.label === 'Armor Specialization (Chainmail)'), JSON.stringify(resolved!.defenseTerms));
  });
});

// ── Update 1, S3: the item Critical lines and the second-wind cost reach the combatant ──

describe('proving hero setup — S3: crit dice for weapon and implement, and what second wind costs', () => {
  const seat = { id: 'tok-borin', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const sources = {
    features: [
      // A feature whose whole sentence is what second wind COSTS from here on.
      { id: 'ID_FMP_CLASS_FEATURE_301', name: 'Stoneheart Warrior', kind: 'classFeature' as const, text: 'You can use your second wind as a minor action.', hasBuilderRules: false },
    ],
    items: [
      { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 3, category: 'weapon', hasBuilderRules: false, fields: { Properties: 'Versatile', Group: 'Heavy Blade', Damage: '1d8' },
        enchantment: { id: 'ench-1', name: 'Vicious Weapon +3', fields: { Enhancement: '+3 attack rolls and damage rolls', Critical: '+1d12 damage per plus' }, hasBuilderRules: true } },
      // A magic implement: its Critical line is the one an implement power rolls.
      { id: 'eq-5', name: 'Staff of Ruin +2', slot: 'implement', enhancement: 2, category: 'implement', hasBuilderRules: false,
        fields: { Enhancement: '+2 attack rolls and damage rolls', Critical: '+1d10 fire damage per plus', 'Item Slot': 'Implement' } },
    ],
  };
  // Legacy explicit implement-slot input; no Fighter proficiency is inferred.
  // Source metadata alone does not equip an item. Replace the shield, not a third hand.
  const equippedPayload = { ...payload, selectedEquipment: [
    payload.selectedEquipment[0],
    { id: 'eq-5', name: 'Staff of Ruin +2', equippedSlot: 'implement', implementGroup: 'Staff' },
  ] };
  const built = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload: equippedPayload }, stamp, details, seat, sources);

  it('the weapon and the equipped implement each carry their own Critical line', () => {
    assert.equal(built.setup.weapon?.critDieExpr, '3d12');
    assert.equal(built.setup.implement?.name, 'Staff of Ruin +2');
    assert.equal(built.setup.implement?.critDieExpr, '2d10');
    assert.deepEqual(built.setup.implement?.critDieType, ['fire']);
    assert.equal(built.setup.implement?.enhancement, 2);
  });

  it('source-only staff metadata does not create an equipped implement', () => {
    const unselected = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload }, stamp, details, seat, sources);
    assert.equal(unselected.setup.implement, null);
    assert.equal(unselected.setup.weapon?.critDieExpr, '3d12');
  });

  it('a feature that lowers what second wind costs lands on the setup and on the combatant', () => {
    assert.equal(built.setup.secondWindAction, 'minor');
    assert.equal(built.lines.find(l => l.source === 'Stoneheart Warrior')?.verdict, 'automated');
    const mob = quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 8, y: 8, elev: 0 } });
    let state = createEncounter(arenaSetup(11, [built.setup], [mob]));
    const rng = seededRng(11);
    state = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng).state;
    assert.equal(state.combatants['tok-borin'].passives.secondWindAction, 'minor');
    if (state.order[state.turnIndex] !== 'tok-borin') state = execute(state, { type: 'EndTurn', actorId: state.order[state.turnIndex] }, rng).state;
    assert.equal(propose(state, { type: 'SecondWind', actorId: 'tok-borin' }).cost.action, 'minor');
  });
});


// ── Update 1, S4: weapon properties, power points, augments and charges ──

describe('proving hero setup — S4: the item data on the weapon, the pool, the augments and the charges', () => {
  const seat = { id: 'tok-zel', characterId: 'char-2', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const psiStamp: HeroStamp = {
    maxHp: 24, surgesPerDay: 7, surgeValue: 6, speed: 6,
    abilities: { Str: 12, Con: 14, Dex: 18, Int: 18, Wis: 13, Cha: 8 },
    trainedSkills: [], initiative: 4,
    grantedPowers: [],
    defenses: { ac: 16, fortitude: 13, reflex: 16, will: 15 },
    savingThrowBonus: 0, skillMods: {}, attackRiders: [],
  };
  const psiPayload = {
    version: 3, level: 2,
    selectedPowers: { 'atwill-1': { id: 'p-mind', name: 'Mind Thrust' } },
    selectedFeats: {},
    selectedEquipment: [{ id: 'eq-d', name: 'Dagger', equippedSlot: 'mainHand', weaponGroup: 'Light Blade' }],
    trainedSkills: [],
  };
  // The compendium's own field shapes: `Augment` lists the costs, each tier's lines sit in "<Field> (Augment N)".
  const psiDetails = new Map([['p-mind', fields({
    'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Ranged 10',
    Keywords: 'Augmentable, Implement, Psionic, Psychic',
    Target: 'One creature', Attack: 'Intelligence vs. Will', Hit: '1d6 + Intelligence modifier psychic damage.',
    Augment: '1, 2',
    'Hit (Augment 1)': '2d6 + Intelligence modifier psychic damage.',
    'Hit (Augment 2)': '3d6 + Intelligence modifier psychic damage, and the target is dazed until the end of your next turn.',
  })]]);
  const psiSources = {
    features: [],
    items: [
      // The Dagger's own compendium card: Light Thrown, Off-hand, Range 5/10.
      { id: 'eq-d', name: 'Dagger', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false,
        fields: { Group: 'Light Blade', Range: '5/10', Damage: '1d4', 'Item Slot': 'Off-hand', Properties: 'Light Thrown, Off-hand', 'Hands Required': 'One-Handed' } },
      // A consumable magic item: its power carries a charge onto the bar.
      { id: 'eq-p', name: 'Potion of Recovery', slot: null, enhancement: 0, category: 'item', hasBuilderRules: false,
        fields: { Level: '25', 'Magic Item Type': 'Potion', Power: 'Power (Consumable): Minor Action. Drink the potion and spend a healing surge. Instead of the hit points you would normally regain, you regain 50 hit points.' } },
    ],
  };
  const built = buildHeroSetup({ name: 'Zel', level: 2, className: 'Psion', payload: psiPayload }, psiStamp, psiDetails, seat, psiSources);

  it('the weapon carries the flags and the range its own card prints, not a name list', () => {
    const w = built.setup.weapon!;
    assert.equal(w.name, 'Dagger');
    assert.equal(w.lightThrown, true);
    assert.equal(w.offHand, true);
    assert.deepEqual(w.ranged, { normal: 5, long: 10 });
    assert.deepEqual(w.properties, ['light thrown', 'off-hand']);
    assert.equal(w.twoHanded, undefined);
    assert.equal(built.lines.find(l => l.source === 'Dagger' && l.text === 'light thrown')?.verdict, 'automated');
  });

  it('a thrown weapon\'s synthesized ranged basic uses the item\'s range and its own ability', () => {
    const rba = built.setup.powers.find(p => p.basic === 'ranged')!;
    assert.equal(rba.area.kind, 'ranged');
    assert.equal((rba.area as { range: number }).range, 5);
    assert.equal((rba.area as { long?: number }).long, 10);
    assert.deepEqual(rba.hit, [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }]);
  });

  it('a heavy thrown weapon throws off Strength instead', () => {
    const javelinPayload = { ...psiPayload, selectedEquipment: [{ id: 'eq-j', name: 'Javelin', equippedSlot: 'mainHand', weaponGroup: 'Spear' }] };
    const javelin = buildHeroSetup({ name: 'Zel', level: 2, className: 'Psion', payload: javelinPayload }, psiStamp, psiDetails, seat, {
      features: [],
      items: [{ id: 'eq-j', name: 'Javelin', slot: 'mainHand', enhancement: 0, category: 'weapon', hasBuilderRules: false,
        fields: { Group: 'Spear', Range: '10/20', Damage: '1d6', Properties: 'Heavy Thrown', 'Hands Required': 'One-Handed' } }],
    });
    assert.equal(javelin.setup.weapon?.heavyThrown, true);
    const rba = javelin.setup.powers.find(p => p.basic === 'ranged')!;
    assert.equal((rba.area as { range: number }).range, 10);
    assert.deepEqual(rba.hit, [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }]);
  });

  it('the card\'s augment tiers reach the compiled power, cheapest first, replacing the base Hit line', () => {
    const mind = built.setup.powers.find(p => p.name === 'Mind Thrust')!;
    assert.equal(mind.usage.kind, 'atWill');
    assert.equal((mind.usage as { pool?: string }).pool, 'pp', 'the Augmentable keyword puts it on the power-point pool');
    assert.deepEqual(mind.augments?.map(a => a.cost), [1, 2]);
    assert.ok(mind.augments![1].hit?.some(e => e.kind === 'condition' && e.condition === 'dazed'), 'the 2-point tier brings its own rider');
    assert.ok(mind.augments![0].hit?.some(e => e.kind === 'damage'), 'the 1-point tier replaces the Hit line');
  });

  it('the power-point pool comes off the level table and reaches the combatant', () => {
    assert.equal(built.setup.powerPoints, 2, 'PHB3: 2 power points at 1st level');
    const state = createEncounter(arenaSetup(11, [built.setup], [quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 8, y: 8, elev: 0 } })]));
    assert.equal(state.combatants['tok-zel'].usage.pools?.pp, 2);
    assert.equal(state.combatants['tok-zel'].usage.poolMax?.pp, 2);
  });

  it('a build with no augmentable power carries no pool at all', () => {
    const plain = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload }, stamp, details, seat);
    assert.equal(plain.setup.powerPoints, undefined);
  });

  it('a carried consumable is kept from the pack by its own card, a spare weapon is not (S4 fix, the matrix\'s finding)', () => {
    assert.equal(isCarriedConsumable(psiSources.items[1].fields), true, 'a potion with no slot');
    assert.equal(isCarriedConsumable({ Power: 'Power (Consumable • Fire): Standard Action. Make an attack: Area burst 1 within 10; +4 vs. Reflex; on a hit, deal 1d6 fire damage; on miss, deal half damage.' }), true, "an alchemist's fire");
    assert.equal(isCarriedConsumable(psiSources.items[0].fields), false, 'a dagger in the pack');
    assert.equal(isCarriedConsumable({ Property: 'Gain a +2 item bonus to damage rolls when attacking with a bow or crossbow.', Power: 'Power (Daily): Minor Action. Ignore cover on your next attack this turn when using a bow or crossbow.' }), false, 'a daily item power is worn, not carried');
    assert.equal(isCarriedConsumable(undefined), false);
  });

  it('a consumable item power reaches the bar with its charge', () => {
    const potion = built.setup.powers.find(p => p.name.startsWith('Potion of Recovery'))!;
    assert.equal(potion.usage.kind, 'consumable');
    assert.equal((potion.usage as { charges?: number }).charges, 1);
    assert.equal((potion.usage as { consume?: string }).consume, 'drink');
    const state = createEncounter(arenaSetup(11, [built.setup], [quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 8, y: 8, elev: 0 } })]));
    assert.equal(state.combatants['tok-zel'].powers.find(x => x.def.id === potion.id)!.usesLeft, 1);
  });
});

// ── Update 1 S11 (E2 + E10): homebrew items on the official path ─────────────

import { cardFieldsFromBundleEntry } from '../../packages/client/src/proving/heroSetup.ts';

describe('proving hero setup — a homebrew enchantment on a compendium base (S11)', () => {
  const seat = { id: 'tok-borin', characterId: 'char-1', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  // The builder composes a homebrew weapon with a Weapon Base as BASE + homebrew enchantment (E2).
  const hbPayload = {
    ...payload,
    selectedEquipment: [
      { id: 'eq-1', internalId: 'ID_FMP_WEAPON_14', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade',
        enchantment: { id: 'homebrew:pack1:sunblade', internalId: 'homebrew:pack1:sunblade', name: 'Sunblade', enhancement: 2 } },
    ],
  };
  const sources = {
    features: [],
    items: [
      { id: 'eq-1', name: 'Longsword', slot: 'mainHand', enhancement: 2, category: 'weapon', hasBuilderRules: false,
        fields: { Properties: 'Versatile', Group: 'Heavy Blade', Damage: '1d8', Proficient: '+3' },
        // The homebrew card, as cardFieldsFromBundleEntry reads it off the snapshot's bundle root.
        enchantment: { id: 'homebrew:pack1:sunblade', name: 'Sunblade', hasBuilderRules: false, fields: cardFieldsFromBundleEntry({
          internalId: 'homebrew:pack1:sunblade', name: 'Sunblade', elementType: 'Magic Item', rules: [],
          specifics: {
            'Enhancement Bonus': '2', 'Magic Item Type': 'Weapon', 'Weapon Base': 'Longsword',
            Property: 'This weapon deals radiant damage instead of its normal damage type whenever you wish.',
            Power: 'Power (Daily ✦ Radiant): Minor Action. Effect: Until the end of the encounter, your weapon attacks with this weapon deal 1d6 extra radiant damage.',
            '_Homebrew Pack': 'Lance’s Pack',
          },
        }) },
      },
    ],
  };
  const built = buildHeroSetup({ name: 'Borin', level: 2, className: 'Fighter', payload: hbPayload }, stamp, details, seat, sources);

  it('the card fields come off the bundle root without the pack marker', () => {
    const f = sources.items[0].enchantment!.fields;
    assert.equal(f['Enhancement Bonus'], '2');
    assert.ok(f.Power.startsWith('Power (Daily'));
    assert.equal('_Homebrew Pack' in f, false);
  });

  it('the base keeps its dice, group and proficiency; the enchantment supplies the enhancement', () => {
    const w = built.setup.weapon!;
    assert.equal(w.name, 'Longsword');
    assert.ok(w.groups.includes('heavy blade'));
    assert.equal(w.enhancement, 2);
    const cleave = built.setup.powers.find(p => p.name === 'Cleave')!;
    // Str +4, half level +1, longsword +3, enhancement +2 = +10.
    assert.equal(cleave.attack?.bonus, 10);
  });

  it('the homebrew card\'s daily power is on the bar as an item daily, compiled by the same item compiler', () => {
    const p = built.setup.powers.find(x => /sunblade/i.test(x.name));
    assert.ok(p, 'the Sunblade power is a bar card');
    assert.equal(p!.usage.kind, 'itemDaily');
    assert.equal(p!.action, 'minor');
  });
});

// ── SB2: the dual half by the wielded weapon; a staff implement as a quarterstaff ─────────────────────────
describe('proving hero setup — SB2: Twin Strike takes the wielded weapon\'s half; a staff is a quarterstaff', () => {
  const seat = { id: 'tok-ranger', characterId: 'char-r', ownerUid: 'u1', pos: { x: 3, y: 4, elev: 0 }, controller: 'host' as const };
  const twinFields = { 'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee or Ranged weapon', _AttackTypeDetail: 'Melee or Ranged weapon', Keywords: 'Martial, Weapon', Target: 'One or two creatures', Attack: 'Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks', Hit: '1[W] damage per attack.', Class: 'Ranger', Level: '1' };
  const twinDetails = new Map([['p-twin', { fields: twinFields }], ['g-mba', details.get('g-mba')!]]);
  const rangerStamp: HeroStamp = { ...stamp, abilities: { Str: 12, Con: 12, Dex: 18, Int: 10, Wis: 14, Cha: 10 } };
  const build = (equipment: Array<Record<string, string>>) => buildHeroSetup(
    { name: 'Arrow', level: 5, className: 'Ranger', payload: { version: 3, level: 5, selectedPowers: { 'atwill-1': { id: 'p-twin', name: 'Twin Strike' } }, selectedFeats: {}, selectedEquipment: equipment, trainedSkills: [] } },
    rangerStamp, twinDetails as never, seat,
  );

  it('a greatbow in the main hand: Twin Strike is the RANGED half (bFv8wwT7)', () => {
    const built = build([{ id: 'eq-bow', name: 'Greatbow', equippedSlot: 'mainHand', weaponGroup: 'Bow' }]);
    const twin = built.setup.powers.find(p => p.name === 'Twin Strike')!;
    assert.equal(twin.area.kind, 'ranged');
    assert.equal(twin.attack?.kind, 'ranged');
  });
  it('a longsword in the main hand: Twin Strike is the MELEE half', () => {
    const built = build([{ id: 'eq-ls', name: 'Longsword', equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade' }]);
    const twin = built.setup.powers.find(p => p.name === 'Twin Strike')!;
    assert.equal(twin.area.kind, 'melee');
  });
  it('a "Staff of Storms +1" in the implement slot and nothing in hand: the staff is the weapon — 1d8, two-handed, staff group', () => {
    const built = build([{ id: 'eq-staff', name: 'Staff of Storms +1', equippedSlot: 'implement' }]);
    const w = built.setup.weapon;
    assert.ok(w, 'a weapon is wielded');
    assert.equal(w!.name, 'Staff of Storms +1');
    assert.equal(w!.dieExpr, '1d8');
    assert.equal(w!.twoHanded, true);
    assert.deepEqual(w!.groups, ['staff']);
  });
  it('a dagger in hand beside a staff implement: the dagger stays the weapon', () => {
    const built = build([{ id: 'eq-staff', name: 'Staff of Storms +1', equippedSlot: 'implement' }, { id: 'eq-dg', name: 'Dagger', equippedSlot: 'mainHand', weaponGroup: 'Light Blade' }]);
    assert.equal(built.setup.weapon?.name, 'Dagger');
  });
});
