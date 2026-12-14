/**
 * Monster kit compiler — statblock HTML → engine PowerDefs.
 *
 * The fixtures are real compendium entries in both statblock dialects
 * (MM3 sections + MM1 one-paragraph powers), run through the SAME
 * converter the VTT uses (`client/src/utils/compendiumMonster.ts`) so a
 * converter regression breaks these tests, not just the UI. Everything the
 * compiler cannot express has to show up in `coverage.misses` — the
 * "fails loud" block asserts that too.
 *
 * Run: npx tsx --test packages/shared/tests/combat/compile-monster.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { parseCompendiumMonster } from '../../../client/src/utils/compendiumMonster.js';
import { compileMonster, monsterSetupFrom, parseTriggerText, predicateFromPhrase, type CompiledMonster } from '../../src/combat/compileMonster.js';
import type { Effect, PowerDef } from '../../src/combat/types.js';
import type { Monster, MonsterPower, MonsterTrait } from '../../src/monsterTypes.js';

// ── Fixture harness ───────────────────────────────────────────────────────

const cache = new Map<string, { monster: Monster; compiled: CompiledMonster }>();

function load(slug: string): { monster: Monster; compiled: CompiledMonster } {
  const hit = cache.get(slug);
  if (hit) return hit;
  const html = readFileSync(new URL(`./fixtures/${slug}.html`, import.meta.url), 'utf8');
  const monster = parseCompendiumMonster({ id: slug, name: slug, level: null, fields: {}, description: html });
  assert.ok(monster, `fixture ${slug} did not parse`);
  const compiled = compileMonster(monster);
  const entry = { monster, compiled };
  cache.set(slug, entry);
  return entry;
}

function power(slug: string, name: string): PowerDef {
  const found = load(slug).compiled.powers.find(p => p.name === name);
  assert.ok(found, `${slug} has no power named ${name} (has: ${load(slug).compiled.powers.map(p => p.name).join(', ')})`);
  return found;
}

function powers(slug: string, name: string): PowerDef[] {
  return load(slug).compiled.powers.filter(p => p.name === name);
}

const kinds = (fx: Effect[]): string[] => fx.map(e => e.kind);
const find = <K extends Effect['kind']>(fx: Effect[], kind: K): Extract<Effect, { kind: K }> => {
  const e = fx.find(x => x.kind === kind);
  assert.ok(e, `no ${kind} effect in ${JSON.stringify(fx)}`);
  return e as Extract<Effect, { kind: K }>;
};

// ── Young Black Dragon (MM3 solo) ─────────────────────────────────────────

describe('compileMonster — Young Black Dragon (MM3 solo)', () => {
  it('setup carries the statblock header', () => {
    const { setup } = load('young-black-dragon').compiled;
    assert.equal(setup.level, 4);
    assert.equal(setup.groupRole, 'solo');
    assert.equal(setup.role, 'lurker');
    assert.equal(setup.size, 'large');
    assert.equal(setup.maxHp, 208);
    assert.deepEqual(setup.defenses, { ac: 18, fort: 16, ref: 18, will: 15 });
    assert.equal(setup.actionPoints, 2);
    assert.equal(setup.saveBonus, 5);
    assert.equal(setup.initiativeBonus, 11);
    assert.equal(setup.perception, 9);
    assert.equal(setup.xp, 875);
    assert.deepEqual(setup.speeds, { fly: 7, swim: 7 });
    assert.deepEqual(setup.expendedPowerIds, []);
  });

  it('Bite is melee reach 2 with ongoing acid and a flat miss', () => {
    const p = power('young-black-dragon', 'Bite');
    assert.deepEqual(p.area, { kind: 'melee', reach: 2 });
    assert.deepEqual(p.targets, { count: 'one', filter: 'creature', text: 'one creature' });
    assert.deepEqual(p.attack, { vs: 'ac', bonus: 9, kind: 'melee' });
    assert.deepEqual(p.usage, { kind: 'atWill' });
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '2d8+4', type: [] });
    assert.deepEqual(find(p.hit, 'ongoing'), { kind: 'ongoing', amount: 5, type: 'acid', who: 'target' });
    assert.deepEqual(find(p.miss, 'damage').damage, { dice: '5', type: ['acid'], auto: true });
    assert.equal(p.notAutomated, undefined);
  });

  it('Claw hits two targets, or one target twice', () => {
    const p = power('young-black-dragon', 'Claw');
    assert.equal(p.targets.count, 'two');
    assert.equal(p.targets.attacksPerTarget, 2);
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '2d6+5', type: [] });
  });

  it('Breath Weapon is a close blast 5 on recharge 5 with half on a miss', () => {
    const p = power('young-black-dragon', 'Breath Weapon');
    assert.deepEqual(p.area, { kind: 'closeBlast', size: 5 });
    assert.equal(p.targets.count, 'each');
    assert.equal(p.targets.filter, 'enemy');
    assert.deepEqual(p.attack, { vs: 'ref', bonus: 7, kind: 'close' });
    assert.deepEqual(p.usage, { kind: 'recharge', value: 5 });
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '2d8+3', type: ['acid'], halfOnMiss: true });
    assert.deepEqual(find(p.hit, 'ongoing'), { kind: 'ongoing', amount: 5, type: 'acid', who: 'target' });
  });

  it('Shroud of Gloom is an automatic-hit close burst 5 debuff', () => {
    const p = power('young-black-dragon', 'Shroud of Gloom');
    assert.deepEqual(p.area, { kind: 'closeBurst', size: 5 });
    assert.equal(p.attack, undefined);
    assert.deepEqual(p.effect, [
      { kind: 'vulnerable', value: 5, type: 'acid', duration: 'encounter', who: 'target' },
      { kind: 'attackPenalty', value: -2, duration: 'encounter', who: 'target' },
    ]);
    assert.match((p.notAutomated ?? []).join(' '), /Heal check/);
  });

  it('Tail Sweep is an opportunity-action riposte', () => {
    const p = power('young-black-dragon', 'Tail Sweep');
    assert.ok(p.trigger);
    assert.equal(p.trigger.when, 'enemyMissesMe');
    assert.deepEqual(p.trigger.filter?.attackKind, ['melee']);
    assert.equal(p.trigger.actionCost, 'opportunity');
    const then = p.trigger.then.power;
    assert.ok(then, 'the response should be a compiled attack');
    assert.deepEqual(then.area, { kind: 'melee', reach: 3 });
    assert.deepEqual(then.attack, { vs: 'ref', bonus: 7, kind: 'melee' });
    assert.deepEqual(kinds(then.hit), ['damage', 'knockProne', 'damage']);
    assert.deepEqual(then.hit[0], { kind: 'damage', damage: { dice: '1d6+2', type: [] } });
    assert.deepEqual(then.hit[2], {
      kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'targetAlliesAdjacent',
    });
  });

  it('Bloodied Breath is a free-action recharge on first bloodied', () => {
    const p = power('young-black-dragon', 'Bloodied Breath');
    assert.ok(p.trigger);
    assert.equal(p.trigger.when, 'firstBloodied');
    assert.equal(p.trigger.actionCost, 'free');
    assert.deepEqual(p.trigger.then.effects, [
      { kind: 'rechargeOther', powerName: 'Breath Weapon', use: true },
    ]);
  });

  it('passives carry resistance, movement traits and the two trait triggers', () => {
    const { passives } = load('young-black-dragon').compiled;
    assert.deepEqual(passives.resist, [{ type: 'acid', value: 10 }]);
    assert.ok(passives.traits.includes('aquatic'));
    const acidic = passives.triggers.find(t => t.label === 'Acidic Blood');
    assert.ok(acidic, 'Acidic Blood should compile to a passive trigger');
    assert.equal(acidic.when, 'takesDamage');
    assert.equal(acidic.filter?.whileBloodied, true);
    assert.deepEqual(acidic.then.effects, [{
      kind: 'damage', damage: { dice: '5', type: ['acid'], auto: true }, who: 'eachAdjacentCreature',
    }]);
    const recovery = passives.triggers.find(t => t.label === 'Action Recovery');
    assert.ok(recovery);
    assert.equal(recovery.when, 'endOfTurn');
    assert.deepEqual(recovery.then.effects, [{
      kind: 'endEffects', which: ['dazed', 'stunned', 'dominated'], who: 'self',
    }]);
  });

  it('coverage is honest about Instinctive Devouring', () => {
    const { coverage } = load('young-black-dragon').compiled;
    assert.equal(coverage.total, 10);
    assert.ok(coverage.score > 0.6 && coverage.score < 0.95, `score ${coverage.score} out of range`);
    assert.ok(coverage.misses.some(m => m.power === 'Instinctive Devouring'),
      `misses: ${JSON.stringify(coverage.misses.map(m => m.power))}`);
  });

  it('monsterSetupFrom produces a placeable MonsterSetup', () => {
    const { monster } = load('young-black-dragon');
    const setup = monsterSetupFrom(monster, { id: 'm1', pos: { x: 3, y: 4, elev: 0 }, roomId: 'r1' });
    assert.equal(setup.kind, 'monster');
    assert.equal(setup.id, 'm1');
    assert.equal(setup.side, 'enemy');
    assert.equal(setup.controller, 'brain');
    assert.deepEqual(setup.pos, { x: 3, y: 4, elev: 0 });
    assert.equal(setup.roomId, 'r1');
    assert.equal(setup.maxHp, 208);
    assert.equal(setup.powers.length, load('young-black-dragon').compiled.powers.length);
    assert.equal(setup.passives?.resist?.[0]?.type, 'acid');
  });
});

// ── Kobold Dragonshield (MM3 standard) ────────────────────────────────────

describe('compileMonster — Kobold Dragonshield (MM3)', () => {
  it('Short Sword marks on its Effect line', () => {
    const p = power('kobold-dragonshield', 'Short Sword');
    assert.deepEqual(p.area, { kind: 'melee', reach: 1 });
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '1d6+6', type: [] });
    assert.deepEqual(p.effect, [{ kind: 'mark', duration: 'eont', who: 'target' }]);
    assert.equal(p.basic, 'melee');
  });

  it('Dirty Tactics halves on a miss and still slows', () => {
    const p = power('kobold-dragonshield', 'Dirty Tactics');
    assert.deepEqual(p.usage, { kind: 'encounter' });
    assert.equal(find(p.hit, 'damage').damage.halfOnMiss, true);
    assert.deepEqual(find(p.hit, 'condition'), {
      kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target',
    });
    assert.deepEqual(p.miss, [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }]);
  });

  it('Shifty is a minor-action self shift', () => {
    const p = power('kobold-dragonshield', 'Shifty');
    assert.equal(p.action, 'minor');
    assert.deepEqual(p.area, { kind: 'personal' });
    assert.deepEqual(p.effect, [{ kind: 'shift', squares: 1, who: 'self' }]);
  });

  it('Dragonshield Tactics compiles to TWO triggers', () => {
    const both = powers('kobold-dragonshield', 'Dragonshield Tactics');
    assert.equal(both.length, 2);
    // 0.8.318 (round 4): an immediate REACTION to the shift answers the finished shift (`moved`, shift mode, judged from
    // the square it left) — `enemyShiftsFrom` is asked before the shift, where only an interrupt can answer, so the
    // kobold's reaction never came.
    assert.deepEqual(both.map(p => p.trigger?.when), ['moved', 'enemyMovesAdjacent']);
    assert.deepEqual(both[0].trigger?.filter, { adjacent: true, moveMode: ['shift'] });
    for (const p of both) {
      assert.equal(p.trigger?.actionCost, 'immediateReaction');
      assert.deepEqual(p.trigger?.then.effects, [{ kind: 'shift', squares: 1, who: 'self' }]);
    }
    assert.notEqual(both[0].id, both[1].id);
  });

  it('everything in the kobold is automated', () => {
    assert.equal(load('kobold-dragonshield').compiled.coverage.score, 1);
  });
});

// ── Goblin Hexer (MM1 one-paragraph powers) ───────────────────────────────

describe('compileMonster — Goblin Hexer (MM1)', () => {
  it('Blinding Hex is ranged 10 vs Fortitude', () => {
    const p = power('goblin-hexer', 'Blinding Hex');
    assert.deepEqual(p.area, { kind: 'ranged', range: 10 });
    assert.deepEqual(p.attack, { vs: 'fort', bonus: 7, kind: 'ranged' });
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '2d6+1', type: [] });
    assert.deepEqual(find(p.hit, 'condition'), {
      kind: 'condition', condition: 'blinded', duration: 'saveEnds', who: 'target',
    });
  });

  it('Stinging Hex recharges on 5 and reports its conditional rider', () => {
    const p = power('goblin-hexer', 'Stinging Hex');
    assert.deepEqual(p.usage, { kind: 'recharge', value: 5 });
    assert.match((p.notAutomated ?? []).join(' '), /if it moves/);
  });

  it('Vexing Cloud is a sustained area-burst zone', () => {
    const p = power('goblin-hexer', 'Vexing Cloud');
    assert.deepEqual(p.area, { kind: 'areaBurst', size: 3, within: 10 });
    assert.equal(p.attack, undefined);
    assert.equal(p.sustain, 'minor');
    const zone = find(p.effect, 'zone');
    assert.equal(zone.duration, 'sustainMinor');
    assert.deepEqual(zone.shape, { kind: 'areaBurst', size: 3, within: 10 });
    assert.equal(zone.effects.attackPenalty, -2);
    assert.equal(zone.effects.concealment, true);
    assert.equal(zone.effects.filter, 'enemy');
    // ZoneEffects.filter is single-valued — the ally half is reported.
    assert.match((p.notAutomated ?? []).join(' '), /single-valued/);
  });

  it('Incite Bravery reacts to an ally using a power', () => {
    const p = power('goblin-hexer', 'Incite Bravery');
    assert.equal(p.trigger?.when, 'allyUsesPower');
    assert.equal(p.trigger?.actionCost, 'immediateReaction');
    assert.deepEqual(p.trigger?.then.effects, [{ kind: 'shift', optional: true, squares: 2, who: 'ally' }]);
    assert.match((p.notAutomated ?? []).join(' '), /make an attack/);
  });

  it('Goblin Tactics shifts when a melee attack misses', () => {
    const p = power('goblin-hexer', 'Goblin Tactics');
    assert.equal(p.trigger?.when, 'enemyMissesMe');
    assert.deepEqual(p.trigger?.filter?.attackKind, ['melee']);
    assert.equal(p.trigger?.actionCost, 'immediateReaction');
    assert.deepEqual(p.trigger?.then.effects, [{ kind: 'shift', squares: 1, who: 'self' }]);
    assert.equal(p.notAutomated, undefined);
  });

  it('Lead from the Rear declares a redirect interrupt and admits it is unimplemented', () => {
    const p = power('goblin-hexer', 'Lead from the Rear');
    assert.equal(p.trigger?.when, 'targetedByRanged');
    assert.equal(p.trigger?.actionCost, 'immediateInterrupt');
    assert.equal(p.trigger?.interruptEffect, 'redirect');
    assert.match((p.notAutomated ?? []).join(' '), /retarget/);
  });
});

// ── Gnome Arcanist (MM1, header aura) ─────────────────────────────────────

describe('compileMonster — Gnome Arcanist (MM1)', () => {
  it('gives every power its full range string', () => {
    assert.deepEqual(power('gnome-arcanist', 'Dagger').area, { kind: 'melee', reach: 1 });
    assert.deepEqual(power('gnome-arcanist', 'Scintillating Bolt').area, { kind: 'ranged', range: 10 });
    assert.deepEqual(power('gnome-arcanist', 'Startling Glamor').area, { kind: 'ranged', range: 10 });
    assert.deepEqual(power('gnome-arcanist', 'Illusory Terrain').area, { kind: 'closeBurst', size: 5 });
    assert.deepEqual(power('gnome-arcanist', 'Fey Step').area, { kind: 'personal' });
  });

  it('Scintillating Bolt is radiant and dazes', () => {
    const p = power('gnome-arcanist', 'Scintillating Bolt');
    assert.deepEqual(p.keywords, ['radiant']);
    assert.deepEqual(find(p.hit, 'damage').damage, { dice: '1d6+4', type: ['radiant'] });
    assert.deepEqual(find(p.hit, 'condition'), {
      kind: 'condition', condition: 'dazed', duration: 'saveEnds', who: 'target',
    });
  });

  it('Startling Glamor is a minor action that shifts the target', () => {
    const p = power('gnome-arcanist', 'Startling Glamor');
    assert.equal(p.action, 'minor');
    assert.deepEqual(p.attack, { vs: 'will', bonus: 7, kind: 'ranged' });
    assert.deepEqual(p.hit, [{ kind: 'shift', squares: 1, who: 'target' }]);
  });

  it('Illusory Terrain targets each enemy on recharge 4', () => {
    const p = power('gnome-arcanist', 'Illusory Terrain');
    assert.deepEqual(p.usage, { kind: 'recharge', value: 4 });
    assert.equal(p.targets.count, 'each');
    assert.equal(p.targets.filter, 'enemy');
    assert.deepEqual(find(p.hit, 'condition'), {
      kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target',
    });
  });

  it('Fey Step teleports the gnome itself', () => {
    const p = power('gnome-arcanist', 'Fey Step');
    assert.equal(p.action, 'move');
    assert.deepEqual(p.usage, { kind: 'encounter' });
    assert.deepEqual(p.effect, [{ kind: 'teleport', squares: 5, who: 'self' }]);
  });

  it('the header aura becomes an AuraDef', () => {
    const { passives } = load('gnome-arcanist').compiled;
    const aura = passives.auras.find(a => a.label === 'Aura of Illusion');
    assert.ok(aura, `auras: ${JSON.stringify(passives.auras)}`);
    assert.equal(aura.radius, 5);
    assert.equal(aura.effects.concealment, true);
    assert.equal(aura.effects.filter, 'ally');
  });

  it('Fade Away and Reactive Stealth are reported, not faked', () => {
    const p = power('gnome-arcanist', 'Fade Away');
    assert.equal(p.trigger?.when, 'takesDamage');
    assert.match((p.notAutomated ?? []).join(' '), /invisible/);
    const { coverage } = load('gnome-arcanist').compiled;
    assert.ok(coverage.misses.some(m => m.power === 'Reactive Stealth'));
  });
});

// ── Trigger grammar ───────────────────────────────────────────────────────

describe('parseTriggerText', () => {
  it('reads the shapes the corpus prints', () => {
    assert.deepEqual(parseTriggerText('An enemy misses the dragon with a melee attack.'),
      { when: 'enemyMissesMe', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.deepEqual(parseTriggerText('The dragon is first bloodied.'), { when: 'firstBloodied', who: 'self' });
    assert.deepEqual(parseTriggerText('when missed by a melee attack'),
      { when: 'enemyMissesMe', who: 'enemy', filter: { attackKind: ['melee'] } });
    assert.equal(parseTriggerText('when targeted by a ranged attack')?.when, 'targetedByRanged');
    assert.equal(parseTriggerText('when an ally uses goblin tactics')?.when, 'allyUsesPower');
    assert.equal(parseTriggerText('when the gnome arcanist takes damage')?.when, 'takesDamage');
    assert.equal(parseTriggerText('An enemy adjacent to the kobold shifts')?.when, 'enemyShiftsFrom');
    assert.equal(parseTriggerText('an enemy moves to a square adjacent to the kobold')?.when, 'enemyMovesAdjacent');
    assert.equal(parseTriggerText('An enemy leaves a square adjacent to the troll')?.when, 'enemyLeavesAdjacent');
    assert.equal(parseTriggerText('Whenever the dragon ends its turn')?.when, 'endOfTurn');
    assert.equal(parseTriggerText('At the start of its turn')?.when, 'startOfTurn');
    assert.equal(parseTriggerText('The wight drops to 0 hit points')?.when, 'drops');
    assert.equal(parseTriggerText('An enemy enters the aura')?.when, 'entersAura');
    assert.equal(parseTriggerText('An enemy attacks the warder')?.when, 'attacked');
  });

  it('an enemy hitting the owner is `hit` with who: enemy', () => {
    assert.deepEqual(parseTriggerText('An enemy hits the guard with a melee attack'),
      { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] } });
  });

  it('an ally being hit carries the range filter, measured to the ALLY the sentence names', () => {
    // 0.8.314: the range in "an ally WITHIN 5 SQUARES is hit" sits on the ally's own noun phrase, so the
    // filter records which creature it is measured to. A card whose range sits on the attacker instead
    // (Aegis of Shielding's marked enemy) is authored by hand and leaves `rangeTo` unset.
    assert.deepEqual(parseTriggerText('An ally within 5 squares is hit by an attack'),
      { when: 'allyHit', who: 'ally', filter: { range: 5, rangeTo: 'ally' } });
  });

  it('"while bloodied" is a filter, never a bloodied trigger', () => {
    assert.deepEqual(parseTriggerText('the dragon takes damage while it is bloodied'),
      { when: 'takesDamage', who: 'self', filter: { whileBloodied: true } });
  });

  it('returns null for text it does not understand', () => {
    assert.equal(parseTriggerText('The stars align over the ziggurat'), null);
    assert.equal(parseTriggerText(''), null);
  });
});

// ── Fail-loud contract ────────────────────────────────────────────────────

describe('compileMonster — fails loud', () => {
  it('a triggered power with unreadable trigger text gets NO trigger', () => {
    const m = load('kobold-dragonshield').monster;
    const broken: Monster = {
      ...m,
      powers: [{
        id: 'p1', name: 'Weird Reflex', actionType: 'triggered', usage: 'at-will', keywords: [],
        triggerCondition: 'The stars align over the ziggurat', triggerResponse: 'reaction',
        effect: 'The kobold shifts 1 square.', sortOrder: 0,
      }],
      traits: [],
    };
    const c = compileMonster(broken);
    assert.equal(c.powers.length, 1);
    assert.equal(c.powers[0].trigger, undefined);
    assert.match((c.powers[0].notAutomated ?? []).join(' '), /trigger not understood/);
    assert.equal(c.coverage.automated, 0);
    assert.equal(c.coverage.score, 0);
  });

  it('coverage.misses names the power and the line it came from', () => {
    const { coverage } = load('young-black-dragon').compiled;
    for (const miss of coverage.misses) {
      assert.ok(miss.power.length > 0);
      assert.ok(['hit', 'miss', 'effect', 'trigger', 'trait', 'aura', 'zone', 'range', 'target', 'attack'].includes(miss.where),
        `unexpected where: ${miss.where}`);
      assert.ok(miss.text.length > 0);
    }
  });

  it('an empty monster scores 1 (nothing to automate)', () => {
    const m = load('kobold-dragonshield').monster;
    const c = compileMonster({ ...m, powers: [], traits: [] });
    assert.equal(c.coverage.total, 0);
    assert.equal(c.coverage.score, 1);
  });
});

// ── Session E kit grammar ─────────────────────────────────────────────────
//
// Every string below is REAL statblock text, copied verbatim out of the
// compendium entry named in the test title (after `parseCompendiumMonster`
// split it into MonsterPower fields), so these tests exercise the shapes
// the corpus actually prints rather than idealised prose.

/** A minimal, valid Monster carrying only the powers/traits under test. */
function monsterWith(
  name: string,
  powers: Array<Partial<MonsterPower> & { name: string }>,
  traits: Array<Partial<MonsterTrait> & { name: string }> = [],
  over: Partial<Monster> = {},
): Monster {
  return {
    id: 'test', name, level: 5, role: 'soldier', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
    abilities: { str: 16, con: 14, dex: 12, int: 10, wis: 12, cha: 10 },
    hp: 60, bloodiedValue: 30, ac: 21, fortitude: 18, reflex: 17, will: 16,
    speed: 6, speedModifiers: [], initiative: 4, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 2, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 200, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: powers.map((p, i) => ({
      id: `p${i + 1}`, actionType: 'standard', usage: 'at-will', keywords: [],
      sortOrder: i, ...p,
    })) as MonsterPower[],
    traits: traits.map((t, i) => ({ id: `t${i + 1}`, description: '', ...t })) as MonsterTrait[],
    ...over,
  } as Monster;
}

const only = (c: CompiledMonster, name: string): PowerDef => {
  const p = c.powers.find(x => x.name === name);
  assert.ok(p, `no power ${name}`);
  return p;
};

describe('Session E kit grammar — usePower ("makes N attacks")', () => {
  it('Adamantine Dragon Wyrmling: "The dragon makes two claw attacks"', () => {
    const c = compileMonster(monsterWith('Adamantine Dragon Wyrmling', [
      { name: 'Claw', range: 'Melee 1', attackBonus: 10, defense: 'Reflex', hitDamage: '1d8+5 damage' },
      { name: 'Double Attack', range: 'Melee 1', effect: 'The dragon makes two claw attacks' },
    ]));
    const p = only(c, 'Double Attack');
    assert.equal(p.attack, undefined, 'a "makes two claw attacks" power has no attack of its own');
    assert.deepEqual(p.effect, [{ kind: 'usePower', power: 'Claw', times: 2 }]);
    assert.equal(p.notAutomated, undefined);
  });

  it('Blue Dragon Sky Bandit: "makes a gore attack and two claw attacks"', () => {
    const c = compileMonster(monsterWith('Blue Dragon Sky Bandit', [
      { name: 'Gore', range: 'Melee 1', attackBonus: 9, defense: 'AC', hitDamage: '1d6 lightning damage' },
      { name: 'Claw', range: 'Melee 1', attackBonus: 8, defense: 'AC', hitDamage: '1d4 + 4 damage' },
      {
        name: 'Draconic Fury', range: 'Melee 1',
        effect: '+9 vs — or — (whichever is lower). The dragon makes a gore attack and two claw attacks.',
      },
    ]));
    const p = only(c, 'Draconic Fury');
    assert.deepEqual(p.effect, [
      { kind: 'usePower', power: 'Gore' },
      { kind: 'usePower', power: 'Claw', times: 2 },
    ]);
    // "+9 vs —" is a DATA gap (the defense never made it into the entry),
    // so it is a curation row, not an unautomated clause.
    assert.equal(p.notAutomated, undefined);
    assert.ok(c.coverage.blanks.some(b => b.power === 'Draconic Fury' && b.field === 'defense'));
  });

  it('Chuul: "The chuul uses claw twice"', () => {
    const c = compileMonster(monsterWith('Chuul', [
      { name: 'Claw', range: 'Melee 2', attackBonus: 15, defense: 'AC', hitDamage: '2d6 + 6 damage' },
      {
        name: 'Double Attack', range: 'Melee 1',
        hitEffect: 'The target is immobilized until the end of the chuul next turn.',
        effect: 'The chuul uses claw twice.',
      },
    ]));
    assert.deepEqual(only(c, 'Double Attack').effect, [{ kind: 'usePower', power: 'Claw', times: 2 }]);
  });

  it('Grell: "The grell uses tentacle grab and tentacle rake"', () => {
    const c = compileMonster(monsterWith('Grell', [
      { name: 'Tentacle Grab', range: 'Melee 2', attackBonus: 12, defense: 'AC', hitDamage: '1d6 + 4 damage' },
      { name: 'Tentacle Rake', range: 'Melee 2', attackBonus: 12, defense: 'AC', hitDamage: '2d6 + 4 damage' },
      { name: 'Tentacle Flurry', effect: 'The grell uses tentacle grab and tentacle rake.' },
    ]));
    assert.deepEqual(only(c, 'Tentacle Flurry').effect, [
      { kind: 'usePower', power: 'Tentacle Grab' },
      { kind: 'usePower', power: 'Tentacle Rake' },
    ]);
  });

  it('Adamaaz Draconian: "makes a melee basic attack against the triggering enemy"', () => {
    const c = compileMonster(monsterWith('Adamaaz Draconian', [{
      name: 'Marauding Step', actionType: 'triggered', triggerResponse: 'reaction',
      triggerCondition: 'An enemy adjacent to the draconian shifts',
      effect: 'The draconian shifts 1 square and makes a melee basic attack against the triggering enemy.',
    }]));
    const p = only(c, 'Marauding Step');
    assert.deepEqual(p.effect, [
      { kind: 'usePower', power: '$mba', who: 'triggering' },
      { kind: 'shift', squares: 1, who: 'self' },
    ]);
    assert.equal(p.notAutomated, undefined);
  });

  it('Fell Taint Darter: coup de grace + suppressed traits in one Effect line', () => {
    const c = compileMonster(monsterWith('Fell Taint Darter', [{
      name: 'Fell Taint Feeding', keywords: ['healing'],
      effect: 'the fell taint darter loses insubstantial and its fly speed until the end of its next turn, '
        + 'and it makes a coup de grace against the target. If the Fell Taint Darter kills the target, '
        + 'it regains all of its hit points.',
    }]), { includeText: false });
    const p = only(c, 'Fell Taint Feeding');
    assert.deepEqual(p.effect, [
      { kind: 'suppressTrait', trait: 'insubstantial', duration: 'eont', who: 'self' },
      { kind: 'suppressTrait', trait: 'flying', duration: 'eont', who: 'self' },
      { kind: 'usePower', power: '$mba', coupDeGrace: true, who: 'target' },
    ]);
    // "If it kills the target, it regains all of its hit points" is an
    // on-kill TRIGGER, not an unconditional heal.
    const kill = c.passives.triggers.find(t => t.when === 'selfKills');
    assert.ok(kill, `no selfKills trigger: ${JSON.stringify(c.passives.triggers)}`);
    assert.deepEqual(kill.then.effects, [{ kind: 'heal', amount: 60, who: 'self' }]);
    assert.equal(p.notAutomated, undefined);
  });
});

describe('Session E kit grammar — grabs, surges and damage riders', () => {
  it('Akadala, the Yellow Fang: "the target is grabbed (escape DC 16)"', () => {
    const c = compileMonster(monsterWith('Akadala, the Yellow Fang', [{
      name: 'Tail Grab', range: 'Melee 1', targets: 'one creature', attackBonus: 12, defense: 'Reflex',
      hitDamage: '1d8 + 6 damage', hitEffect: 'the target is grabbed (escape DC 16).', missEffect: 'Half damage.',
    }]));
    const p = only(c, 'Tail Grab');
    assert.deepEqual(kinds(p.hit), ['damage', 'grab']);
    // The escape DC itself has no slot on `Effect { kind: 'grab' }` yet
    // (vocabulary request) — but the grab must not cost the power its
    // automation, and the DC must not be reported as unparsed prose.
    assert.equal(p.notAutomated, undefined);
  });

  it('Battle Wight: "the target loses a healing surge, and it is immobilized…"', () => {
    const c = compileMonster(monsterWith('Battle Wight', [{
      name: 'Soul-Draining Longsword', range: 'Melee 1', targets: 'one creature',
      attackBonus: 14, defense: 'AC', hitDamage: '1d8 + 5 necrotic damage',
      keywords: ['necrotic', 'weapon'],
      hitEffect: 'the target loses a healing surge, and it is immobilized until the end of the wight next turn.',
    }]));
    const p = only(c, 'Soul-Draining Longsword');
    assert.deepEqual(find(p.hit, 'loseSurge'), { kind: 'loseSurge', who: 'target' });
    assert.deepEqual(find(p.hit, 'condition'), {
      kind: 'condition', condition: 'immobilized', duration: 'eont', who: 'target',
    });
    assert.equal(p.notAutomated, undefined);
  });

  it('Adamantine Dragon Wyrmling: "1d6+5 damage plus 1d6 thunder damage" is ONE roll', () => {
    const c = compileMonster(monsterWith('Adamantine Dragon Wyrmling', [{
      name: 'Bite', range: 'Melee 1', attackBonus: 10, defense: 'Reflex', keywords: ['thunder'],
      hitDamage: '1d6+5 damage', hitEffect: 'plus 1d6 thunder damage.',
    }]));
    assert.deepEqual(find(only(c, 'Bite').hit, 'damage').damage, { dice: '1d6+5+1d6', type: ['thunder'] });
  });

  it('Akitani: "or 2d12 + 3 damage while bloodied" is a damage alternate', () => {
    const c = compileMonster(monsterWith('Akitani', [{
      name: 'Waraxe', range: 'Melee 1', attackBonus: 7, defense: 'AC', keywords: ['weapon'],
      hitDamage: '1d12 + 3 damage', hitEffect: 'or 2d12 + 3 damage while bloodied.',
    }]));
    const dmg = find(only(c, 'Waraxe').hit, 'damage').damage;
    assert.equal(dmg.dice, '1d12+3');
    assert.deepEqual(dmg.alternates, [{ predicate: { kind: 'self.bloodied' }, dice: '2d12+3' }]);
  });

  it('Chuul: "or 4d6 + 6 if the target is immobilized"', () => {
    const c = compileMonster(monsterWith('Chuul', [{
      name: 'Claw', range: 'Melee 2', targets: 'one creature', attackBonus: 15, defense: 'AC',
      hitDamage: '2d6 + 6 damage', hitEffect: 'or 4d6 + 6 if the target is immobilized.',
    }]));
    assert.deepEqual(find(only(c, 'Claw').hit, 'damage').damage.alternates, [
      { predicate: { kind: 'target.has', condition: 'immobilized' }, dice: '4d6+6' },
    ]);
  });

  // 0.8.330: the delve's most-hit monster line since 0.8.321 (10 hits, noted every time).
  it('goblin: "or 2d6 + 5 if the goblin has combat advantage against the target" is a combat-advantage alternate', () => {
    const c = compileMonster(monsterWith('Goblin Cutthroat', [{
      name: 'Short Sword', range: 'Melee 1', targets: 'one creature', attackBonus: 6, defense: 'AC', keywords: ['weapon'],
      hitDamage: '1d6 + 5 damage', hitEffect: 'or 2d6 + 5 if the goblin has combat advantage against the target.',
    }]));
    const p = only(c, 'Short Sword');
    assert.deepEqual(find(p.hit, 'damage').damage.alternates, [{ predicate: { kind: 'target.grantsCA' }, dice: '2d6+5' }]);
    assert.equal(p.notAutomated, undefined);
  });

  it('"the target has combat advantage" is the other side and is not read as the attacker\'s', () => {
    assert.equal(predicateFromPhrase('if the target has combat advantage against the goblin'), null);
    assert.deepEqual(predicateFromPhrase('if it has combat advantage'), { kind: 'target.grantsCA' });
  });

  it('Anakore Hunter: "If the target is already slowed, it is instead immobilized"', () => {
    const c = compileMonster(monsterWith('Anakore Hunter', [{
      name: 'Claw', range: 'Melee 1', targets: 'one creature', attackBonus: 11, defense: 'AC',
      hitDamage: '1d8 + 5 damage',
      hitEffect: 'the target is slowed (save ends). If the target is already slowed, '
        + 'it is instead immobilized (save ends).',
    }]));
    const p = only(c, 'Claw');
    const when = find(p.hit, 'when');
    assert.deepEqual(when.predicate, { kind: 'target.has', condition: 'slowed' });
    assert.deepEqual(when.then, [
      { kind: 'endEffects', which: ['slowed'], who: 'target' },
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
    ]);
    assert.equal(p.notAutomated, undefined);
  });

  it('Blackfang Gravedigger: "If both attacks hit, …" lands on PowerDef.bothHit', () => {
    const c = compileMonster(monsterWith('Blackfang Gravedigger', [
      { name: 'Bite', range: 'Melee 1', targets: 'one creature', attackBonus: 10, defense: 'AC', hitDamage: '2d6 + 4 damage' },
      {
        name: 'Snatch from Below',
        effect: 'The gravedigger reaches up through the ground and uses bite twice against one enemy. '
          + 'If both attacks hit, the target is grabbed (escape DC 15).',
      },
    ]));
    const p = only(c, 'Snatch from Below');
    assert.deepEqual(p.bothHit, [{ kind: 'grab', who: 'target' }]);
    assert.ok(p.effect.some(e => e.kind === 'usePower' && e.power === 'Bite' && e.times === 2));
  });
});

describe('Session E kit grammar — movement, actions and noProvoke', () => {
  it('Aarakocra Diver: "and then flies 5 squares" is a fly move', () => {
    const c = compileMonster(monsterWith('Aarakocra Diver', [{
      name: 'Diving Charge',
      effect: 'The diver shifts 1 square and then flies 5 squares. This movement does not provoke opportunity attacks.',
    }]));
    const p = only(c, 'Diving Charge');
    assert.deepEqual(find(p.effect, 'move'), { kind: 'move', squares: 5, mode: 'fly', noProvoke: true, who: 'self' });
    assert.equal(p.noProvoke, true);
  });

  it('Akadala: "Akadala shifts up to 4 squares" and "moves up to her speed"', () => {
    const c = compileMonster(monsterWith('Akadala', [
      { name: 'Serpentine Shift', actionType: 'move', effect: 'Akadala shifts up to 4 squares.' },
      {
        name: 'Drag Foe', actionType: 'move',
        effect: 'Akadala moves up to her speed and the creature she is grabbing moves with her.',
      },
    ]));
    assert.deepEqual(only(c, 'Serpentine Shift').effect, [{ kind: 'shift', squares: 4, who: 'self' }]);
    assert.ok(only(c, 'Drag Foe').effect.some(e => e.kind === 'move' && e.squares === 'speed'));
  });

  it('Badger Hengeyokai Chanshi: "The hengeyokai takes a standard action"', () => {
    const c = compileMonster(monsterWith('Badger Hengeyokai Chanshi', [{
      name: 'Badger Frenzy', actionType: 'free', usage: 'encounter',
      effect: 'The hengeyokai takes a standard action.',
    }]));
    assert.deepEqual(only(c, 'Badger Frenzy').effect, [{ kind: 'regainAction', action: 'standard' }]);
  });

  it('Bone Picker: "forces the attacker to reroll the attack" is rerollAttack', () => {
    const c = compileMonster(monsterWith('Bone Picker', [{
      name: 'Deceptive Veil', actionType: 'triggered', triggerResponse: 'interrupt',
      triggerCondition: 'An enemy hits the bone picker with a melee attack',
      effect: 'The bone picker forces the attacker to reroll the attack and take the new result.',
    }]));
    const p = only(c, 'Deceptive Veil');
    assert.deepEqual(p.effect, [{ kind: 'rerollAttack' }]);
    assert.equal(p.notAutomated, undefined);
  });
});

describe('Session E kit grammar — traits', () => {
  it('Beholder: "Enemies cannot gain combat advantage by flanking the beholder"', () => {
    const c = compileMonster(monsterWith('Beholder', [], [{
      name: 'All-Around Vision',
      description: 'Enemies can’t gain combat advantage by flanking the beholder.'
        .replace('’', '\''),
    }]));
    assert.ok(c.passives.traits.includes('immuneToFlanking'));
    assert.equal(c.coverage.misses.length, 0);
  });

  it('Bat Swarm: the Swarm paragraph is the `swarm` trait, nothing more', () => {
    const c = compileMonster(monsterWith('Bat Swarm', [], [{
      name: 'Swarm',
      description: 'The swarm can occupy the same space as another creature, and an enemy can enter its '
        + 'space, which is difficult terrain. The swarm cannot be pulled, pushed, or slid by melee or '
        + 'ranged attacks. It can squeeze through any opening that is large enough for at least one of '
        + 'the creatures it comprises.',
    }]));
    assert.deepEqual(c.passives.traits, ['swarm']);
    assert.equal(c.coverage.misses.length, 0);
  });

  it('Baazrag Gnawer: pack tactics becomes an alliesAdjacentToTarget modifier', () => {
    const c = compileMonster(monsterWith('Baazrag Gnawer', [], [{
      name: 'Pack Harrier',
      description: 'The gnawer gains combat advantage against a target that is adjacent to two or more of the gnawer allies.',
    }]));
    assert.deepEqual(c.modifiers, [{
      source: 'Pack Harrier', applies: 'attack', type: 'untyped', value: 2,
      predicate: { kind: 'alliesAdjacentToTarget', min: 2 },
    }]);
    assert.equal(c.coverage.misses.length, 0);
  });

  it('Blackfang Gravedigger: pack tactics as flat extra damage', () => {
    const c = compileMonster(monsterWith('Blackfang Gravedigger', [], [{
      name: 'Pack Attack',
      description: 'The gravedigger attacks deal 5 extra damage to any enemy adjacent to two or more of the gravedigger allies.',
    }]));
    assert.deepEqual(c.modifiers, [{
      source: 'Pack Attack', applies: 'damage', type: 'untyped', value: 5,
      predicate: { kind: 'alliesAdjacentToTarget', min: 2 },
    }]);
  });

  it('Bladebearer Strangler: extra damage vs combat advantage is a hit trigger', () => {
    const c = compileMonster(monsterWith('Bladebearer Strangler', [], [{
      name: 'Combat Advantage',
      description: 'The Bladebearer strangler deals 1d6 extra damage against any creature granting combat advantage to it.',
    }]));
    const t = c.passives.triggers.find(x => x.label === 'Combat Advantage');
    assert.ok(t);
    assert.equal(t.when, 'hit');
    assert.equal(t.who, 'self');
    assert.equal(t.filter?.requiresCA, true);
    assert.deepEqual(t.then.extraDamage, { dice: '1d6' });
    assert.equal(c.coverage.misses.length, 0);
  });

  it('Barbazu-Bonded Duergar: "While bloodied … +2 attack, 3 extra damage"', () => {
    const c = compileMonster(monsterWith('Barbazu-Bonded Duergar', [], [{
      name: 'Battle Frenzy',
      description: 'While the duergar is bloodied, it gains a +2 bonus to attack rolls and deals 3 extra damage with its attacks.',
    }]));
    assert.deepEqual(c.modifiers, [
      { source: 'Battle Frenzy', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'self.bloodied' } },
      { source: 'Battle Frenzy', applies: 'damage', type: 'untyped', value: 3, predicate: { kind: 'self.bloodied' } },
    ]);
  });

  it('Demonic Nothic Mindwarp: "Any creature that ends its turn adjacent…" is a trigger', () => {
    const c = compileMonster(monsterWith('Demonic Nothic Mindwarp', [], [{
      name: 'Poisonous Aura',
      description: 'Any creature that ends its turn adjacent to the nothic takes ongoing 5 poison damage (save ends).',
    }]));
    const t = c.passives.triggers.find(x => x.label === 'Poisonous Aura');
    assert.ok(t, JSON.stringify(c.coverage.misses));
    // 0.8.330: the creature's END OF TURN beside the nothic (it was read as the end of a move).
    assert.equal(t.when, 'endOfTurn');
    assert.equal(t.who, 'any');
    assert.deepEqual(t.filter, { adjacent: true });
    assert.deepEqual(t.then.effects, [{ kind: 'ongoing', amount: 5, type: 'poison', who: 'target' }]);
  });

  it('Allan Redhand: "Whenever Allan hits …" is the OWNER attacking', () => {
    assert.deepEqual(parseTriggerText('Allan hits with his greatsword', 'Allan Redhand'),
      { when: 'hit', who: 'self' });
    // Without the owner name the old reading (an enemy hits us) stands.
    assert.equal(parseTriggerText('Allan hits with his greatsword')?.who, 'enemy');
  });

  it('parseTriggerText reads the Session E trigger events', () => {
    assert.deepEqual(parseTriggerText('The ghoul reduces an enemy to 0 hit points'),
      { when: 'selfKills', who: 'self' });
    // 0.8.330: an end of TURN beside the warder, not the end of a move.
    assert.equal(parseTriggerText('An enemy ends its turn adjacent to the warder')?.when, 'endOfTurn');
  });
});

describe('Session E kit grammar — blank statblock fields', () => {
  it('a blank Target on a melee attack defaults to one creature and is CURATION, not a miss', () => {
    const c = compileMonster(monsterWith('Fell Taint Darter', [{
      name: 'Tendril Caress', range: 'Melee 1', attackBonus: 4, defense: 'Reflex',
      hitDamage: '1d6+4 psychic damage', keywords: ['psychic'],
    }]));
    const p = only(c, 'Tendril Caress');
    assert.deepEqual(p.targets, { count: 'one', filter: 'creature' });
    assert.equal(p.notAutomated, undefined);
    assert.deepEqual(c.coverage.blanks, [{
      power: 'Tendril Caress', field: 'target', applied: 'one creature', text: 'Melee 1',
    }]);
  });

  it('a blank Target on a close blast defaults to each enemy in the blast', () => {
    const c = compileMonster(monsterWith('Adamantine Dragon Wyrmling', [{
      name: 'Breath Weapon', range: 'Close blast 4', attackBonus: 8, defense: 'Fortitude',
      hitDamage: '3d6+4 thunder damage', usage: 'recharge', rechargeValue: 5, keywords: ['thunder'],
    }]));
    assert.deepEqual(only(c, 'Breath Weapon').targets, { count: 'each', filter: 'enemy' });
    assert.equal(c.coverage.blanks[0].applied, 'each enemy in the blast');
  });

  it('a triggered power with NO trigger text still fails loud AND is curated', () => {
    const c = compileMonster(monsterWith('Alyshex', [{
      name: 'Shadow Step', actionType: 'triggered', effect: 'Alyshex teleports 3 squares.',
    }]));
    assert.equal(only(c, 'Shadow Step').trigger, undefined);
    assert.match((only(c, 'Shadow Step').notAutomated ?? []).join(' '), /no trigger text/);
    assert.deepEqual(c.coverage.blanks.map(b => b.field), ['trigger']);
  });

  it('"one immobilized creature" becomes PowerDef.requires', () => {
    const c = compileMonster(monsterWith('Battle Wight', [{
      name: 'Soul Reaping', range: 'Ranged 5', targets: 'one immobilized creature',
      attackBonus: 12, defense: 'Fortitude', hitDamage: '3d8 + 9 necrotic damage',
      usage: 'recharge', rechargeValue: 4,
    }]));
    assert.deepEqual(only(c, 'Soul Reaping').requires, { kind: 'target.has', condition: 'immobilized' });
  });

  it('Deathgaunt Lasher: "Targets a dazed, stunned, or unconscious creature." is a requirement', () => {
    const c = compileMonster(monsterWith('Deathgaunt Lasher', [{
      name: 'Deathgaunt Kiss', range: 'Melee 1', attackBonus: 12, defense: 'AC',
      hitDamage: '2d8 + 4 necrotic damage', keywords: ['necrotic'],
      hitEffect: 'ongoing 5 necrotic damage. Targets a dazed, stunned, or unconscious creature.',
    }]));
    assert.deepEqual(only(c, 'Deathgaunt Kiss').requires, {
      kind: 'or',
      any: [
        { kind: 'target.has', condition: 'dazed' },
        { kind: 'target.has', condition: 'stunned' },
        { kind: 'target.has', condition: 'unconscious' },
      ],
    });
  });
});

describe('Session E kit grammar — secondary attacks and ray tables', () => {
  it('Azure jelly: "Secondary Attack +8 vs Fortitude; …" builds PowerDef.secondary', () => {
    const c = compileMonster(monsterWith('Azure jelly', [{
      name: 'Slam', range: 'Melee 1', targets: 'one creature', attackBonus: 12, defense: 'AC',
      hitDamage: '2d6 + 5 damage',
      hitEffect: 'the jelly makes a secondary attack. Secondary Attack +8 vs Fortitude; '
        + 'the target is immobilized (save ends).',
    }]));
    const sec = only(c, 'Slam').secondary;
    assert.ok(sec, 'expected a secondary attack');
    assert.deepEqual(sec.attack, { vs: 'fort', bonus: 8, kind: 'melee' });
    assert.deepEqual(sec.hit, [{ kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' }]);
  });

  it('Agent of the Eye: the eye-ray table is reported ONCE, not shredded', () => {
    const c = compileMonster(monsterWith('Agent of the Eye', [{
      name: 'Eye Ray', attackBonus: 12, defense: 'Reflex', hitDamage: '2d8 + 6 fire damage',
      hitEffect: '3-4. Sleep Ray (charm): Ranged 10 (one creature); +12 vs. Will; the target is slowed '
        + '(save ends). 5-6. Disintegrate Ray: Ranged 10 (one creature); +12 vs. Fortitude; 1d10 + 6 '
        + 'damage, and ongoing 5 damage (save ends).',
    }]));
    const notes = only(c, 'Eye Ray').notAutomated ?? [];
    assert.equal(notes.filter(n => /random power table/.test(n)).length, 1);
    assert.equal(notes.length, 1, `expected one clause, got ${JSON.stringify(notes)}`);
  });
});

describe('parseTriggerText — the owner\'s own attack roll (Elven Accuracy)', () => {
  it('"you make an attack roll and dislike the result" is the owner\'s own miss, not an enemy attacking', () => {
    // S1: the owner's own roll is stage one of the roll reveal (`madeAttackRoll`), not its miss.
    assert.deepEqual(parseTriggerText('You make an attack roll and dislike the result.'), { when: 'madeAttackRoll', who: 'self' });
    assert.deepEqual(parseTriggerText('The elf makes an attack roll and dislikes the result'), { when: 'madeAttackRoll', who: 'self' });
    // An ALLY's own attack hitting or missing has no event yet (Phase 2): it must not become
    // "an enemy hits/misses me" — Bravura Presence opened a window on every hit a warlord took (S1 matrix).
    assert.equal(parseTriggerText('If the ally chooses to do so and the attack hits', 'you'), null);
    assert.equal(parseTriggerText('If the attack misses', 'you'), null);
    assert.deepEqual(parseTriggerText('An enemy misses you with a melee attack', 'you'), { when: 'enemyMissesMe', who: 'enemy', filter: { attackKind: ['melee'] } });
    // The generic rule still reads a real enemy attack as `attacked`.
    assert.equal(parseTriggerText('An enemy attacks the warder')?.when, 'attacked');
  });
});

describe('SB1 — the creature the monster is grabbing is its own subject (QdAVz90w87a5JE73piJm)', () => {
  it('Brohg Hurler, Hurl Away: the Effect line about "one creature grabbed by it" lands on the grabbed creature and the power requires a grab', () => {
    const c = compileMonster(monsterWith('Brohg Hurler', [{
      name: 'Hurl Away', range: 'Ranged 10', targets: 'one creature adjacent to the pushed creature',
      attackBonus: 15, defense: 'Reflex', hitDamage: '2d10 + 5 damage',
      hitEffect: 'the brohg pushes the target 3 squares and knocks it prone.',
      effect: 'The brohg pushes one creature grabbed by it 10 squares to a square adjacent to another creature. The pushed creature falls prone and takes 2d10 + 5 damage.',
    }]));
    const p = only(c, 'Hurl Away');
    assert.deepEqual(p.requires, { kind: 'self.grabbing' });
    // The Hit line is the attack's target's.
    assert.ok(p.hit.some(e => e.kind === 'forcedMove' && (e as { who?: string }).who !== 'grabbed'), 'the Hit line pushes the target');
    // The Effect line is the grabbed creature's: the throw, the fall and its damage.
    const who = p.effect.map(e => (e as { who?: string }).who);
    assert.ok(p.effect.length >= 2, `the Effect line compiled (${JSON.stringify(p.effect)})`);
    assert.ok(who.every(w => w === 'grabbed'), `every Effect rider is the grabbed creature's (${who.join(',')})`);
    assert.ok(p.effect.some(e => e.kind === 'damage'), 'the throw deals its damage to the grabbed creature');
  });
  it('a plain grab-free Effect line stays the target\'s', () => {
    const c = compileMonster(monsterWith('Ogre', [{
      name: 'Shove', range: 'Melee 1', attackBonus: 10, defense: 'Fortitude', hitDamage: '2d8 + 4 damage',
      effect: 'The ogre pushes the target 2 squares.',
    }]));
    const p = only(c, 'Shove');
    assert.equal(p.requires, undefined);
    assert.ok(p.effect.every(e => (e as { who?: string }).who !== 'grabbed'));
  });
});
