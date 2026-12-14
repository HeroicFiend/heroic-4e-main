/**
 * 0.8.363 (lane E) — a user's hybrid druid|fighter "Stamp" (ticket 95lkHNlqrQ7iKgz3YuVP):
 *   1) "it's marking because of combat challenge even for my druid attacks, combat challenge on the hybrid only applies to
 *      fighter attacks" — Combat Challenge (Hybrid) (ID_FMP_CLASS_FEATURE_1528): "Every time you attack an enemy with your
 *      fighter powers or your fighter paragon path powers, whether the attack hits or misses, you can choose to mark that
 *      target."
 *   2) "once marked, it's not prompting me to apply 'marked scourge' damage" — Marked Scourge (ID_FMP_FEAT_404): "Once per
 *      round, you can add your Wisdom modifier to your damage roll against an enemy marked by you."
 * Stamp's cards as seated in the run (Echoing Assault — fighter; Grasping Claws — druid; Blood Moon Frenzy — Blood Moon
 * Stalker, a druid path), with the class names the seat now gives a hybrid's cards (client heroSetup.ts
 * `hybridBaseClassNames`) and the mark scoped as the seat scopes it (`scopeHybridClassTriggers`, `bindClassParagonPath`;
 * tests/unit/e-1205-hybrid-class-scope.test.ts). Wisdom 28 (+9).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e-1205-hybrid-fighter.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature, triggerRewritesFrom } from '../../src/combat/compileFeature.js';
import type { PowerDef, TriggerDef } from '../../src/combat/types.js';
import { encounter, evs, monster, pc, runner, type Runner } from './harness.js';

const ABIL = { str: 0, con: 3, dex: 8, int: 1, wis: 9, cha: 1 };
/** Stamp's scores in the run's setup. */
const SCORES = { str: 10, con: 17, dex: 26, int: 12, wis: 28, cha: 13 };
const CC_HYBRID = 'Every time you attack an enemy with your fighter powers or your fighter paragon path powers, whether the attack hits or misses, you can choose to mark that target. The mark lasts until the end of your next turn. While a target is marked, it takes a -2 penalty to attack rolls if its attack doesn\'t include you as a target. A creature can be subject to only one mark at a time. A new mark supersedes a mark that was already in place.In addition, you gain the Combat Challenge power.';
const MARKED_SCOURGE = 'Once per round, you can add your Wisdom modifier to your damage roll against an enemy marked by you.';

const compiled = (name: string, text: string, kind = 'feat') =>
  compileFeature({ id: name, name, kind, text } as never, { level: 30, abilities: ABIL, className: 'hybrid druid / fighter' } as never);

const echoingAssault = (): PowerDef => ({
  id: 'fb16b9f8-b541-40a2-906b-8cebea2a33af', name: 'Echoing Assault', action: 'standard', usage: { kind: 'atWill' }, keywords: ['martial', 'weapon'], kind: 'attack',
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 23, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }], miss: [], effect: [], className: 'fighter',
} as never);
const graspingClaws = (): PowerDef => ({
  id: 'a7a832a7-16f2-4a7c-9886-2b0594185fda', name: 'Grasping Claws', action: 'standard', usage: { kind: 'atWill' }, keywords: ['implement', 'primal'], kind: 'attack',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 30, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }], miss: [], effect: [], className: 'druid',
} as never);
const bloodMoonFrenzy = (): PowerDef => ({
  id: 'ID_FMP_POWER_5081', name: 'Blood Moon Frenzy', action: 'minor', usage: { kind: 'atWill' }, keywords: ['implement', 'primal'], kind: 'attack',
  area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ref', bonus: 30, kind: 'melee', implement: true },
  hit: [{ kind: 'damage', damage: { flat: 10, type: [] } }], miss: [], effect: [], className: 'id_fmp_paragon_path_266',
} as never);

/** The seat's scoping of Combat Challenge (Hybrid) for Stamp: fighter powers; his path is not a fighter path. */
function ccTriggers(scoped: boolean): TriggerDef[] {
  const t = compiled('Combat Challenge (Hybrid)', CC_HYBRID, 'classFeature').triggers;
  if (scoped) for (const x of t) if (x.when === 'afterAttack') x.filter = { ...(x.filter ?? {}), powerClass: ['fighter'] };
  return t;
}

function stamp(triggers: TriggerDef[]): Runner {
  const r = runner(encounter({
    combatants: [
      monster('ogre', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: -10, maxHp: 500 }),
      pc('stamp', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: SCORES as never, triggers, powers: [echoingAssault(), graspingClaws(), bloodMoonFrenzy()] }),
    ],
  }));
  r.start();
  r.untilTurn('stamp');
  return r;
}
const markedByStamp = (r: Runner) => r.at('ogre').marks?.some?.((m: { byId?: string; sourceId?: string }) => (m.byId ?? m.sourceId) === 'stamp')
  || r.at('ogre').conditions.some(c => c.kind === 'marked' && c.sourceId === 'stamp');
const attack = (r: Runner, powerId: string, d20 = 15) => { r.d20(d20); return r.do({ type: 'Attack', actorId: 'stamp', powerId, targetIds: ['ogre'] }); };

describe('E item 3a — Combat Challenge (Hybrid) marks with fighter powers only (95lkHNlq)', () => {
  it('a druid power (Grasping Claws) does not mark', () => {
    const r = stamp(ccTriggers(true));
    attack(r, 'a7a832a7-16f2-4a7c-9886-2b0594185fda');
    assert.equal(markedByStamp(r), false);
  });

  it('a fighter power (Echoing Assault) marks, hit or miss', () => {
    const r = stamp(ccTriggers(true));
    attack(r, 'fb16b9f8-b541-40a2-906b-8cebea2a33af', 2);
    assert.equal(markedByStamp(r), true);
  });

  it('his paragon path power (Blood Moon Stalker, a druid path) does not mark', () => {
    const r = stamp(ccTriggers(true));
    attack(r, 'ID_FMP_POWER_5081');
    assert.equal(markedByStamp(r), false);
  });

  it('unscoped (as 0.8.362 seated it — the mark is an afterAttack trigger, only hit triggers were scoped) the druid power marked', () => {
    const r = stamp(ccTriggers(false));
    attack(r, 'a7a832a7-16f2-4a7c-9886-2b0594185fda');
    assert.equal(markedByStamp(r), true);
  });
});

describe('E item 3b — Marked Scourge: Wisdom modifier to damage against an enemy he marked, once per round (95lkHNlq)', () => {
  it('the feat is read as a hit trigger (and no longer as a rewrite of a feature called "your")', () => {
    assert.deepEqual(triggerRewritesFrom([{ name: 'Marked Scourge', text: MARKED_SCOURGE }]), []);
    const ms = compiled('Marked Scourge', MARKED_SCOURGE);
    assert.equal(ms.verdict, 'automated', JSON.stringify(ms.lines));
    assert.equal(ms.triggers.length, 1);
    assert.equal(ms.triggers[0].when, 'hit');
    assert.deepEqual(ms.triggers[0].filter, { onlyIfMarkedByMe: true, oncePerRound: true });
  });

  it('marked by a fighter power, the next hit (a druid power) deals +9; the third hit that round does not', () => {
    const r = stamp([...ccTriggers(true), ...compiled('Marked Scourge', MARKED_SCOURGE).triggers]);
    const hp0 = r.at('ogre').hp;
    attack(r, 'fb16b9f8-b541-40a2-906b-8cebea2a33af'); // marks after the attack: no Scourge on this one
    const hp1 = r.at('ogre').hp;
    assert.equal(hp0 - hp1, 10);
    assert.equal(markedByStamp(r), true);
    r.do({ type: 'SpendActionPoint', actorId: 'stamp' } as never);
    attack(r, 'a7a832a7-16f2-4a7c-9886-2b0594185fda');
    const hp2 = r.at('ogre').hp;
    assert.equal(hp1 - hp2, 19, '10 + Wisdom 9');
    attack(r, 'ID_FMP_POWER_5081');
    assert.equal(hp2 - r.at('ogre').hp, 10, 'once per round');
  });

  it('an unmarked enemy takes no Scourge damage', () => {
    const r = stamp(compiled('Marked Scourge', MARKED_SCOURGE).triggers);
    const hp0 = r.at('ogre').hp;
    const events = attack(r, 'a7a832a7-16f2-4a7c-9886-2b0594185fda');
    assert.equal(hp0 - r.at('ogre').hp, 10);
    assert.equal(evs(events, 'AttackResolved').length, 1);
  });
});
