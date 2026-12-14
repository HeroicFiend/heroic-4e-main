/**
 * 0.8.351 (B-RULES2, owed 27; PgKT7q2vypFXucd6Ufid follow-up): one role resolver for every role clause, and
 * Spirit of Hestavar's deity half.
 *   - "Defender role", "Any defender class" (Ceaseless Guardian, prod ID_FMP_EPIC_DESTINY_689 and its features) and a
 *     role OR-branch ("Drow, any martial class or defender role" — Melee-Magthere Champion) all read ctx.classRole,
 *     which a multiclass feat widens (foldMulticlassRoles, 0.8.349);
 *   - "must worship Erathis" with no deity chosen is not met (any class can pick a deity on the Details step).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, foldMulticlassRoles } from '../../packages/server/src/services/builder.ts';
import { judgeRoleClause, roleNamedBy } from '../../packages/server/src/services/roleClause.ts';

type Any = any;
const ROLES = new Map([['fighter', 'Defender'], ['cleric', 'Leader'], ['warlord', 'Leader'], ['wizard', 'Controller'], ['rogue', 'Striker']]);

test('the resolver reads the three spellings and nothing else', () => {
  assert.equal(roleNamedBy('defender role'), 'defender');
  assert.equal(roleNamedBy('any defender class'), 'defender');
  assert.equal(roleNamedBy('a leader role'), 'leader');
  assert.equal(roleNamedBy('any martial class'), null);
  assert.equal(roleNamedBy('earthheart defender'), null, 'a paragon path named "… Defender" is not a role');
  assert.equal(judgeRoleClause('Any defender class', 'Defender'), 'met');
  assert.equal(judgeRoleClause('any defender class', 'Leader,Controller'), 'unmet');
  assert.equal(judgeRoleClause('defender role', ''), 'unknown');
  assert.equal(judgeRoleClause('wizard', 'Controller'), null);
});

test('"Any defender class" (Ceaseless Guardian) is judged — a fighter yes, a wizard no, a wizard with a fighter multiclass feat yes', () => {
  assert.equal(checkFeatEligibility('Any defender class', null, 21, { level: 21, className: 'Fighter', classRole: 'Defender' } as Any).eligible, true);
  const wiz = checkFeatEligibility('Any defender class', null, 21, { level: 21, className: 'Wizard', classRole: 'Controller' } as Any);
  assert.equal(wiz.eligible, false);
  assert.match(wiz.note ?? '', /Requires defender role/);
  const mc = foldMulticlassRoles({ level: 21, className: 'Wizard', classRole: 'Controller', multiclassTargets: ['Fighter'] } as Any, ROLES);
  assert.equal(checkFeatEligibility('Any defender class', null, 21, mc).eligible, true);
});

test('a role OR-branch (Melee-Magthere Champion) is checkable: defender role meets it, a striker without a martial class does not', () => {
  const prereq = 'Drow, any martial class or defender role';
  const paladin = checkFeatEligibility(prereq, null, 1, { level: 1, raceName: 'Drow', className: 'Paladin', classRole: 'Defender', classPowerSource: 'Divine' } as Any);
  assert.equal(paladin.eligible, true);
  const warlock = checkFeatEligibility(prereq, null, 1, { level: 1, raceName: 'Drow', className: 'Warlock', classRole: 'Striker', classPowerSource: 'Arcane' } as Any);
  assert.equal(warlock.eligible, false);
  const mc = foldMulticlassRoles({ level: 1, raceName: 'Drow', className: 'Warlock', classRole: 'Striker', classPowerSource: 'Arcane', multiclassTargets: ['Fighter'] } as Any, ROLES);
  assert.equal(checkFeatEligibility(prereq, null, 1, mc).eligible, true, 'a fighter multiclass feat confers the role here too');
});

test('Spirit of Hestavar: leader role AND Erathis — the deity half is judged, with or without a deity chosen', () => {
  const prereq = 'Leader role, must worship Erathis';
  const fighterMc = foldMulticlassRoles({ level: 1, className: 'Fighter', classRole: 'Defender', classPowerSource: 'Martial,Divine', multiclassTargets: ['Cleric'] } as Any, ROLES);
  const none = checkFeatEligibility(prereq, 'Heroic', 1, fighterMc);
  assert.equal(none.eligible, false, 'no deity chosen: not met (was advisory once the divine source folded in)');
  assert.match(none.note ?? '', /Requires worship of Erathis — pick the deity on the Details step/);
  assert.equal(checkFeatEligibility(prereq, 'Heroic', 1, { ...fighterMc, deityName: 'Erathis' } as Any).eligible, true);
  assert.equal(checkFeatEligibility(prereq, 'Heroic', 1, { ...fighterMc, deityName: 'Bahamut' } as Any).eligible, false);
  assert.equal(checkFeatEligibility(prereq, 'Heroic', 1, { ...fighterMc, deityName: 'Bahamut, Erathis' } as Any).eligible, true, 'an "also worships" deity counts');
  const noRole = checkFeatEligibility(prereq, 'Heroic', 1, { level: 1, className: 'Fighter', classRole: 'Defender', classPowerSource: 'Martial', deityName: 'Erathis' } as Any);
  assert.equal(noRole.eligible, false);
  assert.match(noRole.note ?? '', /leader role/);
});
