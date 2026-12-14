/**
 * The delve feed prints damage that did not come from an attack.
 *
 * Ticket N5TwUQpaFGrHi9Rw6ks3 — "moved, took 4 damage, nothing in the log".
 * `case 'DamageApplied':` opened with `if (!b.attackId) break;`, so every aura
 * tick, zone tick, hazard and ongoing-damage tick applied its damage and said
 * nothing in the inline feed. The session log has carried these all along
 * (packages/shared/src/combat/logEntries.ts `case 'DamageApplied':`), so the
 * data was there — only the feed threw it away.
 *
 * The concealment rule is the session log's, pinned by
 * rules-compiler/pass67-unexplained-damage.md: the effect's LABEL stays
 * visible, and an owner this seat cannot see stays "Something in the dark".
 * In the feed that falls out of `nameOf`, which already answers exactly that
 * for any combatant the engine withheld from this view.
 *
 * This drives the real `case 'DamageApplied':` arm out of `VttPage.vue`, the
 * same way delve-feed-roll-breakdown.test.ts drives `case 'AttackResolved':`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { damageFate, newFeedResult, payRow, relineRoll, rowForDamage, type FeedResult } from '../../packages/client/src/components/proving/engineUi.ts';

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}': {`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}': {`.length);
  const end = rest.indexOf('\n      }');
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

const ARM = caseArm(script, 'DamageApplied', 'const provingSeenAttacks');

/** What this seat is allowed to see. Anything else the view withholds. */
const VISIBLE: Record<string, string> = {
  'pc-1': 'Ssarik', 'pc-2': 'Brannor', 'm-1': 'Bloodfire Harpy',
};

/** The real `nameOf` from the feed, including its unseen-actor fallback. */
const nameOf = (id: string | null | undefined): string =>
  VISIBLE[id as string] ?? (id ? 'Something in the dark' : '?');

type Result = FeedResult;

/** Run the real arm over a batch of DamageApplied bodies. */
function feed(
  bodies: Array<Record<string, unknown>>,
  seed?: Map<string, Result>,
  seen: Map<string, { attacker: string; power: string; targets: string[] }> = new Map(),
) {
  const run = new Function('b', 'results', 'nameOf', 'provingSeenAttacks', 'groupFor', 'payRow', 'relineRoll', 'rowForDamage',
    'damageFate', 'sideOf',
    // The arm ends in `break;`, which is only legal inside a switch.
    `switch (1) { case 1: {${ARM}} }`);
  // The heroes are the party; everything else is another side.
  const sideOf = (id: string | null | undefined) => (String(id ?? '').startsWith('pc-') ? 'party' : 'enemy');
  const results = seed ?? new Map<string, Result>();
  const groupFor = (key: string, title: string): FeedResult => {
    const found = results.get(key);
    if (found) return found;
    const fresh = newFeedResult(title);
    results.set(key, fresh);
    return fresh;
  };
  for (const b of bodies) run(b, results, nameOf, seen, groupFor, payRow, relineRoll, rowForDamage, damageFate, sideOf);
  return results;
}

const aura = {
  type: 'DamageApplied', targetId: 'pc-1', sourceId: 'm-1', amount: 5,
  damageType: ['fire'], intake: { initial: 5, tempAbsorbed: 0, resisted: 0, vulnerable: 0, halved: 0 },
  hpAfter: 41, tempAfter: 0, bloodied: false, dropped: false, label: 'Bloodfire aura',
};

test('an aura tick reaches the feed under its own label', () => {
  const r = feed([aura]);
  assert.equal(r.size, 1, 'the tick produced exactly one feed entry');
  const [key, entry] = [...r][0];
  assert.match(key, /^eff:/, 'a non-attack entry is keyed by its cause, never by an attack id');
  assert.equal(entry.title, 'Bloodfire aura', 'the effect names itself');
  assert.deepEqual(entry.lines, ['5 fire damage to Ssarik']);
  assert.equal(entry.hit, true, 'damage landed, so the beat reads as a hit rather than a miss');
  assert.deepEqual(entry.rolls, [], 'an aura tick rolled no attack, so it offers no breakdown');
});

test('one tick over several targets is one entry with a line each, the shape an attack gets', () => {
  const r = feed([aura, { ...aura, targetId: 'pc-2', hpAfter: 12, bloodied: true }]);
  assert.equal(r.size, 1, 'the same cause in one batch groups, rather than flashing twice');
  assert.deepEqual([...r][0][1].lines, ['5 fire damage to Ssarik', '5 fire damage to Brannor (bloodied)']);
});

test('an unseen owner is concealed and the cause is still named', () => {
  // pass67-unexplained-damage.md: "non-attack damage retains its persisted
  // label. An unseen owner remains `Something in the dark`, but the cause is
  // visible". The label is what makes the number diagnosable.
  const r = feed([{ ...aura, sourceId: 'm-hidden' }]);
  const entry = [...r][0][1];
  assert.equal(entry.title, 'Bloodfire aura', 'the label survives an unseen owner');
  assert.ok(!JSON.stringify(entry).includes('m-hidden'), 'no withheld combatant id leaks into the feed');
});

test('with no label at all, an owner is named exactly as the view names it', () => {
  const hidden = feed([{ ...aura, label: undefined, sourceId: 'm-hidden' }]);
  assert.equal([...hidden][0][1].title, 'Something in the dark', 'nothing is invented about who it was');
  const seen = feed([{ ...aura, label: undefined }]);
  assert.equal([...seen][0][1].title, 'Bloodfire Harpy', 'a visible owner is named');
});

test('a hazard with neither label nor owner still says the damage happened', () => {
  const r = feed([{ ...aura, label: undefined, sourceId: null }]);
  assert.equal([...r][0][1].title, 'Damage');
  assert.deepEqual([...r][0][1].lines, ['5 fire damage to Ssarik']);
});

test('untyped damage says "damage", not "undefined damage"', () => {
  const r = feed([{ ...aura, damageType: [], label: 'falling rubble' }]);
  assert.deepEqual([...r][0][1].lines, ['5 damage to Ssarik']);
});

test('a kill is marked', () => {
  const r = feed([{ ...aura, amount: 12, killed: true, bloodied: true, hpAfter: 0, dropped: true }]);
  assert.deepEqual([...r][0][1].lines, ['12 fire damage to Ssarik ✝']);
});

test('damage resisted to nothing stays silent', () => {
  // A fully-immune target already reads as "nothing happened" on the board;
  // the feed does not manufacture a line for a zero.
  const immune = { ...aura, amount: 0, intake: { initial: 5, tempAbsorbed: 0, resisted: 5, vulnerable: 0, halved: 0, immune: true } };
  assert.equal(feed([immune]).size, 0);
});

// ── the attack path must be exactly as it was ───────────────────────────
/** A group with one HIT already resolved against `m-1` — the shape AttackResolved leaves. */
function swing(): Map<string, Result> {
  const g = newFeedResult('Ssarik — Booming Blade');
  g.hit = true;
  g.lines.push('Bloodfire Harpy: HIT');
  g.rolls.push({
    target: 'Bloodfire Harpy', targetId: 'm-1', natural: 14, total: 23, vs: 'AC',
    defenceValue: 16, outcome: 'hit', damage: null, damageParts: [], damageType: null, fate: '',
    data: { terms: [], total: 23 } as unknown as Result['rolls'][number]['data'],
  });
  return new Map([['atk-1', g]]);
}

test('attack damage still decorates its attack line and creates no entry of its own', () => {
  const results = swing();
  feed([{ ...aura, attackId: 'atk-1', targetId: 'm-1', label: undefined, sourceId: 'pc-1' }], results);
  assert.equal(results.size, 1, 'no second entry — attack damage belongs to its attack');
  assert.deepEqual(results.get('atk-1')!.lines, ['Bloodfire Harpy: HIT — 5 fire dmg']);
  assert.equal(results.get('atk-1')!.rolls[0].damage, 5, 'the swing carries its own number');
  assert.deepEqual(results.get('atk-1')!.rolls[0].damageParts, [5], 'and the payment that made it');
});

test('a rider on top of a swing adds to it, and a mixed row drops the type rather than lying', () => {
  // f50b6FAzLoPcBgOxRjCN: a 3-point necrotic lifesteal rider put "necrotic" on the whole
  // 24 points it rode along with.
  const results = swing();
  feed([
    { ...aura, attackId: 'atk-1', targetId: 'm-1', amount: 18, damageType: [], label: undefined, sourceId: 'pc-1' },
    { ...aura, attackId: 'atk-1', targetId: 'm-1', amount: 3, damageType: ['necrotic'], label: undefined, sourceId: 'pc-1' },
  ], results);
  const row = results.get('atk-1')!.rolls[0];
  assert.equal(row.damage, 21, 'every payment reaches the swing');
  assert.equal(row.damageType, null, 'a mixed row names no single type');
  // 8G95fyWI83Fpfxx2OvNQ: "multiple damage rolls are hard to parse" — the row keeps the
  // parts so the banner can print "18 + 3 = 21" rather than a bare total.
  assert.deepEqual(row.damageParts, [18, 3]);
  assert.deepEqual(results.get('atk-1')!.lines, ['Bloodfire Harpy: HIT — 18 + 3 = 21 dmg']);
});

test('damage that arrives before its swing resolves is held, never dropped', () => {
  // The Ralfine exchange (f50b6FAzLoPcBgOxRjCN): the lifesteal ticks and the attacker's
  // own Vicious Assault drawback all landed BEFORE the AttackResolved, and the arm threw
  // every one of them away with `if (!r) break;`.
  const seen = new Map([['atk-1', { attacker: 'pc-1', power: 'Melee Basic Attack', targets: ['m-1'] }]]);
  const r = feed([{ ...aura, attackId: 'atk-1', targetId: 'm-1', amount: 3, damageType: ['necrotic'], label: undefined, sourceId: 'pc-1' }], undefined, seen);
  assert.equal(r.size, 1, 'the group is made on first sight of any of its parts');
  assert.deepEqual(r.get('atk-1')!.pending, [{ targetId: 'm-1', amount: 3, type: 'necrotic', fate: '' }]);
  assert.deepEqual(r.get('atk-1')!.lines, [], 'and nothing is printed until the swing says how it landed');
});

test('attack damage for an attack this seat never saw is still dropped', () => {
  const r = feed([{ ...aura, attackId: 'atk-unknown' }]);
  assert.equal(r.size, 0, 'an unknown attack id does not fall through to the non-attack path');
});

test('the arm no longer opens by discarding every non-attack damage event', () => {
  assert.ok(!/^\s*if \(!b\.attackId\) break;/m.test(ARM),
    'the unconditional early break is what ticket N5TwUQpaFGrHi9Rw6ks3 reported');
  assert.match(ARM, /if \(b\.attackId\)/, 'the attack path is now the guarded branch');
});
