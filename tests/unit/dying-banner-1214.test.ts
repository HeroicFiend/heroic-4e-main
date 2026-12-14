/**
 * 0.8.371 — the result banner of a delve seat, found in the 0.8.370 probe's screenshots of a hero conscious at 0 hit
 * points or fewer (a user's level 30 revenant, ticket IAUOuRYM):
 *   1. at 1440x900 (and 1280x720) the banner sat on the Your hero card's action row and hid the Minor chip
 *      (engineUi `bannerClearOfPanels`, used by VttPage `placeProvingBanner`);
 *   2. the damage line of a drop to below 0 hit points ended "(bloodied)" (engineUi `damageFate`, fed the engine's own
 *      DamageApplied events here, as the seat receives them).
 *
 * Run: node --import tsx --test tests/unit/dying-banner-1214.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { bannerClearOfPanels, damageFate, type ScreenBox } from '../../packages/client/src/components/proving/engineUi.ts';
import { redactEventForSide } from '../../packages/shared/src/combat/redact.ts';
import { encounter, evs, monster, pc, runner } from '../../packages/shared/tests/combat/harness.ts';

const box = (left: number, top: number, right: number, bottom: number): ScreenBox => ({ left, top, right, bottom });

describe('bannerClearOfPanels — the banner keeps clear of the hero card', () => {
  // The boxes the probe measured at 1440x900: the map between the Powers and Initiative panels, the card docked
  // under the room card at the map's left, the banner centred near the foot.
  const map1440 = box(384, 116, 1094, 900);
  const card1440 = box(396, 468, 676, 888);
  const room1440 = box(562, 128, 916, 455);
  it('1440x900: moved beside the card, whole, as near the middle as it can be', () => {
    const banner = box(561, 666, 916, 768);
    const at = bannerClearOfPanels(banner, [card1440, room1440, null], map1440);
    assert.ok(at);
    assert.equal(at.width, 355);
    const left = map1440.left + at.left;
    assert.ok(left >= card1440.right + 12, `left edge ${left} clears the card`);
    assert.ok(left + at.width <= map1440.right - 12, 'right edge on the map');
  });
  it('1280x720: no stretch fits it whole, so it takes the stretch beside the card, narrowed', () => {
    const map = box(349, 116, 934, 720);
    const card = box(361, 412, 641, 708);
    const at = bannerClearOfPanels(box(357, 573, 926, 656), [card, null, null], map);
    assert.ok(at);
    assert.equal(map.left + at.left, card.right + 12);
    assert.equal(at.width, map.right - 12 - (card.right + 12));
  });
  it('nothing under it (1920x1080): left where the stylesheet puts it', () => {
    assert.equal(bannerClearOfPanels(box(711, 865, 1271, 948), [box(419, 415, 699, 1008)], box(384, 116, 1654, 1080)), null);
  });
  it('a panel beside it but above or below its height does not count', () => {
    assert.equal(bannerClearOfPanels(box(561, 666, 916, 768), [box(396, 128, 676, 600)], map1440), null);
  });
  it('a card dragged to the right: the banner goes to its left', () => {
    const card = box(780, 300, 1060, 880);
    const at = bannerClearOfPanels(box(561, 666, 916, 768), [card], map1440);
    assert.ok(at);
    assert.ok(map1440.left + at.left + at.width <= card.left - 12);
  });
  it('the hero card on the left and a tall Targets panel on the right: the stretch between, or nothing when too narrow', () => {
    const between = bannerClearOfPanels(box(561, 666, 916, 768), [card1440, box(782, 172, 1082, 832)], map1440);
    assert.equal(between, null, 'an 82 px stretch is too narrow to read; the banner stays');
    const wide = box(384, 116, 1654, 1080);
    const at = bannerClearOfPanels(box(844, 865, 1199, 948), [box(396, 415, 676, 1008), box(1342, 172, 1642, 1000), box(800, 900, 900, 1000)], wide, { minWidth: 240 });
    assert.ok(at);
    const l = wide.left + at.left;
    assert.ok(l >= 912 || l + at.width <= 788, 'not over the third panel either');
  });
});

describe('damageFate — the word a damage line ends on', () => {
  it('a hero dropped to below 0 by the engine: "(dying)", not "(bloodied)"', () => {
    const r = runner(encounter({ combatants: [pc('hero', { maxHp: 40 }), monster('orc', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 400 })] }));
    r.start();
    const hit = evs(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 42, type: [] } } }), 'DamageApplied')[0];
    assert.equal(hit.bloodied, true, 'the engine flags the total as at or under half');
    assert.equal(damageFate(hit, true), ' (dying)');
    // Hit again while dying (no longer a drop): still dying.
    const again = evs(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 3, type: [] } } }), 'DamageApplied')[0];
    assert.equal(again.dropped, false);
    assert.equal(damageFate(again, true), ' (dying)');
  });
  it('a hero hit to under half: "(bloodied)"; a scratch: nothing', () => {
    const r = runner(encounter({ combatants: [pc('hero', { maxHp: 40 }), monster('orc', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 400 })] }));
    r.start();
    const scratch = evs(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 5, type: [] } } }), 'DamageApplied')[0];
    assert.equal(damageFate(scratch, true), '');
    const half = evs(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 20, type: [] } } }), 'DamageApplied')[0];
    assert.equal(damageFate(half, true), ' (bloodied)');
  });
  it('a monster as the party seat receives it (its total withheld as -1): bloodied stays bloodied, a kill is a cross', () => {
    const r = runner(encounter({ combatants: [pc('hero', { maxHp: 40 }), monster('orc', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 40 })] }));
    r.start();
    const toSeat = (events: ReturnType<typeof r.do>) => events.filter(e => e.body.type === 'DamageApplied').map(e => redactEventForSide(r.state, e, 'party')!.body)[0] as Parameters<typeof damageFate>[0];
    const half = toSeat(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 25, type: [] } } }));
    assert.equal(half.hpAfter, -1, 'withheld');
    assert.equal(damageFate(half, false), ' (bloodied)');
    const kill = toSeat(r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'damage', damage: { flat: 30, type: [] } } }));
    assert.equal(damageFate(kill, false), ' ✝');
  });
});
