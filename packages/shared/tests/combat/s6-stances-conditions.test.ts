/**
 * Rules battery — Update 1, Session S6 (Phase 6): stances, auras, zones,
 * conditions and durations, in the engine.
 *
 * Each row: one phrase family reaching the board — a stance entered with its
 * riders on the stance clock and ended by the owner's own command, by another
 * stance of its shape, by unconsciousness; a scoped trigger that lives and
 * dies with the stance; an aura granted for a clock and what an enemy has
 * while inside it; a zone's "while within" riders and a zone that follows its
 * owner; regeneration gated on bloodied and a "while bloodied" clock; the
 * restrictions the verbs consult; a labelled effect with a save that must
 * fail; the clocks that end on an event; a mark on "one or two"; the mark's
 * own clock ending a rider.
 *
 * Contract: ENGINE-SEMANTICS.md §3.8, §3.11 and the S6 section.
 *
 * Run: npx tsx --test packages/shared/tests/combat/s6-stances-conditions.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, key, mba, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Effect, PcSetup } from '../../src/combat/index.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';

const AB = { str: 18, con: 16, dex: 16, int: 10, wis: 14, cha: 20 };

/** The hero at (2,2) acting first, an orc where the row puts it (adjacent by default), optional extras. */
function duel(powers: PowerDef[], opts: { orcAt?: { x: number; y: number }; hero?: Partial<PcSetup>; extra?: Parameters<typeof encounter>[0]['combatants']; orcHp?: number } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, maxHp: 60, ...opts.hero }),
    monster('orc', { pos: { ...(opts.orcAt ?? { x: 3, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: opts.orcHp ?? 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ...(opts.extra ?? []),
  ] }));
  r.start();
  r.d20(15, 15, 15, 15, 15, 15, 15, 15);
  return r;
}

/** A melee weapon attack that always hits (bonus +20 against AC 10). */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
    ...extra,
  });
}

/** A minor-action utility that applies its effects to the user (a stance card). */
function stanceCard(id: string, name: string, effect: Effect[], extra: Partial<PowerDef> = {}): PowerDef {
  return power({ id, name, kind: 'utility', action: 'minor', usage: { kind: 'daily' }, keywords: ['martial', 'stance'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect, ...extra });
}

const stanceId = (r: Runner, id: string): string => r.at(id).conditions.find(x => x.kind === 'stance')!.id;

// ── Stances ──────────────────────────────────────────────────────────────

describe('S6 — stances: entry, the stance clock, the owner ending it, another of its shape, unconsciousness', () => {
  it('Defensive Stance: the riders ride the stance; EndEffect (free, off-turn allowed) ends the stance and every rider', () => {
    // GIVEN a stance card whose riders carry the `stance` clock.
    const r = duel([stanceCard('pw-def', 'Defensive Stance', [
      { kind: 'stance', label: 'defensive stance', modifiers: [], form: 'stance' },
      { kind: 'condition', condition: 'slowed', duration: 'stance', who: 'self' },
      { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'stance', who: 'self' },
    ])]);
    // WHEN it is used.
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-def' });
    // THEN the stance and its riders are on the hero, the riders on the stance clock.
    assert.equal(ev(events, 'StanceEntered').label, 'defensive stance');
    assert.equal(has(r.at('hero'), 'slowed'), true);
    assert.equal(has(r.at('hero'), 'defenseBonus'), true);
    assert.equal(r.at('hero').conditions.find(x => x.kind === 'slowed')!.duration.kind, 'stance');
    // AND on the orc's turn the hero may still end its stance (a free action, any time it can act).
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const leg = r.check({ type: 'EndEffect', actorId: 'hero', effectId: stanceId(r, 'hero') });
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: stanceId(r, 'hero') });
    assert.equal(ev(ended, 'StanceEnded').reason, 'ended');
    assert.equal(has(r.at('hero'), 'stance'), false);
    assert.equal(has(r.at('hero'), 'slowed'), false, 'the slow rode the stance');
    assert.equal(has(r.at('hero'), 'defenseBonus'), false, 'the bonus rode the stance');
    assert.ok(evs(ended, 'ConditionEnded').some(e => e.kind === 'slowed' && e.reason === 'stanceEnded'));
  });

  it('a second stance replaces the first (its riders end); a rage and a stance coexist', () => {
    const r = duel([
      stanceCard('pw-a', 'Stance A', [{ kind: 'stance', label: 'a', modifiers: [], form: 'stance' }, { kind: 'resist', value: 5, type: 'all', duration: 'stance', who: 'self' }]),
      stanceCard('pw-b', 'Stance B', [{ kind: 'stance', label: 'b', modifiers: [], form: 'stance' }]),
      stanceCard('pw-r', 'Rage', [{ kind: 'stance', label: 'macetail', modifiers: [], form: 'rage' }], { keywords: ['primal', 'rage'] }),
    ]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-a' });
    assert.equal(has(r.at('hero'), 'resist'), true);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-b' });
    assert.equal(ev(events, 'StanceEntered').replaced, 'a');
    assert.equal(ev(events, 'StanceEnded').reason, 'superseded');
    assert.equal(has(r.at('hero'), 'resist'), false, "the first stance's rider ended with it");
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-r' });
    const stances = r.at('hero').conditions.filter(x => x.kind === 'stance');
    assert.deepEqual(stances.map(s => s.sourceLabel).sort(), ['b', 'macetail'], 'a stance and a rage together');
  });

  it('a rider on a form\'s clock survives an unrelated rage ending; the form ending takes it (the second review\'s finding)', () => {
    const r = duel([
      stanceCard('pw-ws', 'Wild Shape', [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true }], { usage: { kind: 'atWill' } }),
      stanceCard('pw-r', 'Rage', [{ kind: 'stance', label: 'macetail', modifiers: [], form: 'rage' }], { keywords: ['primal', 'rage'] }),
    ]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ws' });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-r' });
    // Bear Up: "While you are bloodied and in beast form, you have regeneration 5." — a rider on the FORM's clock.
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { kind: 'regeneration', amount: 5, whileBloodied: true, duration: { kind: 'stanceOf', form: 'form' }, who: 'self' } });
    assert.equal(has(r.at('hero'), 'regeneration'), true);
    const rage = r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'rage')!;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: rage.id });
    assert.equal(has(r.at('hero'), 'regeneration'), true, 'the rage ending left the form\'s rider alone');
    const form = r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'form')!;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: form.id });
    assert.equal(has(r.at('hero'), 'regeneration'), false, 'the form ending took its rider');
  });

  it('a rider on the bare stance clock with no stance on the owner rides the plain stance shape: a later rage\'s end leaves it, a stance\'s end takes it (the third review\'s finding)', () => {
    const r = duel([
      stanceCard('pw-r', 'Rage', [{ kind: 'stance', label: 'macetail', modifiers: [], form: 'rage' }], { keywords: ['primal', 'rage'] }),
      stanceCard('pw-a', 'Stance A', [{ kind: 'stance', label: 'a', modifiers: [], form: 'stance' }]),
    ]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'stance', who: 'self' } });
    assert.equal(r.at('hero').conditions.find(x => x.kind === 'defenseBonus')!.duration.kind, 'stance');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-r' });
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: r.at('hero').conditions.find(x => x.kind === 'stance')!.id });
    assert.equal(has(r.at('hero'), 'defenseBonus'), true, 'the rage was not its stance');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-a' });
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: r.at('hero').conditions.find(x => x.kind === 'stance')!.id });
    assert.equal(has(r.at('hero'), 'defenseBonus'), false, 'the stance was');
  });

  it('falling unconscious ends the stance', () => {
    const r = duel([stanceCard('pw-a', 'Stance A', [{ kind: 'stance', label: 'a', modifiers: [], form: 'stance' }])]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-a' });
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'unconscious', duration: 'saveEnds' } });
    assert.equal(ev(events, 'StanceEnded').reason, 'sourceDown');
    assert.equal(has(r.at('hero'), 'stance'), false);
  });

  it('a form entered by a power is left by using the power again (Wild Shape)', () => {
    const r = duel([stanceCard('pw-ws', 'Wild Shape', [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true }], { usage: { kind: 'atWill' } })]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ws' });
    assert.equal(has(r.at('hero'), 'stance'), true);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-ws' });
    assert.equal(ev(events, 'StanceEnded').label, 'beast');
    assert.equal(has(r.at('hero'), 'stance'), false);
  });

  it('a scoped trigger ("whenever an enemy hits you with a melee attack, it falls prone") fires while the stance lasts and not after', () => {
    const r = duel([stanceCard('pw-s', 'Silver Flame', [
      { kind: 'stance', label: 'silver flame', modifiers: [], form: 'stance' },
      { kind: 'grantTrigger', duration: 'stance', who: 'self', trigger: { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] }, then: { effects: [{ kind: 'knockProne', who: 'target' }] }, actionCost: 'none', auto: true, label: 'Silver Flame' } },
    ])], { extra: [] });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-s' });
    // The orc's attack hits the hero (its bonus against the hero's AC): the granted trigger knocks it prone.
    r.at('orc').powers.push({ def: strike('pw-orc', { name: 'Orc Strike' }), expended: false } as never);
    r.endTurn();
    const hit = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['hero'] });
    assert.ok(evs(hit, 'TriggerFired').some(t => t.label === 'Silver Flame'), 'the stance trigger fired');
    assert.equal(has(r.at('orc'), 'prone'), true);
    // AND once the stance is gone the trigger is gone with it.
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: stanceId(r, 'hero') });
    r.do({ type: 'StandUp', actorId: 'orc' });
    r.endTurn();
    r.untilTurn('orc');
    const again = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orc', targetIds: ['hero'] });
    assert.ok(!evs(again, 'TriggerFired').some(t => t.label === 'Silver Flame'), 'no trigger after the stance ended');
  });
});

// ── Auras and zones ──────────────────────────────────────────────────────

describe('S6 — an aura granted for a clock, and what a creature has while inside a zone or an aura', () => {
  it('Briar Thicket: the aura goes up; an adjacent enemy cannot shift while inside; stepping out ends it; the clock takes the aura down', () => {
    const r = duel([power({
      id: 'pw-briar', name: 'Briar Thicket', kind: 'utility', action: 'minor', usage: { kind: 'daily' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'aura', radius: 1, duration: 'eont', label: 'Briar Thicket', effects: { grantCA: true, whileInside: [{ kind: 'condition', condition: 'cannotShift', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' } }],
    })], { orcAt: { x: 3, y: 2 } });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-briar' });
    assert.equal(ev(events, 'AuraActivated').radius, 1);
    assert.equal(has(r.at('hero'), 'aura'), true);
    assert.equal(has(r.at('orc'), 'cannotShift'), true, 'the adjacent orc has what the aura gives while inside');
    assert.equal(r.at('orc').conditions.find(x => x.kind === 'cannotShift')!.duration.kind, 'while');
    // The orc walks away: the rider ends when it is no longer inside.
    r.endTurn();
    r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2), cell(5, 2)], mode: 'walk' });
    assert.equal(has(r.at('orc'), 'cannotShift'), false, 'left the aura');
    // Back in, and it is back.
    r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2), cell(3, 2)], mode: 'walk' });
    assert.equal(has(r.at('orc'), 'cannotShift'), true, 'inside again');
    // The aura's clock (the end of the hero's next turn) takes it down and the orc's rider with it.
    r.untilTurn('hero');
    const gone = r.endTurn();
    assert.equal(ev(gone, 'AuraEnded').label, 'Briar Thicket');
    assert.equal(r.at('hero').passives.auras.length, 0);
    assert.equal(has(r.at('orc'), 'cannotShift'), false);
  });

  it('Numinous Shield: "you and your allies gain a +2 power bonus to AC while within the zone" reaches the owner inside its own zone, and follows it when the zone moves with it', () => {
    const r = duel([power({
      id: 'pw-num', name: 'Numinous Shield', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, keywords: ['zone'], area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      effect: [{ kind: 'zone', label: 'Numinous Shield', shape: { kind: 'closeBurst', size: 1 }, duration: 'encounter', follows: 'self', effects: { whileInside: [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' }], filters: { whileInside: 'allyOrSelf' }, filter: 'ally' } }],
    })], { orcAt: { x: 3, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-num' });
    assert.equal(has(r.at('hero'), 'defenseBonus'), true, 'the owner stands inside its own zone');
    assert.equal(has(r.at('orc'), 'defenseBonus'), false, 'an enemy inside gets nothing');
    // The hero walks two squares: the zone re-centres on it and the bonus stays.
    const moved = r.do({ type: 'Move', actorId: 'hero', path: [cell(2, 3), cell(2, 4)], mode: 'walk' });
    const z = r.state.zones[0];
    assert.ok(evs(moved, 'ZoneMoved').length >= 1);
    assert.ok(z.cells.includes(key(2, 4)) && z.cells.includes(key(1, 5)), 'the zone is centred on the new square');
    assert.equal(has(r.at('hero'), 'defenseBonus'), true);
  });
});

// ── Regeneration, restrictions, labelled effects, saves ──────────────────

describe('S6 — regeneration gates and the "while bloodied" clock', () => {
  it('"regeneration 5 while you are bloodied" ticks only while bloodied; "until no longer bloodied" ends the rider when healed above it', () => {
    const r = duel([]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter', who: 'self' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'regeneration', amount: 3, duration: { kind: 'while', state: 'bloodied', who: 'subject', also: 'encounter' }, who: 'self' } });
    // Not bloodied: the second rider's clock never held, and the first does not tick.
    assert.equal(r.at('hero').conditions.filter(x => x.kind === 'regeneration').length, 1, 'the "while bloodied" rider ended at once: the hero is not bloodied');
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 50 });
    r.untilTurn('hero');
    noEv(r.log.slice(-12), 'Regenerated');
    // Bloodied: the gated rider ticks.
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: 20 });
    r.endTurn();
    const back = r.untilTurn('hero');
    assert.equal(ev(back, 'Regenerated').amount, 5);
  });
});

describe('S6 — the restrictions the verbs consult', () => {
  it('"cannot stand up (save ends)" refuses StandUp; "cannot take move actions" empties the move budget', () => {
    const r = duel([]);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne', who: 'target' }, sourceId: 'hero' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'restrict', forbids: ['standUp'], text: "can't stand up", duration: 'saveEnds', who: 'target' }, sourceId: 'hero' });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'restrict', forbids: ['moveActions'], duration: 'eont', who: 'target' }, sourceId: 'hero' });
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const stand = r.check({ type: 'StandUp', actorId: 'orc' });
    assert.equal(stand.legal, false);
    assert.ok(stand.reasons.some(x => /cannot stand up/i.test(x)), stand.reasons.join('|'));
    assert.equal(r.at('orc').actions.move, 0, 'no move action this turn');
  });

  it('"cannot gain combat advantage" takes the flank away; "cannot be marked" refuses the mark; "doesn\'t benefit from resistances" lets the damage through', () => {
    const r = duel([strike('pw-swing')], { extra: [pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5, abilities: AB })] });
    // Flanking with the ally across the orc: combat advantage.
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] }).preview!.perTarget![0].ca, true);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'restrict', forbids: ['gainCA'], duration: 'eont', who: 'self' } });
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] }).preview!.perTarget![0].ca, false, 'no combat advantage while restricted');
    // The mark refused.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'restrict', forbids: ['beMarked'], duration: 'eont', who: 'target' }, sourceId: 'hero' });
    const marked = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'mark', duration: 'eont', who: 'target' } });
    assert.equal(ev(marked, 'RestrictionRefused').what, 'beMarked');
    assert.equal(r.at('orc').marks.markedBy, null);
    // Resistances denied: resist 5 all on the orc, 5 damage lands in full.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'resist', value: 5, type: 'all', duration: 'encounter', who: 'target' } });
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'restrict', forbids: ['resistances'], duration: 'eont', who: 'target' }, sourceId: 'hero' });
    const hit = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    assert.equal(ev(hit, 'DamageApplied').amount, 5);
  });

  it('a labelled effect ("affected by shade venom") shows its name; "fails its next saving throw" fails it whatever the die shows', () => {
    const r = duel([]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'affectedBy', label: 'shade venom', duration: 'saveEnds', who: 'target' } });
    assert.equal(r.at('orc').conditions.find(x => x.kind === 'custom')!.data?.label, 'shade venom');
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'saveModifier', failNext: true, who: 'target' } });
    assert.equal(r.at('orc').conditions.find(x => x.kind === 'custom')!.data?.failNextSave, true);
    r.endTurn();
    r.d20(20);
    const end = r.endTurn();
    const save = ev(end, 'SaveRolled');
    assert.ok(save.natural >= 10, `the die would have passed (${save.natural})`);
    assert.equal(save.success, false, 'a passing die still fails: the next save was forced');
    assert.equal(has(r.at('orc'), 'custom'), true);
  });
});

describe('S6 — a trigger about one creature ("If the target moves on its next turn, it takes 5 damage")', () => {
  it('fires for the target\'s own move only, not another enemy\'s, and ends on its clock', () => {
    // A basic attack of its own, so the opportunity attack the orc provokes by leaving is not the ploy again.
    const r = duel([mba(20, '1d8+3', { id: 'pw-mba' }), strike('pw-ploy', { name: 'Harrier\'s Ploy', hit: [
      { kind: 'damage', damage: { flat: 5, type: [] } },
      { kind: 'grantTrigger', who: 'self', duration: 'eont', trigger: { when: 'moved', who: 'enemy', filter: { onlySubject: 'target' }, then: { effects: [{ kind: 'damage', damage: { flat: 5, type: [] }, who: 'target' }] }, actionCost: 'none', auto: true, label: 'Harrier\'s Ploy' } },
    ] })], { extra: [monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 100 })] });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-ploy', targetIds: ['orc'] });
    const granted = r.at('hero').conditions.find(x => x.data?.trigger)!;
    assert.equal(granted.data?.trigger?.filter?.subjectId, 'orc', 'the trigger is about the target');
    // The other orc (acting between them) moves: nothing.
    r.endTurn();
    assert.equal(r.turn(), 'orc2');
    const hp2 = r.at('orc2').hp;
    const other = r.do({ type: 'Move', actorId: 'orc2', path: [cell(1, 3)], mode: 'walk' });
    // CORRECTED (pass69 GAP-1, PHB p.290 "Opportunity Attacks — Moving"): orc2 stands at (2,3),
    // adjacent to the hero at (2,2), so walking out of that square now provokes the hero's melee
    // basic attack wherever the step lands — (1,3) is still adjacent, which used to suppress it.
    // That opportunity damage is not the ploy, and the subject of this test is the ploy, so assert
    // the ploy directly instead of resting on orc2's hit points being untouched.
    assert.ok(evs(other, 'OAProvoked').some(o => o.moverId === 'orc2' && o.byId === 'hero'), 'leaving an adjacent square provokes');
    assert.equal(evs(other, 'TriggerFired').filter(t => t.label === "Harrier's Ploy").length, 0, 'the ploy is about the target, not another enemy');
    const onOrc2 = evs(other, 'DamageApplied').filter(d => d.targetId === 'orc2');
    assert.ok(onOrc2.every(d => !/Harrier/.test(String(d.label ?? ''))), 'no ploy damage landed on another enemy');
    assert.equal(r.at('orc2').hp, hp2 - onOrc2.reduce((n, d) => n + d.amount, 0), 'only the opportunity attack touched orc2');
    // The target moves: 5 damage.
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const moved = r.do({ type: 'Move', actorId: 'orc', path: [cell(4, 2)], mode: 'walk' });
    assert.ok(evs(moved, 'TriggerFired').some(t => t.label === 'Harrier\'s Ploy'), 'the ploy fired on the target\'s move');
    // (Leaving the hero's reach also provokes its basic attack — a second, separate DamageApplied.)
    assert.ok(evs(moved, 'DamageApplied').some(d => d.targetId === 'orc' && d.amount === 5 && /Harrier/.test(String(d.label ?? ''))), 'the ploy\'s 5 damage landed on the target');
    // The clock (the end of the hero's next turn) takes the trigger away.
    r.untilTurn('hero');
    r.endTurn();
    assert.equal(r.at('hero').conditions.some(x => x.data?.trigger), false, 'the granted trigger ended on its clock');
  });
});

describe('S6 — clocks that end on an event, hold on a state, and the mark on "one or two"', () => {
  it('"invisible until you attack": the attack ends it; "until the target moves": the target\'s own move ends it, a push does not', () => {
    const r = duel([strike('pw-swing')]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { kind: 'condition', condition: 'invisible', duration: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'encounter' }, who: 'self' } });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEvent', event: 'moves', who: 'subject' }, who: 'target' } });
    assert.equal(has(r.at('hero'), 'invisible'), true);
    const swing = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    assert.ok(evs(swing, 'ConditionEnded').some(e => e.kind === 'invisible' && e.reason === 'event'), 'the attack ended the invisibility');
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'orc', effect: { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' } });
    assert.equal(has(r.at('orc'), 'dazed'), true, 'a push is not the target moving');
    r.endTurn();
    r.do({ type: 'Move', actorId: 'orc', path: [cell(5, 2)], mode: 'walk' });
    assert.equal(has(r.at('orc'), 'dazed'), false, 'its own move ended the daze');
  });

  it('"until you use this power again": the next use of the same power ends the earlier use\'s effect before its own lands', () => {
    const r = duel([power({ id: 'pw-light', name: 'Light', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      effect: [{ kind: 'condition', condition: 'concealed', duration: { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner' }, who: 'target' }] })]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-light', targetIds: ['orc'] });
    const first = r.at('orc').conditions.find(x => x.kind === 'concealed')!;
    assert.equal(first.duration.kind, 'untilEvent');
    const again = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-light', targetIds: ['orc'] });
    assert.ok(evs(again, 'ConditionEnded').some(e => e.effectId === first.id && e.reason === 'event'));
    const second = r.at('orc').conditions.find(x => x.kind === 'concealed')!;
    assert.notEqual(second.id, first.id, 'the new use put its own on');
  });

  it('"until you use this power again" is THAT power\'s clock: another power\'s use leaves the effect on (Phase 3 marks)', () => {
    // Before, the clock carried no power name and ANY power the owner used ended it (Aegis of Ensnarement's mark ended
    // on the swordmage's melee basic attack). The clock is stamped with the power that applied it.
    const r = duel([power({ id: 'pw-light', name: 'Light', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      effect: [{ kind: 'condition', condition: 'concealed', duration: { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner' }, who: 'target' }] }), strike('pw-swing')]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-light', targetIds: ['orc'] });
    const inst = r.at('orc').conditions.find(x => x.kind === 'concealed')!;
    assert.equal(inst.duration.kind === 'untilEvent' ? inst.duration.powerName : null, 'Light', 'the clock names the power that applied it');
    const swing = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    assert.equal(evs(swing, 'ConditionEnded').some(e => e.effectId === inst.id), false);
    assert.equal(has(r.at('orc'), 'concealed'), true);
  });

  it('"until you use the wild shape power again" (Form of the Primeval Bear) names Wild Shape: a beast form attack keeps the form, Wild Shape ends it', () => {
    // GIVEN the prod card (ID_FMP_POWER_10840), compiled as the sheet compiles it, and a druid who has assumed the form.
    const form = compilePcPower({
      id: 'pw-form-bear', name: 'Form of the Primeval Bear', usage: 'daily', usageRaw: null, actionType: 'Minor', attackType: 'Personal',
      rangeLine: null, keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid', level: 1, target: null, attackLine: null,
      hitLine: null, missLine: null, triggerLine: null, specialLine: null, requirementLine: null, sustainLine: null,
      effectLine: 'You assume the form of the primeval bear until the end of the encounter, or until you use the wild shape power again. While you are in this form, you gain a +1 bonus to damage rolls with beast form powers. Once before the end of the encounter, you can use the Primeval Bear Attack power.',
      secondaryAttackLine: null, secondaryTargetLine: null, secondaryHitLine: null, secondaryMissLine: null,
      computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: null,
    }, { level: 1, abilities: AB }).def;
    const wildShape = power({ id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'],
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true }] });
    const claws = strike('pw-claws', { name: 'Grasping Claws', keywords: ['beast form', 'implement', 'primal'] });
    const r = duel([form, wildShape, claws], { hero: { className: 'druid' } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-form-bear' });
    const bear = r.at('hero').conditions.find(x => x.kind === 'stance')!;
    assert.equal(bear.sourceLabel, 'primeval bear');
    // WHEN the druid swings a beast form attack — THEN the form holds
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-claws', targetIds: ['orc'] });
    assert.ok(r.at('hero').conditions.some(x => x.id === bear.id), 'another power is not the wild shape power');
    // WHEN it uses Wild Shape — THEN the bear form ends on the use the clock names
    r.endTurn();
    r.untilTurn('hero');
    const shaped = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wild-shape' });
    assert.ok(evs(shaped, 'ConditionEnded').some(e => e.effectId === bear.id && e.reason === 'event'));
  });

  it('"or until you end it as a minor action": EndEffect at that cost on the owner\'s turn; refused on someone else\'s', () => {
    const r = duel([]);
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { kind: 'resist', value: 5, type: 'all', duration: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' }, who: 'self' } });
    const inst = r.at('hero').conditions.find(x => x.kind === 'resist')!;
    r.endTurn();
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: inst.id }).legal, false, "not the hero's turn");
    r.untilTurn('hero');
    assert.equal(r.at('hero').actions.minor, 1);
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: inst.id });
    assert.ok(evs(ended, 'ConditionEnded').some(e => e.effectId === inst.id && e.reason === 'ended'));
    assert.equal(r.at('hero').actions.minor, 0, 'the minor action was spent');
  });

  it('"until the mark ends": the rider on the marked creature ends when the mark ends; "one or two enemies adjacent to you" marks at most two', () => {
    const r = duel([], { extra: [
      monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('orc3', { pos: { x: 1, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] });
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { kind: 'mark', duration: 'eont', who: 'eachAdjacentEnemy', max: 2 } });
    const marked = ['orc', 'orc2', 'orc3'].filter(id => r.at(id).marks.markedBy === 'hero');
    assert.equal(marked.length, 2, 'at most two of the three adjacent enemies');
    const one = marked[0];
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: one, effect: { kind: 'condition', condition: 'weakened', duration: { kind: 'while', state: 'markedBy', who: 'subject' }, who: 'target' } });
    assert.equal(has(r.at(one), 'weakened'), true);
    const gone = r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: one, effect: { kind: 'endEffects', which: ['marked'], who: 'target' } });
    assert.ok(evs(gone, 'ConditionEnded').some(e => e.kind === 'weakened' && e.reason === 'stateEnded'), 'the rider ended with the mark');
  });
});
