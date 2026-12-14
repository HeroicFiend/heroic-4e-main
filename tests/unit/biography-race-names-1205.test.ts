/**
 * (qfGa8GHw): "Character BIO should be able to be added in it's own section" — age, size, height, weight,
 * personality traits, mannerisms and appearance, companions and allies; sample height and weight ranges with a random
 * pick; a random name button. Names from the race's own examples (by sex where it distinguishes), a big
 * backstory, the chosen background items listed.
 *
 * The names and ranges are parsed from each race entry's fields (utils/raceBiography.ts). The last test runs the parser
 * over every race in the compendium mirror (DATABASE_URL, else the local mirror on 5433) and prints the counts; it is
 * skipped when no database answers.
 *
 * Run: node --import tsx --test tests/unit/biography-race-names-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  splitNameList, parseRaceNames, raceGivesNames, namesBySex, namePool, randomRaceName, parseHeightRange,
  parseWeightRange, formatHeight, formatWeight, randomInRange, raceBiographyData,
} from '../../packages/client/src/utils/raceBiography.ts';
import { normalizeBiography, biographyIsEmpty, clampBiographyField, sexOfGender, BIOGRAPHY_LIMITS } from '../../packages/client/src/utils/biography.ts';

const read = (rel: string) => fs.readFileSync(new URL(`../../packages/${rel}`, import.meta.url), 'utf8');

// Fields as the Dwarf (PHB), Hobgoblin, Bladeling and Bullywug entries print them (prod, 2026-12-05).
const dwarf = {
  'Male Names': 'Adrik, Baern, Berend, Darrak, Eberk, Fargrim, Gardain, Harbek, Kildrak, Morgran, Orsik, Rangrim, Thoradin, Thorfin, Tordek, Travok, Vondal.',
  'Female Names': 'Artin, Bardryn, Diesa, Eldeth, Falkrunn, Gurdis, Helja, Kathra, Kristryd, Mardred, Riswynn, Torbera, Vistra.',
  'Average Height': '4\' 3"-4\' 9"',
  'Average Weight': '160-220 lb.',
};
const hobgoblin = { 'Male Names': 'Dagii, Drazen, Galtai, Haruuc, Oaan, Rhaano', 'Female Names': 'Bauchana, Ekhaas, Maazike', 'Clan Names': "Dar Kuun, Fel'marsh, Naan Ven, Taikhaal, Vra'taash" };
const bladeling = { 'Bladeling Names': 'Adamok, Calamir, Damerik', 'Bladeling Surnames': 'Coal, Dim, Ebon', 'Average Height': '5\'8"-6\'4"', 'Average Weight': '210-310 lb.' };
const bullywug = { 'Average Height': '5\'4"-6\'0"', 'Average Weight': '150-240 lb.', Characteristics: 'Brash, wild' };

test('a printed list splits into names (trailing stop, "and", sentences and numbers dropped)', () => {
  assert.deepEqual(splitNameList('Adrik, Baern, and Vondal.'), ['Adrik', 'Baern', 'Vondal']);
  assert.deepEqual(splitNameList("Meva kri, Fel'marsh, Gae-Al"), ['Meva kri', "Fel'marsh", 'Gae-Al']);
  assert.deepEqual(splitNameList('See page 23 for more, Tordek'), ['Tordek']);
  assert.deepEqual(splitNameList(''), []);
});

test('names by sex, unsexed lists and the family part', () => {
  const d = parseRaceNames(dwarf);
  assert.equal(d.male.length, 17);
  assert.equal(d.female.length, 13);
  assert.ok(namesBySex(d));
  const h = parseRaceNames(hobgoblin);
  assert.equal(h.familyKind, 'clan');
  const b = parseRaceNames(bladeling);
  assert.deepEqual(b.any, ['Adamok', 'Calamir', 'Damerik']);
  assert.equal(b.familyKind, 'surname');
  assert.equal(namesBySex(b), false);
  assert.equal(raceGivesNames(parseRaceNames(bullywug)), false, 'no names, so no button');
});

test('the random name draws from the right list', () => {
  const d = parseRaceNames(dwarf);
  const first = () => 0;
  const last = () => 0.9999;
  assert.equal(randomRaceName(d, 'male', first), 'Adrik');
  assert.equal(randomRaceName(d, 'female', last), 'Vistra');
  assert.ok(namePool(d, '').includes('Adrik') && namePool(d, '').includes('Vistra'), 'no gender: every name');
  // a race that lists only one sex falls back to what it has
  const satyr = parseRaceNames({ 'Male Names': 'Pan, Puck' });
  assert.equal(randomRaceName(satyr, 'female', first), 'Pan');
  assert.equal(randomRaceName(parseRaceNames(hobgoblin), 'female', first), 'Bauchana of the Dar Kuun clan');
  assert.equal(randomRaceName(parseRaceNames(bladeling), '', first), 'Adamok Coal');
  assert.equal(randomRaceName(parseRaceNames(bullywug), 'male'), null);
  for (let i = 0; i < 200; i++) assert.ok(d.female.includes(randomRaceName(d, 'female')!));
});

test('height and weight ranges as printed, and a random pick inside them', () => {
  assert.deepEqual(parseHeightRange('4\' 3"-4\' 9"'), { min: 51, max: 57 });
  assert.deepEqual(parseHeightRange('0\'6"-1\''), { min: 6, max: 12 }, 'pixie');
  assert.deepEqual(parseHeightRange('5\'8" – 6\'4"'), { min: 68, max: 76 });
  assert.equal(parseHeightRange('tall'), null);
  assert.deepEqual(parseWeightRange('160-220 lb.'), { min: 160, max: 220 });
  assert.deepEqual(parseWeightRange('1-4 lb.'), { min: 1, max: 4 });
  assert.deepEqual(parseWeightRange('1,000-1,200 lb.'), { min: 1000, max: 1200 });
  assert.equal(parseWeightRange('heavy'), null);
  assert.equal(formatHeight(57), '4\'9"');
  assert.equal(formatWeight(180), '180 lb.');
  const r = { min: 51, max: 57 };
  assert.equal(randomInRange(r, () => 0), 51);
  assert.equal(randomInRange(r, () => 0.9999), 57);
  for (let i = 0; i < 500; i++) { const v = randomInRange(r); assert.ok(v >= 51 && v <= 57 && Number.isInteger(v)); }
  const data = raceBiographyData(dwarf);
  assert.equal(data.heightText, '4\' 3"-4\' 9"');
  assert.deepEqual(data.weight, { min: 160, max: 220 });
});

test('the biography is clamped, normalized from anything, and knows when it is empty', () => {
  assert.equal(biographyIsEmpty(normalizeBiography(undefined)), true);
  const b = normalizeBiography({ age: 27, height: '  4\'9"  ', backstory: 'Line one\r\nLine two', junk: 'x' });
  assert.equal(b.age, '27');
  assert.equal(b.height, '4\'9"');
  assert.equal(b.backstory, 'Line one\nLine two', 'paragraphs kept');
  assert.equal(biographyIsEmpty(b), false);
  assert.equal(clampBiographyField('backstory', 'x'.repeat(30000)).length, BIOGRAPHY_LIMITS.backstory);
  assert.equal(clampBiographyField('age', 'a\nb'), 'a b');
  assert.equal(sexOfGender('Female'), 'female');
  assert.equal(sexOfGender(' male '), 'male');
  assert.equal(sexOfGender('Nonbinary'), '');
});

test('wiring: stored with the character, on the Details step, every sheet view, print and the .dnd4e file', () => {
  const store = read('client/src/stores/builder-v3.ts');
  assert.match(store, /biography: normalizeBiography\(biography\.value\),/);
  assert.match(store, /biography\.value = normalizeBiography\(\(payload as \{ biography\?: unknown \}\)\.biography\)/);
  const details = read('client/src/components/builder/steps/DetailsStep.vue');
  assert.match(details, /<BiographyCard :background-elements="bioBackgroundElements" \/>/);
  assert.match(details, /v-if="canRandomName"/);
  assert.match(read('client/src/components/builder/BiographyCard.vue'), /v-if="heightRange"/);
  for (const p of ['SheetResponsivePage', 'SheetClassicPage', 'SheetDensePage', 'SheetPrintPage']) {
    assert.match(read(`client/src/pages/${p}.vue`), /<SheetBiography /, p);
  }
  const exp = read('client/src/export/exportDnd4eXml.ts');
  assert.match(exp, /detail\('Height', bio\.height \?\? ''\)/);
  assert.match(exp, /detail\('Notes', bio\.backstory \?\? ''\)/);
  assert.match(read('client/src/utils/importDnd4e.ts'), /backstory: textOf\(details, 'Notes'\) \?\? ''/);
});

test('.dnd4e round trip: the biography goes out in CB\'s own Details fields and comes back', async () => {
  const { DOMParser } = await import('@xmldom/xmldom');
  (globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
  (globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  const { exportDnd4eXml } = await import('../../packages/client/src/export/exportDnd4eXml.ts');
  const { parseDnd4eFile, buildImportPayload } = await import('../../packages/client/src/utils/importDnd4e.ts');
  const r = <T>(value: T) => ({ value });
  const bio = { gender: 'Female', age: '62', height: '4\'5"', weight: '170 lb.', traits: 'Stubborn & loyal', appearance: 'Braided <red> beard', companions: 'Clan Torunn', backstory: 'Exiled from the hold.\nSeeks the lost forge.' };
  const sheet = {
    identity: r({ name: 'Bio', level: 1, alignment: null, race: 'Dwarf', class: 'Fighter', background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '' }),
    combat: r({ hp: 30, bloodied: 15, surgeValue: 7, surges: 10, ac: 18, fort: 15, ref: 12, will: 12, initiative: 0, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
    racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r(null), epicDestiny: r(null),
    proficiencies: r({ armor: '', weapons: '', implements: '' }), passivePerception: r(10), passiveInsight: r(10), rituals: r([]),
    purse: r(null), biography: r({ ...bio, size: 'Medium', backgroundElements: [] }),
  } as never;
  const xml = exportDnd4eXml(sheet);
  assert.match(xml, /<Height> 4'5" <\/Height>|<Height> 4&apos;5&quot; <\/Height>/);
  assert.match(xml, /<Appearance> Braided &lt;red&gt; beard <\/Appearance>/);
  const parsed = parseDnd4eFile(xml);
  assert.deepEqual(parsed.biography, bio);
  const { payload } = await buildImportPayload(parsed);
  assert.deepEqual(normalizeBiography(payload.biography), bio);
  // a file with none of it (every older export) carries no biography
  const empty = parseDnd4eFile(exportDnd4eXml({ ...(sheet as object), biography: undefined } as never));
  assert.equal(empty.biography, undefined);
});

test('every race in the compendium: how many yield names and height/weight ranges', async (t) => {
  let pg: typeof import('pg');
  try { pg = await import('pg'); } catch { t.skip('pg not installed'); return; }
  const url = process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5433/heroic4e';
  const client = new pg.default.Client({ connectionString: url, connectionTimeoutMillis: 3000 });
  try { await client.connect(); } catch { t.skip(`no database at ${url.replace(/\/\/[^@]*@/, '//')}`); return; }
  try {
    const { rows } = await client.query<{ name: string; fields: Record<string, unknown> | null }>(
      `SELECT name, fields FROM entries WHERE category = 'race' AND (is_homebrew = false OR is_homebrew IS NULL) ORDER BY name`);
    assert.ok(rows.length >= 40, `races in the mirror: ${rows.length}`);
    let names = 0; let bySex = 0; let height = 0; let weight = 0;
    const noNames: string[] = []; const noRange: string[] = [];
    for (const r of rows) {
      const d = raceBiographyData(r.fields);
      if (raceGivesNames(d.names)) {
        names++;
        const n = randomRaceName(d.names, '');
        assert.ok(n && n.length > 1 && n.length < 60, `${r.name}: ${n}`);
      } else noNames.push(r.name);
      if (namesBySex(d.names)) bySex++;
      if (d.height) { height++; assert.ok(d.height.min >= 6 && d.height.max <= 120 && d.height.min <= d.height.max, `${r.name} height`); }
      if (d.weight) { weight++; assert.ok(d.weight.min >= 1 && d.weight.max <= 2000, `${r.name} weight`); }
      if (!d.height || !d.weight) noRange.push(`${r.name} (${d.heightText} / ${d.weightText})`);
    }
    console.log(`races ${rows.length}: names ${names} (by sex ${bySex}), height ranges ${height}, weight ranges ${weight}`);
    console.log(`no names: ${noNames.join(', ') || 'none'}; no range: ${noRange.join(', ') || 'none'}`);
    assert.equal(height, rows.length, `every race prints a height range: ${noRange.join(', ')}`);
    assert.equal(weight, rows.length, `every race prints a weight range: ${noRange.join(', ')}`);
    assert.ok(names >= rows.length - 5, `names for ${names} of ${rows.length}`);
  } finally {
    await client.end();
  }
});
