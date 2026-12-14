/**
 * 0.8.314 — report #4, the bot half. RC p.236 lets a minor be paid for with the standard, and the
 * brain's own `canPay` said yes to that even while the attack was still to come — so Vultryx opened a Cloud
 * of Darkness and dropped beast form in one turn and had nothing left to swing with. The same file already
 * refused to let a MOVE eat the standard ("downgrading the standard into a move would leave nothing to
 * attack with"); `keepStandard` is that guard applied to minors.
 *
 * And its consequence: the pre-attack pass was the only place `companionCallCandidates` appeared, so the
 * guard would have left a shaman with no minor and no move unable to put its spirit up at all. The call
 * joins the post-standard pass too — where the standard is spent, or has nothing to hit.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, mba, monster, pc, power, runner } from './harness.js';
import { monsterPlaybook, nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Combatant } from '../../src/combat/types.js';
import { readFileSync } from 'node:fs';

const playbookFor = (c: Combatant) => (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));

/** A minor-action self buff the bot wants (it heals nobody, so only the playbook's own minors reach it). */
const stance = power({
  id: 'pw-stance', name: 'Beast Form', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [],
});

describe('the brain keeps the standard it still means to attack with (0.8.314)', () => {
  it('a minor is not paid for out of the standard while an attack is still to come', () => {
    // GIVEN — a hero beside an enemy, minor and move already spent, standard intact
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, powers: [mba(12, '1d8+4', { id: 'pw-mba' }), stance] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    const hero = r.at('hero');
    hero.actions.minor = 0;
    hero.actions.move = 0;
    assert.equal(hero.actions.standard, 1);
    // WHEN — the brain picks its next command
    const next = nextCommand(r.state, 'hero', mulberry32(3), playbookFor);
    // THEN — it attacks; it does not spend the standard on the minor-action buff
    assert.ok(next, 'the brain has something to do');
    assert.notEqual(
      next!.command.type === 'UsePower' ? next!.command.powerId : null, 'pw-stance',
      `the standard was spent on the minor: ${next!.rationale}`,
    );
    // …and the whole turn still lands an attack.
    const res = runBrainTurn(r.state, 'hero', r.rng, mulberry32(3), playbookFor);
    const types = res.commands.map(c => c.command.type);
    assert.ok(types.includes('Attack') || types.includes('UsePower') || types.includes('Charge'),
      `no attack in the turn: ${types.join(' > ')}`);
    // The buff, if it happened at all, happened AFTER the swing — not instead of it.
    const swing = res.commands.findIndex(c => c.command.type === 'Attack' || c.command.type === 'Charge'
      || (c.command.type === 'UsePower' && c.command.powerId === 'pw-mba'));
    const buff = res.commands.findIndex(c => c.command.type === 'UsePower' && c.command.powerId === 'pw-stance');
    assert.ok(swing >= 0, `no swing: ${types.join(' > ')}`);
    assert.ok(buff < 0 || buff > swing, `the buff came first and ate the standard: ${types.join(' > ')}`);
  });

  it('with the standard already spent, the minor may still come out of it', () => {
    // GIVEN — the same hero with nothing but the standard left and no enemy to hit
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, powers: [mba(12, '1d8+4', { id: 'pw-mba' }), stance] }),
      monster('orc', { pos: { x: 14, y: 10, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    const hero = r.at('hero');
    hero.actions.minor = 0;
    hero.actions.move = 0;
    hero.actions.standard = 0;
    // WHEN / THEN — nothing left to pay with, so nothing is spent twice.
    const next = nextCommand(r.state, 'hero', mulberry32(3), playbookFor);
    assert.equal(next?.command.type === 'UsePower' && next.command.powerId === 'pw-stance', false);
  });

  it('the companion call survives the guard: it is offered after the standard too', () => {
    // A source assertion, because the shaman's conjure card is a compiled compendium power: the point is
    // that `companionCallCandidates` appears in BOTH passes, not only the pre-attack one the guard closes.
    const src = readFileSync(new URL('../../src/proving/brain.ts', import.meta.url), 'utf8');
    const early = src.indexOf('Minor actions that belong BEFORE the standard');
    const late = src.indexOf('Minor action after the standard');
    assert.ok(early > 0 && late > early, 'the two minor passes are still where this test thinks');
    assert.ok(src.slice(early, late).includes('companionCallCandidates'), 'the pre-attack pass still offers the call');
    assert.ok(src.slice(late, late + 900).includes('companionCallCandidates'),
      'the post-standard pass must offer the call too, or keepStandard makes it unreachable');
  });
});
