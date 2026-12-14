/**
 * 0.8.367 (lane C, item 5): every place that prints a mark's penalty reads the one function (utils/markWords, re-exported
 * by utils/markPenalty). 0.8.366 (Enr252Ol) made the campaign table say -3 for Mark of Warding; the standalone
 * Encounter Tracker still printed a fixed "-2" in its row reminder, its effect notes and its tooltip, and the delve's
 * cards wrote `?? 2` inline.
 *
 * Run: node --import tsx --test tests/unit/r367-c-mark-words.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import {
  makeCombatant, emptyState, conditionEffects, conditionReminder, markPenaltyOfSource, makeCondition, hydrateDoc,
} from '../../packages/client/src/utils/encounterTracker.js';
import { CONDITIONS_4E } from '../../packages/client/src/data/conditions4e.js';
import { markEffectWords, markReminderWords, markPenaltyNumber, PRINTED_MARK_PENALTY } from '../../packages/client/src/utils/markWords.js';

describe('Encounter Tracker — a mark prints its marker\'s number', () => {
  const warden = makeCombatant({ name: 'Wharton', kind: 'pc', markPenalty: 3 });
  const fighter = makeCombatant({ name: 'Bram', kind: 'pc' });
  const ogre = makeCombatant({ name: 'Ogre', kind: 'monster', conditions: [makeCondition({ conditionId: 'marked', label: 'Marked', sourceId: warden.id })] });
  const orc = makeCombatant({ name: 'Orc', kind: 'monster', conditions: [makeCondition({ conditionId: 'marked', label: 'Marked', sourceId: fighter.id })] });
  const state = { ...emptyState(), combatants: [warden, fighter, ogre, orc] };

  it('the row reminder and the effect note read the marker\'s number (3 for Mark of Warding, else the printed 2)', () => {
    assert.equal(markPenaltyOfSource(state, warden.id), 3);
    assert.equal(markPenaltyOfSource(state, fighter.id), 2);
    assert.equal(markPenaltyOfSource(state, ''), 2);
    assert.equal(conditionReminder('marked', '', markPenaltyOfSource(state, warden.id)), '-3 to attacks that leave the marker out');
    assert.equal(conditionReminder('marked', ''), '-2 to attacks that leave the marker out');
    const fx = conditionEffects(ogre, id => markPenaltyOfSource(state, id));
    assert.deepEqual(fx.notes, ['-3 to attacks that leave its marker out']);
    assert.deepEqual(conditionEffects(orc, id => markPenaltyOfSource(state, id)).notes, ['-2 to attacks that leave its marker out']);
  });

  it('a saved row keeps its mark penalty; an old save reads 0 (the printed 2)', () => {
    const rows = hydrateDoc(JSON.parse(JSON.stringify({ state, history: [] }))).state.combatants;
    assert.equal(rows.find(r => r.name === 'Wharton')?.markPenalty, 3);
    const old = JSON.parse(JSON.stringify({ state, history: [] }));
    delete old.state.combatants[0].markPenalty;
    assert.equal(hydrateDoc(old).state.combatants[0].markPenalty, 0);
    assert.equal(markPenaltyNumber(0), PRINTED_MARK_PENALTY);
  });

  it('the condition list\'s rules line is the same function\'s words', () => {
    assert.equal(CONDITIONS_4E.marked.effect, markEffectWords(PRINTED_MARK_PENALTY));
    assert.equal(markReminderWords(3, 'Wharton'), '-3 to attacks that leave Wharton out');
  });

  it('no page prints a mark\'s penalty from its own literal', () => {
    const files = [
      'packages/client/src/utils/encounterTracker.ts',
      'packages/client/src/data/conditions4e.ts',
      'packages/client/src/components/proving/CreatureNowCard.vue',
      'packages/client/src/components/proving/EngineActorPanel.vue',
      'packages/client/src/pages/EncounterTrackerPage.vue',
    ];
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8');
      assert.doesNotMatch(src, /[−-]2 to attacks? (rolls )?(that|for attacks)/, `${f} prints a literal -2 mark line`);
      assert.doesNotMatch(src, /markPenalty \?\? 2/, `${f} reads the mark penalty with ?? 2`);
    }
  });
});
