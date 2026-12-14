/**
 * Lane P-PRINT (0.8.348, everything release): the sheet / print / stat block items that are plain functions.
 *
 *  1. The inventory's Sections toggle and sort are saved per browser (heroic4e_inventory_view) and read back
 *     defensively; the print sheet reads the same key.
 *  5. Mark of the Vigilante (0.8.330): the offered mark's banner names the enemy hit, never the card's own
 *     target (you); the by-hand floor never offers the marker as the creature to mark; the stance card's bar hint says
 *     what it does to others is asked when it happens.
 *  7. The MM3 grid's parenthetical is the ability modifier plus one-half level, as the book (and the companion
 *     MonsterStatBlocks on the same page) print it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { INVENTORY_PREFS_KEY, readInventoryPrefs, writeInventoryPrefs } from '../../packages/client/src/utils/inventory.ts';
import { abilityCheckStr, abilityGrid, statBlockText, type CharacterStatBlockData } from '../../packages/client/src/utils/mm3Block.ts';
import { markOfferBanner, MARK_OFFER_DECLINE } from '../../packages/client/src/components/proving/triggerText.ts';
import { powerButtonLabel } from '../../packages/client/src/components/proving/engineUi.ts';
import { usePlayableNotes } from '../../packages/client/src/composables/usePlayableNotes.ts';

// ── 1. Inventory view prefs ──────────────────────────────────────────────────────────────────────────────────────

function memoryStore(seed: Record<string, string> = {}) {
  const m = new Map(Object.entries(seed));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

test('inventory prefs: nothing saved reads sectioned, your order', () => {
  assert.deepEqual(readInventoryPrefs(memoryStore()), { grouped: true, sort: 'yours' });
  assert.deepEqual(readInventoryPrefs(null), { grouped: true, sort: 'yours' }, 'no storage at all (private mode, SSR)');
});

test('inventory prefs: Sections off and a sort round-trip through the saved key', () => {
  const s = memoryStore();
  writeInventoryPrefs({ grouped: false, sort: 'weight' }, s);
  assert.equal(s.m.get(INVENTORY_PREFS_KEY), JSON.stringify({ grouped: false, sort: 'weight' }));
  assert.deepEqual(readInventoryPrefs(s), { grouped: false, sort: 'weight' });
});

test('inventory prefs: a malformed or foreign value falls back field by field', () => {
  assert.deepEqual(readInventoryPrefs(memoryStore({ [INVENTORY_PREFS_KEY]: '{not json' })), { grouped: true, sort: 'yours' });
  assert.deepEqual(readInventoryPrefs(memoryStore({ [INVENTORY_PREFS_KEY]: JSON.stringify({ grouped: 'no', sort: 'colour' }) })), { grouped: true, sort: 'yours' });
  assert.deepEqual(readInventoryPrefs(memoryStore({ [INVENTORY_PREFS_KEY]: JSON.stringify({ grouped: false }) })), { grouped: false, sort: 'yours' });
  const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.deepEqual(readInventoryPrefs(throwing), { grouped: true, sort: 'yours' });
  assert.doesNotThrow(() => writeInventoryPrefs({ grouped: false, sort: 'name' }, throwing));
});

test('inventory prefs: the panel saves them and the print sheet prints with them (source anchors)', () => {
  const panel = readFileSync(new URL('../../packages/client/src/components/sheet/InventoryPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /const savedPrefs = readInventoryPrefs\(\);/);
  assert.match(panel, /watch\(\[grouped, sort\], \(\[g, s\]\) => writeInventoryPrefs\(\{ grouped: g, sort: s \}\)\);/);
  const print = readFileSync(new URL('../../packages/client/src/pages/SheetPrintPage.vue', import.meta.url), 'utf8');
  assert.match(print, /buildInventory\(rows, store\.inventoryLayout, \{ sort: invPrefs\.sort, grouped: invPrefs\.grouped, coinPounds \}\)/);
  assert.match(print, /<div v-if="invPrefs\.grouped" class="ps-inv-head">/, 'one list prints no "Everything" heading');
});

// ── 7. The MM3 grid's parenthetical ──────────────────────────────────────────────────────────────────────────────

test('MM3 parenthetical: modifier plus one-half level (the Ogre Savage prints Str 21 (+9) at level 8)', () => {
  assert.equal(abilityCheckStr(21, 8), '+9');
  assert.equal(abilityCheckStr(4, 8), '+1');
  assert.equal(abilityCheckStr(25, 25), '+19');
  assert.equal(abilityCheckStr(8, 1), '-1');
  assert.equal(abilityCheckStr(10, null), '+0');
});

test('MM3 block: a level-25 fighter prints Str 25 (+19), on the page and in the copied text', () => {
  const data = {
    name: 'Matrix', level: 25, tier: 'epic', race: 'Dwarf', className: 'Fighter', size: 'Medium', languages: [],
    hp: 184, bloodied: 92, surges: 16, surgeValue: 46, ac: 33, fort: 31, ref: 26, will: 24, speed: 5, initiativeStr: '+14',
    passivePerception: 24, passiveInsight: 24, resistances: [],
    abilities: [{ name: 'Strength', total: 25, modStr: '+7' }, { name: 'Constitution', total: 25, modStr: '+7' }, { name: 'Dexterity', total: 14, modStr: '+2' }, { name: 'Intelligence', total: 12, modStr: '+1' }, { name: 'Wisdom', total: 14, modStr: '+2' }, { name: 'Charisma', total: 10, modStr: '+0' }],
    skills: [], traits: [], feats: [], equipment: [], powers: [],
  } as unknown as CharacterStatBlockData;
  assert.deepEqual(abilityGrid(data).map(a => `${a.name.slice(0, 3)} ${a.total} (${a.checkStr})`),
    ['Str 25 (+19)', 'Dex 14 (+14)', 'Wis 14 (+14)', 'Con 25 (+19)', 'Int 12 (+13)', 'Cha 10 (+12)']);
  const text = statBlockText(data);
  assert.ok(text.includes('Str 25 (+19)   Dex 14 (+14)   Wis 14 (+14)\nCon 25 (+19)   Int 12 (+13)   Cha 10 (+12)'), text);
  const block = readFileSync(new URL('../../packages/client/src/components/sheet/CharacterStatBlock.vue', import.meta.url), 'utf8');
  assert.match(block, /\{\{ a\.total \}\} \(\{\{ a\.checkStr \}\}\)/);
});

test('Monster Builder copy-as-text prints the parenthetical the block above it prints', () => {
  const review = readFileSync(new URL('../../packages/client/src/components/monster/MonsterReviewStep.vue', import.meta.url), 'utf8');
  assert.match(review, /statblockAbilityMod\(m\.abilities\[k\], m\.level \?\? 0\)/);
  assert.equal(/`Str \$\{m\.abilities\.str\}, Con/.test(review), false, 'the bare-score line is gone');
});

// ── 5. Mark of the Vigilante ─────────────────────────────────────────────────────────────────────────────────────

const markWindow = {
  trigger: 'hit' as const, declineLabel: MARK_OFFER_DECLINE, otherId: 'ruffian',
  options: [{ powerId: 'markOfTheVigilante', label: 'Mark of the Vigilante', actionCost: 'none' as const }],
};
const names: Record<string, string> = { ruffian: 'Ruffian', sara: 'Merry Sara' };

test('the offered mark asks about the enemy hit, with a button that names it', () => {
  const b = markOfferBanner(markWindow, 'Merry Sara', id => names[id] ?? id)!;
  assert.equal(b.title, 'Merry Sara: mark Ruffian?');
  assert.match(b.sub, /^You hit Ruffian\. Mark of the Vigilante lets you mark the enemy you hit until the end of your next turn/);
  assert.match(b.sub, /The mark goes on Ruffian, never on you\.$/);
  assert.deepEqual(b.options.map(o => [o.key, o.label]), [['markOfTheVigilante', 'Mark Ruffian'], ['decline', 'Do not mark']]);
});

test('every other window keeps its own banner', () => {
  const nameOf = (id: string) => id;
  assert.equal(markOfferBanner({ ...markWindow, declineLabel: 'Save it for later' }, null, nameOf), null);
  assert.equal(markOfferBanner({ ...markWindow, otherId: undefined }, null, nameOf), null);
  assert.equal(markOfferBanner({ ...markWindow, options: [...markWindow.options, ...markWindow.options] }, null, nameOf), null);
});

test('VttPage asks markOfferBanner only for the offered mark (inside the reaction arm, guarded)', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /if \(d\.declineLabel === 'Do not mark'\) \{ const mb = markOfferBanner\(d, me\?\.name \?\? null, nameOf\); if \(mb\) return \{ \.\.\.base, \.\.\.mb \}; \}/);
});

test('by hand, a mark is never offered to the marker — a Personal card\'s only target is you', () => {
  const notes = usePlayableNotes({ onEvents: (() => () => {}) as never, mine: () => new Set(['sara']) });
  const view = {
    combatants: [
      { id: 'sara', name: 'Merry Sara', side: 'party', kind: 'pc', wound: 'healthy' },
      { id: 'glint', name: 'Glint', side: 'party', kind: 'pc', wound: 'healthy' },
      { id: 'ruffian', name: 'Ruffian', side: 'enemy', kind: 'monster', wound: 'healthy' },
    ],
  };
  // The stance card's use: its target list is the hero herself.
  const note = { id: 'n1', useKey: 'u1', actorId: 'sara', actorName: 'Merry Sara', powerName: 'Mark of the Vigilante', targetIds: ['sara'], text: '', offers: [] } as never;
  const mark = { key: 'm', label: 'Mark', to: 'targets', effect: { kind: 'mark', duration: 'eont', who: 'target' } } as never;
  const list = notes.recipients(note, mark, view as never);
  assert.deepEqual(list.map(r => `${r.id}${r.suggested ? '*' : ''}`), ['ruffian*', 'glint'], 'the enemy first, you not at all');
  // Anything else still lists you, named as you.
  const prone = { key: 'p', label: 'Prone', to: 'targets', effect: { kind: 'knockProne' } } as never;
  const all = notes.recipients(note, prone, view as never);
  assert.deepEqual(all.map(r => r.name), ['Merry Sara (you)', 'Glint', 'Ruffian']);
  notes.stop();
});

test("a stance's Use button says what it does to others is asked when it happens", () => {
  const vp = { id: 'mv', name: 'Mark of the Vigilante', usage: { kind: 'encounter' }, expended: false, action: 'minor', kind: 'utility', usable: true, area: { kind: 'personal' }, keywords: ['Fear', 'Stance'] } as never;
  const b = powerButtonLabel(vp);
  assert.equal(b.label, 'Use');
  assert.match(b.hint, /^Targets you: you take the stance now\. What it does to others — marking the enemy you hit, say — is asked when it happens\.$/);
  const plain = powerButtonLabel({ ...(vp as object), keywords: ['Arcane'] } as never);
  assert.equal(plain.hint, 'No targets to pick — this fires at once.');
});

// ── 3 / 8. Safari print: float columns and block rows (source anchors; the layout itself is checked in headless WebKit
//    by scripts/qa-tmp/print-probe-1103.mjs — Playwright cannot print from WebKit, so pagination is not observed) ──

const src = (rel: string) => readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

test('the custom sheet splits its blocks into two column boxes and floats them where columns cannot carry', () => {
  const s = src('pages/SheetCustomPrintPage.vue');
  assert.match(s, /const k = splitIndex\(all\.map\(u => blockLines\(u, per\)\)\);/);
  assert.match(s, /'cps--split': settings\.columns === 2 && explicitPrint/);
  assert.match(s, /\.cps--split \.cps-colbox \{ float: left; width: 50%; box-sizing: border-box; \}/);
  assert.match(s, /onMounted\(\(\) => \{ explicitPrint\.value = needsExplicitPrintColumns\(\); \}\);/);
});

test('the full print sheet prints its halves as floats where the grid cannot carry', () => {
  const s = src('pages/SheetPrintPage.vue');
  assert.match(s, /:class="\{ 'ps--split': explicitPrint \}"/);
  // 0.8.351 (P-PRINT2): the halves are floats on paper in every engine (Firefox sliced a row inside the grid too);
  // the two-across lists stay WebKit-only.
  assert.match(s, /\n  \.ps-left \{ float: left; width: 280px; \}/);
  assert.match(s, /\.ps--split \.ps-feat-list, \.ps--split \.ps-equip-list \{ columns: auto; display: grid;/);
});

test('the Studio deck prints rows as plain blocks, outside any flex box', () => {
  const s = src('pages/PowerCardStudioPage.vue');
  assert.match(s, /\.studio \{ display: block !important; height: auto !important; \}/);
  assert.match(s, /\.print-sheet--uniform \.print-row \{\s*display: flow-root;/);
  assert.match(s, /\.print-sheet--uniform \.print-row > \.print-card-slot \{ float: left; \}/);
});

test('a short MM3 band (three lines or fewer, not cut) keeps to one page', () => {
  const s = src('components/sheet/CharacterStatBlock.vue');
  assert.match(s, /'mm3-section--whole': part\.head && !part\.cut && part\.end - part\.start <= 3/);
  assert.match(s, /\.mm3-section--whole \{ break-inside: avoid; \}/);
});
