/**
 * 0.8.367 (lane C fix round) — what the verifier found in lane C's area, as the code under the buttons answers it:
 *   1. a player's by-hand change on a creature not theirs, in a fight the table runs, becomes a relay (manualRelayPlan);
 *   4. a mark names its marker and the feature's printed name, never the raw key;
 *   5. a monster at 0 hit points (dead or knocked out) takes no turns; a hero at 0 keeps them.
 *
 * Run: node --import tsx --test tests/unit/c-fix-1212.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { manualRelayPlan, manualRelayDuration, relayLandedSignature, relayFightCommands } from '../../packages/client/src/proving/tableRelayFight.ts';
import { relayLanding, effectRelay } from '../../packages/client/src/utils/tableRelay.ts';
import { conditionChipLabel, markFeatureName, markSourceLabel } from '../../packages/shared/src/combat/conditions.ts';
import { markedByWords } from '../../packages/client/src/components/proving/engineUi.ts';
import { encounter, mba, monster, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import { outAtZero } from '../../packages/shared/src/combat/engine/turns.ts';
import { readFileSync } from 'node:fs';

describe('item 1 — the by-hand floor\'s change as a relay to the DM\'s table', () => {
  it('a condition, prone and a mark become effect relays with the floor\'s clock', () => {
    assert.deepEqual(manualRelayPlan({ kind: 'condition', condition: 'dazed', duration: 'eont' }), { kind: 'effect', conditionId: 'dazed', duration: 'untilEndOfNextTurn', words: 'dazed' });
    assert.deepEqual(manualRelayPlan({ kind: 'knockProne' }), { kind: 'effect', conditionId: 'prone', duration: 'encounter', words: 'prone' });
    assert.deepEqual(manualRelayPlan({ kind: 'mark', duration: 'saveEnds' }), { kind: 'effect', conditionId: 'marked', duration: 'saveEnds', words: 'marked' });
    assert.equal(manualRelayDuration('sont'), 'untilStartOfNextTurn');
    assert.equal(manualRelayDuration('stance'), 'encounter');
  });
  it('damage, healing and temporary hit points carry their numbers; forced movement is the DM\'s', () => {
    assert.deepEqual(manualRelayPlan({ kind: 'damage', damage: { flat: 7, type: [] } }), { kind: 'damage', amount: 7, damageType: null, words: '7 damage' });
    assert.deepEqual(manualRelayPlan({ kind: 'heal', amount: 5 }), { kind: 'heal', amount: 5, words: '5 hit points of healing' });
    assert.deepEqual(manualRelayPlan({ kind: 'heal', tempHp: 4 }), { kind: 'temp-hp', amount: 4, words: '4 temporary hit points' });
    assert.equal(manualRelayPlan({ kind: 'push' }).kind, 'none');
  });
  it('the mark relay lands in the fight as a mark by the hero (the marker found by name)', () => {
    const body = effectRelay({ fromUid: 'u-kael', fromName: 'Kael', tokenId: 'kob', tokenName: 'Kobold 1', conditionId: 'marked', source: 'Kael', duration: 'untilEndOfNextTurn', whose: 'kael' });
    const v = relayLanding({ ...body, id: 'fx-u-kael-0' } as never, [{ id: 'kob', name: 'Kobold 1', x: 1, y: 1 } as never]);
    assert.ok(v.ok);
    const out = relayFightCommands(v.action, { c: { id: 'kob', conditions: [], hp: 20, maxHp: 20, tempHp: 0 } as never, idOfName: n => (n === 'Kael' ? 'kael' : null), inFight: () => true });
    const cmd = out.commands[0] as { type: string; effect?: { kind: string } ; actorId?: string; sourceId?: string };
    assert.equal(cmd.type, 'ApplyEffect');
    assert.equal(cmd.effect?.kind, 'mark');
    assert.equal(cmd.sourceId, 'kael', 'the hero is the marker');
  });
  it('the landed signature moves when a condition or the hit points change', () => {
    const a = relayLandedSignature({ hp: 10, conditions: [], marks: { markedBy: null } });
    assert.notEqual(a, relayLandedSignature({ hp: 10, conditions: [{ kind: 'dazed', label: 'Dazed' }], marks: { markedBy: null } }));
    assert.notEqual(a, relayLandedSignature({ hp: 9, conditions: [], marks: { markedBy: null } }));
  });
  it('VttPage: "By hand… on <creature>" opens the acting hero\'s floor aimed at it; a refused change on a creature not mine is relayed', () => {
    const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
    assert.match(src, /@by-hand="provingByHandOn"/);
    assert.match(src, /playableOpenManual\(me\.id, me\.name, \[targetId\]\)/);
    assert.match(src, /!isDm\.value && isEngineTable\.value && !engineClient\.myCombatantIds\.value\.has\(targetId\)\) \{\s*await relayManualInFight/);
  });
});

describe('item 4 — a mark names its marker and the feature\'s printed name', () => {
  it('the printed names', () => {
    assert.equal(markFeatureName('combatChallenge'), 'Combat Challenge');
    assert.equal(markFeatureName('aegisShielding'), 'Aegis of Shielding');
    assert.equal(markFeatureName('naturesWrath'), 'Nature\'s Wrath');
    assert.equal(markFeatureName('someNewMark'), 'Some New Mark');
    assert.equal(markSourceLabel('Tor', 'combatChallenge'), 'Tor (Combat Challenge)');
    assert.equal(markSourceLabel('Tor', null), 'Tor');
  });
  it('the chip: "Marked by Tor (Combat Challenge)"; a mark labelled before this reads its feature, never the key', () => {
    const base = { id: 'fx1', kind: 'marked' as const, sourceId: 'tor', duration: { kind: 'encounter' } } as never as Parameters<typeof conditionChipLabel>[0];
    assert.equal(conditionChipLabel({ ...base, sourceLabel: 'Tor (Combat Challenge)' }), 'Marked by Tor (Combat Challenge)');
    assert.equal(conditionChipLabel({ ...base, sourceLabel: 'combatChallenge' }), 'Marked (Combat Challenge)');
    assert.equal(conditionChipLabel({ ...base, sourceLabel: 'mark' }), 'Marked');
  });
  it('the engine labels a feature\'s mark with the marker and the feature (Aegis of Shielding)', () => {
    const r = runner(encounter({ combatants: [pc('tor', { name: 'Tor', initiativeBonus: 20 }), monster('kob', { name: 'Kobold 1', pos: { x: 3, y: 2, elev: 0 } })] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'kob', sourceId: 'tor', label: 'by hand', effect: { kind: 'mark', duration: 'encounter', feature: 'aegisShielding', who: 'target' } } as never);
    const m = r.at('kob').conditions.find(c => c.kind === 'marked');
    assert.equal(m?.sourceLabel, 'Tor (Aegis of Shielding)');
    assert.equal(conditionChipLabel(m!), 'Marked by Tor (Aegis of Shielding)');
  });
  it('the Targets panel\'s "Marked by" words take the feature from the chip', () => {
    const nameOf = (id: string | null) => (id === 'tor' ? 'Tor' : null);
    assert.equal(markedByWords({ marks: { markedBy: 'tor' }, conditions: [{ kind: 'marked', label: 'Marked by Tor (Combat Challenge)' }] } as never, nameOf), 'Tor (Combat Challenge)');
    assert.equal(markedByWords({ marks: { markedBy: 'tor' }, conditions: [{ kind: 'marked', label: 'Marked (Combat Challenge)' }] } as never, nameOf), 'Tor');
    assert.equal(markedByWords({ marks: { markedBy: null }, conditions: [] } as never, nameOf), null);
  });
});

describe('item 5 — a monster at 0 hit points takes no turns', () => {
  const build = (knockOutPolicy: 'kill' | 'ask') => encounter({
    options: { knockOutPolicy },
    combatants: [
      pc('kael', { name: 'Kael', initiativeBonus: 30, powers: [mba(30, '1d8+40', { id: 'mba' })] }),
      monster('kob', { name: 'Kobold 1', initiativeBonus: 20, pos: { x: 3, y: 2, elev: 0 } }),
      monster('kob2', { name: 'Kobold 2', initiativeBonus: 10, pos: { x: 9, y: 9, elev: 0 } }),
    ],
  });

  it('knocked out (the table asks the attacker): the kobold lies at 0 and its turn passes', () => {
    const r = runner(build('ask'));
    r.start();
    assert.equal(r.turn(), 'kael');
    r.d20(19).die(8, 5);
    r.do({ type: 'UsePower', actorId: 'kael', powerId: 'mba', targetIds: ['kob'] });
    assert.equal(r.at('kob').hp, 0);
    assert.equal(r.at('kob').status.dead, false, 'the choice is open: not dead yet');
    assert.ok(outAtZero(r.at('kob')));
    r.endTurn();
    assert.equal(r.turn(), 'kob2', 'Kobold 1 at 0 hit points is passed over');
    const d = r.state.pendingDecisions.find(x => x.kind === 'knockOut');
    if (d) r.do({ type: 'KnockOut', actorId: 'kael', decisionId: d.id, choice: 'unconscious' } as never);
    r.endTurn();
    assert.equal(r.turn(), 'kael');
    r.endTurn();
    assert.equal(r.turn(), 'kob2', 'knocked out for good: still no turn');
  });

  it('the DM\'s Set HP to 0 kills it (as before), and a hero at 0 keeps its turn (death saves)', () => {
    const r = runner(build('kill'));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'kob', hp: 0 } as never);
    assert.equal(r.at('kob').status.dead, true);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'kael', hp: 0 } as never);
    assert.equal(outAtZero(r.at('kael')), false);
    r.endTurn();
    assert.equal(r.turn(), 'kob2');
    r.endTurn();
    assert.equal(r.turn(), 'kael', 'the dying hero still takes its turn');
  });
});
