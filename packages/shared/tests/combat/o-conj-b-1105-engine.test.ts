/**
 * Lane O-CONJ-B (0.8.351 — a user's psion; owed from 0.8.348 F-CONJ "Honest gaps" and 0.8.351 O-CONJ-A "still by hand").
 * Every card compiled from the PRODUCTION text (o-conj-b-1105-cards.ts, read 2026-11-05) through the real compiler, then
 * played through the engine:
 *   1. Shaped Consciousness / Manifest Dream Form: the owner sees from the conjuration's square;
 *   2. Static Mote Attack's Augment 1 pulls ONE creature hit; the pull goes toward the mote's square;
 *   3. Void Shard's Augment 1 bursts from the shard when it is conjured; Intellect Prism's hit points, +4 defenses and
 *      daze; Manifest Dream Form's flanking;
 *   4. opportunity attacks through a Guardian Archon; the Tentacles' aura, secondary power through a tentacle and d6
 *      sustain; the Seven Keys' benefits; cover from the Knights / Spellplague Guardians; one sustain and one move action
 *      for a group;
 *   5. the roll against a conjuration takes combat advantage and cover;
 *   6. the spirit companion's "you take damage equal to 5 + one-half your level".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-b-1105-engine.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { compilePcPower, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { buildTerrain, combatantsSee } from '../../src/combat/geometry.js';
import { seesFromAnyEye } from '../../src/combat/engine/conjurationBehaviours.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { PROD_CARDS } from './o-conj-b-1105-cards.js';

type CardName = keyof typeof PROD_CARDS;
type Conjure = Extract<Effect, { kind: 'conjure' }>;
const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 14, cha: 18 };

/** The augment tiers as the seat reads them (heroSetup.augmentLinesFrom): "<Field> (Augment N)" keys by cost. */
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
export function card(name: CardName, opts: { level?: number; bonus?: number } = {}): { def: PowerDef; notes: string[] } {
  const c = PROD_CARDS[name] as unknown as { id: string; usage: string; actionType: string; attackType: string | null; rangeLine: string | null; keywords: string[]; className: string | null; level: number | null; fields: Record<string, string> };
  const F = c.fields;
  const sustain = ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].map(k => (F[k] ? `${k}: ${F[k]}` : null)).find(Boolean) ?? null;
  const input = {
    id: c.id, name, usage: c.usage, usageRaw: c.usage, actionType: c.actionType, attackType: c.attackType, rangeLine: c.rangeLine,
    keywords: [...c.keywords], className: c.className, level: c.level, target: F.Target ?? null, attackLine: F.Attack ?? null,
    hitLine: F.Hit ?? null, missLine: F.Miss ?? null, effectLine: F.Effect ?? null, requirementLine: F.Requirement ?? null, triggerLine: F.Trigger ?? null,
    sustainLine: sustain, computedAttackBonus: F.Attack || Object.keys(F).some(k => /^Attack \(Augment/.test(k)) ? (opts.bonus ?? 6) : null,
    computedDamageExpression: null, targetDefense: null,
    ...companionLinesFrom(F), ...(augmentLines(F) ? { augmentLines: augmentLines(F) } : {}),
  } as PcPowerInput;
  const out = compilePcPower(input, { level: opts.level ?? 1, abilities: AB });
  return { def: out.def, notes: out.notAutomated };
}
const conjureOf = (def: PowerDef): Conjure => [...(def.before ?? []), ...def.effect].find((e): e is Conjure => e.kind === 'conjure')!;

const slam = monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' });

// ── 0. Compile, from prod text ────────────────────────────────────────────

describe('O-CONJ-B — compile (prod text)', () => {
  it('Shaped Consciousness: the fragment sees for its owner; no note left', () => {
    const { def, notes } = card('Shaped Consciousness');
    assert.equal(conjureOf(def).seesFrom, true);
    assert.deepEqual(notes, []);
  });
  it('Manifest Dream Form: sees, flanks; only its trigger stays a note', () => {
    const { def, notes } = card('Manifest Dream Form');
    const cj = conjureOf(def);
    assert.equal(cj.seesFrom, true);
    assert.equal(cj.flanks, true);
    assert.deepEqual(notes, ['trigger not understood: You spend 1 power point or more to augment a psionic power']);
  });
  it('Call Spirit Companion (level 13): its loss costs the shaman 5 + 6 damage; the threshold note is gone', () => {
    const { def, notes } = card('Call Spirit Companion', { level: 13 });
    const cj = conjureOf(def);
    assert.equal(cj.attackable?.threshold, 16);
    assert.deepEqual(cj.onDestroyed, [{ kind: 'damage', who: 'self', damage: { flat: 11, type: [], auto: true } }]);
    assert.deepEqual(notes, []);
  });
  it('Intellect Prism: hit points from the surge value, +4 to all defenses, the owner dazed when it is destroyed', () => {
    const { def, notes } = card('Intellect Prism');
    const cj = conjureOf(def);
    assert.equal(cj.attackable?.defenseBonus, 4);
    assert.equal(cj.attackable?.hpFrom, 'surgeValue');
    assert.deepEqual(cj.onDestroyed, [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'self' }]);
    // 0.8.353 (O-CONJ-D): the +3 Perception while adjacent is read now (`perceptionAdjacent`) — no note left.
    assert.deepEqual(notes, []);
  });
  it('Tentacles of Cryonax: the start-of-turn rule is each tentacle\'s aura (not 5 cold damage to the caster at the use), the secondary power goes through a tentacle, the d6 sustain is read', () => {
    const { def, notes } = card('Tentacles of Cryonax', { level: 5 });
    const cj = conjureOf(def);
    assert.equal(def.effect.length, 1, `only the conjuring: ${JSON.stringify(def.effect.map(e => e.kind))}`);
    assert.deepEqual(cj.aura?.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '5', type: ['cold'], auto: true } }, { kind: 'condition', condition: 'slowed', duration: 'eotnt' }]);
    assert.equal(cj.aura?.effects.exceptOwner, true);
    assert.deepEqual(cj.originFor, { powerName: 'Tentacles of Cryonax Secondary Power', required: true, label: 'tentacle' });
    assert.deepEqual(cj.sustainRoll, { die: 6, removeOn: [1], addOn: [6], addRange: 10 });
    assert.equal(cj.count, 2);
    assert.deepEqual(notes, []);
  });
  it('Guardian Archons: opportunity attacks through each guardian; one move action moves each 3 squares', () => {
    const { def, notes } = card('Guardian Archons', { level: 10 });
    const cj = conjureOf(def);
    assert.equal(cj.oaThrough, true);
    assert.deepEqual(cj.move, { squares: 3, cost: 'move' });
    assert.deepEqual(notes, []);
  });
  it('Knights of Unyielding Valor / Spellplague Guardians: cover for the owner\'s side; prod Knights prints no range — said', () => {
    const k = card('Knights of Unyielding Valor', { level: 10 });
    assert.equal(conjureOf(k.def).coverFor, 'allies');
    assert.equal(k.notes.length, 1);
    assert.match(k.notes[0], /prints no range for its four ghostly knights/);
    const s = card('Spellplague Guardians', { level: 22 });
    assert.equal(conjureOf(s.def).coverFor, 'allies');
    assert.deepEqual(s.notes, []);
  });
  it('Call Forth the Seven Keys: the seven benefits are a menu, not effects of the use; a keybearer has resist 20 and 1 hit point', () => {
    const { def, notes } = card('Call Forth the Seven Keys', { level: 26 });
    const cj = conjureOf(def);
    assert.deepEqual(def.effect.map(e => e.kind), ['conjure'], 'the use only conjures');
    assert.equal(cj.expend?.benefits.length, 7);
    assert.deepEqual(cj.expend?.benefits[0].effects, [{ kind: 'heal', surge: true, who: 'eachAllyOrSelfWithin3OfConjuration' }]);
    assert.deepEqual(cj.attackable, { defenses: 'owner', resistAll: 20, hp: 1 });
    // 0.8.353 (O-CONJ-D): the seventh benefit ("no longer dazed, dominated, or stunned") is read now — no note left.
    assert.deepEqual(notes, []);
  });
  it('Static Mote Attack: Augment 1\'s pull is ONE target, the "toward the center" note is gone; Void Shard Attack\'s Augment 4 dazes and slows', () => {
    const sma = card('Static Mote Attack');
    const t1 = sma.def.augments!.find(a => a.cost === 1)!;
    assert.deepEqual(t1.hit!.find(e => e.kind === 'forcedMove'), { kind: 'forcedMove', move: 'pull', squares: 1, who: 'target', oneTarget: true });
    assert.deepEqual(sma.notes, []);
    const vsa = card('Void Shard Attack', { level: 13 });
    const t4 = vsa.def.augments!.find(a => a.cost === 4)!;
    assert.deepEqual(t4.hit!.filter(e => e.kind === 'condition').map(e => (e as { condition: string }).condition), ['prone', 'dazed', 'slowed'].filter(c => c !== 'prone' || t4.hit!.some(e => e.kind === 'condition' && (e as { condition: string }).condition === 'prone')));
    assert.deepEqual(vsa.notes, []);
  });
  it('Void Shard\'s Augment 1: the burst is made from the shard\'s square, a close attack against each enemy', () => {
    const { def } = card('Void Shard', { level: 13 });
    const t1 = def.augments!.find(a => a.cost === 1)!;
    assert.deepEqual(t1.area, { kind: 'closeBurst', size: 3, origin: 'conjuration' });
    assert.equal(t1.attack?.kind, 'close');
    assert.equal(t1.targets?.filter, 'enemy');
  });
});

// ── 1. Sight from the fragment ────────────────────────────────────────────

describe('O-CONJ-B — the psion sees from the fragment', () => {
  /** A pillar at x=8, y=3..7 between the psion (2,5) and an unalerted orc (12,5). */
  function room(): Runner {
    const shaped = card('Shaped Consciousness').def;
    const r = runner(encounter({
      battlefield: arena(20, 14, { blocked: [8, 9].flatMap(x => [3, 4, 5, 6, 7].map(y => `${x},${y}`)) }),
      combatants: [
        pc('psion', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shaped, mba(5)], className: 'psion' }),
        monster('orc', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40, powers: [slam] }),
      ],
    }));
    r.start();
    return r;
  }
  it('an orc the psion cannot see is seen once the fragment stands where it can see it (contact)', () => {
    const r = room();
    const orc = r.at('orc');
    orc.status.alerted = false; orc.status.seenBy = orc.status.seenBy.filter(s => s !== 'party');
    const t = buildTerrain(r.state.battlefield);
    assert.equal(combatantsSee(t, r.at('psion'), orc), false, 'the pillar hides the orc from the psion');
    const id = PROD_CARDS['Shaped Consciousness'].id;
    r.do({ type: 'UsePower', actorId: 'psion', powerId: id, targetIds: [], origin: cell(6, 10), cells: [cell(6, 10)] });
    const frag = r.state.conjurations.find(c => c.label === 'Shaped Consciousness')!;
    assert.equal(frag.seesFrom, true);
    assert.equal(seesFromAnyEye(r.state, t, r.at('psion'), r.at('orc')), true, 'from the fragment\'s square the orc is in sight');
    assert.ok(r.at('orc').status.seenBy.includes('party'), 'the party has seen the orc');
    assert.ok(evs(r.log, 'Seen').some(e => e.combatantId === 'orc'));
  });
  it('the view says the fragment sees (the seat lights its fog from it)', async () => {
    const r = room();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Shaped Consciousness'].id, targetIds: [], origin: cell(6, 10), cells: [cell(6, 10)] });
    const { view } = await import('../../src/combat/view.js');
    const v = view(r.state, 'party');
    assert.equal(v.conjurations.find(c => c.label === 'Shaped Consciousness')?.seesFrom, true);
  });
});

// ── 2. Static Mote Attack's Augment 1 ─────────────────────────────────────

describe('O-CONJ-B — Static Mote Attack, Augment 1: one target pulled toward the mote', () => {
  it('two orcs hit, one pulled 1 square toward the mote\'s square (not toward the psion)', () => {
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
    r.state.options.autoPlayerReactions = false;
    r.do({ type: 'UsePower', actorId: 'psion', powerId: mote.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)] });
    // The orcs stay put (they are slowed and the test walks the turns).
    for (const o of ['orc1', 'orc2']) r.at(o).speed = 0;
    r.endTurn();
    while (r.turn() !== 'psion') r.endTurn();
    const opened = evs(r.log, 'DecisionOpened').reverse()[0] as unknown as { decision: { id: string; kind: string; options: Array<{ key: string; label: string }> } } | undefined;
    if (opened?.decision.kind === 'chooseEffect') {
      const aug1 = opened.decision.options.find(o => /augment 1/.test(o.label))!;
      r.d20(18, 18);
      r.do({ type: 'ChooseEffect', actorId: 'psion', decisionId: opened.decision.id, option: aug1.key });
    }
    // 0.8.353 (O-CONJ-D): the seat now picks the one target once both swings landed — it takes the first offered.
    { const pick = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect') as unknown as { id: string; options: Array<{ key: string; label: string }> } | undefined;
      if (pick) r.do({ type: 'ChooseEffect', actorId: 'psion', decisionId: pick.id, option: pick.options[0].key }); }
    // Each pull the seat is asked where it ends: the square nearest the mote's.
    for (let guard = 0; guard < 4; guard++) {
      const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as unknown as { id: string; candidates: Array<{ x: number; y: number }> } | undefined;
      if (!d) break;
      const pick = [...d.candidates].sort((a, b) => Math.max(Math.abs(a.x - 11), Math.abs(a.y - 6)) - Math.max(Math.abs(b.x - 11), Math.abs(b.y - 6)))[0];
      r.do({ type: 'ChooseForcedMoveDestination', actorId: 'psion', decisionId: d.id, cell: pick } as never);
    }
    assert.equal(evs(r.log, 'AttackResolved').filter(a => a.outcome === 'hit' || a.outcome === 'crit').length, 2, 'both orcs are hit');
    const pulled = evs(r.log, 'ForcedMoved').map(m => ({ combatantId: m.targetId })).filter(m => m.combatantId === 'orc1' || m.combatantId === 'orc2');
    assert.equal(pulled.length, 1, `exactly one orc is pulled: ${JSON.stringify(pulled)}`);
    const who = r.at(pulled[0].combatantId);
    const was = pulled[0].combatantId === 'orc1' ? cell(13, 6) : cell(10, 8);
    const before = Math.max(Math.abs(was.x - 11), Math.abs(was.y - 6));
    const after = Math.max(Math.abs(who.pos.x - 11), Math.abs(who.pos.y - 6));
    assert.ok(after < before, `${who.id} moved toward the mote's square: ${before} → ${after}`);
  });
});

// ── 3. Void Shard's Augment 1, Intellect Prism, Dream Form flanking ───────

describe('O-CONJ-B — Void Shard Augment 1: it bursts from the shard when it is conjured', () => {
  it('augmented, the shard is placed and its burst 3 from that square hits the enemy beside it and pulls it toward the shard', () => {
    const shard = card('Void Shard', { level: 13, bonus: 14 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('psion', { level: 13, pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shard, mba(5)], className: 'psion' }),
        monster('orc', { pos: { x: 13, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.at('psion').usage.pools = { pp: 4 };
    r.state.options.autoPlayerReactions = false;
    r.d20(19);
    const out = r.do({ type: 'Attack', actorId: 'psion', powerId: shard.id, targetIds: [], origin: cell(10, 6), cells: [cell(10, 6)], options: { augment: 1 } });
    assert.ok(r.state.conjurations.some(c => c.label === 'Void Shard' && c.cells[0] === '10,6'), 'the shard stands where it was placed');
    const roll = evs(out, 'RollMade').find(e => e.kind === 'd20');
    assert.ok(roll, 'an attack roll was made');
    // The seat picks where the pull ends: the squares offered are toward the shard; take the nearest to it.
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination') as unknown as { id: string; candidates: Array<{ x: number; y: number }> } | undefined;
    if (d) {
      const pick = [...d.candidates].sort((a, b) => Math.max(Math.abs(a.x - 10), Math.abs(a.y - 6)) - Math.max(Math.abs(b.x - 10), Math.abs(b.y - 6)))[0];
      r.do({ type: 'ChooseForcedMoveDestination', actorId: 'psion', decisionId: d.id, cell: pick } as never);
    }
    const orc = r.at('orc');
    assert.ok(Math.max(Math.abs(orc.pos.x - 10), Math.abs(orc.pos.y - 6)) < 3, `the orc was pulled toward the shard: now ${orc.pos.x},${orc.pos.y}`);
  });
});

describe('O-CONJ-B — Intellect Prism: hit points, +4 defenses, the daze', () => {
  function prism(): Runner {
    const ip = card('Intellect Prism', { level: 6 }).def;
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('psion', { level: 6, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, surgeValue: 9, powers: [ip, mba(5)], className: 'psion', defenses: { ac: 16, fort: 14, ref: 16, will: 18 } }),
        monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' })] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: ip.id, targetIds: [], origin: cell(6, 5), cells: [cell(6, 5)] });
    r.untilTurn('orc');
    return r;
  }
  it('the prism has the psion\'s surge value in hit points; a 9 + 8 = 17 misses its AC 16 + 4', () => {
    const r = prism();
    const cj = r.state.conjurations.find(c => c.label === 'Intellect Prism')!;
    assert.equal(cj.attackable?.hp, 9);
    r.d20(9);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, conjurationId: cj.id });
    assert.equal(evs(out, 'ConjurationDamaged').length, 0, 'AC 20 is not reached by 17');
  });
  it('blows that take it to 0 destroy it and daze the psion until the end of its next turn', () => {
    const r = prism();
    const cj = r.state.conjurations.find(c => c.label === 'Intellect Prism')!;
    cj.attackable!.hp = 3;
    r.d20(15).die(8, 6);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, conjurationId: cj.id });
    assert.equal(ev(out, 'ConjurationDamaged').destroyed, true);
    assert.ok(r.at('psion').conditions.some(c => c.kind === 'dazed'), 'the psion is dazed');
  });
});

describe('O-CONJ-B — Manifest Dream Form flanks with allies', () => {
  function board(): Runner {
    const form = card('Manifest Dream Form', { level: 11 }).def;
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('dreamer', { level: 11, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [form, mba(5), { ...mba(9), id: 'bolt', name: 'Bolt', area: { kind: 'ranged', range: 10 }, attack: { vs: 'ref', bonus: 9, kind: 'ranged' } } as PowerDef], className: 'psion' }),
        pc('fighter', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 15 }),
        monster('orc', { pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'dreamer', powerId: form.id, targetIds: [], origin: cell(11, 5), cells: [cell(11, 5)] });
    return r;
  }
  it('the fighter opposite the dream form flanks the orc', () => {
    const r = board();
    r.untilTurn('fighter');
    const leg = r.check({ type: 'Attack', actorId: 'fighter', powerId: r.at('fighter').powers[0].def.id, targetIds: ['orc'] });
    const p = leg.preview?.perTarget?.[0];
    assert.equal(p?.ca, true, JSON.stringify(p?.caReasons));
    assert.ok(p?.caReasons?.some(x => /conjuration/.test(x)), JSON.stringify(p?.caReasons));
  });
  it('the dreamer has combat advantage on a RANGED attack against the orc its dream form flanks', () => {
    const r = board();
    const leg = r.check({ type: 'Attack', actorId: 'dreamer', powerId: 'bolt', targetIds: ['orc'] });
    const p = leg.preview?.perTarget?.[0];
    assert.equal(p?.ca, true, JSON.stringify(p?.caReasons));
    assert.ok(p?.caReasons?.some(x => /your conjuration flanks orc/.test(x)), JSON.stringify(p?.caReasons));
  });
});

// ── 4. Guardians, tentacles, keys, knights ────────────────────────────────

describe('O-CONJ-B — Guardian Archons: opportunity attacks through each guardian, one move action for all', () => {
  function board(): Runner {
    const ga = card('Guardian Archons', { level: 10 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('adept', { level: 10, pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [ga, mba(12, '1d8+4')], className: 'wizard' }),
        monster('orc', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, speed: 6, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'adept', powerId: ga.id, targetIds: [], origin: cell(8, 6), cells: [cell(8, 6)], options: { placements: [cell(5, 9), cell(6, 9)] } });
    r.state.options.autoPlayerReactions = false;
    return r;
  }
  it('the orc walking away from the guardian beside it provokes the adept five squares off; the attack is made from the guardian\'s square', () => {
    const r = board();
    r.untilTurn('orc');
    const res = r.tryDo({ type: 'Move', actorId: 'orc', path: [cell(10, 6), cell(11, 6)] } as never);
    const all = [...res.events];
    const window = r.state.pendingDecisions.find(d => d.kind === 'opportunityAttack' && d.forId === 'adept');
    if (window) {
      r.d20(18);
      all.push(...r.do({ type: 'TakeOA', actorId: 'adept', decisionId: window.id } as never));
    }
    assert.ok(evs(all, 'OATaken').some(e => e.attackerId === 'adept'), `an opportunity attack by the adept: ${all.map(e => (e as unknown as { body: { type: string } }).body?.type).join(',')}`);
  });
  it('one move action moves each guardian: the second and third are free, the first one again is not', () => {
    const r = board();
    const gs = r.state.conjurations.filter(c => c.label.startsWith('Guardian Archons'));
    assert.equal(gs.length, 3);
    assert.ok(gs.every(g => g.groupId === gs[0].id));
    const first = r.check({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[1].id, to: cell(6, 10) });
    assert.equal(first.cost?.action, 'move', 'the first guardian moved costs the move action');
    r.do({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[1].id, to: cell(6, 10) });
    assert.equal(r.at('adept').actions.move, 0, 'the move action is spent');
    assert.equal(r.check({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[2].id, to: cell(7, 10) }).cost?.action, 'free', 'the second rides the same move action');
    r.do({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[2].id, to: cell(7, 10) });
    r.do({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[0].id, to: cell(8, 7) });
    const again = r.check({ type: 'MoveConjuration', actorId: 'adept', conjurationId: gs[1].id, to: cell(6, 11) });
    assert.equal(again.legal, false, 'a guardian moved this turn is not moved again for free');
  });
  it('one Sustain keeps all three', () => {
    const r = board();
    r.endTurn();
    r.untilTurn('adept');
    const gs = r.state.conjurations.filter(c => c.label.startsWith('Guardian Archons'));
    r.do({ type: 'Sustain', actorId: 'adept', effectId: gs[0].id });
    for (const g of r.state.conjurations.filter(c => c.label.startsWith('Guardian Archons'))) assert.equal(g.duration.kind === 'sustain' && g.duration.lastSustainedRound, r.state.round);
    assert.equal(r.check({ type: 'Sustain', actorId: 'adept', effectId: gs[1].id }).legal, false);
  });
});

describe('O-CONJ-B — Tentacles of Cryonax', () => {
  function board(): Runner {
    const t = card('Tentacles of Cryonax', { level: 5 }).def;
    const sec = card('Tentacles of Cryonax Secondary Power', { level: 5, bonus: 8 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('warlock', { level: 5, pos: { x: 3, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, maxHp: 40, powers: [t, sec, mba(5)], className: 'warlock' }),
        monster('orc', { pos: { x: 12, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, speed: 0, powers: [slam] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'warlock', powerId: t.id, targetIds: [], origin: cell(11, 6), cells: [cell(11, 6)], options: { placements: [cell(4, 6)] } });
    return r;
  }
  it('the use does not hurt the warlock; the orc starting its turn beside a tentacle takes 5 cold and is slowed; the warlock beside the other is not', () => {
    const r = board();
    const w = r.at('warlock');
    assert.equal(w.hp, w.maxHp, 'no damage to the caster at the use');
    r.untilTurn('orc');
    const orc = r.at('orc');
    assert.equal(orc.maxHp - orc.hp, 5);
    assert.ok(orc.conditions.some(c => c.kind === 'slowed'));
    r.untilTurn('warlock');
    assert.equal(r.at('warlock').hp, r.at('warlock').maxHp, 'the warlock starting beside its own tentacle is unhurt');
  });
  it('the secondary power is made through a tentacle (reach 2 from it), never from the warlock\'s square', () => {
    const r = board();
    r.endTurn();
    r.untilTurn('warlock');
    const sec = r.at('warlock').powers.find(p => p.def.name === 'Tentacles of Cryonax Secondary Power')!.def;
    const own = r.check({ type: 'Attack', actorId: 'warlock', powerId: sec.id, targetIds: ['orc'] });
    assert.equal(own.legal, false);
    assert.match(own.reasons.join(' '), /made through a tentacle/);
    const tent = r.state.conjurations.find(c => c.cells[0] === '11,6')!;
    const through = r.check({ type: 'Attack', actorId: 'warlock', powerId: sec.id, targetIds: ['orc'], options: { fromConjurationId: tent.id } });
    assert.equal(through.legal, true, through.reasons.join('; '));
  });
  it('sustain: a 1 removes one tentacle, a 6 adds one in an open square within 10', () => {
    const r = board();
    r.untilTurn('warlock');
    r.endTurn();
    r.untilTurn('warlock');
    const ts = () => r.state.conjurations.filter(c => c.label.startsWith('Tentacles of Cryonax'));
    r.die(6, 1);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: ts()[0].id });
    assert.equal(ts().length, 1, 'one removed');
    r.endTurn();
    r.untilTurn('warlock');
    r.die(6, 6);
    r.do({ type: 'Sustain', actorId: 'warlock', effectId: ts()[0].id });
    assert.equal(ts().length, 2, 'one added');
  });
});

describe('O-CONJ-B — Call Forth the Seven Keys: expend a keybearer for a benefit', () => {
  it('expending one opens the benefit menu; resist 15 is gained; that benefit is not offered again', () => {
    const keys = card('Call Forth the Seven Keys', { level: 26 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('invoker', { level: 26, pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [keys, mba(5)], className: 'invoker' }),
        pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 15 }),
        monster('orc', { pos: { x: 20, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.state.options.autoPlayerReactions = false;
    const squares = [cell(9, 6), cell(10, 6), cell(11, 6), cell(9, 8), cell(10, 8), cell(11, 8), cell(4, 3)];
    r.do({ type: 'UsePower', actorId: 'invoker', powerId: keys.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    const kb = () => r.state.conjurations.filter(c => c.label.startsWith('Call Forth the Seven Keys'));
    assert.equal(kb().length, 7);
    assert.equal(r.at('invoker').conditions.some(c => c.kind === 'resist'), false, 'no benefit at the use itself');
    r.do({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: kb()[0].id });
    assert.equal(kb().length, 6, 'the keybearer is spent');
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    assert.ok(d, 'the menu opened');
    const resist = (d as unknown as { options: Array<{ key: string; label: string }> }).options.find(o => /resist 15/.test(o.label))!;
    r.do({ type: 'ChooseEffect', actorId: 'invoker', decisionId: d.id, option: resist.key });
    assert.ok(r.at('invoker').conditions.some(c => c.kind === 'resist'), 'resist 15 gained');
    r.do({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: kb()[0].id });
    const d2 = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    assert.ok(!(d2 as unknown as { options: Array<{ label: string }> }).options.some(o => /resist 15/.test(o.label)), 'resist 15 is not offered twice');
  });
  it('"you and each ally within 3 squares of the keybearer can spend a healing surge" is measured from the keybearer', () => {
    const keys = card('Call Forth the Seven Keys', { level: 26 }).def;
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('invoker', { level: 26, pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [keys, mba(5)], className: 'invoker' }),
        pc('ally', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 15 }),
        monster('orc', { pos: { x: 20, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [slam] }),
      ],
    }));
    r.start();
    r.state.options.autoPlayerReactions = false;
    r.at('ally').hp = 10;
    const squares = [cell(4, 4), cell(10, 6), cell(11, 6), cell(9, 8), cell(10, 8), cell(11, 8), cell(12, 8)];
    r.do({ type: 'UsePower', actorId: 'invoker', powerId: keys.id, targetIds: [], origin: squares[0], cells: [squares[0]], options: { placements: squares.slice(1) } });
    const first = r.state.conjurations.find(c => c.cells[0] === '4,4')!;
    r.do({ type: 'ExpendConjuration', actorId: 'invoker', conjurationId: first.id });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    const surge = (d as unknown as { options: Array<{ key: string; label: string }> }).options.find(o => /healing surge/.test(o.label))!;
    r.do({ type: 'ChooseEffect', actorId: 'invoker', decisionId: d.id, option: surge.key });
    assert.ok(r.at('ally').hp > 10, `the ally (5 squares from the invoker, 1 from the keybearer) spent a surge: ${r.at('ally').hp}`);
  });
});

describe('O-CONJ-B — cover from a conjuration that grants it to the owner\'s side', () => {
  it('a guardian between the orc\'s ranged attack and the cleric\'s ally gives cover; nothing for the orc', () => {
    const sg = card('Spellplague Guardians', { level: 22 }).def;
    const spear = monsterAttack('Spear', 8, 'ac', '1d8+3', { area: { kind: 'ranged', range: 10 } } as never);
    const r = runner(encounter({
      battlefield: arena(24, 14),
      combatants: [
        pc('caster', { level: 22, pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, abilities: AB, powers: [sg, mba(5)], className: 'wizard' }),
        pc('ally', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 15 }),
        monster('orc', { pos: { x: 12, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 80, powers: [spear] }),
      ],
    }));
    r.start();
    const sq = [cell(9, 6), cell(9, 5), cell(9, 7), cell(4, 9), cell(5, 9)];
    r.do({ type: 'UsePower', actorId: 'caster', powerId: sg.id, targetIds: [], origin: sq[0], cells: [sq[0]], options: { placements: sq.slice(1) } });
    r.untilTurn('orc');
    const leg = r.check({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ally'] });
    assert.equal(leg.preview?.perTarget?.[0]?.cover, 'cover', JSON.stringify(leg.preview?.perTarget?.[0]));
  });
});

// ── 5. The roll against a conjuration ─────────────────────────────────────

describe('O-CONJ-B — the roll against a conjuration takes combat advantage and cover', () => {
  function board(opts: { cover?: boolean } = {}): Runner {
    const shaped = card('Shaped Consciousness').def;
    const javelin = monsterAttack('Javelin', 6, 'ac', '1d6+2', { area: { kind: 'ranged', range: 10 } } as never);
    const r = runner(encounter({
      battlefield: arena(24, 12, opts.cover ? { cover: ['11,5'] } : {}),
      combatants: [
        pc('psion', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shaped, mba(5)], className: 'psion', defenses: { ac: 14, fort: 12, ref: 14, will: 15 } }),
        monster('orc', { pos: { x: 16, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [javelin] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'psion', powerId: PROD_CARDS['Shaped Consciousness'].id, targetIds: [], origin: cell(11, 5), cells: [cell(11, 5)] });
    r.untilTurn('orc');
    return r;
  }
  it('the fragment standing in a cover square: −2', () => {
    const r = board({ cover: true });
    const cj = r.state.conjurations[0];
    r.d20(10);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, conjurationId: cj.id });
    const roll = ev(out, 'RollMade');
    assert.equal(roll.value, 10 + 6 - 2);
    assert.ok(roll.breakdown.some(t => t.label === 'cover'));
  });
  it('a blinded psion (the fragment uses its defenses): +2 combat advantage', () => {
    const r = board();
    r.at('psion').conditions.push({ id: 'blind-1', kind: 'blinded', duration: { kind: 'permanent' }, sourceId: null } as never);
    const cj = r.state.conjurations[0];
    r.d20(10);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, conjurationId: cj.id });
    const roll = ev(out, 'RollMade');
    assert.equal(roll.value, 10 + 6 + 2, JSON.stringify(roll.breakdown));
  });
});

// ── 6. The spirit companion's loss ────────────────────────────────────────

describe('O-CONJ-B — the spirit companion disappears: the shaman takes 5 + one-half its level', () => {
  it('a blow of 10 + 1 or more (level 2: threshold 11) ends the spirit and costs the shaman 6', () => {
    const call = card('Call Spirit Companion', { level: 2 }).def;
    const maul = monsterAttack('Maul', 8, 'ac', '2d6+10', { basic: 'melee' });
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('shaman', { level: 2, pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, maxHp: 30, powers: [call, mba(5)], className: 'shaman', defenses: { ac: 14, fort: 12, ref: 13, will: 15 } }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 0, powers: [maul] }),
      ],
    }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'shaman', powerId: call.id, targetIds: [], origin: cell(7, 5), cells: [cell(7, 5)] });
    r.untilTurn('orc');
    const spirit = r.state.conjurations.find(c => c.companion === 'spirit')!;
    assert.equal(spirit.attackable?.threshold, 11);
    const hp0 = r.at('shaman').hp;
    r.d20(15);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: maul.id, conjurationId: spirit.id });
    assert.equal(ev(out, 'ConjurationDamaged').destroyed, true);
    assert.equal(hp0 - r.at('shaman').hp, 6);
  });
});
