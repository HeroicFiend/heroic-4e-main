/**
 * Update 2 (W1-PENALTY): who has combat advantage against whom, as the by-hand table can see it
 * (packages/client/src/composables/useCombatAutomation.ts `flanksWithAlly`, `conditionAdvantage`,
 * `combatAdvantageAgainst`; the condition table is the Encounter Tracker's, `conditionsGrantCA`).
 *
 * RULES: Rules Compendium p.217–219 (combat advantage, flanking), p.229–233 (conditions): blinded, dazed, dominated,
 * helpless, restrained, stunned, surprised and unconscious grant combat advantage; prone grants it to melee attacks;
 * a creature cannot flank while dazed, dominated, stunned, surprised or unable to act, nor an enemy it cannot see.
 *
 * Also the source pins for the table page's wiring (the page needs a browser; the probe is
 * scripts/qa-tmp/u2-table-penalty.mjs).
 *
 * Run: node --import tsx --test tests/unit/u2-table-advantage.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { ref } from 'vue';
import { useCombatAutomation } from '../../packages/client/src/composables/useCombatAutomation.js';
import { conditionsGrantCA } from '../../packages/client/src/utils/encounterTracker.js';
import type { MapToken } from '../../packages/client/src/engine/types.js';

const tok = (id: string, x: number, y: number, over: Partial<MapToken> = {}): MapToken => ({
  id, name: id, x, y, size: 'medium', color: 0, initials: id.slice(0, 2), statusEffects: [], elevation: 0, hidden: false,
  isPlayerControlled: false, ...over,
} as MapToken);
const hero = (id: string, x: number, y: number, ownerId: string, over: Partial<MapToken> = {}) => tok(id, x, y, { isPlayerControlled: true, characterId: `char-${id}`, ownerId, ...over });
const withCond = (...ids: string[]): Partial<MapToken> => ({ activeConditions: ids.map(conditionId => ({ conditionId, duration: { type: 'encounter' } })) } as Partial<MapToken>);
const auto = (tokens: MapToken[]) => useCombatAutomation(ref(tokens));

describe('Update 2 — the conditions that grant combat advantage (one table for the tracker and the map)', () => {
  it('to every attacker', () => {
    for (const c of ['blinded', 'dazed', 'dominated', 'helpless', 'restrained', 'stunned', 'surprised', 'unconscious', 'dying', 'grantingAdvantage', 'squeezing', 'running']) {
      assert.equal(conditionsGrantCA([c]).grants, 'all', c);
    }
  });
  it('prone: to melee attackers only; with a second condition, to all', () => {
    assert.deepEqual(conditionsGrantCA(['prone']), { grants: 'melee', why: ['prone'] });
    assert.deepEqual(conditionsGrantCA(['prone', 'dazed']), { grants: 'all', why: ['dazed', 'prone'] });
  });
  it('conditions that do not', () => {
    for (const c of ['slowed', 'immobilized', 'weakened', 'marked', 'deafened', 'grabbed', 'powerDefPenalty', 'not-a-condition']) assert.equal(conditionsGrantCA([c]).grants, null, c);
  });
});

describe('Update 2 — a flank is two creatures of one SIDE, not of one owner', () => {
  const goblin = tok('goblin', 5, 5);
  it('the gap: two players\' heroes on opposite sides of a goblin flank it', () => {
    const fighter = hero('fighter', 4, 5, 'player-a');
    const rogue = hero('rogue', 6, 5, 'player-b');
    const a = auto([fighter, rogue, goblin]);
    assert.equal(a.isFlankingTarget('goblin', 'player-a'), false, 'the owner-pair check never saw it');
    assert.equal(a.flanksWithAlly(fighter, goblin), true);
    assert.equal(a.flanksWithAlly(rogue, goblin), true);
  });
  it('not on the same side of it, not from a distance, not alone', () => {
    const fighter = hero('fighter', 4, 5, 'a');
    assert.equal(auto([fighter, hero('rogue', 4, 6, 'b'), goblin]).flanksWithAlly(fighter, goblin), false, 'side by side');
    assert.equal(auto([fighter, hero('rogue', 8, 5, 'b'), goblin]).flanksWithAlly(fighter, goblin), false, 'the partner is not adjacent');
    assert.equal(auto([fighter, goblin]).flanksWithAlly(fighter, goblin), false, 'alone');
    assert.equal(auto([hero('archer', 2, 5, 'a'), hero('rogue', 6, 5, 'b'), goblin]).flanksWithAlly(hero('archer', 2, 5, 'a'), goblin), false, 'the flanker is not adjacent');
  });
  it('a partner that cannot flank is no partner: dazed, stunned, down, hidden', () => {
    const fighter = hero('fighter', 4, 5, 'a');
    for (const over of [withCond('dazed'), withCond('stunned'), { currentHp: 0, maxHp: 20 }, { hidden: true }, { statusEffects: ['unconscious'] as never }]) {
      assert.equal(auto([fighter, hero('rogue', 6, 5, 'b', over), goblin]).flanksWithAlly(fighter, goblin), false, JSON.stringify(over));
    }
    assert.equal(auto([hero('fighter', 4, 5, 'a', withCond('blinded')), hero('rogue', 6, 5, 'b'), goblin]).flanksWithAlly(hero('fighter', 4, 5, 'a', withCond('blinded')), goblin), false, 'a blinded flanker');
  });
  it('monsters flank a hero the same way; a monster marked an ally is on the heroes\' side', () => {
    const cleric = hero('cleric', 5, 5, 'a');
    const orcA = tok('orc-a', 4, 5); const orcB = tok('orc-b', 6, 5);
    assert.equal(auto([cleric, orcA, orcB]).flanksWithAlly(orcA, cleric), true);
    const turned = tok('turned', 6, 5, { alignment: 'ally' } as Partial<MapToken>);
    assert.equal(auto([cleric, orcA, turned]).flanksWithAlly(orcA, cleric), false, 'its partner changed sides');
    assert.equal(auto([hero('fighter', 4, 5, 'a'), turned, goblin]).flanksWithAlly(hero('fighter', 4, 5, 'a'), goblin), true, 'and flanks WITH the heroes');
  });
  it('nobody flanks their own side', () => {
    const fighter = hero('fighter', 4, 5, 'a');
    assert.equal(auto([fighter, hero('cleric', 5, 5, 'b'), hero('rogue', 6, 5, 'c')]).flanksWithAlly(fighter, hero('cleric', 5, 5, 'b')), false);
  });
});

describe('Update 2 — does this creature have combat advantage against that one?', () => {
  const fighter = hero('fighter', 4, 5, 'a');
  it('a dazed target: yes, and the reason names it', () => {
    const goblin = tok('goblin', 9, 9, withCond('dazed'));
    assert.equal(auto([fighter, goblin]).combatAdvantageAgainst(fighter, goblin), 'goblin is dazed');
  });
  it('the chip the table already had ("Granting Combat Adv.") reads as words', () => {
    const goblin = tok('goblin', 9, 9, withCond('grantingAdvantage'));
    assert.equal(auto([fighter, goblin]).conditionAdvantage(fighter, goblin), 'goblin is granting combat advantage');
  });
  it('a prone target: to a melee attack, or (unsaid) to a creature next to it — not to an archer across the room', () => {
    const near = tok('goblin', 5, 5, withCond('prone'));
    const far = tok('goblin', 12, 5, withCond('prone'));
    const a = auto([fighter, near, far]);
    assert.equal(a.conditionAdvantage(fighter, near), 'goblin is prone', 'adjacent, kind unsaid');
    assert.equal(a.conditionAdvantage(fighter, far), null, 'far, kind unsaid');
    assert.equal(a.conditionAdvantage(fighter, far, { melee: true }), 'goblin is prone', 'a reach attack is still melee');
    assert.equal(a.conditionAdvantage(fighter, near, { melee: false }), null, 'a ranged attack at an adjacent prone target');
  });
  it('a condition kept on a character\'s sheet or as a plain chip counts too', () => {
    const cleric = hero('cleric', 9, 9, 'b', { heroState: { wound: 'healthy', conditions: ['stunned'] } } as Partial<MapToken>);
    const orc = tok('orc', 2, 2);
    assert.equal(auto([cleric, orc]).combatAdvantageAgainst(orc, cleric), 'cleric is stunned');
    assert.equal(auto([orc, tok('goblin', 9, 9, { statusEffects: ['restrained'] as never })]).combatAdvantageAgainst(orc, tok('goblin', 9, 9, { statusEffects: ['restrained'] as never })), 'goblin is restrained');
  });
  it('a flank is the other way to have it', () => {
    const goblin = tok('goblin', 5, 5);
    const rogue = hero('rogue', 6, 5, 'b');
    assert.equal(auto([fighter, rogue, goblin]).combatAdvantageAgainst(fighter, goblin), 'fighter flanks goblin');
  });
  it('nothing the table can see: no', () => {
    const goblin = tok('goblin', 5, 5);
    assert.equal(auto([fighter, goblin]).combatAdvantageAgainst(fighter, goblin), null);
  });
});

describe('Update 2 — the table page uses them (source pins)', () => {
  const page = fs.readFileSync('packages/client/src/pages/VttPage.vue', 'utf8').replace(/\r\n/g, '\n');
  it('a hero\'s attack: a flank with any ally, and the rules\' conditions, join the old three chips', () => {
    assert.match(page, /\|\| \(!!attackerTok && combatAuto\.flanksWithAlly\(attackerTok, t\)\)/);
    assert.match(page, /\|\| \(!!attackerTok && !!combatAuto\.conditionAdvantage\(attackerTok, t, \{ melee: meleeAttack \}\)\)/);
  });
  it('a monster\'s attack has combat advantage by the same check, and says why on the line', () => {
    assert.match(page, /const ca = attacker \? combatAuto\.combatAdvantageAgainst\(attacker, t\) : null;/);
    assert.match(page, /ca \? `CA \+2 \(\$\{ca\}\)` : null/);
  });
  it('both attack paths compare against the defense that holds against THIS attacker', () => {
    assert.match(page, /\(t, d\) => getTokenDefenseVs\(t, d, attackerTok\)/);
    assert.match(page, /\(t, d\) => getTokenDefenseVs\(t, d, attacker\)/);
    assert.equal((page.match(/\(t, d\) => getTokenDefense\(t, d\)/g) ?? []).length, 0, 'no attack path is left on the bare defense');
  });
  it('the conditional bonus asks who has combat advantage from the DEFENDER\'s side, at a by-hand table only', () => {
    assert.match(page, /caAgainstAttacker: \(\) => !!combatAuto\.combatAdvantageAgainst\(t, attacker\)/);
    assert.match(page, /if \(isProving\.value \|\| !t\.characterId \|\| !attacker \|\| attacker\.id === t\.id\) return \{ total: 0, note: '' \};/);
  });
  it('a defense penalty on a character\'s token is applied, not only said (0.8.354 skipped it)', () => {
    const at = page.indexOf('if (bonuses && tok.characterId) {');
    assert.ok(at > 0);
    const block = page.slice(at, at + 420);
    assert.doesNotMatch(block, /continue;/);
    assert.match(page.slice(at, at + 700), /void tokenEffects\.addCondition\(tok, e\.conditionId, duration, source, bonuses\);/);
  });
  it('a condition with numbers is carried by the character\'s TOKEN (its sheet holds ids only), and removal takes it off', () => {
    const fx = fs.readFileSync('packages/client/src/composables/useTokenEffects.ts', 'utf8').replace(/\r\n/g, '\n');
    assert.match(fx, /const liveForm = token\.characterId && !bonuses && !hasResist && !isCustom && !hasExtra \? pcLiveForm\(stamped, token\.id\) : null;\n    if \(token\.characterId && liveForm\) \{/, 'addCondition: the sheet path is for a condition without numbers (0.8.363: and with a clock the sheet can say; T2 item 6: and without a resistance)');
    const rm = fx.slice(fx.indexOf('async function removeCondition'));
    const tokenHalf = rm.indexOf('token.activeConditions = (token.activeConditions ?? []).filter(c => c.conditionId !== conditionId);');
    const sheetHalf = rm.indexOf('const v = await pcReadOrSeed(token);');
    assert.ok(tokenHalf > 0 && sheetHalf > tokenHalf, 'removeCondition: the token\'s own entry comes off before (and whether or not) the sheet is read');
  });
  it('the builder stamps the build\'s conditional defenses', () => {
    const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
    assert.match(store, /conditionalDefensesStamp\(context\.value\.statBonuses\)/);
  });
});
