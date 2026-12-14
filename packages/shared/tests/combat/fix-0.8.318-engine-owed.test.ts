/**
 * 0.8.318 (owed round) — the engine items round 3 left reported.
 *
 *  1. Ranger beast lines. Of the 30 ranger powers whose fields carry a " Beast" line (prod, read 2026-09-24:
 *     fixtures/beast-lines-0924.json), 11 applied their line when the seated beast was a named kind and 19 were reported.
 *     21 apply now; 9 are still reported, each for a reason the card itself carries (below). Two readings under them:
 *     "Your beast companion CAN shift …" had moved the RANGER (the modal left the companion subject unread — 12 ranger
 *     and shaman cards), and "… and must end adjacent to the target" (no "the shift") was dropped in silence.
 *  2. Specter of Doubt (tJ5w8K3pmwH4uXucoe3B): the failed-save offer ("You CAN make the following secondary
 *     attack") can be declined — the seat is asked even with one enemy in reach; the engine's own answer is the attack.
 *  3. Cosmic Vengeance: "If that hit was also a critical hit, the enemy also takes ongoing 5 damage of the corresponding
 *     type (save ends)" rides the retaliation's type pick (`Predicate 'triggeringCrit'`).
 *  4. Height: a creature aloft pays no difficult terrain for a zone wholly below it, nor for the ground's own squares;
 *     a sight-blocking zone blocks only the lines that pass through the levels it reaches (walls stay full height).
 *  5. Harmonious Thunder: the link between the two targets — once in any turn, until the end of the encounter or until
 *     either target drops to 0 hit points.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-engine-owed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { arena, encounter, ev, evs, key, longsword, mba, monster, monsterAttack, pc, power, runner, type Effect } from './harness.js';
import { compilePcPower, stageLinesFrom, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { buildTerrain, checkStep, combatantsSee } from '../../src/combat/geometry.js';
import type { AbilityKey, Command, Decision, PowerDef, Zone } from '../../src/combat/types.js';

// ── 1. The ranger's beast lines ─────────────────────────────────────────────────────────────────────────────

interface Card { id: string; name: string; level: number; fields: Record<string, string> }
const CORPUS = (JSON.parse(readFileSync(new URL('./fixtures/beast-lines-0924.json', import.meta.url), 'utf8')) as { cards: Card[] }).cards;
const RANGER: Record<AbilityKey, number> = { str: 18, con: 12, dex: 14, int: 10, wis: 16, cha: 8 };
const pick = (f: Record<string, string>, ...ks: string[]): string | null => { for (const k of ks) if (typeof f[k] === 'string' && f[k].trim()) return f[k]; return null; };
const ANIMAL = /\b(bear|boar|cat|lizard|raptor|serpent|snake|spider|wolf)\b/i;

function compileCard(c: Card, beastKind?: string): { def: PowerDef; notes: string[] } {
  const f = c.fields;
  const attackLine = pick(f, 'Attack', 'Primary Attack');
  const input = {
    id: `pw-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name: c.name, level: c.level,
    usage: f['Power Usage'], usageRaw: f['Power Usage'], actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
    keywords: (f.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className: 'Ranger', type: f['Power Type'],
    target: pick(f, 'Target', 'Targets', 'Primary Target'), attackLine, hitLine: pick(f, 'Hit'), missLine: pick(f, 'Miss'), effectLine: pick(f, 'Effect'),
    triggerLine: pick(f, 'Trigger'), specialLine: pick(f, 'Special'), requirementLine: pick(f, 'Requirement'), sustainLine: null,
    ...stageLinesFrom(f), ...companionLinesFrom(f),
    computedAttackBonus: attackLine ? 10 : null, computedDamageExpression: null, targetDefense: null,
  } as unknown as PcPowerInput;
  const out = compilePcPower(input, { level: c.level, abilities: RANGER, weaponDieExpr: '1d8', ...(beastKind ? { beastKind } : {}) });
  return { def: out.def, notes: out.notAutomated };
}
const card = (name: string): Card => { const c = CORPUS.find(x => x.name === name); assert.ok(c, name); return c!; };
const named = (c: Card): string => { const k = ANIMAL.exec(pick(c.fields, ' Beast', 'Beast') ?? '')?.[1] ?? 'wolf'; return k[0].toUpperCase() + k.slice(1); };
const beastNote = (notes: string[]): string | undefined => notes.find(n => /^Beast:/.test(n));

/** Still reported, each for what the CARD cannot carry yet (see the report). */
const STILL_REPORTED = [
  'Beast Rush', 'Feral Ambush', 'Herd the Prey', 'Primal Rampage',   // extra damage on the BEAST's own primary attack ([B] — not rolled)
  'Defensive Posture',                                                 // its own effect and trigger head are reported
  'Driving the Quarry',                                                // a slide "to any square adjacent", on a line read only in part
  'Pack Alertness', 'Pack Stealth',                                    // Perception checks / hiding: not modelled
  'Swooping Raptor',                                                   // a charge in place of the beast's secondary attack
];

describe('0.8.318 owed #1 — the ranger\'s beast lines', () => {
  it('the corpus: 30 cards; with a named beast 21 apply their line and the 9 left are the ones the card cannot carry', () => {
    assert.equal(CORPUS.length, 30);
    const reported = CORPUS.filter(c => beastNote(compileCard(c, named(c)).notes)).map(c => c.name).sort();
    assert.deepEqual(reported, [...STILL_REPORTED].sort());
  });

  it('"Your beast companion can shift …" moves the BEAST (it moved the ranger); "and must end adjacent to the target" is read', () => {
    const { def } = compileCard(card('Chase Down'), 'Bear');
    const sh = def.hit.find((e): e is Extract<Effect, { kind: 'shift' }> => e.kind === 'shift');
    assert.deepEqual(sh, { kind: 'shift', squares: 'speed', destination: 'adjacentToTarget', optional: true, who: 'companion' });
    const boar = compileCard(card('Chase Down'), 'Boar').def.hit.find((e): e is Extract<Effect, { kind: 'shift' }> => e.kind === 'shift');
    assert.equal(boar?.squares, 4, 'a boar is not named: the printed 4 squares');
    assert.equal(boar?.who, 'companion');
    for (const name of ['Knockdown Pounce', 'Beast Rush', 'Primal Rampage', 'Hounding Beast']) {
      const { def: d } = compileCard(card(name), 'Wolf');
      const moves = [...(d.before ?? []), ...d.effect, ...d.hit].filter((e): e is Extract<Effect, { kind: 'shift' }> => e.kind === 'shift');
      assert.ok(moves.length > 0 && moves.every(e => e.who === 'companion'), `${name}: ${JSON.stringify(moves)}`);
    }
  });

  it('the riders carried: temporary hit points, a slide, a longer push, extra squares, a save bonus, more healing', () => {
    const bf = compileCard(card('Blood Frenzy'), 'Lizard').def;
    assert.ok(bf.effect.some(e => e.kind === 'heal' && e.who === 'companion' && e.tempHp === 20), JSON.stringify(bf.effect));
    assert.ok(compileCard(card('Blood Frenzy'), 'Wolf').def.effect.some(e => e.kind === 'heal' && e.tempHp === 10), 'a wolf: the printed 10');
    const cd = compileCard(card('Catch and Drop'), 'Snake').def;
    assert.deepEqual(cd.hit.map(e => e.kind), ['knockProne', 'forcedMove'], 'the beast\'s own swing slides after the prone');
    assert.deepEqual(cd.hit[1], { kind: 'forcedMove', move: 'slide', squares: 1, who: 'target' });
    const ce = compileCard(card('Companion Emplacement'), 'Raptor').def;
    assert.deepEqual(ce.effect.map(e => [e.kind, (e as { who?: string }).who, (e as { plus?: number }).plus]), [['move', 'self', 1], ['shift', 'companion', 1]]);
    const hb = compileCard(card('Hearten the Beast'), 'Bear').def;
    assert.deepEqual(hb.effect, [{ kind: 'save', who: 'target', bonus: 3 }]);
    assert.deepEqual(compileCard(card('Hearten the Beast'), 'Cat').def.effect, [{ kind: 'save', who: 'target' }], 'a cat is not named');
    const ib = compileCard(card('Invigorate the Beast'), 'Boar').def;
    assert.ok(ib.effect.some(e => e.kind === 'heal' && e.surge && e.ability === 'wis'), JSON.stringify(ib.effect));
  });

  it('Harried Quarry: the ranger\'s attacks against the target deal his Wisdom modifier extra until the end of his next turn (on a hit)', () => {
    const hq = compileCard(card('Harried Quarry'), 'Spider').def;
    const mod = hq.hit.find((e): e is Extract<Effect, { kind: 'modifier' }> => e.kind === 'modifier');
    assert.deepEqual(mod, { kind: 'modifier', who: 'self', duration: 'eont', modifier: { source: 'Harried Quarry', applies: 'damage', type: 'untyped', value: 3, against: { vsCreature: 'target' } } });
  });

  it('Hounding Beast: the "before or after" shift is taken both before and after; Clever Teamwork: the beast shifts 1 + Wisdom', () => {
    const hb = compileCard(card('Hounding Beast'), 'Cat').def;
    assert.deepEqual(hb.before, [{ kind: 'shift', squares: 1, optional: true, who: 'companion', timing: 'before' }]);
    assert.deepEqual(hb.effect, [{ kind: 'shift', squares: 1, optional: true, who: 'companion', timing: 'after' }]);
    const ct = compileCard(card('Clever Teamwork')).def;   // keyed to the beast being a target, not to its kind
    assert.deepEqual(ct.effect, [{ kind: 'when', predicate: { kind: 'target.isCompanion' }, then: [{ kind: 'shift', squares: 1, who: 'target', ability: 'wis' }], else: [{ kind: 'shift', squares: 1, who: 'target' }] }]);
  });

  it('Paired Predators: "the attacks" include the beast\'s own basic attack — a one-use damage bonus on the beast before it swings', () => {
    const pp = compileCard(card('Paired Predators'), 'Boar').def;
    assert.ok(pp.hit.some(e => e.kind === 'damage' && e.damage.extra && e.damage.flat === 3));
    const at = pp.effect.findIndex(e => e.kind === 'usePower');
    assert.deepEqual(pp.effect[at - 1], { kind: 'modifier', who: 'companion', duration: 'thisTurn', oneUse: true, modifier: { source: 'Paired Predators', applies: 'damage', type: 'untyped', value: 3 } });
  });

  function table(def: PowerDef, over: { options?: Record<string, unknown>; boarAt?: { x: number; y: number }; wolfAt?: { x: number; y: number } } = {}) {
    const w = over.wolfAt ?? { x: 3, y: 6 };
    const wolf = monster('wolf', {
      name: 'Wolf', side: 'party', controller: 'host', pos: { x: w.x, y: w.y, elev: 0 }, maxHp: 80, speed: 7, abilities: { str: 16, con: 14, dex: 14, int: 2, wis: 12, cha: 6 },
      companion: { kind: 'beast', acts: 'ownersTurn', label: 'Wolf' } as never, powers: [mba(10, '1d8+3', { id: 'pw-wolf-bite', name: 'Bite' })],
    });
    const at = over.boarAt ?? { x: 5, y: 4 };
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('ranger', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, level: 23, abilities: RANGER, maxHp: 200, weapon: longsword, powers: [def], companions: [wolf] } as never),
        monster('boar', { pos: { x: at.x, y: at.y, elev: 0 }, initiativeBonus: 1, maxHp: 300, defenses: { ac: 20, fort: 20, ref: 20, will: 20 } }),
      ],
      options: over.options ?? {},
    }));
    r.start();
    return r;
  }

  it('engine: Chase Down with a wolf — the ranger stays; the boar is slid and the wolf shifts after it, ending beside it', () => {
    const def = { ...compileCard(card('Chase Down'), 'Wolf').def, id: 'pw-chase' };
    // "Melee weapon (beast 1)": the reach is the beast's — the wolf stands beside the boar.
    const r = table(def, { wolfAt: { x: 5, y: 5 } });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'ranger', powerId: 'pw-chase', targetIds: ['boar'] } as Command);
    assert.deepEqual({ x: r.at('ranger').pos.x, y: r.at('ranger').pos.y }, { x: 4, y: 4 }, 'the ranger did not move');
    assert.ok(!evs(events, 'Shifted').some(s => s.combatantId === 'ranger'), 'no shift of the ranger');
    const boar = r.at('boar'); const wolf = r.at('wolf');
    assert.ok(Math.max(Math.abs(boar.pos.x - wolf.pos.x), Math.abs(boar.pos.y - wolf.pos.y)) <= 1,
      `the wolf ends adjacent to the boar: wolf ${JSON.stringify(wolf.pos)} boar ${JSON.stringify(boar.pos)} ${JSON.stringify(evs(events, 'Shifted'))}`);
  });

  it('engine: Companion Emplacement with a wolf — both windows offer the printed speed plus 1', () => {
    const def = { ...compileCard(card('Companion Emplacement'), 'Wolf').def, id: 'pw-emplace' };
    const r = table(def, { options: { autoPlayerReactions: false } });
    const events = r.do({ type: 'UsePower', actorId: 'ranger', powerId: 'pw-emplace', targetIds: ['ranger', 'wolf'] } as Command);
    const d1 = ev(events, 'DecisionOpened').decision;
    assert.equal(d1.kind, 'moveDestination');
    assert.equal((d1 as Extract<Decision, { kind: 'moveDestination' }>).squares, 6, 'the ranger: speed 5 + 1');
    const next = r.do({ type: 'ResolveDecision', actorId: 'ranger', decisionId: d1.id, choice: 'default' } as Command);
    const d2 = evs(next, 'DecisionOpened').map(x => x.decision).find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(d2, 'the wolf\'s shift window');
    assert.equal(d2!.moverId, 'wolf');
    assert.equal(d2!.squares, 8, 'the wolf: speed 7 + 1');
  });
});

// ── 2. Specter of Doubt: the failed-save offer can be declined ──────────────────────────────────────────────

const SPECTER: Record<string, string> = {
  'Hit': '1[W] + Charisma modifier psychic damage. Whenever the primary target makes an attack, it takes 10 psychic damage (save ends).',
  ' Hit': 'The secondary target is dazed (save ends).',
  'Miss': 'Whenever the primary target makes an attack, it takes 5 psychic damage (save ends).',
  'Keywords': 'Fear, Psionic, Psychic, Weapon', 'Power Type': 'Attack', 'Action Type': 'Standard action',
  'Attack Type': 'Melee weapon', 'Power Usage': 'Daily',
  'Primary Attack': 'Charisma vs. Will', 'Primary Target': 'One creature',
  ' Secondary Attack': 'Charisma vs. Will', ' Secondary Target': 'One creature within 3 squares of the primary target',
  'Each Failed Saving Throw': 'You can make the following secondary attack as a free action.',
};
const ARDENT = { str: 10, con: 16, dex: 13, int: 8, wis: 10, cha: 18 };

describe('0.8.318 owed #2 — Specter of Doubt: the failed-save secondary attack can be declined', () => {
  function specter() {
    const f = SPECTER;
    const input = {
      id: 'pw-sod', name: 'Specter of Doubt', level: 5, usage: 'Daily', usageRaw: 'Daily', actionType: f['Action Type'], attackType: f['Attack Type'], rangeLine: f['Attack Type'],
      keywords: f.Keywords.split(',').map(s => s.trim()), className: 'ardent', type: 'Attack', target: f['Primary Target'], attackLine: f['Primary Attack'],
      hitLine: f.Hit, missLine: f.Miss, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      computedAttackBonus: 6, computedDamageExpression: null, targetDefense: null, ...stageLinesFrom(f),
    } as unknown as PcPowerInput;
    return compilePcPower(input, { level: 5, abilities: ARDENT as Record<AbilityKey, number>, weaponDieExpr: '1d8' }).def;
  }
  function table(opts: { auto?: boolean } = {}) {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('ardent', { name: 'Ardent', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', abilities: ARDENT as Record<AbilityKey, number>, powers: [specter()], weapon: longsword }),
        monster('orc', { name: 'Orc', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 90, defenses: { ac: 12, fort: 12, ref: 12, will: 12 }, powers: [monsterAttack('Axe', 6, 'ac', '1d8+3', { basic: 'melee' })] }),
        monster('goblin', { name: 'Goblin', pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 40, defenses: { ac: 12, fort: 12, ref: 12, will: 12 } }),
      ],
      options: { autoPlayerReactions: !!opts.auto },
    }));
    r.start();
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ardent', powerId: 'pw-sod', targetIds: ['orc'] } as Command);
    r.endTurn();
    return r;
  }

  it('compile: the offer is a declinable pick', () => {
    const g = specter().hit.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger')!;
    const d = g.duration as { eachFailedSave?: Effect[] };
    assert.deepEqual(d.eachFailedSave?.[0], { kind: 'choose', who: 'oneEnemyWithin3OfTarget', then: [{ kind: 'usePower', power: 'pw-sod-secondary' }], optional: true });
  });

  it('one enemy in reach: the seat is asked, with a decline; declining makes no attack and leaves the effect on', () => {
    const r = table();
    r.d20(3);   // the orc fails its save
    const end = r.endTurn();
    const offer = evs(end, 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget') as Extract<Decision, { kind: 'chooseTarget' }> | undefined;
    assert.ok(offer, 'asked');
    assert.equal(offer!.forId, 'ardent');
    assert.deepEqual(offer!.candidates, ['goblin']);
    assert.equal(offer!.canDecline, true);
    assert.equal(offer!.declineLabel, 'Make no attack');
    assert.equal(offer!.reason, 'Specter of Doubt: choose the enemy to attack, or make no attack');
    const declined = r.do({ type: 'ChooseTarget', actorId: 'ardent', decisionId: offer!.id, decline: true } as Command);
    assert.equal(evs(declined, 'AttackDeclared').length, 0, 'no secondary attack');
    assert.ok(evs(declined, 'Note').some(n => n.text === 'Specter of Doubt: Ardent makes no attack'), JSON.stringify(evs(declined, 'Note')));
    assert.ok(evs(declined, 'DecisionResolved').some(d => d.decisionId === offer!.id && d.choice === 'decline'));
    assert.equal(r.state.pendingDecisions.length, 0);
    assert.ok(!r.at('goblin').conditions.some(c => c.kind === 'dazed'));
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'custom'), 'the punishment stays on');
  });

  it('the default (what a lapsed window sends) is still the attack; a declined window refuses a second answer', () => {
    const r = table();
    r.d20(3);
    const offer = evs(r.endTurn(), 'DecisionOpened').map(d => d.decision).find(d => d.kind === 'chooseTarget')!;
    r.d20(15);
    const made = r.do({ type: 'ResolveDecision', actorId: 'ardent', decisionId: offer.id, choice: 'default' } as Command);
    assert.deepEqual(evs(made, 'AttackDeclared').map(a => a.targetIds), [['goblin']]);
    assert.equal(r.check({ type: 'ChooseTarget', actorId: 'ardent', decisionId: offer.id, decline: true } as Command).legal, false, 'already answered');
  });

  it('a pick that cannot be declined refuses a decline; with auto reactions nobody is asked and the attack is made', () => {
    const auto = table({ auto: true });
    auto.d20(3, 15);
    const end = auto.endTurn();
    assert.equal(evs(end, 'DecisionOpened').filter(d => d.decision.kind === 'chooseTarget').length, 0);
    assert.deepEqual(evs(end, 'AttackDeclared').filter(a => a.attackerId === 'ardent').map(a => a.targetIds), [['goblin']]);
    // A plain creature pick (no `optional`) is not declinable.
    const plain: PowerDef = power({ id: 'pw-pick', name: 'Pick', kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'choose', who: 'oneEnemyWithin5' as never, then: [{ kind: 'damage', damage: { flat: 1, type: [] }, who: 'target' }] }] });
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, powers: [plain] }),
      monster('a', { pos: { x: 5, y: 3, elev: 0 } }), monster('b', { pos: { x: 3, y: 5, elev: 0 } }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    const d = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-pick' } as Command), 'DecisionOpened').decision as Extract<Decision, { kind: 'chooseTarget' }>;
    assert.equal(d.canDecline, undefined);
    assert.equal(r.check({ type: 'ChooseTarget', actorId: 'hero', decisionId: d.id, decline: true } as Command).legal, false);
  });
});

// ── 3. Cosmic Vengeance: the critical-hit rider ─────────────────────────────────────────────────────────────

const COSMIC = 'Until the end of the encounter, an enemy within 5 squares of you that hits you with an attack takes cold, psychic, or radiant damage (your choice with each hit) equal to your Charisma modifier. If that hit was also a critical hit, the enemy also takes ongoing 5 damage of the corresponding type (save ends).';

describe('0.8.318 owed #3 — Cosmic Vengeance: a critical hit also takes ongoing 5 of the type picked', () => {
  const cosmic = (): PowerDef => {
    const r = compilePcPower({ id: 'pw-cosmic', name: 'Cosmic Vengeance', level: 29, usage: 'Daily', usageRaw: 'Daily', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal',
      keywords: ['Arcane', 'Implement'], className: 'Sorcerer', type: 'Attack', target: null, attackLine: null, hitLine: null, missLine: null, effectLine: COSMIC,
      triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null } as unknown as PcPowerInput,
    { level: 29, abilities: { str: 10, con: 14, dex: 12, int: 10, wis: 10, cha: 24 }, weaponDieExpr: '1d8' });
    assert.deepEqual(r.notAutomated, []);
    return r.def;
  };

  it('compile: every branch of the type pick carries its own "if that hit was a critical hit" ongoing damage', () => {
    const g = cosmic().effect.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger')!;
    const pickE = g.trigger.then.effects!.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose')!;
    for (const [i, t] of ['cold', 'psychic', 'radiant'].entries()) {
      assert.deepEqual(pickE.options![i].then[1], { kind: 'when', predicate: { kind: 'triggeringCrit' }, then: [{ kind: 'ongoing', amount: 5, type: t, who: 'target' }] });
    }
  });

  function duel(seat: boolean) {
    const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
      pc('sorc', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 30, level: 29, maxHp: 300, abilities: { str: 10, con: 14, dex: 12, int: 10, wis: 10, cha: 24 }, powers: [cosmic()] }),
      monster('orc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 300, powers: [monsterAttack('Axe', 30, 'ac', '1d8', { basic: 'melee' })] }),
    ], options: { autoPlayerReactions: !seat } }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'sorc', powerId: 'pw-cosmic' } as Command);
    r.untilTurn('orc');
    return r;
  }
  const ongoing = (r: ReturnType<typeof duel>) => r.at('orc').conditions.filter(c => c.kind === 'ongoing').map(c => [c.data?.amount, c.data?.damageType, c.duration.kind]);

  it('an ordinary hit: Charisma modifier cold (the first type); no ongoing damage', () => {
    const r = duel(false);
    r.d20(15); r.die(8, 4);
    const hp = r.at('orc').hp;
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['sorc'] } as Command);
    assert.equal(r.at('orc').hp, hp - 7, 'Charisma 24: 7 cold');
    assert.deepEqual(ongoing(r), []);
  });

  it('a critical hit: the same 7, and ongoing 5 of the same type (save ends)', () => {
    const r = duel(false);
    r.d20(20);
    r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['sorc'] } as Command);
    assert.deepEqual(ongoing(r), [[5, 'cold', 'saveEnds']]);
  });

  it('a seat picks psychic on a critical hit: the ongoing damage is psychic too (the crit rides the window)', () => {
    const r = duel(true);
    r.d20(20);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['sorc'] } as Command);
    const d = evs(events, 'DecisionOpened').map(x => x.decision).find(x => x.kind === 'chooseEffect');
    assert.ok(d, 'the type is asked');
    r.do({ type: 'ChooseEffect', actorId: 'sorc', decisionId: d!.id, option: '1' } as Command);
    assert.deepEqual(ongoing(r), [[5, 'psychic', 'saveEnds']]);
  });
});

// ── 4. Height: difficult terrain under a creature aloft; sight over a low cloud ─────────────────────────────

describe('0.8.318 owed #4 — height: terrain under a creature aloft, and sight over a low cloud', () => {
  function board(zone: Partial<Zone['effects']>, band: Zone['band'] | undefined, extra: { difficult?: string[] } = {}) {
    const r = runner(encounter({ battlefield: arena(14, 12, { difficult: extra.difficult ?? [] }), combatants: [
      pc('bird', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speeds: { fly: 6 } as never }),
      pc('lev', { pos: { x: 2, y: 7, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 12, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.zones.push({ id: 'z1', label: 'Cloud', ownerId: 'orc', cells: [key(3, 5), key(3, 7), key(6, 5), key(6, 6), key(6, 4)], effects: zone as Zone['effects'],
      duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true, ...(band ? { band } : {}) });
    return r;
  }
  const hover = (r: ReturnType<typeof board>, id: string, up: number) => {
    const c = r.at(id); c.altitude = up;
    c.conditions.push({ id: `h-${id}`, kind: 'hover', sourceId: id, duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true } as never);
  };

  it('(a) a flier 3 squares over a burst-1 difficult zone pays 1 (it always did — flight ignores difficult terrain); a hoverer 3 up paid 2 and pays 1 now', () => {
    const r = board({ difficult: true }, { low: -1, high: 1 });
    const bird = r.at('bird'); bird.altitude = 3; bird.moveMode = 'fly';
    hover(r, 'lev', 3);
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.deepEqual(checkStep(r.state, t, bird, { x: 2, y: 5 }, { x: 3, y: 5 }, true, true), { ok: true, cost: 1, difficult: false, hazard: false });
    assert.deepEqual(checkStep(r.state, t, r.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true), { ok: true, cost: 1, difficult: false, hazard: false });
  });

  it('(a) inside the zone\'s reach (1 up in a burst 1) the hoverer still pays 2; so does a walker; a zone with no band reaches every height', () => {
    const r = board({ difficult: true }, { low: -1, high: 1 });
    hover(r, 'lev', 1);
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(checkStep(r.state, t, r.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true).cost, 2);
    r.at('lev').altitude = 0;
    assert.equal(checkStep(r.state, t, r.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true).cost, 2);
    const old = board({ difficult: true }, undefined);
    hover(old, 'lev', 3);
    const t2 = buildTerrain(old.state.battlefield, old.state.zones);
    assert.equal(checkStep(old.state, t2, old.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true).cost, 2, 'a saved zone (no band): every height');
  });

  it('(a) the ground\'s own difficult squares cost nothing extra to a creature above them', () => {
    const r = board({}, undefined, { difficult: [key(3, 7)] });
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(checkStep(r.state, t, r.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true).cost, 2, 'walking');
    hover(r, 'lev', 2);
    assert.equal(checkStep(r.state, t, r.at('lev'), { x: 2, y: 7 }, { x: 3, y: 7 }, false, true).cost, 1, 'hovering 2 up');
  });

  it('(b) a fog bank on the ground (burst 1): two creatures on the ground do not see through it; two fliers 3 up do', () => {
    const r = board({ blocksSight: true }, { low: -1, high: 1 });
    // A line from (2,5) east to (9,5) crosses the cloud square (6,5).
    const a = r.at('bird'); const b = r.at('lev');
    a.pos = { x: 2, y: 5, elev: 0 }; b.pos = { x: 9, y: 5, elev: 0 };
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(combatantsSee(t, a, b), false, 'on the ground');
    a.altitude = 3; b.altitude = 3;
    assert.equal(combatantsSee(t, a, b), true, 'both 3 up: the line passes over the cloud');
    a.altitude = 0;
    assert.equal(combatantsSee(t, a, b), false, 'from the ground up to 3 the line is still low over the cloud 4 squares out');
    b.pos = { x: 7, y: 5, elev: 0 }; b.altitude = 6;
    assert.equal(combatantsSee(t, a, b), false, 'the line rises too slowly: 3 squares low over the cloud square');
  });

  it('(b) the cloud next to a flier high up: the ground archer sees it over the cloud; a zone with no band still blocks at every height', () => {
    const r = board({ blocksSight: true }, { low: -1, high: 1 });
    const a = r.at('bird'); const b = r.at('lev');
    a.pos = { x: 1, y: 5, elev: 0 }; b.pos = { x: 7, y: 5, elev: 0 }; b.altitude = 6;
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    // The cloud square (6,5) is the last before the flier: the line is ~5 squares up there.
    assert.equal(combatantsSee(t, a, b), true);
    const old = board({ blocksSight: true }, undefined);
    const a2 = old.at('bird'); const b2 = old.at('lev');
    a2.pos = { x: 1, y: 5, elev: 0 }; b2.pos = { x: 7, y: 5, elev: 0 }; b2.altitude = 6;
    assert.equal(combatantsSee(buildTerrain(old.state.battlefield, old.state.zones), a2, b2), false, 'no band: blocks at every height');
  });

  it('(b) a wall blocks at every height (the maps carry no wall heights)', () => {
    // 0.8.330: a wall three squares long, not one square. A lone pillar in the line no longer hides the two from each
    // other: the printed rule traces from a corner of the viewer's square (PHB p.273), and corner lines pass beside a
    // one-square pillar (the target has cover there instead).
    const r = runner(encounter({ battlefield: arena(14, 12, { blocked: [key(6, 4), key(6, 5), key(6, 6)] }), combatants: [
      pc('bird', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20 }), pc('lev', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 12, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.at('bird').altitude = 4; r.at('lev').altitude = 4;
    assert.equal(combatantsSee(buildTerrain(r.state.battlefield, r.state.zones), r.at('bird'), r.at('lev')), false);
  });

  it('(b) an archer on the ground shooting at a flier over the far edge of a low cloud: the attack has line of sight, and the flier above a totally obscuring cloud is not totally concealed', () => {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      pc('archer', { pos: { x: 1, y: 5, elev: 0 }, initiativeBonus: 30, powers: [power({ id: 'pw-shot', name: 'Shot', keywords: ['weapon'], area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 30, kind: 'ranged' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] })] }),
      monster('harpy', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, speeds: { fly: 6 } as never }),
    ] }));
    r.start();
    r.state.zones.push({ id: 'z1', label: 'Darkness', ownerId: 'harpy', cells: [key(6, 5), key(7, 5)], effects: { blocksSight: true, totalConcealment: true } as Zone['effects'],
      duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1, armed: true, band: { low: -1, high: 1 } });
    const shot: Command = { type: 'Attack', actorId: 'archer', powerId: 'pw-shot', targetIds: ['harpy'] } as Command;
    assert.equal(r.check(shot).legal, false, 'in the cloud on the ground: no line of sight');
    r.at('harpy').altitude = 6;
    assert.equal(r.check(shot).legal, true, r.check(shot).reasons.join(' | '));
    r.d20(10);
    const events = r.do(shot);
    const terms = (evs(events, 'AttackResolved')[0].terms ?? []).map(t => t.label);
    assert.ok(!terms.includes('total concealment'), terms.join(', '));
  });
});

// ── 5. Harmonious Thunder: the link between the two targets ─────────────────────────────────────────────────

const HARMONIOUS = 'The first time either one of the targets takes damage during a turn, the other target takes thunder damage equal to your Strength modifier. This effect lasts until the end of the encounter or until one of the targets drops to 0 hit points.';

describe('0.8.318 owed #5 — Harmonious Thunder links its two targets', () => {
  const thunder = (): PowerDef => {
    const r = compilePcPower({ id: 'pw-ht', name: 'Harmonious Thunder', level: 1, usage: 'Daily', usageRaw: 'Daily', actionType: 'Standard action', attackType: 'Melee touch', rangeLine: 'Melee touch',
      keywords: ['Implement', 'Psionic', 'Thunder'], className: 'Monk', type: 'Attack', target: 'One or two creatures', attackLine: 'Dexterity vs. Fortitude',
      hitLine: '3d6 + Dexterity modifier thunder damage.', missLine: 'Half damage.', effectLine: HARMONIOUS, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      computedAttackBonus: 30, computedDamageExpression: null, targetDefense: 'Fortitude' } as unknown as PcPowerInput,
    { level: 1, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 14, cha: 8 }, weaponDieExpr: '1d8' });
    assert.deepEqual(r.notAutomated, []);
    return r.def;
  };

  it('compile: the user holds a link — either target taking damage, answered on the other, once per turn, never the user\'s own damage', () => {
    const g = thunder().effect.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger')!;
    assert.equal(g.who, 'self');
    assert.equal(g.trigger.when, 'takesDamage');
    assert.deepEqual(g.trigger.filter, { onlySubject: 'eitherTarget', oncePerAnyTurn: true });
    assert.equal(g.trigger.bodyTarget, 'otherTarget');
    assert.deepEqual(g.trigger.then.effects, [{ kind: 'damage', damage: { ability: 'str', type: ['thunder'], auto: true }, who: 'target' }]);
    // The same sentence read on its own is still the link (never "the target takes it now").
    const alone = parseEffectText(HARMONIOUS, { sourceLabel: 'Harmonious Thunder' });
    assert.deepEqual(alone.notAutomated, []);
    assert.ok(!alone.effects.some(e => e.kind === 'damage'));
  });

  function monkTable() {
    const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
      pc('monk', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 30, maxHp: 60, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 14, cha: 8 }, powers: [thunder()] }),
      pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 25, maxHp: 60, powers: [mba(30, '5', { id: 'pw-ally' })] }),
      monster('a', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 10, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      monster('b', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 100, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    return r;
  }

  it('two targets: after the attack, the ally\'s hit on A sends the monk\'s Strength modifier (3) thunder into B — once that turn', () => {
    const r = monkTable();
    r.d20(15, 15); r.die(6, 1, 1, 1, 1, 1, 1);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-ht', targetIds: ['a', 'b'] } as Command);
    assert.equal(r.at('monk').conditions.filter(c => c.kind === 'custom' && c.duration.kind === 'while').length, 2, 'the link, both ways');
    const aHp = r.at('a').hp; const bHp = r.at('b').hp;
    r.untilTurn('ally');
    r.d20(15);
    const hit = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['b'] } as Command);
    assert.equal(r.at('b').hp, bHp - 5, 'the ally\'s 5 on B');
    assert.equal(r.at('a').hp, aHp - 3, 'and 3 thunder on A, from the monk');
    assert.ok(evs(hit, 'DamageApplied').some(d => d.targetId === 'a' && d.sourceId === 'monk' && d.damageType.includes('thunder')));
    // A second hit in the same turn: no more thunder (and the thunder on A did not bounce back to B).
    r.at('ally').actions.standard = 1;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['a'] } as Command);
    assert.equal(r.at('a').hp, aHp - 3 - 5);
    assert.equal(r.at('b').hp, bHp - 5, 'nothing more on B this turn');
  });

  it('a new turn answers again; once B drops to 0 the link is over', () => {
    const r = monkTable();
    r.d20(15, 15); r.die(6, 1, 1, 1, 1, 1, 1);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-ht', targetIds: ['a', 'b'] } as Command);
    r.untilTurn('ally');
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['b'] } as Command);
    const aAfterAlly = r.at('a').hp;
    r.untilTurn('a');   // A's turn: a new turn
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'b', hp: 1 } as Command);
    r.d20(15);
    r.untilTurn('ally');
    r.d20(15);
    const drop = r.do({ type: 'Attack', actorId: 'ally', powerId: 'pw-ally', targetIds: ['b'] } as Command);
    assert.ok(r.at('b').status.dead, 'B dropped');
    assert.equal(evs(drop, 'DamageApplied').filter(d => d.targetId === 'a').length, 0, 'the damage that drops B ends the link and answers nothing');
    assert.equal(r.at('monk').conditions.filter(c => c.kind === 'custom' && c.duration.kind === 'while').length, 0, 'the link is gone');
    assert.equal(r.at('a').hp, aAfterAlly);
  });

  it('one target: there is no other target — nothing is linked, and it says so', () => {
    const r = monkTable();
    r.d20(15); r.die(6, 1, 1, 1);
    const events = r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-ht', targetIds: ['a'] } as Command);
    assert.equal(r.at('monk').conditions.filter(c => c.kind === 'custom').length, 0);
    assert.ok(evs(events, 'Note').some(n => /no second target/.test(n.text)));
  });

  it('the monk taking damage answers nothing (the E1 review\'s wrong reading stays gone)', () => {
    const r = monkTable();
    r.d20(15, 15); r.die(6, 1, 1, 1, 1, 1, 1);
    r.do({ type: 'Attack', actorId: 'monk', powerId: 'pw-ht', targetIds: ['a', 'b'] } as Command);
    const aHp = r.at('a').hp; const bHp = r.at('b').hp;
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'monk', effect: { kind: 'damage', damage: { flat: 4, type: [] } } as Effect } as Command);
    assert.equal(r.at('a').hp, aHp);
    assert.equal(r.at('b').hp, bHp);
  });
});
