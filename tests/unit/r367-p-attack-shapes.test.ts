/**
 * 0.8.367 (lane P) — cPqkTY5A: "animations when attacks are made … ranged attacks have varying ranges for
 * display". The recipes by attack kind (engine/fx/attackEffects.ts), drawn in code by FxSystem: a melee swing, a ranged
 * streak whose travel grows with distance (capped), a close burst's ring / blast's cone from the attacker, an area
 * burst's ring from its origin or a wall's squares, then the impact. Colour by damage type from the site's damage-type
 * palette. Reduced = impact only; Off = nothing; a hidden attacker is never pointed at.
 *
 * Run: node --import tsx --test tests/unit/r367-p-attack-shapes.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Container } from 'pixi.js';
import {
  CRIT_GOLD, DAMAGE_FX_COLORS, DAMAGE_TYPES, PARTY_PULSE, ENEMY_PULSE, STEEL, STREAK_MAX_S, STREAK_MIN_S,
  attackAreaFromCells, attackAreaOf, attackDamageTypeOf, attackEffectSteps, attackFxBroadcast, attackFxColor, attackKindOf,
  growSeconds, noRollFormOf, noRollPowerLanding, playAttackEffect, streakSeconds, type AttackEffectInput, type AttackFxTarget, type FxStep,
} from '../../packages/client/src/engine/fx/attackEffects.ts';
import { DAMAGE_DICE_COLORS } from '../../packages/client/src/data/diceThemes.ts';
import { FxSystem, MAX_SHAPES, SHAPE_WAIT_S } from '../../packages/client/src/engine/fx/FxSystem.ts';
import { applyDamageRelay, TABLE_DM_PROMPT_KEYS } from '../../packages/client/src/utils/tableRelay.ts';

const PC = { tokenId: 'pc', hidden: false, side: 'party' as const };
const ops = (steps: FxStep[]) => steps.map(s => s.op);

test('the recipe table: kind + damage type + mode → steps', () => {
  const fire = DAMAGE_FX_COLORS.fire;
  // melee: pulse, a swing at each seen target, the impact (a typed hit flashes in the type's colour)
  assert.deepEqual(attackEffectSteps({ kind: 'melee', attacker: PC, targets: [{ tokenId: 'gob', outcome: 'hit' }], damageType: 'fire' }), [
    { op: 'pulse', tokenId: 'pc', color: PARTY_PULSE },
    { op: 'swing', from: 'pc', to: 'gob', color: fire },
    { op: 'flash', tokenId: 'gob', color: fire },
  ]);
  // ranged: a streak to each target, then each impact; untyped = steel, and the hit flash stays white
  assert.deepEqual(attackEffectSteps({ kind: 'ranged', attacker: PC, targets: [{ tokenId: 'a', outcome: 'hit' }, { tokenId: 'b', outcome: 'miss' }] }), [
    { op: 'pulse', tokenId: 'pc', color: PARTY_PULSE },
    { op: 'streak', from: 'pc', to: 'a', color: STEEL }, { op: 'streak', from: 'pc', to: 'b', color: STEEL },
    { op: 'flash', tokenId: 'a' }, { op: 'float', tokenId: 'b', text: 'miss', kind: 'miss' },
  ]);
  // close burst: a ring from the attacker; close blast: a cone over the box
  const three = [{ tokenId: 'a', outcome: 'hit' as const }, { tokenId: 'b', outcome: 'crit' as const }, { tokenId: 'c', outcome: 'miss' as const }];
  const burst = attackEffectSteps({ kind: 'close', attacker: PC, targets: three, damageType: 'thunder', area: attackAreaOf('closeBurst 1', null) });
  assert.deepEqual(burst.slice(0, 2), [
    { op: 'pulse', tokenId: 'pc', color: PARTY_PULSE },
    { op: 'ring', at: { tokenId: 'pc', size: 1 }, color: DAMAGE_FX_COLORS.thunder, reach: ['a', 'b', 'c'] },
  ]);
  assert.deepEqual(ops(burst.slice(2)), ['flash', 'flash', 'burst', 'float'], 'then the impact on all three');
  assert.deepEqual((burst[3] as { color?: number }).color, CRIT_GOLD, 'a crit is gold whatever the type');
  const box = { x: 4, y: 2, w: 3, h: 3 };
  const blast = attackEffectSteps({ kind: 'close', attacker: { ...PC, side: 'enemy' }, targets: [{ tokenId: 'a', outcome: 'hit' }], damageType: 'cold', area: { shape: 'blast', box } });
  assert.deepEqual(blast.slice(0, 2), [
    { op: 'pulse', tokenId: 'pc', color: ENEMY_PULSE },
    { op: 'cone', from: 'pc', toward: { box }, color: DAMAGE_FX_COLORS.cold, reach: ['a'] },
  ]);
  // area burst: a ring from the origin square's box; a wall: its squares; no template known → the impact alone
  const area = attackEffectSteps({ kind: 'area', attacker: PC, targets: [{ tokenId: 'a', outcome: 'hit' }], keywords: ['Arcane', 'Fire', 'Implement'], area: { shape: 'burst', box: { x: 8, y: 8, w: 5, h: 5 } } });
  assert.deepEqual(area[1], { op: 'ring', at: { box: { x: 8, y: 8, w: 5, h: 5 } }, color: fire, reach: ['a'] }, 'the Fire keyword colours it');
  const wallCells = [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }];
  assert.deepEqual(attackEffectSteps({ kind: 'area', attacker: PC, targets: [], damageType: 'radiant', area: attackAreaOf('wall 8', wallCells) })[1],
    { op: 'wall', cells: wallCells, color: DAMAGE_FX_COLORS.radiant, reach: [] });
  assert.deepEqual(ops(attackEffectSteps({ kind: 'area', attacker: PC, targets: [{ tokenId: 'a', outcome: 'hit' }] })), ['pulse', 'flash'],
    'a caller that does not know the template: the per-target impact');
  // Reduced = the impact only (no travel, no growing shapes), for every kind; Off = nothing.
  for (const kind of ['melee', 'ranged', 'close', 'area', 'other'] as const) {
    const input: AttackEffectInput = { kind, attacker: PC, targets: [{ tokenId: 'a', outcome: 'hit' }], damageType: 'acid', area: { shape: 'burst', box, size: 1 } };
    assert.deepEqual(attackEffectSteps(input, 'reduced'), [
      { op: 'pulse', tokenId: 'pc', color: PARTY_PULSE }, { op: 'flash', tokenId: 'a', color: DAMAGE_FX_COLORS.acid },
    ], `${kind}: reduced`);
    assert.deepEqual(attackEffectSteps(input, 'off'), [], `${kind}: off`);
  }
});

test('colours come from the site\'s damage-type palette (data/diceThemes.ts); the first type named wins; keywords next; else steel', () => {
  const swatches = (t: string) => {
    const c = DAMAGE_DICE_COLORS[t];
    return [c.foreground, ...(Array.isArray(c.background) ? c.background : [c.background])].map(h => parseInt(h.replace('#', ''), 16));
  };
  for (const t of DAMAGE_TYPES) assert.ok(swatches(t).includes(DAMAGE_FX_COLORS[t]), `${t} is one of its own dice swatches`);
  assert.equal(new Set(Object.values(DAMAGE_FX_COLORS)).size, DAMAGE_TYPES.length, 'ten different colours');
  assert.equal(attackDamageTypeOf('fire and radiant'), 'fire');
  assert.equal(attackDamageTypeOf('radiant and fire'), 'radiant');
  assert.equal(attackDamageTypeOf(['necrotic']), 'necrotic');
  assert.equal(attackDamageTypeOf('untyped', ['Divine', 'Radiant', 'Weapon']), 'radiant');
  assert.equal(attackDamageTypeOf('untyped', ['Martial', 'Weapon']), null);
  assert.equal(attackFxColor({ damageType: null }), STEEL);
  assert.equal(attackFxColor({ damageType: 'firebolt' }), STEEL, 'a word that only starts with a type is not that type');
});

test('a ranged streak takes longer to a farther target, within a cap; every shape is short', () => {
  assert.equal(streakSeconds(0), STREAK_MIN_S);
  assert.ok(streakSeconds(2) < streakSeconds(5) && streakSeconds(5) < streakSeconds(9), 'farther = longer');
  assert.equal(streakSeconds(20), STREAK_MAX_S);
  assert.equal(streakSeconds(99), STREAK_MAX_S);
  assert.ok(STREAK_MAX_S <= 0.3 && growSeconds(99) <= 0.3, 'the impact starts within 0.3 s');
  assert.equal(attackKindOf('wall 8'), 'area');
  assert.equal(attackKindOf('closeBurst 1'), 'close');
  assert.equal(attackKindOf('areaBurst 2'), 'area');
  assert.equal(attackKindOf('Melee weapon'), 'melee');
});

test('the hidden-attacker rule: nothing starts from or points at a token this screen may not see — the impact only', () => {
  const lurker = { tokenId: 'lurker', hidden: true, side: 'enemy' as const };
  const box = { x: 0, y: 0, w: 3, h: 3 };
  for (const kind of ['melee', 'ranged', 'close'] as const) {
    const steps = attackEffectSteps({ kind, attacker: lurker, targets: [{ tokenId: 'pc', outcome: 'hit' }], damageType: 'poison', area: { shape: kind === 'close' ? 'blast' : 'burst', box, size: 1 } });
    assert.deepEqual(steps, [{ op: 'flash', tokenId: 'pc', color: DAMAGE_FX_COLORS.poison }], `${kind}: the impact only`);
    assert.ok(!JSON.stringify(steps).includes('lurker'), `${kind}: the attacker is never named`);
  }
  // An area burst grows from its origin, not the attacker: drawn on the seen target, never naming the attacker.
  const area = attackEffectSteps({ kind: 'area', attacker: lurker, targets: [{ tokenId: 'pc', outcome: 'hit' }], area: { shape: 'burst', box } });
  assert.deepEqual(ops(area), ['ring', 'flash']);
  assert.ok(!JSON.stringify(area).includes('lurker'));
  // …and nothing at all when this screen sees neither the attacker nor any target.
  assert.deepEqual(attackEffectSteps({ kind: 'area', attacker: lurker, targets: [{ tokenId: 'imp', outcome: 'hit', hidden: true }], area: { shape: 'burst', box } }), []);
  // A target this screen may not see: no streak or swing points at it.
  const r = attackEffectSteps({ kind: 'ranged', attacker: PC, targets: [{ tokenId: 'imp', outcome: 'hit', hidden: true }, { tokenId: 'gob', outcome: 'hit' }] });
  assert.ok(!JSON.stringify(r).includes('imp'));
  assert.deepEqual(ops(r), ['pulse', 'streak', 'flash']);
  // What the DM tells every seat: a close template goes out only with an attacker the players may see.
  const out = attackFxBroadcast({ kind: 'close', attacker: { ...lurker, hidden: false }, targets: [{ tokenId: 'pc', outcome: 'hit' }], damageType: 'fire', area: { shape: 'blast', box } }, id => id === 'lurker');
  assert.deepEqual(out, { kind: 'close', attacker: null, targets: [{ tokenId: 'pc', outcome: 'hit' }], damageType: 'fire' });
});

test('templates: from the table\'s aiming (form + squares) and from the engine\'s squares', () => {
  const sq = (x0: number, y0: number, n: number) => Array.from({ length: n * n }, (_, i) => ({ x: x0 + (i % n), y: y0 + Math.floor(i / n) }));
  assert.deepEqual(attackAreaOf('areaBurst 2', sq(3, 3, 5)), { shape: 'burst', box: { x: 3, y: 3, w: 5, h: 5 } });
  assert.deepEqual(attackAreaOf('closeBlast 3', sq(6, 1, 3)), { shape: 'blast', box: { x: 6, y: 1, w: 3, h: 3 } });
  assert.deepEqual(attackAreaOf('closeBurst 2', sq(0, 0, 5)), { shape: 'burst', box: { x: 0, y: 0, w: 5, h: 5 }, size: 2 });
  assert.equal(attackAreaOf('ranged 10', [{ x: 1, y: 1 }]), null);
  assert.equal(attackAreaOf('wall 60', sq(0, 0, 8))?.cells?.length, 40, 'a wall is capped at 40 squares');
  assert.equal(attackAreaFromCells('close', sq(4, 4, 3), { x: 5, y: 5 })?.shape, 'burst', 'holds the attacker: a burst');
  assert.equal(attackAreaFromCells('close', sq(6, 4, 3), { x: 5, y: 5 })?.shape, 'blast');
  const ring = sq(4, 4, 3).filter(c => !(c.x === 5 && c.y === 5));
  assert.equal(attackAreaFromCells('close', ring, { x: 5, y: 5 })?.shape, 'burst', 'the engine leaves the attacker\'s own square out: still a burst');
  assert.equal(attackAreaFromCells('area', sq(2, 2, 3), null)?.shape, 'burst');
  assert.equal(attackAreaFromCells('area', [{ x: 1, y: 1 }, { x: 2, y: 1 }, { x: 3, y: 1 }, { x: 3, y: 2 }], null)?.shape, 'wall');
  assert.equal(attackAreaFromCells('ranged', sq(0, 0, 1), null), null);
});

test('playAttackEffect follows FxSystem\'s mode: On draws the shapes, Reduced the impact only, the player\'s switch nothing', () => {
  const calls: string[] = [];
  let mode: 'on' | 'reduced' | 'off' = 'on';
  const fx: AttackFxTarget = {
    getMode: () => mode,
    attackPulse: (id) => calls.push(`pulse ${id}`),
    hitFlash: (id) => calls.push(`flash ${id}`),
    burst: (id, k) => calls.push(`burst ${id} ${k}`),
    floatTextOverToken: (id, t) => calls.push(`float ${id} ${t}`),
    attackSwing: (a, b) => calls.push(`swing ${a}>${b}`),
    attackStreak: (a, b) => calls.push(`streak ${a}>${b}`),
    attackRing: () => calls.push('ring'),
    attackCone: () => calls.push('cone'),
    attackWall: () => calls.push('wall'),
  };
  const input: AttackEffectInput = { kind: 'ranged', attacker: PC, targets: [{ tokenId: 'gob', outcome: 'hit' }] };
  playAttackEffect(fx, input, true);
  assert.deepEqual(calls.splice(0), ['pulse pc', 'streak pc>gob', 'flash gob']);
  mode = 'reduced';
  playAttackEffect(fx, input, true);
  assert.deepEqual(calls.splice(0), ['pulse pc', 'flash gob']);
  mode = 'on';
  playAttackEffect(fx, input, false);
  assert.deepEqual(calls, [], 'attack effects off: nothing');
});

test('FxSystem: the impact waits for the streak; shapes are capped; Graphics are reused; Reduced draws no shape', () => {
  const fx = new FxSystem({ under: new Container(), over: new Container() }, 50);
  const rects: Record<string, { x: number; y: number; size: number }> = { pc: { x: 0, y: 0, size: 50 }, far: { x: 500, y: 0, size: 50 } };
  for (let i = 0; i < 10; i++) rects[`m${i}`] = { x: 100 + i * 50, y: 100, size: 50 };
  fx.setResolvers({ getTokenContainer: () => new Container(), getTokenRect: (id) => rects[id] });
  const tick = (s: number) => (fx as unknown as { update(dt: number): void }).update(s);
  fx.attackStreak('pc', 'far', STEEL);
  fx.hitFlash('far');
  assert.deepEqual(fx.activeCounts().flashes, [], 'the flash waits while the streak travels');
  assert.equal(fx.activeCounts().waiting, 1);
  tick(0.1); tick(0.1); tick(0.1); tick(0.05);
  assert.deepEqual(fx.activeCounts().flashes, ['far'], 'it lands when the streak arrives (10 squares: 0.3 s)');
  for (let i = 0; i < 20; i++) tick(0.1);
  const made = fx.activeCounts().graphics.made;
  // A 10-target burst: one ring + ten flashes; again and again — no new Graphics once the pool is warm.
  for (let round = 0; round < 3; round++) {
    playAttackEffect(fx, {
      kind: 'close', attacker: PC, targets: Array.from({ length: 10 }, (_, i) => ({ tokenId: `m${i}`, outcome: 'hit' as const })),
      damageType: 'fire', area: { shape: 'burst', size: 3 },
    }, true);
    assert.deepEqual(fx.activeCounts().shapes, ['ring'], 'one shape for the whole burst');
    for (let i = 0; i < 20; i++) tick(0.05);
  }
  const g = fx.activeCounts().graphics;
  assert.ok(g.made - made <= 12, `the first burst made at most a ring, a pulse and ten flashes (made ${g.made - made})`);
  assert.ok(g.reused >= 24, `the next two bursts reused them (${g.reused})`);
  for (let i = 0; i < MAX_SHAPES + 8; i++) fx.attackStreak('pc', `m${i % 10}`, STEEL);
  assert.equal(fx.activeCounts().shapes.length, MAX_SHAPES, 'never more than MAX_SHAPES at once');
  fx.setMode('reduced');
  assert.equal(fx.activeCounts().shapes.length, 0, 'Reduced: the shapes stop');
  fx.attackStreak('pc', 'far', STEEL);
  fx.attackRing({ tokenId: 'pc', size: 2 }, STEEL, []);
  assert.equal(fx.activeCounts().shapes.length, 0, 'Reduced: no shape starts');
  fx.hitFlash('far');
  assert.deepEqual(fx.activeCounts().flashes.includes('far'), true, 'Reduced: the impact plays at once');
});

test('FxSystem honours its line-of-sight gate: no streak from an attacker this screen cannot see, and its target is hit at once', () => {
  const fx = new FxSystem({ under: new Container(), over: new Container() }, 50);
  fx.setResolvers({ getTokenContainer: () => new Container(), getTokenRect: (id) => ({ x: id === 'lurker' ? 0 : 400, y: 0, size: 50 }) });
  fx.setLosGate(id => id !== 'lurker');
  playAttackEffect(fx, { kind: 'ranged', attacker: { tokenId: 'lurker', hidden: false, side: 'enemy' }, targets: [{ tokenId: 'pc', outcome: 'hit' }] }, true);
  const c = fx.activeCounts();
  assert.deepEqual(c.shapes, []);
  assert.deepEqual(c.pulses, []);
  assert.deepEqual(c.flashes, ['pc']);
});

test('a player\'s damage request carries the attack\'s form and template within the rules\' bounds', () => {
  const body = applyDamageRelay({
    fromUid: 'p1', fromName: 'Kael', label: 'Scorching Burst', applyTargets: [{ tokenId: 'g', damage: 7, hit: true }], damageType: 'fire',
    applyEffects: [], alwaysEffects: [], missEffects: [], attackerTokenId: 'pc',
    attackFx: { form: 'areaBurst 1', damageType: 'fire', area: { shape: 'burst', box: { x: 1, y: 1, w: 3, h: 3 } } },
  });
  assert.deepEqual(body.attackFx, { form: 'areaBurst 1', damageType: 'fire', area: { shape: 'burst', box: { x: 1, y: 1, w: 3, h: 3 } } });
  assert.ok(Object.keys(body).every(k => TABLE_DM_PROMPT_KEYS['apply-damage'].includes(k)));
  const none = applyDamageRelay({ fromUid: 'p1', fromName: 'Kael', label: 'x', applyTargets: [{ tokenId: 'g', damage: 1 }], damageType: null, applyEffects: [], alwaysEffects: [], missEffects: [], attackerTokenId: null, attackFx: null });
  assert.equal('attackFx' in none, false, 'nothing known: no key (an older rule set still accepts it)');
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /d\.attackFx\.keys\(\)\.hasOnly\(\['form', 'damageType', 'area'\]\)/);
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /if \(!\('attackFx' in relay\) \|\| \(e as \{ code\?: string \}\)\?\.code !== 'permission-denied'\) throw e;/,
    'a rule set from before 0.8.367 refuses the key: the request goes again without it');
});

// ── Fix round: powers with no attack roll; numbers that came before their shape ──

test('a power with no attack roll: drawn from its use and what the same batch did, once, never for a heal or a boon', () => {
  const side = (id: string) => (id.startsWith('pc') ? 'party' : 'enemy');
  const use = { combatantId: 'pc-wren', targetIds: ['m1'] };
  // Magic Missile: Effect damage, no attack.
  const mm = [{ type: 'PowerUsed' }, { type: 'DamageApplied', targetId: 'm1', sourceId: 'pc-wren', damageType: ['force'] }];
  assert.deepEqual(noRollPowerLanding(use, mm, side), { targetIds: ['m1'], damageType: ['force'] });
  // A power WITH an attack roll carries attackId: its AttackDeclared draws it, this never does (no double).
  assert.equal(noRollPowerLanding({ ...use, attackId: 'atk1' }, mm, side), null);
  // Damage tied to an attack (an attack power's own hit) is not a no-roll landing.
  assert.equal(noRollPowerLanding(use, [{ type: 'DamageApplied', targetId: 'm1', sourceId: 'pc-wren', attackId: 'atk1', damageType: [] }], side), null);
  // A heal on an ally, a condition on an ally (a boon): nothing.
  assert.equal(noRollPowerLanding({ combatantId: 'pc-wren', targetIds: ['pc-kael'] }, [{ type: 'Healed', targetId: 'pc-kael', sourceId: 'pc-wren' }], side), null);
  assert.equal(noRollPowerLanding({ combatantId: 'pc-wren', targetIds: ['pc-kael'] }, [{ type: 'ConditionApplied', targetId: 'pc-kael', sourceId: 'pc-wren' }], side), null);
  // A slow or a slide on a foe, with no damage: drawn.
  assert.deepEqual(noRollPowerLanding(use, [{ type: 'ConditionApplied', targetId: 'm1', sourceId: 'pc-wren' }], side), { targetIds: ['m1'], damageType: [] });
  assert.deepEqual(noRollPowerLanding(use, [{ type: 'ForcedMoved', targetId: 'm1', sourceId: 'pc-wren' }], side), { targetIds: ['m1'], damageType: [] });
  // Someone else's damage in the batch is not this use's.
  assert.equal(noRollPowerLanding(use, [{ type: 'DamageApplied', targetId: 'm1', sourceId: 'm2', damageType: ['fire'] }], side), null);
  // The user itself is never a target of its own shape.
  assert.equal(noRollPowerLanding({ combatantId: 'pc-wren', targetIds: ['pc-wren'] }, [{ type: 'DamageApplied', targetId: 'pc-wren', sourceId: 'pc-wren', damageType: [] }], side), null);
});

test('a power with no attack roll: its form → the kind and the template', () => {
  const me = { x: 5, y: 5 };
  assert.deepEqual(noRollFormOf({ kind: 'ranged' }, me, [{ x: 12, y: 5 }]), { kind: 'ranged', area: null });
  assert.deepEqual(noRollFormOf({ kind: 'melee' }, me, [{ x: 6, y: 5 }]), { kind: 'melee', area: null });
  assert.deepEqual(noRollFormOf({ kind: 'closeBurst', size: 2 }, me, [{ x: 6, y: 5 }]), { kind: 'close', area: { shape: 'burst', size: 2 } });
  assert.deepEqual(noRollFormOf({ kind: 'closeBlast', size: 3 }, me, [{ x: 6, y: 4 }, { x: 8, y: 6 }]), { kind: 'close', area: { shape: 'blast', box: { x: 6, y: 4, w: 3, h: 3 } } });
  assert.deepEqual(noRollFormOf({ kind: 'areaBurst', size: 1 }, me, [{ x: 10, y: 10 }]), { kind: 'area', area: { shape: 'burst', box: { x: 9, y: 9, w: 3, h: 3 } } });
  assert.deepEqual(noRollFormOf({ kind: 'wall' }, me, [{ x: 10, y: 10 }]), { kind: 'area', area: null });
  // No card on this seat (a monster's): beside → a swing; farther → a streak.
  assert.equal(noRollFormOf(null, me, [{ x: 6, y: 6 }]).kind, 'melee');
  assert.equal(noRollFormOf(null, me, [{ x: 9, y: 5 }]).kind, 'ranged');
  // And the recipe draws the streak, then the hit, in force cyan.
  const steps = attackEffectSteps({ kind: 'ranged', attacker: PC, targets: [{ tokenId: 'm1', outcome: 'hit' }], damageType: ['force'] });
  assert.deepEqual(ops(steps), ['pulse', 'streak', 'flash']);
  assert.equal((steps[1] as { color: number }).color, DAMAGE_FX_COLORS.force);
});

test('FxSystem: a damage number that came before its shape waits for it — bounded, and never in Reduced or Off', () => {
  const mk = () => {
    const fx = new FxSystem({ under: new Container(), over: new Container() }, 50);
    fx.setResolvers({ getTokenContainer: () => new Container(), getTokenRect: (id) => ({ x: id === 'pc' ? 0 : 500, y: 0, size: 50 }) });
    return { fx, tick: (s: number) => (fx as unknown as { update(dt: number): void }).update(s) };
  };
  // The number first, the replayed streak 0.1 s later: the number lands with the streak, not before.
  {
    const { fx, tick } = mk();
    fx.floatTextOverToken('far', '-7', 'damage', { awaitShape: true });
    assert.equal(fx.activeCounts().floats, 0, 'held');
    tick(0.1);
    fx.attackStreak('pc', 'far', STEEL);
    tick(0.05);
    assert.equal(fx.activeCounts().floats, 0, 'now riding the streak');
    tick(0.1); tick(0.1); tick(0.1);
    assert.equal(fx.activeCounts().floats, 1, 'it lands when the streak arrives');
  }
  // No shape comes (a DM's hand edit): it lands on its own after SHAPE_WAIT_S at most.
  {
    const { fx, tick } = mk();
    fx.floatTextOverToken('far', '-3', 'damage', { awaitShape: true });
    for (let t = 0; t < SHAPE_WAIT_S - 0.06; t += 0.05) tick(0.05);
    assert.equal(fx.activeCounts().floats, 0);
    tick(0.05); tick(0.05);
    assert.equal(fx.activeCounts().floats, 1, `never longer than ${SHAPE_WAIT_S} s without a shape`);
  }
  // Reduced: never held.
  {
    const { fx } = mk();
    fx.setMode('reduced');
    fx.floatTextOverToken('far', '-3', 'damage', { awaitShape: true });
    assert.equal(fx.activeCounts().floats, 1, 'Reduced: at once');
    fx.setMode('off');
    fx.floatTextOverToken('far', '-3', 'damage', { awaitShape: true });
    assert.equal(fx.activeCounts().floats, 0, 'Off: nothing');
  }
  // Switching to Reduced while one waits lets it land at once.
  {
    const { fx } = mk();
    fx.floatTextOverToken('far', '-3', 'damage', { awaitShape: true });
    fx.setMode('reduced');
    assert.equal(fx.activeCounts().floats, 1);
  }
});

test('VttPage: the engine\'s no-roll use, the by-hand card with no Attack line, and the HP watcher\'s wait are wired', () => {
  const vue = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vue, /b\.type === 'PowerUsed' && !b\.attackId/);
  assert.match(vue, /noRollPowerLanding\(b, batch,/);
  assert.equal((vue.match(/playNoRollCardFx\(power, targets,/g) ?? []).length, 2, 'the template path and the plain use');
  assert.match(vue, /'damage', \{ awaitShape: delta < 0 && prefsStore\.attackEffects \}/);
});
