/**
 * The delve action bar does not offer a standard action the turn cannot pay for.
 *
 * Ticket QTVL31rejeJQE7PVhzx9 — "bull rush and grab are still lit with no
 * standard action left". The bar builds its own verb buttons and asks
 * `propose()` whether each is legal, but `propose()` answers null anywhere
 * except the host's own tab (a seat has no engine), and a verb offering a
 * CHOICE of adjacent enemy carries no command to propose at all. Both fell
 * through as enabled, so every standard-action verb lit on every player's bar
 * regardless of what was left of the turn.
 *
 * This is scoped to the action-economy question only. Reach, size, a free hand
 * and everything else stay with the engine; there is still no shared
 * legal-actions list for a seat.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { ActionBudget } from '@heroic4e/shared/combat/types.js';
import {
  actionAffordable, CHARGED_NO_ACTIONS, NO_MINOR_ACTION, NO_MOVE_ACTION, NO_STANDARD_ACTION,
  secondWindCost, STANDARD_ACTION_BUTTONS, standardActionAffordable,
} from '../../packages/client/src/components/proving/engineUi.ts';

/** A budget as `startTurn` writes it for an unencumbered creature. */
const fresh = (over: Partial<ActionBudget> = {}): ActionBudget => ({
  standard: 1, move: 1, minor: 1,
  immediateUsedRound: null, oaUsedThisTurnAgainst: [], actionPoints: 1, apUsedThisEncounter: false,
  freeUsedThisTurn: [], charged: false, ran: false, moveInProgress: null, ...over,
});

test('a full turn can pay for a standard action', () => {
  const r = standardActionAffordable(fresh());
  assert.equal(r.ok, true);
  assert.equal(r.why, null, 'nothing to say when nothing is wrong');
});

test('a spent standard action refuses, in the engine’s words', () => {
  const r = standardActionAffordable(fresh({ standard: 0 }));
  assert.equal(r.ok, false);
  assert.equal(r.why, NO_STANDARD_ACTION);
});

test('a charge ends the turn even with a standard action still on the sheet', () => {
  // `canPayAction` checks `charged` BEFORE the budget, so the order matters:
  // the reason a player reads must be the charge, not a miscount.
  const r = standardActionAffordable(fresh({ charged: true, standard: 1 }));
  assert.equal(r.ok, false);
  assert.equal(r.why, CHARGED_NO_ACTIONS);
});

test('a dazed turn: one action, and the bar tells the same story as the engine', () => {
  // `startTurn` writes a dazed creature move 0 / minor 0 and one standard, and
  // everything it does downgrades onto that standard — so the standard alone
  // is the honest count. effects.ts rewrites the same budget when a daze lands
  // MID-turn, "so the budget the client's action bar reads tells the same story".
  const dazedStart = fresh({ move: 0, minor: 0 });
  assert.equal(standardActionAffordable(dazedStart).ok, true, 'the one action is still there');
  const dazedSpent = fresh({ move: 0, minor: 0, standard: 0 });
  assert.equal(standardActionAffordable(dazedSpent).ok, false, 'and gone once it is spent');
  assert.equal(standardActionAffordable(dazedSpent).why, NO_STANDARD_ACTION);
});

test('no published budget is silence, not a refusal', () => {
  // Not own side, or not in combat: the view carries no ActionBudget. A bar
  // that greyed on missing data would be a new kind of lie.
  for (const absent of [undefined, null]) {
    const r = standardActionAffordable(absent);
    assert.equal(r.ok, true);
    assert.equal(r.why, null);
  }
});

// ── the words are the engine's own ───────────────────────────────────────
test('both refusals are copied verbatim from canPayAction', () => {
  const engine = readFileSync(
    new URL('../../packages/shared/src/combat/engine/attack.ts', import.meta.url), 'utf8');
  assert.ok(engine.includes(`export const CHARGED_NO_ACTIONS = '${CHARGED_NO_ACTIONS}'`),
    'the charge wording drifted from the engine');
  assert.ok(engine.includes(`why: '${NO_STANDARD_ACTION}'`),
    'the no-standard-action wording drifted from the engine');
});

// ── the set is exactly the verbs the engine pays as standard ─────────────
test('every gated button is a command the engine charges a standard action for', () => {
  const commands = readFileSync(
    new URL('../../packages/shared/src/combat/engine/commands.ts', import.meta.url), 'utf8');
  const COMMAND_OF: Record<string, string> = {
    bullRush: 'BullRush', grab: 'Grab', totalDefense: 'TotalDefense',
    aidAnother: 'AidAnother', stabilize: 'Stabilize', ready: 'Ready',
    // 0.8.305 (nB5bLpMSgaiqnEA2u7DE): the Charge button sends nothing itself — it arms the drag,
    // and the drag sends the `Charge` the engine charges a standard action for. Gated on the same budget, so
    // the verb is not offered on a turn that cannot pay for it; it takes its own row below, because the
    // engine pays for it inside `chargeLegality` rather than through `actorTurnCheck`.
    charge: 'Charge',
  };
  assert.deepEqual([...STANDARD_ACTION_BUTTONS].sort(), Object.keys(COMMAND_OF).sort(),
    'the set and this table must name the same verbs');
  assert.ok(!STANDARD_ACTION_BUTTONS.has('secondWind' as never),
    'Second Wind is gated on its own computed cost, not on this set — the engine charges it '
    + 'passives.secondWindAction ?? standard, so its cost belongs to the hero');
  for (const [kind, command] of Object.entries(COMMAND_OF)) {
    const at = commands.indexOf(`case '${command}': {`);
    assert.ok(at > 0, `no engine case for ${command}`);
    const arm = commands.slice(at, at + 900);
    if (command === 'Charge') {
      // `chargeLegality` is the whole ruling, budget included — the arm delegates to it.
      assert.match(arm, /chargeLegality\(ctx, c, cmd\)/, 'the Charge arm must defer to chargeLegality');
      const movement = readFileSync(
        new URL('../../packages/shared/src/combat/engine/movement.ts', import.meta.url), 'utf8');
      // 0.8.330: the charge passes the attack flag (a standard action granted not to attack cannot pay for it).
      assert.match(movement, /canPayAction\(payerOf\(ctx, c\), 'standard'(?:, true)?\)/,
        'a charge is gated on the standard budget but the engine does not charge one');
      // 0.8.362 (Fey Charge): the charge still costs a standard action; its squares now count a teleported opening leg.
      assert.match(movement, /cost: \{ action: 'standard', squares: plan\.cost \+ teleported \}/);
      continue;
    }
    if (command === 'Stabilize') {
      // 0.8.351 (O-GRAMMAR-B, Combat Medic): the cost is `stabilizeAction(c)` — a standard action unless the trait makes
      // it a minor (engine/oGrammarBEngine.ts) — so the arm is gated on that, and the helper's default is the standard.
      assert.match(arm, /actorTurnCheck\(ctx, c, stabilizeAction\(c\)\)/, 'stabilize is gated on the standard budget but the engine does not charge one');
      const grammarB = readFileSync(new URL('../../packages/shared/src/combat/engine/oGrammarBEngine.ts', import.meta.url), 'utf8');
      assert.match(grammarB, /stabilizeAsMinor[\s\S]{0,200}'minor'[\s\S]{0,40}'standard'/, 'stabilizeAction defaults to a standard action');
      continue;
    }
    // 0.8.330: an attack verb (bull rush, grab) passes the attack flag to the same budget check.
    assert.match(arm, /actorTurnCheck\(ctx, c, 'standard'(?:, true)?\)/,
      `${kind} is gated on the standard budget but the engine does not charge one`);
  }
});

test('the Charge button arms the drag; the drag is what spends the action', () => {
  const arm = script.slice(script.indexOf("case 'charge':"), script.indexOf("case 'hide':"));
  assert.doesNotMatch(arm, /provingSend|cmd = /, 'no command from the button — the drop sends the Charge');
  assert.match(arm, /moveMode\.value = 'charge'/);
});

// ── the wiring in the bar ────────────────────────────────────────────────
const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

/** The real `add` helper out of `provingActorModel`. */
function barAdd(actions: ActionBudget | undefined, legal: { ok: boolean; why: string | null }) {
  const start = script.indexOf('  const add = (kind: ActorButtonKind');
  assert.ok(start > 0, 'the actor panel’s add() helper was not found');
  const end = script.indexOf('\n  };', start);
  assert.ok(end > start, 'the end of add() was not found');
  const body = script.slice(script.indexOf('=> {', start) + 4, end);
  const run = new Function('kind', 'label', 'cmd', 'extra', 'need', 'buttons', 'a', 'provingLegal',
    'STANDARD_ACTION_BUTTONS', 'actionAffordable',
    body.replace(/: ActorButtonKind|: string|: Command \| null|: Partial<ActorButton> = \{\}|: void|\?: 'standard' \| 'move' \| 'minor' \| 'free'/g, ''));
  return (kind: string, cmd: unknown, need?: string) => {
    const buttons: Array<{ kind: string; enabled: boolean; why: string | null }> = [];
    run(kind, 'x', cmd, {}, need, buttons, actions, () => legal, STANDARD_ACTION_BUTTONS, actionAffordable);
    return buttons[0];
  };
}

const legalYes = { ok: true, why: null };

test('bull rush and grab go dark when the standard action is gone', () => {
  // The reported case: the engine would refuse, and until now the button did
  // not say so until it was pressed.
  const add = barAdd(fresh({ standard: 0 }), legalYes);
  for (const kind of ['bullRush', 'grab']) {
    const b = add(kind, { type: 'BullRush' });
    assert.equal(b.enabled, false, `${kind} still lit`);
    assert.equal(b.why, NO_STANDARD_ACTION, `${kind} must say why in the engine's words`);
  }
});

test('a verb with a choice of target — no command to propose — is gated too', () => {
  // Several adjacent enemies: the bar has no single target yet, so it passes
  // `null` as the command and `provingLegal` is never asked. That path was the
  // other half of the bug.
  const add = barAdd(fresh({ standard: 0 }), legalYes);
  const b = add('bullRush', null);
  assert.equal(b.enabled, false);
  assert.equal(b.why, NO_STANDARD_ACTION);
});

test('with the standard action in hand, nothing changes', () => {
  const add = barAdd(fresh(), legalYes);
  for (const kind of ['bullRush', 'grab', 'totalDefense', 'aidAnother', 'stabilize', 'ready']) {
    const b = add(kind, { type: 'X' });
    assert.equal(b.enabled, true, `${kind} was correctly enabled and must stay enabled`);
    assert.equal(b.why, null);
  }
});

test('the engine’s own refusal still wins over the budget', () => {
  // A grab with no free hand is refused for that reason even on a full turn —
  // the budget check must not overwrite what the engine actually said.
  const add = barAdd(fresh(), { ok: false, why: 'a grab needs a hand free' });
  const b = add('grab', { type: 'Grab' });
  assert.equal(b.enabled, false);
  assert.equal(b.why, 'a grab needs a hand free');
});

test('verbs that are not standard actions are untouched by the budget', () => {
  // End turn, drop prone, spend an action point, delay, hide, drink a potion,
  // stand up, escape a grab — free, minor or move actions. A spent standard
  // action must not grey any of them.
  const add = barAdd(fresh({ standard: 0, move: 0, minor: 0 }), legalYes);
  for (const kind of ['endTurn', 'fallProne', 'spendAp', 'delay', 'hide', 'drinkPotion', 'standUp', 'escapeGrab', 'useConsumable', 'shortRest']) {
    const b = add(kind, { type: 'X' });
    assert.equal(b.enabled, true, `${kind} must not be gated on the standard budget`);
  }
});


// ── Second Wind: the cost is the hero's, not the verb's ──────────────────
// engine/commands.ts `secondWindCost(c) = c.passives.secondWindAction ?? 'standard'`, and the
// SecondWind case then runs `actorTurnCheck(ctx, c, swAction)` — or skips it entirely when the
// cost is free. A dwarf's Dwarven Resilience makes it a minor action.

test('secondWindCost: whatever the view published, and the printed standard when it published none', () => {
  assert.equal(secondWindCost('standard'), 'standard', 'the printed rule');
  assert.equal(secondWindCost('minor'), 'minor', 'a dwarf');
  assert.equal(secondWindCost('free'), 'free');
  assert.equal(secondWindCost(undefined), 'standard', 'a view row from before the field existed');
});

test('secondWindCost mirrors the engine’s own one-liner', () => {
  const commands = readFileSync(
    new URL('../../packages/shared/src/combat/engine/commands.ts', import.meta.url), 'utf8');
  assert.match(commands, /return c\.passives\.secondWindAction \?\? 'standard';/,
    'the engine rule this mirrors moved');
  const at = commands.indexOf("case 'SecondWind': {");
  assert.ok(at > 0);
  const arm = commands.slice(at, at + 900);
  assert.match(arm, /actorTurnCheck\(ctx, c, swAction\)/, 'the cost is what the engine charges');
  assert.match(arm, /swAction === 'free'/, 'and a free Second Wind is charged nothing at all');
  // And the view publishes that same function's result, so the seat is told the truth rather than
  // guessing it. One definition: view.ts imports the engine's own secondWindCost.
  const viewSrc = readFileSync(
    new URL('../../packages/shared/src/combat/view.ts', import.meta.url), 'utf8');
  assert.match(viewSrc, /import \{ secondWindCost \} from '\.\/engine\/commands\.js';/,
    'view.ts must use the engine’s own helper, not a second copy of the rule');
  assert.match(viewSrc, /v\.secondWindAction = secondWindCost\(c\);/, 'the view row must carry the cost');
});

test('the cost is never guessed: an absent field is the engine’s own default, not a convenience', () => {
  // The first cut of this gate took an option that returned 'minor' whenever the client could not
  // see Passives. On a seat that was ALWAYS — engineHost.state is null for the whole session on
  // every non-DM tab — so the guess was what every real player got, and it lit Second Wind for an
  // ordinary hero the engine would refuse. There is no such option any more: the view publishes
  // the cost, and the only fallback is the engine's own default, for a view row saved before the
  // field existed.
  assert.equal(secondWindCost(undefined), 'standard');
  assert.equal(secondWindCost(null), 'standard');
  const src = readFileSync(
    new URL('../../packages/client/src/components/proving/engineUi.ts', import.meta.url), 'utf8');
  assert.ok(!src.includes('passiveVisible'), 'the guess must not come back');
});

// The three seat cases the review asked for. A seat has no engine, so `legalYes` stands in for
// `propose()` answering null — which is what it does on every real player's tab.
test('SEAT, ordinary hero: attacked but not moved → Second Wind is dark, with the engine’s reason', () => {
  // The reported regression, exactly: standard spent, move and minor still in hand. The engine
  // refuses (commands.ts SecondWind → actorTurnCheck 'standard' → attack.ts 'no standard action
  // left'), so the button must too.
  const add = barAdd(fresh({ standard: 0, move: 1, minor: 1 }), legalYes);
  const b = add('secondWind', { type: 'SecondWind' }, secondWindCost('standard'));
  assert.equal(b.enabled, false, 'an ordinary hero has nothing left to pay a standard action with');
  assert.equal(b.why, NO_STANDARD_ACTION);
  const whole = barAdd(fresh(), legalYes)('secondWind', { type: 'SecondWind' }, secondWindCost('standard'));
  assert.equal(whole.enabled, true, 'and it is there on a whole turn');
});

test('SEAT, dwarf: the same budget keeps a minor-action Second Wind lit', () => {
  const add = barAdd(fresh({ standard: 0, move: 1, minor: 1 }), legalYes);
  const b = add('secondWind', { type: 'SecondWind' }, secondWindCost('minor'));
  assert.equal(b.enabled, true, 'Dwarven Resilience pays with the minor that is still in hand');
  assert.equal(b.why, null);
  // Two heroes, same budget, opposite answers — which is why a fixed fallback could not work.
  const ordinary = add('secondWind', { type: 'SecondWind' }, secondWindCost('standard'));
  assert.equal(ordinary.enabled, false, 'the same budget must answer differently for the two heroes');
  // And the dwarf's does go dark once the whole turn is spent.
  const empty = barAdd(fresh({ standard: 0, move: 0, minor: 0 }), legalYes)('secondWind', { type: 'SecondWind' }, secondWindCost('minor'));
  assert.equal(empty.enabled, false);
  assert.equal(empty.why, NO_MINOR_ACTION);
});

test('SEAT, a free Second Wind: lit on a turn with nothing left at all', () => {
  // The Stoneheart Warrior shape. The engine skips actorTurnCheck entirely for a free cost, so
  // neither an empty budget nor a charge may grey it.
  const empty = barAdd(fresh({ standard: 0, move: 0, minor: 0 }), legalYes)('secondWind', { type: 'SecondWind' }, secondWindCost('free'));
  assert.equal(empty.enabled, true);
  const charged = barAdd(fresh({ standard: 0, move: 0, minor: 0, charged: true }), legalYes)('secondWind', { type: 'SecondWind' }, secondWindCost('free'));
  assert.equal(charged.enabled, true);
});

test('the view row is what the bar reads, and VttPage reads it from the seat’s own row', () => {
  const vttSrc = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vttSrc, /const swNeed = secondWindCost\(me\.secondWindAction\);/,
    'the cost must come off the seat’s own view row');
  assert.ok(!/secondWindCost\(swPassive/.test(vttSrc), 'the engineHost guess must not come back');
});

// ── the downgrade chain the cost gate now needs ──────────────────────────
test('actionAffordable mirrors canPayAction’s downgrade chain', () => {
  // minor ← move ← standard, and a move may be paid with a standard.
  assert.equal(actionAffordable(fresh({ minor: 0 }), 'minor').ok, true, 'a move pays for a minor');
  assert.equal(actionAffordable(fresh({ minor: 0, move: 0 }), 'minor').ok, true, 'a standard pays for a minor');
  assert.equal(actionAffordable(fresh({ minor: 0, move: 0, standard: 0 }), 'minor').why, NO_MINOR_ACTION);
  assert.equal(actionAffordable(fresh({ move: 0 }), 'move').ok, true, 'a standard pays for a move');
  assert.equal(actionAffordable(fresh({ move: 0, standard: 0 }), 'move').why, NO_MOVE_ACTION);
  // A standard is never paid by anything smaller.
  assert.equal(actionAffordable(fresh({ standard: 0 }), 'standard').why, NO_STANDARD_ACTION);
  // Free costs nothing, even on a charged turn; charged refuses every paid cost.
  assert.equal(actionAffordable(fresh({ charged: true }), 'free').ok, true);
  assert.equal(actionAffordable(fresh({ charged: true }), 'minor').why, CHARGED_NO_ACTIONS);
  // An absent budget stays silent at every cost.
  for (const need of ['standard', 'move', 'minor', 'free'] as const) {
    assert.equal(actionAffordable(undefined, need).ok, true);
  }
});

test('all three refusal words are the engine’s own', () => {
  const engine = readFileSync(
    new URL('../../packages/shared/src/combat/engine/attack.ts', import.meta.url), 'utf8');
  for (const word of [NO_STANDARD_ACTION, NO_MOVE_ACTION, NO_MINOR_ACTION]) {
    assert.ok(engine.includes(`why: '${word}'`), `"${word}" drifted from canPayAction`);
  }
});

test('standardActionAffordable is still exactly the standard case', () => {
  for (const b of [fresh(), fresh({ standard: 0 }), fresh({ charged: true }), fresh({ move: 0, minor: 0 })]) {
    assert.deepEqual(standardActionAffordable(b), actionAffordable(b, 'standard'));
  }
});
