import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { readZipDirectory, readZipEntry, readZipEntryJson } from '../../packages/client/src/utils/zipReader.ts';
import { listRoll20Pages, listRoll20Handouts, isRoll20CampaignZip, planRoll20Page, stripRoll20Notes, handoutHtmlToText } from '../../packages/client/src/utils/roll20Import.ts';

/**
 * Roll20 campaign import (a user's donor KotS export). Fixtures are
 * SYNTHETIC — the real export is WotC module content and never enters the
 * repo. The zip builder writes real ZIP bytes (stored + deflate entries)
 * so zipReader's slice/inflate path is exercised end to end.
 */

// ── Minimal ZIP writer (test-only) ─────────────────────────────
function crc32(buf: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function buildZip(files: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): Blob {
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const enc = new TextEncoder();
  for (const f of files) {
    const nameB = enc.encode(f.name);
    const payload = f.deflate ? new Uint8Array(deflateRawSync(f.data)) : f.data;
    const method = f.deflate ? 8 : 0;
    const crc = crc32(f.data);
    const lh = new DataView(new ArrayBuffer(30));
    lh.setUint32(0, 0x04034b50, true);
    lh.setUint16(4, 20, true);
    lh.setUint16(8, method, true);
    lh.setUint32(14, crc, true);
    lh.setUint32(18, payload.length, true);
    lh.setUint32(22, f.data.length, true);
    lh.setUint16(26, nameB.length, true);
    chunks.push(new Uint8Array(lh.buffer), nameB, payload);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true); cd.setUint16(6, 20, true);
    cd.setUint16(10, method, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, payload.length, true);
    cd.setUint32(24, f.data.length, true);
    cd.setUint16(28, nameB.length, true);
    cd.setUint32(42, offset, true);
    central.push(new Uint8Array(cd.buffer), nameB);
    offset += 30 + nameB.length + payload.length;
  }
  const cdStart = offset;
  let cdLen = 0;
  for (const c of central) cdLen += c.length;
  const eocd = new DataView(new ArrayBuffer(22));
  eocd.setUint32(0, 0x06054b50, true);
  eocd.setUint16(8, files.length, true);
  eocd.setUint16(10, files.length, true);
  eocd.setUint32(12, cdLen, true);
  eocd.setUint32(16, cdStart, true);
  return new Blob([...chunks, ...central, new Uint8Array(eocd.buffer)] as BlobPart[]);
}

const enc = new TextEncoder();
const PAGE_JSON = {
  name: 'Test Warrens',
  width: 30.5, height: 21.2, background_color: '#112233',
  graphics: [
    // map-layer background tile
    { _id: 'bg1', left: 1050, top: 735, width: 2100, height: 1470, layer: 'map', z_index: 0 },
    // unnamed objects-layer prop → composites into background
    { _id: 'prop1', left: 105, top: 105, width: 70, height: 70, layer: 'objects', z_index: 2 },
    // named token, medium
    { _id: 'tokA', left: 1645, top: 805, width: 70, height: 70, layer: 'objects', name: 'Goblin Cutter', gmnotes: 'Likes&nbsp;knives<br>a lot' },
    // named GM-layer token, large → hidden
    { _id: 'tokB', left: 350, top: 350, width: 140, height: 140, layer: 'gmlayer', name: 'Guard Drake' },
    // token whose image is missing from the export
    { _id: 'tokC', left: 700, top: 700, width: 70, height: 70, layer: 'objects', name: 'Mystery Man' },
  ],
  doors: [{ x: 1, y: 2 }],
};

function testZip(): Blob {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  return buildZip([
    { name: 'campaign.json', data: enc.encode(JSON.stringify({ campaign_title: 'Synthetic' })), deflate: true },
    { name: 'pages/000 - Test Warrens/page.json', data: enc.encode(JSON.stringify(PAGE_JSON)), deflate: true },
    { name: 'pages/000 - Test Warrens/graphics/bg1.png', data: png },
    { name: 'pages/000 - Test Warrens/graphics/prop1.png', data: png, deflate: true },
    { name: 'pages/000 - Test Warrens/graphics/tokA.png', data: png },
    { name: 'pages/000 - Test Warrens/graphics/tokB.png', data: png },
    { name: 'pages/001 - Empty Annex/page.json', data: enc.encode(JSON.stringify({ name: 'Empty Annex', width: 10, height: 10, graphics: [] })), deflate: true },
  ]);
}

test('zipReader lists the directory and inflates entries (stored + deflate)', async () => {
  const zip = testZip();
  const entries = await readZipDirectory(zip);
  assert.equal(entries.length, 7);
  const campaign = entries.find(e => e.name === 'campaign.json')!;
  const json = await readZipEntryJson(zip, campaign) as { campaign_title: string };
  assert.equal(json.campaign_title, 'Synthetic');
  const stored = entries.find(e => e.name.endsWith('bg1.png'))!;
  const bytes = await readZipEntry(zip, stored);
  assert.deepEqual([...bytes.slice(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
});

test('page listing and campaign sniff come from entry names alone', async () => {
  const entries = await readZipDirectory(testZip());
  assert.equal(isRoll20CampaignZip(entries), true);
  const pages = listRoll20Pages(entries);
  assert.deepEqual(pages.map(p => p.name), ['Test Warrens', 'Empty Annex']);
  assert.equal(pages[0].folder, 'pages/000 - Test Warrens');
});

test('planRoll20Page separates background draws from tokens with correct cells', async () => {
  const entries = await readZipDirectory(testZip());
  const pages = listRoll20Pages(entries);
  const plan = planRoll20Page(pages[0], PAGE_JSON as never, new Set(entries.map(e => e.name)));

  assert.equal(plan.gridWidth, 31);   // 30.5 rounds to 31
  assert.equal(plan.gridHeight, 21);
  assert.equal(plan.backgroundColor, '#112233');
  // bg tile + unnamed prop composite; named tokens do NOT
  assert.deepEqual(plan.drawOps.map(d => d.zipPath.split('/').pop()), ['bg1.png', 'prop1.png']);
  // center-based left/top → top-left cells: (1645-35)/70 = 23, (805-35)/70 = 11
  const goblin = plan.tokens.find(t => t.name === 'Goblin Cutter')!;
  assert.deepEqual([goblin.x, goblin.y, goblin.size, goblin.hidden], [23, 11, 'medium', false]);
  assert.equal(goblin.gmNotes, 'Likes knives\na lot');
  const drake = plan.tokens.find(t => t.name === 'Guard Drake')!;
  assert.deepEqual([drake.x, drake.y, drake.size, drake.hidden], [4, 4, 'large', true]);
  // missing image → token survives with empty zipPath (circle fallback)
  const mystery = plan.tokens.find(t => t.name === 'Mystery Man')!;
  assert.equal(mystery.zipPath, '');
  // door warning + hidden-token note both present
  assert.ok(plan.warnings.some(w => /door/.test(w)));
  assert.ok(plan.warnings.some(w => /GM-layer/.test(w)));
});

test('oversized pages clamp with a crop warning', () => {
  const ref = { folder: 'pages/002 - Big', ordinal: '002', name: 'Big', pageJson: null as never };
  const plan = planRoll20Page(ref, { name: 'Big', width: 80, height: 55, graphics: [] } as never, new Set());
  assert.equal(plan.gridWidth, 60);
  assert.equal(plan.gridHeight, 40);
  assert.ok(plan.warnings.some(w => /cropped/.test(w)));
});

test('stripRoll20Notes flattens markup without mangling entities', () => {
  assert.equal(stripRoll20Notes('<p>AC 16 &amp; HP 31</p><br><b>bite</b> +6'), 'AC 16 & HP 31\nbite +6');
});

test('walls import from wall-layer paths with scale, in our px space', () => {
  const ref = { folder: 'pages/003 - Walls', ordinal: '003', name: 'Walls', pageJson: null as never };
  const page = {
    name: 'Walls', width: 10, height: 10,
    paths: [
      { layer: 'walls', x: 70, y: 140, points: [[0, 0], [140, 0], [140, 70]], scaleX: 1, scaleY: 1, barrierType: 'wall' },
      { layer: 'walls', x: 0, y: 0, points: [[0, 0], [50, 0]], scaleX: 2, scaleY: 1, barrierType: 'transparent' },
      { layer: 'map', x: 0, y: 0, points: [[0, 0], [700, 0]] }, // not a wall layer
    ],
  };
  const plan = planRoll20Page(ref, page as never, new Set());
  // polyline of 3 points → 2 segments, scaled 64/70
  assert.equal(plan.walls.length, 2);
  const f = 64 / 70;
  assert.deepEqual(
    [plan.walls[0].x1, plan.walls[0].y1, plan.walls[0].x2, plan.walls[0].y2],
    [70 * f, 140 * f, 210 * f, 140 * f],
  );
  assert.ok(plan.warnings.some(w => /see-through/.test(w)));
});

test('doors decode the flipped y axis and carry secret/locked/open state', () => {
  const ref = { folder: 'pages/004 - Doors', ordinal: '004', name: 'Doors', pageJson: null as never };
  const page = {
    name: 'Doors', width: 10, height: 14,
    doors: [
      { x: 454, y: -761, isOpen: true, isLocked: false, isSecret: false, path: { handle0: { x: -44, y: 0 }, handle1: { x: 44, y: 0 } } },
      { x: 100, y: -100, isOpen: false, isSecret: true, path: { handle0: { x: 0, y: -35 }, handle1: { x: 0, y: 35 } } },
    ],
    windows: [
      { x: 200, y: -200, path: { handle0: { x: -35, y: 0 }, handle1: { x: 35, y: 0 } } },
    ],
  };
  const plan = planRoll20Page(ref, page as never, new Set());
  const f = 64 / 70;
  // door 1: y = -(-761) = 761 → wall segment y at 761*f
  assert.equal(plan.doors.length, 2);
  assert.equal(plan.walls.length, 3); // 2 door walls + 1 window wall
  const w0 = plan.walls.find(w => Math.abs(w.y1 - 761 * f) < 0.01)!;
  assert.ok(w0, 'flipped-y door wall exists');
  assert.deepEqual([Math.round(w0.x1 / f), Math.round(w0.x2 / f)], [410, 498]);
  const d0 = plan.doors[0];
  assert.deepEqual([d0.state, d0.type], ['open', 'regular']);
  const d1 = plan.doors[1];
  assert.deepEqual([d1.state, d1.type], ['closed', 'secret']);
  // window became a wall but NOT a door
  assert.ok(plan.warnings.some(w => /wall segment/.test(w)));
});

test('handout listing groups json + html parts and strips ordinals from trails', async () => {
  const files = [
    { name: 'campaign.json', data: enc.encode('{}'), deflate: true },
    { name: 'journal/000 - DM/000 - Area Notes/handout.json', data: enc.encode(JSON.stringify({ name: 'Area Notes' })) },
    { name: 'journal/000 - DM/000 - Area Notes/gmnotes.html', data: enc.encode('<p>Secret&nbsp;stuff</p>') },
    { name: 'journal/001 - Players/000 - Town of Winterhaven/handout.json', data: enc.encode(JSON.stringify({ name: 'Town of Winterhaven' })) },
    { name: 'journal/001 - Players/000 - Town of Winterhaven/notes.html', data: enc.encode('<h2>Winterhaven</h2><li>Gate</li><li>Inn</li>') },
  ];
  const entries = await readZipDirectory(buildZip(files));
  const handouts = listRoll20Handouts(entries);
  assert.equal(handouts.length, 2);
  assert.equal(handouts[0].name, 'Area Notes');
  assert.equal(handouts[0].path, 'DM');
  assert.ok(handouts[0].gmnotesHtml);
  assert.equal(handouts[1].path, 'Players');
  assert.ok(handouts[1].notesHtml);
});

test('token emitters carry light on the TOKEN; static lights only for props', () => {
  const ref = { folder: 'pages/005 - Lit', ordinal: '005', name: 'Lit', pageJson: null as never };
  const page = {
    name: 'Lit', width: 20, height: 20, scale_number: 5,
    graphics: [
      // named token emitter: 50ft bright at 5ft scale → lightRadius 10 ON the token
      { _id: 'torch', left: 350, top: 350, width: 70, height: 70, layer: 'objects', name: 'Justen', emits_bright_light: true, bright_light_distance: 50 },
      // default-off emitter (the common Roll20 default: distance set, flag off)
      { _id: 'off', left: 700, top: 700, width: 70, height: 70, layer: 'objects', name: 'Guard', emits_bright_light: false, bright_light_distance: 5 },
      // GM-layer torch: importing its glow would reveal the ambush
      { _id: 'sneak', left: 140, top: 140, width: 70, height: 70, layer: 'gmlayer', name: 'Ambusher', emits_bright_light: true, bright_light_distance: 25 },
      // legacy pre-UDL field on an unnamed map prop → static light
      { _id: 'legacy', left: 210, top: 210, width: 70, height: 70, layer: 'map', light_radius: 25 },
    ],
  };
  const plan = planRoll20Page(ref, page as never, new Set());
  const justen = plan.tokens.find(t => t.name === 'Justen')!;
  assert.equal(justen.lightRadius, 10);
  assert.equal(plan.tokens.find(t => t.name === 'Guard')!.lightRadius, 0);
  assert.equal(plan.tokens.find(t => t.name === 'Ambusher')!.lightRadius, 0);
  assert.equal(plan.lights.length, 1); // only the unnamed prop is static
  assert.equal(plan.lights[0].radius, 5);
  assert.ok(plan.warnings.some(w => /carrying light|fixed light/.test(w)));
});

test('token gmnotes decode their URI encoding (real exports ship %3Cp%3E…)', () => {
  const ref = { folder: 'pages/007 - Notes', ordinal: '007', name: 'Notes', pageJson: null as never };
  const page = {
    name: 'Notes', width: 10, height: 10,
    graphics: [
      { _id: 'n1', left: 105, top: 105, width: 70, height: 70, layer: 'objects', name: 'Sludge Pit', gmnotes: '%3Cp%3EEncounter%20Level%201%3C%2Fp%3E' },
    ],
  };
  const plan = planRoll20Page(ref, page as never, new Set());
  assert.equal(plan.tokens[0].gmNotes, 'Encounter Level 1');
});

test('non-square grid pages warn about alignment', () => {
  const ref = { folder: 'pages/006 - Hex', ordinal: '006', name: 'Hex', pageJson: null as never };
  const plan = planRoll20Page(ref, { name: 'Hex', width: 10, height: 10, grid_type: 'hex' } as never, new Set());
  assert.ok(plan.warnings.some(w => /hex grid/.test(w)));
});

test('handout listing captures folder images', async () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  const files = [
    { name: 'campaign.json', data: enc.encode('{}'), deflate: true },
    { name: 'journal/000 - Art/000 - Keep Illustration/handout.json', data: enc.encode(JSON.stringify({ name: 'Keep Illustration' })) },
    { name: 'journal/000 - Art/000 - Keep Illustration/avatar.png', data: png },
    { name: 'journal/000 - Art/000 - Keep Illustration/full-art.jpg', data: png },
  ];
  const entries = await readZipDirectory(buildZip(files));
  const handouts = listRoll20Handouts(entries);
  assert.equal(handouts.length, 1);
  assert.equal(handouts[0].images.length, 2);
});

test('handoutHtmlToText keeps paragraphs and lists readable', () => {
  assert.equal(
    handoutHtmlToText('<h2>Winterhaven</h2><p>A town.</p><li>Gate</li><li>Inn &amp; Stables</li>'),
    'Winterhaven\nA town.\n- Gate\n- Inn & Stables',
  );
});
