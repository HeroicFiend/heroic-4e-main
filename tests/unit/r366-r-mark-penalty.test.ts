/**
 * 0.8.366 (Enr252Ol — "Mark of Warding not applying to Marks": the campaign table's pop-up said "-2 to attack
 * rolls" for an enemy the reporter's Warforged Warden had marked). Earlier: UtnQLLbf item 1, 0.8.362 — that fix made the
 * ENGINE's attack term -3 (delve and an engine-run campaign fight) but left every printed word at -2 and the by-hand
 * table's roll at a hard -2. One reader now (shared `markPenaltyOf`, client utils/markPenalty) for the engine's term, the
 * view, the engine mirror's token condition, the token pop-up, the target card and the by-hand roll.
 *
 * Run: node --import tsx --test tests/unit/r366-r-mark-penalty.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { ref } from 'vue';
import { encounter, monster, pc, power, runner } from '../../packages/shared/tests/combat/harness.js';
import { view } from '../../packages/shared/src/combat/view.js';
import type { PowerDef } from '../../packages/shared/src/combat/index.js';
import { markPenaltyFromSources, markPenaltyFor, markEffectWords } from '../../packages/client/src/utils/markPenalty.js';
import { useTokenVisuals } from '../../packages/client/src/composables/useTokenVisuals.js';
import { creatureNowFromToken } from '../../packages/client/src/utils/tokenCreatureNow.js';
import type { MapToken } from '../../packages/client/src/engine/types.js';

// The live compendium's text (heroic4e.com/api/entries/b52881f1-…, ID_FMP_FEAT_1398), its \r separators kept.
const MARK_OF_WARDING = { id: 'ID_FMP_FEAT_1398', name: 'Mark of Warding', kind: 'feat' as const,
  text: "Whenever one of your powers grants a bonus to a defense, increase that bonus by 1.\rWhenever you mark an enemy, that enemy takes a -3 penalty to attack rolls for attacks that don't target you instead of the normal -2 penalty.\rYou can master and perform rituals in the warding category and the Fluid Funds, Knock, and Leomund's Secret Chest rituals as if you had the Ritual Caster feat." };
const OTHER = { id: 'ID_FMP_FEAT_3123', name: 'Bludgeon Expertise', kind: 'feat' as const, text: 'You gain a +1 feat bonus to weapon attack rolls that you make with a mace or a hammer.' };

describe('Enr252Ol — the marker\'s number, read from its held features', () => {
  it('Mark of Warding: 3; without it: the printed 2', () => {
    assert.equal(markPenaltyFromSources([OTHER, MARK_OF_WARDING], 1), 3);
    assert.equal(markPenaltyFromSources([OTHER], 1), 2);
  });
  it('a mark carries its own number first, then the lookup by marker name, then 2', () => {
    assert.equal(markPenaltyFor({ conditionId: 'marked', source: 'Wharton', markPenalty: 3 }), 3);
    assert.equal(markPenaltyFor({ conditionId: 'marked', source: 'Wharton' }, n => (n === 'Wharton' ? 3 : null)), 3);
    assert.equal(markPenaltyFor({ conditionId: 'marked', source: 'Goblin' }, () => null), 2);
    assert.equal(markEffectWords(3, 'Wharton'), "-3 to attack rolls for attacks that don't include Wharton.");
  });
});

const MARK: PowerDef = power({ id: 'pw-mark', name: 'Challenge', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['martial'],
  area: { kind: 'closeBurst', size: 3 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'mark', duration: 'encounter', who: 'target' }] });

describe('Enr252Ol — an engine-run fight: the view says the engine\'s number', () => {
  it('the marked creature\'s view carries markPenalty 3 (absent at the printed 2)', () => {
    for (const [features, want] of [[['markPenalty:3'], 3], [[], undefined]] as const) {
      const r = runner(encounter({ combatants: [
        pc('hero', { name: 'Wharton', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, features: [...features], powers: [MARK] }),
        monster('orc', { name: 'Orc', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 50 }),
      ] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-mark', targetIds: ['orc'] });
      const orc = view(r.state, 'host').combatants.find(c => c.id === 'orc')!;
      assert.equal(orc.marks.markedBy, 'hero');
      assert.equal(orc.markPenalty, want);
    }
  });
});

describe('Enr252Ol — the campaign table\'s words', () => {
  const tok = (over: Partial<MapToken>): MapToken => ({ id: 'g1', name: 'Early Hobgoblin Grunt', x: 0, y: 0, size: 'medium', statusEffects: [], ...over } as MapToken);
  it('the pop-up\'s condition line and mark line say -3 for Mark of Warding\'s mark (engine mirror or lookup), -2 otherwise', () => {
    const mirrored = tok({ markedBy: 'Wharton', activeConditions: [{ conditionId: 'marked', duration: { type: 'encounter' }, source: 'Wharton', markPenalty: 3 } as never] });
    const byHand = tok({ id: 'g2', activeConditions: [{ conditionId: 'marked', duration: { type: 'encounter' }, source: 'Wharton' }] });
    const plain = tok({ id: 'g3', activeConditions: [{ conditionId: 'marked', duration: { type: 'encounter' }, source: 'Sekka' }] });
    const { getVisuals } = useTokenVisuals(ref([mirrored, byHand, plain]), ref(null), ref(true), undefined, undefined, n => (n === 'Wharton' ? 3 : null));
    assert.match(getVisuals('g1')!.conditionRings.find(r => r.conditionId === 'marked')?.effect ?? '', /^-3 to attack rolls/);
    assert.equal(getVisuals('g1')!.mark?.penalty, 3);
    assert.match(getVisuals('g2')!.conditionRings.find(r => r.conditionId === 'marked')?.effect ?? '', /^-3 to attack rolls/);
    assert.match(getVisuals('g3')!.conditionRings.find(r => r.conditionId === 'marked')?.effect ?? '', /^-2 to attack rolls/);
  });
  it('the by-hand target card carries the number', () => {
    const t = { id: 'g1', name: 'Grunt', markedBy: 'Wharton', activeConditions: [] };
    assert.equal(creatureNowFromToken(t, x => x, null, undefined, n => (n === 'Wharton' ? 3 : null)).markPenalty, 3);
    assert.equal(creatureNowFromToken(t, x => x, null, undefined, () => null).markPenalty, undefined);
  });
  it('no path prints or rolls a hard -2 for a mark any more', () => {
    const vtt = fs.readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
    assert.doesNotMatch(vtt, /doesn't include them \(-2\)|'marked -2'|violatesMark \? -2/);
    const popup = fs.readFileSync(new URL('../../packages/client/src/components/vtt/TokenInfoPopup.vue', import.meta.url), 'utf8');
    assert.doesNotMatch(popup, />-2 to attacks not targeting/);
    for (const f of ['../../packages/client/src/components/proving/CreatureNowCard.vue', '../../packages/client/src/components/proving/EngineActorPanel.vue']) {
      assert.doesNotMatch(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), /−2 to attacks that do not include/);
    }
    const mirror = fs.readFileSync(new URL('../../packages/client/src/composables/useEngineMirrors.ts', import.meta.url), 'utf8');
    assert.match(mirror, /deeperMark\(c\.marks\.markedBy\)/);
  });
});
