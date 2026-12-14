/**
 * 0.8.366 lane D — what a DM can do with a creature at the campaign table, in a by-hand fight and in one the table runs.
 *
 *  - 5fqCFbAg (REPEAT of D1dlAxbF): the creature's movement type — on the creature (pop-up, right-click) and
 *    the toolbar, Fly included; a fight the table runs sends the engine's Move with the DM's mode (it was always a walk).
 *  - 5V131eLp: temporary hit points on any token — given keeps the larger number, set stands (0 clears).
 *  - 4YRbloIv: act as any hero from its token (by hand: the card source; engine: the DM panel and banner).
 *  - LbzLhnpu: a monster's basic actions from the same printed cards as a hero's, with its own numbers.
 *  - g5LRC5Yc: the whole stat block from the token.
 *  - aO0FAtH7: one "Assign to…" and one "Give control to…" entry, each opening its list.
 *
 * Run: node --import tsx --test tests/unit/r366-d-dm-creature.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { dmEngineMove, dmMoveChoices, dmMoveVerb } from '../../packages/client/src/utils/dmCreatureMove.js';
import { tempHpAfter } from '../../packages/client/src/proving/tableEngineEdits.js';
import { monsterBasicActions, BULL_RUSH_CARD, GRAB_CARD } from '../../packages/client/src/utils/basicActions.js';
import { statBlockReady } from '../../packages/client/src/utils/monsterBlockText.js';

const read = (p: string) => fs.readFileSync(p, 'utf8');
const vtt = read('packages/client/src/pages/VttPage.vue');

describe('5fqCFbAg — the movement type of a creature', () => {
  it('Fly is a choice in both kinds of fight; Forced only by hand', () => {
    assert.deepEqual(dmMoveChoices(false), ['walk', 'shift', 'run', 'fly', 'charge', 'teleport', 'forced']);
    assert.deepEqual(dmMoveChoices(true), ['walk', 'shift', 'run', 'fly', 'charge', 'teleport']);
  });
  it('a fight the table runs: the engine Move carries the DM\'s mode; a teleport names its landing square only', () => {
    const steps = [{ x: 3, y: 2 }, { x: 4, y: 2 }, { x: 5, y: 3 }];
    assert.deepEqual(dmEngineMove('shift', steps), { mode: 'shift', path: steps });
    assert.deepEqual(dmEngineMove('fly', steps), { mode: 'fly', path: steps });
    assert.deepEqual(dmEngineMove('run', steps), { mode: 'run', path: steps });
    assert.deepEqual(dmEngineMove('teleport', steps), { mode: 'teleport', path: [{ x: 5, y: 3 }] });
    assert.equal(dmEngineMove('forced', steps).mode, 'walk');
    assert.equal(dmMoveVerb('fly'), 'flies');
    assert.equal(dmMoveVerb('walk'), null);
  });
  it('the cause, pinned: moveCreature no longer hard-codes a walk, and the toolbar shows in a fight the table runs', () => {
    const te = read('packages/client/src/composables/useTableEngine.ts');
    assert.doesNotMatch(te, /path: steps, mode: 'walk' \}/);
    assert.match(te, /const move = dmEngineMove\(mode, steps\);/);
    assert.match(te, /type: 'Charge', actorId: id, targetId: f\.id, path: steps/);
    assert.match(vtt, /void tableEngine\.moveCreature\(token\.id, dragFrom, path, dmMode\)/);
    assert.match(vtt, /:show-move-mode="isDm && !isDelve"/);
    assert.match(vtt, /:move-choices="dmMoveChoices\(isEngineTable\)"/);
    // The toolbar's picker sat inside the by-hand-only DM tools block (`dmTools = isDm && !isProving`), so the binding
    // alone never showed it in an engine-run fight (found by the 0.8.366 headless probe).
    const bar = read('packages/client/src/components/vtt/VttToolbar.vue');
    assert.match(bar, /<template v-if="dmTools \|\| showMoveMode">/);
    assert.match(bar, /<div v-if="dmTools" class="toolbar-group">/);
  });
  it('the creature itself carries it: the pop-up\'s DM tools and the right-click "Next drag" sub-menu', () => {
    assert.match(vtt, /:dm-tools="dmToolsFor\(infoPopupToken\)"/);
    assert.match(vtt, /label: `Next drag: \$\{/);
    assert.match(read('packages/client/src/components/vtt/TokenInfoPopup.vue'), /data-testid="`popup-dm-move-\$\{m\}`"/);
  });
});

describe('5V131eLp — temporary hit points', () => {
  it('given: they do not add up, the larger number stays (PHB p.293)', () => {
    assert.equal(tempHpAfter(5, 3, false), 5);
    assert.equal(tempHpAfter(5, 8, false), 8);
    assert.equal(tempHpAfter(null, 4, false), 4);
  });
  it('set by the DM: the number stands, 0 clears', () => {
    assert.equal(tempHpAfter(9, 3, true), 3);
    assert.equal(tempHpAfter(9, 0, true), 0);
  });
  it('a fight the table runs: SetHp with the temporary hit points; a by-hand table: the token or the hero\'s live doc', () => {
    assert.match(vtt, /type: 'SetHp', actorId: 'host', targetId: tokenId, hp: seated\.hp, tempHp: tempHpAfter\(seated\.tempHp, n, setExactly\)/);
    assert.match(vtt, /if \(setExactly\) await tokenEffects\.setTempHp\(t, n\);/);
    assert.match(vtt, /label: 'Set temporary hit points…'/);
  });
});

describe('4YRbloIv — act as any hero', () => {
  it('by hand: the hero becomes the card source; engine: the panel acts for it and its windows come to the DM', () => {
    assert.match(vtt, /await selectCharacter\(t\.characterId!\);/);
    assert.match(vtt, /tableEngine\.actAsId\.value = t\.id;/);
    const te = read('packages/client/src/composables/useTableEngine.ts');
    assert.match(te, /isDmRun\(s\.combatants\[d\.forId\]\) \|\| \(!!actAsId\.value && d\.forId === actAsId\.value\)/);
    assert.match(te, /const focusId = computed\(\(\) => actAsId\.value \?\? turnActor\.value\?\.id \?\? pickedId\.value\);/);
    assert.match(read('packages/client/src/components/vtt/TableEnginePanel.vue'), /v-if="\(isFocusTurn \|\| actingAs\) && !focusBrain"/);
  });
});

describe('LbzLhnpu — a monster\'s basic actions, the same printed cards with its own numbers', () => {
  const ogre = {
    level: 8, abilities: { str: 21, con: 18, dex: 8, int: 4, wis: 10, cha: 6 },
    powers: [{ id: 'p1', name: 'Greatclub', actionType: 'standard', usage: 'at-will', keywords: [], attackType: 'melee', range: 'Melee 2', isBasicAttack: true, attackBonus: 13, defense: 'AC', hitDamage: '2d10 + 5 damage', sortOrder: 0 }],
  } as never;
  it('Bull Rush and Grab: Strength modifier + half level (Str 21 at level 8 → +9), vs Fortitude / Reflex, the printed text', () => {
    const list = monsterBasicActions(ogre);
    const br = list.find(p => p.name === 'Bull Rush')!;
    const gr = list.find(p => p.name === 'Grab')!;
    assert.equal(br.attackBonus, 9); assert.equal(br.defense, 'Fortitude'); assert.equal(br.hitEffect, BULL_RUSH_CARD.Hit);
    assert.equal(gr.attackBonus, 9); assert.equal(gr.defense, 'Reflex'); assert.equal(gr.hitEffect, GRAB_CARD.Hit);
  });
  it('Opportunity Attack: its own melee basic attack (bonus, damage), as an opportunity action', () => {
    const oa = monsterBasicActions(ogre).find(p => p.name === 'Opportunity Attack')!;
    assert.equal(oa.attackBonus, 13); assert.equal(oa.hitDamage, '2d10 + 5 damage'); assert.equal(oa.triggerResponse, 'opportunity');
  });
  it('no Strength score: no Bull Rush or Grab; no melee basic attack: no Opportunity Attack; a card it has is not repeated', () => {
    assert.deepEqual(monsterBasicActions({ level: 3, powers: [] } as never), []);
    const own = monsterBasicActions({ ...(ogre as object), powers: [...(ogre as { powers: unknown[] }).powers, { id: 'g', name: 'Grab', actionType: 'standard', usage: 'at-will', keywords: [], sortOrder: 1 }] } as never);
    assert.equal(own.filter(p => p.name === 'Grab').length, 0);
  });
  it('the table: the monster panel lists them; the engine panel lists the engine\'s Bull Rush, Grab and Total Defense', () => {
    assert.match(read('packages/client/src/components/vtt/MonsterPanel.vue'), /const basicActions = computed\(\(\) => monsterBasicActions\(props\.monster\)\);/);
    assert.match(read('packages/client/src/proving/tableMonsters.ts'), /export function basicActionOptions\(s: EncounterState, actorId: string\)/);
  });
});

describe('g5LRC5Yc — the whole stat block from the token', () => {
  it('a token\'s partial block is made whole for the full block (lists empty, scores 10), nothing present changed', () => {
    const m = statBlockReady({ name: 'Kobold', level: 1, abilities: { str: 8 }, powers: [{ id: 'x' }] } as Record<string, unknown>);
    assert.deepEqual(m.resistances, []); assert.deepEqual(m.senses, []); assert.deepEqual(m.skills, {});
    assert.equal((m.abilities as Record<string, number>).str, 8); assert.equal((m.abilities as Record<string, number>).wis, 10);
    assert.equal((m.powers as unknown[]).length, 1);
  });
  it('opened over the table, the DM only', () => {
    // 0.8.367 (lane C): at a fight the table runs its attack buttons are the fight's (attack-emits) unless the DM picks by hand.
    assert.match(vtt, /<component :is="MonsterStatBlock" :monster="statBlockMonster" rollable :attack-emits="[^"]+" @roll="onStatBlockRoll" @attack="onStatBlockAttack" \/>/);
    assert.match(vtt, /if \(!statBlockTokenId\.value \|\| !isDm\.value\) return null;/);
  });
});

describe('aO0FAtH7 — one entry per list in the token menu', () => {
  it('Assign to a hero… and Give control to a player… open their lists (ContextMenu children)', () => {
    assert.match(vtt, /label: assigned \? `Assigned to \$\{assigned\.name\}…` : 'Assign to a hero…'/);
    assert.match(vtt, /label: controller \? `Controlled by \$\{controller\.username\}…` : 'Give control to a player…'/);
    assert.doesNotMatch(vtt, /`Give control to \$\{m\.username\}`/);
    const menu = read('packages/client/src/components/mapeditor/ContextMenu.vue');
    assert.match(menu, /children\?: ContextMenuItem\[\];/);
    assert.match(menu, /if \(item\.children\?\.length\) \{\s*trail\.value = \[\.\.\.trail\.value, item\];/);
  });
});
