/**
 * 0.8.318 (round 3) — the ranger's beast lines.
 *
 *  - " Beast: If your companion is a bear, a snake, or a wolf, the secondary attack deals extra damage equal to your
 *    Wisdom modifier." (30 cards) was neither read nor reported. It is keyed to the kind of the beast the hero has
 *    (`PcPowerCtx.beastKind`, the seated ranger beast's name): not one of the kinds named, the line is not this hero's;
 *    unknown, it is reported whole. The extra-damage shape is read (the RANGER's Wisdom modifier, baked from the
 *    sheet); every other rider is reported whole.
 *  - "the target grants combat advantage to your beast companion" (Two-Beast Strike, Pack Runner Assault) was a grant
 *    to everyone, the beast noted; it is the companion's alone now ("for the secondary attack" = that one attack).
 *  - "If the primary attack bloodied the target, the beast gains combat advantage for the secondary attack."
 *    (Huntmaster's Mauling) is hung on the primary's Hit and Miss lines, before the beast swings.
 *  - "You do not expend this power." on Two-Beast Strike's secondary Miss line: the card is kept when the beast misses.
 * Card text: prod (2026-09-24), same as the 2026-09-08 snapshot.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-beast-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, longsword, mba, monster, pc, runner, type Effect } from './harness.js';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { grantsCombatAdvantage } from '../../src/combat/conditions.js';
import type { AbilityKey, PowerDef } from '../../src/combat/types.js';

const RANGER: Record<AbilityKey, number> = { str: 18, con: 12, dex: 14, int: 10, wis: 16, cha: 8 };

function compile(name: string, f: Record<string, string>, level: number, beastKind?: string): { def: PowerDef; notes: string[] } {
  const attackLine = f['Primary Attack'] ?? f.Attack ?? null;
  const input = {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, level,
    usage: f['Power Usage'], usageRaw: f['Power Usage'], actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
    keywords: (f.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className: 'Ranger',
    target: f.Target ?? null, attackLine, hitLine: f.Hit ?? null, missLine: f.Miss ?? null, effectLine: f.Effect ?? null,
    triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, ...stageLinesFrom(f),
    computedAttackBonus: attackLine ? 30 : null, computedDamageExpression: null, targetDefense: 'AC', type: f['Power Type'],
  } as unknown as PcPowerInput;
  const out = compilePcPower(input, { level, abilities: RANGER, weaponDieExpr: '1d8', ...(beastKind ? { beastKind } : {}) });
  return { def: out.def, notes: out.notAutomated };
}

const HUNTMASTER = {
  Hit: '2[W] + Strength modifier damage.', ' Hit': "5[B] + beast's Strength modifier damage.", Miss: 'Half damage.', ' Miss': 'Half damage.',
  ' Beast': 'If your companion is a bear, a snake, or a wolf, the secondary attack deals extra damage equal to your Wisdom modifier.',
  Effect: 'Your beast companion makes a secondary attack against the target. If the primary attack bloodied the target, the beast gains combat advantage for the secondary attack.',
  Target: 'One creature', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action',
  'Attack Type': 'Melee weapon (beast 1)', 'Power Usage': 'Daily', 'Primary Attack': 'Strength vs. AC', ' Secondary Attack': "Beast's attack bonus vs. AC",
};
const TWO_BEAST = {
  Hit: '1[W] + Strength modifier damage, and the target grants combat advantage to your beast companion until the end of your next turn.',
  ' Hit': "3[B] + beast's Strength modifier damage.", ' Miss': 'You do not expend this power.',
  Effect: 'Your beast makes a secondary attack against the target.', Target: 'One creature', Keywords: 'Beast, Martial, Weapon',
  'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon (beast 1)', 'Power Usage': 'Encounter',
  'Primary Attack': 'Strength vs. AC', ' Secondary Attack': "Beast's attack bonus vs. AC",
};
const KNOCKDOWN = {
  Hit: '1[W] + Strength modifier damage, and you push the target 1 square.', ' Beast': 'If your companion is a bear, a boar, a cat, or a raptor, you instead push the target 2 squares.',
  Target: 'One creature', Keywords: 'Beast, Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action',
  'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter', Attack: 'Strength vs. AC',
};
const extras = (list: Effect[]): number[] => list.filter((e): e is Extract<Effect, { kind: 'damage' }> => e.kind === 'damage' && !!e.damage.extra).map(e => e.damage.flat ?? 0);

describe('0.8.318 (round 3) — the " Beast" line is keyed to the hero\'s beast', () => {
  it('a wolf (named): the secondary attack deals the ranger\'s Wisdom modifier extra; nothing is left to note', () => {
    const { def, notes } = compile("Huntmaster's Mauling", HUNTMASTER, 29, 'Wolf');
    assert.deepEqual(extras(def.secondary!.hit), [3], 'Wisdom 16 → +3, on the beast\'s own swing');
    assert.deepEqual(extras(def.hit), [], 'not on the ranger\'s attack');
    assert.ok(!notes.some(n => /^Beast:/.test(n)), notes.join(' | '));
  });

  it('a cat (not named): the line is not this hero\'s — nothing applies and nothing is owed', () => {
    const { def, notes } = compile("Huntmaster's Mauling", HUNTMASTER, 29, 'Cat');
    assert.deepEqual(extras(def.secondary!.hit), []);
    assert.ok(!notes.some(n => /^Beast:/.test(n)));
  });

  it('no beast known: the line is reported whole', () => {
    const { def, notes } = compile("Huntmaster's Mauling", HUNTMASTER, 29);
    assert.deepEqual(extras(def.secondary!.hit), []);
    assert.ok(notes.includes('Beast: If your companion is a bear, a snake, or a wolf, the secondary attack deals extra damage equal to your Wisdom modifier'));
  });

  it('"snake" is the serpent; an "instead" push is the printed push, farther (0.8.318 owed round — it was reported whole)', () => {
    assert.deepEqual(extras(compile("Huntmaster's Mauling", HUNTMASTER, 29, 'Serpent').def.secondary!.hit), [3]);
    const k = compile('Knockdown Pounce', KNOCKDOWN, 13, 'Bear');
    assert.ok(!k.notes.some(n => /^Beast:/.test(n)), k.notes.join(' | '));
    const pushes = k.def.hit.filter((e): e is Extract<Effect, { kind: 'forcedMove' }> => e.kind === 'forcedMove');
    assert.deepEqual(pushes.map(e => [e.move, e.squares]), [['push', 2]], 'one push, of 2 squares');
    const wolf = compile('Knockdown Pounce', KNOCKDOWN, 13, 'Wolf').def.hit.find((e): e is Extract<Effect, { kind: 'forcedMove' }> => e.kind === 'forcedMove');
    assert.equal(wolf?.squares, 1, 'a wolf is not named: the printed 1 square');
  });
});

describe('0.8.318 (round 3) — the beast\'s combat advantage and Two-Beast Strike\'s refund', () => {
  it('compile: the grant is the companion\'s alone; the secondary\'s Miss line keeps the card', () => {
    const { def, notes } = compile('Two-Beast Strike', TWO_BEAST, 27, 'Wolf');
    assert.deepEqual(notes, []);
    assert.ok(def.hit.some(e => e.kind === 'grantCA' && e.to === 'companion' && e.duration === 'eont'));
    assert.equal(def.notExpended, 'secondaryMiss');
    assert.ok(!def.secondary!.miss.some(e => e.kind === 'notExpended'), 'the stage no longer carries it');
    const h = compile("Huntmaster's Mauling", HUNTMASTER, 29, 'Wolf').def;
    const hung = (list: Effect[]) => list.find((e): e is Extract<Effect, { kind: 'when' }> => e.kind === 'when' && e.predicate.kind === 'target.isBloodied');
    assert.ok(hung(h.hit) && hung(h.miss), 'on the Hit and the Miss line both');
    assert.deepEqual(hung(h.hit)!.then, [{ kind: 'grantCA', duration: 'thisTurn', who: 'target', to: 'companion', once: true }]);
  });

  function table(def: PowerDef, boarHp = 300) {
    const wolf = monster('wolf', {
      name: 'Wolf', side: 'party', controller: 'host', pos: { x: 6, y: 4, elev: 0 }, maxHp: 80, abilities: { str: 16, con: 14, dex: 14, int: 2, wis: 12, cha: 6 },
      companion: { kind: 'beast', acts: 'ownersTurn', label: 'Wolf' } as never, powers: [mba(10, '1d8+3', { id: 'pw-wolf-bite', name: 'Bite' })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 27, abilities: RANGER, maxHp: 200, weapon: longsword, powers: [def], companions: [wolf] } as never),
        monster('boar', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: boarHp, defenses: { ac: 20, fort: 20, ref: 20, will: 20 } }),
      ],
    }));
    r.start();
    return r;
  }

  it('the target grants combat advantage to the wolf, not to the ranger; the wolf missing keeps the card', () => {
    const def = compile('Two-Beast Strike', TWO_BEAST, 27, 'Wolf').def;
    const r = table(def);
    r.d20(15, 1);   // the ranger hits; the wolf rolls a natural 1
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const boar = r.at('boar');
    assert.ok(grantsCombatAdvantage(boar, 'melee', true, r.at('wolf')).length > 0, 'the wolf has combat advantage against it');
    assert.deepEqual(grantsCombatAdvantage(boar, 'melee', true, r.at('ranger')), [], 'the ranger does not');
    const wolfSwing = evs(events, 'AttackResolved').find(s => s.attackerId === 'wolf');
    assert.ok(wolfSwing && (wolfSwing.outcome === 'miss' || wolfSwing.outcome === 'autoMiss'), `the wolf missed: ${wolfSwing?.outcome}`);
    assert.ok(evs(events, 'PowerRecharged').some(p => p.powerId === def.id && p.reason === 'notExpended'), 'kept');
    assert.equal(r.at('ranger').powers.find(p => p.def.id === def.id)!.expended, false);
  });

  it('the wolf hitting spends the card as usual', () => {
    const def = compile('Two-Beast Strike', TWO_BEAST, 27, 'Wolf').def;
    const r = table(def);
    r.d20(15, 19);
    r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    assert.equal(r.at('ranger').powers.find(p => p.def.id === def.id)!.expended, true);
  });

  it('Huntmaster\'s Mauling: a primary hit that bloodies the target gives the wolf combat advantage for its swing, spent by it', () => {
    const def = compile("Huntmaster's Mauling", HUNTMASTER, 29, 'Wolf').def;
    const r = table(def, 200);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'boar', hp: 110 });
    r.d20(15, 15);
    r.die(8, 8, 8);   // 2[W] = 16, + Strength: the boar (110, bloodied at 100) is bloodied by the ranger's swing
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: def.id, targetIds: ['boar'] });
    const boar = r.at('boar');
    assert.ok(!boar.status.dead, `standing: ${boar.hp}`);
    const wolfSwing = evs(events, 'AttackResolved').find(s => s.attackerId === 'wolf');
    assert.ok(wolfSwing, 'the wolf swung');
    assert.equal(wolfSwing!.ca, true, 'with combat advantage');
    assert.ok(!boar.conditions.some(c => c.kind === 'grantingAdvantage' && c.data?.oneUse), 'the grant is spent by that swing');
  });
});
