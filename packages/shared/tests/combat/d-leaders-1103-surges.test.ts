/**
 * 0.8.348 — lane D-LEADERS: the surge-sharing sentences and Strength in Numbers.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Lend Health (feat, c73abdc7-071b-4d56-8986-c5bb9914a4b7): "Whenever you use a power that allows an ally to spend a
 *     healing surge or regain hit points as if he or she had spent a healing surge, that ally can use your healing surge
 *     value to determine the number of hit points regained."
 *   Shared Healing (feat, d41724a5-3d96-4db4-970b-08192f5bd2ab): "When you use a power that allows an ally to spend a
 *     healing surge, you can instead have that ally regain hit points as if he or she had spent a healing surge, and you or
 *     another willing ally within 5 squares of you spends the healing surge instead."
 *   Improved Resources (feat, e7c930e9-37ce-4cc9-8807-425a4e377593): "Add 2 to the damage bonus and the temporary hit
 *     points granted by your Resourceful Presence."
 *   Chauntea's Comfort (feat, e06af54c-b95e-46f1-b2d9-77b607e0cbaf): "When you use a power that allows an ally to spend a
 *     healing surge to regain hit points, you can lose a healing surge on that ally's behalf, so the ally benefits from the
 *     healing but does not spend a healing surge." (no refund clause — the card prints none)
 *   Strength in Numbers (Gatekeeper of the Golden Palace 11, 29a2c791-ea58-4745-b464-913d3d0e77e9): "You and any ally
 *     adjacent to you gain a bonus to saving throws equal to the number of allies adjacent to you."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-surges.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { zoneSaveBonusFor } from '../../src/combat/engine/effects.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, monster, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 10, int: 16, wis: 12, cha: 16 };
const feat = (name: string, text: string, kind = 'feat') => compileFeature({ id: name, name, kind, text, level: 11 } as never, { level: 11, abilities: AB, className: 'warlord' } as never);
const LEND = 'Whenever you use a power that allows an ally to spend a healing surge or regain hit points as if he or she had spent a healing surge, that ally can use your healing surge value to determine the number of hit points regained.';
const SHARED = 'When you use a power that allows an ally to spend a healing surge, you can instead have that ally regain hit points as if he or she had spent a healing surge, and you or another willing ally within 5 squares of you spends the healing surge instead.';
const SIN = 'You and any ally adjacent to you gain a bonus to saving throws equal to the number of allies adjacent to you.';

function board(combatants: Array<PcSetup | MonsterSetup>): { r: Runner; setup: EncounterSetup } {
  const setup = {
    seed: 1103, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
}
const word = (asIf = false): PowerDef => power({ id: 'word', name: 'Inspiring Word', action: 'minor', kind: 'utility', usage: { kind: 'encounter', uses: 2 }, keywords: ['healing', 'martial'],
  area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' }, effect: [{ kind: 'heal', surge: true, ...(asIf ? { noSurgeSpent: true } : {}), dice: '1d6', who: 'target' }] });

describe('D-LEADERS — Lend Health: the ally heals by the healer\'s surge value when it is higher', () => {
  it('compiles to a standing flag, automated', () => {
    const c = feat('Lend Health', LEND);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.features, ['lendHealth']);
  });
  const field = (lend: boolean, asIf = false) => board([
    pc('paladin', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, surgeValue: 12, surges: 10, powers: [word(asIf)], ...(lend ? { features: ['lendHealth'] } : {}) }),
    pc('wizard', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, surgeValue: 6, surges: 6, hp: 5 }),
    monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
  ]);
  it('a surge spent through the paladin\'s heal: the wizard regains 12 + 1d6 with Lend Health, 6 + 1d6 without (replays)', () => {
    for (const [lend, value] of [[true, 12], [false, 6]] as const) {
      const b = field(lend);
      b.r.die(6, 3);
      b.r.do({ type: 'Attack', actorId: 'paladin', powerId: 'word', targetIds: ['wizard'] });
      assert.equal(b.r.at('wizard').hp, 5 + value + 3, `lend=${lend}`);
      assert.equal(b.r.at('wizard').surges, 5, 'the wizard still spends its own surge');
      replayOk(b);
    }
  });
  it('"as if he or she had spent a healing surge" uses the higher value too; the paladin healing himself keeps his own', () => {
    const b = field(true, true);
    b.r.die(6, 3);
    b.r.do({ type: 'Attack', actorId: 'paladin', powerId: 'word', targetIds: ['wizard'] });
    assert.equal(b.r.at('wizard').hp, 5 + 12 + 3);
    assert.equal(b.r.at('wizard').surges, 6);
  });
});

describe('D-LEADERS — Shared Healing (feat): the user pays the ally\'s surge; another willing ally paying is said', () => {
  it('compiles to an offered answer to the ally\'s surge spent through the user\'s power; the other-ally payer is noted', () => {
    const c = feat('Shared Healing', SHARED);
    const t = c.triggers[0];
    assert.equal(t.when, 'spentHealingSurge');
    assert.deepEqual(t.filter, { causedByMe: true });
    // 0.8.351 (O-LEADERS): another willing ally may pay — the payer is picked (you first), an ally payer's seat consents;
    // the line is automated now.
    const pick = t.then.effects![0] as { kind: string; who: string; then: Array<{ kind: string; consent?: boolean; options?: Array<{ then: unknown[] }> }> };
    assert.equal(pick.kind, 'choose');
    assert.equal(pick.who, 'oneAllyOrSelfWithin5');
    assert.equal(pick.then[0].consent, true);
    assert.deepEqual(pick.then[0].options![0].then, [{ kind: 'loseSurge', who: 'oneAllyOrSelfWithin5', transferTo: 'triggeringAlly' }]);
    assert.equal(t.offer, true);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
  });
  it('Inspiring Word on the fighter: healed, its surges untouched; the warlord one down (replays)', () => {
    const b = board([
      pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, surges: 8, powers: [word()], triggers: feat('Shared Healing', SHARED).triggers }),
      pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, surges: 5, surgeValue: 7, hp: 10 }),
      monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
    ]);
    b.r.die(6, 2);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'word', targetIds: ['fighter'] });
    assert.equal(b.r.at('fighter').hp, 10 + 7 + 2);
    assert.equal(b.r.at('fighter').surges, 5);
    assert.equal(b.r.at('lord').surges, 7);
    replayOk(b);
  });
});

describe("D-LEADERS — Improved Resources: +2 to Resourceful Presence's damage bonus; the temporary hit points half is said", () => {
  it('the rewrite reads the damage noun and names the one no granted modifier carries', () => {
    const rw = triggerRewritesFrom([{ name: 'Improved Resources', text: 'Add 2 to the damage bonus and the temporary hit points granted by your Resourceful Presence.' }]);
    assert.equal(rw.length, 1);
    // 0.8.351 (O-LEADERS): the temporary hit points are read too — Resourceful Presence grants them now.
    assert.deepEqual(rw[0].addValue, { amount: 2, applies: ['damage', 'tempHp'] });
    assert.equal(rw[0].unread, undefined);
    const c = feat('Improved Resources', 'Add 2 to the damage bonus and the temporary hit points granted by your Resourceful Presence.');
    assert.ok(c.lines.some(l => l.verdict === 'automated' && /rewrites resourcefulPresence/.test(l.note ?? '') && /temporary hit points/.test(l.note ?? '')));
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
  });
});

describe("D-LEADERS — Chauntea's Comfort (verified, unchanged): no refund clause on the card; the 0.8.331 reading stands", () => {
  it('still the offered loseSurge self + gainSurge triggeringAlly', () => {
    const t = feat("Chauntea's Comfort", "When you use a power that allows an ally to spend a healing surge to regain hit points, you can lose a healing surge on that ally's behalf, so the ally benefits from the healing but does not spend a healing surge.").triggers[0];
    assert.deepEqual(t.then.effects, [{ kind: 'loseSurge', who: 'self' }, { kind: 'gainSurge', count: 1, who: 'triggeringAlly' }]);
    assert.equal(t.offer, true);
  });
});

describe('D-LEADERS — Strength in Numbers: a save bonus equal to the allies adjacent to the gatekeeper', () => {
  it('compiles to a radius-1 ally aura whose save bonus is counted at the roll (no builder claim, no hand switch)', () => {
    const c = compileFeature({ id: 'sin', name: 'Strength in Numbers', kind: 'pathFeature', text: SIN, level: 11, hasBuilderRules: true } as never, { level: 11, abilities: AB, className: 'paladin' } as never);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.equal(c.auras.length, 1);
    assert.equal(c.auras[0].radius, 1);
    assert.deepEqual(c.auras[0].effects, { filter: 'ally', saveBonusPer: 'ownerAdjacentAllies' });
  });
  it('two allies beside the gatekeeper: he and each of them save at +2; an ally two squares off gets nothing; alone he gets +0', () => {
    const aura = compileFeature({ id: 'sin', name: 'Strength in Numbers', kind: 'pathFeature', text: SIN, level: 11 } as never, { level: 11, abilities: AB, className: 'paladin' } as never).auras;
    const state = createEncounter({ seed: 1, battlefield: arena(12, 12), objects: [], options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
      combatants: [
        pc('gate', { pos: { x: 5, y: 5, elev: 0 }, auras: aura }),
        pc('left', { pos: { x: 4, y: 5, elev: 0 } }),
        pc('right', { pos: { x: 6, y: 6, elev: 0 } }),
        pc('far', { pos: { x: 8, y: 5, elev: 0 } }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 } }),
      ] } as EncounterSetup);
    const ctx = new Ctx(state, (() => 1) as never, 0);
    assert.equal(zoneSaveBonusFor(ctx, state.combatants.gate), 2);
    assert.equal(zoneSaveBonusFor(ctx, state.combatants.left), 2);
    assert.equal(zoneSaveBonusFor(ctx, state.combatants.right), 2);
    assert.equal(zoneSaveBonusFor(ctx, state.combatants.far), 0);
    assert.equal(zoneSaveBonusFor(ctx, state.combatants.orc), 0, 'never an enemy');
    state.combatants.left.pos = { x: 1, y: 1, elev: 0 };
    state.combatants.right.pos = { x: 1, y: 3, elev: 0 };
    assert.equal(zoneSaveBonusFor(new Ctx(state, (() => 1) as never, 0), state.combatants.gate), 0, 'alone: no bonus');
  });
});
