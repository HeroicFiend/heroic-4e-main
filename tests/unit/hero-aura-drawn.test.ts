/**
 * A hero's own aura from a power is drawn on the delve map like a monster's (ticket tkcI0L0puFQabJEx7g7t item 2,
 * client half: "wildfire aura … should also be visible (all auras/zones should be?)").
 *
 * The card is compiled from its compendium text (Druid 9, Wildfire Aura), used by a hero in a harness encounter, and
 * the map's overlay list is read from the engine's own party view — the same `mapAreas` the VTT draws from.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { encounter, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.ts';
import { areasAtCell, mapAreas, FOE_AURA_COLOR, PARTY_AURA_COLOR } from '../../packages/client/src/components/proving/delveFlowUi.ts';

const WILDFIRE_AURA = {
  id: 'pw-wildfire-aura', name: 'Wildfire Aura', usage: 'Daily', actionType: 'Standard Action',
  attackType: 'Close burst 1', rangeLine: 'Close burst 1',
  keywords: ['Aura', 'Beast Form', 'Elemental', 'Fire', 'Implement', 'Primal'], className: 'Druid', level: 9,
  target: 'Each enemy in the burst', attackLine: 'Wisdom vs. Reflex',
  hitLine: '2d8 + Wisdom modifier fire damage.', missLine: 'Half damage.',
  effectLine: "You activate an aura 1 that lasts until the end of the encounter or until you dismiss it as a minor action. Any enemy that ends its turn in the aura takes fire damage equal to your Wisdom modifier. Once per round as a minor action while you are in beast form, you can increase the aura's size by 1 (up to aura 5).",
  computedAttackBonus: 0, computedDamageExpression: null, targetDefense: 'Reflex', type: 'Attack',
};
/** Wild Shape (PHB2): the minor action into beast form — Wildfire Aura is a Beast Form power. */
const wildShape = () => power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form' }],
});

test("the druid's Wildfire Aura is drawn around the druid in the party's colour, with its card", () => {
  const compiled = compilePcPower(WILDFIRE_AURA as never, {
    level: 9, abilities: { str: 10, con: 14, dex: 12, int: 10, wis: 18, cha: 10 }, weaponDieExpr: '1d8', enduranceTrained: false,
  } as never);
  assert.ok(compiled.def.effect?.some(e => e.kind === 'aura'), 'the card compiles to an aura effect');
  const r = runner(encounter({ combatants: [
    pc('druid', { name: 'Brin', pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 10, powers: [wildShape(), compiled.def] }),
    monster('wolf', { name: 'Dire Wolf', pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'druid', powerId: 'pw-wild-shape' });
  r.do({ type: 'UsePower', actorId: 'druid', powerId: compiled.def.id });
  const areas = mapAreas(view(r.state, 'party'));
  const aura = areas.find(a => a.kind === 'aura' && /wildfire/i.test(a.title));
  assert.ok(aura, `the hero's aura is on the map (${areas.map(a => a.title).join(', ') || 'nothing drawn'})`);
  assert.equal(aura!.color, PARTY_AURA_COLOR, "drawn in the party's colour, as a monster's is in the foes'");
  assert.notEqual(PARTY_AURA_COLOR, FOE_AURA_COLOR);
  assert.equal(aura!.cells.length, 9, 'aura 1 around a Medium hero: its square and the eight around it');
  assert.match(aura!.detail, /^Aura 1 around Brin/, 'the hover card names the aura, its size and its maker');
  assert.ok(areasAtCell(areas, { x: 5, y: 5 }).some(a => a.id === aura!.id), 'a square beside the druid shows it on hover');
  // The other side sees it too (a seen creature's aura), in the colour of an aura that is not theirs.
  const foes = mapAreas(view(r.state, 'enemy')).find(a => a.kind === 'aura' && /wildfire/i.test(a.title));
  assert.ok(foes, 'the monsters\' side sees the druid\'s aura');
});
