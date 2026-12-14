/**
 * 0.8.314 — the Sep 20 engine riders (a user's veteran L3 run, a user's
 * veteran L7 run, a user's two-player adventurer run).
 *
 *  1. gCCNA75FaaVnTPzTAOhn — "the crit bonus (1d6) seems to not have been applied … the chat message tells
 *     16 force damage, but the roll says 1d10+5 → [10] = 15". The die WAS rolled (it came up 1); the roll
 *     text printed the dice alone, so a magic weapon used as a bard's implement looked like it carried no
 *     Critical line at all. Pinned here: the weapon-as-implement crit dice fire, and the log says so.
 *  2. gCCNA75FaaVnTPzTAOhn — "Impelling Force only slid the enemy 1 square (without letting me choose),
 *     while it should have been 5". "A space adjacent to ONE OF YOUR ALLIES" was measured from the SLID
 *     CREATURE's allies — the nearest other monster — so the slide stopped one square away and asked nobody.
 *  3. KSDt0oCwMGokTBjSuipS — "the sliding movement was mandatory, while forced movement distances are always
 *     a maximum". RC p.211: the mover may move the target fewer squares, including none.
 *  4. HkEq9PjBKMfzjxDPZz3p — Disruptive Strike offered to a sword-armed ranger against a creature three
 *     squares away, and accepting it spent the encounter power on a refusal.
 *  5. FbFBvDVxxEyd81zrnLbB — "Damage from Two-Weapon Fighting seems to not apply (at least, in the log)".
 *     It did apply (the row read "1d8 → [7] = 7" beside 8 damage); nothing named the flat +1.
 *  7. Report #2 — Guardian's Counter swapped nobody and retargeted nothing.
 *  8. GApIPzRcZfoYiKwtETve — Angelic Alacrity's pre-attack shift: "the grid would light up, but then not
 *     move him". The engine half is pinned here (a legal square moves the token, the mover's OWN square is
 *     the "stay put" answer); the client half — a press on your own token answered the window with that
 *     square before the drag could start — is in tests/unit/vtt-move-windows-20260920.test.ts.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.314-engine-riders.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { combatLogFromEvents } from '../../src/combat/logEntries.js';
import type { Command, PowerDef, WeaponInfo } from '../../src/combat/index.js';

const BARD = { str: 10, con: 13, dex: 12, int: 14, wis: 11, cha: 20 };

function compile(id: string, name: string, fields: Record<string, string>, level: number, className = 'bard'): PowerDef {
  const input = {
    id, name,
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
  return (compilePcPower(input, { level, abilities: BARD, className } as never) as { def: PowerDef }).def;
}

/** Impelling Force (ID_FMP_POWER_4993), the card exactly as prod carries it. */
const IMPELLING_FORCE: Record<string, string> = {
  Hit: '1d10 + Charisma modifier force damage, and you slide the target 5 squares to a space adjacent to one of your allies.',
  Level: '3', Attack: 'Charisma vs. Fortitude', Target: 'One creature',
  Keywords: 'Arcane, Force, Implement', 'Power Type': 'Attack',
  'Action Type': 'Standard action', 'Attack Type': 'Ranged 10', 'Power Usage': 'Encounter',
};

/** Majestic Word's Effect line — the slide that was mandatory (ID_FMP_POWER_2339). */
const MAJESTIC_WORD: Record<string, string> = {
  'Power Usage': 'Encounter', 'Action Type': 'Minor Action', 'Attack Type': 'Close burst 5',
  'Power Type': 'Feature', Keywords: 'Arcane, Healing', Target: 'You or one ally in burst',
  Effect: 'The target can spend a healing surge and regain additional hit points equal to your Charisma modifier. You also slide the target 1 square.',
};

/** Guardian's Counter (ID_FMP_POWER_14149). */
const GUARDIANS_COUNTER: Record<string, string> = {
  Level: '1',
  Effect: 'You and the ally shift up to 2 squares as a free action, swapping positions. You become the target of the triggering attack, in place of the ally. After the attack is resolved, you can make a basic attack against the attacker.',
  Trigger: 'An ally within 2 squares of you is hit by an attack and you are not included in the attack.',
  Keywords: 'Martial', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter',
};

/** Disruptive Strike (ID_FMP_POWER_1416) — the ranger's interrupt on the attacking creature. */
const DISRUPTIVE_STRIKE: Record<string, string> = {
  Hit: '1[W] + Strength modifier damage.',
  Level: '3', Attack: 'Strength vs. AC', Target: 'The attacking creature',
  Trigger: 'You or an ally is attacked by a creature',
  Keywords: 'Martial, Weapon', 'Power Type': 'Attack', 'Action Type': 'Immediate Interrupt',
  'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter',
};

/** The Harmonic Songblade +1 (ID_FMP_MAGIC_ITEM_6042): a bard's weapon AND its implement. */
const songblade: WeaponInfo = {
  name: 'Harmonic Songblade +1', dieExpr: '1d8', groups: ['heavy blade', 'light blade'],
  properties: [], enhancement: 1, critDieExpr: '1d6',
};

// ── 1 + 5: what the roll text says ───────────────────────────────────────

describe('0.8.314 — a magic weapon used as an implement rolls its Critical line, and the log says so', () => {
  /** Rest the bard, songblade in hand, with an implement power and one monster to crit. */
  function table(): Runner {
    const def = compile('pw-if', 'Impelling Force', IMPELLING_FORCE, 3);
    const bard = pc('bard', { name: 'Rest', level: 3, abilities: BARD, weapon: songblade, powers: [mba(7), def], pos: cell(2, 2) });
    const ally = pc('ally', { name: 'Rahk', level: 3, powers: [mba(7)], pos: cell(3, 2) });
    const orc = monster('orc', { name: 'Brain in a Broken Jar', pos: cell(8, 8), defenses: { ac: 17, fort: 5, ref: 13, will: 12 } });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [bard, ally, orc] }));
    r.start();
    r.untilTurn('bard');
    return r;
  }

  it('the crit dice are rolled for an implement power swung with a weapon-as-implement', () => {
    const r = table();
    const def = r.at('bard').powers.find(p => p.def.name === 'Impelling Force')!.def;
    r.d20(20);            // a critical hit
    r.die(6, 1);          // the songblade's Critical line: +1d6 per plus → 1
    const events = r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['orc'] } as Command);
    const crit = evs(events, 'RollMade').filter(x => x.kind === 'critDice');
    assert.equal(crit.length, 1, 'the item\'s Critical line rolled exactly once');
    assert.equal(crit[0].expr, '1d6');
    const dealt = ev(events, 'DamageApplied');
    // 1d10 maximised (10) + Charisma modifier (5) + the crit die (1).
    assert.equal(dealt.amount, 16);
  });

  it('the log row names the crit dice beside the dice, with the running total', () => {
    const r = table();
    const def = r.at('bard').powers.find(p => p.def.name === 'Impelling Force')!.def;
    r.d20(20); r.die(6, 1);
    const events = r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['orc'] } as Command);
    const rows = combatLogFromEvents(r.state, events);
    const row = rows.map(x => x.entry).find(e => e.power?.name === 'Impelling Force');
    assert.ok(row, 'the swing has a log row');
    const roll = row!.targets?.[0]?.roll ?? '';
    assert.match(roll, /^1d10\+5 → \[10\] = 15/, `the dice lead: ${roll}`);
    assert.match(roll, /crit \+1d6 → \[1\] = 16/, `the crit dice follow, with the total: ${roll}`);
  });

  it('a flat damage bonus is named too (Two-Weapon Fighting\'s +1 was in the total and nowhere in the text)', () => {
    const twinStrike = power({
      name: 'Twin Strike', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 8, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    });
    const ranger = pc('ranger', {
      name: 'Nathanähël', level: 3, powers: [twinStrike], pos: cell(2, 2),
      modifiers: [{ source: 'Two-Weapon Fighting', applies: 'damage', type: 'feat', value: 1, predicate: { kind: 'self.wielding', what: 'twoWeapons' } }],
      offHand: { name: 'Short sword', dieExpr: '1d6', groups: ['light blade'], properties: ['off-hand'] },
    });
    const orc = monster('orc', { pos: cell(3, 2), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({ battlefield: arena(), combatants: [ranger, orc] }));
    r.start(); r.untilTurn('ranger');
    r.d20(15); r.die(8, 7);
    const events = r.do({ type: 'UsePower', actorId: 'ranger', powerId: twinStrike.id, targetIds: ['orc'] } as Command);
    assert.equal(ev(events, 'DamageApplied').amount, 8, 'the feat\'s +1 lands on the roll');
    const rows = combatLogFromEvents(r.state, events);
    const roll = rows.map(x => x.entry).find(e => e.power?.name === 'Twin Strike')?.targets?.[0]?.roll ?? '';
    assert.match(roll, /1d8 → \[7\] = 7, \+1 Two-Weapon Fighting = 8/, `the flat bonus is named: ${roll}`);
  });
});

describe('0.8.314 — each row keeps its OWN extras', () => {
  /** Weapon Focus's flat +2 on every swing, so each row has a bonus to misplace. */
  const focus = { source: 'Weapon Focus', applies: 'damage' as const, type: 'feat' as const, value: 2, predicate: { kind: 'always' as const } };

  it('a two-swing card gives each swing its own bonus line, and neither row is left blank', () => {
    const twoSwings = power({
      name: 'Jaws of the Wolf', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature', attacksPerTarget: 2 },
      attack: { vs: 'ac', bonus: 10, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
    });
    const hero = pc('hero', { name: 'Hew', powers: [twoSwings], pos: cell(2, 2), modifiers: [focus] });
    const orc = monster('orc', { pos: cell(3, 2), maxHp: 90, defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({ battlefield: arena(), combatants: [hero, orc] }));
    r.start(); r.untilTurn('hero');
    r.d20(15, 16);
    r.die(8, 5, 6);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: twoSwings.id, targetIds: ['orc'] } as Command);
    const row = combatLogFromEvents(r.state, events).map(x => x.entry).find(e => e.power?.name === 'Jaws of the Wolf');
    assert.ok(row, 'the card has a log row');
    const rolls = (row!.targets ?? []).map(t => t.roll);
    assert.equal(rolls.length, 2, 'one row per swing');
    for (const [i, text] of rolls.entries()) {
      assert.ok(text, `swing ${i + 1} has its dice`);
      assert.equal((text!.match(/Weapon Focus/g) ?? []).length, 1, `swing ${i + 1} names its bonus once: ${text}`);
    }
    assert.equal(rolls[0], '1d8 → [5] = 5, +2 Weapon Focus = 7');
    assert.equal(rolls[1], '1d8 → [6] = 6, +2 Weapon Focus = 8');
  });

  it('a burst that catches two creatures — one of them a crit — keeps the crit dice on that row alone', () => {
    const burst = power({
      name: 'Thunder Wave', keywords: ['implement'], kind: 'attack',
      area: { kind: 'closeBurst', size: 2 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 10, kind: 'close' },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['thunder'] } }],
    });
    const wand: WeaponInfo = { name: 'Wand +1', dieExpr: '1d4', groups: [], properties: [], enhancement: 1, critDieExpr: '1d6', isImplement: true };
    const hero = pc('hero', { name: 'Zap', powers: [burst], pos: cell(4, 4), weapon: wand, modifiers: [focus] });
    const a = monster('a', { name: 'Kobold A', pos: cell(5, 4), maxHp: 40, defenses: { ac: 15, fort: 15, ref: 10, will: 12 } });
    const b = monster('b', { name: 'Kobold B', pos: cell(3, 4), maxHp: 40, defenses: { ac: 15, fort: 15, ref: 10, will: 12 } });
    const r = runner(encounter({ battlefield: arena(), combatants: [hero, a, b] }));
    r.start(); r.untilTurn('hero');
    r.d20(20, 12);        // the first target is a critical hit, the second an ordinary one
    r.die(6, 4, 3);       // the crit die, then the shared burst roll
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: burst.id, targetIds: [] } as Command);
    const row = combatLogFromEvents(r.state, events).map(x => x.entry).find(e => e.power?.name === 'Thunder Wave');
    assert.ok(row, 'the burst has a log row');
    const rows = row!.targets ?? [];
    assert.equal(rows.length, 2, 'one row per creature caught');
    for (const t of rows) assert.ok(t.roll, `${t.name} has its dice, not undefined`);
    const crit = rows.find(t => t.outcome === 'crit');
    const plain = rows.find(t => t.outcome !== 'crit');
    assert.ok(crit && plain, 'one crit and one ordinary hit');
    assert.match(crit!.roll!, /crit \+1d6/, `the crit keeps the item's dice: ${crit!.roll}`);
    assert.doesNotMatch(plain!.roll!, /crit \+/, `the ordinary hit borrowed none of them: ${plain!.roll}`);
    assert.equal((crit!.roll!.match(/Weapon Focus/g) ?? []).length, 1, `one bonus line: ${crit!.roll}`);
    assert.equal((plain!.roll!.match(/Weapon Focus/g) ?? []).length, 1, `one bonus line: ${plain!.roll}`);
  });
});

// ── 2: Impelling Force's slide ───────────────────────────────────────────

describe('0.8.314 — "slide the target 5 squares to a space adjacent to one of your allies"', () => {
  it('compiles to 5 squares with the ally destination', () => {
    const def = compile('pw-if', 'Impelling Force', IMPELLING_FORCE, 3);
    const slide = def.hit.find(e => e.kind === 'forcedMove') as Extract<typeof def.hit[number], { kind: 'forcedMove' }>;
    assert.ok(slide, 'the hit line carries a forced move');
    assert.equal(slide.move, 'slide');
    assert.equal(slide.squares, 5);
    assert.equal(slide.destination, 'adjacentToAlly');
  });

  it('the allies are the ATTACKER\'s, and the seat picks among the squares that reach one', () => {
    const def = compile('pw-if', 'Impelling Force', IMPELLING_FORCE, 3);
    // The bard at 2,2; its ally across the room at 9,2; the target at 6,2 with a monster friend beside it.
    const bard = pc('bard', { name: 'Rest', level: 3, abilities: BARD, weapon: songblade, controller: 'player:host1', powers: [mba(7), def], pos: cell(2, 2) });
    const ally = pc('ally', { name: 'Rahk', level: 3, powers: [mba(7)], pos: cell(9, 2) });
    const jar = monster('jar', { name: 'Brain in a Broken Jar', pos: cell(6, 2), defenses: { ac: 17, fort: 5, ref: 13, will: 12 } });
    const friend = monster('friend', { name: 'Crystal Stalker', pos: cell(5, 4) });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [bard, ally, jar, friend],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('bard');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['jar'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination', 'the seat is asked where the slide lands');
    assert.equal(d.squares, 5, 'five squares, not one');
    assert.ok(d.candidates.length > 0);
    // Every offered square leaves the target beside the BARD's ally, never beside the other monster.
    for (const c of d.candidates) {
      const toAlly = Math.max(Math.abs(c.x - 9), Math.abs(c.y - 2));
      assert.equal(toAlly, 1, `${c.x},${c.y} is adjacent to Rahk`);
    }
    // And the slide really carries it there.
    const pick = d.candidates[0];
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'bard', decisionId: d.id, cell: pick } as Command);
    assert.deepEqual({ x: r.at('jar').pos.x, y: r.at('jar').pos.y }, { x: pick.x, y: pick.y });
  });
});

// ── 3: forced movement is up to the printed distance ─────────────────────

describe('0.8.314 — my own slide, push or pull may be taken short, or not at all', () => {
  function bardTable(def: PowerDef): Runner {
    const bard = pc('bard', { name: 'Rest', level: 3, abilities: BARD, controller: 'player:host1', maxHp: 50, surges: 8, surgeValue: 12, powers: [mba(7), def], pos: cell(3, 3) });
    const ally = pc('ally', { name: 'Rahk', level: 3, maxHp: 60, surges: 8, surgeValue: 15, powers: [mba(7)], pos: cell(4, 3) });
    const orc = monster('orc', { pos: cell(9, 9) });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [bard, ally, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('bard');
    return r;
  }

  it('Majestic Word\'s slide can be declined, and the healing still lands', () => {
    const def = compile('pw-mw', 'Majestic Word', MAJESTIC_WORD, 3);
    const r = bardTable(def);
    r.at('ally').hp = 20;
    r.do({ type: 'UsePower', actorId: 'bard', powerId: def.id, targetIds: ['ally'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination');
    assert.equal(d.canDecline, true, 'the window offers "leave it where it is"');
    const before = { x: r.at('ally').pos.x, y: r.at('ally').pos.y };
    assert.ok(r.at('ally').hp > 20, 'the surge was already spent before the slide window');
    const res = r.tryDo({ type: 'ChooseForcedMoveDestination', actorId: 'bard', decisionId: d.id, decline: true } as Command);
    assert.equal(res.legality.legal, true, res.legality.reasons.join('; '));
    assert.deepEqual({ x: r.at('ally').pos.x, y: r.at('ally').pos.y }, before, 'Rahk stands where he was');
  });

  it('a push of 3 can stop at 2 — every distance from 1 to N is offered', () => {
    const push3 = power({
      name: 'Shove', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'melee' },
      hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }, { kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
    });
    const hero = pc('hero', { controller: 'player:host1', powers: [push3], pos: cell(3, 3) });
    const orc = monster('orc', { pos: cell(4, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: push3.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination');
    assert.ok(d && d.kind === 'forcedMoveDestination');
    assert.equal(d.squares, 3);
    assert.ok(d.candidates.some(c => c.x === 5 && c.y === 3), 'one square of push is offered');
    assert.ok(d.candidates.some(c => c.x === 6 && c.y === 3), 'two squares are offered');
    assert.ok(d.candidates.some(c => c.x === 7 && c.y === 3), 'and the full three');
    r.do({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, cell: { x: 6, y: 3 } } as Command);
    assert.deepEqual({ x: r.at('orc').pos.x, y: r.at('orc').pos.y }, { x: 6, y: 3 }, 'it stopped at two');
  });

  it('a decline is refused on a window that never offered one', () => {
    const push3 = power({
      name: 'Shove', keywords: ['weapon'], kind: 'attack',
      area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 12, kind: 'melee' },
      hit: [{ kind: 'forcedMove', move: 'push', squares: 3, who: 'target' }],
    });
    const hero = pc('hero', { controller: 'player:host1', powers: [push3], pos: cell(3, 3) });
    const orc = monster('orc', { pos: cell(4, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [hero, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('hero');
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: push3.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'forcedMoveDestination')!;
    (r.state.pendingDecisions.find(x => x.id === d.id) as { canDecline?: boolean }).canDecline = false;
    const res = r.tryDo({ type: 'ChooseForcedMoveDestination', actorId: 'hero', decisionId: d.id, decline: true } as Command);
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join('; '), /not yours to decline/);
  });
});

// ── 4: an offered attack window that the rules would refuse ──────────────

describe('0.8.314 — an interrupt whose attack cannot be made is not offered, and a refusal costs nothing', () => {
  /** A ranger with Disruptive Strike and a sword; a brute is hitting the ally beside it. */
  function table(rangerX: number, rangerY: number, auto = false): Runner {
    const ds = compile('pw-ds', 'Disruptive Strike', DISRUPTIVE_STRIKE, 3, 'ranger');
    const ranger = pc('ranger', {
      name: 'Nathanähël', level: 3, controller: auto ? 'host' : 'player:host1',
      abilities: { str: 16, con: 12, dex: 16, int: 10, wis: 14, cha: 10 },
      powers: [mba(8), ds], pos: cell(rangerX, rangerY),
    });
    const ally = pc('ally', { name: 'Rahk', level: 3, powers: [mba(8)], pos: cell(4, 3) });
    const brute = monster('brute', {
      name: 'Crystal Stalker', pos: cell(5, 3),
      powers: [power({
        name: 'Slam', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 12, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [ranger, ally, brute],
      options: { mode: 'delve', autoPlayerReactions: auto },
    }));
    r.start();
    r.untilTurn('brute');
    return r;
  }

  const slam = (r: Runner): Command =>
    ({ type: 'UsePower', actorId: 'brute', powerId: r.at('brute').powers[0].def.id, targetIds: ['ally'] }) as Command;

  it('in reach: the window opens, as it always did', () => {
    const r = table(4, 4);       // adjacent to the brute at 5,3
    r.d20(15);
    r.do(slam(r));
    const offered = r.state.pendingDecisions.filter(d => d.kind === 'reaction' || d.kind === 'attackHit' || d.kind === 'attackRoll');
    assert.ok(offered.length > 0, `the ranger is asked: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
    assert.ok(offered.some(d => 'options' in d && d.options.some(o => o.label === 'Disruptive Strike')), 'and the card is on the window');
  });

  it('out of reach: the window never opens, and the encounter power is still there', () => {
    const r = table(2, 3);       // three squares from the brute, sword in hand
    r.d20(15);
    r.do(slam(r));
    const offered = r.state.pendingDecisions.filter(d => d.kind === 'reaction' || d.kind === 'attackHit' || d.kind === 'attackRoll');
    assert.ok(!offered.some(d => 'options' in d && d.options.some(o => o.label === 'Disruptive Strike')),
      `no Disruptive Strike window: ${JSON.stringify(offered)}`);
    const inst = r.at('ranger').powers.find(p => p.def.name === 'Disruptive Strike')!;
    assert.equal(inst.expended, false, 'Disruptive Strike is unspent');
    assert.match(r.log.map(e => JSON.stringify(e.body)).join(' | '), /not offered/i, 'and the log says why');
  });

  it('a response that fires and then refuses gives the power and the immediate action back', () => {
    // The gate above keeps this from happening through a seat's window; the refund is the backstop for every
    // other path into `executeTrigger` — an automatic seat, a window answered after the attacker moved away.
    const r = table(2, 3, true);
    r.d20(15);
    r.do(slam(r));
    const inst = r.at('ranger').powers.find(p => p.def.name === 'Disruptive Strike')!;
    assert.equal(inst.expended, false, 'the encounter power is not spent on a refusal');
    assert.notEqual(r.at('ranger').actions.immediateUsedRound, r.state.round, 'the immediate action is not spent either');
    assert.match(r.log.map(e => JSON.stringify(e.body)).join(' | '), /not used/i, 'and the log says why');
  });
});

// ── 7: Guardian's Counter ────────────────────────────────────────────────

describe('0.8.314 — Guardian\'s Counter swaps the pair and takes the swing', () => {
  it('"You become the target of the triggering attack" compiles to an interrupt payload, not a note', () => {
    const def = compile('pw-gc', "Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    assert.equal(def.trigger?.interruptEffect, 'redirectToMe');
    assert.ok(def.effect.some(e => e.kind === 'swapPlaces'), 'the swap is read');
    assert.ok(!(def.notAutomated ?? []).some(n => /become the target/i.test(n)), `still noted: ${JSON.stringify(def.notAutomated)}`);
  });

  it('the guardian and the ally exchange squares, and the attack lands on the guardian', () => {
    const def = compile('pw-gc', "Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', {
      name: 'Glint', level: 3, powers: [mba(8), def], pos: cell(3, 3),
      defenses: { ac: 21, fort: 16, ref: 13, will: 12 },
    });
    const vultryx = pc('vultryx', {
      name: 'Vultryx', level: 3, powers: [mba(8)], pos: cell(4, 3),
      defenses: { ac: 14, fort: 14, ref: 13, will: 12 },
    });
    const barulg = monster('barulg', {
      name: 'Barulg the Returned', pos: cell(5, 3),
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({ battlefield: arena(14, 14), combatants: [glint, vultryx, barulg] }));
    r.start(); r.untilTurn('barulg');
    r.d20(15);            // 15 + 5 = 20: hits Vultryx's AC 14, misses Glint's AC 21
    const events = r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    // The pair swapped: Glint stands where Vultryx did, and the other way round.
    assert.deepEqual({ x: r.at('glint').pos.x, y: r.at('glint').pos.y }, { x: 4, y: 3 }, 'Glint steps into the ally\'s square');
    assert.deepEqual({ x: r.at('vultryx').pos.x, y: r.at('vultryx').pos.y }, { x: 3, y: 3 }, 'Vultryx steps out');
    // The swing was re-aimed and judged again, against the guardian's own AC.
    const redirect = evs(events, 'AttackRedirected');
    assert.equal(redirect.length, 1, 'the attack is re-aimed');
    assert.equal(redirect[0].toId, 'glint');
    const resolved = evs(events, 'AttackResolved').filter(x => x.powerId !== undefined);
    const onGlint = resolved.find(x => x.targetId === 'glint');
    assert.ok(onGlint, 'the attack resolved against Glint');
    assert.equal(onGlint!.defenseValue, 21, 'against Glint\'s own defence, not the ally\'s');
    assert.equal(onGlint!.outcome, 'miss', '20 vs AC 21 misses');
    assert.equal(r.at('vultryx').hp, r.at('vultryx').maxHp, 'the ally takes nothing');
  });
});

describe('0.8.314 — "an ally WITHIN 2 SQUARES of you is hit" measures to the ally, not to the attacker', () => {
  // Found by the lane's adversarial tester on a user's exact table. `filterOk` measured every range filter
  // on an allyHit/allyAttacked trigger to the ATTACKER, so Guardian's Counter — whose whole premise is that
  // the ally is beside you — never offered its window when the thing hitting them stood further off than the
  // printed 2 squares. ADJACENCY on the same events still measures to the attacker (Mind Spike's "an adjacent
  // enemy marked by you deals damage to your ally"), which is what those cards print.
  function table(allyAt: ReturnType<typeof cell>, attackerAt: ReturnType<typeof cell>): Runner {
    const def = compile('pw-gc', "Guardian's Counter", GUARDIANS_COUNTER, 3, 'fighter');
    const glint = pc('glint', { name: 'Glint', level: 3, controller: 'player:host1', powers: [mba(8), def], pos: cell(3, 3), defenses: { ac: 21, fort: 16, ref: 13, will: 12 } });
    const vultryx = pc('vultryx', { name: 'Vultryx', level: 3, powers: [mba(8)], pos: allyAt, defenses: { ac: 14, fort: 14, ref: 13, will: 12 } });
    const barulg = monster('barulg', {
      name: 'Barulg the Returned', pos: attackerAt,
      powers: [power({
        name: 'Quills', kind: 'attack', area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'creature' },
        attack: { vs: 'ac', bonus: 5, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { dice: '1d8', type: [] } }],
      })],
    });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [glint, vultryx, barulg],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('barulg');
    return r;
  }

  const offers = (r: Runner): boolean => r.state.pendingDecisions
    .some(d => 'options' in d && d.options.some(o => o.label === "Guardian's Counter"));

  it('the ally one square away, the attacker five: the window opens', () => {
    const r = table(cell(4, 3), cell(9, 3));
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    assert.equal(offers(r), true, `Glint is asked: ${JSON.stringify(r.state.pendingDecisions.map(d => d.kind))}`);
  });

  it('the ally four squares away: outside the printed 2, so it is not offered', () => {
    const r = table(cell(7, 3), cell(9, 3));
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'barulg', powerId: r.at('barulg').powers[0].def.id, targetIds: ['vultryx'] } as Command);
    assert.equal(offers(r), false, 'the card only guards an ally within 2 squares');
  });

  // The arrangement the OLD reading could still handle — ally and attacker both close — is covered by the
  // swap test above, which runs Barulg's melee two squares from Glint. It is deliberately not repeated here:
  // a RANGED attacker standing next to the guardian provokes an opportunity attack, and that window, not the
  // guardian's, is what the seat would be answering.
});

// ── 8: the move window's answers ─────────────────────────────────────────

describe('0.8.314 — Angelic Alacrity\'s pre-attack shift (the engine half)', () => {
  const ANGELIC: Record<string, string> = {
    Hit: '2[W] + Wisdom modifier damage.', Level: '1', Attack: 'Wisdom vs. AC',
    Effect: 'Before the attack, you shift 2 squares.', Target: 'One creature',
    Keywords: 'Divine, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action',
    'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter',
  };

  function table(): { r: Runner; def: PowerDef } {
    const def = compile('pw-aa', 'Angelic Alacrity', ANGELIC, 3, 'avenger');
    const avenger = pc('avenger', {
      name: 'Eladrin Avenger', level: 3, controller: 'player:zay', powers: [mba(8), def], pos: cell(3, 3),
      abilities: { str: 14, con: 12, dex: 14, int: 10, wis: 18, cha: 10 },
    });
    const orc = monster('orc', { pos: cell(4, 3), defenses: { ac: 10, fort: 15, ref: 13, will: 12 } });
    const r = runner(encounter({
      battlefield: arena(14, 14), combatants: [avenger, orc],
      options: { mode: 'delve', autoPlayerReactions: false },
    }));
    r.start(); r.untilTurn('avenger');
    return { r, def };
  }

  it('a legal square answered by the seat moves the token, and the attack follows', () => {
    const { r, def } = table();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'avenger', powerId: def.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination');
    assert.ok(d && d.kind === 'moveDestination', 'the seat is asked where to shift');
    const away = d.candidates.find(c => c.x === 3 && c.y === 5) ?? d.candidates.find(c => c.x !== 3 || c.y !== 3)!;
    r.do({ type: 'ChooseMoveDestination', actorId: 'avenger', decisionId: d.id, cell: away } as Command);
    assert.deepEqual({ x: r.at('avenger').pos.x, y: r.at('avenger').pos.y }, { x: away.x, y: away.y }, 'the avenger moved');
  });

  it('the mover\'s OWN square is a candidate — it is the "stay put" answer, and it moves nobody', () => {
    const { r, def } = table();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'avenger', powerId: def.id, targetIds: ['orc'] } as Command);
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination');
    assert.ok(d && d.kind === 'moveDestination');
    assert.ok(d.candidates.some(c => c.x === 3 && c.y === 3), 'staying put is one of the offered squares');
    r.do({ type: 'ChooseMoveDestination', actorId: 'avenger', decisionId: d.id, cell: { x: 3, y: 3 } } as Command);
    assert.deepEqual({ x: r.at('avenger').pos.x, y: r.at('avenger').pos.y }, { x: 3, y: 3 });
  });
});
