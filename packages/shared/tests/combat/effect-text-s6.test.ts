/**
 * S6 (Update 1, Phase 6) — stances, auras, zones, conditions and durations in the grammar
 * (`shared/src/combat/effectText.ts`).
 *
 * Every row parses a spelling the compendium actually prints (the card it comes from is named beside it)
 * and asserts the `Effect` / `Predicate` / `DurationShorthand` shape the compilers and the engine build
 * against. The fail-loud contract is the same as `effect-text.test.ts`: a clause the grammar only half
 * understands returns what it could express PLUS the leftover words, never silence.
 *
 * The first blocks are the contract (written with the grammar); the blocks after them are the families'
 * spellings, added in the S6 volume stage.
 *
 * Run: npx tsx --test packages/shared/tests/combat/effect-text-s6.test.ts
 */

import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseEffectText, parseZoneText, predicateFrom, durationFrom, type EffectTextCtx } from '../../src/combat/effectText.js';
import type { Effect } from '../../src/combat/types.js';

const HIT: EffectTextCtx = { who: 'hit', sourceLabel: 'Power' };
const EFFECT: EffectTextCtx = { who: 'effect', sourceLabel: 'Power' };
const STANCE: EffectTextCtx = { who: 'effect', sourceLabel: 'Steel Unity', keywords: ['martial', 'stance'] };
const RAGE: EffectTextCtx = { who: 'effect', sourceLabel: 'Macetail', keywords: ['primal', 'rage', 'weapon'] };
const TRAIT: EffectTextCtx = { who: 'trait', sourceLabel: 'Trait' };

/** Parse and assert nothing was left unexplained. */
function clean(text: string, ctx: EffectTextCtx = EFFECT): Effect[] {
  const r = parseEffectText(text, ctx);
  assert.deepEqual(r.notAutomated, [], `unexpected notAutomated for ${JSON.stringify(text)}`);
  return r.effects;
}

function one(text: string, ctx: EffectTextCtx = EFFECT): Effect {
  const fx = clean(text, ctx);
  assert.equal(fx.length, 1, `expected exactly one effect from ${JSON.stringify(text)}, got ${JSON.stringify(fx)}`);
  return fx[0];
}

// ── The contract ──────────────────────────────────────────────────────────

describe('S6 — the stance contract: entry, the stance clock, the synthesized entry, scoped triggers', () => {
  it('"You assume the steel unity stance." (Steel Unity Strike) enters a stance by name', () => {
    assert.deepEqual(one('You assume the steel unity stance.', STANCE), { kind: 'stance', label: 'steel unity', modifiers: [], form: 'stance' });
  });

  it('"You enter the rage of the swift panther." (Swift Panther Rage) is a rage; the riders after it ride the stance clock', () => {
    const fx = clean('You enter the rage of the swift panther. Until the rage ends, you gain a +2 power bonus to speed.', RAGE);
    assert.deepEqual(fx[0], { kind: 'stance', label: 'swift panther', modifiers: [], form: 'rage' });
    assert.deepEqual(fx[1], { kind: 'modifier', modifier: { source: 'Macetail', applies: 'speed', type: 'power', value: 2 }, duration: 'stance', who: 'self' });
  });

  it('"you assume the aspect of bitter ice until the end of the encounter" (Aspect of Bitter Ice) carries a printed cap; "while in this aspect" is the stance clock', () => {
    const fx = clean('You assume the aspect of bitter ice until the end of the encounter. While in this aspect, you gain resist 5 cold.');
    assert.deepEqual(fx[0], { kind: 'stance', label: 'bitter ice', modifiers: [], form: 'aspect', duration: 'encounter' });
    assert.deepEqual(fx[1], { kind: 'resist', value: 5, type: 'cold', duration: 'stance', who: 'self' });
  });

  it('"Until the stance ends, you are slowed and gain a +2 power bonus to AC." (Defensive Stance) on a card that never says "you assume" enters the stance named by the card', () => {
    const fx = clean('Until the stance ends, you are slowed and gain a +2 power bonus to AC.', { ...STANCE, sourceLabel: 'Defensive Stance' });
    assert.deepEqual(fx[0], { kind: 'stance', label: 'defensive stance', modifiers: [], form: 'stance' });
    // pass69 finding 4 (order corrected, not behavior): "you are SLOWED and gain a +2 power bonus to AC" is now
    // split at the bare "and" before either matcher runs, so both riders land in the order the card prints them.
    // Both still ride the stance clock, which is what this test pins.
    assert.deepEqual(fx[1], { kind: 'condition', condition: 'slowed', duration: 'stance', who: 'self' });
    assert.deepEqual(fx[2], { kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'stance', who: 'self' });
  });

  it('"Until the stance ends, whenever an enemy hits you with a melee attack, it must make a saving throw or fall prone." (Silver Flame\'s Embrace) is a trigger granted for the stance', () => {
    const fx = clean('Until the stance ends, whenever an enemy hits you with a melee attack, it must make a saving throw or fall prone.', STANCE);
    assert.equal(fx[0].kind, 'stance');
    assert.deepEqual(fx[1], {
      kind: 'grantTrigger',
      trigger: { when: 'hit', who: 'enemy', filter: { attackKind: ['melee'] }, then: { effects: [{ kind: 'save', who: 'target' }, { kind: 'knockProne', who: 'target' }] }, actionCost: 'none', auto: true, label: 'Steel Unity', feature: 'steelUnity' },
      duration: 'stance', who: 'self',
    });
  });

  it('a trigger sentence with no clock of its own on a stance card rides the stance, with the action it names (Defensive Stance)', () => {
    const fx = clean('Until the stance ends, you are slowed. Whenever an enemy misses you with a melee attack, you can shift 1 square as an immediate reaction. You can end this stance as a free action.', STANCE);
    const t = fx.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger')!;
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'enemyMissesMe');
    assert.equal(t.trigger.actionCost, 'immediateReaction');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'shift', optional: true, squares: 1, who: 'self' }]);
  });

  it('"Until the rage ends, whenever you hit, you gain temporary hit points equal to your Strength modifier." (Macetail\'s Rage)', () => {
    const fx = clean('You enter the rage of the macetail behemoth. Until the rage ends, whenever you hit, you gain temporary hit points equal to your Strength modifier.', RAGE);
    assert.deepEqual(fx[0], { kind: 'stance', label: 'macetail behemoth', modifiers: [], form: 'rage' });
    assert.equal(fx[1].kind, 'grantTrigger');
    assert.deepEqual((fx[1] as Extract<Effect, { kind: 'grantTrigger' }>).trigger.then.effects, [{ kind: 'heal', asTempHp: true, ability: 'str', who: 'self' }]);
  });

  it('"You change from your humanoid form to beast form or vice versa." (Wild Shape) is a form the same power leaves', () => {
    const fx = parseEffectText('You change from your humanoid form to beast form or vice versa.', { who: 'effect', sourceLabel: 'Wild Shape', keywords: ['polymorph', 'primal'] });
    assert.deepEqual(fx.effects[0], { kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true });
  });

  it('"The stance ends." / "you then return to your normal beast form" (Primal Eagle) end the stance', () => {
    assert.deepEqual(one('The stance ends.', STANCE), { kind: 'endEffects', which: 'stance', who: 'self' });
    assert.deepEqual(one('You then return to your normal beast form.'), { kind: 'endEffects', which: 'stance', who: 'self' });
  });

  it('"if you are raging" (Pressing Strike) and "while you are in beast form" (Fleet Pursuit) are stance predicates', () => {
    assert.deepEqual(predicateFrom('you are raging'), { kind: 'self.stance', form: 'rage' });
    assert.deepEqual(predicateFrom('while you are in beast form'), { kind: 'self.stance', form: 'form', label: 'beast' });
  });
});

describe('S6 — the aura contract: the grant, its body, its clock', () => {
  it('"You activate an aura 1 that lasts until the end of the encounter. Enemies grant combat advantage and cannot shift while in the aura." (Briar Thicket)', () => {
    assert.deepEqual(one('You activate an aura 1 that lasts until the end of the encounter. Enemies grant combat advantage and cannot shift while in the aura.', { ...EFFECT, sourceLabel: 'Briar Thicket' }), {
      kind: 'aura', radius: 1, duration: 'encounter', label: 'Briar Thicket', who: 'self',
      effects: { grantCA: true, whileInside: [{ kind: 'condition', condition: 'cannotShift', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' },
    });
  });

  it('"You activate an aura 2 that lasts until the end of your next turn. You and your allies gain a +2 power bonus to AC while in the aura." (Loyal Stand) includes the owner', () => {
    const a = one('You activate an aura 2 that lasts until the end of your next turn. You and your allies gain a +2 power bonus to AC while in the aura.') as Extract<Effect, { kind: 'aura' }>;
    assert.equal(a.radius, 2);
    assert.equal(a.duration, 'eont');
    assert.deepEqual(a.effects.whileInside, [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' }]);
    assert.equal(a.effects.filters?.whileInside, 'allyOrSelf');
  });

  it('"you create an aura 1 that lasts as long as the form does" (Flowing Magma) rides the stance clock', () => {
    const fx = clean('You assume the form of living magma. In addition, you create an aura 1 that lasts as long as the form does. Any creature that ends its turn in the aura takes 5 fire damage.');
    const a = fx.find((e): e is Extract<Effect, { kind: 'aura' }> => e.kind === 'aura')!;
    assert.equal(a.duration, 'stance');
    assert.deepEqual(a.effects.onEndTurn, [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true } }]);
  });
});

describe('S6 — regeneration riders', () => {
  it('"While you are bloodied and in beast form, you have regeneration 5." (Bear Up) gates the tick on bloodied and rides the form (the review\'s finding: never a one-time test)', () => {
    assert.deepEqual(one('While you are bloodied and in beast form, you have regeneration 5.', { ...EFFECT, lineDuration: 'encounter' }), { kind: 'regeneration', amount: 5, whileBloodied: true, duration: { kind: 'stanceOf', form: 'form' }, who: 'self' });
  });

  it('"The target gains both combat advantage and a +5 bonus to damage rolls against the triggering enemy until the end of your next turn." (Shield of Vengeance) — each half gets the "against"', () => {
    const fx = clean('The target gains both combat advantage and a +5 bonus to damage rolls against the triggering enemy until the end of your next turn.', { who: 'trigger', sourceLabel: 'Power' });
    assert.deepEqual(fx, [
      { kind: 'modifier', modifier: { source: 'Power', applies: 'damage', type: 'untyped', value: 5, against:{from:'triggering'} }, duration: 'eont', who: 'target' },
      { kind: 'grantCA', duration: 'eont', who: 'triggering', to: 'ownerSide' },
    ]);
  });

  it('"you gain regeneration 5 until the end of the encounter" (River of Life)', () => {
    assert.deepEqual(one('You gain regeneration 5 until the end of the encounter.'), { kind: 'regeneration', amount: 5, duration: 'encounter', who: 'self' });
  });

  it('"Until the end of the encounter, you gain regeneration 5 while you are bloodied." (Invincible Rampage) gates the tick, not the clock', () => {
    assert.deepEqual(one('Until the end of the encounter, you gain regeneration 5 while you are bloodied.'), { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter', who: 'self' });
  });

  it('"regeneration equal to 2 + your Constitution modifier while you are bloodied" (Blood of the Wolf) adds the ability', () => {
    assert.deepEqual(one('Until the end of the encounter, you have regeneration equal to 2 + your Constitution modifier while you are bloodied.'), { kind: 'regeneration', amount: 2, ability: 'con', whileBloodied: true, duration: 'encounter', who: 'self' });
  });

  it('"The target gains regeneration 5 until the end of the encounter or until he or she is no longer bloodied." (Melora\'s Tide) holds while bloodied, capped by the encounter', () => {
    assert.deepEqual(one('The target gains regeneration 5 until the end of the encounter or until he or she is no longer bloodied.', HIT), { kind: 'regeneration', amount: 5, duration: { kind: 'while', state: 'bloodied', who: 'subject', also: 'encounter' }, who: 'target' });
  });

  it('"you have regeneration while you are bloodied. The regeneration equals 2 + your Constitution modifier." (Boundless Endurance) — the amount printed a sentence later', () => {
    const fx = clean('You assume the boundless endurance stance. Until the stance ends, you have regeneration while you are bloodied. The regeneration equals 2 + your Constitution modifier.', STANCE);
    assert.deepEqual(fx[1], { kind: 'regeneration', amount: 2, ability: 'con', whileBloodied: true, duration: 'stance', who: 'self' });
  });

  it('"while you aren\'t bloodied, you gain regeneration equal to your Wisdom modifier" (Wings of Angels) is the other gate', () => {
    assert.deepEqual(one("Until the end of the encounter, while you aren't bloodied, you gain regeneration equal to your Wisdom modifier."), { kind: 'regeneration', amount: 0, ability: 'wis', whileNotBloodied: true, duration: 'encounter', who: 'self' });
  });
});

describe('S6 — restrictions, labelled effects and the ticks hung on them', () => {
  it('"The target can\'t stand up (save ends)." (Hobble)', () => {
    assert.deepEqual(one("The target can't stand up (save ends).", HIT), { kind: 'restrict', forbids: ['standUp'], text: "can't stand up", duration: 'saveEnds', who: 'target' });
  });

  it('"the target cannot take move actions until the end of your next turn" (Compulsion) and "cannot spend action points (save ends)" (Death\'s Blade)', () => {
    assert.deepEqual(one('The target cannot take move actions until the end of your next turn.', HIT), { kind: 'restrict', forbids: ['moveActions'], text: 'cannot take move actions', duration: 'eont', who: 'target' });
    assert.deepEqual(one('The target cannot spend action points (save ends).', HIT), { kind: 'restrict', forbids: ['actionPoints'], text: 'cannot spend action points', duration: 'saveEnds', who: 'target' });
  });

  it('"You cannot be marked or slowed until the end of your next turn." (Renewed Focus) — a restriction and an immunity', () => {
    assert.deepEqual(one('You cannot be marked or slowed until the end of your next turn.'), { kind: 'restrict', forbids: ['beMarked'], immuneTo: ['slowed'], text: 'cannot be marked or slowed', duration: 'eont', who: 'self' });
  });

  it('"The target doesn\'t benefit from resistances until the end of your next turn." (Primal Element)', () => {
    assert.deepEqual(one("The target doesn't benefit from resistances until the end of your next turn.", HIT), { kind: 'restrict', forbids: ['resistances'], text: "doesn't benefit from resistances", duration: 'eont', who: 'target' });
  });

  it('"The target is affected by your shade venom (save ends)." (Shade Venom) is a labelled effect; "while affected by shade venom, … at the start of its turn" a tick granted to the target', () => {
    const fx = clean('The target is affected by your shade venom (save ends). While affected by shade venom, the target takes 5 poison damage at the start of its turn.', HIT);
    assert.deepEqual(fx[0], { kind: 'affectedBy', label: 'shade venom', duration: 'saveEnds', who: 'target' });
    assert.deepEqual(fx[1], {
      kind: 'grantTrigger',
      trigger: { when: 'startOfTurn', who: 'self', then: { effects: [{ kind: 'damage', damage: { dice: '5', type: ['poison'], auto: true }, who: 'self' }] }, actionCost: 'none', auto: true, label: 'Power', feature: 'power' },
      duration: { kind: 'while', state: 'affectedBy', who: 'subject', label: 'shade venom' }, who: 'target',
    });
  });

  it('"Until the flames end, the target takes ongoing 5 fire damage." (Flames of the Smoking Crown) names the labelled effect by its head word', () => {
    const fx = clean('The target is affected by the flames of the smoking crown (save ends). Until the flames end, the target takes ongoing 5 fire damage.', HIT);
    assert.deepEqual(fx[0], { kind: 'affectedBy', label: 'flames of the smoking crown', duration: 'saveEnds', who: 'target' });
    assert.equal(fx[1].kind, 'ongoing');
  });

  it('"while the target is affected by your thought harvest" (Thought Harvest) is a predicate', () => {
    assert.deepEqual(predicateFrom('while the target is affected by your thought harvest'), { kind: 'target.affectedBy', label: 'thought harvest' });
  });
});

describe('S6 — marks on many, marks ending, the mark\'s own clock', () => {
  it('"The mark lasts until the end of the enemy\'s next turn." (Ready to Retaliate) is the target\'s clock; "The marked condition ends on any ally within 5 squares of you." (Ringing Clarity) keeps its subject', () => {
    assert.deepEqual(clean('You mark the target. The mark lasts until the end of the enemy\'s next turn.', { ...HIT, lineDuration: 'encounter' }), [{ kind: 'mark', duration: 'eotnt', who: 'target' }]);
    assert.deepEqual(one('The marked condition ends on any ally within 5 squares of you.'), { kind: 'endEffects', which: ['marked'], who: 'oneAllyWithin5' });
  });

  it('"you mark each enemy adjacent to you until the end of your next turn" (Mark of Talons) and "each enemy within 3 squares of you" (Indomitable Battle Strike)', () => {
    assert.deepEqual(one('You mark each enemy adjacent to you until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'eachAdjacentEnemy' });
    assert.deepEqual(one('You mark each enemy within 3 squares of you until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'eachEnemyWithin3' });
  });

  it('"you mark one or two enemies adjacent to you until the end of your next turn" (Goading Maneuver) is at most two of them', () => {
    const fx = clean('1[W] + Strength modifier damage, and you shift 2 squares. In addition, you mark one or two enemies adjacent to you until the end of your next turn.', HIT);
    assert.deepEqual(fx[2], { kind: 'mark', duration: 'eont', max: 2, who: 'eachAdjacentEnemy' });
  });

  it('"The mark lasts until the end of your next turn." (Whirling Threat) retimes the mark before it', () => {
    const fx = clean('You mark the target. The mark lasts until the end of your next turn.', { ...HIT, lineDuration: 'encounter' });
    assert.deepEqual(fx, [{ kind: 'mark', duration: 'eont', who: 'target' }]);
  });

  it('"The target remains marked until you use this power against another target." (Aegis of Ensnarement) ends on the next use', () => {
    assert.deepEqual(one('The target remains marked until you use this power against another target.', HIT), { kind: 'mark', duration: { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner' }, who: 'target' });
  });

  it('"You are no longer marked." (False Bravado), "the marked condition ends" (Shed the Mark) end the mark', () => {
    assert.deepEqual(one('You are no longer marked.'), { kind: 'endEffects', which: ['marked'], who: 'self' });
    assert.deepEqual(one('The marked condition ends.'), { kind: 'endEffects', which: ['marked'], who: 'self' });
  });

  it('"The target cannot mark any targets until the end of your next turn." (Fox\'s Gambit) is a restriction', () => {
    assert.deepEqual(one('The target cannot mark any targets until the end of your next turn.', HIT), { kind: 'restrict', forbids: ['mark'], text: 'cannot mark any targets', duration: 'eont', who: 'target' });
  });
});

describe('S6 — the clocks: events, states, the printed cap, ending early', () => {
  it('"until you attack" (Forest Specter) and "until the end of the encounter or until you attack" (Oni\'s Gift)', () => {
    assert.deepEqual(durationFrom('until you attack'), { kind: 'untilEvent', event: 'attacks', who: 'owner' });
    assert.deepEqual(one('You are invisible until the end of your next turn or until you attack.'), { kind: 'condition', condition: 'invisible', duration: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'eont' }, who: 'self' });
  });

  it('"until the target moves" and "until it is attacked" are the subject\'s events; "until you fall unconscious" the owner\'s', () => {
    assert.deepEqual(durationFrom('until the target moves'), { kind: 'untilEvent', event: 'moves', who: 'subject' });
    assert.deepEqual(durationFrom('until it is attacked'), { kind: 'untilEvent', event: 'attacked', who: 'subject' });
    assert.deepEqual(durationFrom('until you fall unconscious'), { kind: 'untilEvent', event: 'unconscious', who: 'owner' });
  });

  it('"until you end it as a free action" (Brazen Assault) is the owner\'s command; "until the mark ends" (Savage Growl) a state', () => {
    assert.deepEqual(durationFrom('until the end of the encounter, or until you end it as a free action on your turn'), { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'free', also: 'encounter' });
    assert.deepEqual(durationFrom('until the mark ends'), { kind: 'while', state: 'markedBy', who: 'subject' });
  });

  it('"The target is dazed until you use this power again." rides the next use', () => {
    assert.deepEqual(one('The target is dazed until you use this power again.', HIT), { kind: 'condition', condition: 'dazed', duration: { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner' }, who: 'target' });
  });

  it('"until you use the wild shape power again" (the Form-of dailies) names the power whose use ends it; "this power" is the engine\'s to stamp', () => {
    // Phase 3 (marks): the applying power's name is stamped when the effect lands; a clock that names another power
    // keeps that name, or the stamp would make the druid's form wait for the Form-of card instead of Wild Shape.
    assert.deepEqual(durationFrom('until the end of the encounter, or until you use the wild shape power again'), { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', powerName: 'wild shape', also: 'encounter' });
    assert.deepEqual(durationFrom('until you use this power again'), { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner' });
  });

  it('"This effect ends if the target is attacked." (Soothe the Savage Beast) folds onto the timed effects before it', () => {
    const fx = clean('The target is dazed (save ends). This effect ends if the target is attacked.', HIT);
    assert.deepEqual(fx, [{ kind: 'condition', condition: 'dazed', duration: { kind: 'untilEvent', event: 'attacked', who: 'subject', also: 'saveEnds' }, who: 'target' }]);
  });

  it('"You can end the effect as a minor action." (Shed Body) folds the same way; alone it is reported, never applied to nobody', () => {
    const fx = clean('You gain resist 5 to all damage until the end of the encounter. You can end the effect as a minor action.');
    assert.deepEqual(fx, [{ kind: 'resist', value: 5, type: 'all', duration: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' }, who: 'self' }]);
    const alone = parseEffectText('You can end the effect as a minor action.', EFFECT);
    assert.deepEqual(alone.effects, []);
    assert.equal(alone.notAutomated.length, 1);
  });

  it('"The bonus lasts until the end of your next turn." (Flamespeed) retimes the bonus before it; "if successful, the effect ends" is the save itself', () => {
    const fx = clean('You gain a +2 power bonus to speed. The bonus lasts until the end of your next turn.', { ...EFFECT, lineDuration: 'encounter' });
    assert.deepEqual(fx, [{ kind: 'modifier', modifier: { source: 'Power', applies: 'speed', type: 'power', value: 2 }, duration: 'eont', who: 'self' }]);
    assert.deepEqual(clean('The target makes a saving throw. If successful, the effect ends.', HIT), [{ kind: 'save', who: 'target' }]);
  });

  it('"The target can end one effect on it that a save can end." (Hero\'s Defiance) and "the triggering effect ends on you" (Instant Escape)', () => {
    assert.deepEqual(one('The target can end one effect on it that a save can end.', HIT), { kind: 'endEffects', which: 'oneSaveEnds', who: 'target' });
    assert.deepEqual(one('The triggering effect ends on you.', { who: 'trigger', sourceLabel: 'Power' }), { kind: 'endEffects', which: 'triggering', who: 'self' });
  });

  it('save modifiers against the effect: a standing penalty (Even Hand of Justice), one on the next save (Ashes of Royal Hubris), an automatic failure (Warlord\'s Doom)', () => {
    assert.deepEqual(one('Saving throws made to end the effect take a -2 penalty.', HIT), { kind: 'saveModifier', value: -2, who: 'target' });
    assert.deepEqual(one('The target takes a -2 penalty to its next saving throw against this effect.', HIT), { kind: 'saveModifier', value: -2, once: true, who: 'target' });
    assert.deepEqual(one('The target fails its next saving throw against this effect.', HIT), { kind: 'saveModifier', failNext: true, who: 'target' });
  });
});

describe('S6 — zone prose the zone grammar lacked', () => {
  it('"You and your allies gain a +2 power bonus to AC while within the zone." (Numinous Shield) is what a creature has while inside', () => {
    assert.deepEqual(parseZoneText('You and your allies gain a +2 power bonus to AC while within the zone.', {}), {
      effects: { whileInside: [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'encounter' }], filters: { whileInside: 'allyOrSelf' }, filter: 'ally' },
      notAutomated: [],
    });
  });

  it('"you and your allies have cover while within the zone" (Nature\'s Abundance), "enemies in the zone cannot regain hit points" (Spirit Swarm), "all creatures are blinded while they are within the zone" (Furnace of Sand)', () => {
    assert.deepEqual(parseZoneText('You and your allies have cover while within the zone.', {}).effects.whileInside, [{ kind: 'condition', condition: 'cover', duration: 'encounter' }]);
    const spirits = parseZoneText('Enemies in the zone cannot regain hit points.', {});
    assert.deepEqual(spirits.effects.whileInside, [{ kind: 'condition', condition: 'noHealing', duration: 'encounter' }]);
    assert.equal(spirits.effects.filters?.whileInside, 'enemy');
    const furnace = parseZoneText('All creatures are blinded while they are within the zone.', {});
    assert.deepEqual(furnace.effects.whileInside, [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }]);
    assert.equal(furnace.effects.filters?.whileInside, 'creature');
  });

  it('"When you move, the zone moves with you, remaining centered on you." (Rapid Recovery) and "the zone moves with the target" (Conduit of Ice)', () => {
    assert.equal(parseZoneText('When you move, the zone moves with you, remaining centered on you.', {}).follows, 'self');
    assert.equal(parseZoneText('The zone moves with the target.', {}).follows, 'target');
  });

  it('"You can end the zone as a minor action." (Winter Storm) and "As a minor action, you can dismiss the zone" (Invoke the Absolute Dark)', () => {
    assert.equal(parseZoneText('You can end the zone as a minor action.', {}).endAs, 'minor');
    assert.equal(parseZoneText('As a minor action, you can dismiss the zone.', {}).endAs, 'minor');
  });

  it('"Any creature that ends its turn within the zone takes damage equal to your Charisma modifier." (Matter Dissipation) — an amount the number reader could not', () => {
    assert.deepEqual(parseZoneText('Any creature that ends its turn within the zone takes damage equal to your Charisma modifier.', {}).effects.onEndTurn, [{ kind: 'damage', damage: { ability: 'cha', type: [], auto: true } }]);
  });
});

// ── The corpus spellings (S6 rows stage) ──────────────────────────────────
// Every sentence below is printed by the card named beside it (scripts/qa-tmp/card.mjs, and the
// note patterns `scripts/qa-tmp/s6-notes.mjs <family>` counted before S6). A row asserts what the
// grammar returns TODAY; where a sentence still fails loud the row asserts the note it gets.

/** A stance card's context: the card's own name is the label the entry is synthesized from. */
const stanceCtx = (sourceLabel: string, keywords: string[] = ['stance']): EffectTextCtx =>
  ({ who: 'effect', sourceLabel, keywords });

describe('S6 — stance.entry: the corpus spellings', () => {
  it('"Until the stance ends, you gain resist 5 to all damage." (Crag of Steel) — the resist rides the synthesized entry', () => {
    const fx = clean('Until the stance ends, you gain resist 5 to all damage.', stanceCtx('Crag of Steel'));
    assert.deepEqual(fx[0], { kind: 'stance', label: 'crag of steel', modifiers: [], form: 'stance' });
    assert.deepEqual(fx[1], { kind: 'resist', value: 5, type: 'all', duration: 'stance', who: 'self' });
  });

  it('"+1 bonus to AC" (Mountain Stance Strike) and "+1 power bonus to all defenses" (Earthguard) are defence bonuses on the stance clock', () => {
    assert.deepEqual(clean('Until the stance ends, you gain a +1 bonus to AC.', stanceCtx('Mountain Stance Strike'))[1],
      { kind: 'defenseBonus', bonusType: 'untyped', value: 1, which: ['ac'], duration: 'stance', who: 'self' });
    assert.deepEqual(clean('Until the stance ends, you gain a +1 power bonus to all defenses.', stanceCtx('Earthguard', ['primal', 'stance']))[1],
      { kind: 'defenseBonus', value: 1, which: 'all', duration: 'stance', who: 'self' });
  });

  it('"a +2 power bonus to saving throws" (Higher Cause) is a save modifier, and the regeneration beside it keeps the bloodied gate', () => {
    const fx = clean('Until the stance ends, you gain a +2 power bonus to saving throws. In addition, you gain regeneration 5 while bloodied.', stanceCtx('Higher Cause', ['divine', 'healing', 'stance']));
    assert.deepEqual(fx[1], { kind: 'modifier', modifier: { source: 'Higher Cause', applies: 'save', type: 'power', value: 2 }, duration: 'stance', who: 'self' });
    assert.deepEqual(fx[2], { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'stance', who: 'self' });
  });

  it('"a +5 power bonus to Perception checks" (Sharpen the Senses) is a skill modifier on the stance clock', () => {
    assert.deepEqual(clean('Until the stance ends, you gain a +5 power bonus to Perception checks.', stanceCtx('Sharpen the Senses', ['martial', 'stance']))[1],
      { kind: 'modifier', modifier: { source: 'Sharpen the Senses', applies: 'skill', type: 'power', value: 5, skill: 'Perception' }, duration: 'stance', who: 'self' });
  });

  it('"you are slowed, but you gain cover against all attacks" (Hunker Down) — both conjuncts ride the stance, and "You can end this stance as a free action" is a no-op', () => {
    const fx = clean('Until the stance ends, you are slowed, but you gain cover against all attacks. You can end this stance as a free action.', stanceCtx('Hunker Down', ['martial', 'stance']));
    assert.deepEqual(fx, [
      { kind: 'stance', label: 'hunker down', modifiers: [], form: 'stance' },
      { kind: 'condition', condition: 'slowed', duration: 'stance', who: 'self' },
      { kind: 'condition', condition: 'cover', duration: 'stance', who: 'self' },
    ]);
  });

  it('"you grant combat advantage to all enemies, but any enemies adjacent to you grant combat advantage to your allies" (Tempting Target) is two grants with two subjects', () => {
    const fx = clean('Until the stance ends, you grant combat advantage to all enemies, but any enemies adjacent to you grant combat advantage to your allies.', stanceCtx('Tempting Target', ['healing', 'martial', 'stance']));
    assert.deepEqual(fx[1], { kind: 'grantCA', duration: 'stance', to: 'all', who: 'self' });
    assert.deepEqual(fx[2], { kind: 'grantCA', duration: 'stance', to: 'ownerSide', who: 'eachAdjacentEnemy' });
  });

  it('"Until the rage ends…" (Stone Bear Rage, Silver Phoenix Rage) synthesizes a `rage`, not a `stance`', () => {
    assert.deepEqual(clean('Until the rage ends, you gain resist 5 all.', stanceCtx('Stone Bear Rage', ['primal', 'rage']))[0],
      { kind: 'stance', label: 'stone bear rage', modifiers: [], form: 'rage' });
    assert.deepEqual(clean('Until the rage ends, you gain regeneration 5.', stanceCtx('Silver Phoenix Rage', ['primal', 'rage']))[1],
      { kind: 'regeneration', amount: 5, duration: 'stance', who: 'self' });
  });

  it('"You enter the rage of the swift panther." (Swift Panther Rage) names the rage, and the speed bonus and the granted shift follow it', () => {
    const fx = clean('You enter the rage of the swift panther. Until the rage ends, you gain a +2 bonus to speed and can shift 2 squares as a move action.', stanceCtx('Swift Panther Rage', ['primal', 'rage', 'weapon']));
    assert.deepEqual(fx[0], { kind: 'stance', label: 'swift panther', modifiers: [], form: 'rage' });
    assert.deepEqual(fx[1], { kind: 'modifier', modifier: { source: 'Swift Panther Rage', applies: 'speed', type: 'untyped', value: 2 }, duration: 'stance', who: 'self' });
    // "can shift 2 squares as a move action" under the rage is a permission the seat pays a move action for (S6
    // orchestrator: the rows stage pinned an immediate shift and named it as the wrong reading).
    assert.deepEqual(fx[2], { kind: 'grantedAction', action: 'move', effects: [{ kind: 'shift', squares: 2, who: 'self' }], duration: 'stance', who: 'self' });
  });

  it('the Augment 0 aspects ("You assume the aspect of living stone until the end of the encounter", "You then assume …") carry the printed cap', () => {
    assert.deepEqual(one('You assume the aspect of living stone until the end of the encounter.', stanceCtx('Aspect of Living Stone', ['polymorph', 'psionic'])),
      { kind: 'stance', label: 'living stone', modifiers: [], form: 'aspect', duration: 'encounter' });
    assert.deepEqual(one('You then assume the aspect of quicksilver strides until the end of the encounter.', stanceCtx('Aspect of Quicksilver Strides', ['polymorph', 'psionic'])),
      { kind: 'stance', label: 'quicksilver strides', modifiers: [], form: 'aspect', duration: 'encounter' });
  });

  it('"whenever you hit an enemy with a melee basic attack using a weapon, that enemy is slowed" (Defend the Line) is a trigger granted for the stance', () => {
    const fx = clean('You assume the defend the line stance. Until the stance ends, whenever you hit an enemy with a melee basic attack using a weapon, that enemy is slowed until the end of your next turn.', stanceCtx('Defend the Line', ['martial', 'stance']));
    const t = fx.find((e): e is Extract<Effect, { kind: 'grantTrigger' }> => e.kind === 'grantTrigger')!;
    assert.equal(t.duration, 'stance');
    assert.equal(t.trigger.when, 'hit');
    assert.equal(t.trigger.who, 'self');
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }]);
  });

  it('Rain of Steel: the start-of-turn tick reads; only "but only if you are able to make opportunity attacks" stays NOTED', () => {
    const r = parseEffectText("You assume the rain of steel stance. Until the stance ends, any enemy that starts its turn adjacent to you takes 1[W] damage, but only if you're able to make opportunity attacks.", stanceCtx('Rain of Steel', ['martial', 'stance', 'weapon']));
    assert.deepEqual(r.effects[0], { kind: 'stance', label: 'rain of steel', modifiers: [], form: 'stance' });
    const t = r.effects[1] as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(t.trigger.when, 'startOfTurn');
    assert.deepEqual(t.trigger.filter, { adjacent: true });
    assert.deepEqual(t.trigger.then.effects, [{ kind: 'damage', damage: { weaponDice: 1, type: [], auto: true }, who: 'target' }]);
    assert.deepEqual(r.notAutomated, ["only if you're able to make opportunity attacks"]);
  });

  it('"Until the stance ends, you are phasing." (Mist on the Storm) is a condition on the stance clock', () => {
    const fx = clean('Until the stance ends, you are phasing.', stanceCtx('Mist on the Storm', ['implement', 'psionic', 'stance']));
    assert.deepEqual(fx[1], { kind: 'condition', condition: 'phasing', duration: 'stance', who: 'self' });
  });
});

describe('S6 — stance.aura: the corpus spellings', () => {
  const aura = (text: string, sourceLabel: string): Extract<Effect, { kind: 'aura' }> =>
    one(text, { who: 'effect', sourceLabel }) as Extract<Effect, { kind: 'aura' }>;

  it('"You activate an aura 1 that lasts until the end of your next turn." (Fairy Dance) is the corpus\'s commonest grant — a body-less aura on `eont`', () => {
    assert.deepEqual(aura('You activate an aura 1 that lasts until the end of your next turn.', 'Fairy Dance'),
      { kind: 'aura', radius: 1, effects: {}, duration: 'eont', label: 'Fairy Dance', who: 'self' });
  });

  it('"…or until you dismiss it as a minor action" (Painful Revelations) is the owner\'s command capped by the encounter', () => {
    assert.deepEqual(aura('You activate an aura 2 that lasts until the end of the encounter or until you dismiss it as a minor action.', 'Painful Revelations').duration,
      { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' });
  });

  it('"until you end it as a minor action or until you fall unconscious" (Defender Aura) keeps the owner\'s command; "until the start of your next turn" (Light the Fire) is `sont`', () => {
    assert.deepEqual(aura('You activate an aura 1 that lasts until you end it as a minor action or until you fall unconscious.', 'Defender Aura').duration,
      // Coverage batch 2: the whole list — the owner's command, or the owner falling unconscious (it had kept the first).
      { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: { kind: 'untilEvent', event: 'unconscious', who: 'owner' } });
    assert.equal(aura('You activate an aura 1 that lasts until the start of your next turn.', 'Light the Fire').duration, 'sont');
  });

  it('"You gain an aura 2 that lasts …" (Granite Shield) is the same grant with the other verb, and the resist is what a creature has while inside', () => {
    const a = aura('You gain an aura 2 that lasts until the end of your next turn. You and your allies gain resist 5 to all damage while in the aura.', 'Granite Shield');
    assert.equal(a.radius, 2);
    assert.deepEqual(a.effects.whileInside, [{ kind: 'resist', value: 5, type: 'all', duration: 'encounter' }]);
    assert.equal(a.effects.filters?.whileInside, 'allyOrSelf');
  });

  it('"Until the end of the encounter, you gain an aura 1." (Earth-Binder) puts the clock first', () => {
    assert.deepEqual(aura('Until the end of the encounter, you gain an aura 1.', 'Earth-Binder'),
      { kind: 'aura', radius: 1, effects: {}, duration: 'encounter', label: 'Earth-Binder', who: 'self' });
  });

  it('"While in the aura, enemies cannot make opportunity attacks." (Thunder Stomp) is a `whileInside` condition filtered to enemies', () => {
    const a = aura('You activate an aura 1 that lasts until the end of your next turn. While in the aura, enemies cannot make opportunity attacks.', 'Thunder Stomp');
    assert.deepEqual(a.effects.whileInside, [{ kind: 'condition', condition: 'noOpportunityActions', duration: 'encounter', data:{opportunityAttacksOnly:true} }]);
    assert.equal(a.effects.filters?.whileInside, 'enemy');
  });

  it('"While in the aura, enemies grant combat advantage." (Brittle Frost Blade) is the aura\'s own grantCA, not a condition', () => {
    const a = aura('You activate an aura 1 that lasts until the end of the encounter. While in the aura, enemies grant combat advantage.', 'Brittle Frost Blade');
    assert.deepEqual(a.effects, { grantCA: true, filter: 'enemy' });
  });

  it('"Enemies in the aura take a -2 penalty to attack rolls." (Light of Sarifal) is the aura\'s attack penalty', () => {
    assert.deepEqual(aura('You activate an aura 1 that lasts until the end of the encounter. Enemies in the aura take a -2 penalty to attack rolls.', 'Light of Sarifal').effects,
      { attackPenalty: -2, filter: 'enemy' });
  });

  it('"Any creature that ends its turn in the aura takes 5 fire damage." (Blazing Corona) is an end-of-turn tick', () => {
    assert.deepEqual(aura('You activate an aura 1 that lasts until the end of your next turn. Any creature that ends its turn in the aura takes 5 fire damage.', 'Blazing Corona').effects.onEndTurn,
      [{ kind: 'damage', damage: { dice: '5', type: ['fire'], auto: true } }]);
  });

  it('"Creatures in the aura cannot benefit from invisibility or any concealment." (Moonfire Aura) denies concealment while inside', () => {
    const a = aura('You activate an aura 2 that lasts until the end of the encounter. Creatures in the aura cannot benefit from invisibility or any concealment.', 'Moonfire Aura');
    assert.deepEqual(a.effects.whileInside, [{ kind: 'condition', condition: 'concealmentDenied', duration: 'encounter' }]);
    assert.equal(a.effects.filters?.whileInside, 'creature');
  });

  it('"Creatures in the aura have vulnerable 5 to weapon attacks." (Killing Menace) rides the aura, with its scope', () => {
    // CORRECTED by pass69 report wYR8UhPOKysFkfPyoTG5. This was NOT EXPRESSED: the vulnerability had no field
    // for the scope the card printed, so the whole aura body was reported. The scope exists now, and an aura
    // body is the same grammar as any other rider list — the clock comes from the aura.
    const r = parseEffectText('You activate an aura 1 that lasts until the end of the encounter. Creatures in the aura have vulnerable 5 to weapon attacks.', { who: 'effect', sourceLabel: 'Killing Menace' });
    assert.equal(r.effects.length, 1);
    assert.deepEqual(r.notAutomated, []);
    const aura = r.effects[0] as Extract<Effect, { kind: 'aura' }>;
    assert.deepEqual(aura.effects.whileInside, [
      { kind: 'vulnerable', value: 5, type: 'all', scope: { attackClass: 'weapon' }, duration: 'encounter' },
    ]);
    assert.equal(aura.effects.filters?.whileInside, 'creature');
  });
});

describe('S6 — stance.regeneration: the corpus spellings', () => {
  it('"Each target gains regeneration 5 until the end of the encounter." (Bounty of Life) and "…until the end of your next turn" (Jade Rejuvenation)', () => {
    assert.deepEqual(one('Each target gains regeneration 5 until the end of the encounter.', HIT), { kind: 'regeneration', amount: 5, duration: 'encounter', who: 'target' });
    assert.deepEqual(one('Each target gains regeneration 5 until the end of your next turn.', HIT), { kind: 'regeneration', amount: 5, duration: 'eont', who: 'target' });
  });

  it('"you have regeneration 5 while you are bloodied" (Exhilarating Assault) and the clipped "while bloodied" (Divine Power) read the same gate', () => {
    assert.deepEqual(one('Until the end of the encounter, you have regeneration 5 while you are bloodied.'), { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter', who: 'self' });
    assert.deepEqual(one('Until the end of the encounter, you have regeneration 5 while bloodied.'), { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter', who: 'self' });
  });

  it('"regeneration equal to 2 + your Constitution modifier while you are bloodied" (Troll Rampage) keeps the base AND the ability', () => {
    assert.deepEqual(one('Until the end of the encounter, you gain regeneration equal to 2 + your Constitution modifier while you are bloodied.'),
      { kind: 'regeneration', amount: 2, ability: 'con', whileBloodied: true, duration: 'encounter', who: 'self' });
  });

  it('"regeneration equal to your Constitution modifier" (Regeneration Infusion) is the ability alone — base 0', () => {
    assert.deepEqual(one('The target gains regeneration equal to your Constitution modifier until the end of the encounter.', HIT),
      { kind: 'regeneration', amount: 0, ability: 'con', duration: 'encounter', who: 'target' });
  });

  it('"regeneration equal to 5 + your Strength modifier" (Wellspring of Life) and "equal to 5 + your Wisdom modifier" (Font of Life) keep both halves', () => {
    assert.deepEqual(one('In addition, you gain regeneration equal to 5 + your Strength modifier until the end of the encounter.'),
      { kind: 'regeneration', amount: 5, ability: 'str', duration: 'encounter', who: 'self' });
    assert.deepEqual(one('Each target gains regeneration equal to 5 + your Wisdom modifier until the end of the encounter.', HIT),
      { kind: 'regeneration', amount: 5, ability: 'wis', duration: 'encounter', who: 'target' });
  });

  it('"While you are in this form, you gain regeneration equal to your Constitution modifier." (Form of the Stone Sentinel) rides the form\'s clock', () => {
    const fx = clean('While you are in this form, you gain regeneration equal to your Constitution modifier.', { who: 'effect', sourceLabel: 'Form of the Stone Sentinel', keywords: ['polymorph', 'primal'] });
    assert.deepEqual(fx[0], { kind: 'stance', label: 'form of the stone sentinel', modifiers: [], form: 'form' });
    assert.deepEqual(fx[1], { kind: 'regeneration', amount: 0, ability: 'con', duration: 'stance', who: 'self' });
  });

  it('"while you\'re not bloodied" (Strength of Ayrkashna) is the other gate', () => {
    assert.deepEqual(one("Until the end of the encounter, you gain regeneration 5 while you're not bloodied."),
      { kind: 'regeneration', amount: 5, whileNotBloodied: true, duration: 'encounter', who: 'self' });
  });

  it('"until the end of the encounter or until you are no longer bloodied, whichever comes first" (Bloodied Regeneration) is a state clock capped by the encounter', () => {
    assert.deepEqual(one('You gain regeneration 5 until the end of the encounter or until you are no longer bloodied, whichever comes first.'),
      { kind: 'regeneration', amount: 5, duration: { kind: 'while', state: 'bloodied', who: 'owner', also: 'encounter' }, who: 'self' });
  });

  it('"each target gains regeneration 5 while bloodied" (Spirit\'s Regeneration) gates a target\'s tick the same way', () => {
    assert.deepEqual(one('Until the end of the encounter, each target gains regeneration 5 while bloodied.', HIT),
      { kind: 'regeneration', amount: 5, whileBloodied: true, duration: 'encounter', who: 'target' });
  });

  it('NOT EXPRESSED: "In addition, while you are bloodied, you gain regeneration 2." (Longtooth Shifting) — the gate printed BEFORE the verb, with no clock, fails loud', () => {
    const r = parseEffectText('In addition, while you are bloodied, you gain regeneration 2.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['In addition, while you are bloodied, you gain regeneration 2']);
  });
});

describe('S6 — zone.special: the corpus spellings', () => {
  it('"The zone moves with you, remaining centered on you." (Mind\'s Bitter Betrayal) and "When the target moves, the zone moves with it…" (Temple of Light)', () => {
    assert.equal(parseZoneText('The zone moves with you, remaining centered on you.', {}).follows, 'self');
    assert.equal(parseZoneText('When the target moves, the zone moves with it, remaining centered on it.', {}).follows, 'target');
  });

  it('"While within the zone, you and your allies are insubstantial." (Doorway to the Spirit World)', () => {
    const z = parseZoneText('While within the zone, you and your allies are insubstantial.', {});
    assert.deepEqual(z.effects.whileInside, [{ kind: 'condition', condition: 'insubstantial', duration: 'encounter' }]);
    assert.equal(z.effects.filters?.whileInside, 'allyOrSelf');
    assert.deepEqual(z.notAutomated, []);
  });

  it('"You and your allies gain a +1 power bonus to all defenses while within the zone." (Hallowed Circle)', () => {
    assert.deepEqual(parseZoneText('You and your allies gain a +1 power bonus to all defenses while within the zone.', {}).effects.whileInside,
      [{ kind: 'defenseBonus', value: 1, which: 'all', duration: 'encounter' }]);
  });

  it('"While within the zone, any enemy gains vulnerable 5 cold." (Winter Storm) is a vulnerability held while inside, filtered to enemies', () => {
    const z = parseZoneText('While within the zone, any enemy gains vulnerable 5 cold.', {});
    assert.deepEqual(z.effects.whileInside, [{ kind: 'vulnerable', value: 5, type: 'cold', duration: 'encounter' }]);
    assert.equal(z.effects.filters?.whileInside, 'enemy');
  });

  it('"The zone is lightly obscured." (Hail of Crystals) is the zone\'s concealment; "the area is lightly obscured" (Furnace of Sand) reads the same', () => {
    assert.deepEqual(parseZoneText('The zone is lightly obscured.', {}).effects, { concealment: true });
    assert.deepEqual(parseZoneText('The area is lightly obscured.', {}).effects, { concealment: true });
  });

  it('"Any creature that enters or moves within the zone on its turn without shifting takes damage equal to your Charisma modifier." (Hail of Crystals) is an enter tick', () => {
    assert.deepEqual(parseZoneText('Any creature that enters or moves within the zone on its turn without shifting takes damage equal to your Charisma modifier.', {}).effects.onEnter,
      [{ kind: 'damage', damage: { ability: 'cha', type: [], auto: true } }]);
  });

  it('"Any creature that enters the zone or starts its turn there takes 1d10 fire damage." (Burning Flux) is two ticks from one sentence', () => {
    const z = parseZoneText('Any creature that enters the zone or starts its turn there takes 1d10 fire damage.', {});
    assert.deepEqual(z.effects.onEnter, [{ kind: 'damage', damage: { dice: '1d10', type: ['fire'], auto: true } }]);
    assert.deepEqual(z.effects.onStartTurn, [{ kind: 'damage', damage: { dice: '1d10', type: ['fire'], auto: true } }]);
  });

  it('"Any ally who starts his or her turn within the zone regains 10 hit points." (Rapid Recovery) is a start-of-turn heal', () => {
    assert.deepEqual(parseZoneText('Any ally who starts his or her turn within the zone regains 10 hit points.', {}).effects.onStartTurn,
      [{ kind: 'heal', amount: 10 }]);
  });

  it('"You can dismiss the zone as a free action." is the free-action cost beside Winter Storm\'s minor one', () => {
    assert.equal(parseZoneText('You can dismiss the zone as a free action.', {}).endAs, 'free');
  });

  // 0.8.353 (O-GRAMMAR-E item 2) — moved by design: "cannot heal or regenerate" is the `noHealing` state while inside.
  it('"Enemies within the zone cannot heal or regenerate." (Life and Death Struggle) is noHealing while inside; "The zone ends." (Boiling Cloud Attack) fails loud', () => {
    const heal = parseZoneText('Enemies within the zone cannot heal or regenerate.', {});
    assert.deepEqual(heal.effects.whileInside, [{ kind: 'condition', condition: 'noHealing', duration: 'encounter' }]);
    assert.equal(heal.effects.filter, 'enemy');
    assert.deepEqual(heal.notAutomated, []);
    assert.deepEqual(parseZoneText('The zone ends.', {}).notAutomated, ['The zone ends']);
  });
});

describe('S6 — condition.custom: the corpus spellings', () => {
  it('"doesn\'t benefit from resistances" (Primal Element) and "cannot gain combat advantage" (Ego Crush) are enforced restrictions', () => {
    assert.deepEqual(one("The target doesn't benefit from resistances until the end of your next turn.", HIT),
      { kind: 'restrict', forbids: ['resistances'], text: "doesn't benefit from resistances", duration: 'eont', who: 'target' });
    assert.deepEqual(one('The target cannot gain combat advantage until the end of your next turn.', HIT),
      { kind: 'restrict', forbids: ['gainCA'], text: 'cannot gain combat advantage', duration: 'eont', who: 'target' });
  });

  it('"cannot fly" (Grounding Strike), "cannot charge" and "cannot use immediate actions" (Curse of the Dark Delirium) each name what they forbid', () => {
    assert.deepEqual(one('The target cannot fly until the end of your next turn.', HIT),
      { kind: 'restrict', forbids: ['fly'], text: 'cannot fly', duration: 'eont', who: 'target' });
    assert.deepEqual(one('The target cannot charge until the end of your next turn.', HIT),
      { kind: 'restrict', forbids: ['charge'], text: 'cannot charge', duration: 'eont', who: 'target' });
    assert.deepEqual(one('The target cannot use immediate actions until the end of your next turn.', HIT),
      { kind: 'restrict', forbids: ['immediateActions'], text: 'cannot use immediate actions', duration: 'eont', who: 'target' });
  });

  it('"cannot make opportunity attacks" (Far Realm\'s Gift) and "can\'t take opportunity actions" (Sensory Onslaught) are the 4e condition, not a restriction', () => {
    assert.deepEqual(one('The target cannot make opportunity attacks until the end of your next turn.', HIT),
      { kind: 'condition', condition: 'noOpportunityActions', duration: 'eont', who: 'target', data:{opportunityAttacksOnly:true} });
    assert.deepEqual(one('The target cannot take opportunity actions until the end of your next turn.', HIT),
      { kind: 'condition', condition: 'noOpportunityActions', duration: 'eont', who: 'target' });
  });

  it('"it can\'t stand up (save ends)" (Primal Wolf) and "cannot spend action points (save ends all)" (Death\'s Blade) read their own subject', () => {
    assert.deepEqual(one("It can't stand up (save ends).", HIT),
      { kind: 'restrict', forbids: ['standUp'], text: "can't stand up", duration: 'saveEnds', who: 'target' });
    assert.deepEqual(one('The target cannot spend action points (save ends all).', HIT),
      {kind:'saveGroup',conditions:[],who:'target',effects:[{ kind: 'restrict', forbids: ['actionPoints'], text: 'cannot spend action points', duration: 'saveEnds', who: 'target' }]});
  });

  it('"Until it saves, the target cannot take move actions on its turn." (Compulsion) is the save clock spelled as a prefix', () => {
    assert.deepEqual(one('Until it saves, the target cannot take move actions on its turn.', HIT),
      { kind: 'restrict', forbids: ['moveActions'], text: 'cannot take move actions', duration: 'saveEnds', who: 'target' });
  });

  it('"cannot benefit from concealment or total concealment" (Psychic Brand) and "cannot benefit from invisibility" (Moonfire) both deny concealment', () => {
    assert.deepEqual(one('Until the end of your next turn, the target cannot benefit from concealment or total concealment.', HIT),
      { kind: 'condition', condition: 'concealmentDenied', duration: 'eont', who: 'target' });
    assert.deepEqual(one('The target cannot benefit from invisibility until the end of your next turn.', HIT),
      { kind: 'condition', condition: 'concealmentDenied', duration: 'eont', who: 'target' });
  });

  it('"The target is affected by your suggestion (save ends)." (Implanted Suggestion) and "your thought interloper" (Thought Interloper) are labelled effects', () => {
    assert.deepEqual(one('The target is affected by your suggestion (save ends).', HIT), { kind: 'affectedBy', label: 'suggestion', duration: 'saveEnds', who: 'target' });
    assert.deepEqual(one('The target is affected by your thought interloper (save ends).', HIT), { kind: 'affectedBy', label: 'thought interloper', duration: 'saveEnds', who: 'target' });
  });

  it('"While subject to your thought harvest, the target cannot shift." (Thought Harvest) hangs the restriction on the label\'s clock', () => {
    assert.deepEqual(one('While subject to your thought harvest, the target cannot shift.', HIT),
      { kind: 'condition', condition: 'cannotShift', duration: { kind: 'while', state: 'affectedBy', who: 'subject', label: 'thought harvest' }, who: 'target' });
  });

  it('"You cannot be marked until the end of your next turn." (Renewed Focus, Bred for Battle) forbids being marked', () => {
    assert.deepEqual(one('You cannot be marked until the end of your next turn.'),
      { kind: 'restrict', forbids: ['beMarked'], text: 'cannot be marked', duration: 'eont', who: 'self' });
  });

  it('PARTIAL: "doesn\'t benefit from cover or concealment against your attacks" (Dawn Fire Sigil) — the denial lands, "against your attacks" stays NOTED', () => {
    const r = parseEffectText("The target doesn't benefit from cover or concealment against your attacks (save ends).", HIT);
    assert.deepEqual(r.effects, [{ kind: 'condition', condition: 'concealmentDenied', duration: 'saveEnds', who: 'target' }]);
    assert.deepEqual(r.notAutomated, ['against your attacks']);
  });

  it('NOT EXPRESSED: Renewed Focus (Augment 2) — "You are no longer immobilized, marked, or slowed, and you cannot be immobilized, marked, or slowed …" fails loud, whole', () => {
    const r = parseEffectText('You are no longer immobilized, marked, or slowed, and you cannot be immobilized, marked, or slowed until the end of your next turn.', HIT);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You are no longer immobilized, marked', 'slowed', 'you cannot be immobilized, marked', 'slowed until the end of your next turn']);
  });
});

describe('S6 — condition.durationSpecial: the corpus spellings', () => {
  it('"The target is weakened until you attack." (Forest Specter) is the OWNER\'s attack; "or until it attacks" (Fate Weaver\'s Shield) the subject\'s', () => {
    assert.deepEqual(one('The target is weakened until you attack.', HIT),
      { kind: 'condition', condition: 'weakened', duration: { kind: 'untilEvent', event: 'attacks', who: 'owner' }, who: 'target' });
    assert.deepEqual(one('The target is slowed until the end of your next turn or until it attacks.', HIT),
      { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEvent', event: 'attacks', who: 'subject', also: 'eont' }, who: 'target' });
  });

  it('"or until you dismiss it as a minor action" (Summon Shadow Serpent) and "until you end the effect as a free action" (Treetop Lurker) are the owner\'s command at its cost', () => {
    assert.deepEqual(one('You are invisible until the end of the encounter or until you dismiss it as a minor action.'),
      { kind: 'condition', condition: 'invisible', duration: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' }, who: 'self' });
    assert.deepEqual(one('You are insubstantial until the end of the encounter or until you end the effect as a free action.'),
      { kind: 'condition', condition: 'insubstantial', duration: { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'free', also: 'encounter' }, who: 'self' });
  });

  it('"or until you are knocked unconscious" (Carve Initials) caps the clock on the owner falling', () => {
    assert.deepEqual(one('You gain concealment until the end of the encounter or until you are knocked unconscious.'),
      { kind: 'condition', condition: 'concealed', duration: { kind: 'untilEvent', event: 'unconscious', who: 'owner', also: 'encounter' }, who: 'self' });
  });

  it('"until the grab ends" (Garrote Grip) and "until the mark ends" (Savage Growl) are states, not events', () => {
    assert.deepEqual(durationFrom('until the grab ends'), { kind: 'while', state: 'grabbedBy', who: 'subject' });
    assert.deepEqual(one('You have partial cover until the grab ends.'),
      { kind: 'condition', condition: 'cover', duration: { kind: 'while', state: 'grabbedBy', who: 'subject' }, who: 'self' });
  });

  it('"or until it is no longer marked by you" (Certain Justice) holds while the mark does, capped by the turn', () => {
    assert.deepEqual(one('The target grants combat advantage until the end of your next turn or until it is no longer marked by you.', HIT),
      { kind: 'grantCA', duration: { kind: 'while', state: 'markedBy', who: 'subject', also: 'eont' }, who: 'target' });
  });

  it('"or until it is attacked" (Strong-Arm Loyalty) is the subject being attacked, not attacking', () => {
    assert.deepEqual(one('The target is slowed until the end of your next turn or until it is attacked.', HIT),
      { kind: 'condition', condition: 'slowed', duration: { kind: 'untilEvent', event: 'attacked', who: 'subject', also: 'eont' }, who: 'target' });
  });

  it('"until you move" is the owner\'s move; the same reader gives the subject\'s for "until the target moves"', () => {
    assert.deepEqual(one('The target is immobilized until the end of your next turn or until you move.', HIT),
      { kind: 'condition', condition: 'immobilized', duration: { kind: 'untilEvent', event: 'moves', who: 'owner', also: 'eont' }, who: 'target' });
    assert.deepEqual(durationFrom('until the target moves'), { kind: 'untilEvent', event: 'moves', who: 'subject' });
  });

  it('NOT EXPRESSED: "until you use the secondary power" (Lesser Produce Flame) has no clock', () => {
    assert.equal(durationFrom('until you use the secondary power'), null);
    const r = parseEffectText('You are invisible until you use the secondary power.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['You are invisible until you use the secondary power']);
  });

  // pass69 finding 7 (corrected, not a behaviour this test asked for): "until the target is no longer your
  // quarry" (Commanding Confrontation, Hunter's Confrontation) WAS pinned here as having no clock. It is one —
  // a designation the engine tracks on the creature (`Combatant.designations.quarryOf` and its oath, curse and
  // shroud siblings) — and while it read as no clock, the standing bonus it bounds was folded into the attack
  // that granted it. The phrase with no designation behind it still has no clock.
  it('EXPRESSED: "until the target is no longer your quarry" is the designation clock', () => {
    assert.deepEqual(durationFrom('until the target is no longer your quarry'),
      { kind: 'while', state: 'designatedBy', who: 'subject', label: 'quarry' });
    assert.deepEqual(durationFrom('until the target is no longer your oath'),
      { kind: 'while', state: 'designatedBy', who: 'subject', label: 'oath' });
    assert.equal(durationFrom('until the target is no longer your friend'), null, 'only a designation the engine tracks');
  });
});

describe('S6 — condition.endOrTransfer: the corpus spellings', () => {
  it('"The target makes a saving throw. If successful, the effect ends." (Clarity Salts) and "On a save, the effect ends." (Mental Block) restate the save rule', () => {
    assert.deepEqual(clean('The target makes a saving throw. If successful, the effect ends.', HIT), [{ kind: 'save', who: 'target' }]);
    assert.deepEqual(clean('On a save, the effect ends.', HIT), []);
  });

  it('"Saving throws made to end the effect take a -2 penalty." (Even Hand of Justice) hangs on the condition printed before it', () => {
    assert.deepEqual(clean('The target is immobilized (save ends). Saving throws made to end the effect take a -2 penalty.', HIT), [
      { kind: 'condition', condition: 'immobilized', duration: 'saveEnds', who: 'target' },
      { kind: 'saveModifier', value: -2, who: 'target' },
    ]);
  });

  it('"a -2 penalty to the first saving throw against the effect" (Amulet of Seduction) is the once-only shape', () => {
    assert.deepEqual(one('The target takes a -2 penalty to the first saving throw against the effect.', HIT), { kind: 'saveModifier', value: -2, once: true, who: 'target' });
  });

  it('"The effect ends on you." (Basilisk\'s Boon) ends the triggering effect; a bare "The effect ends." (Shade Twin) is a restatement with nothing to end', () => {
    assert.deepEqual(one('The effect ends on you.'), { kind: 'endEffects', which: 'triggering', who: 'self' });
    assert.deepEqual(clean('The effect ends.'), []);
  });

  it('"You can end the effect and resume your normal form as a free action on your turn." (Soul of the Wolf) with nothing before it is REPORTED, never applied to nobody', () => {
    const r = parseEffectText('You can end the effect and resume your normal form as a free action on your turn.', EFFECT);
    assert.deepEqual(r.effects, []);
    assert.deepEqual(r.notAutomated, ['the effect can be ended as a free action (nothing before it to end)']);
  });

  it('DEFER: "if the target makes an attack, it takes a -2 penalty to its next saving throw" (Ashes of Royal Hubris) — the unknown timing does not apply an immediate modifier', () => {
    const r = parseEffectText('In addition, if the target makes an attack, it takes a -2 penalty to its next saving throw against this effect.', HIT);
    assert.deepEqual(r.effects, []);
    assert.ok(r.notAutomated.length);
  });

  it('DEFER: "it automatically fails its next saving throw against this effect" (Iceshard Shot) — the unknown hit condition does not apply an immediate failure', () => {
    const r = parseEffectText('If you or an ally hits the target with an attack, it automatically fails its next saving throw against this effect.', HIT);
    assert.deepEqual(r.effects, []);
    assert.ok(r.notAutomated.length);
  });
});

describe('S6 — condition.markMulti: the corpus spellings', () => {
  it('"You mark each target until the end of your next turn." (Erupting Font) and "You mark that enemy …" (Arms Master Challenge) mark the line\'s own subject', () => {
    assert.deepEqual(one('You mark each target until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'target' });
    assert.deepEqual(one('You mark that enemy until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'target' });
  });

  it('"each enemy within 5 squares of you" (Indomitable Battle Strike) and "each enemy within 3 squares of the target" (Warrior\'s Challenge) are two different crowds', () => {
    assert.deepEqual(one('You mark each enemy within 5 squares of you until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'eachEnemyWithin5' });
    assert.deepEqual(one('You mark each enemy within 3 squares of the target until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'eachEnemyWithin3OfTarget' });
  });

  it('"The target and each enemy adjacent to it are marked" (Form of the Thunderstorm Attack) is the crowd around the target', () => {
    assert.deepEqual(one('The target and each enemy adjacent to it are marked until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'eachEnemyAdjacentToTarget' });
  });

  it('"You mark each enemy you can see until the end of your next turn." (Reign of Terror) marks the line\'s targets', () => {
    assert.deepEqual(one('You mark each enemy you can see until the end of your next turn.', HIT), { kind: 'mark', duration: 'eont', who: 'target' });
  });

  it('"or until another mark supersedes this one" (Howl of Defiance) leaves the printed cap — superseding is the engine\'s own rule', () => {
    assert.deepEqual(one('You mark the target until the end of the encounter or until another mark supersedes this one.', HIT), { kind: 'mark', duration: 'encounter', who: 'target' });
  });

  it('"You are no longer marked by any enemy." (Momentary Respite) and "If you are marked, end that condition." (Ignoble Escape) both drop the mark', () => {
    assert.deepEqual(one('You are no longer marked by any enemy.'), { kind: 'endEffects', which: ['marked'], who: 'self' });
    assert.deepEqual(one('If you are marked, end that condition.'), {
      kind: 'when', predicate: { kind: 'self.has', condition: 'marked' }, then: [{ kind: 'endEffects', which: ['marked'], who: 'self' }],
    });
  });

  it('"You can mark that enemy until the end of your next turn." (Cocksure Menace) reads the same inside a trigger body', () => {
    assert.deepEqual(one('You can mark that enemy until the end of your next turn.', { who: 'trigger', sourceLabel: 'Cocksure Menace' }), { kind: 'mark', duration: 'eont', who: 'target' });
  });

  it('PARTIAL: "You are no longer marked or slowed" (Renewed Focus) drops the mark; "or slowed" stays NOTED', () => {
    const r = parseEffectText('You are no longer marked or slowed.', HIT);
    assert.deepEqual(r.effects, [{ kind: 'endEffects', which: ['marked'], who: 'self' }]);
    assert.deepEqual(r.notAutomated, ['or slowed']);
  });

  it('NOT EXPRESSED: "And then mark each enemy adjacent to you." (Mark of Talons, as its own sentence) and "No mark can supersede this one." (Carve Initials) fail loud', () => {
    const talons = parseEffectText('And then mark each enemy adjacent to you.', HIT);
    assert.deepEqual(talons.effects, []);
    assert.deepEqual(talons.notAutomated, ['And then mark each enemy adjacent to you']);
    const carve = parseEffectText('No mark can supersede this one.', HIT);
    assert.deepEqual(carve.effects, []);
    assert.deepEqual(carve.notAutomated, ['No mark can supersede this one']);
  });
});
