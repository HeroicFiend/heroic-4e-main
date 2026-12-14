/**
 * 0.8.330 — noted lines on real SEATED heroes, second wave (hero_not_automated since 0.8.321: 87 seatings; Fighter 14,
 * Rogue 6, Battlemind 6, Vampire 5, Wizard 5, Druid 5). Card text as the compendium prints it; each rule reads a
 * sentence SHAPE, and the corpus count for the shape is in the comment beside the rule.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { childCardPointer, compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { arena, encounter, evs, greataxe, longsword, mba, monster, pc, power, rect, runner } from './harness.js';

const ctx = { level: 5, abilities: { str: 18, con: 14, dex: 16, int: 16, wis: 16, cha: 14 }, weaponDieExpr: '1d8' };

function compile(input: Partial<PcPowerInput> & { name: string }, change: Partial<typeof ctx> = {}) {
  return compilePcPower({
    id: input.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), usage: 'Encounter', actionType: 'Standard action',
    attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: [], className: null,
    target: 'One creature', attackLine: null, hitLine: null, missLine: null, effectLine: null,
    specialLine: null, computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'AC',
    ...input,
  }, { ...ctx, ...change });
}

// ── 1. Furious Assault: "1[W] extra damage if it's a weapon attack or 1d8 extra damage if it isn't" ──────────────

const FURIOUS_ASSAULT = {
  name: 'Furious Assault', className: 'Half-Orc Racial', usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal',
  target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'You hit an enemy',
  effectLine: "The attack deals 1[W] extra damage if it's a weapon attack or 1d8 extra damage if it isn't.",
};

test('Furious Assault: one extra packet — 1d8, or 1[W] behind the weapon-attack predicate; nothing left noted', () => {
  const c = compile(FURIOUS_ASSAULT);
  assert.deepEqual(c.notAutomated, []);
  const dmg = c.def.trigger?.then.effects?.find(e => e.kind === 'damage');
  assert.ok(dmg && dmg.kind === 'damage', JSON.stringify(c.def.trigger));
  assert.equal(dmg.damage.dice, '1d8');
  assert.equal(dmg.damage.weaponDice, undefined);
  assert.equal(dmg.damage.extra, true);
  assert.deepEqual(dmg.damage.alternates, [{ predicate: { kind: 'weaponAttack' }, weaponDice: 1 }]);
  assert.equal(c.def.trigger?.then.effects?.filter(e => e.kind === 'damage').length, 1, 'one packet, not two');
});

test('Force of Balance prints the same pair on "the triggering attack"; its prone rider stays', () => {
  const c = compile({
    name: 'Force of Balance', className: 'Elemental Anchorite', usage: 'Encounter', actionType: 'No Action', attackType: 'Special', rangeLine: 'Special',
    target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'You hit an enemy with an elemental attack power.',
    effectLine: 'The triggering attack deals 1[W] extra damage if it is a weapon attack or 1d8 extra damage if it is not a weapon attack, and the target falls prone.',
  });
  assert.deepEqual(c.notAutomated, []);
  const effects = c.def.trigger?.then.effects ?? [];
  assert.ok(effects.some(e => e.kind === 'knockProne'));
  const dmg = effects.find(e => e.kind === 'damage');
  assert.ok(dmg && dmg.kind === 'damage');
  assert.deepEqual(dmg.damage.alternates?.[0].predicate, { kind: 'weaponAttack' });
});

function furiousTable(attack: ReturnType<typeof power>, foeX = 4) {
  const fa = compile(FURIOUS_ASSAULT).def;
  const r = runner(encounter({
    combatants: [
      pc('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, weapon: greataxe, powers: [attack, fa] }),
      monster('foe', { pos: { x: foeX, y: 3, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  return { r, fa };
}

test('Furious Assault in play: a weapon attack adds the weapon die (greataxe d12)', () => {
  const { r } = furiousTable(mba(10, '1d12+4'));
  r.d20(15).die(12, 6, 11);
  const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['foe'] });
  const total = evs(events, 'DamageApplied').filter(d => d.targetId === 'foe').reduce((s, d) => s + d.amount, 0);
  assert.equal(total, 6 + 4 + 11, JSON.stringify(evs(events, 'DamageApplied')));
  assert.equal(r.at('orc').powers.find(p => p.def.name === 'Furious Assault')?.expended, true);
});

test('Furious Assault in play: an implement attack adds 1d8, not the weapon die', () => {
  const bolt = power({
    name: 'Arc Bolt', keywords: ['arcane', 'implement'], area: { kind: 'ranged', range: 10 },
    attack: { vs: 'ref', bonus: 10, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d6+4', type: [] } }],
  });
  const { r } = furiousTable(bolt, 7);
  r.d20(15).die(6, 5).die(8, 7);
  const events = r.do({ type: 'UsePower', actorId: 'orc', powerId: bolt.id, targetIds: ['foe'] });
  const total = evs(events, 'DamageApplied').filter(d => d.targetId === 'foe').reduce((s, d) => s + d.amount, 0);
  assert.equal(total, 5 + 4 + 7, JSON.stringify(evs(events, 'DamageApplied')));
});

// ── 2. Thirst for Battle: "your number of healing surges increases by one" ─────────────────────────────────────

test('Thirst for Battle: the surge-count sentence is the stamp\'s when the feat ships its "+1 Healing Surges" rule; not without it, not on an item', () => {
  const text = 'You gain a +3 feat bonus to initiative checks, and your number of healing surges increases by one.';
  const ruled = compileFeature({ id: 'f-tfb', name: 'Thirst for Battle', kind: 'feat', text, hasBuilderRules: true }, { level: 4, abilities: ctx.abilities });
  assert.equal(ruled.verdict, 'automated');
  assert.deepEqual(ruled.lines.map(l => [l.verdict, l.via]), [['automated', 'builder']]);
  const bare = compileFeature({ id: 'f-tfb', name: 'Thirst for Battle', kind: 'feat', text, hasBuilderRules: false }, { level: 4, abilities: ctx.abilities });
  assert.ok(bare.lines.some(l => l.verdict === 'noted' && /healing surges/.test(l.note ?? l.text)), JSON.stringify(bare.lines));
  const dwarven = compileFeature({ id: 'f-dd', name: 'Dwarven Durability', kind: 'feat', text: 'Increase your number of healing surges by two and your healing surge value by your Constitution modifier.', hasBuilderRules: true }, { level: 11, abilities: ctx.abilities });
  assert.equal(dwarven.verdict, 'automated');
  const item = compileFeature({ id: 'i-ff', name: 'Flickers of Faith', kind: 'itemProperty', text: 'Your number of healing surges increases by one.', hasBuilderRules: true }, { level: 4, abilities: ctx.abilities });
  assert.notEqual(item.verdict, 'automated', 'the builder does not stamp an item\'s Healing Surges statadd');
});

// ── 3. Wizard's Fury: "as a minor action once per turn, you can cast magic missile" ─────────────────────────────

const WIZARDS_FURY = {
  name: "Wizard's Fury", className: 'Wizard', keywords: ['Arcane', 'Force', 'Implement'], usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
  effectLine: 'Until the end of the encounter, as a minor action once per turn, you can cast magic missile.',
};
const MAGIC_MISSILE = {
  name: 'Magic Missile', className: 'Wizard', keywords: ['Arcane', 'Evocation', 'Force', 'Implement'], usage: 'At-Will', actionType: 'Standard action',
  attackType: 'Ranged 20', rangeLine: 'Ranged 20', target: 'One creature', computedAttackBonus: null, targetDefense: null,
  effectLine: '2 + Intelligence modifier force damage.Level 11: 3 + Intelligence modifier force damage.Level 21: 5 + Intelligence modifier force damage.',
};
// The Pre-Errata Classics homebrew pack's card (scripts/create-pre-errata-pack.mjs: the 2008 printing).
const MAGIC_MISSILE_PRE_ERRATA = {
  name: 'Magic Missile (Pre-Errata)', className: 'Wizard', keywords: ['Arcane', 'Force', 'Implement'], usage: 'At-Will', actionType: 'Standard Action',
  attackType: 'Ranged 20', rangeLine: 'Ranged 20', target: 'One creature', attackLine: 'Intelligence vs. Reflex', targetDefense: 'Reflex', computedAttackBonus: 6,
  hitLine: '2d4 + Intelligence modifier force damage.',
};

test("Wizard's Fury compiles to a grant of the user's own magic missile at a minor action, once per turn, for the encounter", () => {
  const c = compile(WIZARDS_FURY);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.effect, [{ kind: 'grantedAction', action: 'minor', power: 'magic missile', effects: [], duration: 'encounter', oncePerTurn: true, who: 'self' }]);
});

test('the grant reads a named card only: "one of your at-will arcane attack powers" and second wind are not it', () => {
  const vague = compile({ name: 'Vague', usage: 'Daily', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
    effectLine: 'Until the end of the encounter, as a minor action once per turn, you can use one of your at-will arcane attack powers.' });
  assert.ok(!vague.def.effect.some(e => e.kind === 'grantedAction' && e.power), JSON.stringify(vague.def.effect));
  const wind = compile({ name: 'Frantic', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
    effectLine: 'Until the end of your turn, you can use your second wind as a minor action.' });
  assert.ok(!wind.def.effect.some(e => e.kind === 'grantedAction' && e.power), JSON.stringify(wind.def.effect));
});

function furyTable(missile: ReturnType<typeof compile>['def'] | null) {
  const fury = compile(WIZARDS_FURY).def;
  const r = runner(encounter({
    combatants: [
      pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', abilities: { str: 8, con: 12, dex: 14, int: 18, wis: 12, cha: 10 }, powers: missile ? [missile, fury] : [fury] }),
      monster('foe', { pos: { x: 8, y: 2, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  return { r, fury };
}

test("Wizard's Fury in play: magic missile goes on the bar at a minor action, once per turn, and the standard action stays", () => {
  const missile = compile(MAGIC_MISSILE).def;
  const { r, fury } = furyTable(missile);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: fury.id, targetIds: [] });
  const copy = r.at('wiz').powers.find(p => p.def.granted && /^Magic Missile/.test(p.def.name));
  assert.ok(copy, r.at('wiz').powers.map(p => p.def.name).join(', '));
  assert.equal(copy.def.action, 'minor');
  assert.equal(copy.def.oncePerTurn, true);
  // The fury spent this turn's minor action; next turn the missile is a minor action and the standard is still there.
  r.untilTurn('foe'); r.untilTurn('wiz');
  const shot = r.do({ type: 'UsePower', actorId: 'wiz', powerId: copy.def.id, targetIds: ['foe'] });
  assert.equal(evs(shot, 'DamageApplied').find(d => d.targetId === 'foe')?.amount, 2 + 4);
  assert.equal(r.at('wiz').actions.standard, 1, 'the standard action is untouched');
  assert.equal(r.at('wiz').actions.minor, 0, 'the missile spent the minor action');
  const again = r.check({ type: 'UsePower', actorId: 'wiz', powerId: copy.def.id, targetIds: ['foe'] });
  assert.equal(again.legal, false);
  // The printed card is still the standard-action at-will it was.
  assert.equal(r.check({ type: 'UsePower', actorId: 'wiz', powerId: missile.id, targetIds: ['foe'] }).legal, true);
});

test("Wizard's Fury resolves to the Pre-Errata Classics card when that is the wizard's magic missile", () => {
  const pre = compile(MAGIC_MISSILE_PRE_ERRATA).def;
  const { r, fury } = furyTable(pre);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: fury.id, targetIds: [] });
  const copy = r.at('wiz').powers.find(p => p.def.granted);
  assert.ok(copy);
  assert.equal(copy.def.name, "Magic Missile (Pre-Errata) (Wizard's Fury)");
  assert.equal(copy.def.attack?.vs, 'ref', 'the 2008 card keeps its attack roll');
  r.untilTurn('foe'); r.untilTurn('wiz');
  r.d20(18).die(4, 3, 2);
  const shot = r.do({ type: 'UsePower', actorId: 'wiz', powerId: copy.def.id, targetIds: ['foe'] });
  assert.equal(evs(shot, 'DamageApplied').find(d => d.targetId === 'foe')?.amount, 3 + 2 + 4);
});

test("Wizard's Fury with no magic missile on the bar grants nothing and says so", () => {
  const { r, fury } = furyTable(null);
  const events = r.do({ type: 'UsePower', actorId: 'wiz', powerId: fury.id, targetIds: [] });
  assert.ok(!r.at('wiz').powers.some(p => p.def.granted));
  assert.ok(evs(events, 'NotAutomated').some(n => /no magic missile power/.test(n.text)), JSON.stringify(evs(events, 'NotAutomated')));
});

test('Curse of the Bloody Fangs: the minor-action permission with an unread clock deals nothing on use and is reported whole', () => {
  const c = compile({
    name: 'Curse of the Bloody Fangs', className: 'Warlock (Fey)', keywords: ['Arcane', 'Implement'], usage: 'Daily', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
    attackLine: 'Charisma vs. Reflex', targetDefense: 'Reflex', hitLine: '3d10 + Charisma modifier damage.', missLine: 'Half damage.',
    effectLine: 'The target is subjected to bloody fangs (save ends). Until the effect ends, you can use a minor action once per round, starting on your next turn, to deal 1d10 damage to the target and each of your enemies adjacent to it.',
  });
  assert.ok(!c.def.effect.some(e => e.kind === 'damage'), JSON.stringify(c.def.effect));
  assert.ok(c.notAutomated.some(n => /^Until the effect ends, you can use a minor action once per round, starting on your next turn, to deal 1d10/.test(n)), c.notAutomated.join(' | '));
});

// ── 3b. A card that names its CHILD card: "Until the stance ends, you can use the Steel Unity Attack power" ───────

const MOUNTAINS_THUNDER = {
  name: "Form of Mountain's Thunder", className: 'Warden', keywords: ['Lightning', 'Polymorph', 'Primal', 'Thunder'], usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
  effectLine: "You assume the guardian form of mountain's thunder until the end of the encounter. While you are in this form, you gain resist 3 to all damage and a +1 bonus to AC. Once per round when you hit an enemy with a melee attack, each enemy marked by you takes thunder damage equal to your Strength modifier.\r\rOnce during this encounter, you can use the Form of Mountain's Thunder Attack power while you are in this form.",
};
const MOUNTAINS_THUNDER_ATTACK = {
  name: "Form of Mountain's Thunder Attack", keywords: ['Lightning', 'Polymorph', 'Primal', 'Thunder', 'Weapon'], usage: 'Encounter', attackType: 'Close burst 1', rangeLine: 'Close burst 1',
  target: 'Each enemy you can see in burst', attackLine: 'Strength vs. Reflex', targetDefense: 'Reflex', hitLine: '1[W] + Strength modifier thunder damage, and you knock the target prone.', missLine: 'Half damage.',
  effectLine: 'Each enemy marked by you takes lightning damage equal to your Strength modifier.',
  requirementLine: "The Form of Mountain's Thunder power must be active in order to use this power.",
};

test("childCardPointer: the parent's sentence names the child on the bar, gated by the parent's form — the engine's to judge", () => {
  const parent = compile(MOUNTAINS_THUNDER).def;
  const child = compile(MOUNTAINS_THUNDER_ATTACK).def;
  assert.deepEqual(child.requires, { kind: 'self.powerActive', power: "Form of Mountain's Thunder" });
  const note = parent.notAutomated?.find(n => /you can use the Form of Mountain's Thunder Attack power/.test(n));
  assert.ok(note, JSON.stringify(parent.notAutomated));
  assert.deepEqual(childCardPointer(note, parent, [parent, child]), { child, judged: 'engine' });
  // Not on the bar → no reading; an at-will child does not answer "Once during this encounter".
  assert.equal(childCardPointer(note, parent, [parent]), null);
  assert.equal(childCardPointer(note, parent, [parent, { ...child, usage: { kind: 'atWill' } }]), null);
  // A child gated by a different card is not this parent's.
  assert.equal(childCardPointer(note, parent, [parent, { ...child, requires: { kind: 'self.powerActive', power: 'Something Else' } }]), null);
});

test('childCardPointer: a parent that neither enters a stance nor places anything leaves the gate to the seat; extra conditions are not read', () => {
  const parent = compile({ name: 'Echoing Boom', usage: 'Daily', attackType: 'Close blast 3', rangeLine: 'Close blast 3', target: 'Each creature in the blast', attackLine: 'Constitution vs. Fortitude', targetDefense: 'Fortitude', hitLine: '2d8 + Constitution modifier thunder damage.', effectLine: 'Until the end of your next turn, you can use the Echoing Boom Attack power.' }).def;
  const child = compile({ name: 'Echoing Boom Attack', usage: 'Encounter', attackType: 'Close blast 3', rangeLine: 'Close blast 3', target: 'Each creature in the blast', attackLine: 'Constitution vs. Fortitude', targetDefense: 'Fortitude', hitLine: '1d8 thunder damage.', requirementLine: 'The power Echoing Boom must be active in order to use this power.' }).def;
  // 0.8.351 (O-GRAMMAR-B item 3): moved by design — the parent's window is now kept by the engine (a marker on the user that
  // `self.powerActive` reads), so the line is the engine's, not the seat's switch.
  assert.equal(childCardPointer('Until the end of your next turn, you can use the Echoing Boom Attack power', parent, [parent, child])?.judged, 'engine');
  assert.equal(childCardPointer('Until the mark ends, you can use the Echoing Boom Attack power against the target', parent, [parent, child]), null);
  assert.equal(childCardPointer('Until the stance ends, as an immediate reaction when an enemy within 5 squares of you moves, you can use the Echoing Boom Attack power', parent, [parent, child]), null);
});

// ── 4. Swordmage Warding: the AC is the stamp's; no switch over it ─────────────────────────────────────────────

const WARDING = 'While you are conscious and wielding either a light blade or a heavy blade, you maintain a field of magical force around you.\rThis field provides a +1 bonus to AC, or a +3 bonus if you are wielding a blade in one hand and have your other hand free (not carrying a shield, an off-hand weapon, a two-handed weapon, or anything else).';
const swordmageCtx = (featNames: string[] = []) => ({ level: 3, abilities: ctx.abilities, className: 'swordmage', featNames });

test('Swordmage Warding: the AC bonus is the stamp\'s — no +1 AC switch over the saved AC; the unconscious end stays a note', () => {
  const c = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_629', name: 'Swordmage Warding', kind: 'classFeature', text: WARDING, hasBuilderRules: true }, swordmageCtx());
  assert.equal(c.via, 'override');
  assert.deepEqual(c.modifiers, [], 'no defense modifier the seat could switch on over the stamped AC');
  assert.ok(c.lines.some(l => l.verdict === 'automated' && /saved AC carries the field/.test(l.text)));
  const noted = c.lines.filter(l => l.verdict === 'noted');
  assert.equal(noted.length, 1);
  assert.match(noted[0].text, /ends while you are unconscious/);
});

test('Swordmage Warding with Immortal Warding: the field stays while unconscious, as the saved AC does — nothing noted', () => {
  const c = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_629', name: 'Swordmage Warding', kind: 'classFeature', text: WARDING, hasBuilderRules: true }, swordmageCtx(['immortal warding']));
  assert.equal(c.verdict, 'automated');
});

test('Greater Swordmage Warding: its +1 to all defenses is on the saved defenses, not a switch', () => {
  const g = compileFeature({ id: 'g', name: 'Greater Swordmage Warding', kind: 'feat', text: 'While your Swordmage Warding is active, you gain a +1 feat bonus to all defenses.At 21st level, this bonus increases to +2.', hasBuilderRules: true }, { ...swordmageCtx(), level: 12 });
  assert.equal(g.verdict, 'automated');
  assert.deepEqual(g.modifiers, []);
});

// ── 5. Challenge-Seeking Weapon: "You deal 1d6 extra damage when you hit enemies that are at maximum hit points" ────

const CHALLENGE_SEEKING = 'You deal 1d6 extra damage when you hit enemies that are at maximum hit points with this weapon.';

test('Challenge-Seeking Weapon: the hit printed after its extra damage is a hit trigger on a target at full hit points', () => {
  const c = compileFeature({ id: 'csw', name: 'Challenge-Seeking Weapon +1', kind: 'itemProperty', text: CHALLENGE_SEEKING, hasBuilderRules: false }, { level: 3, abilities: ctx.abilities });
  assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
  assert.equal(c.triggers.length, 1);
  const t = c.triggers[0];
  assert.equal(t.when, 'hit');
  assert.deepEqual(t.filter?.otherIs, { kind: 'target.atFullHp' });
  assert.equal(t.filter?.weaponOnly, true);
  const dmg = t.then.effects?.[0];
  assert.ok(dmg && dmg.kind === 'damage' && dmg.damage.extra && dmg.damage.dice === '1d6');
  // A clock printed after the hit belongs to the bonus, not the hit: not this reading.
  const clocked = compileFeature({ id: 'mt', name: 'Clocked', kind: 'feat', text: 'You deal 1d6 extra damage when you hit an enemy until the end of your next turn.', hasBuilderRules: false }, { level: 3, abilities: ctx.abilities });
  assert.notEqual(clocked.verdict, 'automated');
});

test('Challenge-Seeking Weapon in play: 1d6 more on a target at full hit points, nothing more on a hurt one', () => {
  const c = compileFeature({ id: 'csw', name: 'Challenge-Seeking Weapon +1', kind: 'itemProperty', text: CHALLENGE_SEEKING, hasBuilderRules: false }, { level: 3, abilities: ctx.abilities });
  const swing = mba(10, '1d8+4');
  const r = runner(encounter({
    combatants: [
      // 0.8.330 (lane pn-wrong-auto-3): "with this weapon" is the weapon the enchantment rides — seated on the longsword.
      pc('art', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [swing], triggers: c.triggers, weapon: { ...longsword, enchantmentName: 'Challenge-Seeking Weapon +1' } }),
      monster('fresh', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 60 }),
      monster('hurt', { pos: { x: 3, y: 4, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  r.at('hurt').hp = 50;
  r.d20(15).die(8, 5).die(6, 4);
  const first = r.do({ type: 'UsePower', actorId: 'art', powerId: swing.id, targetIds: ['fresh'] });
  assert.equal(evs(first, 'DamageApplied').filter(d => d.targetId === 'fresh').reduce((s, d) => s + d.amount, 0), 5 + 4 + 4);
  r.untilTurn('fresh'); r.untilTurn('art');
  r.d20(15).die(8, 5).die(6, 4);
  const second = r.do({ type: 'UsePower', actorId: 'art', powerId: swing.id, targetIds: ['hurt'] });
  assert.equal(evs(second, 'DamageApplied').filter(d => d.targetId === 'hurt').reduce((s, d) => s + d.amount, 0), 5 + 4);
});

// ── 6a. Rousing Assault: "+ Charisma to the hit points restored with any warlord healing power … before the end of your next turn" ──

const ROUSING_ASSAULT = {
  name: 'Rousing Assault', className: 'Warlord', keywords: ['Martial', 'Weapon'], usage: 'At-Will', attackLine: 'Strength vs. AC',
  hitLine: '1[W] + Strength modifier damage, and you add your Charisma modifier to the hit points restored with any warlord healing power you use before the end of your next turn.Increase damage to 2[W] + Strength modifier at 21st level.',
};

test('Rousing Assault: the hit lays a timed healing modifier (+Cha) on the warlord, scoped to its warlord healing powers', () => {
  const c = compile(ROUSING_ASSAULT, { abilities: { ...ctx.abilities, cha: 16 } });
  assert.deepEqual(c.notAutomated, []);
  const m = c.def.hit.find(e => e.kind === 'modifier');
  assert.ok(m && m.kind === 'modifier');
  assert.equal(m.modifier.applies, 'healing');
  assert.equal(m.modifier.value, 3);
  assert.deepEqual(m.modifier.predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['healing'] }, { kind: 'power.class', any: ['warlord'] }] });
  assert.equal(m.duration, 'eont');
  assert.equal(m.who, 'self');
});

test('Rousing Assault in play: after the hit, a warlord healing power restores Charisma more; a hit that misses adds nothing', () => {
  const assault = compile(ROUSING_ASSAULT, { abilities: { ...ctx.abilities, cha: 16 } }).def;
  const word = power({ name: 'Inspiring Word', className: 'warlord', keywords: ['healing', 'martial'], action: 'minor', usage: { kind: 'encounter' },
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'heal', surge: true, who: 'target' }] });
  const r = runner(encounter({
    combatants: [
      pc('lord', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, className: 'warlord', maxHp: 40, surgeValue: 10, abilities: { str: 16, con: 12, dex: 10, int: 12, wis: 10, cha: 16 }, powers: [assault, word] }),
      monster('foe', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 80 }),
    ],
  }));
  r.start();
  r.at('lord').hp = 20;
  r.d20(15).die(8, 4);
  r.do({ type: 'UsePower', actorId: 'lord', powerId: assault.id, targetIds: ['foe'] });
  const healed = r.do({ type: 'UsePower', actorId: 'lord', powerId: word.id, targetIds: ['lord'] });
  assert.equal(evs(healed, 'Healed').find(h => h.targetId === 'lord')?.amount, 10 + 3, JSON.stringify(evs(healed, 'Healed')));
});

// ── 6b. Amulet of Life: "Trigger: you spend a healing surge. Effect: You can spend an additional healing surge." ──────

test('"You can spend an additional healing surge" is one more surge spent; on a feature the seat is asked, never spent by itself', () => {
  const amulet = compile({ name: 'Amulet of Life +1 (power)', keywords: ['Healing'], usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal',
    target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'Use this power when you spend a healing surge.', effectLine: 'You can spend an additional healing surge.' });
  assert.deepEqual(amulet.notAutomated, []);
  assert.equal(amulet.def.trigger?.when, 'spentHealingSurge');
  assert.ok(amulet.def.trigger?.then.effects?.some(e => e.kind === 'heal' && e.surge), JSON.stringify(amulet.def.trigger));
  const knight = compileFeature({ id: 'rk', name: 'Relentless Knight', kind: 'classFeature', text: 'When you use your second wind, you can spend an additional healing surge.', hasBuilderRules: false }, { level: 3, abilities: ctx.abilities });
  assert.equal(knight.triggers[0].when, 'usedSecondWind');
  assert.equal(knight.triggers[0].auto, false);
  assert.equal(knight.triggers[0].offer, true);
});

test('Amulet of Life in play: second wind spends a surge, the amulet spends one more and heals its value', () => {
  const amulet = compile({ name: 'Amulet of Life +1 (power)', keywords: ['Healing'], usage: 'Encounter', actionType: 'Free Action', attackType: 'Personal', rangeLine: 'Personal',
    target: null, computedAttackBonus: null, targetDefense: null, triggerLine: 'Use this power when you spend a healing surge.', effectLine: 'You can spend an additional healing surge.' }).def;
  const r = runner(encounter({
    combatants: [
      pc('sm', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, surges: 8, surgeValue: 10, powers: [mba(8), amulet] }),
      monster('foe', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  r.at('sm').hp = 5;
  r.do({ type: 'SecondWind', actorId: 'sm' });
  assert.equal(r.at('sm').surges, 6, 'two surges spent');
  assert.equal(r.at('sm').hp, 5 + 10 + 10);
  assert.equal(r.at('sm').powers.find(p => p.def.id === amulet.id)?.expended, true);
});

// ── 6c. Breath of Chaos: "If the target is marked by you, it takes 1d6 extra damage" ──────────────────────────────

test('Breath of Chaos: "if the target is marked by you" is the user\'s own mark', () => {
  const c = compile({ name: 'Breath of Chaos', className: 'Warden', keywords: ['Primal', 'Weapon'], attackType: 'Close blast 2', rangeLine: 'Close blast 2', target: 'Each enemy in blast',
    attackLine: 'Strength vs. Fortitude', targetDefense: 'Fortitude', hitLine: '1[W] damage, and you slide the target 1 square. If the target is marked by you, it takes 1d6 extra damage.',
    effectLine: 'You become insubstantial until the start of your next turn, and you can shift up to your speed to any unoccupied square adjacent to the blast.' });
  assert.deepEqual(c.notAutomated, []);
  const gate = c.def.hit.find(e => e.kind === 'when');
  assert.ok(gate && gate.kind === 'when');
  assert.deepEqual(gate.predicate, { kind: 'target.markedByMe' });
});

// ── 6d. Duelist's Assault: the +4 counts only against a target with no creature adjacent to it but you ─────────────

test("Duelist's Assault: the trailing \"against a target that has no creatures adjacent to it other than you\" joins the bonus's predicate", () => {
  const c = compile({ name: "Duelist's Assault", className: 'Fighter', keywords: ['Martial', 'Stance'], usage: 'At-Will', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal',
    target: null, computedAttackBonus: null, targetDefense: null,
    effectLine: "You assume the duelist's assault stance. Until the stance ends, you gain a +4 power bonus to melee weapon damage rolls with basic attacks against a target that has no creatures adjacent to it other than you.Level 11: +6 power bonus.Level 21: +8 power bonus." });
  assert.deepEqual(c.notAutomated, []);
  const m = c.def.effect.find(e => e.kind === 'modifier');
  assert.ok(m && m.kind === 'modifier' && m.modifier.predicate.kind === 'and');
  assert.ok(m.modifier.predicate.all.some(p => p.kind === 'target.isolated'), JSON.stringify(m.modifier.predicate));
  assert.ok(m.modifier.predicate.all.some(p => p.kind === 'basic'));
});

// ── 6e. Form of Mountain's Thunder: the form's hit trigger rides the form ───────────────────────────────────────

test("Form of Mountain's Thunder: \"Once per round when you hit an enemy with a melee attack, each enemy marked by you takes thunder damage equal to your Strength modifier\" is the form's trigger", () => {
  const c = compile(MOUNTAINS_THUNDER);
  const g = c.def.effect.find(e => e.kind === 'grantTrigger');
  assert.ok(g && g.kind === 'grantTrigger', JSON.stringify(c.def.effect));
  assert.equal(g.duration, 'stance');
  assert.equal(g.trigger.when, 'hit');
  assert.deepEqual(g.trigger.filter, { attackKind: ['melee'], oncePerRound: true });
  assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { ability: 'str', type: ['thunder'], auto: true }, who: 'eachEnemyMarkedBySelf' }]);
  assert.ok(!c.notAutomated.some(n => /Once per round when you hit/.test(n)), c.notAutomated.join(' | '));
});

test("Form of Mountain's Thunder in play: in the form, a melee hit deals Strength thunder to each enemy the warden marked, once per round", () => {
  const form = compile(MOUNTAINS_THUNDER).def;
  const swing = mba(10, '1d8+4');
  const mark = power({ name: 'Mark', action: 'free', usage: { kind: 'atWill' }, area: { kind: 'closeBurst', size: 5 }, targets: { count: 'each', filter: 'enemy' }, effect: [{ kind: 'mark', duration: 'encounter', who: 'eachTarget' }] });
  const r = runner(encounter({
    combatants: [
      pc('wd', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, className: 'warden', abilities: { str: 18, con: 14, dex: 10, int: 10, wis: 12, cha: 8 }, powers: [swing, form, mark] }),
      monster('a', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 60 }),
      monster('b', { pos: { x: 6, y: 3, elev: 0 }, maxHp: 60 }),
    ],
  }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'wd', powerId: mark.id, targetIds: ['a', 'b'] });
  r.do({ type: 'UsePower', actorId: 'wd', powerId: form.id, targetIds: [] });
  r.d20(15).die(8, 4);
  const hit = r.do({ type: 'UsePower', actorId: 'wd', powerId: swing.id, targetIds: ['a'] });
  const toB = evs(hit, 'DamageApplied').filter(d => d.targetId === 'b');
  assert.equal(toB.length, 1, JSON.stringify(evs(hit, 'DamageApplied')));
  assert.equal(toB[0].amount, 4);
});

// ── 7. The residual: Balance of Nature's prose; Alertness's "You cannot be surprised" ───────────────────────────

test('Balance of Nature: the druid\'s flavor and its power-selection rule have no play effect', () => {
  const c = compileFeature({ id: 'bon', name: 'Balance of Nature', kind: 'classFeature', hasBuilderRules: false,
    text: 'Some druids favor being in beast form, while others prefer being in humanoid form. However, just as druids seek balance in the world between divine and primordial forces, druids pursue balance within their own minds and bodies.You begin with three at-will attack powers. Throughout your career, at least one of those powers, and no more than two, must have the beast form keyword. By this means, you have access to useful attacks in either beast form or humanoid form.' },
  { level: 3, abilities: ctx.abilities });
  assert.equal(c.verdict, 'noPlayEffect', JSON.stringify(c.lines.map(l => [l.verdict, l.family, l.note])));
});

test('Alertness: "You cannot be surprised." is an immunity to the surprised condition (Wary Hunter: "You are never surprised.")', () => {
  for (const text of ['You cannot be surprised. Also, you gain a +2 feat bonus to Perception checks.', 'You are never surprised.']) {
    const c = compileFeature({ id: 'al', name: 'Alertness', kind: 'feat', text, hasBuilderRules: true }, { level: 3, abilities: ctx.abilities });
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.immune, ['surprised']);
  }
});

test('Alertness in play: a creature immune to surprise is not among the surprised, and with nobody surprised there is no surprise round', () => {
  const garrison = (orcImmune: boolean) => {
    const r = runner(encounter({
      battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, ...(orcImmune ? { passives: { immune: ['surprised'] } } : {}) }),
        monster('gob', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
      ],
    }));
    r.start();
    r.d20(18);
    return { r, events: r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] }) };
  };
  const plain = garrison(false);
  assert.deepEqual(evs(plain.events, 'Surprise')[0]?.surprisedIds, ['orc', 'gob']);
  const alert = garrison(true);
  assert.deepEqual(evs(alert.events, 'Surprise')[0]?.surprisedIds, ['gob']);
  assert.ok(!alert.r.at('orc').conditions.some(c => c.kind === 'surprised'));
  // Nobody unaware: no surprise round at all.
  const r = runner(encounter({
    battlefield: arena(12, 12, { rooms: [{ id: 'lair', cells: rect(4, 1, 10, 10), status: 'held', members: [] }] }),
    combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false, passives: { immune: ['surprised'] } }),
    ],
  }));
  r.start();
  r.d20(18);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
  assert.equal(evs(events, 'Surprise').length, 0);
  assert.equal(r.state.phase, 'combat');
});

// ── 8. Down the seated list: Powerful Warning, Inspiring Shot, Thunder of Judgment ─────────────────────────────

test('Powerful Warning: on a card whose trigger names an attack, "against the attack" is the triggering attack, spent by it', () => {
  const c = compile({ name: 'Powerful Warning', className: 'Warlord', keywords: ['Martial'], usage: 'Encounter', actionType: 'Immediate Interrupt', attackType: 'Close burst 5', rangeLine: 'Close burst 5',
    target: 'The triggering ally in burst', computedAttackBonus: null, targetDefense: null, triggerLine: 'An ally within 5 squares of you is hit by an enemy',
    effectLine: 'The target gains a +2 power bonus to all defenses against the attack. The target can make a melee basic attack against the enemy as a free action.' });
  assert.ok(!c.notAutomated.some(n => /against the attack/.test(n)), c.notAutomated.join(' | '));
  const b = c.def.effect.find(e => e.kind === 'defenseBonus');
  assert.ok(b && b.kind === 'defenseBonus');
  assert.deepEqual(b.against, { from: 'triggering' });
  assert.equal(b.oneUse, true);
  // A card with no trigger keeps "against the attack" unread.
  const plain = compile({ name: 'Plain', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal', target: null, computedAttackBonus: null, targetDefense: null,
    effectLine: 'You gain a +2 power bonus to all defenses against the attack.' });
  assert.ok(plain.notAutomated.some(n => /against the attack/.test(n)), plain.notAutomated.join(' | '));
});

test('Inspiring Shot: "your healing powers restore additional hit points equal to your Intelligence or Wisdom modifier" for the encounter', () => {
  const c = compile({ name: 'Inspiring Shot', className: 'Warlord', keywords: ['Martial', 'Reliable', 'Weapon'], usage: 'Daily', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', attackLine: 'Strength vs. AC',
    hitLine: '3[W] + Strength modifier damage. Until the end of the encounter, your healing powers restore additional hit points equal to your Intelligence modifier or Wisdom modifier.' },
  { abilities: { ...ctx.abilities, int: 12, wis: 17 } });
  assert.deepEqual(c.notAutomated, []);
  const m = c.def.hit.find(e => e.kind === 'modifier');
  assert.ok(m && m.kind === 'modifier');
  assert.equal(m.modifier.applies, 'healing');
  assert.equal(m.modifier.value, 3, 'the higher of Int +1 and Wis +3');
  assert.equal(m.duration, 'encounter');
});

const THUNDER_OF_JUDGMENT = {
  name: 'Thunder of Judgment', className: 'Invoker', keywords: ['Divine', 'Implement', 'Thunder'], attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One, two, or three creatures',
  attackLine: 'Wisdom vs. Fortitude', targetDefense: 'Fortitude', computedDamageExpression: '1d6+4',
  hitLine: '1d6 + Wisdom modifier thunder damage, or 2d6 + Wisdom modifier thunder damage if you target only one creature. In addition, the target is dazed until the end of your next turn.',
};

test('Thunder of Judgment: "or 2d6 + Wisdom modifier thunder damage if you target only one creature" is a dice alternate on the hit', () => {
  const c = compile(THUNDER_OF_JUDGMENT);
  assert.deepEqual(c.notAutomated, []);
  const d = c.def.hit.find(e => e.kind === 'damage');
  assert.ok(d && d.kind === 'damage');
  assert.deepEqual(d.damage.alternates, [{ predicate: { kind: 'self.targetCount', min: 1, max: 1 }, dice: '2d6+4' }]);
  // A different ability in the alternative: merged with the sheet-lines lane's reader (compilePcPower, the "X damage,
  // or Y damage if …" alternates), which rebases onto the sheet number with `rebaseSheetDamage` — the ability's own
  // modifier is recomputed from the hero's scores, so the alternative is read, not noted.
  const other = compile({ ...THUNDER_OF_JUDGMENT, name: 'Other', hitLine: '1d6 + Wisdom modifier thunder damage, or 2d6 + Charisma modifier thunder damage if you target only one creature.' });
  assert.ok(!other.notAutomated.some(n => /^or 2d6/.test(n)), other.notAutomated.join(' | '));
  const od = other.def.hit.find(e => e.kind === 'damage');
  assert.ok(od && od.kind === 'damage');
  assert.match(od.damage.alternates?.[0]?.dice ?? '', /^2d6([+-]\d+)?$/);
});

test('Thunder of Judgment in play: one target rolls 2d6, two targets roll 1d6 each', () => {
  const tj = compile(THUNDER_OF_JUDGMENT).def;
  const roll = (ids: string[]) => {
    const r = runner(encounter({ combatants: [
      pc('inv', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [tj] }),
      monster('a', { pos: { x: 6, y: 2, elev: 0 }, maxHp: 60 }), monster('b', { pos: { x: 6, y: 4, elev: 0 }, maxHp: 60 }),
    ] }));
    r.start();
    r.d20(18, 18).die(6, 3, 3, 3, 3);
    return evs(r.do({ type: 'UsePower', actorId: 'inv', powerId: tj.id, targetIds: ids }), 'DamageApplied').map(d => d.amount);
  };
  assert.deepEqual(roll(['a']), [3 + 3 + 4]);
  assert.deepEqual(roll(['a', 'b']), [3 + 4, 3 + 4]);
});
