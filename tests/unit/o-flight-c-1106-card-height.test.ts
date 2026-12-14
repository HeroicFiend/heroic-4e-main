/**
 * 0.8.353 (O-FLIGHT-C) — the seat's height chip aims a card's own flight (Windwalker, Draconic Torrent): the chip shows for a
 * seat holding such a card even with no fly speed, and the card's use carries `options.flight.altitude` when it is armed.
 * Source pin: VttPage sends it on the self-card use (a hero's flying cards are personal) and shows `heightChip`.
 *
 * Run: node --import tsx --test tests/unit/o-flight-c-1106-card-height.test.ts
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cardFlightOptions, cardFlightReach, heightChipModel } from '../../packages/client/src/components/proving/cardFlight1106.ts';

const windwalker = { id: 'ww', usable: true, ownFlight: 8 };
const plain = { id: 'mba', usable: true };

describe('O-FLIGHT-C — the height chip for a card\'s own flight', () => {
  it('no fly speed, no flying card: no chip; a usable flying card: the chip, climbing up to its squares', () => {
    assert.equal(heightChipModel({ altitude: 0, flySpeed: 0, powers: [plain] }, null, true).show, false);
    const chip = heightChipModel({ altitude: 0, flySpeed: 0, powers: [plain, windwalker] }, 3, true);
    assert.equal(chip.show, true);
    assert.equal(chip.armed, true);
    assert.equal(chip.target, 3);
    assert.equal(heightChipModel({ altitude: 0, flySpeed: 0, powers: [windwalker] }, 8, true).canUp, false);
    assert.equal(cardFlightReach([{ ...windwalker, usable: false }]), 0, 'a card it cannot use now does not count');
    assert.equal(heightChipModel({ altitude: 0, flySpeed: 0, powers: [windwalker] }, null, false).show, false, 'not on another\'s turn');
  });

  it('the use carries the height only for a flying card, only when armed', () => {
    const armed = heightChipModel({ altitude: 0, flySpeed: 0, powers: [windwalker] }, 2, true);
    assert.deepEqual(cardFlightOptions(windwalker, armed), { flight: { altitude: 2 } });
    assert.deepEqual(cardFlightOptions(plain, armed), {});
    const idle = heightChipModel({ altitude: 0, flySpeed: 0, powers: [windwalker] }, null, true);
    assert.deepEqual(cardFlightOptions(windwalker, idle), {});
  });

  it('VttPage: the chip shown is heightChip, and the card uses send provingCardFlightOpt', () => {
    const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
    assert.match(src, /const heightChip = computed\(\(\) => heightChipModel\(/);
    assert.match(src, /v-if="isProving && heightChip\.show"/);
    assert.match(src, /const flight = provingCardFlightOpt\(vp\);/);
    assert.match(src, /provingSend\(\{ type: 'UsePower', actorId: me\.id, powerId: vp\.id, targetIds: intent\.targetIds, options: flight \}\)/);
  });
});
