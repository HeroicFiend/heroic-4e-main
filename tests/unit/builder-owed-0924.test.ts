/**
 * 0.8.317 round 2, lane B1 — the builder's owed list.
 *  1. The Powers step's Take: on the chosen card, never a viewport bar over other cards (the maintainer, Android).
 *  2. Base… on a CARRIED template row (the Gear section), the row stays in the pack.
 *  3. DM-section poisons (DMG, Heroes of Shadow) on the gear list with cost and level.
 *  4. The Fey Beast Tamer's creature card on the sheet; the Discord statblock reads grant kinds.
 *  5. Shield of Turathi Defiance and Crest of Vigilance Eternal in a shield's enchant list.
 *  6. Homebrew paragon path / epic destiny prerequisites judged like homebrew feats.
 *  7. "Granted by" in the builder's preview drawer and for a same-named granting feature.
 *  8. Migration 077: the Assassin's Shade Form is the default of its Shade/Black Flame choice.
 *  9. Which feat / skill fills a Human's Bonus Feat / Bonus Skill is recorded, and the export honours it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');
const repo = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

// The SFC template as Vue's own compiler parses it (no DOM harness in this repo).
type TplNode = { type: number; tag?: string; props?: Array<{ type: number; name: string; value?: { content: string } }>; children?: TplNode[] };
function templateAst(file: string): TplNode {
  const { parse } = createRequire(import.meta.url)('vue/compiler-sfc');
  return parse(src(file), { filename: file }).descriptor.template.ast as TplNode;
}
const attr = (n: TplNode, name: string) => n.props?.find(p => p.type === 6 && p.name === name)?.value?.content;
const hasClass = (n: TplNode, c: string) => (attr(n, 'class') ?? '').split(/\s+/).includes(c);
function findAll(n: TplNode, pred: (n: TplNode) => boolean, up: TplNode[] = [], out: Array<{ node: TplNode; up: TplNode[] }> = []) {
  if (n.type === 1 && pred(n)) out.push({ node: n, up });
  for (const c of n.children ?? []) findAll(c, pred, n.type === 1 ? [...up, n] : up, out);
  return out;
}

// ── 1 ─────────────────────────────────────────────────────────────────────────────────────────────────
test('powers picker: the Take rides on the chosen card only, and no viewport-fixed bar remains', () => {
  const step = src('components/builder/steps/PowersStep.vue');
  assert.doesNotMatch(step, /class="power-floater"/, 'the floating bar is gone');
  assert.doesNotMatch(step, /\.pf-take\b/);
  // The one Take: rendered for the focused card only, keys stopped so it alone acts on them. 0.8.330
  // (OoTuxAbUf9gqH1Zct7lo): on a Change, the slot's current power reads "Keep <name>" — same button.
  assert.match(step, /<button\s+v-if="focusedPower\?\.id === power\.id"\s+type="button" class="pmc-take"\s+@click\.stop="commitFocused"\s+@keydown\.enter\.stop\s+@keydown\.space\.stop\s*>\{\{ isCurrentPick\(power\) \? `Keep \$\{power\.name\}` : `Take \$\{power\.name\}` \}\}<\/button>/);
  const css = step.slice(step.indexOf('<style scoped>'));
  assert.match(css, /\.pmc-take \{[^}]*position: sticky;[^}]*bottom: calc\(var\(--space-2\) \+ env\(safe-area-inset-bottom, 0px\)\);/);
  // The grid is not a scroll container any more — overflow:auto there trapped the sticky Take in the grid's box.
  const grid = css.slice(css.indexOf('.power-card-grid {'), css.indexOf('}', css.indexOf('.power-card-grid {')));
  assert.match(grid, /overflow: visible;/);
  assert.doesNotMatch(grid, /overflow-y: auto/);
  assert.doesNotMatch(css, /position: fixed/, 'nothing in the picker is pinned to the viewport');
});

test('powers picker: the Take is never inside a role="button" — it is the tap target\'s sibling in the card\'s grid item', () => {
  const ast = templateAst('components/builder/steps/PowersStep.vue');
  const takes = findAll(ast, n => n.tag === 'button' && hasClass(n, 'pmc-take'));
  assert.equal(takes.length, 1);
  const { node: take, up } = takes[0];
  assert.ok(!up.some(a => attr(a, 'role') === 'button'), 'no ancestor of the Take has role="button"');
  const shell = up[up.length - 1];
  assert.ok(hasClass(shell, 'pmc-shell'), 'its parent is the grid item');
  assert.equal(attr(shell, 'role'), undefined, 'the grid item itself is not a button');
  const hit = (shell.children ?? []).find(c => c.type === 1 && hasClass(c, 'pmc-hit'))!;
  assert.ok(hit, 'the tap target is a sibling of the Take');
  assert.equal(attr(hit, 'role'), 'button');
  assert.equal(attr(hit, 'tabindex'), '0');
  assert.ok(!findAll(hit, n => n === take).length, 'the Take is not inside the tap target');
  // The card keeps its own keyboard behaviour.
  const step = src('components/builder/steps/PowersStep.vue');
  assert.match(step, /class="pmc-hit"\s+role="button"\s+tabindex="0"\s+:aria-label="power\.name"\s+:aria-pressed="focusedPower\?\.id === power\.id"\s+@click="focusPower\(power\)"\s+@keydown\.enter\.prevent\.stop="focusedPower\?\.id === power\.id \? commitFocused\(\) : focusPower\(power\)"\s+@keydown\.space\.prevent="focusPower\(power\)"/);
});

test('powers picker: a choice the list stops showing is dropped (no Enter on an invisible card)', () => {
  const step = src('components/builder/steps/PowersStep.vue');
  assert.match(step, /watch\(filteredPowers, list => \{\s*const f = focusedPower\.value;\s*if \(f && !list\.some\(p => p\.id === f\.id\)\) focusedPower\.value = null;/);
});

// ── 2 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { settleCarriedBase } from '../../packages/client/src/composables/equipmentBase.ts';

test('equipment: Base… on a carried template keeps the base in the pack and every other row where it was', () => {
  const before = [
    { id: 'tpl', name: 'Flaming Weapon +1', magicItemType: 'Weapon' },            // carried template (removed)
    { id: 'sword', name: 'Longsword', equippedSlot: 'mainHand' },
    { id: 'shield', name: 'Heavy Shield', equippedSlot: 'shield' },
    { id: 'rope', name: 'Rope' },
  ];
  // What selectItem left behind for a two-handed base bought carried: the shield knocked out of the hand.
  const after = [
    { id: 'sword', name: 'Longsword', equippedSlot: 'mainHand' },
    { id: 'shield', name: 'Heavy Shield', equippedSlot: undefined },
    { id: 'rope', name: 'Rope' },
    { id: 'greatsword#1', name: 'Greatsword', equippedSlot: 'mainHand' },
  ];
  const moved = { id: 'greatsword#1', name: 'Greatsword', equippedSlot: 'mainHand', quantity: 2, augment: { id: 's' } };
  const out = settleCarriedBase(after, before, 'greatsword#1', moved);
  const by = (id: string) => out.find(e => e.id === id)!;
  assert.equal(by('shield').equippedSlot, 'shield', 'the shield is back in its slot');
  assert.equal(by('sword').equippedSlot, 'mainHand');
  assert.ok(!('equippedSlot' in by('greatsword#1')), 'the base is carried, with no undefined key written');
  assert.equal(by('greatsword#1').quantity, 2, 'row state rides along');
  assert.deepEqual(by('greatsword#1').augment, { id: 's' });
  assert.ok(!('equippedSlot' in by('rope')), 'an untouched carried row stays as it was');
});

test('equipment: the Gear section offers Base… on carried unbased templates, wired to the same flow', () => {
  const gear = src('components/builder/equipment/GearSection.vue');
  assert.match(gear, /v-if="props\.needsBase\?\.\(item\)"\s+class="buy-btn" @click="emit\('chooseBase', item\)"/);
  const step = src('components/builder/steps/EquipmentStep.vue');
  const section = step.slice(step.indexOf('<GearSection'), step.indexOf('/>', step.indexOf('<GearSection')));
  assert.match(section, /:needs-base="needsBaseItem"/);
  assert.match(section, /@choose-base="chooseBaseFor"/);
  const fn = step.slice(step.indexOf('async function applyBaseForTemplate'), step.indexOf('function addBaseTemplateUntyped'));
  assert.match(fn, /const carriedRow = !!templateRow && !templateRow\.equippedSlot;/);
  assert.match(fn, /await selectItem\(base, free, carriedRow \? 'gear' : \(p\.slot \?\? undefined\), true\);/);
  assert.match(fn, /settleCarriedBase\(store\.selectedEquipmentList, snapshot, addedId, moved\)/);
});

// ── 3 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { poisonRowExtras, POISON_COST_SQL, POISON_KIND_SQL, POISON_TWIN_SQL, POISON_TWIN_ITEM_IDS_SQL } from '../../packages/server/src/services/builder.ts';

test('poisons: the gear list reads the poison category, prices it from its printed Cost, and filters it by budget', () => {
  const svc = repo('packages/server/src/services/builder.ts');
  assert.match(svc, /e\.category IN \('item', 'weapon', 'armor', 'gear', 'superior-implement', 'poison'\)/);
  assert.match(svc, /conds\.push\(`COALESCE\(e\.gold_cost, \$\{POISON_COST_SQL\}\) <= \$\$\{idx\}`\)/);
  assert.match(svc, /\$\{POISON_COST_SQL\}\s*\) as effective_gold_cost,/);
  assert.match(POISON_KIND_SQL, /assassin poison/i);
  // The picker's Poison type maps to the category, plus the item rows a hidden twin poison is listed as (an id
  // array the primary key answers, so the type's list stays an index lookup).
  assert.match(svc, /\} else if \(mt === 'Poison'\) \{\s*[\s\S]{0,400}conds\.push\(`\(e\.category = 'poison' OR e\.magic_item_type = \$\$\{idx\} OR e\.id = ANY\(ARRAY\(\$\{POISON_TWIN_ITEM_IDS_SQL\}\)\)\)`\);/);
});

test('poisons: the price is the FIRST number of Cost (commas dropped, nine digits at most); no number = no price', () => {
  assert.match(POISON_COST_SQL, /e\.category = 'poison'/);
  // "6,250 GP" → 6250; "50-100 gp" → 50 (every digit joined read 50100); a tiered cost can no longer overflow int.
  assert.match(POISON_COST_SQL, /substring\(replace\(COALESCE\(e\.fields->>'Cost', ''\), ',', ''\) from '\[0-9\]\{1,9\}'\)::int/);
  assert.doesNotMatch(POISON_COST_SQL, /regexp_replace/, 'no digit-joining');
  assert.doesNotMatch(POISON_COST_SQL, /, 0\)/, '"", "—" and "varies" are NULL (no price listed), never 0');
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  // The item row a poison is listed as (Heroes of Shadow's "Lich Dust (paragon tier)") reads the same.
  assert.match(drawer, /item\.goldCost == null && \(item\.magicItemType === 'Poison' \|\| item\.poisonTwin\) \? 'no price listed' : formatGold\(item\.goldCost, item\.rarity\)/);
});

/** Read the item names POISON_TWIN_SQL (alias e) or POISON_TWIN_ITEM_IDS_SQL (alias p) matches for a poison name:
 *  the IN list is the name itself followed by `name || ' (… tier)'` suffixes. */
function twinNamesFromSql(sql: string, alias: 'e' | 'p', poisonName: string): string[] {
  const list = sql.slice(sql.indexOf('i.name IN (') + 'i.name IN ('.length);
  assert.ok(list.startsWith(`${alias}.name, `), `the list starts with the poison's own name: ${list.slice(0, 40)}`);
  const suffixes = [...list.matchAll(new RegExp(`${alias}\\.name \\|\\| '([^']*)'`, 'g'))].map(m => m[1]);
  return [poisonName, ...suffixes.map(s => poisonName + s)];
}

test('poisons: a poison that is also an item of the same level — same name, or the name with its tier — is listed once, as the item; exact names prefer items', () => {
  const svc = repo('packages/server/src/services/builder.ts');
  assert.match(svc, /const conds = \[categoryFilter, `\(e\.is_homebrew = false OR e\.is_homebrew IS NULL\)`, POISON_TWIN_SQL\];/);
  assert.match(POISON_TWIN_SQL, /^CASE WHEN e\.category = 'poison' THEN NOT EXISTS \(/, 'short-circuits for every other row');
  assert.match(POISON_TWIN_SQL, /i\.category = 'item' AND i\.level = e\.level AND i\.name IN \(/);
  assert.match(POISON_TWIN_SQL, /ELSE true END$/);
  // Compared as spelled, so the btree index on name answers each probe (lower() read every item of the level).
  assert.doesNotMatch(POISON_TWIN_SQL, /lower\(/);
  assert.doesNotMatch(POISON_TWIN_SQL, /LIKE/i, 'a poison name is never read as a pattern');
  // [poison, its level, item, its level, listed once as the item?] — the prod rows (Dragon 423, Heroes of Shadow, DMG).
  const rows: [string, number, string, number, boolean][] = [
    ['Umber Dust', 15, 'Umber Dust', 15, true],
    ['Bloodroot Poison', 1, 'Bloodroot Poison (heroic tier)', 1, true],
    ['Lich Dust', 15, 'Lich Dust (paragon tier)', 15, true],
    ['Dragon Bile', 25, 'Dragon Bile (epic tier)', 25, true],
    ['Insanity Mist', 15, 'Insanity Mist (paragon tier)', 15, true],
    // The DMG's own Insanity Mist (level 20) and Carrion Crawler Brain Juice (level 5) are other printings: kept.
    ['Insanity Mist', 20, 'Insanity Mist (paragon tier)', 15, false],
    ['Carrion Crawler Brain Juice', 5, 'Carrion Crawler Brain Juice (heroic tier)', 1, false],
    // A longer name that starts with the poison's is another item.
    ['Black Lotus', 15, 'Black Lotus Extract (paragon tier)', 15, false],
  ];
  for (const [poison, pl, item, il, twin] of rows) {
    for (const [sql, alias] of [[POISON_TWIN_SQL, 'e'], [POISON_TWIN_ITEM_IDS_SQL, 'p']] as const) {
      const hit = pl === il && twinNamesFromSql(sql, alias, poison).includes(item);
      assert.equal(hit, twin, `${poison} (L${pl}) vs ${item} (L${il}) in ${alias === 'e' ? 'the twin rule' : 'the twin item set'}`);
    }
  }
  // The item set mirrors the rule (same names, same level, no homebrew either side) and flags the row for the price.
  assert.match(POISON_TWIN_ITEM_IDS_SQL, /JOIN entries i ON i\.category = 'item' AND i\.level = p\.level\s+AND i\.name IN \(/);
  assert.match(POISON_TWIN_ITEM_IDS_SQL, /\(i\.is_homebrew = false OR i\.is_homebrew IS NULL\)/);
  assert.match(POISON_TWIN_ITEM_IDS_SQL, /WHERE p\.category = 'poison' AND \(p\.is_homebrew = false OR p\.is_homebrew IS NULL\)$/);
  assert.match(svc, /\$\{params\.itemSlot \? '' : `,[\s\S]{0,300}CASE WHEN e\.category = 'item' THEN e\.id IN \(\$\{POISON_TWIN_ITEM_IDS_SQL\}\) END as poison_twin`\}/);
  assert.match(svc, /if \(row\.poison_twin === true\) extras\.poisonTwin = true;/);
  // Umber Dust (Dragon 423) at limit=1: the Alchemical item, never sheepy_poison_*. The preference rides in the
  // rank prefix, so the one ORDER BY (and its unique final key — equipment-query-order.test.ts) is unchanged.
  assert.match(svc, /if \(params\.nameExact\) equipSearchRank = `\(e\.category = 'poison'\) ASC, `;/);
  assert.match(svc, /ORDER BY \$\{equipSearchRank\} e\.level/);
});

import { aliasTargets, expandDisabledSources } from '../../packages/client/src/utils/sourceAliases.ts';

// The /api/sources rows the poisons' books ride on, exactly as prod lists them (read 2026-09-24).
const POISON_SOURCES = [
  { name: 'DMG', abbreviation: null, bookType: null, isHomebrew: false },
  { name: "Dungeon Master's Guide", abbreviation: 'DMG', bookType: 'core', isHomebrew: false },
  { name: 'HoS', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Heroes of Shadow', abbreviation: 'HoS', bookType: 'supplement', isHomebrew: false },
  { name: 'Player Essentials: Heroes of Shadow', abbreviation: 'HoS', bookType: 'supplement', isHomebrew: false },
  { name: 'Dra423', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Dragon Magazine 423', abbreviation: 'Dra423', bookType: 'magazine', isHomebrew: false },
  { name: 'Dragon Magazine 4230', abbreviation: 'Dra4230', bookType: 'magazine', isHomebrew: false },
  { name: 'Dra367', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Dragon Magazine 367', abbreviation: 'Dra367', bookType: 'magazine', isHomebrew: false },
  { name: 'Dun211', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Dungeon Magazine 211', abbreviation: 'Dun211', bookType: 'magazine', isHomebrew: false },
  { name: 'Dun188', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Vor Rukoth', abbreviation: null, bookType: null, isHomebrew: false },
  { name: 'Vor Rukoth: An Ancient Ruins Adventure Site', abbreviation: 'Vor Rukoth: An Ancient Ruins Adventure Site', bookType: 'supplement', isHomebrew: false },
];

test('poisons follow their book in the Sources filter: a book switched off sends the shorthand the poison rows carry', () => {
  const t = aliasTargets(POISON_SOURCES);
  const off = (...books: string[]) => expandDisabledSources(books, t);
  assert.ok(off("Dungeon Master's Guide").includes('DMG'), 'the DMG poisons hide with the DMG');
  assert.ok(!off('Heroes of Shadow').includes('HoS'), 'HoS is two printings: one still on keeps the HoS poisons');
  assert.ok(off('Heroes of Shadow', 'Player Essentials: Heroes of Shadow').includes('HoS'));
  assert.ok(off('Dragon Magazine 423').includes('Dra423'));
  assert.ok(!off('Dragon Magazine 4230').includes('Dra423'), 'a look-alike issue number is another book');
  assert.ok(off('Dragon Magazine 367').includes('Dra367'));
  assert.ok(off('Dungeon Magazine 211').includes('Dun211'));
  assert.ok(off('Vor Rukoth: An Ancient Ruins Adventure Site').includes('Vor Rukoth'));
  assert.ok(!t.has('Dun188'), 'no Dungeon 188 book is listed: Dreamclay Powder stays under Other, switched by its own row');
  assert.ok(off('Dun188').includes('Dun188'));
  assert.deepEqual(off(), [], 'nothing off, nothing hidden');
  // The server drops a row when every token of its source_book is excluded — a poison's is one shorthand.
  // 0.8.363 (t408qZfh): every builder list builds that condition in one helper (util/sourceExclusion.ts).
  assert.match(repo('packages/server/src/util/sourceExclusion.ts'),
    /EXISTS \(SELECT 1 FROM unnest\(string_to_array\(e\.source_book, ','\)\) AS src WHERE NOT \(trim\(src\) = ANY\(\$\$\{idx\}\)\)\)/);
  assert.match(repo('packages/server/src/services/builder.ts'), /pushSourceExclusion\(conds, vals, idx, /);
});

test('poisons: a poison row is typed Poison and says what kind it is; other rows are untouched', () => {
  assert.deepEqual(poisonRowExtras({ category: 'item' }, { shortDescription: null }), {});
  const dmg = poisonRowExtras({ category: 'poison', poison_kind: 'poison' }, { shortDescription: null });
  assert.equal(dmg.magicItemType, 'Poison');
  assert.match(dmg.shortDescription, /^Poison \(consumable/);
  const hos = poisonRowExtras({ category: 'poison', poison_kind: 'assassin' }, { shortDescription: null });
  assert.match(hos.shortDescription, /^Assassin poison/);
  assert.match(hos.shortDescription, /Poison Use/);
  // A row with its own description keeps it.
  assert.equal(poisonRowExtras({ category: 'poison', poison_kind: 'poison' }, { shortDescription: 'x' }).shortDescription, undefined);
});

test('poisons: the picker offers a Poison type, prints a description-only entry as text, and a poison has no Equip', () => {
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  assert.match(drawer, /const TYPE_OPTIONS = \[[^\]]*'Wondrous', 'Poison'\];/);
  assert.match(drawer, /'ID', 'Name', 'SourceBook', 'Cost'\]\);/);
  assert.match(drawer, /replace\(\/<h1\[\^>\]\*>\[\\s\\S\]\*\?<\\\/h1>\/i, ''\)\.split\(\/<\\\/p>\|<\\\/h2>\|<br\\s\*\\\/\?>\/i\)/);
  const gear = src('components/builder/equipment/GearSection.vue');
  assert.match(gear, /if \(String\(item\.magicItemType \?\? ''\)\.toLowerCase\(\) === 'poison'\) return false;/);
});

// ── 4 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { grantTypesById, isGrantedPowerId } from '../../packages/client/src/utils/grantKinds.ts';
import { buildDiscordStatblock } from '../../packages/client/src/utils/shareCharacter.ts';

const FEY_APPLIED = [{
  effects: [
    { type: 'grant', targetId: 'ID_TIV_FEY_BEAST_COMPANION-1', targetType: 'Power' },
    { type: 'grant', targetId: 'ID_TIV_FEAT_FEY_BEAST_COMPANION-2', targetType: 'Companion' },
  ],
}];

test('grant kinds: a grant typed (Power) is a power card whatever its id; markers and power sources are not', () => {
  const types = grantTypesById(FEY_APPLIED);
  assert.equal(isGrantedPowerId('ID_TIV_FEY_BEAST_COMPANION-1', types), true, 'Trained Displacer Beast');
  assert.equal(isGrantedPowerId('ID_TIV_FEAT_FEY_BEAST_COMPANION-2', types), false, 'a level marker is no power');
  assert.equal(isGrantedPowerId('ID_FMP_POWER_1448', types), true, 'untyped ids keep the old POWER_ test');
  assert.equal(isGrantedPowerId('ID_FMP_POWER_SOURCE_6', types), false, 'power-source scaffolding never is');
  assert.equal(isGrantedPowerId('ID_FMP_CLASS_FEATURE_4191', types), false);
});

test('sheet: the Feature group reads grant kinds, so the Fey Beast Tamer creature card is listed', () => {
  const sheet = src('composables/useSheetData.ts');
  const fn = sheet.slice(sheet.indexOf('const grantedPowerItems = computed'), sheet.indexOf('// ── S11 (E1'));
  // 0.8.326: a house-rule power (a bonus entry) rides beside the grant-kind test — the test itself is unchanged.
  assert.match(fn, /\.filter\(id => (?:bonusPowerNames\.value\.has\(id\) \|\| )?isGrantedPowerId\(id, grantTypes\.value\)\)/);
  assert.doesNotMatch(fn, /id\.includes\('_POWER_'\)/);
});

test('Discord statblock: the Feature line lists a typed (Power) grant, and still skips markers and basics', () => {
  const text = buildDiscordStatblock({
    characterName: 'Grunk', raceName: 'Wilden', className: 'Skald', level: 2,
    totalAbilities: {}, selectedPowerMap: {}, selectedFeatList: [],
    grantedIds: new Set(['ID_TIV_FEY_BEAST_COMPANION-1', 'ID_TIV_FEAT_FEY_BEAST_COMPANION-2', 'ID_FMP_POWER_SOURCE_6', 'ID_INTERNAL_POWER_MBA']),
    nameMap: {
      'ID_TIV_FEY_BEAST_COMPANION-1': 'Trained Displacer Beast',
      'ID_TIV_FEAT_FEY_BEAST_COMPANION-2': 'Fey Beast Companion: Displacer Beast 2',
      'ID_FMP_POWER_SOURCE_6': 'Martial',
      'ID_INTERNAL_POWER_MBA': 'Melee Basic Attack',
    },
    context: { appliedEntries: FEY_APPLIED },
  }, null);
  assert.match(text, /\*\*Feature:\*\* Trained Displacer Beast$/m);
  assert.doesNotMatch(text, /Displacer Beast 2|Martial|Melee Basic Attack/);
  assert.doesNotMatch(src('utils/shareCharacter.ts'), /id\.includes\('_POWER_'\)/);
});

// ── 5 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { isShieldEnchantmentRow, enchantmentCompatibility } from '../../packages/client/src/utils/enchantmentCompatibility.ts';

test('shield enchantments: the two missing rows are in, bracers and body-armor templates stay out', () => {
  assert.equal(isShieldEnchantmentRow({ name: 'Shield of Turathi Defiance (paragon tier)', magicItemType: 'Armor', itemSlot: null, shieldItem: true }), true);
  assert.equal(isShieldEnchantmentRow({ name: 'Crest of Vigilance Eternal (paragon tier)', magicItemType: 'Arms Slot Item', itemSlot: 'Arms', shieldItem: true }), true);
  assert.equal(isShieldEnchantmentRow({ name: 'Crest of Vigilance Eternal (paragon tier)', magicItemType: 'Arms Slot Item', itemSlot: 'Arms' }), false, 'unflagged it stays out, as before');
  assert.equal(isShieldEnchantmentRow({ name: 'Bracers of Archery', magicItemType: 'Arms Slot Item', itemSlot: 'Arms' }), false);
  assert.equal(isShieldEnchantmentRow({ name: 'Magic Armor +1', magicItemType: 'Armor', itemSlot: null }), false);
  assert.equal(isShieldEnchantmentRow({ name: 'Bashing Shield +1', magicItemType: 'Arms Slot Item', itemSlot: 'Arms' }), true);
  // Winged Shield: an Arms Slot Item with NO item slot and Armor "Light Shields" — in by the server's flag.
  assert.equal(isShieldEnchantmentRow({ name: 'Winged Shield', magicItemType: 'Arms Slot Item', itemSlot: null, shieldItem: true }), true);
});

test('shield enchantments: Turathi Defiance goes on a light or heavy shield and not on body armor; Winged Shield only on a light one', () => {
  const turathi = { type: 'Armor', armor: 'Heavy Shields, Light Shields' };
  assert.equal(enchantmentCompatibility({ armorType: 'Shield', armorCategory: 'Light Shields' }, turathi).status, 'compatible');
  assert.equal(enchantmentCompatibility({ armorType: 'Shield', armorCategory: 'Heavy Shields' }, turathi).status, 'compatible');
  assert.equal(enchantmentCompatibility({ armorType: 'Light', armorCategory: 'Leather' }, turathi).status, 'incompatible');
  // Crest (an arms item, no Armor field) on a shield: compatible.
  assert.equal(enchantmentCompatibility({ armorType: 'Shield', armorCategory: 'Light Shields' }, { type: 'Arms Slot Item' }).status, 'compatible');
  const winged = { type: 'Arms Slot Item', armor: 'Light Shields' };
  assert.equal(enchantmentCompatibility({ armorType: 'Shield', armorCategory: 'Light Shields' }, winged).status, 'compatible');
  assert.equal(enchantmentCompatibility({ armorType: 'Shield', armorCategory: 'Heavy Shields' }, winged).status, 'incompatible');
});

test('shield enchantments: the arms query asks for shield rows, and the server flags rows by their fields', () => {
  const filters = src('composables/useEquipmentFilters.ts');
  assert.match(filters, /if \(enchantMode\.value && typeFilter\.value === 'Arms'\) params\.set\('shieldEnchantments', 'true'\);/);
  const svc = repo('packages/server/src/services/builder.ts');
  // Any row whose Armor field names shields, whatever its type (Turathi: Armor; Winged Shield: Arms Slot Item with no
  // slot) — except an item for another body slot — with `fields ? 'Armor'` first so the GIN index narrows the OR.
  assert.match(svc, /if \(params\.itemSlot && params\.shieldEnchantments\) \{[\s\S]{0,1200}conds\.push\(`\(e\.item_slot = \$\$\{idx\} OR \(e\.fields \? 'Armor' AND e\.fields->>'Armor' ILIKE '%shield%'\s+AND \(e\.magic_item_type IS NULL OR e\.magic_item_type NOT ILIKE '% slot item' OR e\.magic_item_type = 'Arms Slot Item'\)\)\)`\);/);
  assert.doesNotMatch(svc, /e\.magic_item_type = 'Armor' AND e\.fields->>'Armor' ILIKE/);
  // The flag is computed for a shield's list only — not on every browse.
  assert.match(svc, /as poison_twin`\}\$\{params\.shieldEnchantments \? `,[\s\S]{0,700}\(e\.fields->>'Armor' ILIKE '%shield%' OR e\.fields->>'Special' ~\* 'can be\[\^\.\]\*shield'\) as shield_item` : ''\}/);
  assert.match(svc, /if \(row\.shield_item === true\) extras\.shieldItem = true;/);
  assert.match(repo('packages/server/src/routes/builder.ts'), /shieldEnchantments: String\(q\.shieldEnchantments\) === 'true',/);
});

// ── 6 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { evaluatePrintedPrereqs } from '../../packages/shared/src/rules/prereqText.ts';

test('homebrew paths and destinies are judged by the homebrew-feat evaluator', () => {
  for (const f of ['components/builder/steps/ParagonStep.vue', 'components/builder/steps/EpicStep.vue']) {
    const s = src(f);
    assert.match(s, /import \{ stampHomebrewPrereqs \} from '\.\.\/\.\.\/\.\.\/composables\/useHomebrewPrereqs\.js';/, f);
    assert.match(s, /stampHomebrewPrereqs\(\s*mergeHomebrew\(data\.items \|\| data, '(paragonPaths|epicDestinies)'\) as (PathOption|DestinyOption)\[\], store, homebrewVocabulary\(\),\s*\)/, f);
  }
  // What the evaluator answers for a path's usual prerequisite lines.
  const fighter = { level: 11, classNames: ['Fighter'], raceNames: ['Human'] };
  assert.equal(evaluatePrintedPrereqs('Wizard', fighter).eligible, false, 'another class blocks');
  assert.equal(evaluatePrintedPrereqs('Fighter', fighter).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Fighter, 11th level', { ...fighter, level: 10 }).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Any martial class', fighter).eligible, true, 'an unread clause does not block');
  // The editor's own suggested wording, "Fighter class, 11th level", is read — it used to be unread, so never enforced.
  const suggested = evaluatePrintedPrereqs('Fighter class, 11th level', fighter);
  assert.equal(suggested.eligible, true);
  assert.equal(suggested.confidence, 'full');
  const wizardPath = evaluatePrintedPrereqs('Wizard class, 11th level', fighter);
  assert.equal(wizardPath.eligible, false);
  assert.deepEqual(wizardPath.reasons, ['Requires Wizard class']);
  assert.equal(evaluatePrintedPrereqs('Quillfolk Warden class', fighter, { classes: ['Quillfolk Warden'] }).eligible, false, 'a pack class by name');
  assert.equal(evaluatePrintedPrereqs('Quillfolk Warden class', { ...fighter, classNames: ['Quillfolk Warden'] }, { classes: ['Quillfolk Warden'] }).eligible, true);
});

// ── 7 ─────────────────────────────────────────────────────────────────────────────────────────────────
import { grantedByFor } from '../../packages/client/src/utils/grantedBy.ts';

const rel = (relationship: string, direction: string, internalId: string, name: string, category: string) =>
  ({ relationship, direction, entry: { id: `uuid-${internalId}`, internalId, name, category } });

test('granted by: a granting feature named like the power counts (Divine Challenge); a differently named one alone does not', () => {
  const divineChallenge = [
    rel('grants', 'to', 'ID_FMP_CLASS_FEATURE_DC', 'Divine Challenge', 'class-feature'),
    rel('grants', 'to', 'ID_FMP_CLASS_FEATURE_DCH', 'Divine Challenge (Hybrid)', 'class-feature'),
    rel('belongs_to', 'from', 'ID_FMP_CLASS_4', 'Paladin', 'class'),
  ];
  assert.equal(grantedByFor('power', divineChallenge), null, 'without the name: the old conservative miss');
  const g = grantedByFor('power', divineChallenge, 'Divine Challenge')!;
  assert.deepEqual(g.features.map(f => f.name), ['Divine Challenge']);
  assert.equal(g.owner, 'Paladin');
  assert.equal(g.noun, 'class feature');
  const eldritch = [
    rel('grants', 'to', 'ID_FMP_CLASS_FEATURE_GS', 'Greater Study', 'class-feature'),
    rel('belongs_to', 'from', 'ID_FMP_CLASS_FEATURE_EB', 'Eldritch Blast', 'class-feature'),
    rel('belongs_to', 'from', 'ID_FMP_CLASS_7', 'Warlock', 'class'),
  ];
  assert.equal(grantedByFor('power', eldritch, 'Eldritch Blast'), null, 'a pick stays a pick');
  const dirge = [
    rel('grants', 'to', 'ID_GLOOM', 'Gloom Pact Boon (Binder)', 'class-feature'),
    rel('belongs_to', 'from', 'ID_GLOOM', 'Gloom Pact Boon (Binder)', 'class-feature'),
    rel('belongs_to', 'from', 'ID_FMP_CLASS_7', 'Warlock', 'class'),
  ];
  assert.deepEqual(grantedByFor('power', dirge, 'Echoing Dirge')!.features.map(f => f.name), ['Gloom Pact Boon (Binder)']);
});

test('granted by: the builder preview drawer, the entry page and the modal all pass the power name', () => {
  const drawer = src('components/builder/EntryDetailDrawer.vue');
  assert.match(drawer, /grantedByFor\(detail\.value\?\.category, detailRelationships\.value[\s\S]{0,160}detail\.value\?\.name\)/);
  assert.match(drawer, /<p v-if="grantedBy" class="detail-granted-by">/);
  assert.match(src('pages/EntryDetailPage.vue'), /grantedByFor\(entry\.value\?\.category, relationships\.value, entry\.value\?\.name\)/);
  assert.match(src('components/common/EntryDetailModal.vue'), /grantedByFor\(entry\.value\?\.category, relationships\.value, entry\.value\?\.name\)/);
});

// ── 8 ─────────────────────────────────────────────────────────────────────────────────────────────────
test('migration 077: names Shade Form as the default of the one Shade/Black Flame select, idempotently', () => {
  const sql = repo('packages/db/migrations/077_assassin_shade_form_default.sql');
  assert.match(sql, /WHERE internal_id = 'ID_INTERNAL_GRANTS_ASSASSIN'/);
  assert.match(sql, /THEN jsonb_set\(n, '\{attrs,default\}', '"Shade Form"'\)/);
  assert.match(sql, /AND NOT \(n->'attrs' \? 'default'\)/);
  assert.match(sql, /AND NOT rules @> '\[\{"tag":"select","attrs":\{"Category":"ID_FMP_CLASS_FEATURE_1922\|ID_D401_CLASS_FEATURE_001","default":"Shade Form"\}\}\]'::jsonb;/);
  assert.match(sql, /ORDER BY ord\)/, 'node order preserved');
  assert.doesNotMatch(sql, /UPDATE entries/, 'no entries row exists for the scaffolding element');
  assert.match(sql, /^BEGIN;$/m);
  assert.match(sql, /^COMMIT;$/m);
});

test('the select default is what the builder auto-answers (InlineChoices) — the migration needs no client change', () => {
  const ic = src('components/builder/InlineChoices.vue');
  assert.match(ic, /if \(sel\?\.defaultChoice\) \{[\s\S]{0,300}o\.name === sel\.defaultChoice \|\| o\.id === sel\.defaultChoice/);
  assert.match(repo('packages/shared/src/interpreter/handlers/select.ts'), /const defaultChoice = node\.attrs\['default'\];/);
});

// ── 9 ─────────────────────────────────────────────────────────────────────────────────────────────────
import {
  bonusFeatPicks, bonusSkillPicks, defaultBonusFeat, defaultBonusSkill, featureBoundFeatNames,
  isBonusFeatSelect, isBonusSkillSelect, isBonusPickRecord, selectKeys, withBonusRecords,
} from '../../packages/client/src/utils/raceBonusPicks.ts';

test('race bonus picks: which selects are bonus selects', () => {
  const racial = (id: string) => /RACIAL_TRAIT/.test(id);
  assert.equal(isBonusFeatSelect({ selectionType: 'Feat', sourceEntryId: 'ID_FMP_RACIAL_TRAIT_29', count: 1 }, racial), true);
  assert.equal(isBonusFeatSelect({ selectionType: 'Feat', sourceEntryId: 'ID_INTERNAL_LEVEL_1', count: 1, grantedAtLevel: 1 }, racial), false, "a level's own slot");
  assert.equal(isBonusFeatSelect({ selectionType: 'Feat', sourceEntryId: 'ID_FMP_RACIAL_TRAIT_X', category: 'Ritual Casting', count: 1 }, racial), false, 'a feature-bound pick');
  assert.equal(isBonusFeatSelect({ selectionType: 'Feat', sourceEntryId: 'ID_FMP_CLASS_FEATURE_9', count: 1 }, racial), false, "a class feature's feat pick is left alone");
  assert.equal(isBonusSkillSelect({ selectionType: 'Skill Training', sourceEntryId: 'ID_FMP_RACIAL_TRAIT_34', category: '$$CLASS', count: 1 }, racial), true);
  assert.equal(isBonusSkillSelect({ selectionType: 'Skill Training', sourceEntryId: 'ID_FMP_RACIAL_TRAIT_34', category: 'ID_FMP_CLASS_821', count: 1 }, racial), true);
  assert.equal(isBonusSkillSelect({ selectionType: 'Skill Training', sourceEntryId: 'ID_FMP_CLASS_3', category: 'ID_FMP_CLASS_3', count: 3 }, racial), false, "the class's own");
  assert.deepEqual(selectKeys({ selectionType: 'Feat', sourceEntryId: 'T', count: 2 }), ['Feat:T:0', 'Feat:T:1']);
});

const F = (internalId: string, name = internalId) => ({ internalId, name });

test('race bonus picks: the record holds while the feat is taken; else defaultBonusFeat', () => {
  const keys = ['Feat:ID_FMP_RACIAL_TRAIT_29'];
  assert.deepEqual(bonusFeatPicks(keys, [F('A'), F('B')], {}), { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'A' }, 'default: the first level-1 feat');
  assert.deepEqual(bonusFeatPicks(keys, [F('A'), F('B')], { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'B' }), { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'B' });
  assert.deepEqual(bonusFeatPicks(keys, [F('A')], { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'B' }), { 'Feat:ID_FMP_RACIAL_TRAIT_29': 'A' }, 'a dropped feat re-defaults');
  assert.deepEqual(bonusFeatPicks(keys, [], {}), {});
  assert.deepEqual(bonusFeatPicks(['F:1', 'F:2'], [F('A'), F('B')], { 'F:2': 'A' }), { 'F:2': 'A', 'F:1': 'B' }, 'two keys never hold one feat');
});

test('defaultBonusFeat: the first taken feat that no other bonus select holds and no feature-bound select fills', () => {
  const feats = [F('ID_RC', 'Ritual Caster'), F('ID_T', 'Toughness'), F('ID_HP', 'Human Perseverance')];
  // A Cleric's Ritual Casting fills Ritual Caster itself (select type="Feat" Category=… default="Ritual Caster").
  const bound = featureBoundFeatNames([{ rules: [
    { tag: 'select', attrs: { type: 'Feat', number: '1', Category: 'Ritual Casting', default: 'Ritual Caster' } },
    { tag: 'select', attrs: { type: 'Feat', number: '1' } }, // an ordinary feat slot names nothing
  ] }]);
  assert.deepEqual([...bound], ['ritual caster']);
  assert.equal(defaultBonusFeat({ feats, featureBound: bound }), 'ID_T', 'never the feature-bound feat');
  assert.equal(defaultBonusFeat({ feats }), 'ID_RC', 'no feature-bound select: the first feat');
  assert.equal(defaultBonusFeat({ feats, featureBound: bound, held: new Set(['ID_T']) }), 'ID_HP');
  assert.equal(defaultBonusFeat({ feats: [F('ID_RC', 'Ritual Caster')], featureBound: bound }), 'ID_RC', 'the only feat left still counts');
  assert.equal(defaultBonusFeat({ feats: [] }), null);
});

test('defaultBonusSkill: order-free (A–Z), a class-list pick first, then the first past the class quota, else the last', () => {
  const fighterList = ['Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'];
  // Pick order never matters: the store sends pick order, the export the sheet's A–Z.
  const a = defaultBonusSkill({ picks: ['Intimidate', 'Heal', 'Athletics', 'Endurance'], classQuota: 3 });
  const b = defaultBonusSkill({ picks: ['Athletics', 'Endurance', 'Heal', 'Intimidate'], classQuota: 3 });
  assert.equal(a, 'Intimidate');
  assert.equal(b, a);
  // A pick off the class list (a feat's training) is never preferred when a class-list pick is free.
  assert.equal(defaultBonusSkill({ picks: ['Arcana', 'Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'], classSkills: fighterList, classQuota: 3 }), 'Intimidate');
  assert.equal(defaultBonusSkill({ picks: ['Arcana', 'Athletics', 'Endurance', 'Heal', 'Intimidate', 'Streetwise'], classQuota: 3 }), 'Heal', 'without the list: A–Z past the quota, Arcana counted');
  assert.equal(defaultBonusSkill({ picks: ['Arcana', 'Nature'], classSkills: fighterList, classQuota: 3 }), 'Nature', 'nothing on the list: fall back to all picks');
  assert.equal(defaultBonusSkill({ picks: ['Athletics', 'Endurance'], classSkills: fighterList, classQuota: 3 }), 'Endurance', 'short of the quota: the last');
  assert.equal(defaultBonusSkill({ picks: ['Athletics', 'Heal'], classQuota: 0, held: new Set(['Athletics']) }), 'Heal');
  assert.equal(defaultBonusSkill({ picks: [], classQuota: 3 }), null);
});

test('race bonus picks: bonusSkillPicks honours the record, else defaultBonusSkill', () => {
  const keys = ['Skill Training:ID_FMP_RACIAL_TRAIT_34'];
  const picks = ['Intimidate', 'Heal', 'Athletics', 'Endurance'];
  assert.deepEqual(bonusSkillPicks(keys, picks, {}, 3), { [keys[0]]: 'Intimidate' });
  assert.deepEqual(bonusSkillPicks(keys, picks, { [keys[0]]: 'Heal' }, 3), { [keys[0]]: 'Heal' });
  assert.deepEqual(bonusSkillPicks(keys, picks, {}, 3, ['Athletics', 'Heal', 'Endurance']), { [keys[0]]: 'Heal' }, 'class list: Intimidate is off it here');
  assert.deepEqual(bonusSkillPicks(keys, [], {}, 3), {});
});

test('race bonus picks: the store computes both defaults through these functions, with the Skills step\'s class list', () => {
  const store = src('stores/builder-v3.ts');
  assert.match(store, /feats: bonusFeatPicks\(featKeys, selectedFeatList\.value, rc, featureBound\),/);
  assert.match(store, /skills: bonusSkillPicks\(skillKeys, picks, rc, classQuota, bonusSkillClassList\.value\),/);
  assert.match(store, /const featureBound = featureBoundFeatNames\(\[/);
  const skills = src('components/builder/steps/SkillsStep.vue');
  assert.match(skills, /store\.setBonusSkillClassList\(list\);/);
  assert.match(skills, /\[\.\.\.classSkillNames\.value, \.\.\.backgroundClassSkills\.value, \.\.\.store\.universalClassSkills\]/);
  // No store import in the pure module (the export can call it).
  assert.doesNotMatch(src('utils/raceBonusPicks.ts'), /^import /m);
});

test('race bonus picks: records are bookkeeping — never an entry to evaluate or a subtree to walk', () => {
  const taken = new Set(['ID_FMP_FEAT_171']);
  assert.equal(isBonusPickRecord('Feat:ID_FMP_RACIAL_TRAIT_29', 'ID_FMP_FEAT_171', taken), true);
  assert.equal(isBonusPickRecord('Feat:ID_SOME_FEATURE', 'ID_FMP_FEAT_999', taken), false, 'a feature-bound feat pick still evaluates');
  assert.equal(isBonusPickRecord('Skill Training:ID_FMP_RACIAL_TRAIT_34', 'Heal', taken), true);
  assert.equal(isBonusPickRecord('Skill Training:X', 'ID_INTERNAL_SKILL_TRAINING_HEAL', taken), false);
  assert.equal(isBonusPickRecord('Class Feature:X', 'ID_FMP_FEAT_171', taken), false);
  assert.deepEqual(withBonusRecords({ a: '1' }, ['k'], { k: 'v' }), { a: '1', k: 'v' });
  assert.equal(withBonusRecords({ a: '1', k: 'v' }, ['k'], { k: 'v' }), null, 'nothing to write, nothing written');
  assert.deepEqual(withBonusRecords({ a: '1', k: 'v' }, ['k'], {}), { a: '1' }, 'a key with nothing to hold is dropped');
});

test('race bonus picks: the store skips records in its choice loop and its prune walk, and writes them on player changes only', () => {
  const store = src('stores/builder-v3.ts');
  assert.match(store, /\.filter\(\(\[key, val\]\) => !isBonusPickRecord\(key, val, selectedFeatIds\)\);/);
  assert.match(store, /&& !isBonusPickRecord\(key, val, takenFeatIds\)\) \{\s*queue\.push\(val\);/);
  const feats = store.slice(store.indexOf('async function setSelectedFeats'), store.indexOf('// ── Race bonus picks'));
  // 0.8.366: power picks are re-homed between the recompute and the record sync (rehomePowerPicks touches only the
  // power map); the records are still written after the recompute, on the settled state, as the last step.
  assert.match(feats, /recompute\(\);\s*rehomePowerPicks\(slotsBefore\);\s*syncRaceBonusRecords\(\);/);
  const skills = store.slice(store.indexOf('function setTrainedSkills'), store.indexOf('async function setSelectedFeats'));
  assert.match(skills, /recompute\(\);\s*syncRaceBonusRecords\(\);\s*autosave\(\);/);
  const restore = store.slice(store.indexOf('async function restoreFromPayload'));
  assert.doesNotMatch(restore.slice(0, 20000), /syncRaceBonusRecords\(\)/, 'a load never writes a record (absent = default)');
});

import { layoutElement, type BundleEntry, type LayoutInput } from '../../packages/client/src/export/dnd4eLayout.ts';

function humanFighter(choices: Record<string, string>): LayoutInput {
  const entries = new Map<string, BundleEntry>([
    ['ID_FMP_RACE_7', { internalId: 'ID_FMP_RACE_7', name: 'Human', elementType: 'Race', rules: [
      { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_29', type: 'Racial Trait' } },
      { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_34', type: 'Racial Trait' } },
    ] }],
    ['ID_FMP_RACIAL_TRAIT_29', { internalId: 'ID_FMP_RACIAL_TRAIT_29', name: 'Bonus Feat', elementType: 'Racial Trait', rules: [{ tag: 'select', attrs: { type: 'Feat', number: '1' } }] }],
    ['ID_FMP_RACIAL_TRAIT_34', { internalId: 'ID_FMP_RACIAL_TRAIT_34', name: 'Bonus Skill', elementType: 'Racial Trait', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '1', Category: '$$CLASS' } }] }],
    ['ID_FMP_CLASS_3', { internalId: 'ID_FMP_CLASS_3', name: 'Fighter', elementType: 'Class', rules: [{ tag: 'select', attrs: { type: 'Skill Training', number: '3', Category: 'ID_FMP_CLASS_3' } }] }],
  ]);
  return {
    entries, choices, nameOf: () => undefined, atWills: [],
    chosenTrainings: ['Athletics', 'Endurance', 'Heal', 'Intimidate'],
    feats: [{ name: 'Toughness', internalId: 'ID_FMP_FEAT_171' }, { name: 'Human Perseverance', internalId: 'ID_FMP_FEAT_47' }],
    extraLanguages: [], raceAbilityBonuses: [], classBuild: null, className: 'Fighter',
  };
}
const layOut = (inp: LayoutInput) => {
  const consumed = { atWills: new Set(), trainings: new Set<string>(), feats: new Set() } as unknown as Parameters<typeof layoutElement>[2];
  const cls = layoutElement('ID_FMP_CLASS_3', inp, consumed); // the class claims first, as the exporter does
  const race = layoutElement('ID_FMP_RACE_7', inp, consumed);
  const trait = (n: string) => race.children.find(c => c.name === n)!.children[0]?.name;
  return { classSkills: cls.children.map(c => c.name), bonusFeat: trait('Bonus Feat'), bonusSkill: trait('Bonus Skill') };
};

test('export: an unrecorded Human lays out exactly as before (absent = the old guess)', () => {
  const r = layOut(humanFighter({}));
  assert.deepEqual(r.classSkills, ['Athletics', 'Endurance', 'Heal']);
  assert.equal(r.bonusSkill, 'Intimidate');
  assert.equal(r.bonusFeat, 'Toughness');
});

test('export: the recorded bonus feat and skill go under their traits, and the class never takes the recorded skill', () => {
  const r = layOut(humanFighter({ 'Feat:ID_FMP_RACIAL_TRAIT_29': 'ID_FMP_FEAT_47', 'Skill Training:ID_FMP_RACIAL_TRAIT_34': 'Heal' }));
  assert.equal(r.bonusFeat, 'Human Perseverance');
  assert.equal(r.bonusSkill, 'Heal');
  assert.deepEqual(r.classSkills, ['Athletics', 'Endurance', 'Intimidate'], 'Heal is held for the race');
});

import { DOMParser } from '@xmldom/xmldom';
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';

test("import: the Character Builder's own Human save carries its Bonus Feat and Bonus Skill answers", () => {
  (globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
  const parsed = parseDnd4eFile(repo('tests/parity/files/CB_Gold_L1_Human_Fighter.dnd4e'));
  assert.equal(parsed.bonusPicks?.['Feat:ID_FMP_RACIAL_TRAIT_29'], 'ID_FMP_FEAT_47', 'Human Perseverance');
  assert.equal(parsed.bonusPicks?.['Skill Training:ID_FMP_RACIAL_TRAIT_34'], 'Heal');
  const imp = src('utils/importDnd4e.ts');
  // (After the merge with the .dnd4e lane: the ids go through the same remap as every tree choice, and a feat the
  // trait grants, or a trait with no select of that type, answers nothing. A key set above still wins.)
  assert.match(imp, /for \(const \[rawKey, rawValue\] of Object\.entries\(parsed\.bonusPicks \?\? \{\}\)\) \{[\s\S]{0,400}?if \(k in importedChoices\) continue;/);
  assert.match(imp, /if \(type === 'Feat' && nestedRoles\.grantedPairs\.has\(`\$\{traitId\}>\$\{rawValue\}`\)\) continue;/);
});
