/**
 * 0.8.351 (F-MISC, Discord #feature-ideas Nov 4): the table's misc numbers on the client surfaces.
 *
 *  - miscUi.ts: the options a delve command carries, who may set a creature's misc defense, the editor's command.
 *  - creatureNow: the card's "On it now" counts and shows the misc defense line.
 *  - The delve feed's AttackResolved arm keeps the engine's "by hand" term in the roll breakdown.
 *  - Source pins (no DOM harness in this suite): the delve's sends carry the misc options and reset after the roll;
 *    the template bar and the power dock render the fields; the by-hand table folds them into the roll and the log;
 *    the sheet card adds them to its roll and names them; the sheet's defences read the play state's misc.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { miscCommandOptions, miscDefenseActor, miscDefenseCardLine, miscDefenseCommand, miscDefenseDraft } from '../../packages/client/src/components/proving/miscUi.ts';
import { creatureNowFromView, newFeedResult, payRow, relineRoll, rowForDamage, type FeedResult } from '../../packages/client/src/components/proving/engineUi.ts';
import { nowCount } from '../../packages/client/src/components/proving/creatureNow.ts';
import { attackRollBreakdown } from '../../packages/client/src/utils/statBreakdowns.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const vtt = read('../../packages/client/src/pages/VttPage.vue');
const vttScript = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

test('miscCommandOptions: only the non-zero numbers, clamped to ±20 whole numbers', () => {
  assert.deepEqual(miscCommandOptions(0, 0), {});
  assert.deepEqual(miscCommandOptions(2, 0), { miscAttack: 2 });
  assert.deepEqual(miscCommandOptions(0, -1), { miscDamage: -1 });
  assert.deepEqual(miscCommandOptions(30, 2.9), { miscAttack: 20, miscDamage: 2 });
});

test('miscDefenseActor: the engine table DM sets anyone as the host; a seat only its own creatures', () => {
  assert.equal(miscDefenseActor('orc', { tableDm: true, mine: [] }), 'host');
  assert.equal(miscDefenseActor('hero', { tableDm: false, mine: new Set(['hero', 'wolf']) }), 'hero');
  assert.equal(miscDefenseActor('wolf', { tableDm: false, mine: ['hero', 'wolf'] }), 'wolf');
  assert.equal(miscDefenseActor('orc', { tableDm: false, mine: new Set(['hero']) }), null);
});

test('the editor opens on the creature\'s numbers and saves all four (a 0 clears one)', () => {
  assert.deepEqual(miscDefenseDraft({ ac: 2 }), { ac: 2, fort: 0, ref: 0, will: 0 });
  assert.deepEqual(miscDefenseDraft(null), { ac: 0, fort: 0, ref: 0, will: 0 });
  assert.deepEqual(miscDefenseCommand('host', 'orc', { ac: 2, will: -1 }),
    { type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 2, fort: 0, ref: 0, will: -1 } });
  assert.equal(miscDefenseCardLine({ ac: 2, will: -1 }), 'Misc: AC +2, Will −1');
  assert.equal(miscDefenseCardLine({}), null);
});

test('the creature card carries the misc defense line and counts it as something on it', () => {
  const view = {
    id: 'hero', name: 'Borin', side: 'party', wound: 'healthy', hp: 30, maxHp: 30, tempHp: 0,
    marks: { markedBy: null }, designations: { quarryOf: null, cursedBy: [] }, conditions: [],
    miscDefense: { fort: 2 },
  } as unknown as Parameters<typeof creatureNowFromView>[0];
  const now = creatureNowFromView(view, () => null);
  assert.equal(now.miscDefense, 'Fortitude +2');
  assert.equal(nowCount(now), 1);
  const bare = creatureNowFromView({ ...view, miscDefense: undefined } as typeof view, () => null);
  assert.equal(bare.miscDefense, undefined);
  assert.equal(nowCount(bare), 0);
});

/** The text of one `case '<kind>':` arm, up to the next case label (as delve-feed-roll-breakdown.test.ts reads it). */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}': {`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}': {`.length);
  const end = rest.indexOf('\n      }');
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

test('the delve feed keeps the engine\'s "by hand +2" term in the roll the banner opens', () => {
  const arm = caseArm(vttScript, 'AttackResolved', 'const provingSeenAttacks');
  const run = new Function('b', 'results', 'provingSeenAttacks', 'nameOf', 'DEFENCE_WORD', 'attackRollBreakdown',
    'groupFor', 'payRow', 'relineRoll', 'rowForDamage', 'sideOf', `switch (1) { case 1: {${arm}} }`);
  const results = new Map<string, FeedResult>();
  const groupFor = (key: string, title: string): FeedResult => {
    const found = results.get(key);
    if (found) return found;
    const fresh = newFeedResult(title);
    results.set(key, fresh);
    return fresh;
  };
  const seen = new Map([['atk-1', { attacker: 'pc-1', power: 'Cleave', targets: ['m-1'] }]]);
  const body = {
    type: 'AttackResolved', attackId: 'atk-1', attackerId: 'pc-1', targetId: 'm-1',
    natural: 10, total: 18, vsDefense: 'ac', defenseValue: 17, outcome: 'hit',
    terms: [{ label: 'Cleave +6', value: 6, type: 'base' }, { label: 'by hand', value: 2, type: 'untyped' }],
  };
  run(body, results, seen, (id: string) => ({ 'pc-1': 'Borin', 'm-1': 'Orc' } as Record<string, string>)[id] ?? id,
    { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' }, attackRollBreakdown,
    groupFor, payRow, relineRoll, rowForDamage, (id: string) => (id === 'pc-1' ? 'party' : 'enemy'));
  const r = results.get('atk-1');
  assert.ok(r, 'the attack produced a result');
  const flat = JSON.stringify(r);
  assert.match(flat, /by hand/, 'the by-hand term rides the result');
});

test('the delve: every attack send carries the misc options, and a made roll resets them', () => {
  assert.match(vttScript, /function provingMiscOpt\(\)[\s\S]{0,200}miscCommandOptions\(miscAttack\.value, miscDamage\.value\)/);
  // The Targets panel's roll, its previews (2) and the template confirm.
  assert.equal((vttScript.match(/\.\.\.provingFromConjOpt\(\), \.\.\.provingMiscOpt\(\) \}/g) ?? []).length, 4);
  assert.match(vttScript, /if \(!res\.accepted\) \{ toast\.warn\(res\.reasons\[0\] \?\? 'The engine refused that\.'\); return; \}\s*\/\/ 0\.8\.351 \(F-MISC\): the misc numbers were for this roll\.\s*resetMisc\(\);/);
  assert.match(vttScript, /charge\.options = misc;/);
  assert.match(vttScript, /else if \(charge\.options\) resetMisc\(\);/);
});

test('the template bar and the power dock render the fields; the Targets panel gets them for attack cards', () => {
  assert.match(vtt, /<MiscRollFields\s+v-if="aoeTargeting\.state\.value\.power\.attackLine \|\| aoeTargeting\.state\.value\.power\.computedAttackExpression"\s+v-model:attack="miscAttack" v-model:damage="miscDamage"/);
  assert.equal((vtt.match(/<template v-if="!isProving" #dock>\s*<MiscRollFields v-model:attack="miscAttack" v-model:damage="miscDamage" compact \/>/g) ?? []).length, 2);
  assert.match(vttScript, /misc: vp && \(vp\.kind === 'attack' \|\| !!vp\.vs\) \? \{ attack: miscAttack\.value, damage: miscDamage\.value \} : null/);
  assert.match(vtt, /@misc="\(a: number, d: number\) => \{ miscAttack = a; miscDamage = d; \}"/);
  const panel = read('../../packages/client/src/components/proving/EngineTargetPanel.vue');
  assert.match(panel, /<MiscRollFields/);
  assert.match(panel, /emit\('misc-defense', t\.id, t\.name\)/);
});

test('the by-hand table: the attack misc is a situational "by hand" term, the damage misc rides the expression, the log says so', () => {
  assert.match(vttScript, /const tableMisc = \{ attack: clampMisc\(miscAttack\.value\), damage: clampMisc\(miscDamage\.value\) \};/);
  assert.match(vttScript, /\+ markPen \+ tableMisc\.attack;/);
  assert.match(vttScript, /tableMisc\.attack \? `by hand \$\{signedMisc\(tableMisc\.attack\)\}` : null/);
  assert.match(vttScript, /logTarget\.byHand = bh;/);
  // The broadcast (no-target) rolls too.
  assert.match(vttScript, /dice\.rollAndSave\(withMiscTerm\(result\.attackRoll\.expression, rollMisc\.attack\)/);
  assert.match(vttScript, /dice\.rollAndSave\(withMiscTerm\(result\.damageRoll\.expression, rollMisc\.damage\)/);
  // The log panel renders the row's by-hand text.
  assert.match(read('../../packages/client/src/components/vtt/SessionLogPanel.vue'), /<span v-if="t\.byHand[^"]*" class="lp-cond lp-byhand"/);
});

test('the sheet\'s play roller: the card adds the misc to its roll and names it; the page resets the part rolled', () => {
  const card = read('../../packages/client/src/components/session/PowerCardInteractive.vue');
  assert.match(card, /parseDiceExpression\(`1d20\$\{attackBonus\.value\}\$\{miscPart\(misc\)\}`\)/);
  assert.match(card, /parseDiceExpression\(`\$\{damageExpr\.value\}\$\{miscPart\(misc\)\}`\)/);
  assert.match(card, /emit\('rolled', r, 'attack'\)/);
  assert.match(card, /emit\('rolled', r, 'damage'\)/);
  const sheet = read('../../packages/client/src/pages/SheetResponsivePage.vue');
  assert.equal((sheet.match(/:misc="sheetMisc"/g) ?? []).length, 2);
  assert.match(sheet, /if \(part === 'attack'\) sheetMisc\.attack = 0;/);
  assert.match(sheet, /<MiscRollFields v-model:attack="sheetMisc\.attack" v-model:damage="sheetMisc\.damage"/);
  // The misc defense: on the play state (live), added to the displayed defence and its breakdown.
  assert.match(sheet, /normalizeMiscDefense\(live\.liveState\.value\?\.miscDefense\)/);
  assert.match(sheet, /adjustedDef\(sheet\.combat\.value\[key\], key\)/);
  assert.match(sheet, /label: 'misc \(by hand\)'/);
  assert.match(read('../../packages/client/src/composables/useLiveState.ts'), /async function setMiscDefense\(/);
});

/** The card's misc helpers, sliced out of the SFC and run. */
test('PowerCardInteractive misc helpers: "+2" on the roll, "by hand +2" on the label, nothing at 0', () => {
  const card = read('../../packages/client/src/components/session/PowerCardInteractive.vue');
  const part = card.match(/const miscPart = (\(n: number\): string => [^;]+);/)![1].replace(/: number|: string/g, '');
  const by = card.match(/const byHand = (\(n: number\): string => [^;]+);/)![1].replace(/: number|: string/g, '');
  const miscPart = eval(part) as (n: number) => string;
  const byHand = eval(by) as (n: number) => string;
  assert.equal(miscPart(2), '+2');
  assert.equal(miscPart(-1), '-1');
  assert.equal(miscPart(0), '');
  assert.equal(byHand(2), 'by hand +2');
  assert.equal(byHand(0), '');
});
