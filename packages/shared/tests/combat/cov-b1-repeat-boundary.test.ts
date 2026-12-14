/**
 * Coverage batch 1 (trigger.turnBoundary) — a turn boundary that REPEATS runs its body at each such boundary for as
 * long as its clock lasts.
 *
 * Round 3 (0.8.318) read the one-shot boundaries ("At the start of the target's next turn, …") and reported every
 * repeat whole: "At the start of its turn, the target must succeed on another Acrobatics check (DC as above) or fall
 * prone again (save ends)." (Fury of Gibbeth), "As a free action at the end of the target's turn, you can teleport the
 * target to a square adjacent to you (save ends)." (Psionic Anchor). Behind a clock the clause grammar applied the body
 * ONCE, when the power resolved: Vengeful Storm Rage's 3 lightning landed the moment the rage began and never again, and
 * Psionic Anchor teleported its target on the hit itself. A repeat is now a trigger the USER holds (`startOfTurn` /
 * `endOfTurn`, on the user's turn or bound to the target's), on the sentence's own clock — the stance, the form, the
 * line's clock, or the target's "(save ends)" (a labelled effect on the target the grant lasts while). Card text: the
 * production API, 2026-09-24.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/cov-b1-repeat-boundary.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Command, Effect, PowerDef } from '../../src/combat/index.js';
import { cell, encounter, evs, mba, monster, pathTo, pc, runner, type Runner } from './harness.js';
import { addCondition } from '../../src/combat/engine/effects.js';
import { Ctx } from '../../src/combat/engine/ctx.js';

interface Card { name: string; level: number; usage?: string; action?: string; attack?: string | null; target?: string; range?: string; hit?: string; miss?: string; effect?: string; keywords?: string[] }
function compile(c: Card): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Daily', usageRaw: c.usage ?? 'Daily',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Ranged 10', rangeLine: c.range ?? 'Ranged 10', keywords: c.keywords ?? ['Arcane', 'Implement'],
    className: null, target: c.target ?? 'One creature', attackLine: c.attack === undefined ? 'Intelligence vs. Reflex' : c.attack, hitLine: c.hit ?? null, missLine: c.miss ?? null,
    effectLine: c.effect ?? null, triggerLine: null, computedAttackBonus: 8, computedDamageExpression: null, targetDefense: 'Reflex',
  } as never, { level: c.level, abilities: { str: 18, con: 16, dex: 14, int: 18, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
type Grant = Extract<Effect, { kind: 'grantTrigger' }>;
const grants = (list: Effect[]): Grant[] => list.filter((e): e is Grant => e.kind === 'grantTrigger');

const GIBBETH: Card = { name: 'Fury of Gibbeth', level: 5, attack: 'Intelligence +2 vs. Reflex', keywords: ['Arcane', 'Fear', 'Force', 'Implement'],
  hit: '3d10 + Intelligence modifier damage, and the target must succeed on an Acrobatics check that has a DC equal to 10 + your Charisma modifier + one-half your level or fall prone. At the start of its turn, the target must succeed on another Acrobatics check (DC as above) or fall prone again (save ends).',
  miss: 'Half damage, and the target must make an Acrobatics check or fall prone.' };
const ANCHOR: Card = { name: 'Psionic Anchor', level: 1, attack: 'Constitution vs. AC', range: 'Melee weapon', keywords: ['Psionic', 'Teleportation', 'Weapon'],
  hit: "2[W] + Constitution modifier damage. As a free action at the end of the target's turn, you can teleport the target to a square adjacent to you (save ends).",
  miss: "Half damage. As a free action at the end of the target's next turn, you can teleport the target to a square adjacent to you." };
const STORM: Card = { name: 'Vengeful Storm Rage', level: 5, attack: 'Strength vs. AC', range: 'Close burst 1', target: 'Each enemy in burst', keywords: ['Lightning', 'Primal', 'Rage', 'Weapon'],
  hit: '2[W] + Strength modifier lightning damage.', miss: 'Half damage.',
  effect: 'You enter the rage of the vengeful storm. Until the rage ends, at the start of each of your turns, each enemy adjacent to you takes 3 lightning damage.' };
const AWE: Card = { name: 'Aspect of Awe', level: 19, attack: 'Wisdom vs. Will', range: 'Close burst 3', target: 'One creature in burst', keywords: ['Divine', 'Implement', 'Psychic'],
  hit: '4d8 + Wisdom modifier psychic damage, and you pull the target 3 squares. At the start of each of your turns, you pull the target 3 squares (save ends).',
  miss: 'Half damage, and you pull the target 2 squares. At the start of your next turn, you pull the target 3 squares.' };
const VIGOR: Card = { name: 'Stolen Vigor', level: 25, attack: 'Constitution vs. Fortitude', range: 'Melee weapon', keywords: ['Psionic', 'Weapon'],
  hit: "4[W] + Constitution modifier damage. In addition, the target is weakened, and you regain 10 hit points at the start of each of the target's turns (save ends both).",
  miss: "Half damage, and the target is weakened until the end of your next turn. At the start of the target's next turn, you regain 10 hit points." };
const UNIFICATION: Card = { name: 'Unification Stance', level: 12, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Divine', 'Stance'],
  effect: 'Until the stance ends, at the end of each of your turns, each ally within 5 squares of you can make a saving throw.' };

describe('coverage batch 1 — a repeating boundary compiles to a grant the user holds, on its own clock', () => {
  it('Fury of Gibbeth: the check repeats at the start of the TARGET\'s turns, with the DC of the first check, until it saves', () => {
    const { def, notes } = compile(GIBBETH);
    assert.deepEqual(notes, []);
    const label = def.hit.find(e => e.kind === 'affectedBy');
    assert.deepEqual(label, { kind: 'affectedBy', label: 'fury of gibbeth', duration: 'saveEnds', who: 'target' });
    const [g] = grants(def.hit);
    assert.equal(g.who, 'self', 'the user holds it');
    assert.deepEqual(g.duration, { kind: 'while', state: 'affectedBy', who: 'target', label: 'fury of gibbeth' });
    assert.equal(g.trigger.when, 'startOfTurn');
    assert.deepEqual(g.trigger.filter, { onlySubject: 'target' });
    const check = g.trigger.then.effects?.[0] as Extract<Effect, { kind: 'skillCheck' }>;
    assert.equal(check.kind, 'skillCheck');
    assert.equal(check.dcText, '10 + your Charisma modifier + 2', '"(DC as above)" is the first check\'s DC');
    assert.equal(g.trigger.actionCost, 'none');
  });

  it('Psionic Anchor: the hit\'s teleport is the user\'s free action at the end of each of the target\'s turns (save ends); the miss\'s waits for the target\'s next turn', () => {
    const { def, notes } = compile(ANCHOR);
    assert.deepEqual(notes, []);
    assert.ok(!def.hit.some(e => e.kind === 'teleport'), 'no teleport when the power hits');
    const [g] = grants(def.hit);
    assert.equal(g.trigger.when, 'endOfTurn');
    assert.equal(g.trigger.actionCost, 'free', '"as a free action … you can": the user\'s choice');
    assert.equal(g.trigger.auto, false);
    assert.ok(!def.miss.some(e => e.kind === 'teleport'), 'no teleport when the power misses');
    const marker = def.miss.find((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && !!e.data?.pendingEffect);
    assert.equal(marker?.duration, 'eotnt');
  });

  it('Vengeful Storm Rage: the 3 lightning repeats at the start of each of the barbarian\'s turns for as long as the rage lasts, and is not dealt when the rage begins', () => {
    const { def, notes } = compile(STORM);
    assert.deepEqual(notes, []);
    assert.equal(def.effect[0].kind, 'stance');
    assert.ok(!def.effect.some(e => e.kind === 'damage'), 'no lightning packet when the rage begins');
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'stance');
    assert.equal(g.trigger.when, 'startOfTurn');
    assert.equal(g.trigger.who, 'self');
    assert.equal((g.trigger.then.effects?.[0] as { who?: string }).who, 'eachAdjacentEnemy');
  });

  it('Aspect of Awe: a repeat on the USER\'s turns keeps the power\'s target (bodyTarget) and lasts until the target saves', () => {
    const { def, notes } = compile(AWE);
    assert.deepEqual(notes, []);
    assert.equal(def.hit.filter(e => e.kind === 'forcedMove').length, 1, 'the hit pulls once, now');
    const [g] = grants(def.hit);
    assert.equal(g.trigger.who, 'self');
    assert.equal(g.trigger.bodyTarget, 'powerTarget');
  });

  it('Stolen Vigor: "(save ends both)" — the weakened condition and the repeat share one saving throw', () => {
    const { def, notes } = compile(VIGOR);
    assert.deepEqual(notes, []);
    const group = def.hit.find((e): e is Extract<Effect, { kind: 'saveGroup' }> => e.kind === 'saveGroup');
    assert.deepEqual(group?.conditions, ['weakened']);
    assert.deepEqual(group?.effects, [{ kind: 'affectedBy', label: 'stolen vigor', duration: 'saveEnds', who: 'target' }]);
    const [g] = grants(def.hit);
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'heal', amount: 10, who: 'self' }]);
  });

  it('Unification Stance: the allies\' saving throws come at the end of each of the user\'s turns while the stance lasts', () => {
    const { def, notes } = compile(UNIFICATION);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.trigger.when, 'endOfTurn');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'save', who: 'eachAllyWithin5' }]);
    assert.equal(g.duration, 'stance');
  });
});

describe('coverage batch 1 — what the repeat cannot hold is reported whole, never applied once', () => {
  it('a "(save ends)" that belongs to the body\'s own ongoing damage leaves the repeat with no clock (Contagion Flame)', () => {
    const { def, notes } = compile({ name: 'Contagion Flame', level: 25, attack: 'Strength vs. Fortitude', range: 'Melee weapon', keywords: ['Fire', 'Necrotic', 'Weapon'],
      hit: '2d10 + Strength, Dexterity, or Constitution damage, and ongoing 10 fire and necrotic damage (save ends). At the start of the target\'s turn, any creature adjacent to the target takes ongoing 10 fire and necrotic damage (save ends). Creatures that take ongoing damage from this power communicate it in the same manner.' });
    assert.equal(grants(def.hit).length, 0);
    assert.ok(notes.some(n => /^At the start of the target's turn, any creature adjacent to the target/.test(n)), notes.join(' | '));
  });

  it('a group the grammar did not bind is reported (Spirit of the World Serpent\'s "it and any enemy within 3 squares of it")', () => {
    const serpent = compile({ name: 'Spirit of the World Serpent', level: 25, attack: 'Wisdom vs. Fortitude', range: 'Melee weapon', keywords: ['Primal', 'Weapon'],
      hit: '5d8 + Wisdom modifier damage, and you knock the target prone.', effect: "At the start of the target's turn, it and any enemy within 3 squares of it are knocked prone (save ends)." });
    assert.equal(grants(serpent.def.effect).length, 0);
    assert.ok(!serpent.def.effect.some(e => e.kind === 'knockProne'), 'nobody is knocked prone when the power is used');
    assert.ok(serpent.notes.some(n => /^At the start of the target's turn, it and any enemy within 3 squares/.test(n)));
  });

  it('a "then" sentence after a repeat that picked nobody is reported, and its attack is not made when the stance begins', () => {
    const { def, notes } = compile({ name: 'Dance Probe', level: 20, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Stance'],
      effect: 'At the start of your turn, each enemy adjacent to you takes 5 damage. You can then make a melee basic attack against that enemy as a free action.' });
    assert.ok(!def.effect.some(e => e.kind === 'usePower'), 'no basic attack when the stance is entered');
    assert.ok(notes.some(n => /^You can then make a melee basic attack/.test(n)), notes.join(' | '));
  });

  it('a choice made AT the boundary is not lifted out and made at once (Unequaled Command\'s "at the start of your turn you can either slide … or slide …")', () => {
    const { def, notes } = compile({ name: 'Unequaled Command', level: 20, attack: 'Charisma vs. Will', keywords: ['Psychic', 'Stance'],
      hit: '4d6 + ability modifier psychic damage, and you slide the target 3 squares.',
      effect: 'You can assume the stance of unequaled command. Until the stance ends, at the start of your turn you can either slide each ally within 5 squares of you 1 square or slide each enemy within 5 squares of you 1 square.' });
    assert.ok(!def.effect.some(e => e.kind === 'choose'), 'no choice when the stance is entered');
    assert.ok(notes.some(n => /^Until the stance ends, at the start of your turn you can either slide each ally/.test(n)), notes.join(' | '));
  });

  it('the user\'s own movement at a boundary is reported, not read as a bare move (Unavoidable Stalker\'s "shift up to your speed + 2 to a square adjacent to the target")', () => {
    const { def, notes } = compile({ name: 'Unavoidable Stalker', level: 17, attack: 'Strength vs. AC', range: 'Melee weapon', keywords: ['Martial', 'Weapon'],
      hit: "3[W] + Strength modifier damage. In addition, at the end of the target's next turn, if it is not adjacent to you, you can shift up to your speed + 2 to a square adjacent to the target as a free action." });
    assert.ok(!def.hit.some(e => e.kind === 'condition' && e.condition === 'custom'), 'no marker');
    assert.ok(notes.some(n => /you can shift up to your speed \+ 2 to a square adjacent to the target/.test(n)));
  });

  it('"In addition, at the start of your turn, …" rides the clock of the sentence it continues (Storm\'s Fury: once, at the start of the next turn)', () => {
    const { def, notes } = compile({ name: "Storm's Fury", level: 20, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Primal', 'Thunder'],
      effect: 'Until the end of your next turn, you gain a +2 power bonus to attack rolls and damage rolls. In addition, at the start of your turn, each enemy adjacent to you takes 10 thunder damage.' });
    assert.deepEqual(notes, []);
    assert.ok(!def.effect.some(e => e.kind === 'damage'), 'no thunder when the power is used');
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'eont');
    assert.equal(g.trigger.when, 'startOfTurn');
  });

  it('a group\'s "it" is not the target (Blizzard\'s "each enemy within 10 squares of you takes 2d6 cold damage, and you slide it 2 squares")', () => {
    const { def } = compile({ name: 'Blizzard Probe', level: 20, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Stance'],
      effect: 'At the start of each of your turns, each enemy within 10 squares of you takes 2d6 cold damage, and you slide it 2 squares.' });
    assert.equal(grants(def.effect).length, 0);
  });
});

const LURE: Card = { name: 'Rallying Lure', level: 12, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Healing', 'Martial', 'Stance'],
  effect: 'Until the stance ends, you grant combat advantage to all enemies. At the start of your turn, each bloodied ally within 5 squares of you regains hit points equal to your Charisma modifier. If no bloodied allies are within 5 squares of you at the start of your turn, the stance ends.' };
const DANCE: Card = { name: 'Dance of Blood', level: 20, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Stance'],
  effect: 'At the start of your turn, you can slide one adjacent enemy 1 square. You can then make a melee basic attack against that enemy as a free action provided that enemy is within your reach.' };
const VANGUARD: Card = { name: 'Vanguard Defense', level: 12, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Martial', 'Stance'],
  effect: 'Until the stance ends, you gain a +2 power bonus to AC, and at the end of each of your turns while you are conscious, each enemy adjacent to you is marked until the end of your next turn.' };
const COVENANT: Card = { name: 'Covenant of Repentance', level: 27, attack: 'Wisdom vs. Fortitude', range: 'Melee weapon', keywords: ['Divine', 'Necrotic', 'Weapon'],
  hit: '3d8 + Wisdom modifier necrotic damage, and you knock the target prone. If the target is not prone at the end of its next turn, it takes 10 extra necrotic damage.' };

describe('coverage batch 1 (sub-step 2) — the stance repeats: a checked state, a pick and its "then", a boundary after ", and"', () => {
  it('Rallying Lure: each BLOODIED ally within 5 regains hit points at the start of your turn; the "no bloodied allies" check ends the stance first', () => {
    const { def, notes } = compile(LURE);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'stance');
    const [check, heal] = g.trigger.then.effects ?? [];
    assert.deepEqual(check, { kind: 'when', predicate: { kind: 'not', p: { kind: 'ally.within', squares: 5, bloodied: true } }, then: [{ kind: 'endEffects', which: 'stance', who: 'self' }] });
    assert.equal((heal as { who?: string }).who, 'eachBloodiedAllyWithin5');
    assert.ok(!def.effect.some(e => e.kind === 'heal'), 'nobody is healed when the stance begins');
  });

  it('Dance of Blood: one pick — the slide and the basic attack against the same enemy, at the start of each of your turns', () => {
    const { def, notes } = compile(DANCE);
    assert.deepEqual(notes, []);
    assert.equal(def.effect[0].kind, 'stance');
    const [g] = grants(def.effect);
    assert.equal(g.trigger.actionCost, 'free', '"you can": the user\'s choice');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'choose', who: 'oneAdjacentEnemy', optional: true, then: [
      { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' }, { kind: 'usePower', power: '$mba', who: 'target' },
    ] }]);
    assert.ok(!def.effect.some(e => e.kind === 'usePower'), 'no attack when the stance begins');
  });

  it('Vanguard Defense: the AC bonus now, and the marks at the end of each of your turns while you are conscious', () => {
    const { def, notes } = compile(VANGUARD);
    assert.deepEqual(notes, []);
    assert.ok(def.effect.some(e => e.kind === 'defenseBonus'));
    assert.ok(!def.effect.some(e => e.kind === 'mark'), 'nobody is marked when the stance begins');
    const [g] = grants(def.effect);
    assert.equal(g.trigger.when, 'endOfTurn');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'when', predicate: { kind: 'not', p: { kind: 'self.has', condition: 'unconscious' } }, then: [{ kind: 'mark', duration: 'eont', who: 'eachAdjacentEnemy' }] }]);
  });

  it('Covenant of Repentance: "If the target is not prone at the end of its next turn, …" checks then', () => {
    const { def, notes } = compile(COVENANT);
    assert.deepEqual(notes, []);
    const marker = def.hit.find((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && !!e.data?.pendingEffect);
    assert.equal(marker?.duration, 'eotnt');
    assert.deepEqual(marker?.aftereffect?.[0], { kind: 'when', predicate: { kind: 'not', p: { kind: 'target.has', condition: 'prone' } },
      then: [{ kind: 'damage', damage: { flat: 10, type: ['necrotic'], auto: true, extra: true }, who: 'target' }] });
  });
});

const DUEL: Card = { name: 'Sword Duel', level: 25, attack: 'Intelligence vs. AC', range: 'Melee weapon', keywords: ['Arcane', 'Weapon'],
  hit: '4[W] + Intelligence modifier damage.', miss: 'Half damage.',
  effect: 'Until the end of the encounter, if the target does not attack you during its turn, it takes 10 damage at the end of its turn.' };
const SPHERES: Card = { name: 'Persistent Spheres', level: 20, attack: 'Intelligence vs. Reflex', keywords: ['Arcane', 'Implement', 'Zone'],
  hit: "3d10 + Intelligence modifier damage, and if the target doesn't move at least 2 squares during its turn, it takes 10 damage at the end of its turn (save ends).",
  miss: "Half damage, and if the target doesn't move at least 2 squares during its turn, it takes 5 damage at the end of its turn (save ends)." };
const OATH: Card = { name: 'Oath of Divine Lightning', level: 15, attack: 'Wisdom vs. Fortitude', range: 'Melee weapon', keywords: ['Divine', 'Lightning', 'Weapon'],
  hit: "3[W] + Wisdom modifier lightning damage. The target takes 5 lightning damage at the end of its turn if it doesn't move at least 1 square during its turn (save ends). Shifting doesn't count toward this movement.",
  miss: "Half damage, and the target takes 5 lightning damage at the end of its next turn if it doesn't move at least 1 square during that turn. Shifting doesn't count toward this movement." };
const GLYPH: Card = { name: 'Glyph of Agony', level: 9, attack: 'Wisdom vs. Will', keywords: ['Divine', 'Implement', 'Radiant'],
  hit: '1d10 + Wisdom modifier radiant damage, and you pull the target 1 square. The target takes 10 radiant damage if it starts its turn adjacent to you (save ends).' };
const SANDSTORM: Card = { name: 'Seething Sandstorm Attack', level: 13, attack: 'Strength vs. Reflex', range: 'Melee weapon', keywords: ['Primal', 'Weapon'],
  hit: '3[W] + Strength modifier damage, and you grab the target. Each time the target starts its turn grabbed by this attack, it takes 10 damage.' };

describe('coverage batch 1 (sub-step 4) — a boundary of the target\'s turn gated on what it did during it, or where it stands', () => {
  it('Sword Duel: 10 damage at the end of each of the target\'s turns in which it did not attack you (the encounter)', () => {
    const { def, notes } = compile(DUEL);
    assert.deepEqual(notes, []);
    const [g] = grants(def.effect);
    assert.equal(g.duration, 'encounter');
    assert.deepEqual(g.trigger.then.effects?.[0], { kind: 'when', predicate: { kind: 'not', p: { kind: 'target.attackedMeThisTurn' } }, then: [{ kind: 'damage', damage: { dice: '10', type: [], auto: true }, who: 'target' }] });
  });

  it('Persistent Spheres and Oath of Divine Lightning: "doesn\'t move at least N squares during its turn"; "Shifting doesn\'t count toward this movement" narrows it', () => {
    const s = compile(SPHERES);
    assert.deepEqual(s.notes, []);
    assert.equal(grants(s.def.hit).length, 1);
    const o = compile(OATH);
    assert.deepEqual(o.notes, []);
    const [g] = grants(o.def.hit);
    assert.deepEqual((g.trigger.then.effects?.[0] as Extract<Effect, { kind: 'when' }>).predicate, { kind: 'not', p: { kind: 'target.movedThisTurn', atLeast: 1, walkOnly: true } });
    const marker = o.def.miss.find((e): e is Extract<Effect, { kind: 'condition' }> => e.kind === 'condition' && !!e.data?.pendingEffect);
    assert.equal(marker?.duration, 'eotnt', 'the miss: the end of its NEXT turn, once');
  });

  it('Glyph of Agony and Seething Sandstorm: where the target stands when its turn starts', () => {
    const glyph = compile(GLYPH);
    assert.deepEqual(glyph.notes, []);
    assert.deepEqual((grants(glyph.def.hit)[0].trigger.then.effects?.[0] as Extract<Effect, { kind: 'when' }>).predicate, { kind: 'range', is: 'adjacent' });
    const sand = compile(SANDSTORM);
    assert.deepEqual(sand.notes, []);
    const [g] = grants(sand.def.hit);
    assert.equal(g.duration, 'encounter', 'a gated "each time" lasts the encounter; the grab decides each turn');
    assert.deepEqual((g.trigger.then.effects?.[0] as Extract<Effect, { kind: 'when' }>).predicate, { kind: 'target.grabbedByMe' });
  });
});

// ── the engine ──────────────────────────────────────────────────────────────

const orcStats = { maxHp: 300, defenses: { ac: 5, fort: 5, ref: 5, will: 5 } };
const skillChecks = (r: Runner, events: ReturnType<Runner['do']>, id: string) => evs(events, 'SkillChecked').filter(e => e.combatantId === id);

describe('coverage batch 1 — the engine runs the repeat at each boundary while its clock lasts', () => {
  it('Fury of Gibbeth: a check at the start of each of the target\'s turns (DC 10 + Cha + half level), until the target saves', () => {
    const def = { ...compile(GIBBETH).def, id: 'pw-gibbeth' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 5, abilities: { str: 10, con: 12, dex: 14, int: 18, wis: 12, cha: 18 }, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15, 1);                                       // the attack hits; the first check fails
    const hit = r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-gibbeth', targetIds: ['orc'] });
    assert.equal(skillChecks(r, hit, 'orc').length, 1, 'the hit\'s own check');
    assert.equal(skillChecks(r, hit, 'orc')[0].dc, 16, '10 + Charisma 4 + half of level 5');
    r.d20(1);                                           // the orc's first repeated check fails
    const t1 = r.endTurn();                             // … into the orc's turn start
    const c1 = skillChecks(r, t1, 'orc');
    assert.equal(c1.length, 1, 'a check at the start of the orc\'s turn');
    assert.equal(c1[0].dc, 16);
    assert.equal(c1[0].success, false);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
    r.d20(5);                                           // the orc's save fails
    r.endTurn();                                        // the orc ends its turn; the wizard's starts
    r.d20(20);                                          // the next check succeeds
    const t2 = r.endTurn();
    assert.equal(skillChecks(r, t2, 'orc').length, 1, 'again at the start of its next turn');
    r.d20(15);                                          // the save succeeds
    const saved = r.endTurn();
    assert.ok(evs(saved, 'SaveRolled').some(s => s.combatantId === 'orc' && s.success), 'the orc saved');
    assert.ok(!r.at('wiz').conditions.some(c => c.data?.trigger?.label === 'Fury of Gibbeth'), 'the repeat ended with the effect');
    const t3 = r.endTurn();
    assert.equal(skillChecks(r, t3, 'orc').length, 0, 'no check once the effect has ended');
  });

  it('Psionic Anchor: the teleport comes at the END of the target\'s turn, after its save (a successful save ends it first)', () => {
    const def = { ...compile(ANCHOR).def, id: 'pw-anchor' };
    const r = runner(encounter({ combatants: [
      pc('psion', { level: 1, abilities: { str: 16, con: 18, dex: 12, int: 10, wis: 10, cha: 10 }, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'psion', powerId: 'pw-anchor', targetIds: ['orc'] });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 3, y: 2 }, 'not teleported on the hit');
    r.endTurn();                                        // the orc's turn starts
    // The orc walks away on its turn (moved here by hand: the harness's brain does not act).
    r.state.combatants.orc.pos = { x: 8, y: 2, elev: 0 };
    r.d20(5);                                           // its end-of-turn save fails
    const end1 = r.endTurn();
    assert.equal(evs(end1, 'TriggerFired').filter(t => t.label === 'Psionic Anchor').length, 1);
    const p = r.at('orc').pos;
    assert.ok(Math.max(Math.abs(p.x - 2), Math.abs(p.y - 2)) <= 1, `teleported adjacent to the psion (at ${p.x},${p.y})`);
    r.endTurn();                                        // the psion's turn goes by
    r.state.combatants.orc.pos = { x: 8, y: 2, elev: 0 };
    r.d20(15);                                          // this time the save succeeds, before the end-of-turn triggers
    const end2 = r.endTurn();
    assert.equal(evs(end2, 'TriggerFired').filter(t => t.label === 'Psionic Anchor').length, 0, 'saved: no teleport');
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 8, y: 2 });
  });

  it('Psionic Anchor with a seat: "you can" opens the psion\'s window at the end of the orc\'s turn, and declining leaves the orc where it is', () => {
    const def = { ...compile(ANCHOR).def, id: 'pw-anchor' };
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('psion', { level: 1, abilities: { str: 16, con: 18, dex: 12, int: 10, wis: 10, cha: 10 }, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'psion', powerId: 'pw-anchor', targetIds: ['orc'] });
    r.endTurn();
    r.state.combatants.orc.pos = { x: 8, y: 2, elev: 0 };
    r.d20(5);
    r.endTurn();
    const window = r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'psion');
    assert.ok(window, 'the psion is asked');
    r.do({ type: 'DeclineReaction', actorId: 'psion', decisionId: window!.id } as Command);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 8, y: 2 }, 'declined: the orc stays');
  });

  it('Vengeful Storm Rage: 3 lightning to each adjacent enemy at the start of each of the barbarian\'s turns, none when it begins, none after the rage ends', () => {
    const def = { ...compile(STORM).def, id: 'pw-storm' };
    const r = runner(encounter({ combatants: [
      pc('barb', { level: 5, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      monster('far', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(1);                                            // the burst misses: only the rage is in play
    const use = r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-storm', targetIds: ['orc'] } as Command);
    // The repeat's packet is not an attack's (the miss's half damage is, and carries the same label).
    const lightning = (events: ReturnType<Runner['do']>, id: string) => evs(events, 'DamageApplied').filter(d => d.targetId === id && !d.attackId && d.label?.includes('Vengeful Storm Rage'));
    const orcAfterUse = r.at('orc').hp;
    assert.equal(lightning(use, 'orc').length, 0, 'no lightning when the rage begins');
    r.endTurn();
    const round2 = r.untilTurn('barb');
    assert.equal(lightning(round2, 'orc').length, 1, 'the adjacent orc takes it at the start of the barbarian\'s turn');
    assert.equal(r.at('orc').hp, orcAfterUse - 3);
    assert.equal(lightning(round2, 'far').length, 0, 'not the orc across the room');
    const rage = r.at('barb').conditions.find(c => c.kind === 'stance')!;
    r.do({ type: 'EndEffect', actorId: 'barb', effectId: rage.id } as Command);
    assert.ok(!r.at('barb').conditions.some(c => c.data?.trigger?.label === 'Vengeful Storm Rage'), 'the repeat ended with the rage');
    r.endTurn();
    const round3 = r.untilTurn('barb');
    assert.equal(lightning(round3, 'orc').length, 0, 'no lightning after the rage ended');
  });

  it('a delayed turn: the start-of-turn repeat fires once when the turn starts, not again when the delayer resumes', () => {
    const def = { ...compile(STORM).def, id: 'pw-storm' };
    const r = runner(encounter({ combatants: [
      pc('barb', { level: 5, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      pc('ally', { level: 5, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(1);
    r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-storm', targetIds: ['orc'] } as Command);
    const before = r.at('orc').hp;
    r.endTurn();
    r.untilTurn('barb');                                 // round 2: the rage's lightning at the barbarian's turn start
    assert.equal(r.at('orc').hp, before - 3);
    r.do({ type: 'Delay', actorId: 'barb' } as Command);
    r.endTurn();                                         // the ally's turn goes by while the barbarian waits
    const resumed = r.do({ type: 'ResumeDelayed', actorId: 'barb' } as Command);
    assert.equal(evs(resumed, 'DamageApplied').filter(d => d.targetId === 'orc').length, 0, 'no second packet on the resumed turn');
    assert.equal(r.at('orc').hp, before - 3);
  });

  it('a delayed turn: the end-of-turn repeat waits for the end of the delayed turn (Unification Stance)', () => {
    const def = { ...compile(UNIFICATION).def, id: 'pw-unify' };
    const r = runner(encounter({ combatants: [
      pc('cleric', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      pc('ally', { level: 12, pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('ally'), 'slowed', { kind: 'saveEnds' }, { sourceId: 'orc', sourceLabel: 'Orc slow' });
    r.do({ type: 'UsePower', actorId: 'cleric', powerId: 'pw-unify' } as Command);
    r.d20(1);                                            // the ally's save at the end of the cleric's turn fails
    const end = r.endTurn();
    assert.equal(evs(end, 'SaveRolled').filter(s => s.combatantId === 'ally').length, 1, 'the ally saves at the end of the cleric\'s turn');
    r.d20(1);                                            // the ally's own end-of-turn save
    r.untilTurn('cleric');
    const delay = r.do({ type: 'Delay', actorId: 'cleric' } as Command);
    assert.equal(evs(delay, 'SaveRolled').filter(s => s.combatantId === 'ally').length, 0, 'no save when the cleric delays');
    r.d20(1);                                            // the ally's own save, on its turn
    r.endTurn();                                         // the ally's turn
    const resumed = r.do({ type: 'ResumeDelayed', actorId: 'cleric' } as Command);
    assert.equal(evs(resumed, 'SaveRolled').filter(s => s.combatantId === 'ally').length, 0);
    r.d20(20);
    const endDelayed = r.endTurn();
    assert.equal(evs(endDelayed, 'SaveRolled').filter(s => s.combatantId === 'ally').length, 1, 'at the end of the delayed turn');
    assert.ok(!r.at('ally').conditions.some(c => c.kind === 'slowed'), 'and it saved');
  });

  it('Aspect of Awe: the pull comes at the start of each of the USER\'s turns and stops once the target saves', () => {
    const def = { ...compile(AWE).def, id: 'pw-awe' };
    const r = runner(encounter({ combatants: [
      pc('inv', { level: 19, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'inv', powerId: 'pw-awe', targetIds: ['orc'] } as Command);
    const pulled = r.at('orc').pos.x;
    assert.ok(pulled < 5, 'the hit pulled it now');
    r.endTurn();
    r.state.combatants.orc.pos = { x: 8, y: 2, elev: 0 };
    r.d20(5);                                            // the orc's save fails
    const next = r.endTurn();                            // … and the invoker's turn starts: the pull
    assert.equal(evs(next, 'TriggerFired').filter(t => t.label === 'Aspect of Awe').length, 1);
    assert.equal(r.at('orc').pos.x, 5, 'pulled 3 squares toward the invoker');
    r.endTurn();
    r.d20(15);                                           // the save succeeds
    const after = r.endTurn();
    assert.equal(evs(after, 'TriggerFired').filter(t => t.label === 'Aspect of Awe').length, 0, 'no pull after the save');
  });

  it('Storm\'s Fury: 10 thunder to each adjacent enemy at the start of the user\'s next turn — once, the clock of the sentence it continues', () => {
    const def = { ...compile({ name: "Storm's Fury", level: 20, action: 'Minor action', attack: null, range: 'Personal', target: '', keywords: ['Primal', 'Thunder'],
      effect: 'Until the end of your next turn, you gain a +2 power bonus to attack rolls and damage rolls. In addition, at the start of your turn, each enemy adjacent to you takes 10 thunder damage.' }).def, id: 'pw-fury' };
    const r = runner(encounter({ combatants: [
      pc('warden', { level: 20, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    const use = r.do({ type: 'UsePower', actorId: 'warden', powerId: 'pw-fury' } as Command);
    assert.equal(evs(use, 'DamageApplied').length, 0, 'nothing when the power is used');
    r.endTurn();
    const next = r.untilTurn('warden');
    assert.equal(evs(next, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 1, 'at the start of the next turn');
    r.endTurn();
    const after = r.untilTurn('warden');
    assert.equal(evs(after, 'DamageApplied').filter(d => d.targetId === 'orc').length, 0, 'and not again: the clock ended with that turn');
  });

  it('Rallying Lure: the bloodied ally within 5 regains 4 at the start of the warlord\'s turn (not the one 6 away, not the healthy one); with none left bloodied the stance ends', () => {
    const def = { ...compile(LURE).def, id: 'pw-lure' };
    const r = runner(encounter({ combatants: [
      pc('lord', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      pc('near', { level: 12, maxHp: 40, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10 }),
      pc('far', { level: 12, maxHp: 40, pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 9 }),
      pc('fine', { level: 12, maxHp: 40, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.state.combatants.near.hp = 10;
    r.state.combatants.far.hp = 10;
    r.do({ type: 'UsePower', actorId: 'lord', powerId: 'pw-lure' } as Command);
    assert.equal(r.at('near').hp, 10, 'nobody is healed when the stance begins');
    r.endTurn();
    r.untilTurn('lord');
    assert.equal(r.at('near').hp, 14, 'the bloodied ally within 5 squares regains the Charisma modifier');
    assert.equal(r.at('far').hp, 10, 'not the one 7 squares away');
    assert.equal(r.at('fine').hp, 40);
    assert.ok(r.at('lord').conditions.some(c => c.kind === 'stance'), 'the stance holds while a bloodied ally is near');
    r.state.combatants.near.hp = 40;
    r.endTurn();
    const next = r.untilTurn('lord');
    assert.ok(evs(next, 'StanceEnded').some(e => e.combatantId === 'lord'), 'no bloodied ally within 5: the stance ends');
    assert.ok(!r.at('lord').conditions.some(c => c.kind === 'stance'));
  });

  it('Dance of Blood: at the start of the user\'s turn one adjacent enemy is slid 1 square and, still in reach, takes a melee basic attack', () => {
    const def = { ...compile(DANCE).def, id: 'pw-dance' };
    const basic = mba(12, '1d8+4', { id: 'dancer-mba' });
    const r = runner(encounter({ combatants: [
      pc('dancer', { level: 20, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def, basic], weapon: { name: 'Glaive', dieExpr: '2d4', groups: ['polearm'], properties: ['reach'], reach: 2 } as never }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'dancer', powerId: 'pw-dance' } as Command);
    const at = { ...r.at('orc').pos };
    r.endTurn();
    r.d20(15);
    const start = r.untilTurn('dancer');
    const p = r.at('orc').pos;
    assert.ok(p.x !== at.x || p.y !== at.y, 'the orc was slid');
    assert.equal(Math.max(Math.abs(p.x - at.x), Math.abs(p.y - at.y)), 1, 'one square');
    const swung = evs(start, 'AttackDeclared').filter(a => a.attackerId === 'dancer' && a.powerId === 'dancer-mba');
    assert.equal(swung.length, 1, 'then the melee basic attack against it');
    assert.deepEqual(swung[0].targetIds, ['orc']);
  });

  it('Vanguard Defense: each adjacent enemy is marked at the end of the fighter\'s turns while it is conscious, and not while it is dying', () => {
    const def = { ...compile(VANGUARD).def, id: 'pw-vanguard' };
    const r = runner(encounter({ combatants: [
      pc('knight', { level: 12, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      monster('gob', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      monster('far', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'knight', powerId: 'pw-vanguard' } as Command);
    assert.equal(r.at('orc').marks.markedBy, null, 'nobody is marked when the stance begins');
    r.endTurn();
    assert.equal(r.at('orc').marks.markedBy, 'knight', 'marked at the end of the knight\'s turn');
    assert.equal(r.at('gob').marks.markedBy, 'knight');
    assert.equal(r.at('far').marks.markedBy, null, 'not the enemy across the room');
  });

  it('Covenant of Repentance: 10 necrotic at the end of the target\'s next turn only if it is not prone then', () => {
    const def = { ...compile(COVENANT).def, id: 'pw-covenant' };
    const run = (standUp: boolean): number => {
      const r = runner(encounter({ combatants: [
        pc('avenger', { level: 27, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'avenger', powerId: 'pw-covenant', targetIds: ['orc'] } as Command);
      r.endTurn();                                        // the orc's turn
      if (standUp) r.do({ type: 'StandUp', actorId: 'orc' } as Command);
      const end = r.endTurn();
      return evs(end, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length;
    };
    assert.equal(run(false), 0, 'still prone at the end of its turn: no damage');
    assert.equal(run(true), 1, 'it stood up: 10 necrotic at the end of its turn');
  });

  it('Echoing Threat: 10 psychic at the end of the target\'s next turn only if a creature stands within 2 squares of it', () => {
    const def = { ...compile({ name: 'Echoing Threat', level: 7, attack: 'Dexterity vs. Will', keywords: ['Implement', 'Psychic', 'Shadow', 'Teleportation'],
      hit: '1d10 + Dexterity modifier psychic damage. At the end of its next turn, the target takes 10 psychic damage if any creatures are within 2 squares of it.' }).def, id: 'pw-echo' };
    const run = (friendNear: boolean): number => {
      const r = runner(encounter({ combatants: [
        pc('assassin', { level: 7, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
        monster('pal', { pos: friendNear ? { x: 9, y: 3, elev: 0 } : { x: 8, y: 9, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'assassin', powerId: 'pw-echo', targetIds: ['orc'] } as Command);
      r.untilTurn('orc');
      const end = r.endTurn();
      return evs(end, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length;
    };
    assert.equal(run(true), 1, 'a creature within 2 squares: 10 psychic');
    assert.equal(run(false), 0, 'alone: nothing');
  });

  it('Sparking Wounds: at the end of the target\'s next turn each enemy beside it takes 5 — and the target itself only when none is beside it', () => {
    const def = { ...compile({ name: 'Sparking Wounds', level: 3, attack: 'Wisdom vs. AC', range: 'Melee weapon', keywords: ['Fire', 'Lightning', 'Primal', 'Weapon'],
      hit: "1[W] + Wisdom modifier damage. At the end of the target's next turn, each enemy adjacent to the target takes 5 fire and lightning damage, and if no enemies are adjacent to it, the target takes 5 fire and lightning damage." }).def, id: 'pw-spark' };
    const run = (pal: boolean): { orc: number; pal: number } => {
      const r = runner(encounter({ combatants: [
        pc('warden', { level: 3, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
        ...(pal ? [monster('pal', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats })] : []),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'warden', powerId: 'pw-spark', targetIds: ['orc'] } as Command);
      r.untilTurn('orc');
      const end = r.endTurn();
      const five = (id: string) => evs(end, 'DamageApplied').filter(d => d.targetId === id && d.amount === 5 && !d.attackId).length;
      return { orc: five('orc'), pal: pal ? five('pal') : 0 };
    };
    assert.deepEqual(run(true), { orc: 0, pal: 1 }, 'an enemy beside the target takes it; the target does not');
    assert.deepEqual(run(false), { orc: 1, pal: 0 }, 'no enemy beside it: the target takes it');
  });

  it('Rumbling Doom: at the start of the warden\'s next turn, each enemy it marks that is not adjacent takes 5 lightning — not the warden, not an unmarked enemy', () => {
    const { def: compiled, notes } = compile({ name: 'Rumbling Doom', level: 13, attack: 'Strength vs. Fortitude', range: 'Close burst 1', target: 'One creature in burst', keywords: ['Lightning', 'Primal', 'Thunder', 'Weapon'],
      hit: '2[W] + Strength modifier thunder damage, and you slide the target 2 squares. The target is deafened and marked until the end of your next turn. At the start of your next turn, each enemy marked by you that is not adjacent to you takes 5 lightning damage.' });
    assert.deepEqual(notes, []);
    const def = { ...compiled, id: 'pw-doom' };
    const run = (away: boolean): { orc: number; gob: number; warden: number } => {
      const r = runner(encounter({ combatants: [
        pc('warden', { level: 13, maxHp: 90, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
        monster('gob', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, ...orcStats }),
      ] }));
      r.start();
      r.d20(15);
      r.do({ type: 'Attack', actorId: 'warden', powerId: 'pw-doom', targetIds: ['orc'] } as Command);
      assert.equal(r.at('orc').marks.markedBy, 'warden');
      r.endTurn();
      // The orc's turn: it walks away, or stays beside the warden (placed by hand: the harness's brain does not act).
      r.state.combatants.orc.pos = away ? { x: 8, y: 2, elev: 0 } : { x: 3, y: 2, elev: 0 };
      const start = r.untilTurn('warden');
      const bolts = (id: string) => evs(start, 'DamageApplied').filter(d => d.targetId === id && d.amount === 5 && d.damageType.includes('lightning')).length;
      return { orc: bolts('orc'), gob: bolts('gob'), warden: bolts('warden') };
    };
    assert.deepEqual(run(true), { orc: 1, gob: 0, warden: 0 }, 'the marked orc away from the warden takes it');
    assert.deepEqual(run(false), { orc: 0, gob: 0, warden: 0 }, 'beside the warden it does not');
  });

  it('Sword Duel: the orc that attacks the swordmage on its turn takes nothing; the next turn, when it does not, 10 damage', () => {
    const def = { ...compile(DUEL).def, id: 'pw-duel' };
    const r = runner(encounter({ combatants: [
      pc('blade', { level: 25, maxHp: 200, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats, powers: [mba(5, '1d4', { id: 'orc-slam', name: 'Slam' })] }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'blade', powerId: 'pw-duel', targetIds: ['orc'] } as Command);
    r.endTurn();                                          // the orc's turn
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-slam', targetIds: ['blade'] } as Command);
    const end1 = r.endTurn();
    assert.equal(evs(end1, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 0, 'it attacked the swordmage: nothing');
    r.untilTurn('orc');
    const end2 = r.endTurn();
    assert.equal(evs(end2, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 1, 'it did not: 10 damage');
  });

  it('Persistent Spheres: 10 damage at the end of the target\'s turn unless it moved 2 squares; the save ends it', () => {
    const def = { ...compile(SPHERES).def, id: 'pw-spheres' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { level: 20, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'wiz', powerId: 'pw-spheres', targetIds: ['orc'], originCell: { x: 6, y: 6 } } as never);
    r.endTurn();                                          // the orc's turn: it walks 2 squares
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 6), cell(8, 6)), mode: 'walk' } as Command);
    r.d20(1);                                             // its save fails
    const moved = r.endTurn();
    assert.equal(evs(moved, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 0, 'it moved 2 squares: nothing');
    r.untilTurn('orc');                                   // it stays put this time
    r.d20(1);
    const stayed = r.endTurn();
    assert.equal(evs(stayed, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 1, 'it stayed: 10 damage');
    r.untilTurn('orc');
    r.d20(15);                                            // the save succeeds before the end-of-turn check
    const saved = r.endTurn();
    assert.equal(evs(saved, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 0, 'saved: nothing');
  });

  it('Oath of Divine Lightning: a shift does not count as the square it must move; a walked square does', () => {
    const def = { ...compile(OATH).def, id: 'pw-oath' };
    const r = runner(encounter({ combatants: [
      pc('avenger', { level: 15, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'avenger', powerId: 'pw-oath', targetIds: ['orc'] } as Command);
    r.endTurn();
    r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'shift' } as Command);
    r.d20(1);
    const shifted = r.endTurn();
    assert.equal(evs(shifted, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 5).length, 1, 'shifting does not count: 5 lightning');
    r.untilTurn('orc');
    r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 2)], mode: 'walk' } as Command);
    r.d20(1);
    const walked = r.endTurn();
    assert.equal(evs(walked, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 5).length, 0, 'it walked a square: nothing');
  });

  it('Glyph of Agony: 10 radiant when the target starts its turn adjacent to the cleric, none when it does not', () => {
    const def = { ...compile(GLYPH).def, id: 'pw-glyph' };
    const r = runner(encounter({ combatants: [
      pc('cleric', { level: 9, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'cleric', powerId: 'pw-glyph', targetIds: ['orc'] } as Command);
    r.state.combatants.orc.pos = { x: 3, y: 2, elev: 0 };  // pulled beside the cleric
    const start1 = r.endTurn();
    assert.equal(evs(start1, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 1, 'adjacent at the start of its turn: 10 radiant');
    r.state.combatants.orc.pos = { x: 7, y: 2, elev: 0 };
    r.d20(1);                                              // its save fails
    r.endTurn();
    const start2 = r.untilTurn('orc');
    assert.equal(evs(start2, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 0, 'away from the cleric: nothing');
  });

  it('Seething Sandstorm Attack: 10 damage each time the target starts its turn grabbed by the attacker, none once it is free', () => {
    const def = { ...compile(SANDSTORM).def, id: 'pw-sand' };
    const r = runner(encounter({ combatants: [
      pc('barb', { level: 13, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'barb', powerId: 'pw-sand', targetIds: ['orc'] } as Command);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'grabbed'), 'grabbed');
    const start1 = r.endTurn();
    assert.equal(evs(start1, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 1, 'grabbed at the start of its turn: 10 damage');
    r.d20(20);
    r.do({ type: 'EscapeGrab', actorId: 'orc', skill: 'acrobatics' } as Command);
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'grabbed'), 'it escaped');
    r.endTurn();
    const start2 = r.untilTurn('orc');
    assert.equal(evs(start2, 'DamageApplied').filter(d => d.targetId === 'orc' && d.amount === 10).length, 0, 'free: nothing');
  });

  it('Stolen Vigor: 10 hit points at the start of each of the target\'s turns, and one save ends both the weakening and the repeat', () => {
    const def = { ...compile(VIGOR).def, id: 'pw-vigor' };
    const r = runner(encounter({ combatants: [
      pc('ardent', { level: 25, maxHp: 200, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, ...orcStats }),
    ] }));
    r.start();
    r.state.combatants.ardent.hp = 100;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: 'pw-vigor', targetIds: ['orc'] } as Command);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'weakened'));
    assert.equal(r.at('ardent').hp, 100, 'nothing regained when the power hits');
    r.endTurn();                                         // the orc's turn starts: the ardent regains 10
    assert.equal(r.at('ardent').hp, 110);
    r.d20(15);                                           // one save
    r.endTurn();
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'weakened'), 'the weakening ended');
    r.endTurn();
    assert.equal(r.at('ardent').hp, 110, 'and the repeat with it');
  });
});
