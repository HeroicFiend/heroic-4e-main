/**
 * 0.8.370 — four leftovers of 0.8.369's work at a campaign table the DM runs by hand (the review of o7TiR8HM / ORhjG0BD
 * listed them and left them):
 *
 *   1. a new stance ends the old stance's entry on the token (the Stance keyword's rule) — an ordinary second effect
 *      still stacks;
 *   2. two entries of one card relayed to one ally both land on the receiving screen (the relay used the card's name
 *      alone as the entry's id, so the second replaced the first) — the same entry sent again still replaces;
 *   3. the "no ally was picked" toast names "Undo Used" only for a card that is used up (encounter, daily);
 *   4. the lines the DM's screen writes to the shared log about a creature's zone (sustained, a zone action, a drop in a
 *      zone) tell the players what the zone card tells them (utils/zoneLabel `zoneOwnerView`): "An area", no text.
 *
 * The functions are taken from VttPage.vue's own source and run with stand-ins for the page (as the other table tests do).
 * Cards and names are made up.
 *
 * Run: node --import tsx --test tests/unit/r370-table-leftovers-1214.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { toRaw } from 'vue';
import { compileOwnCard, ownSideEffects } from '../../packages/client/src/utils/powerOwnEffects.ts';
import * as ownFx from '../../packages/client/src/utils/powerOwnEffects.ts';
import { customEffectId, effectRelay, relayLanding } from '../../packages/client/src/utils/tableRelay.ts';
import * as zoneLabel from '../../packages/client/src/utils/zoneLabel.ts';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const VTT = read('packages/client/src/pages/VttPage.vue');
const VTT_AST = ts.createSourceFile('VttPage.ts', VTT.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1], ts.ScriptTarget.Latest, true);
const transpile = (source: string) => ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
function vttDecl(name: string): string {
  const node = VTT_AST.statements.find(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
  assert(node, name);
  return node.getText(VTT_AST);
}
const has = (name: string) => VTT_AST.statements.some(s => ts.isFunctionDeclaration(s) && s.name?.text === name);
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

const ABIL = { Strength: 16, Constitution: 14, Dexterity: 12, Intelligence: 10, Wisdom: 14, Charisma: 10 };
type Cond = { conditionId: string; label?: string; source?: string; note?: string; stanceShape?: string; bonuses?: Record<string, number> };
type Tok = { id: string; name: string; x: number; y: number; characterId?: string; ownerId?: string; isPlayerControlled?: boolean; activeConditions: Cond[] };

/** A token-backed stand-in for useTokenEffects: an entry with the same id replaces the old one (addCondition). */
function tokenEffectsOn() {
  return {
    addCondition: async (tok: Tok, id: string, _d: unknown, source: string, bonuses?: Record<string, number>, custom?: { label?: string; note?: string }, resist?: Record<string, number>, extra?: Record<string, unknown>) => {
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
  const names = ['ownCompiledReading', 'landCardOwnSide', 'landOwnLines', 'landLineOnToken', 'lineConditionDuration', 'endsWords', 'lineEffectWords', 'lineAllies',
    ...(has('endOldStance') ? ['endOldStance'] : []), ...(has('missedLineAdvice') ? ['missedLineAdvice'] : [])];
  const code = transpile(names.map(vttDecl).join('\n'));
  const logs: string[] = []; const toasts: string[] = []; const relayed: Array<[string, Record<string, unknown>]> = []; const removals: Array<[string, string]> = [];
  const tokenEffects = tokenEffectsOn();
  const deps: Record<string, unknown> = {
    riderBaseFields: new Map(), compileOwnCard, ownSideEffects, ...ownFx,
    normalizeBuild: () => ({ level: 5 }), playerBuild: { value: {} }, playerAbilities: { value: ABIL }, tableFeatures: { standingFlags: { value: [] } },
    placeOwnAuras: () => 0, isProving: { value: false }, toast: { warn: (m: string) => toasts.push(m), info: (m: string) => toasts.push(m) },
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
  return { hero, ally, logs, toasts, relayed, removals, deps, ...fns };
}

const power = (name: string, effectLine: string, over: Record<string, unknown> = {}) => ({
  id: `pw-${name.toLowerCase().replace(/\W+/g, '-')}`, name, usage: 'daily', usageRaw: 'Daily', actionType: 'Minor Action', attackType: 'Personal',
  keywords: ['Martial', 'Stance'], className: 'Fighter', level: 5, target: null, attackLine: null, hitLine: null, missLine: null, effectLine, ...over,
});
const STANCE_A = power('Test Iron Stance', 'You assume the test iron stance. Until the stance ends, you gain a +2 power bonus to AC.');
const STANCE_B = power('Test Gale Stance', 'You assume the test gale stance. Until the stance ends, you gain a +1 power bonus to attack rolls.');
const RALLY = power('Test Rally Cry', 'Until the end of your next turn, you gain a +2 power bonus to Will.', { usage: 'encounter', usageRaw: 'Encounter', keywords: ['Martial'] });
const GUARD = power('Test Guard Word', 'Until the end of your next turn, you gain a +1 power bonus to Fortitude.', { usage: 'encounter', usageRaw: 'Encounter', keywords: ['Martial'] });
const labels = (t: Tok) => t.activeConditions.map(c => c.label).sort();

// ── 1. a new stance ends the old stance's entry ───────────────────────────────────────────────────────────────────────
test('item 1: assuming a second stance ends the first stance\'s entry on the hero\'s token; an ordinary effect stays', async () => {
  const t = cardTable();
  assert.equal(t.landCardOwnSide(STANCE_A, {}, t.hero, null), 'landed');
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Iron Stance']);
  t.landCardOwnSide(RALLY, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Iron Stance', 'Test Rally Cry'], 'an ordinary effect stacks with the stance');
  t.landCardOwnSide(STANCE_B, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Gale Stance', 'Test Rally Cry'], 'the new stance ends the old one; the ordinary effect is kept');
  assert.ok(t.logs.some(l => /Test Iron Stance ends/.test(l)), t.logs.join('\n'));
  // the same stance used again replaces its own entry (one entry, not two)
  t.landCardOwnSide(STANCE_B, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Gale Stance', 'Test Rally Cry']);
  // two ordinary effects stack as before
  t.landCardOwnSide(GUARD, {}, t.hero, null);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Gale Stance', 'Test Guard Word', 'Test Rally Cry']);
});

test('item 1: the old stance\'s entries on an ally end too — on this screen when it may write them, else through the relay', async () => {
  const both = (name: string) => power(name, `You assume the ${name.toLowerCase()}. Until the stance ends, you and each ally within 5 squares of you gain a +1 power bonus to all defenses.`);
  const local = cardTable({ allyWritable: true, dm: true });
  local.landCardOwnSide(both('Test Banner Stance'), {}, local.hero, null);
  await flush();
  assert.deepEqual(labels(local.ally), ['Test Banner Stance']);
  local.landCardOwnSide(STANCE_B, {}, local.hero, null);
  await flush();
  assert.deepEqual(labels(local.ally), [], 'the DM\'s screen ends it on the ally');
  // A player's screen: the ally's entry was relayed; ending it asks the ally's screen (the sender's own effect only).
  const seat = cardTable();
  seat.ally.activeConditions = [{ conditionId: 'custom:x-banner', label: 'Test Banner Stance', source: 'Hero', note: 'You and your allies within 5 squares, until the stance ends (+1 defenses)' }];
  seat.hero.activeConditions = [{ conditionId: 'custom:h-banner', label: 'Test Banner Stance', source: 'Hero', stanceShape: 'stance' }];
  seat.landCardOwnSide(STANCE_B, {}, seat.hero, null);
  await flush();
  assert.deepEqual(seat.removals, [['tAlly', 'custom:x-banner']]);
  assert.deepEqual(labels(seat.hero), ['Test Gale Stance']);
});

test('item 1: the reader marks what rides a stance\'s clock, by shape; the rule ends only the same shape from another card', () => {
  const def = compileOwnCard(STANCE_A, { level: 5, abilities: ABIL });
  const r = ownSideEffects(def, { abilities: ABIL });
  assert.equal(r.effects[0].stance, 'stance');
  assert.equal(ownFx.stanceShapeOf(def, STANCE_A.keywords), 'stance');
  assert.equal(ownFx.stanceShapeOf(compileOwnCard(RALLY, { level: 5, abilities: ABIL }), RALLY.keywords), null);
  assert.equal(ownSideEffects(compileOwnCard(RALLY, { level: 5, abilities: ABIL }), { abilities: ABIL }).effects[0].stance, undefined);
  assert.equal(ownFx.stanceShapeOf(null, ['Martial', 'Stance']), 'stance', 'a card the compiler cannot read still has its keyword');
  const conds = [
    { conditionId: 'a', label: 'Old', stanceShape: 'stance' }, { conditionId: 'b', label: 'New', stanceShape: 'stance' },
    { conditionId: 'c', label: 'Rage', stanceShape: 'rage' }, { conditionId: 'd', label: 'Plain' },
  ];
  assert.deepEqual(ownFx.stanceEntriesToEnd(conds, 'stance', 'New').map(c => c.conditionId), ['a']);
  assert.deepEqual(ownFx.stanceEntriesToEnd(conds, 'rage', 'Other Rage').map(c => c.conditionId), ['c']);
});

test('item 1: an attack card that enters a stance ends the old one as its result lands', async () => {
  const t = cardTable();
  t.hero.activeConditions = [{ conditionId: 'custom:old', label: 'Test Iron Stance', source: 'Hero', stanceShape: 'stance' }];
  const res = { targets: [{ hit: true }] };
  const line = { who: 'self', duration: 'encounter', until: 'until the stance ends', counted: true, stance: 'stance', bonuses: { attack: 1 }, text: 'You, until the stance ends' };
  (t.deps.ownLineEffects as WeakMap<object, unknown>).set(res, { hit: [], miss: [], effect: [{ kind: 'line', line, label: 'Test Strike Stance', text: 'You, until the stance ends (+1 attack)' }], stance: { shape: 'stance', label: 'Test Strike Stance' } });
  t.landOwnLines(res, t.hero);
  await flush();
  assert.deepEqual(labels(t.hero), ['Test Strike Stance']);
  assert.equal(t.hero.activeConditions[0].stanceShape, 'stance');
});

// ── 2. two entries of one card relayed to one ally ────────────────────────────────────────────────────────────────────
test('item 2: two entries of one card for one ally go with different ids; the same entry sent again keeps its id', async () => {
  const t = cardTable();
  const e1 = { who: 'allies', pick: true, duration: 'untilEndOfNextTurn', counted: true, bonuses: { ac: 2 }, text: 'One ally, until the end of your next turn' };
  const e2 = { who: 'allies', pick: true, duration: 'encounter', counted: true, resist: { fire: 5 }, text: 'One ally, until the end of the encounter' };
  const h = (e: typeof e1 | typeof e2) => ({ kind: 'line', line: e, label: 'Test Twin Blessing', text: e.text });
  t.landOwnLines(null, t.hero, { list: [h(e1), h(e2)], picked: [t.ally] });
  await flush();
  assert.equal(t.relayed.length, 2);
  const [id1, id2] = t.relayed.map(([, e]) => e.conditionId as string);
  assert.notEqual(id1, id2, 'each entry has its own id');
  t.landOwnLines(null, t.hero, { list: [h(e1)], picked: [t.ally] });
  await flush();
  assert.equal(t.relayed[2][1].conditionId, id1, 'the same entry again: the same id (it replaces, never doubles)');

  // The receiving seat lands both, and the same one again replaces.
  const code = transpile(vttDecl('landEffectRelay'));
  const ally: Tok = { id: 'tAlly', name: 'Ally', x: 3, y: 2, characterId: 'c2', ownerId: 'p2', activeConditions: [] };
  const byId = new Map<string, Record<string, unknown>>();
  const deps = landDeps(ally, byId);
  const land = new Function(...Object.keys(deps), `${code}; return landEffectRelay;`)(...Object.values(deps)) as (p: unknown) => Promise<void>;
  const bodies = t.relayed.map(([, e]) => effectRelay({ fromUid: 'p1', fromName: 'Hero', tokenId: 'tAlly', tokenName: 'Ally', toUid: 'p2', ...(e as object) } as never));
  for (const [i, b] of bodies.entries()) { byId.set(`fx-p1-${i}`, { id: `fx-p1-${i}`, ...b }); await land({ id: `fx-p1-${i}`, ...b }); }
  // three sent (the first entry twice): two land, the repeat replaced its first landing
  assert.equal(ally.activeConditions.length, 2, JSON.stringify(ally.activeConditions));
  assert.ok(ally.activeConditions.some(c => c.bonuses?.ac === 2));
  assert.ok(ally.activeConditions.some(c => (c as { resist?: Record<string, number> }).resist?.fire === 5));
});

function landDeps(ally: Tok, byId: Map<string, Record<string, unknown>>) {
  return {
    store: { tokens: [ally], gridWidth: 20, gridHeight: 20, tokensOnActiveFloor: () => [] },
    mayLandEffect: () => true, relayLanding, currentUserId: { value: 'p2' }, isDm: { value: false },
    relayFightPlace: () => 'board', landRelayInFight: async () => {},
    tableRelaySeen: new Set<string>(), autoApprovedPrompts: new Set<string>(), campaignId: 'cT',
    // the claim hands back the prompt it read
    claimVttPrompt: async (_: string, id: string) => byId.get(id) ?? null,
    tokenEffects: tokenEffectsOn(), engine: null, tokenViewAsDm: { value: false }, logDoorEvent: async () => {}, toast: { info: () => {} }, conditionName: (i: string) => i,
  };
}

test('item 2: a feature line relays its entries with the id the sender\'s own screen lays them by', () => {
  const src = vttDecl('layFeatureLine');
  assert.match(src, /conditionId: customEffectId\(`\$\{label\} \$\{e\.text\.slice\(0, 40\)\}`\)/);
  assert.match(vttDecl('landOwnLines'), /conditionId: customEffectId\(`\$\{h\.label\} \$\{e\.text\.slice\(0, 40\)\}`\)/);
  assert.match(vttDecl('landLineOnToken'), /const id = customEffectId\(`\$\{h\.label\} \$\{e\.text\.slice\(0, 40\)\}`\);/);
});

test('item 2: a long name keeps two entries apart (the id is cut at 60 characters and ends in a hash of the whole)', () => {
  const name = 'Test Exceedingly Long Blessing of the Many Winds';
  const a = customEffectId(`${name} One ally, until the end of your next turn`);
  const b = customEffectId(`${name} One ally, until the end of the encounter`);
  assert.notEqual(a, b);
  for (const id of [a, b]) assert.match(id, /^custom:[a-z0-9-]{1,60}$/);
  assert.equal(customEffectId(`${name} One ally, until the end of your next turn`), a, 'stable');
  assert.equal(customEffectId('Rune of Mending (Rune of Protection)'), 'custom:rune-of-mending-rune-of-protection', 'a short name is unchanged');
});

// ── 3. the missed line's toast ────────────────────────────────────────────────────────────────────────────────────────
test('item 3: an at-will card\'s missed line does not talk about "used"; an encounter or daily card\'s says Undo Used', async () => {
  const oneAlly = (usage: string, usageRaw: string) => power(`Test ${usageRaw} Shield Word`, 'The target gains a +2 power bonus to AC until the end of your next turn.',
    { usage, usageRaw, attackType: 'Ranged', target: 'One ally', keywords: ['Arcane'] });
  for (const [usage, raw, undo] of [['at-will', 'At-Will', false], ['encounter', 'Encounter', true], ['daily', 'Daily', true]] as const) {
    const t = cardTable();
    assert.equal(t.landCardOwnSide(oneAlly(usage, raw), {}, t.hero, null), 'missed');
    const warn = t.toasts.find(m => /not laid: no ally was picked/.test(m)) ?? '';
    assert.ok(warn, t.toasts.join('\n'));
    if (undo) assert.match(warn, /Press Undo Used on the card, target the ally, and use it again/);
    else {
      assert.doesNotMatch(warn, /\bused\b/i, warn);
      assert.match(warn, /Target the ally and use it again/);
    }
  }
});

// ── 4. the log's lines for a creature's zone ──────────────────────────────────────────────────────────────────────────
test('item 4: zoneLogLine — the DM\'s line names the zone; the players\' line follows zoneOwnerView', () => {
  const { zoneLogLine, zoneOwnerView } = zoneLabel as unknown as {
    zoneLogLine: (z: object, self: object, players: object, line: (s: { name: string; text: (s?: string | null) => string }) => string) => { message: string; publicText?: string };
    zoneOwnerView: typeof zoneLabel.zoneOwnerView;
  };
  assert.equal(typeof zoneLogLine, 'function');
  const z = { label: 'Choking Smog', powerName: 'Choking Smog', ownerTokenId: 'tShaman', ownerKind: 'creature' as const, ownerName: 'Shaman' };
  const sight = (over: object) => ({ isDm: false, ownerTok: { name: 'Shaman' }, unseen: false, shownName: 'Creature A', powersShown: false, ...over });
  const dm = (zz: typeof z) => zoneOwnerView(zz, sight({ isDm: true }));
  const build = ({ name, text }: { name: string; text: (s?: string | null) => string }) => `◈ ${name} sustained${text('Each creature in it is slowed.') ? ` — ${text('Each creature in it is slowed.')}` : ''}`;
  const hidden = zoneLogLine(z, dm(z), zoneOwnerView(z, sight({})), build);
  assert.equal(hidden.message, '◈ Choking Smog sustained — Each creature in it is slowed.');
  assert.equal(hidden.publicText, '◈ An area sustained');
  const unseen = zoneLogLine(z, dm(z), zoneOwnerView(z, sight({ unseen: true, powersShown: true })), build);
  assert.equal(unseen.publicText, '◈ An area sustained', 'an unseen maker: the same');
  const shown = zoneLogLine(z, dm(z), zoneOwnerView(z, sight({ powersShown: true })), build);
  assert.equal(shown.publicText, undefined, 'powers shown: the players read the same line');
  const heroZ = { ...z, ownerKind: 'hero' as never };
  const hero = zoneLogLine(heroZ, dm(heroZ), zoneOwnerView(heroZ, sight({})), build);
  assert.equal(hero.publicText, undefined, 'a hero\'s zone is public');
  // A player's screen writes its own view (it has no DM's line to keep): never the name kept from it.
  const seat = zoneLogLine(z, zoneOwnerView(z, sight({})), zoneOwnerView(z, sight({})), build);
  assert.deepEqual(seat, { message: '◈ An area sustained' });
});

test('item 4: a creature\'s zone sustained on the DM\'s screen — the players\' line says "An area" and not the power\'s text', () => {
  const code = transpile(vttDecl('layZoneSustain'));
  const logs: Array<[string, unknown]> = [];
  const shaman = { id: 'tShaman', name: 'Shaman', x: 0, y: 0, activeConditions: [] };
  const kael = { id: 'tKael', name: 'Kael', x: 3, y: 3, activeConditions: [] };
  const deps = {
    initiative: { encounter: { value: { combatants: [{ id: 'cS', tokenId: 'tShaman' }] } } },
    store: { tokens: [shaman, kael] },
    readLineEffects: (text: string) => ({ effects: [{ who: 'target', duration: 'untilEndOfNextTurn', conditions: ['slowed'], text, counted: true }] }),
    lineEffectWords: (e: { text: string }) => e.text, landLineOnToken: () => {},
    logDoorEvent: async (m: string, _a?: string, _t?: string, o?: unknown) => { logs.push([m, o]); },
    zoneSightFor: (_z: unknown, viewer?: string) => (viewer === 'players' ? { ownerShown: 'Creature A', secret: true, nameHidden: true } : { ownerShown: 'Shaman', secret: false, nameHidden: false }),
    zoneLogLine: (zoneLabel as unknown as { zoneLogLine: unknown }).zoneLogLine,
    // 0.8.371: the zone's name as the players are told it rides each entry's own log line.
    zoneNameShown: zoneLabel.zoneNameShown,
  };
  const fn = new Function(...Object.keys(deps), `${code}; return layZoneSustain;`)(...Object.values(deps));
  fn({ id: 'z1', label: 'Choking Smog', powerName: 'Choking Smog', cells: ['3,3'], ownerCombatantId: 'cS', ownerName: 'Shaman', ownerTokenId: 'tShaman', ownerKind: 'creature', sustainLine: 'Each creature in the zone is slowed until the end of your next turn.' });
  assert.equal(logs.length, 1);
  assert.match(logs[0][0], /◈ Choking Smog sustained: Kael — Each creature in the zone is slowed/);
  const pub = (logs[0][1] as { publicText?: string } | undefined)?.publicText ?? '';
  assert.equal(pub, '◈ An area sustained: Kael');
});

test('item 4: the zone action and the drop in a zone write the players\' line through the same rule', () => {
  const act = vttDecl('useZoneAct1206');
  assert.match(act, /zoneLogLine\(placed, zoneSightFor\(placed\), zoneSightFor\(placed, 'players'\),/);
  assert.doesNotMatch(act, /void logDoorEvent\(`\$\{who\} uses \$\{f\.name\}/, 'no zone action line is written without its players\' version');
  assert.match(VTT, /const drop = zoneLogLine\(placed, zoneSightFor\(placed\), zoneSightFor\(placed, 'players'\),/);
  // the zone's damage roll goes to the shared dice log with the name as the players are told it
  assert.match(VTT, /label: `Zone damage — \$\{p\.rollLabel \?\? p\.label\}`/);
  // one rule: zoneSightFor's players' view is zoneOwnerView with no DM's eyes
  const sight = vttDecl('zoneSightFor');
  assert.match(sight, /return zoneOwnerView\(z, \{/);
  assert.match(sight, /viewer: 'this' \| 'players' = 'this'/);
});
