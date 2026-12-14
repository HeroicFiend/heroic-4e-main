/**
 * Update 2 — Track G: every trigger head of the census is either READ, or sorted into a family with its reason.
 *
 * The census (tests/fixtures/trigger-census-20261111.json) is the 314 `owner||head` rows the live compendium's
 * features, items and powers handed the trigger reader on 2026-11-11 and that the old catch-all read as "an enemy
 * attacks you". 0.8.354 stopped that; this holds what became of each one.
 *
 * Run: node --import tsx --test tests/unit/u2-trigger-reasons.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { parseTriggerText } from '../../packages/shared/src/combat/triggerText.js';
import { explainUnreadTriggerNote, unreadTriggerReason, type UnreadTriggerFamily } from '../../packages/shared/src/combat/triggerReasons.js';

const rows: string[] = JSON.parse(fs.readFileSync('tests/fixtures/trigger-census-20261111.json', 'utf8'));
const heads = new Map<string, string>();
for (const row of rows) { const [owner, head] = row.split('||'); if (!heads.has(head)) heads.set(head, owner); }
const readOf = (head: string, owner: string): unknown => {
  try { return owner === 'you' ? parseTriggerText(head, 'you') : parseTriggerText(head, undefined, owner || undefined); } catch { return null; }
};
const unread = [...heads].filter(([head, owner]) => readOf(head, owner) == null).map(([head]) => head);

describe('Track G — the census', () => {
  // 238 unread before batch 1; 219 at 0.8.356 (batch 1); 170 at 0.8.357 (G-a … G-h: the attack's facts on what it
  // causes, a striker's extra damage, the kind of damage dealt, what a miss dealt, the first roll of a use, what an
  // attack did to the owner, an enemy's attack on an ally, the owner laying a condition); 165 at 0.8.358 (G-j: the
  // owner granting an ally an attack - five heads).
  it('314 rows, 277 different heads; 165 of them are not read (238 before batch 1, 219 at 0.8.356, 170 at 0.8.357)', () => {
    assert.equal(rows.length, 314);
    assert.equal(heads.size, 277);
    assert.equal(unread.length, 165);
  });
  it('every unread head has a family of its own — none is left "not sorted"', () => {
    const unsorted = unread.filter(h => unreadTriggerReason(h).family === 'other');
    assert.deepEqual(unsorted, []);
  });
  it('the families, by size', () => {
    const by = new Map<UnreadTriggerFamily, number>();
    for (const h of unread) { const f = unreadTriggerReason(h).family; by.set(f, (by.get(f) ?? 0) + 1); }
    assert.deepEqual(Object.fromEntries([...by].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))), {
      scope: 35, grantedAttack: 22, build: 13, ownDamageDetail: 13, companion: 12, incomingDetail: 12,
      enemyActs: 11, ownAttackOther: 10, allyAttacked: 8, bookkeeping: 8, ownRollDetail: 7, incomingWould: 6, ownKill: 4, ownMissDetail: 4,
    });
  });
  it('a reason is one or two plain sentences that say what to do', () => {
    for (const h of unread) {
      const r = unreadTriggerReason(h);
      assert.ok(r.why.length > 40 && r.why.length < 260, h);
      assert.match(r.why, /by hand|Nothing to apply|already applied/, h);
    }
  });
});

describe('Track G — a few heads, by name', () => {
  const fam = (h: string) => unreadTriggerReason(h).family;
  it('not events: a build choice, the state of the sheet, a standing scope', () => {
    assert.equal(fam('each time you learn a new warlock daily attack power'), 'build');
    assert.equal(fam('if you already have combined attack'), 'build');
    assert.equal(fam('if all your arcane encounter attack powers are expended'), 'bookkeeping');
    assert.equal(fam('when making a melee attack with a flail against a foe carrying a shield'), 'scope');
    assert.equal(fam('while you are hidden from the target of your attack'), 'scope');
  });
  it('the owner\'s own attack, by what the table does not see of it', () => {
    assert.equal(fam('when you deal sneak attack damage'), 'ownDamageDetail');
    assert.equal(fam('if you miss a cursed enemy with an attack and deal no damage to it'), 'ownMissDetail');
    assert.equal(fam('if your attack roll is an even number'), 'ownRollDetail');
    assert.equal(fam('when you push a creature with a primal attack power'), 'ownForcedMove');
    assert.equal(fam('you slay a living creature with an attack using this weapon.'), 'ownKill');
  });
  it('attacks on the owner, on allies, by enemies, and the owner\'s creatures', () => {
    assert.equal(fam('when an attack would make you dazed or stunned'), 'incomingWould');
    assert.equal(fam('whenever you take 20 or more damage from a single attack'), 'incomingDetail');
    assert.equal(fam('an attack bloodies an ally within range'), 'allyAttacked');
    assert.equal(fam('the target makes an attack'), 'enemyActs');
    assert.equal(fam('whenever an enemy makes an attack against your spirit companion'), 'companion');
    assert.equal(fam('when you would make a basic attack'), 'grantedAttack');
  });
  it('a noted line is shown as the sentence and its reason; any other note is left alone', () => {
    const e = explainUnreadTriggerNote('trigger not understood: When you deal sneak attack damage');
    assert.equal(e?.head, 'When you deal sneak attack damage');
    assert.equal(e?.family, 'ownDamageDetail');
    assert.equal(explainUnreadTriggerNote('Bloodied Fury: trigger not understood: when an attack would bloody you')?.family, 'incomingWould');
    assert.equal(explainUnreadTriggerNote('the push is 3 squares (not read)'), null);
    assert.equal(explainUnreadTriggerNote(''), null);
  });
  it('the notes panel shows the reason under the sentence', () => {
    const panel = fs.readFileSync('packages/client/src/components/proving/PlayableNotesPanel.vue', 'utf8');
    assert.match(panel, /<p v-if="note\.text && whyOf\(note\.text\)" class="pnp-why" data-testid="pnp-why">\{\{ whyOf\(note\.text\) \}\}<\/p>/);
  });
});
