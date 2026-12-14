/**
 * 0.8.351 (E-EXPORT2, owed list item 37): the `<specific>` rows inside LootTally items, against the Character
 * Builder's own saves. E-EXPORT (0.8.349) named these rows the riskiest part of the .dnd4e for a desktop load and
 * could not compare them: the seven golden saves carry no loot. Three real saves do (Hunter_1, Dwrf_Axe,
 * ShadarKai_Wizard6 — 26 items, 94 rows here); tests/data/cb/loot-fields-1105.json is prod's
 * /api/builder/entry-details for their item ids, recorded once.
 *
 * What is held: every row we write sits in the builder's order for its type, carries the builder's field name, and
 * (weapons, gear, superior implements) its Full Text byte for byte, carriage returns included. What is NOT ours and
 * is listed instead of asserted equal: prod's own curated text ("Off-hand" where the 2010 data says "Off-Hand", an
 * armour Full Text without its "Type:" tail) and the fields prod does not hold (the builder's _BaseACPlus rows,
 * _RelatedElement, a magic item's Flavor).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { lootSpecificRows } from '../../packages/client/src/export/dnd4eLootText.ts';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { needsFiles } from './helpers/needs-files.ts';

const FX = JSON.parse(readFileSync('tests/data/cb/loot-fields-1105.json', 'utf8')) as {
  files: Record<string, string[]>; fields: Record<string, Record<string, string>>;
};
const unescape = (s: string) => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

interface CbItem { name: string; type: string; id: string; rows: Array<[string, string]> }
/** The LootTally items of a builder save, each once, with its non-empty `<specific>` rows (raw text, unescaped). */
function cbLoot(file: string): CbItem[] {
  const x = readFileSync(`tests/parity/files/${file}`, 'utf8');
  const lt = x.split('<LootTally>')[1]?.split('</LootTally>')[0] ?? '';
  const out: CbItem[] = [];
  const seen = new Set<string>();
  for (const m of lt.matchAll(/<RulesElement name="([^"]*)" type="([^"]*)" internal-id="([^"]*)"[^>]*?>([\s\S]*?)<\/RulesElement>/g)) {
    if (seen.has(m[3])) continue;
    seen.add(m[3]);
    const rows = [...m[4].matchAll(/<specific name="([^"]*)" > ([\s\S]*?) <\/specific>/g)]
      .map(a => [a[1], unescape(a[2])] as [string, string]).filter(r => r[1].trim());
    out.push({ name: unescape(m[1]), type: m[2], id: m[3], rows });
  }
  return out;
}

/** The three real player saves the fixture reads; a public copy does not carry them. */
const allSaves = () => needsFiles(...Object.keys(FX.files).map(f => `tests/parity/files/${f}`));
const flat = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 0.8.353 (E-EXPORT3): the rules-data generation each save was written with (dnd4eLootText.ts LootDataGeneration) — a
 *  magic item's rows follow its generation's order; ShadarKai_Wizard6 is a 2010–11 save, the others carry no magic item. */
const GENERATION: Record<string, 'final' | '2010'> = { 'ShadarKai_Wizard6.dnd4e': '2010' };

for (const file of Object.keys(FX.files)) {
  test(`${file}: our LootTally rows follow the builder's order and names, item by item`, needsFiles(`tests/parity/files/${file}`), () => {
    const items = cbLoot(file).filter(i => FX.fields[i.id]);
    assert.ok(items.length >= 3, `${file} has loot with prod fields`);
    for (const it of items) {
      const ours = lootSpecificRows(it.type, FX.fields[it.id], GENERATION[file] ?? 'final');
      const cbNames = new Map(it.rows);
      const oursNames = new Map(ours);
      const sharedCb = it.rows.map(r => r[0]).filter(k => oursNames.has(k));
      const sharedOurs = ours.map(r => r[0]).filter(k => cbNames.has(k));
      assert.deepEqual(sharedOurs, sharedCb, `${it.name}: row order`);
      // A row only we write is a field the builder's 2010 data does not carry (a heavy shield's Shield Bonus).
      for (const [k] of ours) if (!cbNames.has(k)) assert.ok(['Shield Bonus'].includes(k), `${it.name}: ${k} is not a builder field`);
    }
  });
}

test('Full Text goes out byte for byte, carriage returns included, on weapons and gear', allSaves(), () => {
  let checked = 0;
  for (const file of Object.keys(FX.files)) {
    for (const it of cbLoot(file).filter(i => FX.fields[i.id] && ['Weapon', 'Gear', 'Superior Implement'].includes(i.type))) {
      const cb = it.rows.find(r => r[0] === 'Full Text')?.[1];
      const ours = lootSpecificRows(it.type, FX.fields[it.id]).find(r => r[0] === 'Full Text')?.[1];
      if (!cb || !ours) continue;
      assert.equal(ours, cb, `${file} ${it.name}`);
      assert.ok(ours.includes('\r'), `${it.name}: the line breaks are the compendium's carriage returns`);
      checked++;
    }
  }
  assert.ok(checked >= 10, `checked ${checked}`);
});

test('the diff table: what differs is prod data, never a name or an order (pinned counts)', allSaves(), () => {
  const t = { items: 0, same: 0, valueDiff: 0, cbOnly: 0, oursOnly: 0, orderBad: 0 };
  for (const file of Object.keys(FX.files)) {
    for (const it of cbLoot(file).filter(i => FX.fields[i.id])) {
      t.items++;
      const ours = lootSpecificRows(it.type, FX.fields[it.id], GENERATION[file] ?? 'final');
      const cb = new Map(it.rows.map(([k, v]) => [k, flat(v)]));
      const om = new Map(ours.map(([k, v]) => [k, flat(v)]));
      for (const [k, v] of om) { if (!cb.has(k)) t.oursOnly++; else if (cb.get(k) === v) t.same++; else t.valueDiff++; }
      for (const k of cb.keys()) if (!om.has(k)) t.cbOnly++;
      const a = it.rows.map(r => r[0]).filter(k => om.has(k)).join('|');
      const b = ours.map(r => r[0]).filter(k => cb.has(k)).join('|');
      if (a !== b) t.orderBad++;
    }
  }
  // Recorded 2026-11-05: 26 items, 181 identical rows, 14 prod-text differences, 30 builder-only fields, 1 ours-only.
  assert.deepEqual(t, { items: 26, same: 181, valueDiff: 14, cbOnly: 30, oursOnly: 1, orderBad: 0 });
});

test('end to end: the LootTally item carries the rows, the <Level> copy and the <Weapon> reference stay bare', needsFiles('tests/parity/files/Hunter_1.dnd4e'), () => {
  const r = <T>(v: T) => ({ value: v });
  const items = cbLoot('Hunter_1.dnd4e').filter(i => FX.fields[i.id]);
  const longsword = items.find(i => i.name === 'Longsword')!;
  const sheet = {
    identity: r({ name: 'Loot', level: 1, race: 'Elf', class: 'Hunter', languages: [] }),
    combat: r({ hp: 20, bloodied: 10, surgeValue: 5, surges: 7, ac: 15, fort: 12, ref: 14, will: 12, initiative: 3, speed: 7 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }),
    equipment: r(items.map(i => ({ name: i.name, baseName: i.name, internalId: i.id, quantity: 1,
      ...(i.id === longsword.id ? { equippedAsWeapon: true, isWeapon: true } : {}) }))),
    passivePerception: r(10), passiveInsight: r(10),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
  const text = new Map(Object.entries(FX.fields));
  const xml = exportDnd4eXml(sheet, { entries: new Map(), choices: {}, nameOf: () => undefined, text });
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const loot = doc.getElementsByTagName('LootTally')[0];
  const els = loot.getElementsByTagName('RulesElement');
  const ls = [...Array.from({ length: els.length }, (_, i) => els.item(i)!)].find(e => e.getAttribute('internal-id') === longsword.id)!;
  const specs = ls.getElementsByTagName('specific');
  const names = Array.from({ length: specs.length }, (_, i) => specs.item(i)!.getAttribute('name'));
  assert.deepEqual(names, lootSpecificRows('Weapon', FX.fields[longsword.id]).map(r => r[0]));
  // Raw bytes: the Full Text keeps its carriage returns in the file.
  assert.ok(xml.includes('<specific name="Full Text" > Longsword\rMilitary one-handed melee weapon\rCost: 15 gp'), 'raw Full Text');
  // Outside the LootTally, the same item is a bare reference.
  const tail = xml.split('</LootTally>')[1];
  assert.ok(!/<specific name="Full Text"/.test(tail), 'no card rows in PowerStats or the <Level> loot copies');
});
