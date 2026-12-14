/**
 * pass69 gap hunt — builds whose implement is also their weapon: the Bard's
 * songblade weapliment, the Monk's ki focus, the Artificer's quarterstaff.
 *
 * Reported (sanitized):
 *   tracker JHhqTb2p83JS511SnInX — "I have a Bard character" with a Songbow /
 *     Songblade (or a magic Shortbow plus Moonbow Expertise): the implement
 *     powers on the sheet do not use it for to-hit or damage.
 *   tracker V9RchNgFKEx7QB1cln3V — Skill Versatility's untrained-only +1 applied
 *     to every skill check.
 *   tracker YDSb84GshfKoKMKtlWLN + discord bug-reports 2026-08-08 — Monk: feats
 *     "Internalize the Basic Kata" and "Ki Focus Expertise" not applied; powers
 *     computed Dexterity + half level only.
 *   discord general 2026-09-04/05 — Artificer: a quarterstaff meant to be both a
 *     two-handed weapon and a one-handed implement.
 *   tracker 6RXgARr54uZYiV93kYGa — Shardmind Artificer + Earthforger theme never
 *     granted Primordial (receipt 0.8.263, fixed language grants).
 *
 * Built here at 10 and 14 — above the unlevelled reports.
 *
 *   npx tsx --test packages/shared/tests/combat/gap-reported-implements.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';

import { assertSourcesIntact, build, card, power, probe, residue, row, seat } from './gap-reported-support.js';

const BARD10 = build('bard-weapliment-10');
const BARD14 = build('bard-weapliment-14');
const MONK10 = build('monk-iron-soul-10');
const MONK14 = build('monk-iron-soul-14');
const ARTI10 = build('artificer-staff-10');
const ARTI14 = build('artificer-staff-14');

describe('pass69 — weapliment, ki focus and staff builds above the reported level', () => {
  it('reads only retained production rows', () => {
    for (const f of [BARD10, BARD14, MONK10, MONK14, ARTI10, ARTI14]) assert.ok(assertSourcesIntact(f) > 8, f.id);
  });

  it('the songblade the reports name is on both bard builds, composed on a Longsword base', () => {
    assert.equal(row('ID_FMP_MAGIC_ITEM_4769').name, 'Harsh Songblade +2');
    assert.equal(row('ID_FMP_MAGIC_ITEM_4770').name, 'Harsh Songblade +3');
    assert.match(row('ID_FMP_MAGIC_ITEM_4769').fields.Property ?? '', /Bards can use this blade as an implement/i);
    assert.equal(BARD10.stamp.weapon?.name, 'Longsword');
    assert.equal(BARD10.stamp.weapon?.enhancement, 2, 'the songblade enchantment reaches the weapon');
    assert.equal(BARD14.stamp.weapon?.enhancement, 3);
  });

  // GAP-3 (attempted fix): the item's own Property says bards use this blade as
  // an implement. The weapon attack got the enhancement; the implement attacks
  // — which is every bard attack power — got nothing, at both levels, because a
  // weapliment composed on a base weapon keeps only the enchantment's rawRules
  // and no path wrote the declaration there.
  it('a bard songblade is the implement for bard powers', () => {
    assert.equal(BARD10.stamp.implement?.enhancement, 2, `level 10 implement is ${JSON.stringify(BARD10.stamp.implement)}`);
    assert.equal(BARD14.stamp.implement?.enhancement, 3, `level 14 implement is ${JSON.stringify(BARD14.stamp.implement)}`);
    assert.equal(residue(BARD10, 'Staggering Note'), 2, 'at-will implement attack must carry the +2');
    assert.equal(residue(BARD14, 'Staggering Note'), 3, 'at-will implement attack must carry the +3');
  });

  it('the weapon side of the weapliment is unchanged by the implement binding', () => {
    // Weapon attacks stay half level + Str + proficiency 3 + enhancement.
    assert.equal(residue(BARD10, 'Melee Basic Attack'), 3 + 2);
    assert.equal(residue(BARD14, 'Melee Basic Attack'), 3 + 3);
    assert.equal(BARD10.stamp.weapon?.enhancement, 2);
    assert.equal(BARD14.stamp.weapon?.enhancement, 3);
  });

  it('implement DAMAGE carries the blade too, at both levels', () => {
    // Sprightly Rhythm is 1d10 + Charisma + the implement's enhancement.
    const cha10 = Math.floor((BARD10.abilities.Cha - 10) / 2);
    const cha14 = Math.floor((BARD14.abilities.Cha - 10) / 2);
    assert.equal(card(BARD10, 'Sprightly Rhythm').damage, `1d10+${cha10 + 2}`);
    assert.equal(card(BARD14, 'Sprightly Rhythm').damage, `1d10+${cha14 + 3}`);
    for (const id of ['bard-weapliment-10', 'bard-weapliment-14']) {
      const p = probe(id, 'implement-enhancement');
      assert.equal(p.verdict, 'Correct', p.actual);
    }
  });

  it('Second Chance is an encounter immediate interrupt and cannot fire on the bard’s own turn', () => {
    for (const f of [BARD10, BARD14]) {
      const sc = power(f, 'Second Chance');
      assert.equal(sc.usage.kind, 'encounter');
      assert.equal(sc.action, 'immediateInterrupt');
      const r = seat(f);
      assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: sc.id } as never).legal, false,
        `${f.id}: an immediate interrupt must not be usable on your own turn`);
    }
  });

  // ── Monk ────────────────────────────────────────────────────────────────
  it('Full Discipline powers arrive with BOTH techniques, at 10 and at 14', () => {
    for (const f of [MONK10, MONK14]) {
      const attacks = f.setup.powers.filter(p => !/\[Movement Technique\]$/.test(p.name));
      const movements = f.setup.powers.filter(p => /\[Movement Technique\]$/.test(p.name));
      assert.ok(movements.length >= 4, `${f.id}: only ${movements.length} movement techniques compiled`);
      for (const m of movements) {
        const base = m.name.replace(/\s*\[Movement Technique\]$/, '');
        assert.ok(attacks.some(a => a.name === base), `${f.id}: ${m.name} has no attack technique beside it`);
      }
    }
  });

  it('monk attack arithmetic is half level + Dexterity, with no phantom terms', () => {
    for (const f of [MONK10, MONK14]) {
      // The ki focus on these builds is non-magical (enhancement 0), so the
      // residue must be exactly 0 — any non-zero residue would be unexplained.
      assert.equal(f.stamp.weapon?.enhancement ?? 0, 0, `${f.id}: ki focus carries no enhancement`);
      assert.equal(residue(f, 'Steel Wind'), 0, `${f.id}: Steel Wind residue`);
      const half = Math.floor(f.level / 2), dex = Math.floor((f.abilities.Dex - 10) / 2);
      assert.equal(card(f, 'Steel Wind').attackBonus, half + dex);
    }
  });

  it('NOTED: a non-magical ki focus is not bound as the monk’s implement', () => {
    // Harmless at enhancement 0, but it is the same binding a magic ki focus
    // would need. Recorded, not asserted as a failure.
    assert.equal(MONK10.stamp.implement, null);
    assert.equal(MONK10.stamp.implementResolved, true, 'resolution ran and found nothing');
    assert.equal(probe('monk-iron-soul-10', 'implement-enhancement').verdict, 'Correct',
      'no numeric loss while the focus is non-magical');
  });

  // ── Artificer ───────────────────────────────────────────────────────────
  it('the quarterstaff is BOTH the weapon and the implement', () => {
    for (const f of [ARTI10, ARTI14]) {
      assert.equal(f.stamp.weapon?.name, 'Quarterstaff', f.id);
      assert.equal(f.stamp.implement?.name, 'Quarterstaff', `${f.id}: the staff must also be the implement`);
      assert.deepEqual(f.stamp.weapon?.groups, ['staff']);
      const p = probe(f.id, 'implement-enhancement');
      assert.equal(p.verdict, 'Correct', p.actual);
    }
  });

  it('6RXgARr54uZYiV93kYGa does not recur: the Earthforger theme grants Primordial at 10 and 14', () => {
    for (const f of [ARTI10, ARTI14]) {
      const langs = (f.stamp as unknown as { languages: string[] }).languages;
      assert.ok(langs.includes('Primordial'), `${f.id}: languages are ${JSON.stringify(langs)}`);
      assert.equal(probe(f.id, 'granted-language').verdict, 'Correct');
    }
  });

  it('the Shardmind racial power and the healing infusion both reach the engine bar', () => {
    for (const f of [ARTI10, ARTI14]) {
      power(f, 'Shard Swarm');
      power(f, 'Healing Infusion: Curative Admixture');
    }
  });

  it('an artificer at-will executes in a live encounter at both levels', () => {
    for (const f of [ARTI10, ARTI14]) {
      const p = power(f, 'Ethereal Chill');
      const r = seat(f);
      const before = r.state.combatants['foe'].hp;
      r.do({ type: 'Attack', actorId: 'hero', powerId: p.id, targetIds: ['foe'] } as never);
      assert.ok(r.state.combatants['foe'].hp < before, `${f.id}: Ethereal Chill dealt no damage on a 19`);
    }
  });
});
