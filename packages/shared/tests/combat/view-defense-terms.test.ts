/**
 * The player view carries the TERMS behind each effective defence.
 *
 * The engine has always assembled a defence from named parts
 * (`modifiers.defenseWithTerms`), but `view.ts` kept only `.value`, so a seat
 * could read "AC 18" and nothing about where the 18 came from — the delve's
 * actor panel had to answer "no breakdown" while the character sheet could
 * explain the same number line by line.
 *
 * These pin: the terms are published, they add up to the number beside them,
 * they are plain serialisable records, a condition that moves a defence shows
 * up in them, the other side never sees them, and replaying the encounter
 * changes nothing else about the view.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createEncounter, execute } from '../../src/combat/engine.js';
import { view } from '../../src/combat/view.js';
import { replayEvents } from '../../src/combat/replay.js';
import { seededRng } from '../../src/combat/rng.js';
import { arenaSetup } from '../../src/proving/sim.js';
import { quickMonsterSetup } from '../../src/proving/monsterKits.js';
import type { EncounterEvent, PcSetup } from '../../src/combat/types.js';

const hero: PcSetup = {
  id: 'pc-1', kind: 'pc', name: 'Borin', side: 'party', controller: 'host',
  level: 2, maxHp: 31, surges: 11, surgeValue: 7, speed: 5,
  pos: { x: 3, y: 3, elev: 0 }, size: 'medium',
  abilities: { str: 18, con: 15, dex: 12, int: 10, wis: 13, cha: 8 },
  defenses: { ac: 20, fort: 17, ref: 13, will: 12 },
  initiativeBonus: 2, role: 'defender',
  powers: [{
    id: 'p-mba', name: 'Melee Basic Attack', action: 'standard', usage: { kind: 'atWill' },
    keywords: ['weapon'], kind: 'attack', area: { kind: 'melee', reach: 1 },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs: 'ac', bonus: 8, kind: 'melee' },
    hit: [{ kind: 'damage', damage: { dice: '1d8', flat: 4, type: [] } }], miss: [], effect: [], basic: 'melee',
  }],
} as unknown as PcSetup;

const DEF_KEYS = ['ac', 'fort', 'ref', 'will'] as const;

function seatedView(state: Parameters<typeof view>[0]) {
  const v = view(state, 'party');
  const me = v.combatants.find(c => c.id === 'pc-1');
  assert.ok(me, 'the hero is in its own view');
  return { v, me: me! };
}

describe('player view — defence terms', () => {
  const mob = quickMonsterSetup(2, 'brute', 'standard', { id: 'mob-1', pos: { x: 5, y: 3, elev: 0 } });
  let state = createEncounter(arenaSetup(7, [hero], [mob]));
  const rng = seededRng(7);
  const events: EncounterEvent[] = [];
  {
    const res = execute(state, { type: 'StartEncounter', actorId: 'host' }, rng);
    state = res.state; events.push(...res.events);
  }

  it('publishes named terms for every defence, and they total the number beside them', () => {
    const { me } = seatedView(state);
    assert.ok(me.defenseTerms, 'the view carries defenseTerms for the seat');
    for (const key of DEF_KEYS) {
      const terms = me.defenseTerms![key];
      assert.ok(Array.isArray(terms) && terms.length > 0, `${key} has terms`);
      const total = terms.reduce((sum, t) => sum + t.value, 0);
      assert.equal(total, me.effectiveDefenses![key],
        `${key}: the terms (${terms.map(t => `${t.label} ${t.value}`).join(', ')}) must total the published number`);
    }
  });

  it('the terms are plain serialisable records — nothing that a Firestore round trip would lose', () => {
    const { me } = seatedView(state);
    const round = JSON.parse(JSON.stringify(me.defenseTerms));
    assert.deepEqual(round, me.defenseTerms, 'defenseTerms survives JSON unchanged');
    for (const key of DEF_KEYS) {
      for (const t of me.defenseTerms![key]) {
        assert.equal(typeof t.label, 'string');
        assert.equal(typeof t.value, 'number');
        assert.ok(Number.isFinite(t.value));
        assert.deepEqual(Object.keys(t).filter(k => !['label', 'value', 'type'].includes(k)), [],
          'a term carries only label/value/type');
      }
    }
  });

  it('a condition that moves a defence appears in its terms', () => {
    const before = seatedView(state).me;
    const acBefore = before.effectiveDefenses!.ac;
    // Prone is -2 to AC against ranged and +2 against melee (PHB); whichever
    // way this engine scores it, the point is that the TERMS say so rather
    // than the number changing with no account of it.
    const res = execute(state, { type: 'ApplyEffect', actorId: 'host', targetId: 'pc-1',
      effect: { kind: 'condition', condition: 'prone', duration: 'saveEnds' } } as never, rng);
    const proneState = res.state;
    const after = seatedView(proneState).me;
    const acAfter = after.effectiveDefenses!.ac;
    if (acAfter !== acBefore) {
      const delta = acAfter - acBefore;
      const named = after.defenseTerms!.ac.reduce((sum, t) => sum + t.value, 0);
      assert.equal(named, acAfter, 'the moved defence is still fully accounted for by its terms');
      assert.ok(after.defenseTerms!.ac.some(t => t.value === delta || /prone/i.test(t.label)),
        `the ${delta} from prone must be a named term, not an unexplained jump: ${JSON.stringify(after.defenseTerms!.ac)}`);
    } else {
      // No change is a legitimate answer for this engine; the terms must still
      // account for the number.
      const named = after.defenseTerms!.ac.reduce((sum, t) => sum + t.value, 0);
      assert.equal(named, acAfter);
    }
  });

  it('the other side never receives them', () => {
    const enemyView = view(state, 'enemy');
    const hero = enemyView.combatants.find(c => c.id === 'pc-1');
    if (hero) {
      assert.equal(hero.defenseTerms, undefined, 'an enemy seat must not learn the hero\'s defence terms');
      assert.equal(hero.effectiveDefenses, undefined);
    }
  });

  it('a replayed encounter produces the same view, terms included', () => {
    const live = view(state, 'party');
    const replayed = replayEvents(arenaSetup(7, [hero], [mob]), events, state.rngLog ?? []);
    const again = view(replayed.state, 'party');
    assert.deepEqual(JSON.parse(JSON.stringify(again)), JSON.parse(JSON.stringify(live)),
      'replay must reproduce the view byte for byte — the new field included and nothing else moved');
  });
});
