/**
 * Lane 2 adversarial probe — 0.8.314 claim 4 (Guardian's Counter's `becomeTarget`/`redirectToMe`: the swing is
 * re-aimed and re-judged against the GUARDIAN's own defence — packages/shared/src/combat/engine/attack.ts).
 *
 * Run: npx tsx --test packages/shared/tests/combat/probe-0.8.314-lane2-redirect.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, pc, power, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { Command, PowerDef } from '../../src/combat/index.js';

function compile(name: string, fields: Record<string, string>, level: number, className: string): PowerDef {
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className, level,
    target: fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null,
    effectLine: fields.Effect ?? null,
    triggerLine: fields.Trigger ?? null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'],
  } as unknown as PcPowerInput;
  return (compilePcPower(input, { level, abilities: { str: 16, con: 12, dex: 16, int: 10, wis: 14, cha: 10 }, className } as never) as { def: PowerDef }).def;
}

const GUARDIANS_COUNTER: Record<string, string> = {
  Level: '1',
  Effect: 'You and the ally shift up to 2 squares as a free action, swapping positions. You become the target of the triggering attack, in place of the ally. After the attack is resolved, you can make a basic attack against the attacker.',
  Trigger: 'An ally within 2 squares of you is hit by an attack and you are not included in the attack.',
  Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter',
};

function table(glintAc: number, vultryxAc: number, hit: PowerDef['hit'] = [{ kind: 'damage', damage: { dice: '1d8', type: [] } }]) {
  const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
  const glint = pc('glint', { name: 'Glint', level: 3, powers: [mba(8), def], pos: cell(3, 3), defenses: { ac: glintAc, fort: 16, ref: 13, will: 12 } });
  const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), defenses: { ac: vultryxAc, fort: 14, ref: 13, will: 12 } });
  const barulg = monster('barulg', {
    name: 'Barulg', pos: cell(5, 3),
    powers: [power({
      name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit,
    })],
  });
  const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, barulg] }));
  r.start(); r.untilTurn('barulg');
  return r;
}

// ── 4(a): the swing would have hit the ally (AC 14) but misses the guardian's own AC 21 ───────────────────

describe('0.8.314 claim 4(a) — the roll hits the ally\'s AC but misses the guardian\'s own (higher) AC', () => {
  it('miss against the guardian, ally takes 0, no conditions land on either', () => {
    const r = table(21, 14, [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'condition', condition: 'dazed', who: 'target', duration: { kind: 'saveEnds' } }]);
    r.d20(15); // 15+5=20: hits Vultryx's 14, misses Glint's 21
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    const onGlint = evs(events, 'AttackResolved').find(x => x.targetId === 'glint');
    assert.ok(onGlint, 'the redirected swing resolved against Glint');
    assert.equal(onGlint!.defenseValue, 21);
    assert.equal(onGlint!.outcome, 'miss');
    assert.equal(r.at('glint').hp, r.at('glint').maxHp, 'the guardian took 0');
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'the ally took 0');
    assert.equal(r.at('glint').conditions.length, 0, 'no dazed on the guardian from a miss');
    assert.equal(r.at('vultryx').conditions.length, 0, 'and none landed on the ally either — the swing never touched her');
  });
});

// ── 4(b): the roll would ALSO have hit the guardian — damage and on-hit conditions land on the guardian ───

describe('0.8.314 claim 4(b) — a roll that clears BOTH ACs: damage and the on-hit condition land on the guardian', () => {
  it('the guardian takes the damage and the dazed condition; the ally is untouched', () => {
    const r = table(14, 14, [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'condition', condition: 'dazed', who: 'target', duration: { kind: 'saveEnds' } }]);
    r.d20(15); // 15+5=20 clears both AC 14s
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    const onGlint = evs(events, 'AttackResolved').find(x => x.targetId === 'glint');
    assert.ok(onGlint && onGlint.outcome === 'hit', 'the redirected swing hit the guardian');
    assert.ok(r.at('glint').hp < r.at('glint').maxHp, 'the guardian took the damage');
    assert.ok(r.at('glint').conditions.some(c => c.kind === 'dazed'), 'the on-hit condition landed on the guardian');
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'the ally took nothing');
    assert.equal(r.at('vultryx').conditions.length, 0, 'and no condition landed on the ally');
  });
});

// ── 4(c): a burst hitting the ally AND a different PC — only the ally's own slot redirects ─────────────────

describe('0.8.314 claim 4(c) — a burst that also hits a second, unrelated PC leaves that PC\'s own result alone', () => {
  it('only the guardian\'s ally redirects; the third PC in the same burst resolves normally, untouched by the swap', () => {
    const def = compile("Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    // NOTE: `filterOk`'s range filter for allyHit/allyAttacked measures to the ATTACKER, not the hit ally (see
    // claim 3(d) — a real, pre-existing bug this probe suite also caught independently). To get the trigger to
    // fire at all under that bug, Barulg must stand within 2 of Glint too, which puts Glint himself inside the
    // burst's own radius — so Glint legitimately takes a SEPARATE, direct hit from this same burst besides the
    // redirected one. The assertions below key off `AttackRedirected` and Third's own row, not a raw count of
    // "resolutions naming Glint" (which is 2 here for an unrelated, legitimate reason).
    const glint = pc('glint', { name: 'Glint', level: 3, powers: [mba(8), def], pos: cell(3, 3), defenses: { ac: 30, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3), defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const third = pc('third', { name: 'Third', level: 3, powers: [mba(8)], pos: cell(4, 4), defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    // Coverage batch 3b: "… AND YOU ARE NOT INCLUDED IN THE ATTACK" is read now (`onlyIfNotIncludingMe`) — with Glint inside
    // the burst the counter is not his to use. Barulg stands where the burst holds Vultryx and Third and not Glint (the
    // range has been measured to the ally since 0.8.314, so Barulg need not stand within 2 of Glint).
    const barulg = monster('barulg', {
      name: 'Barulg', pos: cell(6, 5),
      powers: [power({
        name: 'Burst', kind: 'attack', area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'close' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, third, barulg] }));
    r.start(); r.untilTurn('barulg');
    // Generously queued: the burst's own rolls, the redirected swing (which reuses the original roll, not a
    // fresh one), AND Glint's free follow-up basic attack against Barulg all draw from this same queue, and
    // the exact consumption order is an engine internal — starving it produces an unscripted natural (seen as
    // a spurious `autoMiss` while developing this probe).
    r.d20(15, 15, 15, 15, 15, 15);
    r.die(8, 5, 5, 5, 5);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx', 'third'] } as Command);
    // Vultryx (the guardian's ally): redirected, took 0.
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'Vultryx is protected');
    const redirects = evs(events, 'AttackRedirected');
    assert.equal(redirects.length, 1, 'exactly one redirect — Vultryx\'s slot only');
    assert.equal(redirects[0].fromId, 'vultryx');
    assert.equal(redirects[0].toId, 'glint');
    // Third (an unrelated PC in the same burst, not the guardian's protected ally): resolves on her own AC, untouched by the swap.
    assert.ok(r.at('third').hp < r.at('third').maxHp, 'Third was hit on her own terms, independent of the redirect');
    const thirdResolved = evs(events, 'AttackResolved').filter(x => x.targetId === 'third');
    assert.equal(thirdResolved.length, 1, 'exactly one resolution for Third, judged against her own AC 14');
    assert.equal(thirdResolved[0].defenseValue, 14);
    assert.ok(!redirects.some(x => x.fromId === 'third'), 'Third\'s own slot was never redirected');
  });
});

// ── 4(d): the event stream carries exactly one AttackResolved for the redirected swing, naming the guardian ─

describe('0.8.314 claim 4(d) — exactly one AttackResolved for the redirected swing, and the log row names the guardian', () => {
  it('one AttackResolved with targetId=glint (not two, not one still naming vultryx)', () => {
    const r = table(21, 14);
    r.d20(15);
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    // The main swing's own resolutions (excluding Glint's own free follow-up basic attack against Barulg, which
    // is a SEPARATE attackId and would otherwise pollute this count).
    const mainAttackId = evs(events, 'AttackDeclared').find(x => x.targetIds.includes('vultryx'))!.attackId;
    const resolvedForThisSwing = evs(events, 'AttackResolved').filter(x => x.attackId === mainAttackId);
    assert.equal(resolvedForThisSwing.length, 1, `exactly one resolution for the redirected swing: ${JSON.stringify(resolvedForThisSwing.map(x => x.targetId))}`);
    assert.equal(resolvedForThisSwing[0].targetId, 'glint', 'the one resolution names the guardian, not the ally');
  });
});
