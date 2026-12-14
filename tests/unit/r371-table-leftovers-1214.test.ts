/**
 * 0.8.371 — leftovers of 0.8.370's work at a campaign table the DM runs by hand (0.8.370 noted them and left them):
 *
 *   a. a hero who may hold two stances at once (an item's daily: the compiled `stanceSlots` effect) keeps both — a
 *      third ends the oldest; without the grant a new stance ends the old one as before;
 *   b. the stance rule reads who laid an entry: a hero's new stance never ends a stance entry ANOTHER hero laid on them,
 *      and it ends the entries its old stance gave allies even when it laid nothing on the hero itself (a relayed entry
 *      carries no stance mark: it is found by its label, its source and its note's clock words);
 *   c. useTokenEffects addCondition's own "gains <power>" line (and removeCondition's "is no longer" line) tells the
 *      players what the zone card tells them ("An area") for a creature's zone whose powers the DM has not shown;
 *   (d, an entry relayed before 0.8.370 sitting beside its new-id twin, was left: it ends with the encounter.)
 *   e. a penalty the compiler gives the card's "target" on a card whose target is its user (the attack a stance grants,
 *      an enemy the card names) is not laid on the user as a standing number.
 *
 * Every test here but the guards fails before the 0.8.371 changes. The functions are taken from VttPage.vue's (and useTokenEffects.ts's)
 * own source and run with stand-ins for the page, as the other table tests do. Cards, items and names are made up.
 *
 * Run: node --import tsx --test tests/unit/r371-table-leftovers-1214.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { toRaw } from 'vue';
import { compileOwnCard, ownSideEffects } from '../../packages/client/src/utils/powerOwnEffects.ts';
import * as ownFx from '../../packages/client/src/utils/powerOwnEffects.ts';
import { customEffectId, effectRemoveRelay, relayKeysRefused, relayLanding, type RelayPrompt } from '../../packages/client/src/utils/tableRelay.ts';
import * as zoneLabel from '../../packages/client/src/utils/zoneLabel.ts';
import * as timing from '../../packages/client/src/utils/conditionTiming.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const FX_SRC = read('packages/client/src/composables/useTokenEffects.ts');
const FX_AST = ts.createSourceFile('useTokenEffects.ts', FX_SRC, ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert(node, name);
  return node.getText(VTT_AST);
}
const has = (name: string) => VTT_AST.statements.some(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
/** A function declared anywhere in a file (useTokenEffects' functions are declared inside the composable). */
function nestedDecl(ast: ts.SourceFile, name: string): string {
  let found: ts.FunctionDeclaration | null = null;
  const walk = (n: ts.Node): void => {
    if (!found && ts.isFunctionDeclaration(n) && n.name?.text === name) { found = n; return; }
    ts.forEachChild(n, walk);
  };
  walk(ast);
  assert(found, name);
  return (found as ts.FunctionDeclaration).getText(ast);
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

const ABIL = { Strength: 16, Constitution: 14, Dexterity: 16, Intelligence: 10, Wisdom: 14, Charisma: 10 };
type Cond = { conditionId: string; label?: string; source?: string; note?: string; stanceShape?: string; bonuses?: Record<string, number>; resist?: Record<string, number> };
type Tok = { id: string; name: string; x: number; y: number; characterId?: string; ownerId?: string; isPlayerControlled?: boolean; activeConditions: Cond[] };

/** A token-backed stand-in for useTokenEffects: an entry with the same id replaces the old one (addCondition). The
 *  `custom` argument each call was given is kept, to read what the caller asked the log to say. */
function tokenEffectsOn() {
  const calls: Array<{ tokenId: string; id: string; custom?: Record<string, unknown> }> = [];
  return {
    calls,
    addCondition: async (tok: Tok, id: string, _d: unknown, source: string, bonuses?: Record<string, number>, custom?: { label?: string; note?: string }, resist?: Record<string, number>, extra?: Record<string, unknown>) => {
      calls.push({ tokenId: tok.id, id, ...(custom ? { custom: { ...custom } } : {}) });
      tok.activeConditions = [...tok.activeConditions.filter(c => c.conditionId !== id),
        { conditionId: id, source, ...(bonuses ? { bonuses } : {}), ...(resist ? { resist } : {}), ...(custom?.label ? { label: custom.label } : {}), ...(custom?.note ? { note: custom.note } : {}), ...(extra ?? {}) }];
    },
    removeCondition: async (tok: Tok, id: string) => { tok.activeConditions = tok.activeConditions.filter(c => c.conditionId !== id); },
    addOngoing: async () => {},
  };
}

/** The no-roll card path of a by-hand table (landCardOwnSide and what it calls), on a stand-in page. */
function cardTable(opts: { dm?: boolean; allyWritable?: boolean } = {}) {
  const hero: Tok = { id: 'tHero', name: 'Hero', x: 2, y: 2, characterId: 'c1', ownerId: 'p1', isPlayerControlled: true, activeConditions: [] };
  const ally: Tok = { id: 'tAlly', name: 'Ally', x: 3, y: 2, characterId: 'c2', ownerId: 'p2', isPlayerControlled: true, activeConditions: [] };
  const optional = ['endOldStance', 'missedLineAdvice', 'landItemStanceSlots'].filter(has);
  const names = ['ownCompiledReading', 'landCardOwnSide', 'landOwnLines', 'landLineOnToken', 'lineConditionDuration', 'endsWords', 'lineEffectWords', 'lineAllies', ...optional];
  const code = transpile(names.map(vttDecl).join('\n'));
  const logs: string[] = []; const toasts: string[] = []; const relayed: Array<[string, Record<string, unknown>]> = []; const removals: Array<[string, string]> = [];
  const tokenEffects = tokenEffectsOn();
  const deps: Record<string, unknown> = {
    riderBaseFields: new Map(), compileOwnCard, ownSideEffects, ...ownFx,
    normalizeBuild: () => ({ level: 5 }), playerBuild: { value: {} }, playerAbilities: { value: ABIL }, tableFeatures: { standingFlags: { value: [] } },
    placeOwnAuras: () => 0, isProving: { value: false }, toast: { warn: (m: string) => toasts.push(m), info: (m: string) => toasts.push(m), success: (m: string) => toasts.push(m) },
    store: { tokens: [hero, ally], tokensOnActiveFloor: () => [hero, ally], effects: [], removeZone: () => {}, pushUndo: () => {} },
    tokenEffects, customEffectId, toRaw, ownLineEffects: new WeakMap(), landedOwnLines: new WeakSet(), attackSkips: { value: new Set() },
    logDoorEvent: async (m: string) => { logs.push(m); }, isDm: { value: !!opts.dm },
    tokenSync: { mayWrite: (_: string, id: string) => id === 'tHero' || (!!opts.allyWritable && id === 'tAlly') },
    relayEffectTo: async (t: Tok, e: Record<string, unknown>) => { relayed.push([t.id, e]); return 'sent'; },
    relayEffectRemoval: async (t: Tok, _me: Tok, id: string) => { removals.push([t.id, id]); },
    effectsTokens: { value: [] as Tok[] }, isPartyToken: (t: Tok) => !!t.isPlayerControlled || !!t.characterId,
    laidByKey: new Map(), engine: null, tokenViewAsDm: { value: false }, zonesAnchoredTo: () => [], mapRuntime: { persist: () => {} },
  };
  const fns = new Function(...Object.keys(deps), `${code}; return { landCardOwnSide, landOwnLines };`)(...Object.values(deps)) as {
    landCardOwnSide: (p: unknown, f: Record<string, string>, a: Tok | null, picked: Tok[] | null) => string;
    landOwnLines: (res: unknown, a: Tok | null, direct?: unknown) => { received: number; missed: string[] };
  };
  return { hero, ally, logs, toasts, relayed, removals, deps, tokenEffects, ...fns };
}

const power = (name: string, effectLine: string, over: Record<string, unknown> = {}) => ({
  id: `pw-${name.toLowerCase().replace(/\W+/g, '-')}`, name, usage: 'daily', usageRaw: 'Daily', actionType: 'Minor Action', attackType: 'Personal',
  keywords: ['Martial', 'Stance'], className: 'Fighter', level: 5, target: null, attackLine: null, hitLine: null, missLine: null, effectLine, ...over,
});
const STANCE_A = power('Test Iron Stance', 'You assume the test iron stance. Until the stance ends, you gain a +2 power bonus to AC.');
const STANCE_B = power('Test Gale Stance', 'You assume the test gale stance. Until the stance ends, you gain a +1 power bonus to attack rolls.');
const STANCE_C = power('Test Ember Stance', 'You assume the test ember stance. Until the stance ends, you gain a +2 power bonus to damage rolls.');
const BANNER = power('Test Banner Stance', 'You assume the test banner stance. Until the stance ends, you and each ally within 5 squares of you gain a +1 power bonus to all defenses.');
const labels = (t: Tok) => t.activeConditions.map(c => c.label).sort();

// ── a. two stances at once ────────────────────────────────────────────────────────────────────────────────────────────
// The compendium's only rows that let a creature hold two stances are one item's six levels (its daily power; the data
// row names Adventurer's Vault 2): the engine reads its sentence into `stanceSlots` (shared combat/weaponItemLines.ts) and
// keeps two stances while the item is held (engine/stanceSlots.ts). Here the compiled effect is given, never the sentence.
const ITEM = 'Test Blade +1';
const SLOTS_DEF = { name: `${ITEM} — Power`, effect: [{ kind: 'stanceSlots', slots: 2, item: ITEM }], hit: [], miss: [] };
type Grant = { conditionId: string; label: string; note?: string; slots: number };
const grantOf = (): Grant | null => {
  const f = (ownFx as unknown as { stanceSlotsGrant?: (def: unknown) => Grant | null }).stanceSlotsGrant;
  return typeof f === 'function' ? f(SLOTS_DEF) : null;
};

test('item a: the compiled two-stance grant becomes one entry for the hero (stanceSlotsGrant); other cards give none', () => {
  const f = (ownFx as unknown as { stanceSlotsGrant?: (def: unknown) => Grant | null }).stanceSlotsGrant;
  assert.equal(typeof f, 'function', 'utils/powerOwnEffects exports stanceSlotsGrant');
  const g = f!(SLOTS_DEF)!;
  assert.equal(g.slots, 2);
  assert.match(g.conditionId, /^custom:[a-z0-9-]{1,60}$/);
  assert.match(g.label, /Test Blade \+1/);
  assert.equal(f!(compileOwnCard(STANCE_A, { level: 5, abilities: ABIL })), null);
  assert.equal(f!(null), null);
});

test('item a: with the grant on the hero a second stance keeps the first; a third ends the oldest; the item\'s use lays the grant', async () => {
  const t = cardTable();
  // The grant as the item's use lays it (stanceSlotsGrant), else the id the fix is to use: the test fails on the rule, not here.
  const g = grantOf() ?? { conditionId: customEffectId(`stance slots 2 ${ITEM}`), label: `${ITEM}: two stances at once`, slots: 2 };
  t.hero.activeConditions = [{ conditionId: g.conditionId, label: g.label, source: 'Hero' }];
  t.landCardOwnSide(STANCE_A, {}, t.hero, null);
  await flush();
  t.landCardOwnSide(STANCE_B, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), [g.label, 'Test Gale Stance', 'Test Iron Stance'].sort(), 'two stances held at once');
  t.landCardOwnSide(STANCE_C, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), [g.label, 'Test Ember Stance', 'Test Gale Stance'].sort(), 'the third ends the oldest');
  // the same stance again replaces only itself
  t.landCardOwnSide(STANCE_B, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), [g.label, 'Test Ember Stance', 'Test Gale Stance'].sort());
  // The item's daily, used from the hero's item cards, lays the grant (onUsePower's item branch).
  assert.ok(has('landItemStanceSlots'), 'VttPage has landItemStanceSlots');
  const itemBranch = VTT.slice(VTT.indexOf('if (power.itemRowId) {'), VTT.indexOf('if (power.itemRowId) {') + 1500);
  assert.match(itemBranch, /landItemStanceSlots\(/);
});

test('item a: without the grant a new stance still ends the old one (the common case is unchanged)', async () => {
  const t = cardTable();
  t.landCardOwnSide(STANCE_A, {}, t.hero, null);
  await flush();
  t.landCardOwnSide(STANCE_B, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Gale Stance']);
});

// ── b. whose stance an entry rides ────────────────────────────────────────────────────────────────────────────────────
test('item b: an ally assuming their own stance keeps the stance entry another hero laid on them', async () => {
  // The DM's screen lays both heroes' cards (a hero the DM runs, or a seat the DM writes): the hero's banner reaches the ally.
  const t = cardTable({ dm: true, allyWritable: true });
  t.landCardOwnSide(BANNER, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.ally), ['Test Banner Stance']);
  t.landCardOwnSide(STANCE_B, {}, t.ally, null);
  await flush();
  assert.deepEqual(labels(t.ally), ['Test Banner Stance', 'Test Gale Stance'], 'the ally\'s new stance ends only the ally\'s own stance');
  assert.deepEqual(labels(t.hero), ['Test Banner Stance'], 'the hero\'s own entry is untouched');
});

test('item b: a stance that gave only an ally ends there when its user assumes another — relayed (no mark) or laid here', async () => {
  // A player's seat: the ally's entry came through the effect relay and carries no stance mark. The hero carries nothing of it.
  const seat = cardTable();
  seat.ally.activeConditions = [
    { conditionId: 'custom:shoulder', label: 'Test Shoulder Stance', source: 'Hero', note: 'One ally, until the stance ends (+2 attack, +2 AC)' },
    { conditionId: 'custom:rally', label: 'Test Rally Cry', source: 'Hero', note: 'One ally, until the end of your next turn (+2 Will)' },
    { conditionId: 'custom:other', label: 'Test Other Stance', source: 'Someone Else', note: 'One ally, until the stance ends (+1 AC)' },
  ];
  seat.landCardOwnSide(STANCE_B, {}, seat.hero, null);
  await flush();
  assert.deepEqual(seat.removals, [['tAlly', 'custom:shoulder']], 'only this hero\'s old stance entry is asked off');
  // The DM's screen: the entry was laid there (marked) and is taken off there.
  const dm = cardTable({ dm: true, allyWritable: true });
  dm.ally.activeConditions = [{ conditionId: 'custom:shoulder', label: 'Test Shoulder Stance', source: 'Hero', note: 'One ally, until the stance ends (+2 attack, +2 AC)', stanceShape: 'stance' }];
  dm.landCardOwnSide(STANCE_B, {}, dm.hero, null);
  await flush();
  assert.deepEqual(labels(dm.ally), []);
  assert.ok(dm.logs.some(l => /Test Shoulder Stance ends/.test(l)), dm.logs.join('\n'));
});

test('item b: the removal a player\'s screen relays for a custom entry carries its name, as the rules ask of every custom id', () => {
  // Found at a headless table: the rules refuse a `custom:` id without a customLabel (1 to 80 characters), a removal too,
  // so the ally kept the old stance. The landing tab's check is unchanged by the name.
  const RULES = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(RULES, /d\.conditionId\.matches\('\^custom:\[a-z0-9-\]\{1,60\}\$'\)\s*&& relayStr\(d\.get\('customLabel', ''\), 80\)/);
  const b = effectRemoveRelay({ fromUid: 'p1', fromName: 'Hero', tokenId: 'tAlly', tokenName: 'Ally', conditionId: 'custom:shoulder', source: 'Hero', whose: 'tHero', customLabel: 'Test Shoulder Stance' });
  assert.deepEqual(relayKeysRefused(b), []);
  assert.equal(b.customLabel, 'Test Shoulder Stance');
  // With no name to hand the id's own words stand in; a named condition carries none.
  assert.equal(effectRemoveRelay({ fromUid: 'p1', fromName: 'Hero', tokenId: 'tAlly', tokenName: 'Ally', conditionId: 'custom:shoulder', source: 'Hero', whose: 'tHero' }).customLabel, 'shoulder');
  assert.equal('customLabel' in effectRemoveRelay({ fromUid: 'p1', fromName: 'Hero', tokenId: 'tAlly', tokenName: 'Ally', conditionId: 'slowed', source: 'Hero', whose: 'tHero' }), false);
  const tokens = [
    { id: 'tAlly', name: 'Ally', x: 1, y: 1, ownerId: 'p2', characterId: 'c2', activeConditions: [{ conditionId: 'custom:shoulder', label: 'Test Shoulder Stance', source: 'Hero' }] },
    { id: 'tHero', name: 'Hero', x: 2, y: 1, ownerId: 'p1', characterId: 'c1' },
  ];
  assert.deepEqual(relayLanding({ ...b, createdAt: 'now' } as unknown as RelayPrompt, tokens as never),
    { ok: true, action: { kind: 'remove-effect', tokenId: 'tAlly', conditionId: 'custom:shoulder', source: 'Hero' } });
  // The page sends the entry's own label, and writes another player's hero only through the relay.
  assert.match(VTT, /const customLabel = \(t\.activeConditions \?\? \[\]\)\.find\(c => c\.conditionId === conditionId && c\.source === me\.name\)\?\.label \?\? null;/);
  assert.match(VTT, /const mine = isDm\.value \|\| !t\.characterId;\s*if \(mine && \(isDm\.value \|\| tokenSync\.mayWrite\('update', t\.id\)\)\) void tokenEffects\.removeCondition\(t, c\.conditionId\);/);
});

// ── c. the "gains" line for a creature's zone ─────────────────────────────────────────────────────────────────────────
function addConditionOn(logs: unknown[][]) {
  const code = transpile(nestedDecl(FX_AST, 'addCondition'));
  const deps = {
    deps: { pushTokenUpdate: () => {}, log: (...a: unknown[]) => { logs.push(a); }, getTurn: () => null, tokenName: () => null },
    stampDuration: timing.stampDuration, isCustomConditionId: timing.isCustomConditionId, pcLiveForm: timing.pcLiveForm,
    conditionName: timing.conditionName, durationWords: timing.durationWords,
    pcReadOrSeed: async () => null, pcWrite: async () => {},
  };
  return new Function(...Object.keys(deps), `${code}; return addCondition;`)(...Object.values(deps)) as
    (tok: unknown, id: string, d: unknown, source: string, bonuses?: unknown, custom?: Record<string, unknown>) => Promise<void>;
}

test('item c: addCondition writes the players\' "gains" line with the name the zone card tells them', async () => {
  const logs: unknown[][] = [];
  const add = addConditionOn(logs);
  const kael = { id: 'tKael', name: 'Kael', statusEffects: [], activeConditions: [] };
  await add(kael, 'custom:choking-smog-x', { type: 'encounter' }, 'Shaman', undefined, { label: 'Choking Smog', note: 'Slowed in the smog', publicLabel: 'An area' });
  assert.equal(logs.length, 1);
  assert.match(String(logs[0][0]), /^Kael gains Choking Smog\b/, 'the DM\'s line keeps the name');
  const pub = (logs[0][1] as { publicText?: string } | undefined)?.publicText ?? '';
  assert.match(pub, /^Kael gains An area\b/, `the players' line: ${pub || '(none)'}`);
  assert.doesNotMatch(pub, /Choking Smog/);
  // no publicLabel (or the same name): one line, as before
  logs.length = 0;
  await add(kael, 'custom:shield-x', { type: 'encounter' }, 'Hero', undefined, { label: 'Test Shield', note: 'n' });
  assert.equal((logs[0][1] as { publicText?: string } | undefined)?.publicText, undefined);
  // and the page hands the players' line on to the shared log (useTokenEffects' `log` dep in VttPage)
  const dep = VTT.slice(VTT.indexOf('const tokenEffects = useTokenEffects({'), VTT.indexOf('const tokenEffects = useTokenEffects({') + 1200);
  assert.match(dep, /log: \(m, \w+\) => \{[\s\S]{0,300}publicText/);
  assert.match(dep, /publicLabelOf: \(label\) => \{[\s\S]{0,300}zoneNameShown\(z, zoneSightFor\(z, 'players'\)\)/);
});

test('item c: removeCondition\'s "is no longer" line names a kept zone power as the players are told it', async () => {
  const logs: unknown[][] = [];
  const code = transpile(nestedDecl(FX_AST, 'removeCondition'));
  const deps = {
    deps: { pushTokenUpdate: () => {}, log: (...a: unknown[]) => { logs.push(a); }, publicLabelOf: (l: string) => (l === 'Choking Smog' ? 'An area' : null) },
    conditionName: timing.conditionName, isCustomConditionId: timing.isCustomConditionId,
    pcReadOrSeed: async () => null, pcWrite: async () => {},
  };
  const remove = new Function(...Object.keys(deps), `${code}; return removeCondition;`)(...Object.values(deps)) as (tok: unknown, id: string) => Promise<void>;
  const orc = { id: 'tOrc', name: 'Orc', statusEffects: [], activeConditions: [
    { conditionId: 'custom:choking-smog-x', label: 'Choking Smog', source: 'Shaman' },
    { conditionId: 'custom:test-shield-x', label: 'Test Shield', source: 'Hero' },
  ] };
  await remove(orc, 'custom:choking-smog-x');
  assert.equal(logs[0][0], 'Orc is no longer Choking Smog.');
  assert.equal((logs[0][1] as { publicText?: string } | undefined)?.publicText, 'Orc is no longer An area.');
  await remove(orc, 'custom:test-shield-x');
  assert.equal(logs[1][0], 'Orc is no longer Test Shield.');
  assert.equal(logs[1][1], undefined, 'a name nobody keeps: one line, as before');
});

test('item c: a creature\'s zone sustained on the DM\'s screen lays its entry with the players\' name for the log', () => {
  const names = ['layZoneSustain', 'landLineOnToken', 'lineConditionDuration', 'endsWords'];
  const code = transpile(names.map(vttDecl).join('\n'));
  const shaman: Tok = { id: 'tShaman', name: 'Shaman', x: 0, y: 0, activeConditions: [] };
  const kael: Tok = { id: 'tKael', name: 'Kael', x: 3, y: 3, characterId: 'cK', activeConditions: [] };
  const run = (powersShown: boolean) => {
    const fx = tokenEffectsOn();
    const deps = {
      initiative: { encounter: { value: { combatants: [{ id: 'cS', tokenId: 'tShaman' }] } } },
      store: { tokens: [shaman, kael], tokensOnActiveFloor: () => [shaman, kael] },
      readLineEffects: (text: string) => ({ effects: [{ who: 'target', duration: 'untilEndOfNextTurn', text, counted: false }] }),
      lineEffectWords: (e: { text: string }) => e.text, logDoorEvent: async () => {},
      zoneSightFor: (_z: unknown, viewer?: string) => (viewer === 'players' && !powersShown ? { ownerShown: 'Creature A', secret: true, nameHidden: true } : { ownerShown: 'Shaman', secret: false, nameHidden: false }),
      zoneLogLine: zoneLabel.zoneLogLine, zoneNameShown: zoneLabel.zoneNameShown, zoneOwnerView: zoneLabel.zoneOwnerView,
      tokenEffects: fx, customEffectId, laidByKey: new Map(), engine: null, tokenViewAsDm: { value: false },
    };
    const fn = new Function(...Object.keys(deps), `${code}; return layZoneSustain;`)(...Object.values(deps)) as (z: unknown) => void;
    fn({ id: 'z1', label: 'Choking Smog', powerName: 'Choking Smog', cells: ['3,3'], ownerCombatantId: 'cS', ownerName: 'Shaman', ownerTokenId: 'tShaman', ownerKind: 'creature', sustainLine: 'Each creature in the zone is slowed until the end of your next turn.' });
    return fx.calls.find(c => c.tokenId === 'tKael' && c.id.startsWith('custom:'));
  };
  const hidden = run(false);
  assert.ok(hidden, 'the sustain lays its entry on the creature in the zone');
  assert.equal(hidden!.custom?.label, 'Choking Smog', 'the entry keeps its name (the DM reads it)');
  assert.equal(hidden!.custom?.publicLabel, 'An area', 'the log is told what the players may read');
  assert.equal(run(true)!.custom?.publicLabel, undefined, 'powers shown: nothing to keep');
});

// ── e. the penalty of the attack a stance grants ──────────────────────────────────────────────────────────────────────
// A made-up stance in the shape of the printed one (a Player's Handbook ranger daily, per its data row): each melee hit
// lets the user make an off-hand basic attack, and THAT attack takes -2. The compiler gives the -2 to the card's "target",
// which on a card that targets its user the table read as the user: a standing -2 to every attack while the stance lasts.
// A scan of every power in the compendium, before and after the change, found four cards of that shape, each
// laying someone else's penalty on its user: Follow-Up Blow (the granted off-hand attack's -2), Hellfire Gaze (an enemy's
// -2 to attack rolls), Thief of Fortune (a creature's -2 to saving throws) and Aura of Flawed Nature (enemies' -2 to
// defenses). Every self-penalty stance the scan found compiles the penalty for "self" and is still laid (Test Reckless
// Stance below stands for them).
const TWIN_FANG = power('Test Twin Fang Stance', 'Until the stance ends, each time you hit with a melee attack, you can make a melee basic attack with your off-hand weapon as a free action, no more than once per round. That off-hand weapon attack takes a -2 penalty to its attack roll.', { keywords: ['Martial', 'Stance', 'Weapon'], className: 'Ranger' });
const RECKLESS = power('Test Reckless Stance', 'Until the stance ends, you take a -2 penalty to all defenses, but you gain a +2 power bonus to melee attack rolls.');

test('item e: the -2 of the attack a stance grants is not laid on the user as a standing penalty', () => {
  const def = compileOwnCard(TWIN_FANG, { level: 5, abilities: ABIL });
  const mod = (def?.effect ?? []).find(e => e.kind === 'modifier') as { who?: string; modifier?: { applies?: string; value?: number } } | undefined;
  assert.equal(mod?.who, 'target', 'the compiler gives the -2 to the card\'s target (the shape this test stands for)');
  assert.equal(mod?.modifier?.value, -2);
  const own = ownSideEffects(def, { abilities: ABIL });
  const standing = own.effects.filter(e => (e.who === 'self' || e.who === 'selfAndAllies') && (e.bonuses?.attack ?? 0) < 0);
  assert.deepEqual(standing, [], JSON.stringify(own.effects));
  // a penalty the card gives its user in its own words is still laid
  const reckless = ownSideEffects(compileOwnCard(RECKLESS, { level: 5, abilities: ABIL }), { abilities: ABIL });
  assert.ok(reckless.effects.some(e => e.who === 'self' && e.bonuses?.all === -2), JSON.stringify(reckless.effects));
});

test('item e: at the table the stance lands without a -2 to the hero\'s attacks', async () => {
  const t = cardTable();
  t.landCardOwnSide(TWIN_FANG, {}, t.hero, null);
  await flush();
  assert.ok(!t.hero.activeConditions.some(c => (c.bonuses?.attack ?? 0) < 0), JSON.stringify(t.hero.activeConditions));
});
