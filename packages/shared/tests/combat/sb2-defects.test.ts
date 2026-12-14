/**
 * SB2 — the second defect batch (Update 1, 2026-09-06), each row a report traced in its run's own record.
 *
 *  - An attacker's on-hit window is not opened on a corpse: a rider that kills the target before the window
 *    (a Lifestealer's necrotic on a minion) closes it unanswered instead of offering Grasping Weapon on the dead
 *    (3ZFngmGe).
 *  - A free use that must pick its own target never turns on its user's own side ("make the attack one more
 *    time" with the first target dead — the S13b matrix at 15 picked an ally).
 *  - A spiked gauntlet in the off hand leaves the hand free for `self.wielding handFree` (the builder's Brawler
 *    reading since 0.8.256).
 *  - "Before the attack, you can take 3d6 damage. If you do so, …" (Ancient Clan Strike) is a choice the seat
 *    may make, reported whole — never damage the card deals.
 *  - A closed door between a bot and its nearest enemy: the bot walks to the door and opens it (the S13b
 *    stalls at 15 and 25).
 *
 * Contract: plans/proving-grounds/ENGINE-SEMANTICS.md, the SB2 section. ENGINE_SCHEMA 15.
 * Run: npx tsx --test packages/shared/tests/combat/sb2-defects.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, ev, evs, minion, monster, noEv, pc, power, runner, longsword, type PowerDef } from './harness.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { nextCommand } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { ENGINE_SCHEMA } from '../../src/combat/setup.js';
import type { TriggerDef, WeaponInfo } from '../../src/combat/types.js';

/** A melee weapon attack that always hits (bonus +20 against AC 10). */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    ...extra,
  });
}

describe('SB2 — the schema', () => {
  it('ENGINE_SCHEMA is at least 15 (SB2 moved it to 15; SC1 to 16)', () => { assert.ok(ENGINE_SCHEMA >= 15); });
});

describe('SB2 — an on-hit window is not opened on a corpse', () => {
  /** Lifestealer: an automatic on-hit rider that deals 5 necrotic at once. Grasping: a free-action on-hit option. */
  const LIFESTEALER: TriggerDef = {
    when: 'hit', who: 'self', actionCost: 'none', auto: true, label: 'Lifestealer Weapon',
    then: { effects: [{ kind: 'damage', damage: { flat: 5, type: ['necrotic'], auto: true }, who: 'target' }] },
  };
  const GRASPING: TriggerDef = {
    when: 'hit', who: 'self', actionCost: 'free', label: 'Grasping Weapon (power)',
    then: { extraDamage: { weaponDice: 1 } },
  };
  // 0.8.318 (round 3): a no-action rider on a hit answers ONCE, after the hit has resolved — no longer in the
  // defender's window as well — so a printed rider can no longer kill the target before the attacker's window. The
  // guard is kept for a rider that names the defender's window itself (`filter.phase`), and pinned with one here.
  const EARLY_LIFESTEALER: TriggerDef = { ...LIFESTEALER, filter: { phase: 'interrupt' } };
  function table(target: 'minion' | 'standard', lifestealer: TriggerDef = EARLY_LIFESTEALER) {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [strike('pw-cleave', { name: 'Cleave' })], triggers: [lifestealer, GRASPING], controller: 'player:u1' }),
        target === 'minion'
          ? minion('wasp', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } })
          : monster('wasp', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
        // A second enemy keeps the encounter open after the minion dies.
        monster('far-orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -5, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(15, 15, 15, 15);
    return r;
  }

  it('the rider kills the minion first: the attacker\'s window closes unanswered, nothing pauses, the turn goes on', () => {
    const r = table('minion');
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['wasp'] });
    assert.equal(ev(events, 'Died').combatantId, 'wasp');
    noEv(events, 'AttackPaused');
    const closed = evs(events, 'DecisionResolved').filter(d => d.kind === 'attackHit');
    assert.ok(closed.length >= 1, 'the window is resolved by the engine');
    assert.ok(closed.every(d => d.choice === 'decline'));
    assert.ok(evs(events, 'Note').some(n => /already down/.test(n.text)));
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.equal(r.state.suspended, null);
    const end = r.do({ type: 'EndTurn', actorId: 'hero' });
    assert.ok(evs(end, 'TurnEnded').length === 1, 'the seat is not stuck behind a decision');
  });

  it('a standing target keeps its window (the offer is real when there is someone to grasp)', () => {
    const r = table('standard');
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['wasp'] });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit');
    assert.ok(evs(events, 'AttackPaused').length === 1);
  });

  it('0.8.318: the printed rider answers after the hit — the window opens on the standing minion, the rider lands once', () => {
    const r = table('minion', LIFESTEALER);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cleave', targetIds: ['wasp'] });
    const d = ev(events, 'DecisionOpened').decision;
    assert.equal(d.kind, 'attackHit', 'the attacker is asked while the minion still stands');
    assert.equal(evs(events, 'TriggerFired').filter(t => t.label === 'Lifestealer Weapon').length, 0, 'the rider waits for the hit');
    const after = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'decline' });
    assert.equal(ev(after, 'Died').combatantId, 'wasp', 'the swing\'s own damage drops it');
    assert.equal(evs([...events, ...after], 'TriggerFired').filter(t => t.label === 'Lifestealer Weapon').length, 1, 'the rider answered the hit once');
  });
});

describe('SB2 — a free use never turns on its own side', () => {
  it('"make the attack one more time" with the first target dead swings at the other enemy, never the adjacent ally', () => {
    // GIVEN a hero between an ally and two enemies, the ally alphabetically first (the old tie-break picked it).
    const again = strike('pw-again', { name: 'Again', hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }, { kind: 'usePower', power: '$this', who: 'targetOrNew' }] });
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [again] }),
        pc('buddy', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 5, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
        minion('m1', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
        monster('zorc', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    r.d20(15, 15, 15, 15);
    // WHEN the minion dies to the first swing
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-again', targetIds: ['m1'] });
    assert.equal(ev(events, 'Died').combatantId, 'm1');
    // THEN the repeat swings at the standing enemy, and the ally is never a target.
    const used = evs(events, 'PowerUsed').filter(p => p.combatantId === 'hero');
    assert.ok(used.length >= 2, `two uses, got ${used.length}`);
    assert.ok(used.every(p => !p.targetIds.includes('buddy')), 'the ally is never picked');
    assert.deepEqual(used[1].targetIds, ['zorc']);
  });
});

describe('SB2 — a spiked gauntlet leaves the hand free', () => {
  const gauntlet: WeaponInfo = { name: 'Spiked Gauntlet', dieExpr: '1d6', groups: ['unarmed'], properties: ['off-hand'] };
  const dagger: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'] };
  function swing(offHand: WeaponInfo | null) {
    const r = runner(encounter({
      combatants: [
        pc('hero', {
          pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, weapon: longsword, offHand, powers: [strike('pw-hit')],
          modifiers: [{ source: 'Brawler Style', applies: 'attack', type: 'untyped', value: 3, predicate: { kind: 'self.wielding', what: 'handFree' } }],
        }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hit', targetIds: ['orc'] });
    const roll = evs(events, 'RollMade').find(x => x.kind === 'd20');
    return (roll?.breakdown ?? []).some(b => /Brawler/.test(b.label));
  }
  it('longsword and spiked gauntlet: the free-hand bonus applies', () => { assert.equal(swing(gauntlet), true); });
  it('longsword and dagger: the hand is full', () => { assert.equal(swing(dagger), false); });
  it('longsword alone: the hand is free', () => { assert.equal(swing(null), true); });
});

describe('SB2 — an optional self-cost is a choice, not damage the card deals', () => {
  const ctx = { level: 15, abilities: { str: 22, con: 14, dex: 12, int: 10, wis: 12, cha: 8 }, weaponDieExpr: '1d12', className: 'barbarian' };
  it('Ancient Clan Strike\'s Effect: no damage effect, no free +1; both sentences are reported', () => {
    const out = parseEffectText('Before the attack, you can take 3d6 damage. If you do so, you gain a +1 bonus to the attack roll and do not expend this power if you miss.', ctx as never);
    assert.equal(out.effects.length, 0, JSON.stringify(out.effects));
    assert.equal(out.notAutomated.length, 2);
    assert.match(out.notAutomated[0], /you can take 3d6 damage/i);
    assert.match(out.notAutomated[1], /^If you do so/i);
  });
  it('"The target takes 5 damage" and "You take 5 damage" still deal it', () => {
    assert.equal(parseEffectText('The target takes 5 damage.', ctx as never).effects.filter(e => e.kind === 'damage').length, 1);
    assert.equal(parseEffectText('You take 5 damage.', ctx as never).effects.filter(e => e.kind === 'damage').length, 1);
  });
});

describe('SB2 — the bots walk to the door between them and their enemy', () => {
  /** A room (rows 1–3) over a corridor (row 5), an edge wall the length of row 3|4 … no: the wall sits between
   *  rows 3 and 4 with one edge door at x=2; the hero stands in the corridor at (6,4) under the orc at (6,3). */
  function stall() {
    const walls = [];
    for (let x = 1; x <= 10; x++) if (x !== 2) walls.push({ a: { x, y: 3 }, b: { x, y: 4 } });
    const bf = arena(12, 8, {
      walls,
      doors: [{ id: 'door-a', cells: [], edge: { a: { x: 2, y: 3 }, b: { x: 2, y: 4 } }, state: 'closed', lockDc: 20, forceDc: 20, rooms: ['room', 'room'] }],
    });
    const r = runner(encounter({
      battlefield: bf,
      combatants: [
        pc('hero', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [strike('pw-hit')] }),
        monster('orc', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 50, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    r.start();
    return r;
  }
  it('with the wall between them, the hero bot makes for the door instead of ending its turn', () => {
    const r = stall();
    const step = nextCommand(r.state, 'hero', mulberry32(3), { playbook: heroPlaybookFor(r.state.combatants.hero) });
    assert.ok(step, 'the bot proposes something');
    assert.equal(step!.command.type, 'Move');
    assert.match(step!.rationale, /door/);
    const path = (step!.command as { path: Array<{ x: number; y: number }> }).path;
    const last = path[path.length - 1];
    assert.ok(last.x === 2 && last.y === 4, `ends at the door: ${JSON.stringify(last)}`);
    // WHEN the move lands, the next command opens the door.
    r.do(step!.command);
    const next = nextCommand(r.state, 'hero', mulberry32(3), { playbook: heroPlaybookFor(r.state.combatants.hero) });
    assert.equal(next?.command.type, 'OpenDoor');
  });
});
