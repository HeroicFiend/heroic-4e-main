/**
 * 0.8.351 (lane O-ITEMS) — the named lines still by hand after 0.8.349: Twinned Spell, Defiling Recovery, Brand of Death's
 * Gate; Gloves of Ice; Shadowdance Armor; Diamond Wand's power; Sonic Burst; Restorative Infusion; Inspiring Presence;
 * Skald's Armor. Card text as production prints it (https://heroic4e.com/api/entries/<id>, read 2026-11-05).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-items-1105-lines.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { PowerDef } from '../../src/combat/types.js';
import { arena, encounter, evs, mba, monster, pc, power, runner } from './harness.js';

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
// ID_FMP_POWER_12334 (Master Defiler Utility 12)
const DEFILING = { name: 'Defiling Recovery', keywords: ['Arcane'], usage: 'Encounter',
  triggerLine: 'You miss every target with an arcane encounter attack spell.', effectLine: 'The triggering power is not expended.' };
// ID_FMP_POWER_11446 (Runepriest Attack 29)
const BRAND = { name: "Brand of Death's Gate", keywords: ['Divine', 'Varies', 'Weapon'], usage: 'Daily', actionType: 'Standard action',
  attackType: 'Melee weapon', rangeLine: 'Melee weapon', target: 'One creature', attackLine: 'Strength vs. AC', targetDefense: 'AC', computedAttackBonus: 25,
  hitLine: '7[W] + Strength modifier necrotic or radiant damage.', missLine: 'Half damage.',
  effectLine: 'The first time you use this power each day, you regain the use of the power if it reduces the target to 0 hit points.' };

const bolt = (usage: 'atWill' | 'encounter', extra: Partial<PowerDef> = {}): PowerDef => power({
  name: usage === 'atWill' ? 'Magic Missile Probe' : 'Thunderwave Probe', keywords: ['arcane', 'force', 'implement'], usage: { kind: usage },
  area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 10, kind: 'ranged' },
  hit: [{ kind: 'damage', damage: { flat: 5, type: ['force'] } }], ...extra,
});

// ── 3. the triggering power's regains ───────────────────────────────────────────────────────────────────────────────

test('Twinned Spell: two heads (an arcane at-will hit or miss; an arcane encounter melee/ranged attack that hit nothing); regain then use the triggering power', () => {
  const c = compile(TWINNED);
  assert.deepEqual(c.notAutomated, []);
  const t = c.def.trigger!;
  assert.deepEqual({ when: t.when, filter: t.filter }, { when: 'afterAttack', filter: { keyword: ['arcane'], usage: ['atWill'] } });
  assert.deepEqual(t.also, [{ when: 'missedAll', who: 'self', filter: { attackKind: ['melee', 'ranged'], keyword: ['arcane'], usage: ['encounter'] } }]);
  assert.deepEqual(t.then.effects, [{ kind: 'regainPower', which: 'triggering', who: 'self' }, { kind: 'usePower', power: '$triggering' }]);
});

test('Defiling Recovery: an arcane encounter attack that missed every target; that power is not expended', () => {
  const c = compile(DEFILING);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual({ when: c.def.trigger?.when, filter: c.def.trigger?.filter }, { when: 'missedAll', filter: { keyword: ['arcane'], usage: ['encounter'] } });
});

test("Brand of Death's Gate: the refund on a kill, once a day — no longer \"regain ANY power\"", () => {
  const c = compile(BRAND);
  assert.deepEqual(c.notAutomated, []);
  assert.equal(c.def.notExpended, 'killOncePerDay');
  assert.ok(!c.def.effect.some(e => e.kind === 'regainPower'), JSON.stringify(c.def.effect));
});

test('in play: Twinned Spell — the at-will is made a second time against the same enemy, the encounter card spent', () => {
  const twin = compile(TWINNED).def;
  const mm = bolt('atWill');
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [mba(8), mm, twin] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.d20(15, 15);
  const events = r.do({ type: 'UsePower', actorId: 'wiz', powerId: mm.id, targetIds: ['orc'] });
  const rolls = evs(events, 'AttackResolved').filter(a => a.powerId === mm.id);
  assert.equal(rolls.length, 2, JSON.stringify(events.map(e => e.body.type)));
  assert.equal(r.at('orc').hp, 90);
  assert.equal(r.at('wiz').powers.find(p => p.def.id === twin.id)?.expended, true);
});

test('in play: Defiling Recovery — the missed encounter spell comes back, Defiling Recovery is spent', () => {
  const rec = compile(DEFILING).def;
  const wave = bolt('encounter');
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [mba(8), wave, rec] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 100, defenses: { ac: 30, fort: 30, ref: 30, will: 30 } }),
  ] }));
  r.start(); r.untilTurn('wiz');
  r.d20(2);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: wave.id, targetIds: ['orc'] });
  assert.equal(r.at('wiz').powers.find(p => p.def.id === wave.id)?.expended, false, 'the encounter spell is not expended');
  assert.equal(r.at('wiz').powers.find(p => p.def.id === rec.id)?.expended, true);
});

test("in play: Brand of Death's Gate — the first kill of the day keeps the daily; the second does not", () => {
  const brand = compile(BRAND).def;
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('rune', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'runepriest', powers: [mba(8), brand], actionPoints: 1 }),
    monster('orcA', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 5, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
    monster('orcB', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 5, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } }),
  ] }));
  r.start(); r.untilTurn('rune');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'rune', powerId: brand.id, targetIds: ['orcA'] });
  assert.ok(r.at('orcA').hp <= 0);
  assert.equal(r.at('rune').powers.find(p => p.def.id === brand.id)?.expended, false, 'kept on the first kill');
  r.do({ type: 'SpendActionPoint', actorId: 'rune' });
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'rune', powerId: brand.id, targetIds: ['orcB'] });
  assert.ok(r.at('orcB').hp <= 0);
  assert.equal(r.at('rune').powers.find(p => p.def.id === brand.id)?.expended, true, 'the second kill does not keep it');
});

// ── 4. Gloves of Ice; Shadowdance Armor ────────────────────────────────────────────────────────────────────────────

// ID_FMP_MAGIC_ITEM_6825
const GLOVES = { id: 'gloves', name: 'Gloves of Ice (epic tier)', level: 28, hasBuilderRules: false,
  fields: { Property: "Choose one: Your cold attacks gain a +4 bonus to damage rolls, or your cold attacks ignore 10 of the target's resistance to cold. You can switch between properties as a minor action.", 'Item Slot': 'Hands' } };
// ID_FMP_MAGIC_ITEM_7230
const SHADOWDANCE = { id: 'sd', name: 'Shadowdance Armor +1', enhancement: 1, level: 3, hasBuilderRules: true,
  fields: { Enhancement: '+1 AC', Property: "Your area and ranged attacks don't provoke opportunity attacks.",
    Power: 'Power (Daily): Free Action. Trigger: You move more than 3 squares. Effect: In bright light, your space and all adjacent squares become shrouded in dim light until the end of your next turn. If you were already in dim light, your space and all adjacent squares become dark, blocking line of sight, until the end of your next turn. You can see perfectly in this area of dim light or darkness.' } };
const ITEM_CTX = { level: 28, abilities: { str: 10, con: 10, dex: 10, int: 20, wis: 10, cha: 10 } };

test('Gloves of Ice: two modifiers held to the item\'s property, a minor-action card that switches it; nothing noted', () => {
  const c = compileItem(GLOVES, ITEM_CTX);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.property!.modifiers.map(m => [m.applies, m.value]), [['damage', 4], ['resistPierce', 10]]);
  const sw = c.powers[0].def;
  assert.equal(sw.action, 'minor');
  assert.equal(sw.effect[0].kind, 'choose');
});

function iceRun() {
  const c = compileItem(GLOVES, ITEM_CTX);
  const ray = power({ name: 'Ray of Frost Probe', keywords: ['arcane', 'cold', 'implement'], area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ref', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 20, type: ['cold'] } }] });
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('wiz', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'wizard', powers: [mba(8), ray, c.powers[0].def], modifiers: c.property!.modifiers, actionPoints: 1 }),
    monster('elemental', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200, passives: { resist: [{ type: 'cold', value: 15 }] } } as never),
  ] }));
  r.start(); r.untilTurn('wiz');
  return { r, ray, sw: c.powers[0].def };
}

test('in play: Gloves of Ice — +4 to the cold damage roll first; after the minor-action switch the elemental\'s resist 15 cold counts as 5', () => {
  const { r, ray, sw } = iceRun();
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: ray.id, targetIds: ['elemental'] });
  assert.equal(r.at('elemental').hp, 200 - (20 + 4 - 15), 'the bonus mode: 24 − 15');
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: sw.id });
  assert.ok(r.at('wiz').conditions.some(x => x.kind === 'custom' && x.data?.itemMode), 'switched');
  r.do({ type: 'SpendActionPoint', actorId: 'wiz' });
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'wiz', powerId: ray.id, targetIds: ['elemental'] });
  assert.equal(r.at('elemental').hp, 191 - (20 - 5), 'the pierce mode: 20 − (15 − 10)');
});

test('Shadowdance Armor: "more than 3 squares" is the trigger; the light decides the zone; nothing noted on the power', () => {
  const c = compileItem(SHADOWDANCE, ITEM_CTX);
  const d = c.powers[0].def;
  assert.deepEqual({ when: d.trigger?.when, filter: d.trigger?.filter }, { when: 'moved', filter: { movedAtLeast: 4 } });
  assert.deepEqual(d.trigger?.then.effects, [{ kind: 'lightShroud', duration: 'eont' }]);
  assert.ok(!c.notAutomated.some(n => /light|darkness|move more/i.test(n)), c.notAutomated.join(' | '));
});

function shadowRun(dim: boolean) {
  const armor = compileItem(SHADOWDANCE, ITEM_CTX).powers[0].def;
  const field = arena(16, 10, dim ? { concealment: ['7,4', '8,4', '6,4', '7,3', '7,5'] } : {});
  const r = runner(encounter({ battlefield: field, combatants: [
    pc('rogue', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, powers: [mba(8), armor], speed: 6 }),
    monster('orc', { pos: { x: 13, y: 4, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start(); r.untilTurn('rogue');
  r.do({ type: 'Move', actorId: 'rogue', path: [{ x: 3, y: 4 }, { x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 4 }] } as never);
  return { r, armor };
}

test('in play: Shadowdance Armor in bright light — a 5-square move leaves a zone of dim light on and around the rogue', () => {
  const { r, armor } = shadowRun(false);
  const z = r.state.zones.find(x => /dim light/.test(x.label));
  assert.ok(z, r.state.zones.map(x => x.label).join(','));
  // 0.8.353 (O-ITEMS2, plan decision 11): the shroud is dim LIGHT (concealment only from a viewer without low-light vision).
  assert.equal(z!.effects.light, 'dim');
  assert.ok(z!.cells.includes('7,4') && z!.cells.includes('8,5'), z!.cells.join(' '));
  assert.equal(r.at('rogue').powers.find(p => p.def.id === armor.id)?.expended, true);
});

test('in play: Shadowdance Armor in dim light — the zone is darkness (blocks sight, totally obscured), the rogue exempt', () => {
  const { r } = shadowRun(true);
  const z = r.state.zones.find(x => /darkness/.test(x.label));
  assert.ok(z, r.state.zones.map(x => x.label).join(','));
  assert.equal(z!.effects.blocksSight, true);
  assert.equal(z!.effects.exceptOwner, true);
});

// ── 5. Inspiring Presence: the ally's choice ────────────────────────────────────────────────────────────────────────

// ID_FMP_CLASS_FEATURE_32 (Warlord), as compendium and the 0.8.331 test print it.
const INSPIRING_PRESENCE = 'When an ally who can see you spends an action point to take an extra action, that ally also regains hit points equal to one-half your level + your Charisma modifier.\rIf the ally can see multiple warlord allies who have this class feature, the ally regains hit points from only one of them (the ally\'s choice).';
const presence = (level: number, cha: number) => compileFeature(
  { id: 'ID_FMP_CLASS_FEATURE_32', name: 'Inspiring Presence', kind: 'classFeature', text: INSPIRING_PRESENCE, hasBuilderRules: false, level: 1, owner: null },
  { level, abilities: { str: 14, con: 12, dex: 10, int: 12, wis: 10, cha }, className: 'warlord' },
);

function presenceRun() {
  const r = runner(encounter({
    options: { autoPlayerReactions: false, reactionWindowMs: 0 },
    combatants: [
      pc('ally', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, actionPoints: 1, maxHp: 60, controller: 'player:a' }),
      pc('wl1', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, className: 'warlord', triggers: presence(6, 14).triggers }),
      pc('wl2', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 4, className: 'warlord', triggers: presence(6, 20).triggers }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 1 }),
    ],
  }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 30, type: [] } } });
  r.do({ type: 'SpendActionPoint', actorId: 'ally' });
  return r;
}

test("in play: Inspiring Presence beside two warlords — the ally's seat is asked whose heal; the larger first; taking the other heals only it", () => {
  const r = presenceRun();
  const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'ally');
  assert.ok(d && d.kind === 'chooseEffect', r.state.pendingDecisions.map(x => x.kind).join(','));
  assert.deepEqual(d.options.map(o => o.label), ["wl2's Inspiring Presence: regain 8 hit points", "wl1's Inspiring Presence: regain 5 hit points"]);
  assert.equal(r.at('ally').hp, 30, 'nothing healed while the seat is asked');
  r.do({ type: 'ChooseEffect', actorId: 'ally', decisionId: d.id, option: '1' });
  assert.equal(r.at('ally').hp, 35, "wl1's 3 + 2, and not wl2's as well");
});

test('in play: Inspiring Presence — the window lapsing takes the larger heal (the automatic path)', () => {
  const r = presenceRun();
  const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'ally')!;
  r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
  assert.equal(r.at('ally').hp, 38);
});

// ── 5. Skald's Armor: the seat picks the creature, an ally too ───────────────────────────────────────────────────────

// ID_FMP_MAGIC_ITEM_4736 (Skald's Armor +1)
const SKALDS_ARMOR = { id: 'skald', name: "Skald's Armor +1", enhancement: 1, level: 3, hasBuilderRules: true,
  fields: { Power: 'Power (Daily): Immediate Interrupt. Trigger: An enemy targets you with a melee attack. Effect: The triggering enemy instead targets a creature of your choice adjacent to you.',
    Property: 'You gain a +2 item bonus to Bluff checks and Diplomacy checks.', Enhancement: '+1 AC', Armor: 'Leather, chain' } };

function skaldRun() {
  const armor = compileItem(SKALDS_ARMOR, { level: 10, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 } }).powers[0].def;
  const r = runner(encounter({ options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
    pc('bard', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 40, controller: 'player:b', powers: [mba(8), armor], defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    pc('warden', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 2, maxHp: 60, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    monster('orcA', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 20, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
    monster('orcB', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 40, defenses: { ac: 14, fort: 14, ref: 14, will: 14 } }),
  ] }));
  r.start(); r.untilTurn('orcA');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'orcA', powerId: r.at('orcA').powers[0].def.id, targetIds: ['bard'] });
  return { r, armor };
}

test("in play: Skald's Armor — one option per creature beside the bard (the orc first, the ally too); the seat re-aims the swing at the warden", () => {
  const { r, armor } = skaldRun();
  const win = r.state.pendingDecisions.find(d => d.forId === 'bard' && 'options' in d) as { id: string; options: Array<{ powerId: string; redirectTo?: string; label: string }> } | undefined;
  assert.ok(win, r.state.pendingDecisions.map(d => d.kind).join(','));
  assert.deepEqual(win.options.filter(o => o.powerId === armor.id).map(o => o.redirectTo), ['orcB', 'warden']);
  r.do({ type: 'Interrupt', actorId: 'bard', decisionId: win.id, powerId: armor.id, targetIds: ['warden'] });
  assert.equal(r.at('bard').hp, 40, 'the bard takes nothing');
  assert.equal(r.at('orcB').hp, 40);
  assert.ok(r.at('warden').hp < 60, 'the warden takes the swing');
});

// ── 5. Restorative Infusion: "any number" of the temporary hit points ───────────────────────────────────────────────

// ID_FMP_POWER_4202 (Artificer Utility 2)
const RESTORATIVE_INFUSION = { name: 'Restorative Infusion', className: 'Artificer', keywords: ['Arcane'], usage: 'Daily', actionType: 'Minor Action',
  attackType: 'Ranged 5', rangeLine: 'Ranged 5', target: 'You or one ally',
  effectLine: 'The target gains 20 temporary hit points. As a minor action, the target can transfer any number of these temporary hit points to an ally within 5 squares of him or her.' };

test('in play: Restorative Infusion — the fighter passes 15 of its 20 to the rogue (the seat picks the number); 5 stay', () => {
  const def = compile(RESTORATIVE_INFUSION).def;
  const r = runner(encounter({ options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
    pc('art', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, className: 'artificer', powers: [def] }),
    pc('fig', { pos: { x: 5, y: 1, elev: 0 }, initiativeBonus: 20, maxHp: 50, controller: 'player:u' }),
    pc('rog', { pos: { x: 9, y: 1, elev: 0 }, initiativeBonus: 10, maxHp: 40 }),
    monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 1 }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'art', powerId: def.id, targetIds: ['fig'] });
  r.do({ type: 'EndTurn', actorId: 'art' });
  const card = r.at('fig').powers.find(p => p.def.granted && p.def.action === 'minor')!;
  r.do({ type: 'UsePower', actorId: 'fig', powerId: card.def.id });
  const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseTarget' && x.forId === 'fig')!;
  r.do({ type: 'ChooseTarget', actorId: 'fig', decisionId: pick.id, targetId: 'rog' });
  const howMany = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'fig');
  assert.ok(howMany && howMany.kind === 'chooseEffect', r.state.pendingDecisions.map(x => x.kind).join(','));
  assert.deepEqual(howMany.options.map(o => o.label), ['Pass all 20 to rog', 'Pass 15 to rog', 'Pass 10 to rog', 'Pass 5 to rog', 'Pass 4 to rog', 'Pass 3 to rog', 'Pass 2 to rog', 'Pass 1 to rog']);
  r.do({ type: 'ChooseEffect', actorId: 'fig', decisionId: howMany.id, option: '1' });
  assert.equal(r.at('fig').tempHp, 5);
  assert.equal(r.at('rog').tempHp, 15);
});

// ── 5. Sonic Burst: the rest of the shift after the attack ──────────────────────────────────────────────────────────

// ID_FMP_POWER_13071 (Battlemind Attack 15)
const SONIC_BURST = { name: 'Sonic Burst', className: 'Battlemind', keywords: ['Psionic', 'Thunder', 'Weapon'], usage: 'Daily', actionType: 'Standard action',
  attackType: 'Close burst 1', rangeLine: 'Close burst 1', target: 'Each creature in burst', attackLine: 'Constitution vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 15,
  hitLine: '3[W] + Constitution modifier thunder damage, you push the target 3 squares, and the target is deafened (save ends).',
  missLine: 'Half damage, and you push the target 1 square.',
  effectLine: 'You shift twice your speed and make the following attack at any point during this movement.' };

test('in play: Sonic Burst — speed 6: the battlemind shifts 4 to the orcs, bursts, and is offered the 8 squares left', () => {
  const def = compile(SONIC_BURST).def;
  assert.ok(def.effect.some(e => e.kind === 'shift' && e.remainder), JSON.stringify(def.effect));
  const r = runner(encounter({ battlefield: arena(20, 10), options: { autoPlayerReactions: false, reactionWindowMs: 0 }, combatants: [
    pc('bm', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20, speed: 6, controller: 'player:b', className: 'battlemind', powers: [mba(8), def] }),
    monster('orc', { pos: { x: 7, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start(); r.untilTurn('bm');
  r.do({ type: 'UsePower', actorId: 'bm', powerId: def.id, targetIds: [] } as never);
  const first = r.state.pendingDecisions.find(d => d.kind === 'moveDestination' && d.forId === 'bm');
  assert.ok(first && first.kind === 'moveDestination', r.state.pendingDecisions.map(d => d.kind).join(','));
  assert.equal(first.squares, 12);
  r.d20(15);
  r.do({ type: 'ChooseMoveDestination', actorId: 'bm', decisionId: first.id, cell: { x: 6, y: 4 } });
  // the attack: an area placement may be asked; take the engine's
  for (let i = 0; i < 3; i++) {
    const d = r.state.pendingDecisions.find(x => x.forId === 'bm' && x.kind !== 'moveDestination');
    if (!d) break;
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
  }
  const rest = r.state.pendingDecisions.find(d => d.kind === 'moveDestination' && d.forId === 'bm');
  assert.ok(rest && rest.kind === 'moveDestination', `the rest of the shift is offered: ${r.state.pendingDecisions.map(d => d.kind).join(',')}`);
  assert.equal(rest.squares, 8, '12 less the 4 walked');
});

// ── 5. Diamond Wand's power: Spike Wire's "any attack deals extra damage to the target" ─────────────────────────────

// ID_FMP_POWER_4200 (Artificer Attack 1) — the Diamond Wand's daily (the seat swap is tests/unit/o-items-1105-borrowed-power).
const SPIKE_WIRE = { name: 'Spike Wire', className: 'Artificer', keywords: ['Arcane', 'Force', 'Implement'], usage: 'Encounter', actionType: 'Standard action',
  attackType: 'Ranged 10', rangeLine: 'Ranged 10', target: 'One creature', attackLine: 'Intelligence vs. Fortitude', targetDefense: 'Fortitude', computedAttackBonus: 20,
  hitLine: '1d8 + Intelligence modifier force damage. Until the end of your next turn, any attack deals extra damage to the target equal to your Wisdom modifier.' };

test('Spike Wire: the Wisdom rider is a vulnerability to attacks until the end of the next turn, not 2 more damage now; nothing noted', () => {
  const c = compile(SPIKE_WIRE);
  assert.deepEqual(c.notAutomated, []);
  assert.deepEqual(c.def.hit[1], { kind: 'vulnerable', value: 2, type: 'all', duration: 'eont', who: 'target', scope: {} });
});

test('in play: Spike Wire — the ally\'s attack on the target deals 2 more; an Effect line\'s automatic damage does not', () => {
  const wire = compile(SPIKE_WIRE).def;
  const r = runner(encounter({ battlefield: arena(14, 10), combatants: [
    pc('art', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, className: 'artificer', powers: [mba(8), wire] }),
    pc('ftr', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 10, powers: [mba(30, '5')] }),
    monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
  ] }));
  r.start(); r.untilTurn('art');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'art', powerId: wire.id, targetIds: ['orc'] });
  const afterWire = r.at('orc').hp;
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 3, type: [], auto: true } } });
  assert.equal(r.at('orc').hp, afterWire - 3, 'not an attack: no extra');
  r.untilTurn('ftr');
  r.d20(15);
  r.do({ type: 'UsePower', actorId: 'ftr', powerId: r.at('ftr').powers[0].def.id, targetIds: ['orc'] });
  assert.equal(r.at('orc').hp, afterWire - 3 - 7, "the fighter's 5 plus the wire's 2");
});
