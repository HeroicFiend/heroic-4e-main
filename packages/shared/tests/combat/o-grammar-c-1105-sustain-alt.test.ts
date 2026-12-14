/**
 * 0.8.351 — lane O-GRAMMAR-C item 5: a card's other Sustain lines are other ways to sustain it.
 *
 * Prod text (heroic4e.com/api/entries/ID_FMP_POWER_3544, read Nov 5) — Feylights (Evermeet Warlock Utility 12, Daily, Minor,
 * Close burst 3): Effect "You create a zone of bright light until the end of your next turn. …"; "Sustain Minor: The zone lasts
 * until the end of your next turn, but its radius shrinks by 1 square (to a minimum of burst 1)."; "Sustain Standard: The zone
 * lasts until the end of your next turn, and its radius increases by 1 square."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-sustain-alt.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner } from './harness.js';
import type { Effect } from '../../src/combat/index.js';
import { view } from '../../src/combat/view.js';
import { compileCard } from './d-grammar-1103-kit.js';

const FEYLIGHTS = compileCard({
  id: 'ID_FMP_POWER_3544', name: 'Feylights', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 3', keywords: 'Arcane, Zone',
  Effect: 'You create a zone of bright light until the end of your next turn. All insubstantial creatures lose that quality while in the zone. All effects of concealment (including invisibility) are negated within the zone.',
  'Sustain Minor': 'The zone lasts until the end of your next turn, but its radius shrinks by 1 square (to a minimum of burst 1).',
  'Sustain Standard': 'The zone lasts until the end of your next turn, and its radius increases by 1 square.',
});
const zoneOf = () => FEYLIGHTS.def.effect.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;

// More of the noted Sustain lines read now (prod text, read Nov 5).
const HADAR = compileCard({
  id: 'ID_FMP_POWER_62', name: 'Hunger of Hadar', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10 squares', keywords: 'Arcane, Implement, Necrotic, Zone',
  Effect: 'The burst creates a zone of darkness until the end of your next turn, blocking line of sight. Creatures that enter or start their turns in the zone take 2d10 necrotic damage. A creature can only take this damage once per round.',
  'Sustain Minor': 'The zone persists until the end of your next turn, and you make a secondary attack.',
  ' Secondary Attack': 'Constitution vs. Fortitude', ' Secondary Target': 'Each creature within the zone', ' Hit': '1d6 + Constitution modifier necrotic damage.',
} as never);
const CALL_LIGHTNING = compileCard({
  id: 'ID_FMP_POWER_6576', name: 'Call Lightning Storm', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10 squares', keywords: 'Implement, Lightning, Primal, Zone',
  Target: 'Each creature in burst', Attack: 'Wisdom vs. Reflex', Hit: '2d6 + Wisdom modifier lightning damage.',
  Effect: 'The burst creates a zone of wind and lightning that lasts until the end of your next turn. Any creature that enters the zone or starts its turn there is slowed until the end of your next turn. As a move action, you can move the zone 5 squares.',
  'Sustain Minor': 'The zone persists, and each creature within it takes 5 lightning damage.',
});
const SOLID_FOG = compileCard({
  id: 'ID_FMP_POWER_7180', name: 'Solid Fog', usage: 'Daily', action: 'Minor Action', attackType: 'Close blast 3', keywords: 'Divine, Zone',
  Effect: 'The burst creates a zone of dense fog that lasts until the end of your next turn. The zone is difficult terrain and heavily obscured.',
  'Sustain Minor': 'The zone persists, and you can increase its size by 1 to a maximum of blast 5.',
});
const FEAST = compileCard({
  id: 'ID_FMP_POWER_12554', name: 'Feast of Destruction', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 20', keywords: 'Arcane, Fire, Implement, Zone',
  Target: 'Each creature in burst', Attack: 'Intelligence vs. Reflex', Hit: '2d8 + Intelligence modifier fire damage, and the target takes ongoing 10 fire damage (save ends).', Miss: 'Half damage and ongoing 5 fire damage (save ends).',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or ends its turn there takes 5 fire damage. Creatures cannot make saving throws against ongoing fire damage while within the zone.',
  'Sustain Minor': 'The zone persists until the end of your next turn.',
  'Sustain Standard': 'The zone persists until the end of your next turn, and you make the following secondary attack.',
  ' Secondary Attack': 'Intelligence vs. Reflex', ' Secondary Target': 'Each creature in zone', ' Hit': '2d8 + Intelligence modifier fire damage, and the target takes ongoing 5 fire damage (save ends).',
} as never);
const zoneIn = (d: { effect: Effect[] }) => d.effect.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;

describe('O-GRAMMAR-C #5 — noted Sustain lines read now', () => {
  it('Hunger of Hadar repeats its secondary on the zone; Call Lightning Storm deals 5 lightning in it; Solid Fog may grow to blast 5; Feast of Destruction\'s Standard line repeats the secondary', () => {
    assert.deepEqual(zoneIn(HADAR.def).onSustain?.map(e => [e.kind, (e as { who?: string }).who]), [['secondaryAttack', 'atOrigin']]);
    assert.ok(!HADAR.notAutomated.some(n => /^Sustain/.test(n)), JSON.stringify(HADAR.notAutomated));
    assert.deepEqual(zoneIn(CALL_LIGHTNING.def).onSustain?.map(e => e.kind), ['damage']);
    assert.ok(!CALL_LIGHTNING.notAutomated.some(n => /^Sustain/.test(n)), JSON.stringify(CALL_LIGHTNING.notAutomated));
    const grow = zoneIn(SOLID_FOG.def).onSustain?.[0] as Extract<Effect, { kind: 'choose' }>;
    assert.deepEqual(grow.options?.[0].then, [{ kind: 'resizeZone', by: 1, max: 5 }]);
    assert.equal(zoneIn(FEAST.def).sustainAlt?.[0]?.action, 'standard');
    assert.equal(zoneIn(FEAST.def).sustainAlt?.[0]?.onSustain?.[0]?.kind, 'secondaryAttack');
  });
});

describe('O-GRAMMAR-C #5 — every Sustain line', () => {
  it('compile: the Minor line shrinks, the Standard line is another sustain that grows; neither is noted', () => {
    const z = zoneOf();
    assert.deepEqual(z.onSustain, [{ kind: 'resizeZone', by: -1, min: 1 }]);
    assert.deepEqual(z.sustainAlt, [{ action: 'standard', onSustain: [{ kind: 'resizeZone', by: 1 }] }]);
    assert.ok(!FEYLIGHTS.notAutomated.some(n => /^Sustain/.test(n)), JSON.stringify(FEYLIGHTS.notAutomated));
  });

  it('in play: Sustain Standard grows burst 3 to 4 for a standard action; Sustain Minor shrinks it; a move sustain is refused', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [FEYLIGHTS.def] }),
      monster('orc', { pos: { x: 15, y: 15, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
    ] , battlefield: undefined }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FEYLIGHTS.def.id });
    const z = r.state.zones[0];
    assert.equal(z.cells.length, 49, 'burst 3');
    const v = view(r.state, 'hero');
    const mine = v.combatants.find(c => c.id === 'hero') as { sustainables?: Array<{ alts?: string[]; action: string }> };
    assert.deepEqual(mine.sustainables?.[0]?.alts, ['standard'], 'the view offers the Standard line');
    r.endTurn(); r.untilTurn('hero');
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: z.id, as: 'move' }).legal, false, 'no Sustain Move line');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: z.id, as: 'standard' });
    assert.equal(r.state.zones[0].cells.length, 81, 'burst 4');
    assert.equal(r.at('hero').actions.standard, 0, 'the standard action paid');
    assert.equal(r.at('hero').actions.minor, 1, 'the minor kept');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: z.id });
    assert.equal(r.state.zones[0].cells.length, 49, 'back to burst 3 on the Minor line');
  });
});
