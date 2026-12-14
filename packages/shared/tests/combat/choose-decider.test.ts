/**
 * pass69 (S6) — ONE "who decides" convention for both shapes of `choose`.
 *
 * The effect grammar has two `choose` shapes: the creature pick ("Choose an ally
 * within 5 squares of you. That ally …", S5) and the printed branch pick ("you
 * can either x or y", pass69 GAP-7). They disagreed about which seat was asked:
 * the branch pick went to the OWNER of the acting creature, the creature pick to
 * the acting creature itself. A beast companion is `controller: 'host'`, so its
 * creature-pick window was offered to the BEAST — a creature no seat drives.
 *
 * Both use the owner now: `actor.ownerId` when there is one, else the actor.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/choose-decider.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, power, runner, type PowerDef, type Runner } from './harness.js';

/** A beast companion that acts on its owner's turn, carrying one power. */
function withCompanionPower(p: PowerDef, extraAllies = false): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 14),
    options: { autoPlayerReactions: false },
    combatants: [
      pc('owner', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:alice' }),
      ...(extraAllies ? [
        pc('friend', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, controller: 'player:bob' }),
        pc('friend2', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 4, controller: 'player:bob' }),
      ] : []),
      monster('beast', {
        side: 'party', controller: 'host', ownerId: 'owner',
        companion: { kind: 'beast', acts: 'ownersTurn' } as never,
        pos: { x: 4, y: 4, elev: 0 }, powers: [p],
      }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
    ],
  }));
  r.start();
  return r;
}

const branchPick: PowerDef = power({
  id: 'pw-branch', name: 'Branching Bite', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'choose', who: 'target', then: [], options: [
    { label: 'knock the target prone', then: [{ kind: 'knockProne', who: 'target' }] },
    { label: 'slide the target 2 squares', then: [{ kind: 'forcedMove', move: 'slide', squares: 2, who: 'target' }] },
  ] }],
} as never);

const creaturePick: PowerDef = power({
  id: 'pw-pick', name: 'Rallying Bite', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
  hit: [{ kind: 'choose', who: 'ally', then: [{ kind: 'heal', amount: 3, who: 'target' }] }],
} as never);

describe('pass69 S6 — a companion\'s choice goes to its owner\'s seat, in both shapes of choose', () => {
  it('the printed branch pick (chooseEffect) is offered to the owner, not the companion', () => {
    const r = withCompanionPower(branchPick);
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'beast', powerId: 'pw-branch', targetIds: ['orc'] });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision);
    assert.equal(opened.length, 1, JSON.stringify(opened.map(d => d.kind)));
    assert.equal(opened[0].kind, 'chooseEffect');
    assert.equal(opened[0].forId, 'owner', 'the beast is the actor; its owner is the seat');
  });

  it('the creature pick (chooseTarget) is offered to the owner too', () => {
    const r = withCompanionPower(creaturePick, true);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'friend', effect: { kind: 'damage', damage: { flat: 10, type: [] } } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'friend2', effect: { kind: 'damage', damage: { flat: 8, type: [] } } });
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'beast', powerId: 'pw-pick', targetIds: ['orc'] });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision);
    assert.equal(opened.length, 1, JSON.stringify(opened.map(d => d.kind)));
    assert.equal(opened[0].kind, 'chooseTarget');
    assert.equal(opened[0].forId, 'owner', 'the beast is the actor; its owner is the seat');
    // The candidates are still the ACTING creature's allies, not the decider's —
    // only the seat moved.
    if (opened[0].kind !== 'chooseTarget') return;
    assert.ok(opened[0].candidates.includes('friend'), JSON.stringify(opened[0].candidates));
  });

  it('the owner answers both, and the companion cannot', () => {
    const branch = withCompanionPower(branchPick);
    branch.d20(18);
    branch.do({ type: 'Attack', actorId: 'beast', powerId: 'pw-branch', targetIds: ['orc'] });
    const bd = branch.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    assert.equal(branch.check({ type: 'ChooseEffect', actorId: 'beast', decisionId: bd.id, option: '0' }).legal, false);
    assert.equal(branch.check({ type: 'ChooseEffect', actorId: 'owner', decisionId: bd.id, option: '0' }).legal, true);
    branch.do({ type: 'ChooseEffect', actorId: 'owner', decisionId: bd.id, option: '0' });
    assert.equal(branch.at('orc').conditions.some(c => c.kind === 'prone'), true);

    const pick = withCompanionPower(creaturePick, true);
    pick.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'friend', effect: { kind: 'damage', damage: { flat: 10, type: [] } } });
    pick.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'friend2', effect: { kind: 'damage', damage: { flat: 8, type: [] } } });
    pick.d20(18);
    pick.do({ type: 'Attack', actorId: 'beast', powerId: 'pw-pick', targetIds: ['orc'] });
    const pd = pick.state.pendingDecisions.find(x => x.kind === 'chooseTarget')!;
    assert.equal(pick.check({ type: 'ChooseTarget', actorId: 'beast', decisionId: pd.id, targetId: 'friend' }).legal, false);
    assert.equal(pick.check({ type: 'ChooseTarget', actorId: 'owner', decisionId: pd.id, targetId: 'friend' }).legal, true);
  });

  it('a creature with no owner still decides for itself', () => {
    // The convention is "the owner when there is one", not "always someone else".
    const r = runner(encounter({
      battlefield: arena(14, 14),
      options: { autoPlayerReactions: false },
      combatants: [
        pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, controller: 'player:alice', powers: [branchPick] }),
        monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ],
    }));
    r.start();
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-branch', targetIds: ['orc'] });
    const opened = evs(events, 'DecisionOpened').map(e => e.decision);
    assert.equal(opened.length, 1);
    assert.equal(opened[0].forId, 'hero');
  });
});

describe('pass69 residual 4 — an either/or window SUSPENDS the riders printed after it', () => {
  // The branches are nested inside the `choose` effect, but whatever the card prints AFTER the either/or is
  // not — and it used to run while the seat was still being asked, so a player answering a window watched the
  // rest of the card resolve behind the question. The window now parks the list the way a move window does.
  const eitherOr = (): PowerDef => power({
    id: 'pw-eo', name: 'Either Or', keywords: ['martial'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 60, kind: 'melee' },
    hit: [
      { kind: 'choose', who: 'self', then: [], options: [
        { label: 'push the target 2 squares', then: [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }] },
        { label: 'knock the target prone', then: [{ kind: 'knockProne', who: 'target' }] },
      ] },
      // The rider the card prints AFTER the choice.
      { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' },
    ],
  });
  // The same card with the branches swapped, so the FIRST branch — the one every automatic path takes — opens
  // no window of its own. A push has to ask the attacker where; knocking prone does not.
  const quietFirst = (): PowerDef => power({
    id: 'pw-eo', name: 'Either Or', keywords: ['martial'],
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 60, kind: 'melee' },
    hit: [
      { kind: 'choose', who: 'self', then: [], options: [
        { label: 'knock the target prone', then: [{ kind: 'knockProne', who: 'target' }] },
        { label: 'push the target 2 squares', then: [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }] },
      ] },
      { kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' },
    ],
  });
  const board = (table: boolean, def: PowerDef = eitherOr()) => {
    const r = runner(encounter({
      ...(table ? { options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false } } : {}),
      battlefield: arena(14, 10),
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [def] }),
        monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    r.d20(19).die(8, 4);
    return r;
  };
  const slowedCount = (r: ReturnType<typeof board>) => r.at('orc').conditions.filter(c => c.kind === 'slowed').length;

  it('the trailing rider waits for the answer, then runs exactly once', () => {
    const r = board(true);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eo', targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the seat is asked which branch');
    assert.ok(r.state.suspended, 'and the card is suspended while it is asked');
    assert.equal(slowedCount(r), 0, 'the rider printed AFTER the either/or has not run yet');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), false, 'nor has either branch');
    // A command that does not answer the window is refused while it stands.
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, false, 'the table waits on the answer');
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: d!.id, option: '1' });
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), true, 'the branch the seat picked ran');
    assert.equal(slowedCount(r), 1, 'and the trailing rider ran once, after it');
    assert.equal(r.state.suspended, null, 'the card is finished');
  });

  it('the TIMEOUT answer resumes the card too — a slow click does not wedge the table (review P0)', () => {
    // `useEncounterHost.armDeadline` dispatches `ResolveDecision` when a seat has not answered inside the
    // reaction window (8000 ms by default), and the host's own self-heal loop goes through the same path. That
    // path took the first branch but never resumed, so a suspension opened by residual 4 stood forever: every
    // later command including EndTurn was refused with "a decision is pending; answer it first", and the loop
    // meant to recover the table could not, because recovery is the same refused path.
    const r = board(true, quietFirst());
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eo', targetIds: ['orc'] });
    const d = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the seat is asked which branch');
    assert.ok(r.state.suspended, 'and the card is suspended while it is asked');
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d!.id });
    assert.equal(r.state.suspended, null, 'the timeout answer RESUMES the card');
    assert.equal(r.state.pendingDecisions.length, 0, 'and leaves no window open');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), true, 'the FIRST printed branch is taken, as before');
    assert.equal(slowedCount(r), 1, 'and the trailing rider ran once, after it');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, true, 'the turn can be ended again');
  });

  it('a timeout on a branch that asks a question of its own still ends free, one window at a time', () => {
    // The first branch here is the push, so the default answer opens a SECOND window. The table is not wedged:
    // it has moved on to a window that carries its own deadline and its own default, and timing that one out
    // in turn finishes the card. This is the shape `armDeadline` produces on a card that keeps asking.
    const r = board(true);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eo', targetIds: ['orc'] });
    const branch = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: branch!.id });
    const where = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(where, 'the pushed branch asks where, and that window is now the one open');
    assert.equal(r.state.pendingDecisions.some(x => x.id === branch!.id), false, 'the branch window is closed');
    assert.equal(slowedCount(r), 0, 'the trailing rider still waits');
    r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: where!.id });
    assert.equal(r.state.suspended, null, 'timing the second window out finishes the card');
    assert.equal(slowedCount(r), 1, 'and the trailing rider ran once, at the end');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, true, 'the turn can be ended');
  });

  it('a branch that opens a window of its own holds the rest until THAT window is answered (review follow-up 3)', () => {
    // The first printed branch is a push, and a push in table mode asks the attacker WHERE. So answering the
    // either/or does not finish the card: it opens a second window. The trailing rider used to run straight
    // over that one, because the environment rebuilt from the parked record had lost `pausable` and the push
    // reported no pause at all. It now re-parks on the push's own window instead.
    const r = board(true);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eo', targetIds: ['orc'] });
    const branch = r.state.pendingDecisions.find(x => x.kind === 'chooseEffect');
    assert.ok(branch, 'the seat is asked which branch');
    r.do({ type: 'ChooseEffect', actorId: 'hero', decisionId: branch!.id, option: '0' });
    const where = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(where, 'the push asks where');
    assert.equal(slowedCount(r), 0, 'and the trailing rider has NOT run over the open question');
    assert.ok(r.state.suspended, 'the card is still suspended, now on the push');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, false, 'the table still waits');
    const cell = (where as { candidates: Array<{ x: number; y: number; elev: number }> }).candidates[0];
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: where!.id, cell });
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: cell.x, y: cell.y }, 'the push landed where the seat said');
    assert.equal(slowedCount(r), 1, 'and the trailing rider ran once, after it');
    assert.equal(r.state.suspended, null, 'the card is finished');
    assert.equal(r.check({ type: 'EndTurn', actorId: 'hero' }).legal, true, 'the turn can be ended');
  });

  it('automated play is unchanged: the first branch and the trailing rider, no window, no suspension', () => {
    const r = board(false);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eo', targetIds: ['orc'] });
    assert.equal(r.state.pendingDecisions.some(x => x.kind === 'chooseEffect'), false, 'nothing is asked');
    assert.equal(r.state.suspended, null, 'and nothing is suspended');
    assert.equal(r.at('orc').conditions.some(c => c.kind === 'prone'), false, 'the FIRST printed branch is the push, not the prone');
    assert.equal(slowedCount(r), 1, 'and the trailing rider still runs, once');
  });
});
