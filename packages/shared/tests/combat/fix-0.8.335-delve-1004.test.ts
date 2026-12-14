/**
 * 0.8.335 — a user's PoFhzjkWTvezwzo9HnYV (Vultryx 15, a druid): three items from one run.
 *
 * PRINTED TEXT (prod compendium, 2026-10-04)
 *   Pouncing Form (PHB2 feat, paragon): "When you use wild shape to change from your humanoid form to beast form, you can
 *     shift a number of squares equal to your Dexterity modifier."
 *   Hamanu's Terrible Roar (Sorcerer-King's Boon, heroic), Property: "Whenever you hit a target with a power that pushes
 *     the target, you can push the target 1 extra square. Whenever you hit a target with a thunder power, the target is
 *     deafened (save ends)."
 *   Magic Stones (Druid Attack 1), Hit: "1d4 + Wisdom modifier damage, and you can push the target 1 square."
 *   RC p.230 (Dominated): "The dominator chooses a single action for the creature to take on the creature's turn: a
 *     standard, a move, a minor, or a free action." RC p.291 (Run): "Speed + 2 … you grant combat advantage until the start
 *     of your next turn."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.335-delve-1004.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, forcedDistanceModifier } from '../../src/combat/compileFeature.js';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import type { AbilityKey, Command, Decision, Effect, PowerDef, TriggerDef } from '../../src/combat/types.js';
import { arena, encounter, evs, monster, monsterAttack, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

/** Vultryx 15: Dex 22 (+6), Wis 22. */
const AB: Record<AbilityKey, number> = { str: 11, con: 14, dex: 22, int: 9, wis: 22, cha: 12 };
const feat = (name: string, text: string, kind = 'feat') =>
  compileFeature({ id: name.toLowerCase().replace(/\W+/g, '-'), name, kind, text } as never, { level: 15, abilities: AB, className: 'druid' } as never);

const wildShape = (): PowerDef => power({
  id: 'wild', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', beastForm: true, toggle: true } as Effect],
});
const magicStones = (): PowerDef => power({
  id: 'stones', name: 'Magic Stones', keywords: ['implement', 'primal'], area: { kind: 'ranged', range: 10 },
  attack: { vs: 'ref', bonus: 15, kind: 'ranged', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d4+6', type: [] } }, { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
});

// ── 1. Hamanu's Terrible Roar ────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.335 #1 Hamanu\'s Terrible Roar — every push on a hit is one square longer', () => {
  const TEXT = 'Whenever you hit a target with a power that pushes the target, you can push the target 1 extra square.';
  it('the sentence is a forced-distance modifier on pushes, unscoped', () => {
    const m = forcedDistanceModifier(TEXT, "Hamanu's Terrible Roar");
    assert.ok(m, 'read');
    assert.deepEqual([m!.applies, m!.value, m!.forcedMoves, m!.predicate], ['forcedDistance', 1, ['push'], { kind: 'always' }]);
    // A scoped spelling keeps its scope; a pull sentence names pulls.
    assert.deepEqual(forcedDistanceModifier('Whenever you hit a target with a primal power that pushes the target, you can push the target 1 extra square.', 'x')?.predicate, { kind: 'and', all: [{ kind: 'keyword', any: ['primal'] }] });
    assert.deepEqual(forcedDistanceModifier('Whenever you hit a target with a power that pulls the target, you can pull the target 2 extra squares.', 'x')?.forcedMoves, ['pull']);
    // The item compiles through the feature compiler with the line automated.
    const c = feat("Hamanu's Terrible Roar", TEXT, 'item');
    assert.equal(c.modifiers.filter(x => x.applies === 'forcedDistance').length, 1, JSON.stringify(c.lines));
  });

  const field = (withBoon: boolean) => {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'druid', abilities: AB, powers: [magicStones()],
          ...(withBoon ? { modifiers: feat("Hamanu's Terrible Roar", TEXT, 'item').modifiers } : {}) }),
        monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    return r;
  };
  const pushed = (events: EncounterEvent[]) => evs(events, 'ForcedMoved').filter(m => m.targetId === 'wolf').reduce((n, m) => n + m.squares, 0);

  it('Magic Stones pushes the wolf 2 squares with the boon, the printed 1 without it', () => {
    const plain = field(false); plain.d20(15);
    assert.equal(pushed(plain.do({ type: 'Attack', actorId: 'druid', powerId: 'stones', targetIds: ['wolf'] })), 1);
    const boon = field(true); boon.d20(15);
    const events = boon.do({ type: 'Attack', actorId: 'druid', powerId: 'stones', targetIds: ['wolf'] });
    assert.equal(pushed(events), 2, '1 + Hamanu\'s');
    assert.ok(evs(events, 'Note').some(n => /push is 1 square longer \(Hamanu's Terrible Roar\)/.test(n.text)));
  });
});

// ── 2. Pouncing Form ─────────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.335 #2 Pouncing Form — the Wild Shape that ENTERS beast form offers a Dex-modifier shift', () => {
  const TEXT = 'When you use wild shape to change from your humanoid form to beast form, you can shift a number of squares equal to your Dexterity modifier.';
  it('the head is the owner\'s own use of Wild Shape while not yet in beast form; the body an optional Dex shift', () => {
    const head = parseTriggerText('When you use wild shape to change from your humanoid form to beast form', 'you');
    assert.deepEqual([head?.when, head?.who, head?.filter?.powerName, head?.filter?.whileNotInBeastForm], ['usedPower', 'self', ['wild shape'], true]);
    const c = feat('Pouncing Form', TEXT);
    assert.equal(c.triggers.length, 1, JSON.stringify(c.lines));
    const t = c.triggers[0] as TriggerDef & { then: { effects: Effect[] } };
    assert.equal(t.when, 'usedPower');
    assert.deepEqual(t.filter?.powerName, ['wild shape']);
    assert.equal(t.filter?.whileNotInBeastForm, true);
    const shift = t.then.effects.find(e => e.kind === 'shift') as Extract<Effect, { kind: 'shift' }> | undefined;
    assert.ok(shift, JSON.stringify(t.then.effects));
    // The feature compiler substitutes the owner's own modifier at compile time (Dex 22 → 6); the shift is the seat's to
    // decline, and the seat's to aim whatever its reaction setting (`alwaysAsk`, as Wild Shape's own exit shift is).
    assert.equal(shift!.optional, true);
    assert.ok(shift!.ability === 'dex' || shift!.squares === 6, JSON.stringify(shift));
    assert.equal((shift as { alwaysAsk?: boolean }).alwaysAsk, true);
  });

  const druid = (opts: { auto: boolean; inBeastForm?: boolean }) => {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('druid', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 15, className: 'druid', abilities: AB, controller: 'player:u',
          powers: [wildShape()], triggers: feat('Pouncing Form', TEXT).triggers as TriggerDef[] }),
        monster('wolf', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
      ],
      options: { autoPlayerReactions: opts.auto },
    }));
    r.start();
    if (opts.inBeastForm) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', modifiers: [], form: 'form', beastForm: true, toggle: true } as Effect, sourceId: 'druid' });
    return r;
  };
  const inBeast = (r: Runner) => r.at('druid').conditions.some(c => c.kind === 'stance' && c.data?.beastForm === true);

  it('entering beast form: the seat is offered the shift (a window opens), and the druid is in beast form', () => {
    const r = druid({ auto: false });
    assert.equal(inBeast(r), false);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'wild', targetIds: ['druid'] });
    assert.equal(inBeast(r), true, 'the form changed');
    const opened = evs(events, 'DecisionOpened');
    assert.ok(opened.length >= 1 || r.state.pendingDecisions.length >= 1, `a window for the shift: ${JSON.stringify({ opened: opened.map(o => o.decision.kind), pending: r.state.pendingDecisions.map(d => d.kind) })}`);
    // The offer: take it or stay put. Taking it opens the shift's own aim window (6 squares, the seat's pick) — the
    // engine never walks the druid on its own (it had: 4 squares into a corner).
    const offer = r.state.pendingDecisions.find(d => d.kind === 'reaction') as Extract<Decision, { kind: 'reaction' }> | undefined;
    assert.ok(offer, JSON.stringify(r.state.pendingDecisions.map(d => d.kind)));
    assert.deepEqual({ x: r.at('druid').pos.x, y: r.at('druid').pos.y }, { x: 5, y: 5 }, 'nothing moved before the answer');
    assert.equal(offer!.options.length, 1);
    assert.match(offer!.options[0].label, /Pouncing Form/);
    r.do({ type: 'React', actorId: 'druid', decisionId: offer!.id, powerId: offer!.options[0].powerId } as Command);
    const aim = r.state.pendingDecisions.find(d => d.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(aim, `the aim window: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
    assert.deepEqual([aim!.mode, aim!.squares, aim!.moverId], ['shift', 6, 'druid']);
    const far = aim!.candidates.find(c => c.x === 11 && c.y === 5) ?? aim!.candidates.find(c => Math.abs(c.x - 5) === 6 && c.y === 5);
    assert.ok(far, `a square 6 away is offered: ${aim!.candidates.length} candidates`);
    r.do({ type: 'ChooseMoveDestination', actorId: 'druid', decisionId: aim!.id, cell: far } as Command);
    assert.deepEqual({ x: r.at('druid').pos.x, y: r.at('druid').pos.y }, { x: far!.x, y: far!.y });
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('declining the offer: the druid stays where it is, in beast form', () => {
    const r = druid({ auto: false });
    r.do({ type: 'Attack', actorId: 'druid', powerId: 'wild', targetIds: ['druid'] });
    const offer = r.state.pendingDecisions.find(d => d.kind === 'reaction')!;
    r.do({ type: 'DeclineReaction', actorId: 'druid', decisionId: offer.id } as Command);
    assert.deepEqual({ x: r.at('druid').pos.x, y: r.at('druid').pos.y }, { x: 5, y: 5 });
    assert.equal(inBeast(r), true);
    assert.equal(r.state.pendingDecisions.length, 0);
  });

  it('leaving beast form: the feat offers nothing', () => {
    const r = druid({ auto: false, inBeastForm: true });
    assert.equal(inBeast(r), true);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: 'wild', targetIds: ['druid'] });
    assert.equal(inBeast(r), false, 'the form was left');
    assert.equal(evs(events, 'DecisionOpened').length, 0, JSON.stringify(evs(events, 'DecisionOpened').map(o => o.decision.kind)));
    assert.equal(r.state.pendingDecisions.length, 0);
  });
});

// ── 3. A dominated run ───────────────────────────────────────────────────────────────────────────────────────────────
describe('0.8.335 #3 the dominator may make its thrall RUN (speed + 2, grants combat advantage)', () => {
  const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });
  const table = (): Runner => {
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
        monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [slam] }),
        monster('goblin', { pos: { x: 7, y: 8, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' });
    r.endTurn();
    return r;
  };
  const windowOf = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction')!;
  const same = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x === b.x && a.y === b.y;

  it('the window lights the run\'s squares beside the walk\'s: a superset, two squares farther', () => {
    const r = table();
    const w = windowOf(r);
    assert.ok(w, 'the dominator is asked');
    assert.ok(w.runCells && w.runCells.length > w.moveCells.length, `run cells: ${w.runCells?.length} vs walk ${w.moveCells.length}`);
    assert.ok(w.moveCells.every(c => w.runCells!.some(x => same(x, c))), 'every walk square is a run square');
    const speed = r.at('beast').speed;
    assert.ok(w.runCells!.some(c => c.y === 5 && c.x === 6 + speed + 2), `a square speed + 2 away is lit (${6 + speed + 2},5)`);
    assert.ok(!w.moveCells.some(c => c.y === 5 && c.x === 6 + speed + 1), 'and is not a walk square');
  });

  it('a run to a square only the run reaches: the beast is there, running (grants combat advantage), its turn spent', () => {
    const r = table();
    const w = windowOf(r);
    const runOnly = w.runCells!.filter(c => !w.moveCells.some(x => same(x, c)));
    assert.ok(runOnly.length > 0);
    const target = runOnly.find(c => c.y === 5) ?? runOnly[0];
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: target, run: true } as Command);
    const beast = r.at('beast');
    assert.deepEqual({ x: beast.pos.x, y: beast.pos.y }, target, JSON.stringify(evs(events, 'Note').map(n => n.text)));
    assert.ok(beast.conditions.some(c => c.kind === 'running'), 'the run grants combat advantage until its next turn');
    assert.deepEqual([beast.actions.standard, beast.actions.move, beast.actions.minor], [0, 0, 0]);
    assert.ok(evs(events, 'Note').some(n => /run to .* grants combat advantage/.test(n.text)));
  });

  it('a WALK to a square only the run reaches is refused and the window stays open; a walk to a walk square lays no running', () => {
    const r = table();
    const w = windowOf(r);
    const far = w.runCells!.find(c => !w.moveCells.some(x => same(x, c)))!;
    assert.throws(() => r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: far } as Command), /lit squares/);
    assert.ok(windowOf(r), 'still asked');
    // Away from the druid: a walk past it would pause on the druid's own opportunity-attack window.
    const near = w.moveCells.find(c => c.y === 5 && c.x > 6) ?? w.moveCells[0];
    r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: near } as Command);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, near);
    assert.ok(!r.at('beast').conditions.some(c => c.kind === 'running'));
  });
});
