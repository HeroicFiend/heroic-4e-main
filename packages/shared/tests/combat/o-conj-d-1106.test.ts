/**
 * Lane O-CONJ-D (0.8.353 — the O-CONJ-A/-B leftovers of OWED-0.8.351-after.md; a user's druid and psion, tickets
 * 9nSCH171vRGEqjICQaGR / yYCOtDZeteC35VOEXp2l). Every card compiled from the PRODUCTION text (o-conj-b-1105-cards.ts, the
 * prod fields re-read 2026-11-06 and unchanged) through the real compiler, then played through the engine.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-d-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, monsterAttack, pc, power, runner, greataxe, type Runner } from './harness.js';
import { compilePcPower, companionLinesFrom, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Effect, PowerDef, WeaponInfo } from '../../src/combat/index.js';
import { PROD_CARDS } from './o-conj-b-1105-cards.js';
import { nextCommand } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { seesCreatureFromAnyEye } from '../../src/combat/engine/conjurationSenses-1106.js';

type CardName = keyof typeof PROD_CARDS;
type Conjure = Extract<Effect, { kind: 'conjure' }>;
const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 14, cha: 18 };

/** The augment tiers as the seat reads them (heroSetup.augmentLinesFrom). */
function augmentLines(fields: Record<string, string>): PcPowerInput['augmentLines'] {
  const byCost = new Map<number, Record<string, string>>();
  for (const [k, v] of Object.entries(fields)) {
    const m = /^\s*(.+?)\s*\(Augment\s+(\d+)\)\s*$/i.exec(k);
    if (!m) continue;
    const bag = byCost.get(+m[2]) ?? {};
    bag[m[1].trim()] = v;
    byCost.set(+m[2], bag);
  }
  for (const raw of String(fields.Augment ?? '').split(/[,;]/)) { const n = parseInt(raw, 10); if (Number.isFinite(n) && !byCost.has(n)) byCost.set(n, {}); }
  return byCost.size ? [...byCost.entries()].sort((a, b) => a[0] - b[0]).map(([cost, f]) => ({ cost, fields: f })) : undefined;
}

/** The card as the delve seat compiles it (heroSetup's inputs), with the sheet's attack bonus. */
function card(name: CardName, opts: { level?: number; bonus?: number } = {}): { def: PowerDef; notes: string[] } {
  const c = PROD_CARDS[name] as unknown as { id: string; usage: string; actionType: string; attackType: string | null; rangeLine: string | null; keywords: string[]; className: string | null; level: number | null; fields: Record<string, string> };
  const F = c.fields;
  const sustain = ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].map(k => (F[k] ? `${k}: ${F[k]}` : null)).find(Boolean) ?? null;
  const input = {
    id: c.id, name, usage: c.usage, usageRaw: c.usage, actionType: c.actionType, attackType: c.attackType, rangeLine: c.rangeLine,
    keywords: [...c.keywords], className: c.className, level: c.level, target: F.Target ?? null, attackLine: F.Attack ?? null,
    hitLine: F.Hit ?? null, missLine: F.Miss ?? null, effectLine: F.Effect ?? null, requirementLine: F.Requirement ?? null, triggerLine: F.Trigger ?? null,
    sustainLine: sustain, computedAttackBonus: F.Attack || Object.keys(F).some(k => /^Attack \(Augment/.test(k)) ? (opts.bonus ?? 6) : null,
    computedDamageExpression: null, targetDefense: null,
    ...companionLinesFrom(F), ...stageLinesFrom(F), ...(augmentLines(F) ? { augmentLines: augmentLines(F) } : {}),
  } as PcPowerInput;
  const out = compilePcPower(input, { level: opts.level ?? 1, abilities: AB });
  return { def: out.def, notes: out.notAutomated };
}
const conjureOf = (def: PowerDef): Conjure => [...(def.before ?? []), ...def.effect].find((e): e is Conjure => e.kind === 'conjure')!;
const slam = monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' });

/** A weapon swing: [W] + Strength. */
const swing = (bonus: number, extra: Partial<PowerDef> = {}): PowerDef => power({
  name: extra.name ?? 'Cleave Swing', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true },
  targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'str', type: [] } }], ...extra,
});

// ── Item 3: a player seat attacking an enemy's conjuration ────────────────

describe('O-CONJ-D — the roll against an enemy\'s conjuration is a creature target\'s roll', () => {
  /** A hostile psion (the enemy side) with Intellect Prism placed beside the fighter. */
  function prismBoard(opts: { weapon?: WeaponInfo; concealment?: boolean; surge?: number } = {}): Runner {
    const ip = card('Intellect Prism', { level: 6 }).def;
    const r = runner(encounter({
      battlefield: arena(20, 12, opts.concealment ? { concealment: ['6,5'] } : {}),
      combatants: [
        pc('psion', { side: 'enemy', level: 6, pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 20, abilities: AB, surgeValue: opts.surge ?? 30, powers: [ip, mba(5)], className: 'psion', defenses: { ac: 14, fort: 14, ref: 16, will: 18 } }),
        pc('fighter', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, weapon: opts.weapon ?? greataxe, powers: [swing(6)] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: ip.id, targetIds: [], origin: cell(6, 5), cells: [cell(6, 5)] });
    r.untilTurn('fighter');
    return r;
  }
  const prismOf = (r: Runner) => r.state.conjurations.find(c => c.label === 'Intellect Prism')!;
  const attack = (r: Runner) => r.do({ type: 'AttackConjuration', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, conjurationId: prismOf(r).id });

  it('an attack-bonus condition on the attacker (a +1 power bonus) rides the roll', () => {
    const r = prismBoard();
    r.at('fighter').conditions.push({ id: 'ab-1', kind: 'attackBonus', duration: { kind: 'permanent' }, sourceId: 'fighter', sourceLabel: 'Bless', data: { value: 1, bonusType: 'power' } } as never);
    r.d20(10).die(12, 5);
    const roll = ev(attack(r), 'RollMade');
    assert.ok(roll.breakdown.some(t => /Bless/.test(t.label) && t.value === 1), JSON.stringify(roll.breakdown));
    assert.equal(roll.value, 10 + 6 + 1);
  });
  it('the prism in a lightly obscured square: −2 concealment', () => {
    const r = prismBoard({ concealment: true });
    r.d20(10).die(12, 5);
    const roll = ev(attack(r), 'RollMade');
    assert.ok(roll.breakdown.some(t => t.label === 'concealment' && t.value === -2), JSON.stringify(roll.breakdown));
    assert.equal(roll.value, 10 + 6 - 2);
  });
  it('the hit rolls [W] + Strength (not the S7 hand parser): 5 + 4 = 9 off the prism\'s 30', () => {
    const r = prismBoard();
    r.d20(15).die(12, 5);
    const out = attack(r);
    const dmg = ev(out, 'ConjurationDamaged');
    assert.equal(dmg.amount, 9);
    assert.equal(dmg.hpAfter, 21);
  });
  it('a natural 20 is a critical hit: the greataxe\'s [W] maximized (12) + 4 + its high-crit die (1d12 = 7)', () => {
    const r = prismBoard();
    r.d20(20).die(12, 7);
    const out = attack(r);
    assert.equal(ev(out, 'ConjurationDamaged').amount, 12 + 4 + 7);
    assert.ok(evs(out, 'RollMade').some(x => x.kind === 'critDice'), 'the crit dice are rolled');
  });
  it('a weapon that crits on 19-20: a 19 that hits is a critical hit', () => {
    const r = prismBoard({ weapon: { name: 'Keen Blade', dieExpr: '1d10', groups: ['heavy blade'], properties: [], critRange: 19 } as WeaponInfo });
    r.d20(19);
    const out = attack(r);
    assert.equal(ev(out, 'ConjurationDamaged').amount, 10 + 4, 'maximized');
  });
  it('a natural 20 that does not meet the defense hits but is not critical', () => {
    const r = prismBoard();
    r.at('psion').defenses.ac = 40;
    r.d20(20).die(12, 3);
    assert.equal(ev(attack(r), 'ConjurationDamaged').amount, 3 + 4);
  });
  it('the preview: the bonus terms, "hits on", what a blow does to it and about how much this hit deals', () => {
    const r = prismBoard();
    r.at('fighter').conditions.push({ id: 'ab-1', kind: 'attackBonus', duration: { kind: 'permanent' }, sourceId: 'fighter', sourceLabel: 'Bless', data: { value: 1, bonusType: 'power' } } as never);
    const leg = r.check({ type: 'AttackConjuration', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, conjurationId: prismOf(r).id });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const p = leg.preview?.perTarget?.[0];
    assert.ok(p, 'a per-target preview');
    assert.equal(p!.attackBonus, 7);
    assert.equal(p!.defenseValue, 14 + 4, 'the psion\'s AC + the prism\'s +4');
    assert.equal(p!.hitOn, 11);
    assert.equal(p!.conjurationNote, '30 hit points left · your hit: about 5–16 damage');
  });
  it('a "Miss: Half damage" card halves on a miss — enough to end a fragment that "takes any damage"', () => {
    const shaped = card('Shaped Consciousness').def;
    const breath = power({
      name: 'Frost Spit', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 4, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '2d6', type: ['cold'], halfOnMiss: true } }],
    });
    const r = runner(encounter({
      battlefield: arena(24, 12),
      combatants: [
        pc('psion', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shaped, mba(5)], className: 'psion', defenses: { ac: 14, fort: 12, ref: 18, will: 15 } }),
        monster('orc', { pos: { x: 16, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [breath] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Shaped Consciousness'].id, targetIds: [], origin: cell(11, 5), cells: [cell(11, 5)] });
    r.untilTurn('orc');
    r.d20(5).die(6, 3, 4);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: breath.id, conjurationId: r.state.conjurations[0].id });
    const dmg = ev(out, 'ConjurationDamaged');
    assert.equal(dmg.amount, 3);
    assert.equal(dmg.destroyed, true);
  });
});

// ── Item 4: the multi-conjuration behaviours left by hand ─────────────────

describe('O-CONJ-D — Call Forth the Seven Keys: the seventh benefit', () => {
  it('compile: "no longer dazed, dominated, or stunned" for you and each ally who can see you or the keybearer; no note left', () => {
    const { def, notes } = card('Call Forth the Seven Keys', { level: 26 });
    const b = conjureOf(def).expend!.benefits[6];
    assert.deepEqual(b.effects, [{ kind: 'endEffects', which: ['dazed', 'dominated', 'stunned'], who: 'selfAndEachAllySeeingSelfOrConjuration' }]);
    assert.deepEqual(notes, []);
  });
  it('expended: the invoker and the ally who sees the keybearer are no longer dazed or stunned; an ally walled off from both keeps it', () => {
    const keys = card('Call Forth the Seven Keys', { level: 26 }).def;
    // A wall at x=10 (y 3..12; open at y 1-2): the near ally (7,11) cannot see the invoker (14,2) but sees the keybearer at
    // (8,2), which the invoker sees through the opening. The far ally (20,11) is walled in: it sees neither.
    const wall = [...Array.from({ length: 10 }, (_, i) => `10,${i + 3}`), '19,10', '20,10', '21,10', '19,11', '21,11', '19,12', '20,12', '21,12'];
    const r = runner(encounter({
      battlefield: arena(24, 14, { blocked: wall }),
      combatants: [
        pc('invoker', { level: 26, pos: { x: 14, y: 2, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [keys, mba(5)], className: 'invoker' }),
        pc('near', { pos: { x: 7, y: 11, elev: 0 }, initiativeBonus: 15 }),
        pc('far', { pos: { x: 20, y: 11, elev: 0 }, initiativeBonus: 14 }),
        monster('orc', { pos: { x: 22, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.state.options.autoPlayerReactions = false;
    const squares = [cell(8, 2), cell(15, 3), cell(16, 3), cell(15, 4), cell(16, 4), cell(17, 4), cell(15, 5)];
    r.do({ type: 'UsePower', actorId: 'invoker', powerId: keys.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    const daze = (id: string, kind: 'dazed' | 'stunned') => r.at(id).conditions.push({ id: `${kind}-${id}`, kind, duration: { kind: 'saveEnds' }, sourceId: 'orc' } as never);
    daze('invoker', 'dazed'); daze('near', 'stunned'); daze('far', 'dazed');
    const kb = r.state.conjurations.find(c => c.cells[0] === '8,2')!;
    r.do({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: kb.id });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')! as unknown as { id: string; options: Array<{ key: string; label: string }> };
    const opt = d.options.find(o => /no longer dazed/.test(o.label))!;
    r.do({ type: 'ChooseEffect', actorId: 'invoker', decisionId: d.id, option: opt.key });
    assert.equal(r.at('invoker').conditions.some(c => c.kind === 'dazed'), false, 'the invoker is no longer dazed');
    assert.equal(r.at('near').conditions.some(c => c.kind === 'stunned'), false, 'the ally who sees the keybearer is no longer stunned');
    assert.equal(r.at('far').conditions.some(c => c.kind === 'dazed'), true, 'the ally who sees neither keeps its daze');
  });
});

describe('O-CONJ-D — Tentacles of Cryonax: the tentacle holds the grab', () => {
  function board(): Runner {
    const t = card('Tentacles of Cryonax', { level: 5 }).def;
    const sec = card('Tentacles of Cryonax Secondary Power', { level: 5, bonus: 8 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('warlock', { level: 5, pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 40, powers: [t, sec, mba(5)], className: 'warlock' }),
        monster('orc', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'warlock', powerId: t.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)], options: { placements: [cell(4, 8)] } });
    r.endTurn();
    r.untilTurn('warlock');
    return r;
  }
  const secId = (r: Runner) => r.at('warlock').powers.find(p => p.def.name === 'Tentacles of Cryonax Secondary Power')!.def.id;
  const tentacle = (r: Runner) => r.state.conjurations.find(c => c.cells[0] === '11,6')!;
  function grabThrough(r: Runner) {
    r.d20(18).die(6, 3, 3, 3);
    return r.do({ type: 'Attack', actorId: 'warlock', powerId: secId(r), targetIds: ['orc'], options: { fromConjurationId: tentacle(r).id } });
  }
  it('compile: the grab is the tentacle\'s, (save ends), each failed save 5 cold damage; no note', () => {
    const { def, notes } = card('Tentacles of Cryonax Secondary Power', { level: 5, bonus: 8 });
    const g = def.hit.find(e => e.kind === 'grab') as Extract<Effect, { kind: 'grab' }>;
    assert.equal(g.heldBy, 'conjuration');
    assert.deepEqual(g.until, { kind: 'saveEnds', eachFailedSave: [{ kind: 'damage', damage: { dice: '5', type: ['cold'], auto: true } }] });
    assert.deepEqual(notes, []);
  });
  it('a hit through the tentacle 8 squares from the warlock: the orc is pulled to it and grabbed by it — the warlock holds nothing', () => {
    const r = board();
    grabThrough(r);
    const orc = r.at('orc');
    const g = orc.conditions.find(c => c.kind === 'grabbed');
    assert.ok(g, `grabbed: ${JSON.stringify(orc.conditions.map(c => c.kind))} at ${orc.pos.x},${orc.pos.y}`);
    assert.equal(g!.data?.heldByConjurationId, tentacle(r).id);
    assert.equal(g!.duration.kind, 'saveEnds');
    assert.deepEqual(r.at('warlock').status.grabbing, [], 'the warlock is not grabbing');
  });
  it('the warlock walks away: the grab holds; the tentacle ends: the grab ends', () => {
    const r = board();
    grabThrough(r);
    r.do({ type: 'Move', actorId: 'warlock', path: [cell(3, 5), cell(3, 4), cell(3, 3)], mode: 'walk' });
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'grabbed'), 'still grabbed after the warlock moved');
    r.do({ type: 'EndEffect', actorId: 'warlock', effectId: tentacle(r).id } as never);
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'grabbed'), false, 'released with the tentacle');
  });
  it('a failed save: 5 cold damage, still grabbed', () => {
    const r = board();
    grabThrough(r);
    // Sustain the tentacles (d6 = 3: none added or removed), so the grab outlives the warlock's turn.
    r.die(6, 3);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: tentacle(r).id });
    r.endTurn();
    const hp = r.at('orc').hp;
    r.d20(3);
    r.endTurn();
    const orc = r.at('orc');
    assert.ok(orc.conditions.some(c => c.kind === 'grabbed'), 'still grabbed');
    assert.equal(hp - orc.hp, 5, `5 cold on the failed save (${hp} → ${orc.hp})`);
  });
});

describe('O-CONJ-D — Tentacles of Cryonax: the sustain roll\'s remove and add are the seat\'s picks', () => {
  function board(auto: boolean): Runner {
    const t = card('Tentacles of Cryonax', { level: 5 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('warlock', { level: 5, pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 40, powers: [t, mba(5)], className: 'warlock' }),
        monster('orc', { pos: { x: 12, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    r.state.options.autoPlayerReactions = auto;
    r.do({ type: 'UsePower', actorId: 'warlock', powerId: t.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)], options: { placements: [cell(4, 8)] } });
    r.endTurn();
    r.untilTurn('warlock');
    return r;
  }
  const ts = (r: Runner) => r.state.conjurations.filter(c => c.label.startsWith('Tentacles of Cryonax'));
  type Choice = { id: string; reason: string; options: Array<{ key: string; label: string }> };
  const choice = (r: Runner) => r.state.pendingDecisions.find(x => x.kind === 'chooseEffect') as unknown as Choice | undefined;
  it('a 1: the seat is asked which tentacle goes; it keeps the one beside the orc and removes the other', () => {
    const r = board(false);
    r.die(6, 1);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: ts(r)[0].id });
    assert.equal(ts(r).length, 2, 'nothing removed before the answer');
    const d = choice(r)!;
    assert.match(d.reason, /rolled 1 — which one is removed/);
    assert.equal(d.options.length, 2);
    const far = d.options.find(o => /4,8/.test(o.label))!;
    assert.ok(d.options.some(o => /11,6.*beside orc/.test(o.label)), JSON.stringify(d.options));
    r.do({ type: 'ChooseEffect', actorId: 'warlock', decisionId: d.id, option: far.key });
    assert.deepEqual(ts(r).map(c => c.cells[0]), ['11,6'], 'the seat\'s pick went');
  });
  it('a 6: the seat is asked where the new one stands (squares nearest an enemy first); it stands where picked', () => {
    const r = board(false);
    r.die(6, 6);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: ts(r)[0].id });
    const d = choice(r)!;
    assert.match(d.reason, /rolled 6 — where does the new one stand/);
    assert.ok(d.options.length > 1 && d.options.length <= 8);
    assert.match(d.options[0].label, /beside orc/);
    const pick = d.options[d.options.length - 1];
    const sq = /Square (\d+),(\d+)/.exec(pick.label)!;
    r.do({ type: 'ChooseEffect', actorId: 'warlock', decisionId: d.id, option: pick.key });
    assert.equal(ts(r).length, 3);
    assert.ok(ts(r).some(c => c.cells[0] === `${sq[1]},${sq[2]}`), 'the new tentacle stands in the picked square');
  });
  it('automatic reactions (the brain, an auto seat): the engine\'s pick at once — the last one removed', () => {
    const r = board(true);
    r.die(6, 1);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: ts(r)[0].id });
    assert.equal(choice(r), undefined);
    assert.equal(ts(r).length, 1);
  });
});

describe('O-CONJ-D — the hero bot attacks through a tentacle and expends keybearers', () => {
  it('the warlock bot (orc out of its own reach, beside a tentacle) makes the secondary power through the tentacle', () => {
    const t = card('Tentacles of Cryonax', { level: 5 }).def;
    const sec = card('Tentacles of Cryonax Secondary Power', { level: 5, bonus: 8 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('warlock', { level: 5, pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 40, powers: [t, sec, mba(5)], className: 'warlock', controller: 'brain', role: 'striker' }),
        monster('orc', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
    r.do({ type: 'UsePower', actorId: 'warlock', powerId: t.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)], options: { placements: [cell(4, 8)] } });
    r.endTurn();
    r.untilTurn('warlock');
    // Keep the bot on its standard action: the tentacles sustained (d6 = 3), the move spent.
    r.die(6, 3);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: r.state.conjurations.find(c => c.cells[0] === '11,6')!.id });
    r.at('warlock').actions.move = 0;
    const step = nextCommand(r.state, 'warlock', mulberry32(3), { playbook: heroPlaybookFor(r.at('warlock')) });
    assert.ok(step && step.command.type === 'Attack' && step.command.powerId === sec.id, step?.rationale);
    assert.equal((step!.command as { options?: { fromConjurationId?: string } }).options?.fromConjurationId, r.state.conjurations.find(c => c.cells[0] === '11,6')!.id);
    assert.match(step!.rationale, /through Tentacles of Cryonax/);
    r.d20(18).die(6, 3, 3, 3);
    r.do(step!.command);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'grabbed'), 'the tentacle holds the orc');
  });
  it('the invoker bot, bloodied beside a keybearer: expends one for the healing surge (the benefit named, no window)', () => {
    const keys = card('Call Forth the Seven Keys', { level: 26 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('invoker', { level: 26, pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 100, surges: 5, surgeValue: 25, powers: [keys, mba(5)], className: 'invoker', controller: 'brain', role: 'controller' }),
        monster('orc', { pos: { x: 20, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
    const squares = [cell(9, 6), cell(10, 6), cell(11, 6), cell(9, 8), cell(10, 8), cell(11, 8), cell(12, 8)];
    r.do({ type: 'UsePower', actorId: 'invoker', powerId: keys.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    r.endTurn();
    r.untilTurn('invoker');
    r.at('invoker').hp = 30;
    const step = nextCommand(r.state, 'invoker', mulberry32(3), { playbook: heroPlaybookFor(r.at('invoker')) });
    assert.ok(step && step.command.type === 'ExpendConjuration', step?.rationale);
    assert.match(step!.rationale, /healing surge/);
    r.do(step!.command);
    assert.equal(r.state.pendingDecisions.some(d => d.kind === 'chooseEffect'), false, 'no window for the bot');
    assert.ok(r.at('invoker').hp > 30, `the surge was spent: ${r.at('invoker').hp}`);
    assert.equal(r.state.conjurations.filter(c => c.label.startsWith('Call Forth the Seven Keys')).length, 6);
  });
  it('a named benefit already taken is refused', () => {
    const keys = card('Call Forth the Seven Keys', { level: 26 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('invoker', { level: 26, pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [keys, mba(5)], className: 'invoker' }),
        monster('orc', { pos: { x: 20, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    const squares = [cell(9, 6), cell(10, 6), cell(11, 6), cell(9, 8), cell(10, 8), cell(11, 8), cell(12, 8)];
    r.do({ type: 'UsePower', actorId: 'invoker', powerId: keys.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    const kb = () => r.state.conjurations.filter(c => c.label.startsWith('Call Forth the Seven Keys'));
    r.do({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: kb()[0].id, benefit: 1 });
    assert.ok(r.at('invoker').conditions.some(c => c.kind === 'resist'), 'benefit 1 (resist 15) taken');
    const again = r.check({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: kb()[0].id, benefit: 1 });
    assert.equal(again.legal, false);
    assert.match(again.reasons.join(' '), /taken/);
  });
});

// ── Item 5: Static Mote's one target, the prism's Perception, flanking with a dream form ──

describe('O-CONJ-D — Static Mote Attack, Augment 1: the seat picks the one target', () => {
  function board(auto: boolean): Runner {
    const mote = card('Static Mote').def;
    const sma = card('Static Mote Attack', { bonus: 10 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('psion', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [mote, sma, mba(5)], className: 'psion', resources: { pp: 4 } } as never),
        monster('orc1', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: 1, maxHp: 80, powers: [slam] }),
        monster('orc2', { pos: { x: 10, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.at('psion').usage.pools = { pp: 4 };
    r.state.options.autoPlayerReactions = auto;
    r.do({ type: 'UsePower', actorId: 'psion', powerId: mote.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)] });
    for (const o of ['orc1', 'orc2']) r.at(o).speed = 0;
    r.endTurn();
    while (r.turn() !== 'psion') r.endTurn();
    return r;
  }
  type Choice = { id: string; kind: string; options: Array<{ key: string; label: string }> };
  const pending = (r: Runner, kind: string) => r.state.pendingDecisions.find(x => x.kind === kind) as unknown as Choice | undefined;
  it('both orcs hit: the seat is asked which one is pulled (after both swings); it picks orc2, which alone moves toward the mote', () => {
    const r = board(false);
    const aug = pending(r, 'chooseEffect');
    if (aug) {
      r.d20(18, 18);
      r.do({ type: 'ChooseEffect', actorId: 'psion', decisionId: aug.id, option: aug.options.find(o => /augment 1/.test(o.label))!.key });
    }
    assert.equal(evs(r.log, 'ForcedMoved').length, 0, 'nobody pulled before the pick');
    const pick = pending(r, 'chooseEffect')!;
    assert.deepEqual(pick.options.map(o => o.label), ['Pull orc1 1 square', 'Pull orc2 1 square']);
    r.do({ type: 'ChooseEffect', actorId: 'psion', decisionId: pick.id, option: pick.options[1].key });
    for (let g = 0; g < 3; g++) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as unknown as { id: string; candidates: Array<{ x: number; y: number }> } | undefined;
      if (!d) break;
      const best = [...d.candidates].sort((a, b) => Math.max(Math.abs(a.x - 11), Math.abs(a.y - 6)) - Math.max(Math.abs(b.x - 11), Math.abs(b.y - 6)))[0];
      r.do({ type: 'ChooseForcedMoveDestination', actorId: 'psion', decisionId: d.id, cell: best } as never);
    }
    const moved = evs(r.log, 'ForcedMoved').map(m => m.targetId);
    assert.deepEqual(moved, ['orc2']);
    assert.ok(Math.max(Math.abs(r.at('orc2').pos.x - 11), Math.abs(r.at('orc2').pos.y - 6)) < 2, 'nearer the mote');
    assert.deepEqual(r.at('orc1').pos, { x: 13, y: 6, elev: 0 });
  });
  it('automatic reactions: no window — the first enemy hit is pulled, as before', () => {
    const r = board(true);
    assert.equal(pending(r, 'chooseEffect'), undefined);
    assert.equal(evs(r.log, 'ForcedMoved').length <= 1, true);
  });
});

describe('O-CONJ-D — Intellect Prism: +3 Perception while adjacent', () => {
  function board(prismAt: { x: number; y: number }): Runner {
    const ip = card('Intellect Prism', { level: 6 }).def;
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('psion', { level: 6, pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 20, abilities: AB, perception: 5, powers: [ip, mba(5)], className: 'psion' } as never),
        monster('orc', { pos: { x: 14, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: ip.id, targetIds: [], origin: cell(prismAt.x, prismAt.y), cells: [cell(prismAt.x, prismAt.y)] });
    // The orc is hidden from the psion (a Stealth of 30): something to search for.
    const orc = r.at('orc');
    orc.status.hidden = true;
    orc.conditions.push({ id: 'hid-1', kind: 'hidden', duration: { kind: 'permanent' }, sourceId: 'orc', data: { vsId: 'psion', stealth: 30 } } as never);
    return r;
  }
  it('compile: the bonus is the prism\'s (`perceptionAdjacent` 3), no note', () => {
    const { def, notes } = card('Intellect Prism', { level: 6 });
    assert.equal(conjureOf(def).perceptionAdjacent, 3);
    assert.deepEqual(notes, []);
  });
  it('a Search beside the prism rolls Perception 5 + 3; with the prism 3 squares off, 5', () => {
    const near = board({ x: 5, y: 5 });
    near.d20(10);
    const a = ev(near.do({ type: 'Search', actorId: 'psion' }), 'RollMade');
    assert.equal(a.breakdown.find(t => t.label === 'Perception')?.value, 8);
    const far = board({ x: 7, y: 5 });
    far.d20(10);
    const b = ev(far.do({ type: 'Search', actorId: 'psion' }), 'RollMade');
    assert.equal(b.breakdown.find(t => t.label === 'Perception')?.value, 5);
  });
});

describe('O-CONJ-D — the brain flanks with a dream form', () => {
  it('the fighter bot steps opposite the psion\'s dream form to flank the orc', () => {
    const dream = card('Manifest Dream Form').def;
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('psion', { level: 11, pos: { x: 3, y: 9, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [dream, mba(5)], className: 'psion' }),
        pc('fighter', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 15, controller: 'brain', role: 'striker', powers: [mba(6, '1d8+4')] }),
        monster('orc', { pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
    r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Manifest Dream Form'].id, targetIds: [], origin: cell(9, 5), cells: [cell(9, 5)] });
    r.untilTurn('fighter');
    const step = nextCommand(r.state, 'fighter', mulberry32(3), { playbook: heroPlaybookFor(r.at('fighter')) });
    assert.ok(step, 'a command');
    assert.match(step!.rationale, /flanking/, step!.rationale);
    const path = step!.command.type === 'Move' ? step!.command.path : null;
    const end = path ? path[path.length - 1] : r.at('fighter').pos;
    assert.deepEqual({ x: end.x, y: end.y }, { x: 11, y: 5 }, 'the square opposite the dream form');
  });
});

// ── Item 6: Shaped Consciousness — "You can see … as if you were in your fragment's space" ──

describe('O-CONJ-D — the psion sees from the fragment for targeting and "an enemy you can see"', () => {
  /** A fog column (blocks sight, not effect) at x=6, y 4..8 between the psion (3,6) and the orc (10,6). */
  function board(withFragment: boolean): Runner {
    const shaped = card('Shaped Consciousness').def;
    const bolt = power({ name: 'Psychic Bolt', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' }, attack: { vs: 'will', bonus: 6, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: ['psychic'] } }] });
    const glance = power({ name: 'Seen Glance', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy', visible: true }, attack: { vs: 'will', bonus: 6, kind: 'ranged', implement: true }, hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['psychic'] } }] });
    const r = runner(encounter({
      battlefield: arena(16, 14),
      combatants: [
        pc('psion', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [shaped, bolt, glance, mba(5)], className: 'psion' }),
        monster('orc', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
    r.state.zones.push({ id: 'zfog', label: 'Fog', ownerId: 'orc', cells: [4, 5, 6, 7, 8].map(y => `6,${y}`), effects: { blocksSight: true },
      duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true } as never);
    if (withFragment) r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Shaped Consciousness'].id, targetIds: [], origin: cell(7, 10), cells: [cell(7, 10)] });
    return r;
  }
  const boltId = (r: Runner) => r.at('psion').powers.find(p => p.def.name === 'Psychic Bolt')!.def.id;
  const glanceId = (r: Runner) => r.at('psion').powers.find(p => p.def.name === 'Seen Glance')!.def.id;
  it('without the fragment the orc behind the fog cannot be targeted (no line of sight)', () => {
    const r = board(false);
    const leg = r.check({ type: 'Attack', actorId: 'psion', powerId: boltId(r), targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' '), /no line of sight to orc/);
  });
  it('with the fragment (7,10) seeing the orc, the bolt (made from the psion\'s own square) has no total concealment', () => {
    const r = board(true);
    const leg = r.check({ type: 'Attack', actorId: 'psion', powerId: boltId(r), targetIds: ['orc'] });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.equal(leg.preview?.perTarget?.[0]?.concealment, 'none');
  });
  it('"any enemy you can see": refused without the fragment, legal with it', () => {
    assert.equal(board(false).check({ type: 'Attack', actorId: 'psion', powerId: glanceId(board(false)), targetIds: ['orc'] }).legal, false);
    const r = board(true);
    assert.equal(r.check({ type: 'Attack', actorId: 'psion', powerId: glanceId(r), targetIds: ['orc'] }).legal, true);
  });
  it('the sight predicate the triggers and the opportunity attack read: false from the psion alone, true with the fragment', () => {
    const plain = board(false);
    const t0 = buildTerrain(plain.state.battlefield, plain.state.zones);
    assert.equal(seesCreatureFromAnyEye(plain.state, t0, plain.at('psion'), plain.at('orc')), false);
    const r = board(true);
    const t1 = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(seesCreatureFromAnyEye(r.state, t1, r.at('psion'), r.at('orc')), true);
  });
  it('a trigger on "an enemy you can see" (seesSubject) answers through the fragment', () => {
    // "Immediate Reaction — Trigger: An enemy you can see hits an ally" — the orc behind the fog hits the fighter.
    const ward = power({ name: 'Watchful Ward', kind: 'utility', action: 'immediateReaction', usage: { kind: 'atWill' }, area: { kind: 'personal' } as never, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'heal', tempHp: 5, who: 'self' }],
      trigger: { when: 'allyHit', who: 'ally', filter: { seesSubject: true }, actionCost: 'immediateReaction', label: 'Watchful Ward', auto: true, then: { effects: [{ kind: 'heal', tempHp: 5, who: 'self' }] } } as never });
    for (const frag of [false, true]) {
      const shaped = card('Shaped Consciousness').def;
      const r = runner(encounter({
        battlefield: arena(16, 14),
        combatants: [
          pc('psion', { pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [shaped, ward, mba(5)], className: 'psion' }),
          pc('fighter', { pos: { x: 11, y: 6, elev: 0 }, initiativeBonus: 15 }),
          monster('orc', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [slam] }),
        ],
      }));
      r.start();
      r.state.zones.push({ id: 'zfog', label: 'Fog', ownerId: 'orc', cells: [4, 5, 6, 7, 8].map(y => `6,${y}`), effects: { blocksSight: true },
        duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true } as never);
      if (frag) r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Shaped Consciousness'].id, targetIds: [], origin: cell(7, 10), cells: [cell(7, 10)] });
      r.untilTurn('orc');
      r.d20(18);
      r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['fighter'] });
      const answered = (r.at('psion').tempHp ?? 0) > 0;
      assert.equal(answered, frag, frag ? 'the fragment sees the orc: the ward answers' : 'the psion alone cannot see the orc');
    }
  });
});

// ── Item 2: monsters attacking conjurations, end to end ───────────────────

describe('O-CONJ-D — the spirit companion end to end: the brain attacks it, it disappears, the shaman takes 5 + half level', () => {
  it('the orc (no hero in reach) picks AttackConjuration on the spirit; a blow of 11+ ends it and costs the level-2 shaman 6', () => {
    const spirit = card('Call Spirit Companion', { level: 2 }).def;
    const maul = monsterAttack('Maul', 9, 'ac', '2d8+6', { basic: 'melee' });
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('shaman', { level: 2, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 30, powers: [spirit, mba(5)], className: 'shaman', defenses: { ac: 15, fort: 13, ref: 13, will: 15 } }),
        monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [maul] }),
      ],
    }));
    r.start();
    for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
    r.do({ type: 'UsePower', actorId: 'shaman', powerId: spirit.id, targetIds: [], origin: cell(8, 5), cells: [cell(8, 5)] });
    const sp = r.state.conjurations.find(c => c.companion === 'spirit')!;
    assert.equal(sp.attackable?.threshold, 11, '10 + one-half of level 2');
    r.untilTurn('orc');
    const step = nextCommand(r.state, 'orc', mulberry32(5));
    assert.ok(step && step.command.type === 'AttackConjuration', step?.rationale);
    r.d20(15).die(8, 4, 3);
    const out = r.do(step!.command);
    const dmg = ev(out, 'ConjurationDamaged');
    assert.equal(dmg.amount, 13);
    assert.equal(dmg.destroyed, true);
    assert.equal(r.state.conjurations.some(c => c.companion === 'spirit'), false);
    assert.equal(r.at('shaman').maxHp - r.at('shaman').hp, 6, 'the shaman takes 5 + one-half its level');
  });
});
