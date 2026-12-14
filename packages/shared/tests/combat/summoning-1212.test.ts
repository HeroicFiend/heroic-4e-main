/**
 * 0.8.367 (lane S) — the Summoning keyword as the rules print it (Rules Compendium p.120-121, PHB2 p.221, PHB3 p.218;
 * the site's glossary entry "Summoning"), one row per rule, on the artificer's printed cards compiled the way the sheet
 * compiles them (heroic4e.com/api/entries/<id>, fields pasted below). The cards had compiled to no creature at all:
 * "You create a Medium obedient servant …" was not read as a summoning sentence, and the commands printed under
 * flush-left keys ("Standard action", "Minor Action") were dropped.
 *
 * Run: npx tsx --test packages/shared/tests/combat/summoning-1212.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, noEv, pc, monster, power, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { summonShownName } from '../../src/combat/effectText.js';
import { describeEvent } from '../../src/combat/describe.js';
import type { Effect } from '../../src/combat/index.js';
import { placementOf } from '../../src/combat/engine/conjurations.js';

const AB = { str: 10, con: 13, dex: 12, int: 18, wis: 14, cha: 10 };

/** Obedient Servant (Artificer Attack 1, prod 45e39835). */
const SERVANT = {
  id: 'pw-servant', name: 'Obedient Servant', keywords: ['Arcane', 'Implement', 'Summoning'], action: 'Minor Action', range: 'Ranged 5', type: 'Attack',
  fields: {
    Effect: 'You create a Medium obedient servant in an unoccupied square within range. The servant has speed 6. Any marked enemy that starts its turn adjacent to the servant takes damage equal to your Wisdom modifier. You can give the obedient servant the following special commands.',
    Keywords: 'Arcane, Implement, Summoning',
    ' Standard action': 'Melee 1 or Ranged 5; targets one creature; Intelligence + 2 vs. AC; 1d10 + Intelligence modifier damage.',
    ' Opportunity Attack': 'Melee 1; targets one creature; Intelligence + 2 vs. AC; 1d10 + Intelligence modifier damage, and the target is marked until the end of your next turn.',
  },
};
/** Flameheart Defender (Artificer Attack 5, prod 916003ac) — its keys are printed flush left. */
const FLAMEHEART = {
  id: 'pw-flameheart', name: 'Flameheart Defender', keywords: ['Arcane', 'Fire', 'Implement', 'Summoning'], action: 'Standard action', range: 'Ranged 5', type: 'Attack',
  fields: {
    Effect: 'You create a Small flameheart defender in an unoccupied square within range. The flameheart defender has speed 6. Any enemy adjacent to the flameheart defender at the start of your turn is marked by it. You can give the flameheart defender the following special commands.',
    Keywords: 'Arcane, Fire, Implement, Summoning',
    'No Action': 'When the flameheart defender drops to 0 hit points, it must make the following attack: Close burst 2; targets each creature in burst; Intelligence vs. Reflex; 1d8 + Wisdom modifier fire damage.',
    'Standard action': 'Melee 1 or Ranged 5; targets one creature; Intelligence + 2 vs. AC; 2d6 + Intelligence modifier fire damage.',
    'Opportunity Attack': 'Melee 1; targets one creature; Intelligence + 2 vs. AC; 2d6 + Intelligence modifier fire damage.',
  },
};
/** Dancing Weapon (Artificer Attack 5, prod 86451079). */
const DANCING = {
  id: 'pw-dancing', name: 'Dancing Weapon', keywords: ['Arcane', 'Summoning', 'Weapon'], action: 'Minor Action', range: 'Ranged 5', type: 'Attack',
  fields: {
    Effect: "You throw a melee weapon you are holding into an unoccupied square within range. The weapon has speed 0 and fly 6 (hover). The weapon is considered to be a Small creature. When the dancing weapon drops to 0 hit points, it is not destroyed, and you don't lose a healing surge. Instead, the weapon returns to your hand. The dancing weapon cannot open or close a door or container, or pick up or drop an item. You can give the dancing weapon the following special commands.",
    Keywords: 'Arcane, Summoning, Weapon',
    'Minor Action': 'Melee 1; targets one creature; Intelligence vs. AC; 1[W] + Intelligence modifier damage.',
    'Opportunity Attack': 'Melee 1; targets one creature; Intelligence vs. AC; 1[W] + Intelligence modifier damage.',
  },
};

function compile(card: typeof SERVANT, level = 5): { def: PowerDef; notes: string[] } {
  const input: PcPowerInput = {
    id: card.id, name: card.name, usage: 'Daily', usageRaw: 'Daily', actionType: card.action, attackType: 'Ranged', rangeLine: card.range,
    keywords: card.keywords, className: 'Artificer', level, target: null, attackLine: null, hitLine: null, missLine: null,
    effectLine: card.fields.Effect, triggerLine: null, specialLine: null, requirementLine: null, computedAttackBonus: null,
    computedDamageExpression: null, targetDefense: null, type: card.type, ...companionLinesFrom(card.fields),
  } as PcPowerInput;
  const cp = compilePcPower(input, { level, abilities: AB, weaponDieExpr: '1d8', enduranceTrained: false, implementEnhancement: 1 });
  return { def: cp.def as PowerDef, notes: cp.notAutomated ?? [] };
}
const summonOf = (def: PowerDef) => def.effect.find((e): e is Extract<Effect, { kind: 'summon' }> => e.kind === 'summon')!;

function orcClub(flat: number): PowerDef {
  return power({ id: `pw-club-${flat}`, name: `Club ${flat}`, keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { flat, type: [] } }] });
}

/** The artificer at (2,2) acting first (60 hp: bloodied 30; surge value 15), an orc at `orcAt`. */
function table(cards: PowerDef[], o: { orcAt?: { x: number; y: number }; surges?: number; walls?: string[]; orcPowers?: PowerDef[] } = {}): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 12, { blocked: o.walls ?? [] }),
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, level: 5, powers: cards, maxHp: 60, surges: o.surges ?? 8, surgeValue: 15, defenses: { ac: 18, fort: 14, ref: 15, will: 17 } }),
      monster('orc', { pos: { ...(o.orcAt ?? { x: 6, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...(o.orcPowers ? { powers: o.orcPowers } : {}) }),
    ],
  }));
  r.start();
  r.d20(15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15);
  return r;
}

describe('0.8.367 — the Summoning keyword, read from the card', () => {
  it('"You create a Medium obedient servant in an unoccupied square within range": a summon of that size and speed, placed by the seat within the range, with both printed commands (the "Melee 1 or Ranged 5" one made either way)', () => {
    const { def, notes } = compile(SERVANT);
    const s = summonOf(def);
    assert.ok(s, 'the card summons');
    assert.equal(s.label, 'obedient servant');
    assert.equal(s.monster.size, 'medium');
    assert.equal(s.monster.speed, 6);
    assert.deepEqual(s.placement, { range: 5, unoccupied: true });
    assert.deepEqual(s.monster.powers.map(p => [p.action, p.area.kind]), [['standard', 'melee'], ['standard', 'ranged'], ['opportunity', 'melee']]);
    // "Intelligence + 2 vs. AC" at level 5: half level 2 + Int 4 + 2 + implement 1.
    assert.equal(s.monster.powers[0].attack?.bonus, 9);
    // "Any marked enemy that starts its turn adjacent to the servant takes damage equal to your Wisdom modifier" is the
    // servant's aura, gated on the mark — not damage on the use's target.
    assert.equal(s.monster.passives?.auras?.[0].radius, 1);
    assert.equal(def.effect.filter(e => e.kind !== 'summon').length, 0);
    assert.deepEqual(notes, []);
  });

  it('flush-left command keys on a summoning card are commands (Flameheart Defender: "Standard action", "Opportunity Attack", "No Action")', () => {
    assert.equal(companionLinesFrom(FLAMEHEART.fields).commandLines?.length, 3);
    assert.equal(companionLinesFrom({ 'Standard Action': 'Melee 1; …', Keywords: 'Arcane, Polymorph' }).commandLines, undefined, 'not on another card');
  });
});

describe('0.8.367 — the summoning rules in the engine', () => {
  it('appears in the picked unoccupied square, an ally of the summoner\'s side, owned by the summoner', () => {
    const r = table([compile(SERVANT).def]);
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    const s = r.at(id);
    assert.deepEqual({ x: s.pos.x, y: s.pos.y }, { x: 4, y: 3 });
    assert.equal(s.side, r.at('hero').side);
    assert.equal(s.ownerId, 'hero');
    // "within range": the seat's pick is the square the card offers (the conjurations' placement), and a square
    // beyond Ranged 5 is refused.
    assert.deepEqual(placementOf(compile(SERVANT).def), { range: 5 });
    const far = table([compile(SERVANT).def]).check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(12, 2) });
    assert.equal(far.legal, false);
    assert.ok(far.reasons.some(x => /outside range 5/.test(x)), far.reasons.join('; '));
  });

  it('its hit points are the summoner\'s bloodied value and its defenses the summoner\'s, not counting a temporary bonus', () => {
    const r = table([compile(SERVANT).def]);
    r.at('hero').conditions.push({ id: 'tmp-def', kind: 'defenseBonus', duration: { kind: 'untilEndOfEncounter' }, sourceId: 'hero', sourceLabel: 'a temporary +2', data: { value: 2, which: 'all' } } as never);
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    assert.equal(r.at(id).maxHp, 30);
    assert.deepEqual(r.at(id).defenses, { ac: 18, fort: 14, ref: 15, will: 17 });
  });

  it('a command costs the summoner the action it prints (the standard-action attack spends the summoner\'s standard); a minor-action command can be given once a round', () => {
    const r = table([compile(SERVANT).def, compile(DANCING).def], { orcAt: { x: 5, y: 3 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    assert.equal(r.at('hero').actions.minor, 0, 'Obedient Servant is a minor action');
    r.do({ type: 'Attack', actorId: id, powerId: 'pw-servant-cmd-1', targetIds: ['orc'] });
    assert.equal(r.at('hero').actions.standard, 0);
    // The dancing weapon's attack is a minor-action command: once per round.
    r.endTurn(); r.endTurn();
    const w = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-dancing', origin: cell(4, 2) }), 'Summoned').combatantId;
    r.at('hero').actions.minor = 1;
    r.do({ type: 'Attack', actorId: w, powerId: 'pw-dancing-cmd-1', targetIds: ['orc'] });
    r.at('hero').actions.minor = 1;
    const again = r.check({ type: 'Attack', actorId: w, powerId: 'pw-dancing-cmd-1', targetIds: ['orc'] });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /once per round/.test(x)), again.reasons.join('; '));
  });

  it('with no move command on its card, the summon moves on the summoner\'s minor action, once a round', () => {
    const r = table([compile(SERVANT).def], { orcAt: { x: 10, y: 8 } });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    r.at('hero').actions.minor = 1;
    const path = [5, 6, 7, 8, 9, 10].map(x => cell(x, 3));
    const move = r.check({ type: 'Move', actorId: id, path, mode: 'walk' });
    assert.equal(move.legal, true, move.reasons.join('; '));
    assert.equal(move.cost.action, 'minor');
    r.do({ type: 'Move', actorId: id, path, mode: 'walk' });
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.move, 1, 'the summoner keeps its move action');
    // Its speed spent, another move is a second command — and a minor-action command is given once a round.
    r.at('hero').actions.minor = 1;
    const second = r.check({ type: 'Move', actorId: id, path: [cell(11, 3)], mode: 'walk' });
    assert.equal(second.legal, false);
    assert.ok(second.reasons.some(x => /once per round/.test(x)), second.reasons.join('; '));
  });

  it('the summoner commands it only with line of effect to it', () => {
    // A wall from (4,1) to (4,10) between the artificer at (2,2) and the servant at (6,3).
    const wall = Array.from({ length: 10 }, (_, i) => `4,${i + 1}`);
    const r = table([compile(SERVANT).def], { orcAt: { x: 7, y: 3 }, walls: wall });
    const def = compile(SERVANT).def;
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, origin: cell(3, 3) }), 'Summoned').combatantId;
    r.at(id).pos = { x: 6, y: 3, elev: 0 };
    const cmd = r.check({ type: 'Attack', actorId: id, powerId: 'pw-servant-cmd-1', targetIds: ['orc'] });
    assert.equal(cmd.legal, false);
    assert.ok(cmd.reasons.some(x => /line of effect/.test(x)), cmd.reasons.join('; '));
  });

  it('it lasts until the end of the encounter: the fight\'s end removes it', () => {
    const r = table([compile(SERVANT).def]);
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    assert.equal(r.at(id).status.removed, true);
  });

  it('it can be dismissed with a minor action', () => {
    const r = table([compile(SERVANT).def]);
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    r.at('hero').actions.minor = 1;
    const end = r.check({ type: 'EndEffect', actorId: 'hero', effectId: id });
    assert.equal(end.cost.action, 'minor');
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: id });
    assert.equal(r.at(id).status.removed, true);
  });

  it('dropped to 0 hit points it is destroyed and the summoner loses a healing surge; with none left, damage equal to half its bloodied value', () => {
    const r = table([compile(SERVANT).def], { orcAt: { x: 5, y: 3 }, orcPowers: [orcClub(40)] });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    r.endTurn();
    const gone = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] }), 'SummonDestroyed');
    assert.equal(gone.surgeLost, true);
    assert.equal(r.at('hero').surges, 7);
    // No surges: half the bloodied value (60 → bloodied 30 → 15).
    const r2 = table([compile(SERVANT).def], { orcAt: { x: 5, y: 3 }, orcPowers: [orcClub(40)], surges: 0 });
    const id2 = ev(r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned').combatantId;
    r2.endTurn();
    const gone2 = ev(r2.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id2] }), 'SummonDestroyed');
    assert.equal(gone2.hpLost, 15);
    assert.equal(r2.at('hero').hp, 45);
  });

  it('the card\'s exception holds: the dancing weapon at 0 hit points costs no healing surge', () => {
    const r = table([compile(DANCING).def], { orcAt: { x: 5, y: 3 }, orcPowers: [orcClub(40)] });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-dancing', origin: cell(4, 3) }), 'Summoned').combatantId;
    assert.equal(r.at(id).sizeCells, 1);
    r.endTurn();
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] });
    noEv(events, 'SummonDestroyed');
    assert.equal(r.at('hero').surges, 8);
  });

  it('"When the flameheart defender drops to 0 hit points, it must make the following attack: Close burst 2": the burst is made as it falls', () => {
    const r = table([compile(FLAMEHEART).def], { orcAt: { x: 5, y: 3 }, orcPowers: [orcClub(40)] });
    const id = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-flameheart', origin: cell(4, 3) }), 'Summoned').combatantId;
    r.endTurn();
    const hp = r.at('orc').hp;
    r.d20(18, 18, 18);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [id] });
    assert.ok(ev(events, 'SummonDestroyed'));
    assert.ok(r.at('orc').hp < hp, 'the burst hit the orc beside it');
  });
});

describe('0.8.367 follow-up — the summon is named as the card names it', () => {
  it('the card\'s capitalisation, from the card\'s name where it holds the creature, else each word capitalised as a creature is', () => {
    assert.equal(summonShownName('obedient servant', 'Obedient Servant'), 'Obedient Servant');
    assert.equal(summonShownName('lantern archon', 'Summon Lantern Archon'), 'Lantern Archon');
    assert.equal(summonShownName('clockwork spider', 'Clockwork Spiders'), 'Clockwork Spider');
    assert.equal(summonShownName('angel of light', 'Some Other Card'), 'Angel of Light');
    assert.equal(summonShownName('servant', 'Obedient Servant'), 'Servant');
  });

  it('the summon, its commands, and the log lines it appears and falls in read "Obedient Servant"', () => {
    const { def } = compile(SERVANT);
    const s = summonOf(def);
    assert.equal(s.label, 'obedient servant', 'the grammar keeps its noun');
    assert.equal(s.monster.name, 'Obedient Servant');
    assert.ok(s.monster.powers.every(p => p.name.startsWith('Obedient Servant: ')), s.monster.powers.map(p => p.name).join(', '));
    const r = table([def], { orcAt: { x: 5, y: 3 }, orcPowers: [orcClub(40)] });
    const made = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-servant', origin: cell(4, 3) }), 'Summoned');
    assert.equal(made.label, 'Obedient Servant');
    assert.equal(r.at(made.combatantId).name, 'Obedient Servant');
    r.endTurn();
    const gone = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-club-40', targetIds: [made.combatantId] }), 'SummonDestroyed');
    assert.equal(gone.label, 'Obedient Servant');
    assert.match(describeEvent(r.state, r.log.find(x => x.body.type === 'SummonDestroyed')!)?.text ?? '', /^Obedient Servant is destroyed — /);
    assert.match(describeEvent(r.state, r.log.find(x => x.body.type === 'Summoned')!)?.text ?? '', /summons Obedient Servant\./);
  });
});
