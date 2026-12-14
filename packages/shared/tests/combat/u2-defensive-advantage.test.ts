/**
 * Update 2 (C5) — Defensive Advantage in the engine (tracker 25U2YC6U: "the +2 defenses with combat
 * advantage feat"). 0.8.355 taught the by-hand table to add it; the engine compiled it to a hand switch joined to a
 * scope nothing resolved, so on the engine the +2 was never added, switched on or not.
 *
 * PRINTED TEXT (prod compendium af148c78-3563-4743-82cc-a26488eef75d, read 2026-11-11; PHB p.203)
 *   Defensive Advantage: "When you have combat advantage against an enemy, you gain a +2 bonus to AC against that
 *   enemy's attacks."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/u2-defensive-advantage.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, Modifier } from '../../src/combat/types.js';
import { arena, encounter, monster, monsterAttack, pc, runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 14, con: 12, dex: 18, int: 10, wis: 14, cha: 10 };
const TEXT = "When you have combat advantage against an enemy, you gain a +2 bonus to AC against that enemy's attacks.";
const feat = () => compileFeature({ id: 'ID_FMP_FEAT_4', name: 'Defensive Advantage', kind: 'feat', text: TEXT, level: 11 } as never, { level: 11, abilities: AB, className: 'rogue' } as never);

describe('C5 — Defensive Advantage compiles to a rule the engine judges', () => {
  it('one AC modifier, conditioned on the owner having combat advantage against the attacker — no hand switch, no unresolved scope', () => {
    const c = feat();
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.equal(c.modifiers.length, 1);
    const m = c.modifiers[0];
    assert.equal(m.applies, 'defense');
    assert.deepEqual(m.defenses, ['ac']);
    assert.equal(m.value, 2);
    assert.deepEqual(m.predicate, { kind: 'self.advantageOver' });
    assert.equal(m.against, undefined);
    assert.deepEqual(c.notAutomated, []);
  });
  it('the read is held to this shape: a defense bonus, "against that enemy\'s attacks"', () => {
    const f = (text: string) => compileFeature({ id: 'x', name: 'X', kind: 'feat', text, level: 11 } as never, { level: 11, abilities: AB, className: 'rogue' } as never);
    // No "that enemy": the bonus would count against every attack — not this rule; it stays a hand switch.
    const loose = f('When you have combat advantage against an enemy, you gain a +2 bonus to AC.');
    assert.ok(!loose.modifiers.some(m => JSON.stringify(m.predicate).includes('self.advantageOver')), JSON.stringify(loose.modifiers));
    // An attack bonus with the same head is the attack's own combat advantage, as it was.
    const atk = f('When you have combat advantage against an enemy, you gain a +1 bonus to damage rolls against that enemy.');
    assert.ok(!atk.modifiers.some(m => JSON.stringify(m.predicate).includes('self.advantageOver')), JSON.stringify(atk.modifiers));
  });
});

describe('C5 — in play', () => {
  const bite = monsterAttack('Bite', 5, 'ac', '1d6');
  /** The rogue at (5,5) with AC 18; a wolf beside it at (6,5); optionally an ally of the rogue on the wolf's far side. */
  function fight(opts: { ally?: boolean; mods?: boolean } = {}) {
    const mods = opts.mods === false ? [] : (feat().modifiers as Modifier[]);
    const s = encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, defenses: { ac: 18, fort: 14, ref: 17, will: 13 }, modifiers: mods, initiativeBonus: 1 }),
        ...(opts.ally ? [pc('ally', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 })] : []),
        monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, powers: [bite], initiativeBonus: 20 }),
      ],
    });
    const r = runner(s);
    r.start();
    return r;
  }
  /** The wolf bites the rogue with a natural 10; the AC it was compared against, and the terms' labels. */
  function biteAc(r: ReturnType<typeof runner>): { ac: number; labels: string[] } {
    r.untilTurn('wolf');
    r.d20(10).die(6, 3);
    const ev = r.do({ type: 'UsePower', actorId: 'wolf', powerId: bite.id, targetIds: ['rogue'] } as never);
    const hit = ev.find(e => e.body.type === 'AttackResolved')!.body as { defenseValue: number; defenseTerms?: Array<{ label: string }> };
    return { ac: hit.defenseValue, labels: (hit.defenseTerms ?? []).map(t => t.label) };
  }

  it('no combat advantage against the wolf: AC 18', () => {
    assert.equal(biteAc(fight()).ac, 18);
  });
  it('the wolf is dazed (it grants combat advantage): AC 20 against its bite', () => {
    const r = fight();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wolf', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' } } as never);
    const out = biteAc(r);
    assert.equal(out.ac, 20, JSON.stringify(out));
  });
  it('the rogue flanks the wolf with an ally: AC 20', () => {
    assert.equal(biteAc(fight({ ally: true })).ac, 20);
  });
  it('without the feat the dazed wolf bites AC 18 (the bonus is the feat\'s)', () => {
    const r = fight({ mods: false });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wolf', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' } } as never);
    assert.equal(biteAc(r).ac, 18);
  });
  it('a blinded rogue has no combat advantage against a wolf it cannot see ("must see target"): AC as it would be without the feat', () => {
    const withFeat = fight();
    const without = fight({ mods: false });
    for (const r of [withFeat, without]) {
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wolf', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' } } as never);
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'rogue', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter', who: 'target' } } as never);
    }
    assert.equal(biteAc(withFeat).ac, biteAc(without).ac);
  });
  it('the bonus is against THAT enemy: a second wolf that grants nothing bites AC 18 while the dazed one bites AC 20', () => {
    const mods = feat().modifiers as Modifier[];
    const s = encounter({
      battlefield: arena(14, 12),
      combatants: [
        pc('rogue', { pos: { x: 5, y: 5, elev: 0 }, defenses: { ac: 18, fort: 14, ref: 17, will: 13 }, modifiers: mods, initiativeBonus: 1 }),
        monster('wolf', { pos: { x: 6, y: 5, elev: 0 }, powers: [bite], initiativeBonus: 20 }),
        monster('wolf2', { pos: { x: 5, y: 6, elev: 0 }, powers: [bite], initiativeBonus: 19 }),
      ],
    });
    const r = runner(s);
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'wolf', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter', who: 'target' } } as never);
    assert.equal(biteAc(r).ac, 20);
    r.untilTurn('wolf2');
    r.d20(10).die(6, 3);
    const ev = r.do({ type: 'UsePower', actorId: 'wolf2', powerId: bite.id, targetIds: ['rogue'] } as never);
    assert.equal((ev.find(e => e.body.type === 'AttackResolved')!.body as { defenseValue: number }).defenseValue, 18);
  });
});
