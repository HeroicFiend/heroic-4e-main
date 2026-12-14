/**
 * The purse leaves the site with the character.
 *
 * A user's coin ledger (0.8.313) gave the sheet a real purse, but both
 * exports still wrote a character with no money at all: the .dnd4e
 * <CarriedMoney> field went out empty and the Foundry actor carried no
 * currency block, so every coin earned or spent in play was dropped at the
 * door. These pin the two fields and their wording.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';
import { carriedMoneyLine, computePurse, parseCoinLine, formatCoins } from '../../packages/client/src/utils/coinLedger.ts';

const r = <T>(value: T) => ({ value });

/** Only what the two exporters read — a partial sheet, as the harnesses build. */
function sheetWithPurse(purse: { gp: number; sp: number; cp: number } | undefined) {
  return {
    identity: r({
      name: 'Purse', level: 5, alignment: null, race: 'Hobgoblin', class: 'Warlock',
      background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '',
    }),
    combat: r({ hp: 49, bloodied: 24, surgeValue: 12, surges: 8, ac: 18, fort: 16, ref: 17, will: 18, initiative: 3, speed: 6 }),
    abilities: r([{ key: 'Con', name: 'Constitution', total: 17, mod: 3, base: 14 }]),
    skills: r([]),
    powersByUsage: r({}),
    feats: r({ items: [] }),
    equipment: r([]),
    racialTraits: r({ items: [] }),
    classFeatures: r({ items: [] }),
    paragonPath: r(null),
    epicDestiny: r(null),
    proficiencies: r({ armor: '', weapons: '', implements: '' }),
    passivePerception: r(14),
    passiveInsight: r(16),
    rituals: r([]),
    ...(purse === undefined ? {} : { purse: r({ ...purse, totalGp: 0, ledger: { gp: 0, sp: 0, cp: 0 } }) }),
  } as never;
}

test('CarriedMoney reads the way the Character Builder prints it', () => {
  assert.equal(carriedMoneyLine({ gp: 2625000, sp: 0, cp: 0 }), '2,625,000 gp');
  assert.equal(carriedMoneyLine({ gp: 41, sp: 3, cp: 7 }), '41 gp; 3 sp; 7 cp');
  assert.equal(carriedMoneyLine({ gp: 0, sp: 0, cp: 0 }), '', 'an empty purse leaves the field empty, not "0 gp"');
  assert.equal(carriedMoneyLine(null), '');
});

test('.dnd4e carries the purse in <CarriedMoney>', () => {
  const xml = exportDnd4eXml(sheetWithPurse({ gp: 480, sp: 3, cp: 7 }));
  assert.match(xml, /<CarriedMoney> 480 gp; 3 sp; 7 cp <\/CarriedMoney>/);
});

test('.dnd4e keeps CB\'s empty field for an empty purse, and for a sheet with none', () => {
  const empty = exportDnd4eXml(sheetWithPurse({ gp: 0, sp: 0, cp: 0 }));
  assert.match(empty, /<CarriedMoney>  <\/CarriedMoney>/);
  const none = exportDnd4eXml(sheetWithPurse(undefined));
  assert.match(none, /<CarriedMoney>  <\/CarriedMoney>/);
  assert.doesNotMatch(none, /undefined/);
});

test('a debt goes out as the empty field, not as a negative CB cannot parse', () => {
  // Nothing documents how the offline Character Builder reads this field, and
  // "-12 gp; -5 sp" is at best ignored and at worst a refused load. The debt
  // stays on our own sheet, where it means something.
  const xml = exportDnd4eXml(sheetWithPurse({ gp: -12, sp: -5, cp: 0 }));
  assert.match(xml, /<CarriedMoney>  <\/CarriedMoney>/);
  assert.equal(carriedMoneyLine({ gp: -12, sp: -5, cp: 0 }), '');
  // The sheet's own line is unchanged — it still reads as a debt.
  assert.equal(formatCoins({ gp: -12, sp: -5, cp: 0 }), '-12 gp -5 sp');
});

test('the purse comes back out of a CarriedMoney line', () => {
  assert.deepEqual(parseCoinLine('480 gp; 3 sp; 7 cp'), { gp: 480, sp: 3, cp: 7 });
  assert.deepEqual(parseCoinLine('2,625,000 gp'), { gp: 2625000, sp: 0, cp: 0 });
  // 0.8.325: CB's astral diamonds and platinum are kept as themselves (they used to fold into gold).
  assert.deepEqual(parseCoinLine('8 ad; 81 pp; 40 gp'), { gp: 40, sp: 0, cp: 0, pp: 81, ad: 8 });
  assert.deepEqual(parseCoinLine('480 gp 3 sp 7 cp'), { gp: 480, sp: 3, cp: 7 }, 'spaces, not semicolons');
  assert.equal(parseCoinLine('  '), null, 'CB\'s empty field is "no coin here", never zero coin');
  assert.equal(parseCoinLine(null), null);
  assert.equal(parseCoinLine('lots'), null);
});

test('our own round trip keeps the number', () => {
  const line = carriedMoneyLine({ gp: 480, sp: 3, cp: 7 });
  assert.deepEqual(parseCoinLine(line), { gp: 480, sp: 3, cp: 7 });
});

test('the Foundry actor carries a five-denomination currency block', () => {
  const actor = JSON.parse(exportFoundryVttJson(sheetWithPurse({ gp: 480, sp: 3, cp: 7 })));
  assert.deepEqual(actor.system.currency, { ad: 0, pp: 0, gp: 480, sp: 3, cp: 7 });
});

test('a Foundry export from a sheet with no purse is still zeroed, never undefined', () => {
  const actor = JSON.parse(exportFoundryVttJson(sheetWithPurse(undefined)));
  assert.deepEqual(actor.system.currency, { ad: 0, pp: 0, gp: 0, sp: 0, cp: 0 });
});

test('the exported line is the purse the sheet computes, ledger included', () => {
  const purse = computePurse({
    startingGold: 680, spentGold: 200,
    entries: [{ ts: 1, delta: { gp: 0, sp: 3, cp: 7 }, note: 'tavern change' }],
  });
  assert.equal(carriedMoneyLine(purse), '480 gp; 3 sp; 7 cp');
  const xml = exportDnd4eXml(sheetWithPurse(purse));
  assert.match(xml, /<CarriedMoney> 480 gp; 3 sp; 7 cp <\/CarriedMoney>/);
});
