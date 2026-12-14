/**
 * 0.8.353 — lane T-ALLYSHIFT (Nov 5, veteran L1 delve run: a party of four run from one
 * seat — Ardentia the ardent, Battlebrain the battlemind, a psion and a monk). The standing rule of this release: a move or
 * shift a power grants a creature other than its user is OFFERED to the seat that runs that creature (lit squares, "stay
 * put" among them) and never auto-placed; the engine's own square is for the autopilot, brain-run creatures and moments
 * that cannot pause — and that square is a sensible one, not the first square in row-major order.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-06 from https://heroic4e.com/api/entries/<id>)
 *   Ardent Alacrity (ID_FMP_POWER_10272, Ardent Feature): Encounter, No Action, Close burst 5, Target "Each ally in burst",
 *     Trigger "You are bloodied by an attack", Effect "Each target can use a free action either to shift 1 square or to
 *     move half his or her speed."  (fWUPGgSDiIzQrlbQuXwg)
 *   Blurred Step (ID_FMP_POWER_10439, Battlemind Feature): At-Will, Free Action, Personal, Trigger "An adjacent enemy marked
 *     by you shifts", Effect "You shift 1 square.", Special "You can use this power only once per turn."  (xN7tLYiMkn63JwAEpy3P)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-allyshift-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { AbilityKey, Decision, Effect } from '../../src/combat/types.js';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, power, rba, runner } from './harness.js';

const ARDENT: Record<AbilityKey, number> = { str: 10, con: 14, dex: 10, int: 10, wis: 12, cha: 18 };

function card(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.id ?? over.name, name: over.name, usage: over.usage ?? 'At-Will', usageRaw: null, actionType: over.actionType ?? 'Standard Action',
    attackType: over.attackType ?? null, rangeLine: over.rangeLine ?? null, keywords: over.keywords ?? ['Psionic'], className: over.className ?? 'Ardent', level: 1,
    target: over.target ?? null, attackLine: null, hitLine: null, missLine: null, effectLine: over.effectLine ?? null,
    triggerLine: over.triggerLine ?? null, specialLine: over.specialLine ?? null, requirementLine: null, sustainLine: null,
    secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
    computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: over.type ?? 'Feature',
  } as PcPowerInput;
}

const ALACRITY_EFFECT = 'Each target can use a free action either to shift 1 square or to move half his or her speed.';
const ALACRITY = () => compilePcPower(card({
  id: 'ID_FMP_POWER_10272', name: 'Ardent Alacrity', usage: 'Encounter', actionType: 'No Action', attackType: 'Close', rangeLine: 'Close burst 5',
  target: 'Each ally in burst', triggerLine: 'You are bloodied by an attack', effectLine: ALACRITY_EFFECT,
}), { level: 1, abilities: ARDENT, weaponDieExpr: '1d8' });

const at = (r: ReturnType<typeof runner>, id: string) => ({ x: r.at(id).pos.x, y: r.at(id).pos.y });
const has = (cells: Array<{ x: number; y: number }>, c: { x: number; y: number }) => cells.some(x => x.x === c.x && x.y === c.y);
type ChooseEffectD = Extract<Decision, { kind: 'chooseEffect' }>;
type MoveD = Extract<Decision, { kind: 'moveDestination' }>;
const branchWindow = (r: ReturnType<typeof runner>) => r.state.pendingDecisions.find((d): d is ChooseEffectD => d.kind === 'chooseEffect');
const moveWindow = (r: ReturnType<typeof runner>) => r.state.pendingDecisions.find((d): d is MoveD => d.kind === 'moveDestination');

/**
 * The ardent at (5,5) with three allies in the burst; an orc beside her and beside the battlemind. The orc acts first and
 * bloodies her (31 hp, 1d8+20 damage), which offers Ardent Alacrity.
 */
function party(opts: { auto?: boolean; brainPsion?: boolean; secondOrc?: boolean } = {}) {
  const { def } = ALACRITY();
  return runner(encounter({ options: { autoPlayerReactions: !!opts.auto }, combatants: [
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 50, maxHp: 200, powers: [monsterAttack('Axe', 30, 'ac', '1d8+20', { basic: 'melee' })] }),
    pc('ardentia', { className: 'ardent', role: 'leader', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: ARDENT, powers: [def, mba(5)] }),
    pc('psi', { className: 'psion', role: 'controller', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6,
      powers: [rba(5, '1d8+2', { name: 'Mind Thrust', id: 'mt' })], ...(opts.brainPsion ? { controller: 'brain' } : {}) }),
    pc('bb', { className: 'battlemind', pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 10, speed: 5 }),
    pc('monk', { className: 'monk', role: 'striker', pos: { x: 5, y: 8, elev: 0 }, initiativeBonus: 5, speed: 6 }),
    ...(opts.secondOrc ? [monster('orc2', { pos: { x: 8, y: 7, elev: 0 }, initiativeBonus: 1 })] : []),
  ] }));
}

function bloodyArdentia(r: ReturnType<typeof runner>) {
  r.start();
  r.d20(15).die(8, 4);
  r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['ardentia'] });
  assert.ok(r.at('ardentia').hp <= 15, 'bloodied');
  const offer = r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'ardentia');
  assert.ok(offer, 'Ardent Alacrity is offered when she is bloodied');
  return offer!;
}

describe('T-ALLYSHIFT — compile: Ardent Alacrity is ONE choice per target, never both (fWUPGgSDiIzQrlbQuXwg)', () => {
  it('the Effect line reads as the target\'s choice: shift 1 / move half speed / stay put', () => {
    const read = parseEffectText(ALACRITY_EFFECT);
    assert.equal(read.notAutomated.length, 0);
    assert.equal(read.effects.length, 1, 'it read as a shift AND a walk before (two siblings)');
    const c = read.effects[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(c.kind, 'choose');
    assert.equal(c.decider, 'target', 'each ally picks at its own seat');
    assert.deepEqual(c.options!.map(o => o.label), ['Shift 1 square', 'Move half your speed (a move: it can provoke)', 'Stay put']);
    assert.deepEqual(c.options![0].then, [{ kind: 'shift', squares: 1, optional: true, who: 'target' }]);
    assert.deepEqual(c.options![1].then, [{ kind: 'move', squares: 'halfSpeed', optional: true, who: 'target' }]);
    assert.deepEqual(c.options![2].then, []);
  });
  it('the card keeps its trigger and its target line', () => {
    const { def } = ALACRITY();
    assert.equal(def.targets.count, 'each');
    assert.equal(def.trigger?.when, 'bloodied');
    assert.equal(def.effect.length, 1);
    assert.equal(def.effect[0].kind, 'choose');
  });
});

describe('T-ALLYSHIFT — Ardent Alacrity at the table: each ally is asked in turn (one seat runs the party)', () => {
  it('one window per ally with both choices; a shift lands where the seat said; a declined ally stays; a walk is aimed too', () => {
    const r = party();
    const offer = bloodyArdentia(r);
    const before = { psi: at(r, 'psi'), bb: at(r, 'bb'), monk: at(r, 'monk') };
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    assert.equal(evs(r.log, 'Shifted').length, 0, 'nobody is moved before the seat answers');
    const asked: string[] = [];
    // Ally 1: the psion shifts to the square the seat picks.
    let w = branchWindow(r)!;
    assert.ok(w, 'the first ally is asked');
    assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 1, 'one ally at a time');
    assert.deepEqual(w.options.map(o => o.label), ['Shift 1 square', 'Move half your speed (a move: it can provoke)', 'Stay put']);
    asked.push(w.forId);
    const first = w.forId as 'psi' | 'bb' | 'monk';
    r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: '0' });
    let m = moveWindow(r)!;
    assert.ok(m, 'then the square pick');
    assert.equal(m.forId, first);
    assert.equal(m.mode, 'shift');
    assert.equal(m.squares, 1);
    assert.ok(has(m.candidates, before[first]), 'staying put is a lit square');
    const target1 = { x: before[first].x, y: before[first].y - 1 };
    assert.ok(has(m.candidates, target1));
    r.do({ type: 'ChooseMoveDestination', actorId: m.forId, decisionId: m.id, cell: target1 });
    assert.deepEqual(at(r, first), target1, 'the shift lands where the seat said');
    // Ally 2: declines.
    w = branchWindow(r)!;
    assert.ok(w, 'the second ally is asked after the first has moved');
    asked.push(w.forId);
    const second = w.forId as 'psi' | 'bb' | 'monk';
    r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: '2' });
    assert.deepEqual(at(r, second), before[second], 'a declined ally stays');
    // Ally 3: walks half its speed, aimed by the seat.
    w = branchWindow(r)!;
    assert.ok(w, 'the third ally is asked');
    asked.push(w.forId);
    const third = w.forId as 'psi' | 'bb' | 'monk';
    r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: '1' });
    m = moveWindow(r)!;
    assert.ok(m, 'the walk is aimed too');
    assert.equal(m.forId, third);
    assert.equal(m.squares, Math.floor(r.at(third).speed / 2));
    const far = m.candidates.find(c => Math.max(Math.abs(c.x - before[third].x), Math.abs(c.y - before[third].y)) === 2)!;
    r.do({ type: 'ChooseMoveDestination', actorId: m.forId, decisionId: m.id, cell: far });
    assert.deepEqual(at(r, third), { x: far.x, y: far.y });
    assert.deepEqual([...asked].sort(), ['bb', 'monk', 'psi']);
    assert.equal(r.state.pendingDecisions.length, 0, 'nothing left open');
    assert.equal(evs(r.log, 'Shifted').length, 1, 'one shift, not a shift and a walk per ally');
  });
});

/** Answer the per-ally windows in whatever order they come, by plan: [branch key, square or null]. */
function answerAll(r: ReturnType<typeof runner>, plan: Record<string, [string, { x: number; y: number } | null]>): string[] {
  const order: string[] = [];
  for (let i = 0; i < 12; i++) {
    const w = branchWindow(r);
    const m = moveWindow(r);
    if (w) {
      order.push(w.forId);
      const [key] = plan[w.forId];
      r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: key });
    } else if (m) {
      const [, cell] = plan[m.forId];
      r.do({ type: 'ChooseMoveDestination', actorId: m.forId, decisionId: m.id, cell: cell! });
    } else break;
  }
  return order;
}

const ORC = () => monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 50, maxHp: 200, powers: [monsterAttack('Axe', 30, 'ac', '1d8+20', { basic: 'melee' })] });
const ARDENTIA = () => pc('ardentia', { className: 'ardent', role: 'leader', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, abilities: ARDENT, powers: [ALACRITY().def, mba(5)] });
const MIND_THRUST = () => rba(5, '1d8+2', { name: 'Mind Thrust', id: 'mt' });

describe('T-ALLYSHIFT — Ardent Alacrity: what each choice does', () => {
  it('the windows name the ally whose free action it is (one seat runs the party)', () => {
    const r = party();
    const offer = bloodyArdentia(r);
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    const w = branchWindow(r)!;
    assert.equal(w.reason, `Ardent Alacrity — ${r.at(w.forId).name}`);
    r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: '0' });
    const m = moveWindow(r)!;
    assert.equal(m.reason, `Ardent Alacrity — ${r.at(m.moverId).name}`);
  });

  it('a walk of half speed provokes like a move; a shift does not', () => {
    // A second orc beside the battlemind (7,6): it is not the creature whose turn it is, so it may make the opportunity attack.
    const r = party({ secondOrc: true });
    const offer = bloodyArdentia(r);
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    // The battlemind (7,6) stands beside the orc (6,5) and walks two squares away; the psion shifts; the monk stays.
    answerAll(r, { bb: ['1', { x: 9, y: 6 }], psi: ['0', { x: 3, y: 4 }], monk: ['2', null] });
    const provoked = evs(r.log, 'OAProvoked');
    assert.equal(provoked.filter(p => p.moverId === 'bb').length, 1, 'the walk out of the orc\'s reach provokes');
    assert.equal(provoked.filter(p => p.moverId === 'psi').length, 0);
    assert.deepEqual(at(r, 'psi'), { x: 3, y: 4 });
    assert.deepEqual(at(r, 'monk'), { x: 5, y: 8 });
  });

  it('a brain-run ally is not asked; the engine takes the shift branch for it, and with no enemy beside it and no attack to set up, it stays put', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      ORC(), ARDENTIA(),
      pc('monk', { className: 'monk', role: 'striker', pos: { x: 6, y: 8, elev: 0 }, initiativeBonus: 5, speed: 6, controller: 'brain' }),
    ] }));
    const offer = bloodyArdentia(r);
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    assert.equal(r.state.pendingDecisions.length, 0, 'nobody asked: the monk is brain-run');
    // Before: the away-from-enemies square — one row farther from the orc (ties in row-major order).
    assert.deepEqual(at(r, 'monk'), { x: 6, y: 8 });
    assert.ok(evs(r.log, 'Note').some(n => /^monk stays put/.test(n.text)));
    assert.equal(evs(r.log, 'Moved').filter(m => m.combatantId === 'monk').length, 0, 'no walk either — the walk is the other branch');
  });

  it('a brain-run ranged ally that is not beside an enemy stays put (never a worse square than where it stands)', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      ORC(), ARDENTIA(),
      pc('psi', { className: 'psion', role: 'controller', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, controller: 'brain', powers: [MIND_THRUST()] }),
    ] }));
    const offer = bloodyArdentia(r);
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    assert.deepEqual(at(r, 'psi'), { x: 2, y: 5 });
    assert.ok(evs(r.log, 'Note').some(n => /^psi stays put/.test(n.text)), 'the log says it stayed');
  });

  it('a brain-run ranged ally beside an enemy shifts away from it (a shift does not provoke)', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      ORC(), ARDENTIA(),
      pc('psi', { className: 'psion', role: 'controller', pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, controller: 'brain', powers: [MIND_THRUST()] }),
    ] }));
    const offer = bloodyArdentia(r);
    r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
    const p = at(r, 'psi');
    assert.equal(Math.max(Math.abs(p.x - 6), Math.abs(p.y - 5)), 2, 'no longer beside the orc');
    assert.equal(evs(r.log, 'OAProvoked').filter(x => x.moverId === 'psi').length, 0);
  });

  it('the engine\'s squares are deterministic: the same board twice lands the same', () => {
    const run = () => {
      const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
        ORC(), ARDENTIA(),
        pc('monk', { pos: { x: 6, y: 8, elev: 0 }, initiativeBonus: 5, controller: 'brain' }),
        pc('ftr', { pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 4, controller: 'brain' }),
      ] }));
      const offer = bloodyArdentia(r);
      r.do({ type: 'Interrupt', actorId: 'ardentia', decisionId: offer.id, powerId: 'ID_FMP_POWER_10272' });
      return [at(r, 'monk'), at(r, 'ftr')];
    };
    assert.deepEqual(run(), run());
  });
});

describe('T-ALLYSHIFT — Blurred Step: the battlemind\'s free shift after its mark shifts (xN7tLYiMkn63JwAEpy3P; 0.8.354 FNoUBLfWSS3xl4K5JSCw)', () => {
  // The trigger as featureOverrides.ts builds it since 0.8.354: the FINISHED shift (`moved`), offered to the seat. In
  // 0.8.353 it answered inside the enemy's shift (`markedEnemyShifts`, auto): a moment that could not ask the seat, with the
  // square the enemy was leaving still taken — the engine picked the square, and where the only square beside the enemy's
  // new one was the one it left (a passage one square wide: a user's run V6WxFSus, #767) it "left Battlebrain where it
  // stands".
  const BLURRED = { when: 'moved' as const, who: 'enemy' as const, filter: { moveMode: ['shift' as const], adjacent: true, onlyIfMarkedByMe: true, oncePerTurn: true },
    then: { effects: [{ kind: 'shift' as const, squares: 1, who: 'self' as const }] }, actionCost: 'free' as const, label: 'Blurred Step — shift 1', feature: 'blurredStep' };
  const board = (controller = 'host', auto = false) => runner(encounter({ options: { autoPlayerReactions: auto }, combatants: [
    monster('ana', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 50 }),
    pc('bb', { className: 'battlemind', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, triggers: [BLURRED], controller }),
    pc('ardentia', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 5 }),
  ] }));
  type Offer = { id: string; kind: string; forId: string; options: Array<{ label: string; powerId: string }> };
  type MoveWindow = { id: string; kind: string; moverId: string; mode: string; squares: number; candidates: Array<{ x: number; y: number }> };
  const offer = (r: ReturnType<typeof board>) => r.state.pendingDecisions.find(d => d.kind === 'reaction' && d.forId === 'bb') as unknown as Offer | undefined;
  const moveWindow = (r: ReturnType<typeof board>) => r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as unknown as MoveWindow | undefined;

  it('a seat is ASKED once the enemy\'s shift is done, and picks its own square', () => {
    const r = board();
    r.start();
    r.state.combatants.ana.marks.markedBy = 'bb';
    const events = r.do({ type: 'Move', actorId: 'ana', path: [{ x: 5, y: 7 }], mode: 'shift' });
    assert.deepEqual(at(r, 'ana'), { x: 5, y: 7 }, 'the shift finished first');
    assert.deepEqual(at(r, 'bb'), { x: 5, y: 5 }, 'nobody moved the battlemind for its seat');
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Blurred Step — shift 1').length, 0, 'offered, not fired');
    const d = offer(r)!;
    assert.ok(d, 'a reaction window is open for the battlemind');
    assert.deepEqual(d.options.map(o => o.label), ['Blurred Step — shift 1']);
    r.do({ type: 'Interrupt', actorId: 'bb', decisionId: d.id, powerId: d.options[0].powerId } as never);
    const w = moveWindow(r)!;
    assert.ok(w, 'and then the square is the seat\'s to pick');
    assert.equal(w.moverId, 'bb');
    assert.equal(w.mode, 'shift');
    assert.equal(w.squares, 1);
    r.do({ type: 'ChooseMoveDestination', actorId: 'bb', decisionId: w.id, cell: { x: 5, y: 6 } } as never);
    assert.deepEqual(at(r, 'bb'), { x: 5, y: 6 });
    assert.equal(evs(r.log, 'NotAutomated').filter(n => n.combatantId === 'bb').length, 0, 'nothing for the by-hand panel: the square was the seat\'s');
  });

  it('declining it leaves the battlemind where it stands', () => {
    const r = board();
    r.start();
    r.state.combatants.ana.marks.markedBy = 'bb';
    r.do({ type: 'Move', actorId: 'ana', path: [{ x: 5, y: 7 }], mode: 'shift' });
    const d = offer(r)!;
    r.do({ type: 'DeclineReaction', actorId: 'bb', decisionId: d.id } as never);
    assert.deepEqual(at(r, 'bb'), { x: 5, y: 5 });
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('the square the enemy LEFT is free for it: a passage one square wide (a user\'s run)', () => {
    // Battlebrain (16,26), the bandit shifts (17,26)→(18,26); rows 25 and 27 are rock. The only square beside the bandit's
    // new one is the one it just left.
    const walls = [14, 15, 16, 17, 18, 19].flatMap(x => [`${x},25`, `${x},27`]);
    const r = runner(encounter({ battlefield: arena(24, 32, { blocked: walls }), options: { autoPlayerReactions: false }, combatants: [
      monster('bandit', { pos: { x: 17, y: 26, elev: 0 }, initiativeBonus: 50 }),
      pc('bb', { className: 'battlemind', pos: { x: 16, y: 26, elev: 0 }, initiativeBonus: 10, triggers: [BLURRED] }),
    ] }));
    r.start();
    r.state.combatants.bandit.marks.markedBy = 'bb';
    r.do({ type: 'Move', actorId: 'bandit', path: [{ x: 18, y: 26 }], mode: 'shift' });
    const d = offer(r)!;
    assert.ok(d, 'Blurred Step is offered (in 0.8.353 the engine "left Battlebrain where it stands")');
    r.do({ type: 'Interrupt', actorId: 'bb', decisionId: d.id, powerId: d.options[0].powerId } as never);
    // (With one legal square the engine takes it without a window; with more, the seat picks.)
    const w = moveWindow(r);
    if (w) {
      assert.ok(w.candidates.some(c => c.x === 17 && c.y === 26), 'the square the bandit left is among the squares');
      r.do({ type: 'ChooseMoveDestination', actorId: 'bb', decisionId: w.id, cell: { x: 17, y: 26 } } as never);
    }
    assert.deepEqual(at(r, 'bb'), { x: 17, y: 26 }, 'the battlemind follows into the square the bandit left');
  });

  it('with nobody to ask (a brain-run battlemind, or reactions on automatic) the engine follows the mark, with no by-hand line', () => {
    for (const [controller, auto] of [['brain', false], ['host', true]] as const) {
      const r = board(controller, auto);
      r.start();
      r.state.combatants.ana.marks.markedBy = 'bb';
      const events = r.do({ type: 'Move', actorId: 'ana', path: [{ x: 5, y: 7 }], mode: 'shift' });
      assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Blurred Step — shift 1').length, 1, `${controller}/${auto}: taken`);
      const p = at(r, 'bb');
      assert.notDeepEqual(p, { x: 5, y: 5 }, 'it moved');
      assert.ok(Math.max(Math.abs(p.x - 5), Math.abs(p.y - 7)) <= 1, `beside the square the enemy shifted into (at ${p.x},${p.y})`);
      assert.equal(evs(events, 'NotAutomated').filter(n => n.combatantId === 'bb').length, 0);
    }
  });

  it('an enemy that was not adjacent when it began to shift, or is not marked by the battlemind, sets nothing off', () => {
    const far = board();
    far.start();
    far.state.combatants.ana.marks.markedBy = 'bb';
    far.state.combatants.ana.pos = { x: 8, y: 8, elev: 0 };
    far.do({ type: 'Move', actorId: 'ana', path: [{ x: 7, y: 7 }], mode: 'shift' });
    assert.equal(offer(far), undefined, 'two squares away at the start: not "an adjacent enemy"');
    const unmarked = board();
    unmarked.start();
    unmarked.do({ type: 'Move', actorId: 'ana', path: [{ x: 5, y: 7 }], mode: 'shift' });
    assert.equal(offer(unmarked), undefined);
  });
});

describe('T-ALLYSHIFT — a granted action whose body is a move then an attack (the engine\'s square when nobody is asked)', () => {
  // Surge of Valor (Bard Attack 27, ID_FMP_POWER_5019 / c5145b3d-…), Hit: "2[W] + Charisma modifier damage, and each ally
  // within 10 squares of you can shift 2 squares and make a melee basic attack as a free action."
  const SURGE_HIT = 'each ally within 10 squares of you can shift 2 squares and make a melee basic attack as a free action.';
  const surge = () => power({ id: 'sov', name: 'Surge of Valor', area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true }, hit: parseEffectText(SURGE_HIT).effects as Effect[] });

  it('compiles to a granted free action (the ally\'s own shift, then its swing)', () => {
    const read = parseEffectText(SURGE_HIT);
    assert.equal(read.effects[0].kind, 'grantedAction');
  });

  it('a brain-run ally shifts toward the target it is about to swing at (it used to shift away from it, then could not reach)', () => {
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('bard', { className: 'bard', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [surge(), mba(5)] }),
      pc('ally', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'brain', powers: [rba(5), mba(5)] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, maxHp: 300 }),
    ] }));
    r.start();
    r.d20(15, 15).die(8, 4, 4);
    r.do({ type: 'Attack', actorId: 'bard', powerId: 'sov', targetIds: ['orc'] });
    const p = at(r, 'ally');
    assert.equal(Math.max(Math.abs(p.x - 6), Math.abs(p.y - 5)), 1, `beside the orc (at ${p.x},${p.y})`);
    assert.equal(evs(r.log, 'AttackDeclared').filter(a => a.attackerId === 'ally').length, 1, 'and it swings');
  });
});

describe('T-ALLYSHIFT — the corpus sweep\'s two other misreads of an ally move', () => {
  // Insightful Command (Talaric Strategist Utility 12, ID_FMP_POWER_10318 / 06abcf3c-…): Close burst 5, Target "You and each
  // ally in burst", Effect "Each target can either shift half his or her speed as a free action or gain a +3 bonus to all
  // defenses until the end of your next turn."
  const INSIGHTFUL = 'Each target can either shift half his or her speed as a free action or gain a +3 bonus to all defenses until the end of your next turn.';
  // War Dance (Warlord Attack 19, ID_FMP_POWER_11732 / 0a5896da-…), Effect (first sentence): "Each ally that can see and hear
  // you within 5 squares of you can shift his or her speed as a free action."
  const WAR_DANCE = 'Each ally that can see and hear you within 5 squares of you can shift his or her speed as a free action.';

  it('Insightful Command compiles to the target\'s choice (it read as the defense bonus alone; the shift was dropped with no note)', () => {
    const read = parseEffectText(INSIGHTFUL);
    assert.equal(read.notAutomated.length, 0);
    const c = read.effects[0] as Extract<Effect, { kind: 'choose' }>;
    assert.equal(c.kind, 'choose');
    assert.equal(c.decider, 'target');
    assert.deepEqual(c.options!.map(o => o.label), ['Shift half your speed as a free action', 'gain a +3 bonus to all defenses until the end of your next turn', 'Neither']);
  });

  it('Insightful Command at the table: each target in turn picks the shift (then its square) or the defenses', () => {
    const card = power({ id: 'ic', name: 'Insightful Command', action: 'minor', kind: 'utility', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'each', filter: 'allyOrSelf' },
      effect: parseEffectText(INSIGHTFUL).effects as Effect[] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('strat', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [card, mba(5)] }),
      pc('a', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20 }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 } }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'strat', powerId: 'ic', targetIds: ['strat', 'a'] });
    const seen: string[] = [];
    for (let i = 0; i < 6; i++) {
      const w = branchWindow(r);
      const m = moveWindow(r);
      if (w) {
        assert.equal(r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 1, 'one target at a time');
        seen.push(w.forId);
        r.do({ type: 'ChooseEffect', actorId: w.forId, decisionId: w.id, option: w.forId === 'a' ? '0' : '1' });
      } else if (m) {
        assert.equal(m.forId, 'a');
        assert.equal(m.squares, 2, 'half of speed 5');
        r.do({ type: 'ChooseMoveDestination', actorId: 'a', decisionId: m.id, cell: { x: 8, y: 6 } });
      } else break;
    }
    assert.deepEqual(seen.sort(), ['a', 'strat']);
    assert.deepEqual(at(r, 'a'), { x: 8, y: 6 });
    assert.deepEqual(at(r, 'strat'), { x: 5, y: 5 });
    assert.ok(r.at('strat').conditions.some(c => c.kind === 'defenseBonus'), 'the strategist took the defenses');
  });

  it('War Dance compiles the shift as each ally\'s (it compiled as the WARLORD\'s own shift)', () => {
    const read = parseEffectText(WAR_DANCE);
    // 0.8.353 (T-WARLORD-C): "that can see and hear you" now rides the shift (`pickRules.sight`, hearing not judged).
    assert.deepEqual(read.effects, [{ kind: 'shift', squares: 'speed', optional: true, who: 'eachAllyWithin5', pickRules: { sight: 'seesUser' } }]);
  });

  it('War Dance at the table: every ally within 5 is asked for its square, one after another', () => {
    const card = power({ id: 'wd', name: 'War Dance', action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: parseEffectText(WAR_DANCE).effects as Effect[] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('lord', { className: 'warlord', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [card, mba(5)] }),
      pc('a', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 20 }),
      pc('b', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 } }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'lord', powerId: 'wd', targetIds: [] });
    const asked: string[] = [];
    for (let i = 0; i < 4; i++) {
      const m = moveWindow(r);
      if (!m) break;
      asked.push(m.moverId);
      assert.ok(has(m.candidates, at(r, m.moverId)), 'stay put is lit');
      r.do({ type: 'ChooseMoveDestination', actorId: m.forId, decisionId: m.id, cell: at(r, m.moverId) });
    }
    assert.deepEqual(asked.sort(), ['a', 'b']);
    assert.deepEqual(at(r, 'lord'), { x: 5, y: 5 }, 'the warlord does not move');
  });
});

describe('T-ALLYSHIFT — what did not change (replays of these keep their squares)', () => {
  it('a player\'s own optional shift outside a trigger keeps its rules: its own window', () => {
    const own = power({ id: 'own', name: 'Own Shift', action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'shift', squares: 1, optional: true, who: 'self' }] });
    const r = runner(encounter({ options: { autoPlayerReactions: false }, combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [own, mba(5)] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 } }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'own', targetIds: [] });
    assert.ok(moveWindow(r), 'its own window, as before');
  });

  it('a monster\'s own shift (no printed square) keeps the away-from-enemies square', () => {
    const skirt = power({ id: 'sk', name: 'Skirt', action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'shift', squares: 1, who: 'self' }] });
    const r = runner(encounter({ combatants: [
      monster('gob', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [skirt] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 } }),
    ] }));
    r.start();
    r.do({ type: 'Attack', actorId: 'gob', powerId: 'sk', targetIds: [] });
    // The old rule: farthest from the nearest enemy, ties in row-major order — (4,4).
    assert.deepEqual(at(r, 'gob'), { x: 4, y: 4 });
  });
});
