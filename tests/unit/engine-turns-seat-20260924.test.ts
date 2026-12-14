/**
 * 0.8.317 round 2 (lane E2 — the delve engine and seat items earlier releases deferred): the CLIENT halves.
 * The engine halves are pinned in packages/shared/tests/combat/fix-0.8.317-*.test.ts (delay zones, attack
 * reactions, forced "moves", thrown provokes, parent placed, potion in hand, dominated seat, altitude).
 *
 *   - multi-hero seats: the phone HUD's "Your turn." line and End my turn follow the PICKED hero;
 *   - thrown dual cards: the provoke is said on the target card and, before a pick, on the panel;
 *   - domination: the dominator's seat names the dominated creature's one action;
 *   - the target chip row lists only the side the engine compiled (an ally-only burst lists allies);
 *   - potions: drunk from the hand — the belt button takes it out first, "Take out a potion" readies it;
 *   - altitude: fly up / down / land on the hero card, and a "↑N" badge on the token for every seat.
 *
 * Run: node --import tsx --test tests/unit/engine-turns-seat-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  dominatedBanner, flyControls, hudForPickedHero, potionDrinkHint, provokeLine, thrownProvokeHint,
} from '../../packages/client/src/components/proving/engineUi.js';
import { tokenAltitudeLabel } from '../../packages/client/src/engine/types.js';
import { useVttTargeting, type TargetingTokenRef } from '../../packages/client/src/composables/useVttTargeting.js';
import type { VttPower } from '../../packages/client/src/composables/usePowerUsage.js';
import type { Decision } from '@heroic4e/shared/combat/types.js';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vtt = read('../../packages/client/src/pages/VttPage.vue');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The text of one `case '<kind>':` arm after `after`, up to the next case label. */
function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

// ── Item 4: the phone HUD follows the picked hero ─────────────────────────────

test('the HUD says "Your turn." only for the hero that holds it, and names the one that does', () => {
  const seatHud = { myTurn: true, turnHeroName: null as string | null, phase: 'combat' };
  // Travnek picked while Thalstan (same seat) is up: the seat's turn, not this hero's.
  const waiting = hudForPickedHero(seatHud, false, 'Thalstan');
  assert.equal(waiting.myTurn, false, 'no "Your turn." and no End my turn for the waiting hero');
  assert.equal(waiting.turnHeroName, 'Thalstan');
  assert.equal(waiting.phase, 'combat', 'the rest of the model is untouched');
  const up = hudForPickedHero(seatHud, true, 'Thalstan');
  assert.equal(up.myTurn, true);
  assert.equal(up.turnHeroName, null, 'nothing to redirect to when the picked hero is up');
});

test('the HUD is fed the picked-hero model, and End my turn keys on it', () => {
  // 0.8.353 (V-SIGHT-SEAT2): the HUD's "X is acting…" is unnamed on a seat that has not seen X (`seatMaskActing`).
  assert.match(script, /const provingHudModel = computed\(\(\) => hudForPickedHero\(seatMaskActing\(delveRun\.hud\.value\), provingHeroTurn\.value, provingTurnHeroName\.value\)\);/);
  assert.match(vtt, /:model="provingHudModel"/);
  const hud = read('../../packages/client/src/components/proving/ProvingRunHud.vue');
  assert.match(hud, /<p v-else-if="model\.myTurn" class="prh-line prh-line--go">Your turn\.<\/p>/);
  assert.match(hud, /v-else-if="model\.turnHeroName"[^>]*>\{\{ model\.turnHeroName \}\}'s turn — tap \{\{ model\.turnHeroName \}\} to act\./);
  assert.match(hud, /hudShowsEndTurn\(\{ phone: compact === true, myTurn: model\.myTurn, inCombat \}\)/);
});

// ── Item 3: a thrown card's provoke is said before the roll ────────────────────

test('the provoke line names who gets the opportunity attack, and says why for a throw', () => {
  assert.equal(provokeLine([]), null);
  assert.equal(provokeLine(['Goblin']), 'Provokes an opportunity attack from Goblin.');
  assert.equal(provokeLine(['Goblin', 'Orc', 'Goblin'], { thrown: true }),
    'Throwing it is a ranged attack: Goblin and Orc get an opportunity attack.');
});

test('before a target is picked, the panel says which throws would provoke', () => {
  const names: Record<string, string> = { far: 'Archer', far2: 'Shaman', g1: 'Goblin' };
  assert.equal(thrownProvokeHint(undefined, id => names[id]), null);
  assert.equal(thrownProvokeHint({}, id => names[id]), null, 'no target draws one: nothing to say');
  assert.equal(thrownProvokeHint({ far: [{ by: 'g1' }], far2: [{ by: 'g1' }] }, id => names[id]),
    'A throw at Archer or Shaman is a ranged attack — it provokes from Goblin.');
  const panel = read('../../packages/client/src/components/proving/EngineTargetPanel.vue');
  assert.match(panel, /v-if="model\.targets\.length === 0 && model\.provokeHint"/);
  // U-FLOW (1103): the per-target line rides the one target surface's caution slot (CreatureNowCard).
  assert.match(panel, /:caution="t\.legal \? \(t\.provokes \?\? null\) : null"/);
  assert.match(script, /provokesByTarget = leg\?\.preview\?\.provokesByTarget;/, 'the host reads its own propose');
  assert.match(script, /provokesByTarget = remote\.preview\?\.provokesByTarget;/, 'a guest reads the host\'s preview');
  assert.match(script, /provokeHint: targets\.length === 0 \? thrownProvokeHint\(provokesByTarget,/);
});

// ── Item 5: the dominator's seat names the action ──────────────────────────────

type DomDecision = Extract<Decision, { kind: 'dominatedAction' }>;
const dom: DomDecision = {
  id: 'dc-d', kind: 'dominatedAction', forId: 'hero', dominatedId: 'ogre', dominatorId: 'hero',
  options: [
    { key: 'p:club:tank', label: 'Club → Tank', action: 'standard' },
    { key: 'move', label: 'Walk (lit squares)', action: 'move' },
  ] as unknown as DomDecision['options'],
  moveCells: [{ x: 4, y: 4 }],
};

test('the dominated banner offers the engine\'s choices and the engine\'s own pick', () => {
  const b = dominatedBanner(dom, id => (id === 'ogre' ? 'Ogre' : id));
  assert.equal(b.title, 'Ogre is dominated — choose its action');
  assert.match(b.sub, /One action this turn, at-will powers only/);
  assert.match(b.sub, /Tap a lit square to walk it there/);
  assert.deepEqual(b.options.map(o => o.key), ['p:club:tank', 'move', 'engine']);
  assert.equal(b.options[2].primary, true, 'the engine\'s pick is what a timeout takes');
  const noWalk = dominatedBanner({ ...dom, moveCells: [] }, () => 'Ogre');
  assert.doesNotMatch(noWalk.sub, /lit square/);
});

test('the banner arm renders through the shared model and the answer arm sends the choice', () => {
  const beat = caseArm(script, 'dominatedAction', 'const provingDecisionBeat');
  assert.match(beat, /dominatedBanner\(d, id => nameOf\(id\)\)/);
  const arm = caseArm(script, 'dominatedAction', 'async function provingBannerChoose');
  const choose = new Function('d', 'key', 'actorId', `let cmd; switch (d.kind) { case 'dominatedAction':${arm} } return cmd;`);
  assert.deepEqual(choose(dom, 'p:club:tank', 'hero'),
    { type: 'ChooseDominatedAction', actorId: 'hero', decisionId: 'dc-d', option: 'p:club:tank' });
  assert.deepEqual(choose(dom, 'engine', 'hero'),
    { type: 'ResolveDecision', actorId: 'hero', decisionId: 'dc-d', choice: 'default' });
  // A tap on a lit square walks it; the squares share the move windows' highlight.
  // 0.8.335: the run's squares light with the walk's; a square both reach asks walk or run, one only a run reaches is run to.
  assert.match(script, /provingDominatedDecision\.value\?\.moveCells\.length \|\| provingDominatedDecision\.value\?\.runCells\?\.length/);
  assert.match(script, /let run = canRun && !canWalk;/);
  assert.match(script, /\.\.\.\(run \? \{ run: true \} : \{\}\)/);
  assert.match(script, /type: 'ChooseDominatedAction', actorId: d\.forId, decisionId: d\.id, option: 'move', cell: \{ x: cell\.x, y: cell\.y \}/);
  // The host gives the dominator's seat the long window, and refuses the dominated creature's own seat.
  const host = read('../../packages/client/src/composables/useEncounterHost.ts');
  assert.match(host, /d\.kind === 'restSurges' \|\| d\.kind === 'dominatedAction' \? Math\.max\(ms, REST_WINDOW_MS\) : ms/);
});

// ── Item 7: the chip row lists the side the engine compiled ────────────────────

const TOKENS: TargetingTokenRef[] = [
  { id: 'cleric', name: 'Cleric', x: 3, y: 3, isPlayerControlled: true },
  { id: 'ally', name: 'Tank', x: 4, y: 3, isPlayerControlled: true },
  { id: 'orc', name: 'Orc', x: 5, y: 3, isPlayerControlled: false },
];

function burst(target: string | null, targetFilter?: string | null): VttPower {
  return {
    id: 'pw', name: 'Burst', usage: 'encounter', usageRaw: 'Encounter', type: 'Utility', level: null,
    actionType: 'Minor', attackType: 'Close burst 5', keywords: [], className: null, displayText: 'Burst',
    target, ...(targetFilter !== undefined ? { targetFilter } : {}),
    attackLine: null, hitLine: null, missLine: null, effectLine: null, triggerLine: null, specialLine: null, flavor: null,
    computedAttackBonus: null, computedAttackExpression: null, computedDamageExpression: null, targetDefense: null,
  } as unknown as VttPower;
}

function row(power: VttPower): { eligible: string[]; selected: string[] } {
  const t = useVttTargeting({ tokens: () => TOKENS, showTemplate: () => undefined, clearTemplate: () => undefined });
  assert.ok(t.startTargeting(power, 'Close burst 5', TOKENS[0]));
  const s = t.state.value!;
  return { eligible: [...s.eligibleIds].sort(), selected: [...s.selectedIds].sort() };
}

test('an ally-only burst the engine compiled lists the allies, never the orc it covers', () => {
  // REPORTED (owed since 0.8.305): "each ally in the burst" listed every enemy inside it as a chip.
  assert.deepEqual(row(burst('Each ally in burst', 'ally')), { eligible: ['ally'], selected: ['ally'] });
  assert.deepEqual(row(burst('You and each ally in burst', 'allyOrSelf')), { eligible: ['ally', 'cleric'], selected: ['ally', 'cleric'] });
});

test('an enemy burst lists the enemies; a creature burst lists everyone but the caster', () => {
  assert.deepEqual(row(burst('Each enemy in burst', 'enemy')), { eligible: ['orc'], selected: ['orc'] });
  assert.deepEqual(row(burst('Each creature in burst', 'creature')), { eligible: ['ally', 'orc'], selected: ['ally', 'orc'] });
});

test('with only the printed line (a table with no engine) every creature stays on the row, as before', () => {
  // The printed-line reader misreads mixed lines — "Each enemy in burst that is adjacent to you or an ally" reads
  // as allies — so the table keeps the override: the side preselects, the rest stay toggleable.
  assert.deepEqual(row(burst('Each ally in burst')), { eligible: ['ally', 'orc'], selected: ['ally'] });
  assert.deepEqual(row(burst(null)), { eligible: ['ally', 'orc'], selected: ['orc'] });
});

test('the bar reads the eligible list and says so when nobody in the area can be targeted', () => {
  assert.match(vtt, /v-for="id in aoeTargeting\.state\.value\.eligibleIds"/);
  assert.match(vtt, /v-else-if="aoeTargeting\.state\.value\.eligibleIds\.length === 0" class="aoe-hint">Nobody here this power can target</);
});

// ── Item 10: a potion is drunk from the hand ───────────────────────────────────

test('the belt button says what a drink straight off the belt costs', () => {
  assert.equal(potionDrinkHint(true), 'Minor action: spend a surge to regain 10 hp.');
  assert.equal(potionDrinkHint(false, true), 'Minor action: spend a surge to regain 10 hp.', 'Quick Draw: the draw is free');
  assert.match(potionDrinkHint(false), /Takes it out \(a minor action\) and drinks it \(a minor action/);
});

test('the seat sends the draw with a belt potion, and can take one out ahead of time', () => {
  assert.match(script, /const potionDraw = potion && !potion\.inHand && inCombat \? \{ draw: true as const \} : \{\};/);
  assert.match(script, /consumableId: potion\.id, \.\.\.potionDraw \}, \{ hint: potionDrinkHint\(!!potion\.inHand \|\| !inCombat\) \}/);
  assert.match(script, /if \(potion && !potion\.inHand && inCombat && isTurn\) add\('retrievePotion', 'Take out a potion', \{ type: 'RetrieveItem', actorId: me\.id, consumableId: potion\.id \}/);
  const drink = caseArm(script, 'drinkPotion', 'async function provingActorAction');
  assert.match(drink, /\.\.\.\(potion\.inHand \? \{\} : \{ draw: true \}\)/);
  const give = caseArm(script, 'givePotion', 'async function provingActorAction');
  assert.match(give, /if \(!potion\.inHand && cmd\.type === 'DrinkPotion'\) cmd = \{ \.\.\.cmd, draw: true \};/);
  const take = caseArm(script, 'retrievePotion', 'async function provingActorAction');
  assert.match(take, /cmd = \{ type: 'RetrieveItem', actorId: me\.id, consumableId: potion\.id \};/);
});

// ── Item 11: altitude on the hero card and on the token ───────────────────────

test('fly controls: a flyer climbs; one aloft dives or lands; a levitating hero can only come down', () => {
  assert.deepEqual(flyControls({ conditions: [] }, false), [], 'no fly speed, on the ground: nothing to show');
  assert.deepEqual(flyControls({ altitude: 0, conditions: [] }, true).map(f => [f.label, f.altitude]), [['Fly up (↑1)', 1]]);
  assert.deepEqual(flyControls({ altitude: 2, conditions: [] }, true).map(f => [f.label, f.altitude]),
    [['Fly up (↑3)', 3], ['Fly down (↑1)', 1], ['Land', 0]]);
  assert.deepEqual(flyControls({ altitude: 1, conditions: [{ kind: 'hover' }] }, false).map(f => [f.label, f.altitude]),
    [['Fly down (↑0)', 0]], 'hovering without a fly speed: down only');
  assert.match(script, /for \(const f of flyControls\(me, \(me\.flySpeed \?\? 0\) > 0\)\) add\('changeAltitude', f\.label, \{ type: 'ChangeAltitude', actorId: me\.id, altitude: f\.altitude \}/);
  assert.match(script, /case 'changeAltitude': if \(button\.altitude != null\) cmd = \{ type: 'ChangeAltitude', actorId: me\.id, altitude: button\.altitude \}; break;/);
});

test('the token badge reads "↑N" and reaches every seat', () => {
  assert.equal(tokenAltitudeLabel(2), '↑2');
  assert.equal(tokenAltitudeLabel(0), null);
  assert.equal(tokenAltitudeLabel(undefined), null);
  assert.equal(tokenAltitudeLabel(Number.NaN), null);
  const mirrors = read('../../packages/client/src/composables/useEngineMirrors.ts');
  assert.match(mirrors, /altitude: Math\.max\(0, c\.altitude \?\? 0\),/, 'the host writes it — a number, never undefined');
  const sync = read('../../packages/client/src/composables/useTokenSync.ts');
  assert.match(sync, /altitude: \(data\.altitude as number \| undefined\) \?\? 0,/, 'a guest reads it back');
  assert.match(sync, /altitude: token\.altitude \?\? 0,/);
  const eng = read('../../packages/client/src/engine/MapEditorEngine.ts');
  assert.match(eng, /const altitude = tokenAltitudeLabel\(token\.altitude\);/);
});
