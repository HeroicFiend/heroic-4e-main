/**
 * 0.8.363 lane C — conditions at the campaign table (JzXmCCTn / 6xzbnASO / EozU0So1 / oQKmwddx,
 * 9TNglUao). The duration model, the one wording, the turn boundaries, the custom effect, the picker's groups,
 * the badge, and the wiring that makes every surface read them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import {
  buildDuration, conditionLine, conditionName, conditionTitle, defaultDurationKind, durationFromLive, durationWords,
  heroClockOf, isCustomConditionId, isLaterTurn, liveEncounterConditions, liveTagsEnding, newCustomConditionId,
  pcLiveForm, pickerGroups, stampDuration, tokenConditionEntries, turnBoundary, badgeCode, DURATION_CHOICES,
} from '../../packages/client/src/utils/conditionTiming.ts';
import { heroStateFromLive, heroStateFromVitals, heroStateOfToken, sameHeroState } from '../../packages/client/src/utils/heroPublicState.ts';
import { creatureNowFromToken } from '../../packages/client/src/utils/tokenCreatureNow.ts';

const read = (p: string): string => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const names: Record<string, string> = { tFighter: 'Wharton', tGob: 'Goblin Cutter', tMarcus: 'Marcus' };
const nameOf = (id: string): string | null => names[id] ?? null;

// ── 1. the model: an explicit "no set end", and a picker step that is never a silent save ends ──────────────────────
test('the duration model has "no set end"; the picker offers it first and never defaults silently to save ends', () => {
  assert.deepEqual(DURATION_CHOICES.map(c => c.kind), ['none', 'saveEnds', 'untilEndOfNextTurn', 'untilStartOfNextTurn', 'encounter']);
  assert.deepEqual(buildDuration('none'), { type: 'none' });
  assert.deepEqual(buildDuration('saveEnds'), { type: 'saveEnds' });
  assert.deepEqual(buildDuration('untilEndOfNextTurn', { tokenId: 'tFighter', name: 'Wharton' }), { type: 'untilEndOfNextTurn', whose: 'tFighter', whoseName: 'Wharton' });
  assert.deepEqual(buildDuration('untilStartOfNextTurn', null), { type: 'untilStartOfNextTurn', whose: 'self' });
  assert.deepEqual(buildDuration('encounter'), { type: 'encounter' });
  // No undefined fields ride into Firestore.
  assert.ok(!Object.values(buildDuration('untilEndOfNextTurn', { tokenId: 'x', name: '' })).includes(undefined));
  // Suggestions (shown in the step, changeable): states with their own end have none; marks the end of the turn.
  assert.equal(defaultDurationKind('prone'), 'none');
  assert.equal(defaultDurationKind('grabbed'), 'none');
  assert.equal(defaultDurationKind('bloodied'), 'none');
  assert.equal(defaultDurationKind('curse'), 'encounter');
  assert.equal(defaultDurationKind('marked'), 'untilEndOfNextTurn');
  assert.equal(defaultDurationKind('dazed'), 'saveEnds');
  assert.equal(defaultDurationKind(newCustomConditionId()), 'none');
});

test('the old by-hand path is gone: nothing writes { type: "saveEnds" } as the add default, and no "SE" label', () => {
  assert.ok(!existsSync(new URL('../../packages/client/src/components/vtt/ConditionTracker.vue', import.meta.url)), 'the grid that wrote save ends is gone');
  const visuals = read('packages/client/src/composables/useTokenVisuals.ts');
  assert.doesNotMatch(visuals, /label: 'SE'/);
  const picker = read('packages/client/src/components/vtt/ConditionPicker.vue');
  assert.match(picker, /kind\.value = custom \? 'none' : defaultDurationKind\(id!\)/);
  assert.match(picker, /How long it lasts/);
});

// ── 3. one wording ──────────────────────────────────────────────────────────────────────────────────────────────────
test('durations read in words; a state with no set end and a derived state say nothing', () => {
  const ctx = { nameOf, afflictedId: 'tGob', afflictedName: 'Goblin Cutter' };
  assert.equal(durationWords({ type: 'saveEnds' }, ctx), 'save ends');
  assert.equal(durationWords({ type: 'encounter' }, ctx), 'until the end of the encounter');
  assert.equal(durationWords({ type: 'untilEndOfNextTurn', whose: 'tFighter' }, ctx), "until the end of Wharton's next turn");
  assert.equal(durationWords({ type: 'untilStartOfNextTurn', whose: 'tMarcus' }, ctx), "until the start of Marcus' next turn");
  assert.equal(durationWords({ type: 'untilEndOfNextTurn', whose: 'self' }, ctx), "until the end of Goblin Cutter's next turn");
  assert.equal(durationWords({ type: 'untilEndOfNextTurn', whose: 'gone', whoseName: 'Ilsa' }, ctx), "until the end of Ilsa's next turn", 'a creature that left keeps its name');
  assert.equal(durationWords({ type: 'none' }, ctx), '');
  assert.equal(durationWords(null, ctx), '');
  assert.equal(durationWords({ type: 'saveEnds' }, ctx, 'bloodied'), '', 'Bloodied never shows a duration');
  assert.equal(conditionLine({ conditionId: 'dazed', duration: { type: 'saveEnds' } }), 'Dazed (save ends)');
  assert.equal(conditionLine({ conditionId: 'bloodied', duration: { type: 'saveEnds' } }), 'Bloodied');
  assert.equal(conditionLine({ conditionId: 'curse', duration: { type: 'none' }, source: 'Ilsa' }), 'Cursed by Ilsa');
  assert.equal(conditionLine({ conditionId: 'marked', duration: { type: 'untilEndOfNextTurn', whose: 'tFighter' }, source: 'Wharton' }, ctx),
    "Marked by Wharton (until the end of Wharton's next turn)");
  assert.equal(conditionTitle({ conditionId: 'slowed', source: 'DM' }), 'Slowed', 'the by-hand default source names no one');
});

// ── 5. the custom effect ────────────────────────────────────────────────────────────────────────────────────────────
test('a custom effect: its own name and note, the same durations, the same words, a badge from its name', () => {
  const id = newCustomConditionId(() => 0.5);
  assert.ok(isCustomConditionId(id) && id.startsWith('custom:'));
  assert.equal(conditionName(id, " Hunter's Mark "), "Hunter's Mark");
  assert.equal(conditionName(id, ''), 'Custom effect');
  const entry = { conditionId: id, label: 'Bless', note: '+1 to attacks', duration: { type: 'untilEndOfNextTurn', whose: 'tFighter' }, source: 'Ilsa' };
  assert.equal(conditionLine(entry, { nameOf }), "Bless (until the end of Wharton's next turn)");
  assert.equal(badgeCode(entry), 'Bl');
  // It expires like any other.
  const end = turnBoundary({ kind: 'end', tokenId: 'tFighter', round: 2 }, [{ id: 'tGob', activeConditions: [entry] }], new Set(['tFighter', 'tGob']));
  assert.deepEqual(end.remove.map(r => r.conditionId), [id]);
});

// ── 2. expiry at turn boundaries ────────────────────────────────────────────────────────────────────────────────────
test('the end of X\'s turn ends "until the end of X\'s next turn" on every creature — not the afflicted creature\'s turn', () => {
  const gob = { id: 'tGob', activeConditions: [{ conditionId: 'slowed', duration: { type: 'untilEndOfNextTurn', whose: 'tFighter' } }] };
  const inFight = new Set(['tFighter', 'tGob']);
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: 'tGob', round: 1 }, [gob], inFight).remove, [], "the goblin's own turn does not end it");
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: 'tFighter', round: 2 }, [gob], inFight).remove, [{ tokenId: 'tGob', conditionId: 'slowed', why: 'turn' }]);
});

test('laid during X\'s own turn, "until the end of X\'s next turn" lives through this turn\'s end (stamped round)', () => {
  const turn = { tokenId: 'tFighter', round: 3 };
  const d = stampDuration({ type: 'untilEndOfNextTurn', whose: 'tFighter' }, 'tGob', turn);
  assert.equal(d.count, 3);
  assert.equal(stampDuration({ type: 'untilEndOfNextTurn', whose: 'tMarcus' }, 'tGob', turn).count, undefined, 'another creature\'s turn: not stamped');
  assert.equal(stampDuration({ type: 'untilEndOfNextTurn', whose: 'self' }, 'tFighter', turn).count, 3, "'self' is the afflicted creature");
  const gob = { id: 'tGob', activeConditions: [{ conditionId: 'marked', duration: d }] };
  const inFight = new Set(['tFighter', 'tGob']);
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: 'tFighter', round: 3 }, [gob], inFight).remove, [], 'this turn');
  assert.equal(turnBoundary({ kind: 'end', tokenId: 'tFighter', round: 4 }, [gob], inFight).remove.length, 1, 'the next one');
});

test('the start of X\'s turn ends "until the start of X\'s next turn", including when X is a monster', () => {
  const hero = { id: 'tFighter', activeConditions: [{ conditionId: 'dazed', duration: { type: 'untilStartOfNextTurn', whose: 'tGob' } }] };
  const r = turnBoundary({ kind: 'start', tokenId: 'tGob', round: 2 }, [hero], new Set(['tFighter', 'tGob']));
  assert.deepEqual(r.remove, [{ tokenId: 'tFighter', conditionId: 'dazed', why: 'turn' }]);
  assert.deepEqual(turnBoundary({ kind: 'start', tokenId: 'tFighter', round: 2 }, [hero], new Set(['tFighter', 'tGob'])).remove, []);
});

test('a creature that left the fight: a duration tied to its turn ends at the next boundary of its kind, said as "gone"', () => {
  const gob = { id: 'tGob', activeConditions: [
    { conditionId: 'slowed', duration: { type: 'untilEndOfNextTurn', whose: 'tWolf', whoseName: 'Wolf' } },
    { conditionId: 'dazed', duration: { type: 'untilStartOfNextTurn', whose: 'tWolf' } },
  ] };
  const inFight = new Set(['tFighter', 'tGob']);
  assert.deepEqual(turnBoundary({ kind: 'start', tokenId: 'tFighter', round: 2 }, [gob], inFight).remove, [{ tokenId: 'tGob', conditionId: 'dazed', why: 'gone' }]);
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: '', round: 2 }, [gob], inFight).remove, [{ tokenId: 'tGob', conditionId: 'slowed', why: 'gone' }], 'a tokenless turn still is a boundary');
});

test('save ends asks the afflicted creature to save at the end of ITS turn; no set end and encounter never tick', () => {
  const gob = { id: 'tGob', activeConditions: [
    { conditionId: 'weakened', duration: { type: 'saveEnds' } },
    { conditionId: 'prone', duration: { type: 'none' } },
    { conditionId: 'curse', duration: { type: 'encounter' } },
  ] };
  const inFight = new Set(['tGob', 'tFighter']);
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: 'tGob', round: 1 }, [gob], inFight), { remove: [], saves: [{ tokenId: 'tGob', conditionId: 'weakened' }] });
  assert.deepEqual(turnBoundary({ kind: 'end', tokenId: 'tFighter', round: 1 }, [gob], inFight), { remove: [], saves: [] });
  assert.deepEqual(turnBoundary({ kind: 'start', tokenId: 'tGob', round: 2 }, [gob], inFight), { remove: [], saves: [] });
});

test('a step back in the order is not a boundary', () => {
  assert.equal(isLaterTurn({ round: 2, turnIndex: 3 }, { round: 2, turnIndex: 2 }), false);
  assert.equal(isLaterTurn({ round: 2, turnIndex: 3 }, { round: 2, turnIndex: 3 }), false);
  assert.equal(isLaterTurn({ round: 2, turnIndex: 3 }, { round: 3, turnIndex: 0 }), true);
  assert.equal(isLaterTurn(null, { round: 1, turnIndex: 0 }), true);
});

// ── the PC live-state mapping ───────────────────────────────────────────────────────────────────────────────────────
test("a character's live doc: save ends goes to saveEnds[], no set end has no tag, another creature's turn rides the token", () => {
  assert.deepEqual(pcLiveForm({ type: 'none' }, 'tHero'), { tag: null, saveEnds: false });
  assert.deepEqual(pcLiveForm({ type: 'saveEnds' }, 'tHero'), { tag: null, saveEnds: true });
  assert.deepEqual(pcLiveForm({ type: 'encounter' }, 'tHero'), { tag: 'encounter', saveEnds: false });
  assert.deepEqual(pcLiveForm({ type: 'untilStartOfNextTurn', whose: 'self' }, 'tHero'), { tag: 'startOfMyNextTurn', saveEnds: false });
  assert.deepEqual(pcLiveForm({ type: 'untilEndOfNextTurn', whose: 'tHero' }, 'tHero'), { tag: 'endOfMyNextTurn', saveEnds: false });
  assert.equal(pcLiveForm({ type: 'untilEndOfNextTurn', whose: 'tHero', count: 2 }, 'tHero'), null, 'laid on its own turn: the token carries it');
  assert.equal(pcLiveForm({ type: 'untilEndOfNextTurn', whose: 'tGob' }, 'tHero'), null);
  // Reading back: the tag, else saveEnds[], else no set end — never an invented "save ends".
  assert.deepEqual(durationFromLive('dazed', { conditionDurations: {}, saveEnds: [] }), { type: 'none' });
  assert.deepEqual(durationFromLive('dazed', { saveEnds: ['dazed'] }), { type: 'saveEnds' });
  assert.deepEqual(durationFromLive('slowed', { conditionDurations: { slowed: 'endOfMyNextTurn' } }), { type: 'untilEndOfNextTurn', whose: 'self' });
  assert.deepEqual(liveTagsEnding('start', { conditions: ['a', 'b', 'c'], conditionDurations: { a: 'startOfMyNextTurn', b: 'endOfMyNextTurn' } }), ['a']);
  assert.deepEqual(liveTagsEnding('end', { conditions: ['a', 'b'], conditionDurations: { a: 'startOfMyNextTurn', b: 'endOfMyNextTurn' } }), ['b']);
  assert.deepEqual(liveEncounterConditions({ conditions: ['a', 'b'], conditionDurations: { b: 'encounter' } }), ['b']);
  assert.equal(heroClockOf({ type: 'saveEnds' }), 'saveEnds');
  assert.equal(heroClockOf({ type: 'untilEndOfNextTurn', whose: 'tGob' }), null);
});

test('useTokenEffects writes the live doc the way the sheet reads it, stamps the turn, and carries the rest on the token', () => {
  const src = read('packages/client/src/composables/useTokenEffects.ts');
  assert.match(src, /const stamped = stampDuration\(duration, token\.id, deps\.getTurn\?\.\(\) \?\? null\)/);
  // 0.8.363 (T2 item 6): an effect carrying a resistance rides the token too, like one carrying numbers.
  // 0.8.365 (lane R): and one carrying more for the table (an aftereffect, a next-attack rider, regeneration).
  assert.match(src, /const liveForm = token\.characterId && !bonuses && !hasResist && !isCustom && !hasExtra \? pcLiveForm\(stamped, token\.id\) : null;/);
  assert.match(src, /await pcWrite\(token\.characterId, \{ conditions, conditionDurations: durations, saveEnds \}\);/);
  assert.match(src, /\.\.\.\(isCustom && custom\?\.label \? \{ label: custom\.label \} : \{\}\)/);
  assert.doesNotMatch(src, /saveEnds is the player-side default/);
  const page = read('packages/client/src/pages/VttPage.vue');
  assert.match(page, /const duration = durationFromLive\(c, s\);/, 'the player screen reads the live doc the same way');
  assert.doesNotMatch(page, /: \{ type: 'saveEnds' as const \};\r?\n\s*combatResources\.addCondition\(c, duration, 'DM'\);/);
});

test('the turn hook: one boundary helper for every token, characters\' live tags too, encounter end clears encounter durations', () => {
  const page = read('packages/client/src/pages/VttPage.vue');
  assert.match(page, /const end = turnBoundary\(\{ kind: 'end', tokenId: prevTok\?\.id \?\? '', round: oldRound \}, boundaryTokens, inFight\);/);
  // 0.8.363 (lane D): the boundary is read from the turn record (`turnEnds`), claimed by one DM tab.
  assert.match(page, /const start = turnBoundary\(\{ kind: 'start', tokenId: curTok\?\.id \?\? '', round: entry\.round \}, boundaryTokens, inFight\);/);
  assert.match(page, /liveTagsEnding\(kind, liveDocCache\.get\(tok\.characterId\)/);
  // A step back (Prev) writes no boundary at all now (useInitiative.prevTurn adds no `turnEnds` entry); lane D's tests pin it.
  assert.match(page, /const entries = await initiative\.claimTurnBoundaries\(\);/);
  // 0.8.366 (fix lane F1): the End sweeps everything the end of a fight ends (marks, turn-timed and save-ends too).
  assert.match(page, /liveEndsWithTheFight\(liveDocCache\.get\(t\.characterId\)/);
  assert.doesNotMatch(page, /const sont = \(curTok\.activeConditions \?\? \[\]\)\.filter/, 'the afflicted-turn-only start sweep is gone');
});

// ── what a token carries, once ──────────────────────────────────────────────────────────────────────────────────────
test('tokenConditionEntries: rich entries, a hero mirror with clocks, the flat list, the mark — each once', () => {
  const monster = tokenConditionEntries({
    id: 't1', statusEffects: ['dazed', 'bloodied'], markedBy: 'Wharton',
    activeConditions: [{ conditionId: 'dazed', duration: { type: 'saveEnds' }, source: 'Ilsa' }],
  });
  assert.deepEqual(monster.map(c => [c.conditionId, c.duration?.type]), [['dazed', 'saveEnds'], ['bloodied', 'none'], ['marked', 'none']]);
  const hero = tokenConditionEntries({
    id: 't2', characterId: 'c', statusEffects: ['slowed', 'bloodied'],
    heroState: { conditions: ['slowed', 'prone'], clocks: { slowed: 'saveEnds' } },
  });
  assert.deepEqual(hero.map(c => [c.conditionId, c.duration?.type]), [['slowed', 'saveEnds'], ['prone', 'none'], ['bloodied', 'none']]);
});

test('the hero mirror carries each condition\'s clock, so other players and the initiative list can say it', () => {
  const s = heroStateFromLive({ currentHp: 20, maxHp: 30, conditions: ['dazed', 'slowed', 'prone'], conditionDurations: { slowed: 'endOfMyNextTurn' }, saveEnds: ['dazed'] });
  assert.deepEqual(s, { wound: 'healthy', conditions: ['dazed', 'prone', 'slowed'], clocks: { dazed: 'saveEnds', slowed: 'endOfMyNextTurn' } });
  assert.deepEqual(heroStateFromLive({ currentHp: 20, maxHp: 30, conditions: ['prone'] }), { wound: 'healthy', conditions: ['prone'] }, 'no clocks key when none');
  const v = heroStateFromVitals({ currentHp: 20, maxHp: 30, conditionIds: ['dazed'], deathFailures: 0, clocks: { dazed: 'saveEnds', ghost: 'encounter' } });
  assert.deepEqual(v.clocks, { dazed: 'saveEnds' });
  assert.equal(sameHeroState(v, { wound: 'healthy', conditions: ['dazed'] }), false, 'a changed clock is a change');
  assert.deepEqual(heroStateOfToken({ characterId: 'c', heroState: { wound: 'healthy', conditions: ['dazed'], clocks: { dazed: 'saveEnds' } } }).clocks, { dazed: 'saveEnds' });
  assert.match(read('packages/client/src/composables/useTokenSync.ts'), /const clocks = cleanClocks\(\(v as \{ clocks\?: unknown \}\)\.clocks, conditions\);/);
});

test('the target card says the same words (and a custom effect by its name)', () => {
  const now = creatureNowFromToken({
    id: 'tGob', name: 'Goblin', currentHp: 5, maxHp: 20, statusEffects: ['bloodied'],
    activeConditions: [
      { conditionId: 'slowed', duration: { type: 'untilEndOfNextTurn', whose: 'tFighter' }, source: 'Wharton' },
      { conditionId: 'custom:x', label: 'Pinned', duration: { type: 'none' }, source: 'DM' },
    ],
  }, id => (id === 'slowed' ? 'Slowed' : id), null, nameOf);
  assert.deepEqual(now.effects, [
    { label: 'Slowed', clock: "until the end of Wharton's next turn", source: 'Wharton' },
    { label: 'Pinned', clock: null, source: 'DM' },
  ]);
});

// ── 4. the picker ───────────────────────────────────────────────────────────────────────────────────────────────────
test('the picker: printed conditions, marks/curses/quarry, other states — each alphabetical — with a search', () => {
  const g = pickerGroups();
  assert.deepEqual(g.map(x => x.title), ['Conditions', 'Marks, curses and quarry', 'Other states']);
  const conds = g[0].ids.map(id => conditionName(id));
  assert.deepEqual(conds, [...conds].sort((a, b) => a.localeCompare(b)));
  assert.ok(g[0].ids.includes('dazed') && g[0].ids.includes('grabbed') && !g[0].ids.includes('marked'));
  assert.deepEqual(g[1].ids, ['curse', 'marked', 'oath', 'quarry']);
  assert.ok(!g.flatMap(x => x.ids).includes('powerDefPenalty') && !g.flatMap(x => x.ids).includes('allyHitHeal'), 'number-carrying states stay off');
  const states = g[2].ids.map(id => conditionName(id));
  assert.deepEqual(states, [...states].sort((a, b) => a.localeCompare(b)));
  assert.deepEqual(pickerGroups('slow').flatMap(x => x.ids), ['slowed']);
  assert.deepEqual(pickerGroups('CURSE').flatMap(x => x.ids), ['curse']);
  assert.deepEqual(pickerGroups('zzzz'), []);
});

test('one picker: the token panel and the initiative list both mount ConditionPicker; the quick-toggle list is gone', () => {
  assert.match(read('packages/client/src/components/vtt/TokenEffectsPanel.vue'), /<ConditionPicker/);
  const tracker = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.match(tracker, /<ConditionPicker/);
  assert.doesNotMatch(tracker, /QUICK_CONDITIONS/);
  assert.match(tracker, /emit\('add-token-condition', c\.tokenId, picked\)/);
});

// ── 6. the badge ────────────────────────────────────────────────────────────────────────────────────────────────────
test('the badge is drawn, not an emoji: letters on a pill with a dark rim and a light edge, "+N" past the width', () => {
  assert.equal(badgeCode({ conditionId: 'marked' }), 'M');
  assert.equal(badgeCode({ conditionId: 'dazed' }), 'Dz');
  assert.equal(badgeCode({ conditionId: 'custom:q', label: '–2 to hit' }), '2t');
  const eng = read('packages/client/src/engine/MapEditorEngine.ts');
  assert.match(eng, /private drawConditionBadges\(container: Container, token: MapToken, pixelSize: number, cs: number\): void/);
  assert.doesNotMatch(eng, /text: CONDITIONS_4E\[id\]\?\.icon/, 'no emoji text on the token');
  assert.match(eng, /fill\(\{ color: 0x000000, alpha: 0\.85 \}\)/);
  assert.match(eng, /stroke\(\{ color: 0xffffff, width: 1, alpha: 0\.75 \}\)/);
  assert.match(eng, /moreText\.text = `\+\$\{entries\.length - shown\}`/);
});

// ── 7. the initiative list ──────────────────────────────────────────────────────────────────────────────────────────
test('the initiative list shows each creature\'s conditions with the same words, and nothing on a masked row', () => {
  const tracker = read('packages/client/src/components/campaign/InitiativeTracker.vue');
  assert.match(tracker, /return \{ \.\.\.c, name: '\?\?\?', hp: null, maxHp: null, conditions: \[\], condsMasked: true \};/);
  assert.match(tracker, /if \(c\.condsMasked\) return \[\];/);
  assert.match(tracker, /\{\{ tc\.title \}\}<span v-if="tc\.words" class="combatant-cond-dur"> · \{\{ tc\.words \}\}<\/span>/);
  const page = read('packages/client/src/pages/VttPage.vue');
  assert.match(page, /:token-conditions="isProving \? null : initiativeTokenConditions"/);
  assert.match(page, /if \(t\.hidden && !isDm\.value\) continue;\r?\n\s*const entries = tokenConditionEntries\(t\);/);
});
