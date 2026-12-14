/**
 * The delve seat's view models (Update 1, S4 — the bar, the picker, the pool).
 *
 * These are the models the proving surfaces render: the bar list the delve
 * merges into the sheet's own cards (item powers, consumables, the temporary
 * cards a granted action puts up), the augment picker's tiers, and the pool
 * chips on the hero card. Every one is computed from the engine's spoiler-safe
 * view — never from a card's name — so a row here reads exactly what the seat
 * would see.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';

type ViewPower = import('../../packages/client/src/components/proving/engineUi.js').ViewPower;

const ui = () => import('../../packages/client/src/components/proving/engineUi.js');

/** A view power with the fields the models read; the rest is filled in. */
function vp(over: Partial<ViewPower> & { id: string; name: string }): ViewPower {
  return {
    usage: { kind: 'atWill' },
    expended: false,
    action: 'standard',
    kind: 'utility',
    usable: true,
    keywords: [],
    ...over,
  } as ViewPower;
}

// ── The bar list ─────────────────────────────────────────────────────────

test('the bar lists the engine cards the sheet has not, with their usage word', async () => {
  const { engineBarPowers } = await ui();
  // GIVEN the engine's own list: a sheet card, an item daily, a consumable, a granted card.
  const powers: ViewPower[] = [
    vp({ id: 'pw-cleave', name: 'Cleave', kind: 'attack', usage: { kind: 'encounter' } }),
    vp({ id: 'pw-bracers', name: 'Bracers of Archery', action: 'minor', usage: { kind: 'itemDaily' } }),
    vp({ id: 'pw-fire', name: "Alchemist's Fire", kind: 'attack', usage: { kind: 'consumable', charges: 1, consume: 'throw' }, usesLeft: 1 }),
    vp({ id: 'gp-1', name: "Beacon of Penance's minor", action: 'minor', granted: true, grantedLabel: 'until the end of the encounter' }),
  ];
  // WHEN the bar is built against the sheet's own card list.
  const bar = await Promise.resolve(engineBarPowers(powers, {
    sheetIds: ['pw-cleave'],
    itemDailies: { used: 0, allowed: 1 },
  }));
  // THEN the sheet card is not repeated, and every other card carries its cost line.
  assert.deepEqual(bar.map(b => b.id), ['pw-bracers', 'pw-fire', 'gp-1']);
  assert.equal(bar[0].label, 'Bracers of Archery · item daily 1/1 before a milestone');
  assert.equal(bar[0].group, 'daily');
  assert.equal(bar[1].label, "Alchemist's Fire · 1 charge");
  assert.equal(bar[1].usesLeft, 1);
  assert.equal(bar[1].consumeVerb, 'Throw');
  assert.equal(bar[2].label, "Beacon of Penance's minor · until the end of the encounter");
  assert.equal(bar[2].granted, true);
});

test('a consumable counts down on the bar and leaves it when the last charge is gone', async () => {
  const { engineBarPowers } = await ui();
  const potion = (usesLeft: number): ViewPower => vp({
    id: 'pw-potion', name: 'Potion of Vigor', action: 'minor',
    usage: { kind: 'consumable', charges: 2, consume: 'drink' }, usesLeft,
  });
  // GIVEN two charges, then one, then none.
  assert.equal(engineBarPowers([potion(2)])[0].label, 'Potion of Vigor · 2 charges');
  assert.equal(engineBarPowers([potion(1)])[0].label, 'Potion of Vigor · 1 charge');
  // THEN the spent flask is off the belt and off the bar.
  assert.deepEqual(engineBarPowers([potion(0)]), []);
});

test('the item-daily word follows the party budget, not the card', async () => {
  const { engineBarPowers } = await ui();
  const bracers = vp({ id: 'pw-bracers', name: 'Bracers of Archery', action: 'minor', usage: { kind: 'itemDaily' } });
  // GIVEN a milestone reached and one use already spent.
  const bar = engineBarPowers([bracers], { itemDailies: { used: 1, allowed: 2 } });
  // THEN the bar says what is left of the BUDGET.
  assert.equal(bar[0].usageWord, 'item daily 1/2 before a milestone');
});

// ── The consumable control ───────────────────────────────────────────────

test('a consumable that acts on its user is a control; one that attacks stays a card', async () => {
  const { consumableControls } = await ui();
  const controls = consumableControls([
    vp({ id: 'pw-potion', name: 'Potion of Vigor', action: 'minor', usage: { kind: 'consumable', charges: 2, consume: 'drink' }, usesLeft: 2 }),
    vp({ id: 'pw-fire', name: "Alchemist's Fire", kind: 'attack', usage: { kind: 'consumable', charges: 1, consume: 'throw' }, usesLeft: 1 }),
  ]);
  assert.deepEqual(controls.map(c => c.id), ['pw-potion']);
  assert.equal(controls[0].label, 'Drink Potion of Vigor (2 charges)');
  assert.match(controls[0].hint, /minor action/);
});

// ── The augment picker ───────────────────────────────────────────────────

test('0.8.331: a basic attack names its weapon, and both hands are a choice when each can make it', async () => {
  const { weaponPickerModel } = await ui();
  const rbaCard = vp({ id: 'synth-rba', name: 'Ranged Basic Attack', kind: 'attack', weapon: 'Dagger',
    weaponChoices: [{ hand: 'main', name: 'Dagger' }, { hand: 'offHand', name: 'Hand Crossbow' }] });
  // GIVEN nothing picked: the bound weapon is named and chosen.
  const model = weaponPickerModel(rbaCard, null);
  assert.equal(model?.label, 'with Dagger');
  assert.deepEqual(model?.choices.map(c => c.chosen), [true, false]);
  // WHEN the off hand is picked THEN the crossbow is.
  assert.equal(weaponPickerModel(rbaCard, 'offHand')?.label, 'with Hand Crossbow');
  // A card that names no weapon has no row; one hand only is a name with nothing to pick.
  assert.equal(weaponPickerModel(vp({ id: 'pw-cleave', name: 'Cleave' }), null), null);
  assert.deepEqual(weaponPickerModel(vp({ id: 'synth-mba', name: 'Melee Basic Attack', weapon: 'Longsword' }), null)?.choices, []);
});

test('0.8.331 (review): two weapons of one name — only the bound hand reads as chosen, never both', async () => {
  const { weaponPickerModel } = await ui();
  const twoDaggers = vp({ id: 'synth-mba', name: 'Melee Basic Attack', kind: 'attack', weapon: 'Dagger', weaponHand: 'main',
    weaponChoices: [{ hand: 'main', name: 'Dagger' }, { hand: 'offHand', name: 'Dagger' }] });
  // GIVEN nothing picked THEN only the main hand is pressed.
  assert.deepEqual(weaponPickerModel(twoDaggers, null)?.choices.map(c => c.chosen), [true, false]);
  // WHEN the off hand is picked THEN only the off hand is.
  assert.deepEqual(weaponPickerModel(twoDaggers, 'offHand')?.choices.map(c => c.chosen), [false, true]);
  // A card bound to the off hand (two short swords) starts there.
  const offBound = vp({ id: 'synth-mba', name: 'Melee Basic Attack', kind: 'attack', weapon: 'Short Sword', weaponHand: 'offHand',
    weaponChoices: [{ hand: 'main', name: 'Short Sword' }, { hand: 'offHand', name: 'Short Sword' }] });
  assert.deepEqual(weaponPickerModel(offBound, null)?.choices.map(c => c.chosen), [false, true]);
  // An older view with no hand: the first hand holding the named weapon, still only one.
  const { weaponHand: _h, ...noHand } = twoDaggers;
  assert.deepEqual(weaponPickerModel(noHand as typeof twoDaggers, null)?.choices.map(c => c.chosen), [true, false]);
});

test("the augment picker offers 0 and every printed tier, cheapest first", async () => {
  const { augmentPickerModel } = await ui();
  const mind = vp({
    id: 'pw-mind', name: 'Mind Thrust', kind: 'attack',
    usage: { kind: 'atWill', pool: 'pp' },
    augments: [{ cost: 2 }, { cost: 1 }, { cost: 4 }],
  });
  // GIVEN two power points in the pool.
  const model = augmentPickerModel(mind, { pp: 2 }, 0);
  assert.ok(model);
  assert.equal(model.pool, 'pp');
  assert.equal(model.poolLabel, 'PP');
  assert.equal(model.have, 2);
  // THEN the tiers are 0 and the printed costs, in order, with the base picked.
  assert.deepEqual(model.tiers.map(t => t.cost), [0, 1, 2, 4]);
  assert.deepEqual(model.tiers.map(t => t.label), ['As printed', 'Augment 1', 'Augment 2', 'Augment 4']);
  assert.deepEqual(model.tiers.map(t => t.enabled), [true, true, true, false]);
  assert.deepEqual(model.tiers.map(t => t.chosen), [true, false, false, false]);
});

test('a tier the pool cannot pay for is offered greyed, with the reason', async () => {
  const { augmentPickerModel } = await ui();
  const mind = vp({
    id: 'pw-mind', name: 'Mind Thrust', kind: 'attack',
    usage: { kind: 'atWill', pool: 'pp' },
    augments: [{ cost: 1 }, { cost: 4 }],
  });
  // GIVEN a pool with one point in it and the 4-point tier picked anyway.
  const model = augmentPickerModel(mind, { pp: 1 }, 4);
  assert.ok(model);
  const dear = model.tiers.find(t => t.cost === 4);
  assert.equal(dear?.enabled, false);
  assert.equal(dear?.why, 'costs 4 PP; you have 1');
  // …and the tier is still SHOWN — a player has to see what the pool is for.
  assert.equal(model.tiers.length, 3);
  // A card with no printed tiers has no picker at all.
  assert.equal(augmentPickerModel(vp({ id: 'pw-cleave', name: 'Cleave' }), { pp: 4 }), null);
});

test('0.8.330: a stance\'s granted augmentation is its own choice after the printed tiers, named by its card', async () => {
  const { augmentPickerModel } = await ui();
  const fist = vp({
    id: 'pw-fist', name: 'Iron Fist', kind: 'attack',
    usage: { kind: 'atWill', pool: 'pp' },
    augments: [{ cost: 1 }, { cost: 2 }, { cost: 1, from: 'Aspect of Living Stone' }],
  });
  // GIVEN the aspect's augmentation picked.
  const model = augmentPickerModel(fist, { pp: 3 }, 1, 'Aspect of Living Stone');
  assert.ok(model);
  assert.deepEqual(model.tiers.map(t => t.label), ['As printed', 'Augment 1', 'Augment 2', 'Augment 1 (Aspect of Living Stone)']);
  assert.deepEqual(model.tiers.map(t => t.from ?? null), [null, null, null, 'Aspect of Living Stone']);
  // THEN only the grant reads as picked — never the card's own Augment 1 beside it.
  assert.deepEqual(model.tiers.map(t => t.chosen), [false, false, false, true]);
  // …and the card's own Augment 1 is picked alone when no grant is named.
  assert.deepEqual(augmentPickerModel(fist, { pp: 3 }, 1)!.tiers.map(t => t.chosen), [false, true, false, false]);
});

// ── The pool on the hero card ────────────────────────────────────────────

test('the hero card shows a pool as "PP 4/6", and nothing when there is none', async () => {
  const { poolChips } = await ui();
  const chips = poolChips({ pp: 4 }, { pp: 6 });
  assert.equal(chips.length, 1);
  assert.equal(chips[0].label, 'PP');
  assert.equal(chips[0].value, 4);
  assert.equal(chips[0].max, 6);
  assert.match(chips[0].title, /4 of 6 left/);
  assert.deepEqual(poolChips(undefined, undefined), []);
});

// ── The move-destination window (Update 1, S5) ───────────────────────────

type MoveDecision = Extract<import('@heroic4e/shared/combat/types.js').Decision, { kind: 'moveDestination' }>;

/** A moveDestination window with the fields the banner reads. */
function moveWindow(over: Partial<MoveDecision> = {}): MoveDecision {
  return {
    id: 'dc1', kind: 'moveDestination', forId: 'pc1', moverId: 'pc1', mode: 'teleport', squares: 5,
    reason: 'Fey Step', candidates: [{ x: 4, y: 4 }], defaultChoice: 'engine',
    pending: { effect: { kind: 'teleport', squares: 5 }, actorId: 'pc1', moverId: 'pc1', rest: [] },
    ...over,
  } as MoveDecision;
}

test('the move window names the power, the mode and the reach, and lets the engine pick', async () => {
  const { moveDestinationBanner } = await ui();
  // GIVEN Fey Step's window: five squares of teleport, seven legal squares, no deferring.
  const cands = [{ x: 4, y: 2 }, { x: 5, y: 2 }, { x: 6, y: 3 }, { x: 6, y: 5 }, { x: 5, y: 6 }, { x: 4, y: 6 }, { x: 3, y: 5 }];
  const banner = moveDestinationBanner(moveWindow({ candidates: cands }), { x: 5, y: 4 });
  // THEN the title reads as the card does, and the map is where the choice is made.
  assert.equal(banner.title, 'Fey Step: teleport up to 5 squares — tap a square');
  assert.match(banner.sub, /Tap a highlighted square/);
  // 0.8.348 (D-RUNS, a user's Shadow Step): a TELEPORT's squares are many and scattered, so its banner lists no
  // coordinate buttons — the square is tapped on the map; only "Stay put" (when the mover's own square is legal) and
  // "Engine picks" remain. Here the mover's square is not a candidate, so only the engine's button is listed.
  assert.deepEqual(banner.options.map(o => o.key), ['engine']);
  // …and "Engine picks" is the primary, last.
  assert.deepEqual(banner.options[0], { key: 'engine', label: 'Engine picks', primary: true });
  // No "After the attack" — this window did not offer it.
  assert.equal(banner.options.some(o => o.key === 'defer'), false);
});

test('"After the attack" is offered only when the window says the move may wait', async () => {
  const { moveDestinationBanner } = await ui();
  // GIVEN a "before or after you attack" shift of one square.
  const banner = moveDestinationBanner(moveWindow({
    mode: 'shift', squares: 1, reason: "Ranger's Recovery", canDefer: true,
    candidates: [{ x: 5, y: 3 }, { x: 5, y: 5 }],
  }), { x: 5, y: 4 });
  assert.equal(banner.title, "Ranger's Recovery: shift up to 1 square — tap a square");
  assert.deepEqual(banner.options.map(o => o.key), ['5,3', '5,5', 'defer', 'engine']);
  assert.equal(banner.options[2].label, 'After the attack');
  assert.match(banner.sub, /after the attack/);
});

test('a window with no power name reads as a plain move, and no mover means no bearings', async () => {
  const { moveDestinationBanner } = await ui();
  // GIVEN the engine's fallback reason ("move") and no position to bear from.
  const banner = moveDestinationBanner(moveWindow({ mode: 'move', squares: 3, reason: 'move', candidates: [{ x: 1, y: 1 }] }), null);
  assert.equal(banner.title, 'Move up to 3 squares — tap a square');
  assert.equal(banner.options[0].label, 'square 1,1');
  // A fly move keeps its own word.
  assert.match(moveDestinationBanner(moveWindow({ mode: 'fly', squares: 6, reason: 'Wind Rider' })).title, /^Wind Rider: fly up to 6 squares/);
});

// ── The hero card's chips and the target card's words (Update 1, S6) ──────

type ViewCondition = import('@heroic4e/shared/combat/types.js').ViewCombatant['conditions'][number];

/** A view chip with the fields the two card models read. */
function chip(over: Partial<ViewCondition> & { id: string; kind: string; label: string }): ViewCondition {
  return { sourceId: null, durationLabel: '', ...over } as ViewCondition;
}

test('a stance is a chip the hero card can end, and it reads as the card names it', async () => {
  const { actorConditionChips } = await ui();
  // GIVEN the view's own chips: the stance the hero entered (its owner may end it as a free action)
  // and the ongoing damage they cannot.
  const chips = actorConditionChips([
    chip({ id: 'ef-1', kind: 'stance', label: 'Rain of Steel stance', durationLabel: 'until it ends', sourceId: 'pc1', canEnd: 'free' }),
    chip({ id: 'ef-2', kind: 'ongoing', label: 'Ongoing 5 fire', durationLabel: 'save ends', sourceId: 'm1' }),
  ], id => (id === 'pc1' ? 'Rilanna' : id === 'm1' ? 'Fire Beetle' : null));
  // THEN the stance carries its cost, its name and the tone of something you chose.
  assert.equal(chips[0].label, 'Rain of Steel stance');
  assert.equal(chips[0].canEnd, 'free');
  assert.equal(chips[0].tone, 'good');
  assert.equal(chips[0].sourceName, 'Rilanna');
  // …and the effect that is not the owner's to end offers no control at all.
  assert.equal(chips[1].canEnd, undefined);
  assert.equal(chips[1].tone, 'bad');
  // A clock the card leaves to its owner keeps the cost the view printed on it.
  const minor = actorConditionChips([chip({ id: 'ef-3', kind: 'custom', label: 'Affected by shade venom', canEnd: 'minor' })], () => null);
  assert.equal(minor[0].canEnd, 'minor');
  assert.equal(minor[0].tone, 'neutral');
});

test('the target card reads a restriction by what it forbids, and a labelled effect by its name', async () => {
  const { targetCardConditions } = await ui();
  // GIVEN what the view says about the creature the seat has marked.
  const words = targetCardConditions([
    chip({ id: 'ef-1', kind: 'restricted', label: "Ghoul's grasp: cannot stand up, cannot take move actions", durationLabel: 'save ends' }),
    chip({ id: 'ef-2', kind: 'custom', label: 'Affected by shade venom', durationLabel: 'until the end of your next turn' }),
    chip({ id: 'ef-3', kind: 'dazed', label: 'Dazed' }),
  ]);
  // THEN the card prints every one of them, whole and in the view's order: what a restriction forbids
  // is the reason the seat's next verb will be refused.
  assert.deepEqual(words, [
    "Ghoul's grasp: cannot stand up, cannot take move actions",
    'Affected by shade venom',
    'Dazed',
  ]);
});

// ── The companion, the summon and the conjuration (Update 1, S7) ─────────

type ViewCombatant = import('@heroic4e/shared/combat/types.js').ViewCombatant;
type ViewConjuration = import('@heroic4e/shared/combat/types.js').PlayerView['conjurations'][number];

/** A view combatant with the fields the two S7 models read. */
function vc(over: Partial<ViewCombatant> & { id: string; name: string }): ViewCombatant {
  return {
    side: 'party', controller: 'host', kind: 'monster', pos: { x: 0, y: 0, elev: 0 },
    sizeCells: 1, size: 'medium', level: 1, groupRole: 'standard', role: null,
    wound: 'healthy', bloodied: false, conditions: [],
    marks: { markedBy: null, marking: [] },
    designations: { quarryOf: null, cursedBy: [], oathOf: null, shroudsBy: [] },
    status: { dying: false, dead: false, unconscious: false, hidden: false, stable: false },
    reach: 1, speed: 6, alerted: true, isTurn: false, auras: [],
    ...over,
  } as ViewCombatant;
}

/** A conjuration as the view lists it to the owner's side. */
function vcj(over: Partial<ViewConjuration> & { id: string; label: string }): ViewConjuration {
  return { cells: ['5,5'], ownerId: 'pc1', ...over } as ViewConjuration;
}

test('a conjuration of mine and a summon of mine are chips the hero card can dismiss, at their cost', async () => {
  const { companionEndChips } = await ui();
  // GIVEN the shaman's spirit up ("or until you dismiss it as a minor action"), a sustained sphere it
  // may drop for free, another seat's spirit, and a summon of its own.
  const chips = companionEndChips({
    conjurations: [
      vcj({ id: 'cj-1', label: 'spirit companion', companion: 'spirit', attackable: true, canEnd: 'minor', canMove: { squares: 'speed', cost: 'move' } }),
      vcj({ id: 'cj-2', label: 'flaming sphere', canEnd: 'free' }),
      vcj({ id: 'cj-3', label: 'spirit companion', ownerId: 'pc2', companion: 'spirit' }),
    ],
    combatants: [
      vc({ id: 'sm-1', name: 'Fire Warrior', ownerId: 'pc1', companion: { kind: 'summon', acts: 'ownersTurn', label: 'fire warrior' } }),
      vc({ id: 'sm-2', name: 'Dead Warrior', ownerId: 'pc1', wound: 'dead', companion: { kind: 'summon', acts: 'ownersTurn' } }),
      vc({ id: 'bt-1', name: 'Bear', ownerId: 'pc1', companion: { kind: 'beast', acts: 'ownersTurn' } }),
    ],
  }, 'pc1');
  // THEN each thing of MINE that may be ended is one chip, at the cost the view printed on it; the
  // beast is not dismissable and the other seat's spirit is not mine to end.
  assert.deepEqual(chips.map(c => c.id), ['cj-1', 'cj-2', 'sm-1']);
  assert.equal(chips[0].label, 'spirit companion');
  assert.equal(chips[0].canEnd, 'minor');
  assert.equal(chips[0].endTitle, 'Dismiss spirit companion (minor action)');
  assert.equal(chips[0].kind, 'companion');
  assert.equal(chips[1].canEnd, 'free');
  assert.equal(chips[1].kind, 'conjuration');
  // …and a summon is the summoner's to dismiss as a minor action, though the view stamps no canEnd on it.
  assert.equal(chips[2].label, 'Fire Warrior');
  assert.equal(chips[2].canEnd, 'minor');
});

test("a summon's commands are a group on the bar under its name, with the standard-action command usable", async () => {
  const { companionBarGroups } = await ui();
  // GIVEN a summon of mine with the card's two special commands, and my hero's own bar beside it.
  const groups = companionBarGroups({
    combatants: [
      vc({ id: 'pc1', name: 'Rilanna', kind: 'pc', powers: [vp({ id: 'pw-cleave', name: 'Cleave' })] }),
      vc({
        id: 'sm-1', name: 'Fire Warrior', ownerId: 'pc1',
        companion: { kind: 'summon', acts: 'ownersTurn', label: 'fire warrior' },
        powers: [
          vp({ id: 'cmd-std', name: 'Fire Warrior: standard', kind: 'attack', action: 'standard' }),
          vp({ id: 'cmd-opp', name: 'Fire Warrior: opportunity', action: 'opportunity', usable: false, whyNot: 'not your turn' }),
        ],
      }),
    ],
  }, 'pc1');
  // THEN one group, headed by the creature, with the summon's own cards and their cost words.
  assert.equal(groups.length, 1);
  assert.equal(groups[0].combatantId, 'sm-1');
  assert.equal(groups[0].name, 'Fire Warrior');
  assert.equal(groups[0].kind, 'summon');
  assert.deepEqual(groups[0].powers.map(p => p.id), ['cmd-std', 'cmd-opp']);
  // The standard-action command IS the "summon command" button, and it is usable.
  assert.equal(groups[0].powers[0].usable, true);
  assert.equal(groups[0].powers[0].action, 'standard');
  assert.equal(groups[0].powers[0].label, 'Fire Warrior: standard · at-will');
  // …and the engine's own reason rides on the one that is not.
  assert.equal(groups[0].powers[1].usable, false);
  assert.equal(groups[0].powers[1].whyNot, 'not your turn');
});

test('nothing of mine acts on my turn, so the bar grows no group', async () => {
  const { companionBarGroups } = await ui();
  // GIVEN my hero, another seat's summon, a creature of mine with its OWN turn (the delve companion),
  // a dead summon of mine, and one of mine with no card at all (a familiar).
  const groups = companionBarGroups({
    combatants: [
      vc({ id: 'pc1', name: 'Rilanna', kind: 'pc', powers: [vp({ id: 'pw-cleave', name: 'Cleave' })] }),
      vc({ id: 'sm-2', name: "Someone Else's Warrior", ownerId: 'pc2', companion: { kind: 'summon', acts: 'ownersTurn' }, powers: [vp({ id: 'x', name: 'x' })] }),
      vc({ id: 'cp-1', name: 'Shield Sister', ownerId: 'pc1', companion: { kind: 'character', acts: 'ownTurn' }, powers: [vp({ id: 'y', name: 'y' })] }),
      vc({ id: 'sm-3', name: 'Dead Warrior', ownerId: 'pc1', wound: 'dead', companion: { kind: 'summon', acts: 'ownersTurn' }, powers: [vp({ id: 'z', name: 'z' })] }),
      vc({ id: 'fm-1', name: 'Rat', ownerId: 'pc1', companion: { kind: 'familiar', acts: 'ownersTurn' }, powers: [] }),
    ],
  }, 'pc1');
  assert.deepEqual(groups, []);
});

test("the delve's companion is owned by the seat that brought it and keeps its own turn", async () => {
  const { companionSetup } = await import('@heroic4e/shared/proving/companions.js');
  // GIVEN the Shield Sister seated beside the first hero.
  const comp = companionSetup('shield-sister', 5, { id: 'tok-comp', pos: { x: 3, y: 4, elev: 0 }, ownerId: 'tok-hero' });
  assert.ok(comp);
  // THEN it is an OWNED creature — the companion predicates and the seat's surfaces read that — and a
  // DMG2 companion character rolls its own initiative, so the tracker is unchanged.
  assert.equal(comp.ownerId, 'tok-hero');
  assert.equal(comp.companion?.kind, 'character');
  assert.equal(comp.companion?.acts, 'ownTurn');
  assert.equal(comp.companion?.label, 'Shield Sister');
  assert.equal(comp.side, 'party');
  assert.equal(comp.controller, 'brain');
  // With no owner named (an older call), it is seated exactly as before — no ownerId at all.
  const alone = companionSetup('war-chanter', 5, { id: 'tok-c2', pos: { x: 1, y: 1, elev: 0 } });
  assert.equal(alone?.ownerId, undefined);
  assert.equal(alone?.companion?.acts, 'ownTurn');
});
