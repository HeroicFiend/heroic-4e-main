/**
 * SB1 — the tracker's engine defects (UPDATE-1-PLAN Part 7, Session SB1), each row traced against the run's
 * own record before the rule was written:
 *
 *   - hmKmCdmfE2aNcm9QB0KL: "weakened until the end of the cultist's next turn" — the
 *     cultist was a minion, died before its next turn, and the clock never armed: weakened lasted to the end of
 *     the encounter. A creature that died or left play keeps its place in the order for the effects measured
 *     against its turns; when its slot comes round the clocks keyed to it arm and expire (ENGINE_SCHEMA 13).
 *   - QdAVz90w87a5JE73piJm: the Brohg Hurler's Hurl Away — "The brohg pushes one
 *     creature grabbed by it 10 squares … The pushed creature falls prone and takes 2d10 + 5 damage" — compiled
 *     as a push and 2d10+5 on the ATTACK'S TARGET on every use, hit or miss (a miss still dealt 13). The grabbed
 *     creature is its own subject (`grabbed`) and the power requires a grab (`self.grabbing`).
 *   - wsLcj0LuopttBtAfFUMz / 71huIGQTTPdPRCtnWkIi: the delve is complete when every combat room is cleared —
 *     `delveComplete` in hostLoop, the row lives in host-loop.test.ts.
 *
 * Run: npx tsx --test packages/shared/tests/combat/sb1-defects.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, has, mba, monster, monsterAttack, pc, power, runner } from './harness.js';

describe('SB1 — a fallen creature keeps its place in the order for the clocks measured against its turns', () => {
  function build() {
    // The cultist acts first (initiative 20 vs 0): it hits the hero on its turn, the hero kills it on hers.
    const state = encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, powers: [mba(30, '1d8+40')], initiativeBonus: 0 }),
        monster('cultist', {
          pos: { x: 3, y: 2, elev: 0 }, maxHp: 10, initiativeBonus: 20,
          powers: [monsterAttack('Spiked Chain', 30, 'ac', '1d4', { hit: [{ kind: 'condition', condition: 'weakened', duration: 'eont', who: 'target' }] })],
        }),
        // A second enemy far away keeps the fight going once the cultist falls (a lone enemy's death ends the
        // encounter, and the encounter's end is what ended the clock in the report).
        monster('bystander', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: -5 }),
      ],
    });
    return runner(state);
  }

  it('weakened "until the end of the cultist\'s next turn" ends the round after the cultist dies, not at the encounter\'s end', () => {
    const r = build();
    r.start();
    assert.equal(r.turn(), 'cultist');
    r.d20(15); r.die(4, 2);
    r.do({ type: 'Attack', actorId: 'cultist', powerId: r.at('cultist').powers[0].def.id, targetIds: ['hero'] });
    assert.ok(has(r.at('hero'), 'weakened'), 'the chain weakened the hero');
    r.endTurn();
    assert.equal(r.turn(), 'hero');
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['cultist'] });
    assert.ok(r.at('cultist').status.dead, 'the hero killed the cultist');
    // Still the hero's turn: the clock is measured against the cultist's NEXT turn, which has not come.
    assert.ok(has(r.at('hero'), 'weakened'), 'weakened holds until the cultist\'s slot passes');
    const before = r.log.length;
    r.endTurn(); // the bystander's turn
    assert.equal(r.turn(), 'bystander');
    assert.ok(has(r.at('hero'), 'weakened'), 'still weakened on the bystander\'s turn');
    r.endTurn(); // round 2: the cultist's slot passes silently, then the hero's turn starts
    const tail = r.log.slice(before);
    assert.equal(r.turn(), 'hero');
    assert.equal(r.state.round, 2);
    assert.ok(!has(r.at('hero'), 'weakened'), 'weakened ended when the dead cultist\'s turn would have ended');
    const ended = evs(tail, 'ConditionEnded').filter(e => e.kind === 'weakened');
    assert.equal(ended.length, 1);
    assert.equal(ended[0].reason, 'expired');
    assert.ok(evs(tail, 'Note').some(n => /cultist is gone/.test(n.text)), 'the log says why');
    assert.ok(!evs(tail, 'TurnStarted').some(e => e.combatantId === 'cultist'), 'the dead creature takes no turn');
  });

  it('control: with the cultist alive the same clock ends at the end of its next turn, as before', () => {
    const r = build();
    r.start();
    r.d20(15); r.die(4, 2);
    r.do({ type: 'Attack', actorId: 'cultist', powerId: r.at('cultist').powers[0].def.id, targetIds: ['hero'] });
    r.endTurn();
    r.d20(1); // the hero misses
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['cultist'] });
    r.endTurn();
    r.untilTurn('cultist');
    assert.equal(r.state.round, 2);
    assert.ok(has(r.at('hero'), 'weakened'), 'still weakened at the start of the cultist\'s next turn');
    r.endTurn();
    assert.ok(!has(r.at('hero'), 'weakened'), 'gone at the end of the cultist\'s next turn');
  });
});

describe('SB1 — the creature a monster is grabbing is its own subject, and the power needs the grab', () => {
  function build() {
    const hurl = power({
      id: 'hurl', name: 'Hurl Away',
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ref', bonus: 30, kind: 'ranged' },
      hit: [{ kind: 'damage', damage: { dice: '3', type: [] } }],
      // "The brohg pushes one creature grabbed by it 10 squares … The pushed creature falls prone and takes 2d10 + 5 damage."
      effect: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'grabbed' }, { kind: 'knockProne', who: 'grabbed' }, { kind: 'damage', damage: { dice: '5', type: [], auto: true }, who: 'grabbed' }],
      requires: { kind: 'self.grabbing' }, requirement: 'one creature grabbed by it',
    });
    const slam = monsterAttack('Slam', 30, 'ac', '1', { id: 'slam', hit: [{ kind: 'grab', who: 'target' }] });
    const state = encounter({
      combatants: [
        monster('brohg', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [slam, hurl] }),
        pc('held', { pos: { x: 4, y: 3, elev: 0 }, maxHp: 40, initiativeBonus: 0 }),
        pc('other', { pos: { x: 7, y: 3, elev: 0 }, maxHp: 40, initiativeBonus: -5 }),
      ],
    });
    return runner(state);
  }

  it('Hurl Away is refused while the brohg holds nobody, with the requirement in the reason', () => {
    const r = build();
    r.start();
    assert.equal(r.turn(), 'brohg');
    const leg = r.check({ type: 'Attack', actorId: 'brohg', powerId: 'hurl', targetIds: ['other'] });
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /grabbing/);
  });

  it('once it grabs, the Effect line lands on the grabbed creature — even on a miss — and never on the target', () => {
    const r = build();
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'brohg', powerId: 'slam', targetIds: ['held'] });
    assert.deepEqual(r.at('brohg').status.grabbing, ['held']);
    r.endTurn(); r.untilTurn('brohg');
    const heldHp = r.at('held').hp;
    const otherHp = r.at('other').hp;
    assert.equal(r.check({ type: 'Attack', actorId: 'brohg', powerId: 'hurl', targetIds: ['other'] }).legal, true);
    r.d20(1); // the hurl misses its target
    const ev = r.do({ type: 'Attack', actorId: 'brohg', powerId: 'hurl', targetIds: ['other'] });
    assert.equal(evs(ev, 'AttackResolved')[0].outcome, 'autoMiss');
    assert.equal(r.at('other').hp, otherHp, 'the missed target takes nothing');
    assert.equal(r.at('held').hp, heldHp - 5, 'the grabbed creature takes the throw\'s damage');
    assert.ok(has(r.at('held'), 'prone'));
    const fm = evs(ev, 'ForcedMoved');
    assert.equal(fm.length, 1);
    assert.equal(fm[0].targetId, 'held');
  });
});

// ── The Discord batch (2026-09-05) ─────────────────────────────────────────────────────────────────
import { parseEffectText } from '../../src/combat/effectText.js';
import { arena, key, rect } from './harness.js';

const line = (text: string) => parseEffectText(text, { who: 'target', keywords: ['weapon'], sourceLabel: 'row' });

describe('SB1 — Battle Fury Stance: "This stance ends when you spend a healing surge" is the stance\'s clock', () => {
  it('compiles to a stance on a surge-spent event clock, with no surge spent on entry', () => {
    const r = line('You assume the battle fury stance. This stance ends when you spend a healing surge.');
    assert.deepEqual(r.effects, [{ kind: 'stance', label: 'battle fury', modifiers: [], form: 'stance', duration: { kind: 'untilEvent', event: 'spendsSurge', who: 'owner' } }]);
    assert.ok(!r.effects.some(e => e.kind === 'heal'), 'nothing spends a surge');
  });

  function delve() {
    // hall (1..5 × 1..4) | wall at x=6 with an open door at (6,2) | lair (7..10 × 1..4); a cellar below (y 7..10)
    // behind a closed door at (3,6) holds a second garrison so the delve goes on after the lair falls.
    const blocked: string[] = [];
    for (let y = 1; y <= 4; y++) if (y !== 2) blocked.push(key(6, y));
    for (let y = 5; y <= 6; y++) for (let x = 1; x <= 10; x++) if (!(x === 3 && y === 6)) blocked.push(key(x, y));
    const battlefield = arena(12, 12, {
      blocked,
      doors: [
        { id: 'door-lair', cells: [{ x: 6, y: 2 }], state: 'open', lockDc: 15, forceDc: 18, rooms: ['hall', 'lair'] },
        { id: 'door-cellar', cells: [{ x: 3, y: 6 }], state: 'closed', lockDc: 15, forceDc: 18, rooms: ['hall', 'cellar'] },
      ],
      rooms: [
        { id: 'hall', cells: rect(1, 1, 5, 4), status: 'cleared', members: [] },
        { id: 'lair', cells: rect(7, 1, 10, 4), status: 'held', members: [] },
        { id: 'cellar', cells: rect(1, 7, 10, 10), status: 'held', members: [] },
      ],
    });
    const stance = power({
      id: 'fury', name: 'Battle Fury Stance', action: 'minor', kind: 'utility', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [
        { kind: 'stance', label: 'battle fury', modifiers: [], form: 'stance', duration: { kind: 'untilEvent', event: 'spendsSurge', who: 'owner' } },
        { kind: 'modifier', modifier: { source: 'Battle Fury Stance', applies: 'damage', type: 'power', value: 2 }, duration: 'stance', who: 'self' },
      ],
    });
    const r = runner(encounter({
      battlefield,
      combatants: [
        pc('hero', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 10, speed: 6, roomId: 'hall', powers: [mba(30, '1d8+40'), stance] }),
        monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0, roomId: 'lair', alerted: false }),
        monster('rat', { pos: { x: 5, y: 9, elev: 0 }, initiativeBonus: -5, roomId: 'cellar', alerted: false }),
      ],
      options: { exploration: true },
    }));
    r.start();
    return r;
  }

  it('the stance and its rider outlast the room; the surge spent at the rest is what ends it', () => {
    const r = delve();
    assert.equal(r.state.phase, 'exploration');
    r.do({ type: 'Explore', actorId: 'hero', path: [{ x: 6, y: 2 }] }); // through the door: contact
    assert.equal(r.state.phase, 'combat');
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'fury' });
    assert.ok(has(r.at('hero'), 'stance'), 'in the stance');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'modifier' && c.duration.kind === 'stance'), 'the rider rides the stance');
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.ok(r.at('orc').status.dead);
    assert.equal(r.state.phase, 'exploration', 'the lair fell; the cellar still stands');
    assert.ok(has(r.at('hero'), 'stance'), 'the stance outlasts the room');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'modifier' && c.duration.kind === 'stance'), 'and so does its rider');
    // The rest between rooms keeps the stance until a surge is spent — the rest's own surge ends it.
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.ok(has(r.at('hero'), 'stance'), 'a rest that spends no surge keeps the stance');
    r.at('hero').hp = 10;
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', surge: true, allowUnconscious: true }, label: 'rest' });
    assert.ok(!has(r.at('hero'), 'stance'), 'spending a surge ends the stance');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'modifier'), 'and its rider');
  });
});

describe('SB1 — Energizing Strike: "one-half your level + your Charisma modifier" is one count', () => {
  it('reads the level half and the modifier together, for one ally within 5', () => {
    const r = line('1[W] + Charisma modifier damage, and one ally within 5 squares of you gains temporary hit points equal to one-half your level + your Charisma modifier.');
    assert.deepEqual(r.notAutomated, []);
    const heal = r.effects.find(e => e.kind === 'heal') as { asTempHp?: boolean; level?: number; ability?: string; who?: string } | undefined;
    assert.ok(heal);
    assert.equal(heal.asTempHp, true);
    assert.equal(heal.level, 0.5);
    assert.equal(heal.ability, 'cha');
    assert.equal(heal.who, 'oneAllyWithin5');
  });
});
