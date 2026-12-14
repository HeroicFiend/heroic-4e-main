/**
 * 0.8.366 (UGtxEUIlHBrv6yyJOeqZ — "Character reported as flanked by dead enemies"): only a creature that can
 * attack flanks (Rules Compendium p.218 — a flanker must be able to make opportunity attacks: not dazed, dominated,
 * stunned, surprised, unconscious, dying, helpless, petrified, nor blinded, nor at 0 hit points).
 *
 *  - the map's FLANKED chip (useCombatAutomation `detectFlankedTokenIds`) checked hit points alone; an unconscious or
 *    dazed creature beside the target still made the flank (the attack roll's `flanksWithAlly` already asked);
 *  - the owner-pair check (`detectFlanking`) the same;
 *  - the engine's movement heads "an enemy flanked by X shifts" / "is flanking your ally" (moveHeadFilters
 *    `flankedByOwner`, `flankingOwnersAlly`) took any living partner, an unconscious one included.
 *
 * Run: node --import tsx --test tests/unit/r366-d-flank.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { ref } from 'vue';
import { useCombatAutomation } from '../../packages/client/src/composables/useCombatAutomation.js';
import { moveHeadFilterOk } from '../../packages/shared/src/combat/engine/moveHeadFilters.js';
import type { MapToken } from '../../packages/client/src/engine/types.js';
import type { Combatant, TriggerDef } from '../../packages/shared/src/combat/types.js';

const tok = (id: string, x: number, y: number, over: Partial<MapToken> = {}): MapToken => ({
  id, name: id, x, y, size: 'medium', color: 0, initials: id.slice(0, 2), statusEffects: [], elevation: 0, hidden: false,
  isPlayerControlled: false, currentHp: 20, maxHp: 30, ...over,
} as MapToken);
const hero = (id: string, x: number, y: number) => tok(id, x, y, { isPlayerControlled: true, characterId: `c-${id}`, ownerId: `u-${id}` });

describe('the map\'s FLANKED chip: only creatures that can attack flank', () => {
  // A user's square: Wharton at (5,5) with a dead hobgoblin to the north-east and one to the south-west.
  const wharton = hero('wharton', 5, 5);
  it('two dead enemies on opposite corners do not flank him', () => {
    const a = useCombatAutomation(ref([wharton, tok('dead-ne', 6, 4, { currentHp: 0 }), tok('dead-sw', 4, 6, { currentHp: 0 })]));
    assert.equal(a.detectFlankedTokenIds().has('wharton'), false);
  });
  it('two living ones do', () => {
    const a = useCombatAutomation(ref([wharton, tok('ne', 6, 4), tok('sw', 4, 6)]));
    assert.equal(a.detectFlankedTokenIds().has('wharton'), true);
  });
  it('an unconscious, dazed or stunned partner does not (it had 1+ hit points, so the old sweep counted it)', () => {
    for (const c of ['unconscious', 'dazed', 'stunned', 'dying', 'helpless']) {
      const ne = tok('ne', 6, 4);
      const a = useCombatAutomation(ref([wharton, ne, tok('sw', 4, 6, { statusEffects: [c] } as Partial<MapToken>)]));
      assert.equal(a.detectFlankedTokenIds().has('wharton'), false, c);
      assert.equal(a.flanksWithAlly(ne, wharton), false, `${c} (attack roll)`);
    }
  });
  it('the owner-pair check: a player\'s own unconscious companion is no flanker either', () => {
    const goblin = tok('goblin', 5, 5);
    const me = tok('me', 4, 5, { ownerId: 'u1', isPlayerControlled: true });
    const pet = tok('pet', 6, 5, { ownerId: 'u1', isPlayerControlled: true, statusEffects: ['unconscious'] } as Partial<MapToken>);
    assert.equal(useCombatAutomation(ref([goblin, me, pet])).isFlankingTarget('goblin', 'u1'), false);
    const awake = tok('pet', 6, 5, { ownerId: 'u1', isPlayerControlled: true });
    assert.equal(useCombatAutomation(ref([goblin, me, awake])).isFlankingTarget('goblin', 'u1'), true);
  });
  it('the chip sits over the flanked token\'s own art (centred), not on the seam with its neighbour', () => {
    const src = fs.readFileSync('packages/client/src/engine/MapEditorEngine.ts', 'utf8');
    assert.match(src, /: Math\.max\(2, \(pixelSize - chipW\) \/ 2\);/);
  });
});

describe('the engine\'s "flanked by" movement heads: the partner must be able to attack', () => {
  const cmb = (id: string, side: 'party' | 'enemy', x: number, y: number, conds: string[] = []): Combatant => ({
    id, name: id, side, kind: side === 'party' ? 'pc' : 'monster', pos: { x, y, z: 0 }, sizeCells: 1,
    conditions: conds.map((k, i) => ({ id: `c${i}`, kind: k, sourceId: null, duration: { kind: 'permanent' } })),
    status: { dead: false, removed: false }, hp: 20, maxHp: 20,
  } as unknown as Combatant);
  const ctxOf = (all: Combatant[]) => ({ living: () => all.filter(c => !c.status.dead && !c.status.removed) }) as never;
  const sahuagin = cmb('sahuagin', 'enemy', 4, 5);
  const trig = { when: 'enemyShiftsFrom', who: 'enemy', filter: { flankedByOwner: true } } as unknown as TriggerDef;
  it('"An enemy flanked by the sahuagin shifts": a conscious partner opposite — yes; an unconscious one — no', () => {
    const hero1 = cmb('hero', 'party', 5, 5);
    assert.equal(moveHeadFilterOk(ctxOf([sahuagin, hero1, cmb('mate', 'enemy', 6, 5)]), sahuagin, trig, {} as never, hero1), true);
    assert.equal(moveHeadFilterOk(ctxOf([sahuagin, hero1, cmb('mate', 'enemy', 6, 5, ['unconscious'])]), sahuagin, trig, {} as never, hero1), false);
    assert.equal(moveHeadFilterOk(ctxOf([sahuagin, hero1, cmb('mate', 'enemy', 6, 5, ['dazed'])]), sahuagin, trig, {} as never, hero1), false);
  });
});
