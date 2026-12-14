/**
 * S7 (Update 1, Phase 7) — companions, summons and conjurations in the grammar and the compilers
 * (`shared/src/combat/effectText.ts`, `compilePcPower.ts`, `compileFeature.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it) and
 * asserts the `Effect` / `Predicate` / `EffectWho` / `MoveDestination` shape the compilers and the engine build
 * against. The fail-loud contract is the same as `effect-text.test.ts`: a clause the grammar only half understands
 * returns what it could express PLUS the leftover words, never silence.
 *
 * The first blocks are the contract (written with the grammar); the blocks after them are the families' spellings,
 * added in the S7 volume stage.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s7.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, parseConjurationText, parseSummonText, predicateFrom, scopePredicate, whoFrom, type EffectTextCtx } from '../../src/combat/effectText.js';
import { compilePcPower, compileSummonCommands, companionLinesFrom, commandActionOf } from '../../src/combat/compilePcPower.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };
const CTX = { level: 5, abilities: { str: 10, con: 14, dex: 12, int: 16, wis: 18, cha: 10 } };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = EFFECT): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

function one(text: string, ctx: EffectTextCtx = EFFECT): Effect {
  const fx = clean(text, ctx);
  assert.equal(fx.length, 1, `expected exactly one effect from ${JSON.stringify(text)}, got ${JSON.stringify(fx)}`);
  return fx[0];
}

// ── The contract: the companion as a subject, a predicate, a destination ──

describe('S7 — the companion contract: subjects around the spirit companion, the companion itself, the predicates', () => {
  it('"each ally adjacent to your spirit companion" / "any ally adjacent to your spirit companion" (Spirit Boon) is the subject around the companion', () => {
    assert.equal(whoFrom('each ally adjacent to your spirit companion', EFFECT), 'eachAllyAdjacentToCompanion');
    assert.equal(whoFrom('any ally adjacent to your spirit companion', EFFECT), 'eachAllyAdjacentToCompanion');
    assert.equal(whoFrom('one ally adjacent to your spirit companion', EFFECT), 'oneAllyAdjacentToCompanion');
    assert.equal(whoFrom('each enemy adjacent to your spirit companion', EFFECT), 'eachEnemyAdjacentToCompanion');
  });

  it('"one ally within 5 squares of your spirit companion" (Spirit\'s Shield) is a within-N subject measured to the companion', () => {
    assert.equal(whoFrom('one ally within 5 squares of your spirit companion', EFFECT), 'oneAllyWithin5OfCompanion');
    const fx = one('One ally within 5 squares of your spirit companion regains hit points equal to your Wisdom modifier.', { ...EFFECT, sourceLabel: "Spirit's Shield" });
    assert.deepEqual(fx, { kind: 'heal', ability: 'wis', who: 'oneAllyWithin5OfCompanion' });
  });

  it('"your spirit companion" / "your beast companion" / "your familiar" as the thing moved is the companion', () => {
    assert.equal(whoFrom('your spirit companion', EFFECT), 'companion');
    assert.equal(whoFrom('your beast companion', EFFECT), 'companion');
    assert.equal(whoFrom('your familiar', EFFECT), 'companion');
  });

  it('"the summoned creature" (a summon card’s augment tiers and riders) is the companion noun too — the subject, and the anchor of an adjacency', () => {
    assert.equal(whoFrom('the summoned creature', EFFECT), 'companion');
    assert.equal(whoFrom('each ally adjacent to the summoned creature', EFFECT), 'eachAllyAdjacentToCompanion');
    assert.deepEqual(predicateFrom('the target is adjacent to the summoned creature'), { kind: 'target.adjacentToCompanion' });
  });

  it('"while adjacent to your spirit companion" is the actor beside its companion; "against enemies adjacent to your spirit companion" the target', () => {
    assert.deepEqual(predicateFrom('while adjacent to your spirit companion'), { kind: 'self.adjacentToCompanion' });
    assert.deepEqual(predicateFrom('against enemies adjacent to your spirit companion'), { kind: 'target.adjacentToCompanion' });
    assert.deepEqual(predicateFrom('the target is adjacent to your spirit companion'), { kind: 'target.adjacentToCompanion' });
  });

  it('"Your spirit companion must not be present." (Call Spirit Companion) / "must be present" (77 shaman cards) is the presence predicate', () => {
    assert.deepEqual(predicateFrom('your spirit companion must not be present'), { kind: 'companionPresent', present: false, which: 'spirit' });
    assert.deepEqual(predicateFrom('your spirit companion must be present'), { kind: 'companionPresent', present: true, which: 'spirit' });
  });
});

describe('S7 — the companion contract: the spirit moved, dismissed, and the destinations around it', () => {
  it('"You can teleport your spirit companion to a space adjacent to the target." (Wrath of Winter) teleports the companion beside the target', () => {
    assert.deepEqual(one('You can teleport your spirit companion to a space adjacent to the target.', HIT), { kind: 'teleport', squares: 'any', destination: 'adjacentToTarget', who: 'companion' });
  });

  it('"After the attack, you can move your spirit companion 3 squares." moves the companion after the swing', () => {
    // 0.8.295: "can move" is a move the mover may decline (`optional`).
    assert.deepEqual(one('After the attack, you can move your spirit companion 3 squares.'), { kind: 'move', squares: 3, who: 'companion', timing: 'after', optional: true });
  });

  it('"you pull the target 2 squares toward your spirit companion" pulls toward the companion', () => {
    assert.deepEqual(one('you pull the target 2 squares toward your spirit companion.', HIT), { kind: 'forcedMove', move: 'pull', squares: 2, destination: 'towardCompanion', who: 'target' });
  });

  it('"Your spirit companion disappears." (25 shaman cards) / "You dismiss your spirit companion." / "Your familiar is destroyed." end the companion', () => {
    assert.deepEqual(one('Your spirit companion disappears.'), { kind: 'endEffects', which: 'companion', who: 'self' });
    assert.deepEqual(one('Your spirit companion disappears (if you have multiple spirit companions, they all disappear).'), { kind: 'endEffects', which: 'companion', who: 'self' });
    assert.deepEqual(one('You dismiss your spirit companion.'), { kind: 'endEffects', which: 'companion', who: 'self' });
    assert.deepEqual(one('Your familiar is destroyed.', { who: 'trait', sourceLabel: 'Feat' }), { kind: 'endEffects', which: 'companion', who: 'self' });
  });
});

// ── The contract: what a conjuration IS ────────────────────────────────────

describe('S7 — the conjuration contract (parseConjurationText)', () => {
  it('Call Spirit Companion: the spirit, its unconscious clock, the minor-action dismissal, the enemies it blocks, the move beside a move action, the owner\'s defenses and the 10 + half-level threshold', () => {
    const cj = parseConjurationText('You conjure your spirit companion in an unoccupied square in the burst. The spirit lasts until you fall unconscious or until you dismiss it as a minor action. The spirit occupies 1 square. Enemies cannot move through its space, but allies can. When you take a move action, you can also move the spirit a number of squares equal to your speed. The spirit can be targeted by melee or ranged attacks, and it uses your defenses. If a single melee or ranged attack deals damage to the spirit equal to 10 + one-half your level or higher, the spirit disappears, and you take 5 damage. Any effect that refers to being adjacent to or within a certain number of squares of your spirit companion instead refers to you.', { level: 5 });
    assert.equal(cj.companion, 'spirit');
    // Coverage batch 2: the clock keeps its whole list — the dismissal is a link of it as well as `endAs`.
    assert.deepEqual(cj.duration, { kind: 'untilEvent', event: 'unconscious', who: 'owner', also: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor' } });
    assert.equal(cj.endAs, 'minor');
    assert.equal(cj.blocks, 'enemies');
    assert.deepEqual(cj.move, { squares: 'speed', cost: 'withMove' });
    assert.deepEqual(cj.attackable, { defenses: 'owner', threshold: 12 });
    assert.deepEqual(cj.notAutomated, []);
    // The sentence the conjuration reader does not own comes back for the rider grammar (fail loud).
    assert.deepEqual(cj.rest, ['Any effect that refers to being adjacent to or within a certain number of squares of your spirit companion instead refers to you.']);
  });

  it('Flaming Sphere: the move action, the aura around it, and the card\'s own attack as structure', () => {
    const cj = parseConjurationText('You conjure a Medium flaming sphere in an unoccupied square within range. The sphere occupies its square, and it lasts until the end of your next turn. Any creature that starts its turn adjacent to the sphere takes 1d4 + Intelligence modifier fire damage. As a move action, you can move the sphere up to 6 squares. When the sphere appears, it immediately makes the following attack. While the sphere persists, you can make the attack as a standard action.', { level: 1, keywords: ['fire'] });
    assert.deepEqual(cj.move, { squares: 6, cost: 'move' });
    assert.equal(cj.duration, 'eont');
    assert.deepEqual(cj.aura, { radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { dice: '1d4', ability: 'int', type: ['fire'], auto: true } }], filter: 'creature' } });
    assert.deepEqual(cj.rest, []);
  });

  it('Shadow Ally: a duplicate moved as part of a move action, attackable with the owner\'s defenses, gone at any damage', () => {
    const cj = parseConjurationText("You conjure an illusory duplicate of yourself in an unoccupied square within range. The duplicate lasts until the end of the encounter. As part of a move action, you can move the duplicate 5 squares. The duplicate can be targeted by melee attacks and ranged attacks, although it lacks hit points. The duplicate disappears if a melee or a ranged attack deals any damage to it.", { level: 10 });
    assert.equal(cj.duration, 'encounter');
    assert.deepEqual(cj.move, { squares: 5, cost: 'move' });
    assert.deepEqual(cj.attackable, { defenses: 'owner', threshold: 1 });
  });
});

// ── The contract: the summon's stat line ───────────────────────────────────

describe('S7 — the summon contract (parseSummonText)', () => {
  it('Summon Succubus: the creature, its size, its speed and fly speed, its resistance; the special-command sentence is structure', () => {
    const st = parseSummonText('You summon a Medium succubus in an unoccupied space within range. The succubus has speed 6, fly 6, and resist 10 fire. You can give the succubus the following special command.')!;
    assert.equal(st.label, 'succubus');
    assert.equal(st.size, 'medium');
    assert.equal(st.count, 1);
    assert.equal(st.speed, 6);
    assert.deepEqual(st.speeds, { fly: 6 });
    assert.deepEqual(st.resist, [{ type: 'fire', value: 10 }]);
    assert.deepEqual(st.rest, []);
    assert.deepEqual(st.notAutomated, []);
  });

  it('Summon Fire Warrior: "a speed of fly 6 (hover)" and "a +2 bonus to AC and a +2 bonus to Fortitude"', () => {
    const st = parseSummonText('You summon a Medium fire warrior in an unoccupied square within range. The fire warrior has a speed of fly 6 (hover). It has a +2 bonus to AC and a +2 bonus to Fortitude. You can give the fire warrior the following special commands.')!;
    assert.equal(st.label, 'fire warrior');
    assert.deepEqual(st.speeds, { fly: 6, hover: true });
    assert.deepEqual(st.defenseBonus, { ac: 2, fort: 2 });
    assert.ok(st.traits.includes('hover') && st.traits.includes('flying'));
  });

  it('Summon Mind Weirds: three creatures, phasing, one command moves them all, the surge paid when the last drops', () => {
    const st = parseSummonText('You summon three Medium mind weirds in unoccupied squares within range. A weird has speed 6 and phasing. Until all the weirds summoned by this power are reduced to 0 hit points, you do not lose the healing surge lost when a summoned creature is reduced to 0 hit points. When you use a standard action or a minor action to issue a command to a weird, all summoned weirds can take the commanded action. You can give a weird the following special commands.')!;
    assert.equal(st.label, 'mind weird');
    assert.equal(st.count, 3);
    assert.deepEqual(st.traits, ['phasing']);
    assert.equal(st.loseSurgeOnLast, true);
    assert.equal(st.commandAll, true);
    assert.deepEqual(st.rest, []);
  });

  it('"On the turn you summon the terror, you give the first command as part of using this power." is the free first command', () => {
    const st = parseSummonText('You summon a Large emerald terror in unoccupied squares within range. The terror has speed 6. On the turn you summon the terror, you give the first command as part of using this power. You can give the terror the following special commands.')!;
    assert.equal(st.size, 'large');
    assert.equal(st.firstCommandFree, true);
  });

  it('"The game statistics for the creature you summon depend on your pact." is reported, never guessed', () => {
    const st = parseSummonText("You summon a creature associated with your pact in an unoccupied space within range. The creature is an ally to you and your allies. The game statistics for the creature you summon depend on your pact.")!;
    assert.deepEqual(st.notAutomated, ['The game statistics for the creature you summon depend on your pact.']);
  });

  it('the Intrinsic Nature names the summon as the TARGET and the summoner as "you" (objectName)', () => {
    const r = parseEffectText('it shifts 1 square. In addition, you are dazed until the end of your next turn.', { who: 'trait', objectName: 'succubus', sourceLabel: 'Summon Succubus' });
    assert.deepEqual(r.effects, [{ kind: 'shift', squares: 1, who: 'target' }, { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });
});

// ── The contract: the compilers ────────────────────────────────────────────

describe('S7 — the compile contract: the spirit, the summon and its commands, the origin of a spirit power, the Spirit Boon', () => {
  it('Call Spirit Companion compiles to a spirit conjuration with its clock, its move, its dismissal, its threshold and the presence requirement', () => {
    const r = compilePcPower({ id: 'p1', name: 'Call Spirit Companion', usage: 'At-Will', actionType: 'Minor Action', attackType: 'Close burst 20', rangeLine: 'Close burst 20', keywords: ['Conjuration', 'Primal'], className: 'Shaman', target: null, attackLine: null, hitLine: null, missLine: null, effectLine: 'You conjure your spirit companion in an unoccupied square in the burst. The spirit lasts until you fall unconscious or until you dismiss it as a minor action. The spirit occupies 1 square. Enemies cannot move through its space, but allies can. When you take a move action, you can also move the spirit a number of squares equal to your speed. The spirit can be targeted by melee or ranged attacks, and it uses your defenses. If a single melee or ranged attack deals damage to the spirit equal to 10 + one-half your level or higher, the spirit disappears, and you take 5 damage.', requirementLine: 'Your spirit companion must not be present.', computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Feature' }, CTX);
    assert.deepEqual(r.def.effect, [{ kind: 'conjure', label: 'spirit companion', duration: { kind: 'untilEvent', event: 'unconscious', who: 'owner', also: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor' } }, companion: 'spirit', move: { squares: 'speed', cost: 'withMove' }, endAs: 'minor', attackable: { defenses: 'owner', threshold: 12 }, blocks: 'enemies',
      // 0.8.351 (O-CONJ-A): "in an unoccupied square in the burst" — the seat picks the spirit's square (it stood beside the shaman).
      placement: { range: 20, unoccupied: true } }]);
    assert.deepEqual(r.def.requires, { kind: 'companionPresent', present: false, which: 'spirit' });
    assert.deepEqual(r.notAutomated, []);
  });

  it('"Melee spirit 1" (77 shaman cards) is a melee reach 1 made from the spirit; "Melee weapon (beast 1)" from the beast; "Melee beast form" is no origin', () => {
    const spirit = compilePcPower({ id: 'p3', name: "Spirit's Shield", usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Melee spirit 1', rangeLine: 'Melee spirit 1', keywords: ['Healing', 'Implement', 'Primal', 'Spirit'], className: 'Shaman', target: 'The triggering enemy', attackLine: 'Wisdom vs. Reflex', hitLine: 'Wisdom modifier damage.', missLine: null, effectLine: null, triggerLine: 'An enemy leaves a square adjacent to your spirit companion without shifting', computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'Reflex', type: 'Feature' }, CTX);
    assert.deepEqual(spirit.def.area, { kind: 'melee', reach: 1, origin: 'spirit' });
    // 0.8.353 (O-MOVE-HEADS): a shift is a move for "leaves a square adjacent" heads (RC p.314), so a head that says
    // "without shifting" now carries the no-shift flag instead of relying on shifts never counting.
    assert.deepEqual(spirit.def.trigger?.filter, { adjacentToCompanion: true, notShift: true });
    const beast = compilePcPower({ id: 'p8', name: 'Synchronized Strike', usage: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon (beast 1)', rangeLine: 'Melee weapon (beast 1)', keywords: ['Beast', 'Martial', 'Weapon'], className: 'Ranger', target: 'One creature', attackLine: "Beast's attack bonus vs. AC", hitLine: "1[B] + beast's Strength modifier damage.", missLine: null, effectLine: null, computedAttackBonus: 6, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack' }, CTX);
    assert.deepEqual(beast.def.area, { kind: 'melee', reach: 1, weapon: true, origin: 'beast' });
    const form = compilePcPower({ id: 'p9', name: 'Savage Rend', usage: 'At-Will', actionType: 'Standard action', attackType: 'Melee beast form', rangeLine: 'Melee beast form', keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid', target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier damage.', missLine: null, effectLine: null, computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'Reflex', type: 'Attack' }, CTX);
    assert.equal((form.def.area as { origin?: string }).origin, undefined);
  });

  it('Flaming Sphere: the card\'s own attack is made from the conjuration it makes ("One creature adjacent to the flaming sphere")', () => {
    const r = compilePcPower({ id: 'p4', name: 'Flaming Sphere', usage: 'Daily', actionType: 'Standard action', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Conjuration', 'Evocation', 'Fire', 'Implement'], className: 'Wizard', level: 1, target: 'One creature adjacent to the flaming sphere', attackLine: 'Intelligence vs. Reflex', hitLine: '2d6 + Intelligence modifier fire damage.', missLine: null, effectLine: 'You conjure a Medium flaming sphere in an unoccupied square within range. The sphere occupies its square, and it lasts until the end of your next turn. Any creature that starts its turn adjacent to the sphere takes 1d4 + Intelligence modifier fire damage. As a move action, you can move the sphere up to 6 squares. When the sphere appears, it immediately makes the following attack. While the sphere persists, you can make the attack as a standard action.', sustainLine: 'Sustain Minor: The sphere persists until the end of your next turn.', computedAttackBonus: 5, computedDamageExpression: null, targetDefense: 'Reflex', type: 'Attack' }, CTX);
    assert.deepEqual(r.def.area, { kind: 'ranged', range: 1, origin: 'conjuration' });
    const cj = r.def.before?.find(e => e.kind === 'conjure') as Extract<Effect, { kind: 'conjure' }>;
    assert.ok(cj, 'the range-10 placement happens before the immediate attack');
    assert.deepEqual(cj.placement, { range: 10, unoccupied: true });
    assert.equal(r.def.effect.some(e => e.kind === 'conjure'), false);
    assert.equal(cj.duration, 'sustainMinor');
    assert.deepEqual(cj.move, { squares: 6, cost: 'move' });
    assert.equal(cj.aura?.radius, 1);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Summon Succubus: the summon with the summoning rules\' blanks, its standard-action command as a card (the summoner\'s half level, Intelligence and implement plus), its Intrinsic Nature and the honest notes', () => {
    const r = compilePcPower({ id: 'p2', name: 'Summon Succubus', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Charm', 'Implement', 'Summoning'], className: 'Wizard', level: 9, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: 'You summon a Medium succubus in an unoccupied space within range. The succubus has speed 6, fly 6, and resist 10 fire. You can give the succubus the following special command.', computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Attack',
      commandLines: [{ action: ' Standard action', text: 'Ranged 5; targets one creature; Intelligence vs. Will; 1d10 + Intelligence modifier damage, and the target is dominated until the end of your next turn.' }],
      intrinsicLine: "If you haven't given the succubus any commands by the end of your turn, it shifts 1 square. In addition, you are dazed until the end of your next turn." }, { ...CTX, implementEnhancement: 2 });
    const s = r.def.effect[0] as Extract<Effect, { kind: 'summon' }>;
    assert.equal(s.kind, 'summon');
    assert.equal(s.label, 'succubus');
    assert.deepEqual(s.shared, { hp: 'bloodied', defenses: 'owner', loseSurgeOnDrop: true });
    assert.equal(s.monster.size, 'medium');
    assert.equal(s.monster.speed, 6);
    assert.deepEqual(s.monster.speeds, { fly: 6 });
    assert.deepEqual(s.monster.passives?.resist, [{ type: 'fire', value: 10 }]);
    const cmd = s.monster.powers[0];
    assert.equal(cmd.action, 'standard');
    assert.deepEqual(cmd.area, { kind: 'ranged', range: 5 });
    assert.deepEqual(cmd.attack, { vs: 'will', bonus: 2 + 3 + 2, kind: 'ranged', implement: true });
    assert.deepEqual(cmd.hit, [{ kind: 'damage', damage: { dice: '1d10', ability: 'int', type: [] } }, { kind: 'condition', condition: 'dominated', duration: 'eont', who: 'target' }]);
    assert.deepEqual(s.intrinsic, [{ kind: 'shift', squares: 1, who: 'target' }, { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('the command keys the compendium prints read to their actions; a dotted or "See Below" value is a heading', () => {
    assert.equal(commandActionOf(' Standard action'), 'standard');
    assert.equal(commandActionOf(' Opportunity Attack'), 'opportunity');
    assert.equal(commandActionOf(' Standard Acton'), 'standard');
    assert.equal(commandActionOf('• Opportunity Attack'), 'opportunity');
    assert.equal(commandActionOf(' Immediate Interrupt'), 'immediateInterrupt');
    assert.equal(commandActionOf(' Hit'), null);
    assert.deepEqual(companionLinesFrom({ ' Standard action': 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.', ' Opportunity Attack': 'See Below:', 'Symbiosis': 'While the summoned X is present, you gain a +1 bonus to AC.', 'Hit': '2d6 damage.' }),
      { commandLines: [{ action: ' Standard action', text: 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.' }], intrinsicLine: null, symbiosisLine: 'While the summoned X is present, you gain a +1 bonus to AC.' });
  });

  it('a "Trigger: … Effect: …" command is a triggered action of the summon (the archon\'s opportunity action)', () => {
    const cmds = compileSummonCommands({ id: 'p10', name: 'Summon Air Archon', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5', keywords: ['Arcane', 'Summoning'], className: 'Wizard', target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
      commandLines: [{ action: ' Opportunity Action', text: 'Trigger: An enemy hits you with a melee attack while you are adjacent to the archon. Effect: The archon pushes the triggering enemy up to 3 squares.' }] }, CTX, 'archon', ['arcane', 'summoning'], () => {});
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].action, 'opportunity');
    // Coverage batch 3b (retaliation heads): "… WHILE YOU ARE ADJACENT TO THE ARCHON" names a state of the summoner beside
    // its summon that no filter holds (and on the summon's trigger "you" is the summoner, not the archon). The head had read
    // as any melee hit on the archon's owner; it is refused now — the command carries no trigger and the note says why.
    assert.equal(cmds[0].trigger, undefined);
    assert.deepEqual(cmds[0].effect, [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'triggering' }]);
  });

  it('a Spirit Boon ("Any ally adjacent to your spirit companion gains a bonus to damage rolls against bloodied enemies equal to your Intelligence modifier" — Stalker Spirit) is an aura the spirit carries', () => {
    const c = compileFeature({ id: 'f1', name: 'Stalker Spirit', kind: 'classFeature', text: 'Spirit Boon: Any ally adjacent to your spirit companion gains a bonus to damage rolls against bloodied enemies equal to your Intelligence modifier.' }, { ...CTX, className: 'shaman' });
    assert.equal(c.companionAuras?.length, 1);
    assert.equal(c.companionAuras![0].radius, 1);
    assert.deepEqual(c.companionAuras![0].effects.filters, { whileInside: 'ally' });
    assert.deepEqual(c.companionAuras![0].effects.whileInside, [{ kind: 'modifier', modifier: { source: 'Stalker Spirit', applies: 'damage', type: 'untyped', value: 3, predicate: { kind: 'target.isBloodied' } }, duration: 'encounter' }]);
    assert.equal(c.verdict, 'automated');
  });

  it('"Your beast companion gains a +2 bonus to saving throws." (a feat about the beast) is a modifier the companion carries', () => {
    const c = compileFeature({ id: 'f2', name: 'Beast Protector', kind: 'feat', text: 'Your beast companion gains a +2 bonus to saving throws.' }, { ...CTX, className: 'ranger' });
    assert.deepEqual(c.companionModifiers, [{ source: 'Beast Protector', applies: 'save', type: 'untyped', value: 2, predicate: { kind: 'always' } }]);
    assert.deepEqual(c.modifiers, []);
    assert.equal(c.verdict, 'automated');
  });
});

// ══════════════════════════════════════════════════════════════════════════
// The S7 volume stage: the three families' corpus spellings.
//
// Every text below is printed on a real compendium card (named beside it), read out of the local mirror with
// `node scripts/qa-tmp/card.mjs "<name>"`. A row asserts what the grammar ACTUALLY returns — a clause it only
// half understands comes back with its leftover words in `notAutomated`, and the row asserts that too. Where the
// grammar returns something silently WRONG the row is left commented out with the real output beside it, so the
// gap is recorded rather than pinned as a contract.
// ══════════════════════════════════════════════════════════════════════════

describe('S7 volume — summon.spiritCompanion: the corpus spellings around the spirit, the beast and the familiar', () => {
  // Coverage batch 3 (step 0): the extra damage it "kept" was dealt to the power's target at once — not applied now.
  it('Spirit Cascade: the counting trigger ("The first time any ally hits an enemy adjacent to your spirit companion…") REPORTS the count it cannot hold and deals nothing at once', () => {
    const r = parseEffectText('The first time any ally hits an enemy adjacent to your spirit companion, the attack deals 1d6 extra damage to that enemy.', { ...EFFECT, sourceLabel: 'Spirit Cascade' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['The first time any ally hits an enemy adjacent to your spirit companion to that enemy']);
  });

  it('"while adjacent to your spirit companion" (15 feats) is a SCOPE as well as a predicate — `scopePredicate` reads it the same way `predicateFrom` does', () => {
    assert.deepEqual(scopePredicate('while adjacent to your spirit companion'), { kind: 'self.adjacentToCompanion' });
    assert.deepEqual(scopePredicate('while you are adjacent to your spirit companion'), { kind: 'self.adjacentToCompanion' });
    assert.deepEqual(predicateFrom('while you are adjacent to your spirit companion'), { kind: 'self.adjacentToCompanion' });
  });

  it('"against enemies adjacent to your spirit companion" is a target predicate, but a whole standing-bonus sentence built on it is REPORTED, never half-applied', () => {
    assert.deepEqual(predicateFrom('against enemies adjacent to your spirit companion'), { kind: 'target.adjacentToCompanion' });
    const r = parseEffectText('You gain a +1 bonus to attack rolls against enemies adjacent to your spirit companion.', { ...EFFECT, sourceLabel: 'Elemental Spirit Adept' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You gain a +1 bonus to attack rolls against enemies adjacent to your spirit companion']);
  });

  // GRIND w20 (resource.actionEconomy): this row asserted the sentence was "a granted ACTION the engine has no
  // slot for". That was a false claim about the engine, not a fact about the grammar. `grantedAction` is executed
  // at `engine/effects.ts:2660`, which hands the temporary power to EVERY creature `resolveWho` names, and
  // `eachAllyAdjacentToCompanion` is one it resolves (`engine/effects.ts:164`); the kind is not in `ACTOR_SCOPED`
  // (`engine/attack.ts:732`), so the `who` is honoured rather than redirected to the actor. What actually
  // reported the sentence was the permission reader demanding at least one character between the verb and its
  // cost, so a bare "shift" never matched it. With that fixed the shape below is the engine's own, and the
  // expectation is strengthened from "nothing" to it — never weakened.
  it('Lightning Panther Spirit: "any ally adjacent to your spirit companion can shift as a minor action" is a minor action granted to those allies, the shift being the one square a bare shift means', () => {
    const r = parseEffectText('Until the end of your next turn, any ally adjacent to your spirit companion can shift as a minor action.', { ...HIT, sourceLabel: 'Lightning Panther Spirit' });
    assert.deepEqual(r.effects, [{
      kind: 'grantedAction', action: 'minor', duration: 'eont', who: 'eachAllyAdjacentToCompanion',
      effects: [{ kind: 'shift', squares: 1, who: 'self' }],
    }]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Spirit Flow: "You teleport the target and your spirit companion, swapping their positions." is a swap the teleport grammar cannot express — reported, never guessed', () => {
    const r = parseEffectText('You teleport the target and your spirit companion, swapping their positions.', { ...EFFECT, sourceLabel: 'Spirit Flow' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You teleport the target and your spirit companion, swapping their positions']);
  });

  it('Emerald Lure: "you pull the target 1 square toward your spirit companion. You dismiss your spirit companion." is a pull to the companion and then the companion gone', () => {
    const r = parseEffectText('you pull the target 1 square toward your spirit companion. You dismiss your spirit companion.', { ...HIT, sourceLabel: 'Emerald Lure' });
    assert.deepEqual(r.effects, [
      { kind: 'forcedMove', move: 'pull', squares: 1, destination: 'towardCompanion', who: 'target' },
      { kind: 'endEffects', which: 'companion', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Beguiling Call: the same pull with a daze between it and the dismissal — three effects in printed order', () => {
    const r = parseEffectText('You pull the target 1 square toward your spirit companion, and the target is dazed until the end of your next turn. You dismiss your spirit companion.', { ...HIT, sourceLabel: 'Beguiling Call' });
    assert.deepEqual(r.effects, [
      { kind: 'forcedMove', move: 'pull', squares: 1, destination: 'towardCompanion', who: 'target' },
      { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' },
      { kind: 'endEffects', which: 'companion', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('Remembrance of Hate (Miss): "you push the target 1 square from your spirit companion" pushes, and the AWAY-FROM-the-companion destination is REPORTED (only "toward" is in the grammar)', () => {
    const r = parseEffectText('Half damage, and you push the target 1 square from your spirit companion.', { who: 'miss', sourceLabel: 'Remembrance of Hate' });
    assert.deepEqual(r.effects, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }]);
    assert.deepEqual(r.notAutomated, ['from your spirit companion']);
    assert.equal(predicateFrom('from your spirit companion'), null);
  });

  it('"Your spirit companion disappears." reads the same on an Effect line (Volcanic Circle) and on a Miss line (Scorching Sands)', () => {
    assert.deepEqual(one('Your spirit companion disappears.', { ...EFFECT, sourceLabel: 'Volcanic Circle' }), { kind: 'endEffects', which: 'companion', who: 'self' });
    assert.deepEqual(one('Your spirit companion disappears.', { who: 'miss', sourceLabel: 'Scorching Sands' }), { kind: 'endEffects', which: 'companion', who: 'self' });
  });

  it('Spirit Infusion: the companion goes and the ally it fed gets the granted basic attack, in that order', () => {
    const r = parseEffectText('Your spirit companion disappears, and the target can make a basic attack with a +2 power bonus to the attack roll.', { ...EFFECT, sourceLabel: 'Spirit Infusion' });
    assert.deepEqual(r.effects[0], { kind: 'endEffects', which: 'companion', who: 'self' });
    assert.deepEqual(r.effects[1], { kind: 'modifier', modifier: { source: 'Spirit Infusion', applies: 'attack', type: 'power', value: 2 }, duration: 'thisTurn', who: 'target', oneUse: true });
    assert.deepEqual(r.notAutomated, []);
  });

  it("Stalker's Strike: \"your spirit companion can flank with you and your allies\" is a flanking rule the engine has no slot for — reported whole", () => {
    const r = parseEffectText('Until the end of your next turn, your spirit companion can flank with you and your allies.', { ...HIT, sourceLabel: "Stalker's Strike" });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['Until the end of your next turn, your spirit companion can flank with you and your allies']);
  });

  it('Feyborn Companion / Shadar-Kai Beast: "your beast companion can teleport the same distance that you teleport" is a rider on ANOTHER power — reported, never applied', () => {
    const r = parseEffectText('When you use your fey step racial power, your beast companion can teleport the same distance that you teleport.', { who: 'trait', sourceLabel: 'Feyborn Companion' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['When you use your fey step racial power, your beast companion can teleport the same distance that you teleport']);
  });

  it('Rescue Familiar: "Your familiar teleports to your square and enters passive mode." is REPORTED — the familiar has no destination word and no mode in the grammar', () => {
    const r = parseEffectText('Your familiar teleports to your square and enters passive mode.', { ...EFFECT, sourceLabel: 'Rescue Familiar' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['Your familiar teleports to your square and enters passive mode']);
  });

  it('Clockwork Companion: a companion summoned by a card reads through the summon reader — "ignores difficult terrain" is a trait and "a +4 bonus to AC and to Reflex" carries the bonus across the conjunction', () => {
    const st = parseSummonText('You summon a Small clockwork companion in an unoccupied square within range. The clockwork companion has speed 7 and ignores difficult terrain. It has a +4 bonus to AC and to Reflex.')!;
    assert.equal(st.label, 'clockwork companion');
    assert.equal(st.size, 'small');
    assert.equal(st.speed, 7);
    assert.deepEqual(st.traits, ['ignoreDifficultTerrain']);
    assert.deepEqual(st.defenseBonus, { ac: 4, ref: 4 });
    assert.deepEqual(st.notAutomated, []);
    assert.deepEqual(st.rest, []);
  });

  // S7 fix stage (the review's finding): the subject wins over the destination once the object phrase may be as long
  // as "one ally adjacent to your spirit companion" — the ally BESIDE the spirit is teleported the printed distance.
  it('Howling Gust: "You teleport one ally adjacent to your spirit companion 5 squares." teleports the ally BESIDE the spirit 5 squares', () => {
    assert.deepEqual(one('You teleport one ally adjacent to your spirit companion 5 squares.', HIT),
      { kind: 'teleport', squares: 5, who: 'oneAllyAdjacentToCompanion' });
  });

  it('Twin Tempest Spirits: "If either attack hits, you can teleport each ally adjacent to your spirit companion 10 squares." — the gate, then every ally beside the spirit 10 squares', () => {
    assert.deepEqual(clean('If either attack hits, you can teleport each ally adjacent to your spirit companion 10 squares.'), [
      { kind: 'when', predicate: { kind: 'attackHits', count: 'atLeastOne' }, then: [{ kind: 'teleport', squares: 10, who: 'eachAllyAdjacentToCompanion' }] },
    ]);
  });
});

describe('S7 volume — summon.summon: the stat lines, the commands, the Intrinsic Nature and the Symbiosis', () => {
  it('Summon Angel of Light: "The angel has speed 6 and fly 8 (hover)" — the ground speed, the fly speed, the hover and flying traits; "a +2 bonus to its other defenses" lands on the three it names by leaving out (0.8.367 lane S read it; it was reported before)', () => {
    const st = parseSummonText('You summon a Medium angel of light in an unoccupied square within range. The angel has speed 6 and fly 8 (hover). It has a +4 bonus to AC and a +2 bonus to its other defenses. Any enemy that starts its turn adjacent to the angel is marked by the angel until the end of your next turn. You can give the angel the following special commands.')!;
    assert.equal(st.label, 'angel of light');
    assert.equal(st.speed, 6);
    assert.deepEqual(st.speeds, { fly: 8, hover: true });
    assert.deepEqual(st.traits, ['hover', 'flying']);
    assert.deepEqual(st.defenseBonus, { ac: 4, fort: 2, ref: 2, will: 2 });
    assert.deepEqual(st.notAutomated, []);
    assert.deepEqual(st.rest, ['Any enemy that starts its turn adjacent to the angel is marked by the angel until the end of your next turn.']);
  });

  it('Summon Phantasmal Killer: "The killer has speed 8, phasing" — the trait lands; the conditional bonus ("against opportunity attacks") and the prey sentences come back whole', () => {
    const st = parseSummonText('You summon a Medium phantasmal killer in an unoccupied square within range. Choose one enemy adjacent to the killer to become its prey until the end of the encounter. The killer has speed 8, phasing, and gains a +4 bonus to AC and Reflex against opportunity attacks. The killer is insubstantial to all attacks from creatures other than its prey. When its prey drops to 0 hit points or at the end of the encounter, the killer disappears. You can give the killer the following special commands.')!;
    assert.equal(st.speed, 8);
    assert.deepEqual(st.traits, ['phasing']);
    assert.deepEqual(st.defenseBonus, {});
    assert.deepEqual(st.notAutomated, [
      'phantasmal killer: stat line not understood (gains a +4 bonus to AC)',
      'phantasmal killer: stat line not understood (Reflex against opportunity attacks)',
    ]);
    assert.equal(st.rest.length, 3);
  });

  it('Summon Ebony Stinger: "The stinger has speed 7 and climb 3" and a second stat sentence — the climb speed and BOTH defence bonuses land, nothing reported', () => {
    const st = parseSummonText('You summon a Medium ebony stinger in an unoccupied square within range. The stinger has speed 7 and climb 3. The stinger has a +4 bonus to AC and a +2 bonus to Reflex. You can give the stinger the following special commands.')!;
    assert.equal(st.speed, 7);
    assert.deepEqual(st.speeds, { climb: 3 });
    assert.deepEqual(st.defenseBonus, { ac: 4, ref: 2 });
    assert.deepEqual(st.notAutomated, []);
    assert.deepEqual(st.rest, []);
  });

  it('Ideal Champion: "The champion has speed 5 and threatening reach" — the trait, "a +2 bonus to all defenses" spread over all four, the Evolved Form clause REPORTED', () => {
    const st = parseSummonText('You summon a Huge ideal champion in unoccupied squares within range. The champion has speed 5 and threatening reach. It has a +2 bonus to all defenses and gains one extra trait from your Evolved Form feature. You can give the champion the following special commands.')!;
    assert.equal(st.size, 'huge');
    assert.deepEqual(st.traits, ['threateningReach']);
    assert.deepEqual(st.defenseBonus, { ac: 2, fort: 2, ref: 2, will: 2 });
    assert.deepEqual(st.notAutomated, ['ideal champion: stat line not understood (gains one extra trait from your Evolved Form feature)']);
  });

  it('Summon Magma Beast: "speed 4 (8 while charging) and resist 5 fire" — the charge parenthetical is dropped as the charge rules\' own, the base speed and the resistance land', () => {
    const st = parseSummonText('You summon a Medium magma beast in an unoccupied space within range. The magma beast has speed 4 (8 while charging) and resist 5 fire. You can give the magma beast the following special command.')!;
    assert.equal(st.speed, 4);
    assert.deepEqual(st.resist, [{ type: 'fire', value: 5 }]);
    assert.deepEqual(st.notAutomated, []);
    assert.deepEqual(st.rest, []);
  });

  it('Summon Rockfire Dreadnought: "speed 8, a +2 bonus to AC, and resist 10 fire" in ONE sentence; the damage it deals around it is not the stat line and comes back for the rider grammar', () => {
    const st = parseSummonText('You summon a Large rockfire dreadnought in an unoccupied space within range. The rockfire dreadnought has speed 8, a +2 bonus to AC, and resist 10 fire. Any creature that enters a square adjacent to it or starts its turn there takes 10 fire damage. You can give the rockfire dreadnought the following special command.')!;
    assert.equal(st.size, 'large');
    assert.equal(st.speed, 8);
    assert.deepEqual(st.defenseBonus, { ac: 2 });
    assert.deepEqual(st.resist, [{ type: 'fire', value: 10 }]);
    assert.deepEqual(st.rest, ['Any creature that enters a square adjacent to it or starts its turn there takes 10 fire damage.']);
    assert.deepEqual(st.notAutomated, []);
  });

  it('Demonbound (a boon item, not a class power): "The demon has a fly speed of 6 (hover)" — a fly speed with NO ground speed, and the two defence bonuses', () => {
    const st = parseSummonText('You summon a Medium demon in an unoccupied square within 10 squares of you. The demon has a fly speed of 6 (hover). It has a +2 bonus to AC and a +2 bonus to Fortitude. You can give the demon the following special commands.')!;
    assert.equal(st.label, 'demon');
    assert.equal(st.speed, undefined);
    assert.deepEqual(st.speeds, { fly: 6, hover: true });
    assert.deepEqual(st.defenseBonus, { ac: 2, fort: 2 });
    assert.deepEqual(st.notAutomated, []);
  });

  it('Summon Thought Servant: the plainest stat line the corpus prints ("The servant has speed 8") with the summoning-rules sentence as structure', () => {
    const st = parseSummonText('You summon a Small thought servant in an unoccupied square within range. The servant has speed 8. You can give the servant the following special commands.')!;
    assert.equal(st.label, 'thought servant');
    assert.equal(st.size, 'small');
    assert.equal(st.speed, 8);
    assert.equal(st.count, 1);
    assert.deepEqual(st.rest, []);
    assert.deepEqual(st.notAutomated, []);
  });

  it('Summon Fleeting Thoughts: three Tiny creatures summoned in a BURST, the shared surge held to the last one — and the corpus\'s "all thoughts can take that action" is NOT the commandAll spelling the reader knows', () => {
    const st = parseSummonText('You summon three Tiny fleeting thoughts in unoccupied squares in the burst. Each thought has speed 2 and fly 8 (hover). Until all the thoughts summoned by this power are reduced to 0 hit points, you do not lose the healing surge lost when a creature you summon drops to 0 hit points. When you use a minor action to issue a command to a thought, all thoughts can take that action. You can give a thought the following special commands.')!;
    assert.equal(st.count, 3);
    assert.equal(st.size, 'tiny');
    assert.equal(st.label, 'fleeting thought');
    assert.equal(st.loseSurgeOnLast, true);
    // S7 fix stage: the card's "all thoughts can take that action" is the commandAll spelling too.
    assert.equal(st.commandAll, true);
    assert.deepEqual(st.rest, []);
  });

  it('Animate Dead: a summon whose creature is NAMED BY THE BOARD ("the animated corpse of one of your fallen enemies") — the size sentence and the borrowed reach are reported, never invented', () => {
    const st = parseSummonText("You summon the animated corpse of one of your fallen enemies in an unoccupied square within range. The summoned creature is the same size as one dead creature within the range of this power. The animated creature has reach equal to the target creature's reach and speed 6. It has a +2 bonus to AC and a +2 bonus to Fortitude. You can give the animated creature the following special commands.")!;
    assert.equal(st.speed, 6);
    assert.equal(st.size, undefined);
    assert.deepEqual(st.defenseBonus, { ac: 2, fort: 2 });
    assert.deepEqual(st.rest, ['The summoned creature is the same size as one dead creature within the range of this power.']);
    assert.deepEqual(st.notAutomated, ["the animated corpse of one of your fallen enemies: stat line not understood (reach equal to the target creature's reach)"]);
  });

  it('"You can summon your demon using the summoning rules presented in Players Handbook 2." (Demonbound\'s Property) is the rules restated: no summon on its own, and pure structure beside one', () => {
    assert.equal(parseSummonText('You can summon your demon using the summoning rules presented in Players Handbook 2.'), null);
    const st = parseSummonText('You summon a Medium demon in an unoccupied square within 10 squares of you. You can summon your demon using the summoning rules presented in Players Handbook 2.')!;
    assert.equal(st.label, 'demon');
    assert.deepEqual(st.rest, []);
    assert.deepEqual(st.notAutomated, []);
  });

  it('Summon Fire Warrior: the SAME stat line printed under two keys (" Standard action" and " Opportunity Attack") makes two commands, each with its own action', () => {
    const p = {
      id: 'sfw', name: 'Summon Fire Warrior', usage: 'Daily', actionType: 'Minor Action', attackType: 'Ranged 10', rangeLine: 'Ranged 10',
      keywords: ['Arcane', 'Fire', 'Implement', 'Summoning'], className: 'Wizard', level: 1, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
      ...companionLinesFrom({
        ' Standard action': 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.',
        ' Opportunity Attack': 'Melee 1; targets one creature; Intelligence vs. Reflex; 1d8 + Intelligence modifier fire damage.',
      }),
    };
    const notes: string[] = [];
    const cmds = compileSummonCommands(p, { ...CTX, level: 1, implementEnhancement: 2 }, 'fire warrior', ['arcane', 'fire', 'implement', 'summoning'], n => notes.push(n));
    assert.equal(cmds.length, 2);
    assert.equal(cmds[0].action, 'standard');
    assert.equal(cmds[1].action, 'opportunity');
    assert.deepEqual(cmds[1].area, { kind: 'melee', reach: 1 });
    // The summoner's half level (0 at L1), Intelligence modifier (+3) and implement enhancement (+2).
    assert.deepEqual(cmds[1].attack, { vs: 'ref', bonus: 5, kind: 'melee', implement: true });
    assert.deepEqual(cmds[1].hit, [{ kind: 'damage', damage: { dice: '1d8', ability: 'int', type: ['fire'] } }]);
    assert.deepEqual(notes, []);
  });

  it('a command with no attack line at all is an EFFECT command about the creature, and its prose is reported clause by clause (Mage Hand\'s " Minor Action")', () => {
    const notes: string[] = [];
    const cmds = compileSummonCommands({
      id: 'mh', name: 'Mage Hand', usage: 'At-Will', actionType: 'Minor Action', attackType: 'Ranged 5', rangeLine: 'Ranged 5',
      keywords: ['Arcane', 'Conjuration'], className: 'Wizard', level: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
      commandLines: [{ action: ' Minor Action', text: 'The hand picks up or manipulates an object weighing 20 pounds or less. It can hold only one object at a time.' }],
    }, { ...CTX, level: 1 }, 'hand', ['arcane', 'conjuration'], n => notes.push(n));
    assert.equal(cmds.length, 1);
    assert.equal(cmds[0].action, 'minor');
    assert.equal(cmds[0].kind, 'utility');
    assert.equal(cmds[0].attack, undefined);
    assert.deepEqual(cmds[0].effect, []);
    assert.deepEqual(notes, [
      'Hand: minor action: The hand picks up or manipulates an object weighing 20 pounds or less',
      'Hand: minor action: It can hold only one object at a time',
    ]);
  });

  it('the Intrinsic Nature\'s body ("it attacks the nearest enemy within its reach… you take 10 fire damage") — the summon is the TARGET, the summoner "you", and the attack-choice sentences are REPORTED', () => {
    const r = parseEffectText('it attacks the nearest enemy within its reach. If no enemies are within its reach, it attacks the nearest creature within reach of it. Otherwise it moves its speed toward the nearest enemy. In addition, you take 10 fire damage and take a -2 penalty to AC until the end of your next turn.', { who: 'trait', objectName: 'rockfire dreadnought', sourceLabel: 'Summon Rockfire Dreadnought' });
    assert.deepEqual(r.effects, [
      { kind: 'move', squares: 'speed', who: 'target' },
      { kind: 'damage', damage: { dice: '10', type: ['fire'], auto: true }, who: 'self' },
      { kind: 'defenseBonus', bonusType: 'untyped', value: -2, which: ['ac'], duration: 'eont', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, [
      'it attacks the nearest enemy within its reach',
      'If no enemies are within its reach, it attacks the nearest creature within reach of it',
      'toward the nearest enemy',
    ]);
  });

  // GRIND w10 RAISED (not weakened): the scoped defence half was reported only because it is a SECOND CONJUNCT and
  // the defence reader demanded a verb of its own. The same sentence WITH the verb — "you gain a +4 power bonus to
  // all defenses against opportunity attacks" — has compiled to exactly this `defenseBonus`, `against` and all,
  // since S3; so the wave that lets a joiner stand in for the verb claims the whole Symbiosis, not half of it.
  it('a Symbiosis that IS a modifier (Summon Dust Devil) gives the summoner the bonus for the encounter, the half of it scoped to opportunity attacks included', () => {
    const r = parseEffectText('you gain a +2 power bonus to speed and a +4 power bonus to all defenses against opportunity attacks.', { who: 'trait', sourceLabel: 'Summon Dust Devil', lineDuration: 'encounter' });
    assert.deepEqual(r.effects, [
      { kind: 'defenseBonus', value: 4, which: 'all', duration: 'encounter', who: 'self', against: { opportunity: true } },
      { kind: 'modifier', modifier: { source: 'Summon Dust Devil', applies: 'speed', type: 'power', value: 2 }, duration: 'encounter', who: 'self' },
    ]);
    assert.deepEqual(r.notAutomated, []);
  });

  it('a Symbiosis that is a TRIGGER sentence (Summon Succubus) has no standing shape at all — reported whole, never half-applied', () => {
    const r = parseEffectText('each creature you hit with a basic or at-will attack takes a -4 penalty to attacks rolls made against you until the end of its next turn.', { who: 'trait', sourceLabel: 'Summon Succubus', lineDuration: 'encounter' });
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['each creature you hit with a basic or at-will attack takes a -4 penalty to attacks rolls made against you until the end of its next turn']);
  });

  // ── silently wrong: recorded, NOT pinned ────────────────────────────────
  // Summon Rockfire Dreadnought's Symbiosis reads "While the summoned rockfire dreadnought is present, you gain a +2
  // power bonus to AC and each creature that hits you with a melee attack takes 5 fire damage." The body parses to
  //   actual: [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true }, who: 'self' }]   (no note)
  // — the +2 AC modifier is LOST with no note, and the fire damage, which belongs to whoever hits the summoner, is
  // dealt to the summoner unconditionally. The row this stage would have written:
  // it('a Symbiosis that is a modifier AND a trigger keeps the modifier and reports the trigger', () => {
  //   const r = parseEffectText('you gain a +2 power bonus to AC and each creature that hits you with a melee attack takes 5 fire damage.', { who: 'trait', sourceLabel: 'Summon Rockfire Dreadnought', lineDuration: 'encounter' });
  //   assert.deepEqual(r.effects, [{ kind: 'modifier', modifier: { source: 'Summon Rockfire Dreadnought', applies: 'defense', type: 'power', value: 2, defenses: ['ac'] }, duration: 'encounter', who: 'self' }]);
  //   assert.deepEqual(r.notAutomated, ['each creature that hits you with a melee attack takes 5 fire damage']);
  // });
  //
  // A command whose text opens "Triggered when …;" (Summon Guard Drake's "  Immediate Interrupt", 2 cards) is not the
  // "Trigger: … Effect: …" shape `compileSummonCommands` knows. The trigger clause is reported, but it also stays in
  // the hit text, so the damage is counted TWICE:
  //   actual hit: [{ damage 1d8 + wis }, { damage 1d8 + wis, auto: true }]
});

describe("S7 volume — summon.conjuration: what the corpus's conjurations are and how they move", () => {
  it('Mage Hand: the clock is "until the end of your next turn OR until you use this power again"; the object prose comes back for the rider grammar', () => {
    // NOTE: `label` reads "spectral" — the noun phrase stops at the comma in "a spectral, floating hand"
    // (recorded in the stage notes; not asserted here so a fix is not blocked by this row).
    const cj = parseConjurationText('You conjure a spectral, floating hand in an unoccupied square within range. The hand lasts until the end of your next turn or until you use this power again. If you are holding an object when you use this power, the hand can move the object into a pack, a pouch, a sheath, or a similar container and simultaneously move any one object carried or worn anywhere on your body into your hand. While the hand persists, you can take the following actions.', { level: 1 });
    assert.deepEqual(cj.duration, { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', also: 'eont' });
    assert.equal(cj.rest.length, 2);
    assert.deepEqual(cj.notAutomated, []);
  });

  it('Mage Hand\'s " Move Action" line read as prose moves the hand 5 squares and reports the carrying clause (the conjuration branch reads the same line as the conjuration\'s move)', () => {
    const r = parseEffectText('The hand moves up to 5 squares in any direction, carrying the object it holds.', { ...EFFECT, sourceLabel: 'Mage Hand', actorName: 'hand' });
    assert.deepEqual(r.effects, [{ kind: 'move', squares: 5, who: 'self' }]);
    assert.deepEqual(r.notAutomated, ['in any direction carrying the object it holds']);
  });

  it('Twilight Assassin: "Whenever you use a move action, you can also move the duplicate 5 squares" rides the owner\'s move; "You can flank enemies with the duplicate" is a rule the engine has no slot for', () => {
    const cj = parseConjurationText('You conjure a shadowy duplicate of yourself in an unoccupied square adjacent to the primary target. The duplicate occupies its space, and it lasts until the end of the encounter. Whenever you use a move action, you can also move the duplicate 5 squares. You can flank enemies with the duplicate, but your allies cannot. Until the duplicate vanishes, it can use the Twilight Assassin Attack power.', { level: 5 });
    assert.equal(cj.label, 'shadowy duplicate');
    assert.equal(cj.duration, 'encounter');
    assert.deepEqual(cj.move, { squares: 5, cost: 'withMove' });
    assert.deepEqual(cj.rest, [
      'You can flank enemies with the duplicate, but your allies cannot.',
      'Until the duplicate vanishes, it can use the Twilight Assassin Attack power.',
    ]);
  });

  it('Disguise Self / Beak Mask: "The illusion lasts for 1 hour, although you can end it as a minor action." gives the minor-action dismissal — the hour outlasts the fight (the encounter clock)', () => {
    const cj = parseConjurationText('The illusion lasts for 1 hour, although you can end it as a minor action.', { level: 1 });
    assert.equal(cj.endAs, 'minor');
    // S7 fix stage: an hour outlasts any fight — the encounter's clock, so the illusion does not end at the next turn.
    assert.equal(cj.duration, 'encounter');
    assert.deepEqual(cj.rest, []);
    assert.deepEqual(cj.notAutomated, []);
  });

  it('Phantasmal Henchman: "As a move action, you can move the conjuration 6 squares" costs the owner a move action; the flanking sentence stays a rider', () => {
    const cj = parseConjurationText('The phantasmal henchman remains until the end of your next turn. Your allies can flank with the phantasmal henchman. As a move action, you can move the conjuration 6 squares.', { level: 3 });
    assert.equal(cj.duration, 'eont');
    assert.deepEqual(cj.move, { squares: 6, cost: 'move' });
    assert.deepEqual(cj.rest, ['Your allies can flank with the phantasmal henchman.']);
  });

  it('Spellplague Guardians: FIVE conjurations blocking enemies — "you can move EACH conjuration 3 squares" rides the move action of the owner, the same shape the singular spelling gets', () => {
    const cj = parseConjurationText("You conjure five human-shaped creatures. Each occupies 1 square. When you take a move action, you can move each conjuration 3 squares. Enemies can't enter a square occupied by a conjured guardian, but allies can move through the guardians' spaces as if the guardians were allies.", { level: 22 });
    assert.equal(cj.blocks, 'enemies');
    assert.deepEqual(cj.move, { squares: 3, cost: 'withMove' });
    assert.deepEqual(cj.rest, []);
    assert.deepEqual(cj.notAutomated, []);
  });

  it('Mirror Darkly: "The shade can be attacked. It uses your defenses, and it is destroyed if it takes any damage." is the owner\'s defenses with a threshold of 1', () => {
    const cj = parseConjurationText('You conjure a shade in an unoccupied square within range. The shade occupies its square and lasts until the end of your next turn. The shade can be attacked. It uses your defenses, and it is destroyed if it takes any damage.', { level: 6 });
    assert.equal(cj.label, 'shade');
    assert.equal(cj.duration, 'eont');
    assert.deepEqual(cj.attackable, { defenses: 'owner', threshold: 1 });
  });

  it('Wall of Stone: "Each square of the wall has 100 hit points" is a POOL, not a threshold; the height, the obstacle and the crumbling stay riders', () => {
    const cj = parseConjurationText('You conjure a wall of rough stone. The wall can be up to 6 squares high and must be on a solid surface. The wall is a solid obstacle. Each square of the wall has 100 hit points and crumbles into difficult terrain if it is destroyed. The whole wall crumbles into difficult terrain at the end of the encounter.', { level: 16 });
    assert.deepEqual(cj.attackable, { defenses: 'owner', hp: 100 });
    assert.equal(cj.rest.length, 3);
    assert.deepEqual(cj.notAutomated, []);
  });

  it('Glamor Blade: the duplicate blocks enemies, and "disappears if you end any turn more than 5 squares away from it" is a leash the conjuration reader has no field for — it comes back whole', () => {
    const cj = parseConjurationText("Enemies cannot move through the duplicate's space, but allies can. The duplicate disappears if you end any turn more than 5 squares away from it.", { level: 9 });
    assert.equal(cj.blocks, 'enemies');
    assert.equal(cj.attackable, undefined);
    assert.deepEqual(cj.rest, ['The duplicate disappears if you end any turn more than 5 squares away from it.']);
  });

  it('Wall of Fire: the start-of-turn burn beside the wall becomes the conjuration\'s aura; the height, the line of sight and the movement cost come back as riders', () => {
    const cj = parseConjurationText('You conjure a wall of fire that lasts until the end of your next turn. The wall can be up to 4 squares high. Any creature that starts its turn adjacent to the wall takes 1d6 + Intelligence modifier fire damage. The wall blocks line of sight. Each square of movement that includes one or more squares of the wall costs 3 extra squares of movement.', { level: 9, keywords: ['fire'] });
    assert.equal(cj.duration, 'eont');
    assert.deepEqual(cj.aura, { radius: 1, effects: { onStartTurn: [{ kind: 'damage', damage: { dice: '1d6', ability: 'int', type: ['fire'], auto: true } }], filter: 'creature' } });
    assert.equal(cj.rest.length, 3);
    assert.deepEqual(cj.notAutomated, []);
  });
});
