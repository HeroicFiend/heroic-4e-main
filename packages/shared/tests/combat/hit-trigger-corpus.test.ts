/**
 * 0.8.318 (round 3) — one hit, one answer.
 *
 * A user watched Clever Control's damage land twice on one hit. The engine fires `hit` (and `allyHit`) in two
 * passes of every hit — the defender's window before the damage lands (phase 'interrupt') and the answer once it has
 * resolved (phase 'reaction'). Immediate actions were held to their own pass by their cost; a FREE or NO-ACTION trigger
 * was held to neither and answered both. The dispatcher now holds it to one pass (`hitPassOf` in engine/triggers.ts):
 * the reaction, or the interrupt when what it does shapes the hit (a damage reduction, hit-to-miss, a re-aim, a
 * reroll, a would-drop check).
 *
 * Corpus: every PC power in the production snapshot (2026-09-08) whose compiled card carries a free-action or
 * no-action trigger on a hit — its own Trigger line or one it grants (fixtures/hit-trigger-corpus.json, 236 cards).
 * Each trigger is installed on a hero with the scenario's conditions dropped (creature bindings, budgets, positional
 * and weapon tests — the pass it answers is the point, and those only ever narrow it), and ONE hit is swung: the hero
 * hits a monster (`who` self/any), a monster hits the hero (`who` enemy), or a monster hits the hero's ally
 * (`allyHit`). Asked in both seat modes — the engine answering, and a seat that is offered a window and declines it —
 * no trigger may answer that hit more than once.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/hit-trigger-corpus.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { compilePcPower, stageLinesFrom, companionLinesFrom } from '../../src/combat/compilePcPower.js';
import type { Effect, EncounterEvent, PowerDef, TriggerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

interface SourceRow { id: string; sourceHash: string; source: { name: string; level: number | null; className: string | null; keywords: string[]; fields: Record<string, string> } }
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/hit-trigger-corpus.json', import.meta.url), 'utf8')) as { entries: Record<string, SourceRow> };

const pick = (f: Record<string, string>, ...ks: string[]): string | null => { for (const k of ks) if (typeof f[k] === 'string' && f[k].trim()) return f[k]; return null; };

/** Compile one retained row the way the coverage audits do (a level-appropriate hero, a d8 weapon). */
function compile(row: SourceRow): PowerDef {
  const f = row.source.fields;
  const attackLine = pick(f, 'Attack', 'Primary Attack');
  const def = /\bvs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(attackLine ?? '');
  const level = row.source.level ?? 1;
  const bump = Math.min(6, 2 * Math.floor(level / 8));
  const sustain = ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].find(k => pick(f, k));
  return compilePcPower({
    id: row.id, name: row.source.name, level, usage: f._Usage ?? f['Power Usage'] ?? null, usageRaw: f._Usage ?? f['Power Usage'] ?? null,
    actionType: f['Action Type'] ?? null, attackType: f['Attack Type'] ?? null, rangeLine: f._AttackTypeDetail ?? f['Attack Type'] ?? null, type: f['Power Type'] ?? null,
    keywords: (f.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className: row.source.className,
    target: pick(f, 'Target', 'Targets', 'Primary Target'), attackLine, hitLine: pick(f, 'Hit'), missLine: pick(f, 'Miss'),
    effectLine: pick(f, 'Effect'), triggerLine: pick(f, 'Trigger'), specialLine: pick(f, 'Special'),
    requirementLine: pick(f, 'Requirement', 'Requirements'), sustainLine: sustain ? `${sustain}: ${f[sustain]}` : null,
    ...stageLinesFrom(f), ...companionLinesFrom(f),
    computedAttackBonus: attackLine ? 8 : null, computedDamageExpression: null, targetDefense: def ? def[1] : null,
  } as never, { level, abilities: { str: 18 + bump, con: 14, dex: 16, int: 14, wis: 16, cha: 14 }, weaponDieExpr: '1d8' } as never).def;
}

/** Every hit trigger a compiled card carries: its own, and every one it grants (at any depth). */
function hitTriggers(def: PowerDef): TriggerDef[] {
  const out: TriggerDef[] = [];
  const seen = new WeakSet<object>();
  const walk = (n: unknown): void => {
    if (!n || typeof n !== 'object' || seen.has(n)) return;
    seen.add(n);
    if (Array.isArray(n)) { for (const x of n) walk(x); return; }
    const o = n as Record<string, unknown>;
    if (o.kind === 'grantTrigger' && o.trigger) out.push(o.trigger as TriggerDef);
    for (const [k, v] of Object.entries(o)) {
      if (k === 'trigger' && o.kind !== 'grantTrigger' && v && typeof v === 'object' && typeof (v as TriggerDef).when === 'string') out.push(v as TriggerDef);
      walk(v);
    }
  };
  walk(def);
  return out.filter(t => (t.when === 'hit' || t.when === 'allyHit') && (t.actionCost === 'free' || t.actionCost === 'none'));
}

/** The trigger with every scenario condition met: only the pass it names (if any) is kept. */
function relaxed(t: TriggerDef, label: string): TriggerDef {
  const { filter, bodyTargetId: _b, ...rest } = t as TriggerDef & { bodyTargetId?: string };
  return { ...rest, label, ...(filter?.phase ? { filter: { phase: filter.phase } } : {}) };
}

/** Swing one hit at the trigger's owner (or with it) and count how often the trigger answered it. */
function answers(t: TriggerDef, seat: 'engine' | 'declines'): { fired: number; offered: number } {
  const label = `probe: ${t.label}`;
  const trig = relaxed(t, label);
  const heroAttack = mba(40, '1d4', { id: 'hero-mba' });
  const slam = mba(40, '1d4', { id: 'm-slam' });
  const heroFirst = t.when === 'hit' && (t.who == null || t.who === 'self' || t.who === 'any');
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: heroFirst ? 20 : 0, maxHp: 400, surges: 10, powers: [heroAttack], triggers: [trig] }),
      pc('ally', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 1, maxHp: 400, powers: [mba(5, '1d4', { id: 'ally-mba' })] }),
      monster('m', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: heroFirst ? 0 : 20, maxHp: 900, defenses: { ac: 5, fort: 5, ref: 5, will: 5 }, powers: [slam] }),
    ],
    options: { autoPlayerReactions: seat === 'engine' },
  }));
  r.start();
  r.d20(15);
  const target = t.when === 'allyHit' ? 'ally' : 'hero';
  const res = heroFirst
    ? r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['m'] })
    : r.tryDo({ type: 'Attack', actorId: 'm', powerId: 'm-slam', targetIds: [target] });
  assert.ok(res.legality.legal, `${t.label}: the probe swing was refused: ${res.legality.reasons.join('; ')}`);
  // A seat that declines every window it is offered, so a swing a window paused carries on to its later passes.
  for (let i = 0; i < 8 && r.state.pendingDecisions.length; i++) {
    const d = r.state.pendingDecisions[0];
    r.tryDo({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
  }
  const log: EncounterEvent[] = r.log;
  // The probe's own swing. A response that is itself an attack (Follow-Up Blow's melee basic attack) swings again and
  // can hit again — that is a new hit with its own answer, not this one's (a real card is spent by its first use).
  const swing = evs(log, 'AttackResolved').find(e => e.attackerId === (heroFirst ? 'hero' : 'm'))?.attackId;
  assert.ok(swing, `${t.label}: the probe swing did not resolve`);
  const fired = evs(log, 'TriggerFired').filter(e => e.label === label && e.ownerId === 'hero' && e.attackId === swing).length;
  const offered = evs(log, 'DecisionOpened').filter(e => e.decision.forId === 'hero' && (e.decision as { attackId?: string }).attackId === swing
    && ((e.decision as { options?: Array<{ label?: string }> }).options ?? []).some(o => o.label === label)).length;
  return { fired, offered };
}

const rows = Object.values(FIXTURE.entries);

describe('0.8.318 (round 3) — a free or no-action trigger answers a hit once', () => {
  // Cards a later reading deliberately turned into a note: Inverted Emotions is about the TARGET's hits, and it had
  // been firing on the ardent's own (0.8.318 review fixes) — reported now, so it answers no hit at all.
  // Coverage batch 3: the user's own hit is read WHOLE now — the creature it lands on and what it is made with — and a head
  // with a word no filter checks is not automated. These had fired on every hit, past the words they print: a charge
  // attack (Valiant Charge, Iron Wolf Charge, Storm the Deck, Dangerous Leader), an opportunity attack (Thrashing Horns,
  // Fell the Foe, Blade of Nightmares, Circle of Battle), a named weapon or power the bar's facts do not carry (Gouge Press,
  // Gythka Parry, "your shadow-wrought weapon", "your main weapon", "bear shape's / wolf shape's secondary power", "a weapon
  // attack granted by your guardian form"), a state of the victim or the user no filter holds ("that has
  // resistance to your attack's damage type", "and don't reduce it to 0 hit points", "marked by an ally", "while using a
  // shield", "when you have expended all your encounter attack powers", "multiple attack rolls … would all hit"), two events
  // in one head (an Intimidate or Thievery check "or hit"), mixed instruments ("a melee basic weapon attack or a barbarian
  // at-will weapon attack power", "a basic attack or an at-will weapon attack power"), and "an attack dealing cold, fire,
  // lightning, or thunder damage" (the hit carries no damage types). "You do NOT hit with a paladin encounter attack power"
  // (Relentless Justice) is the use that missed every target now (`missedAll`), not a hit.
  const NOTED_ON_PURPOSE = new Set(['ID_FMP_POWER_12996',
    // 0.8.357 (Track G, G-d): Gouge Press (ID_FMP_POWER_12921) and Gythka Parry (ID_FMP_POWER_12924) left this list — "You
    // hit an enemy WITH A GOUGE / WITH A GYTHKA" names the base weapon the swing is made with (`weaponName`, the weapon
    // names of vocabulary.ts).
    'ID_FMP_POWER_10244', 'ID_FMP_POWER_10945', 'ID_FMP_POWER_11096', 'ID_FMP_POWER_12204',
    'ID_FMP_POWER_14145', 'ID_FMP_POWER_14175', 'ID_FMP_POWER_14224', 'ID_FMP_POWER_14312', 'ID_FMP_POWER_14428', 'ID_FMP_POWER_15821',
    'ID_FMP_POWER_15823', 'ID_FMP_POWER_15899', 'ID_FMP_POWER_15900', 'ID_FMP_POWER_15956', 'ID_FMP_POWER_16342', 'ID_FMP_POWER_16402',
    'ID_FMP_POWER_16447', 'ID_FMP_POWER_16527', 'ID_FMP_POWER_16538', 'ID_FMP_POWER_4380', 'ID_FMP_POWER_5244',
    // 0.8.353 (O-MOVE-HEADS): Fell the Foe (ID_FMP_POWER_6597) left this list — "You hit and deal damage WITH AN OPPORTUNITY
    // ATTACK" is the owner's own hit with `filter.opportunity` + `dealtDamage` (the fact the hit carries since 0.8.342).
    // Update 2 (Track G, G-a): Thrashing Horns (ID_FMP_POWER_5668) left it too — "whenever you hit an enemy WITH AN
    // OPPORTUNITY ATTACK" is the same fact, read from the attack's adjective.
    'ID_FMP_POWER_7711', 'ID_FMP_POWER_8152', 'ID_FMP_POWER_9365', 'ID_FMP_POWER_9956',
    // (Blade of Nightmares, ID_TIV_CLASS_FEATURE_DRAGON_416-2-1-1 — "You hit an enemy with an opportunity attack" — left
    // with Thrashing Horns.)
    // Sub-step 2: a choice in the body — "you can choose to gain 5 temporary hit points or make a saving throw" — gave both.
    // 0.8.331 review (fix-grammar-1003 #2): read now as ONE branch the user picks (Cursefire Light, ID_FMP_POWER_10023, is a
    // hit trigger again).
    // Coverage batch 3b (retaliation heads): another creature's hit on the user is read whole too. "… hits you WITH AN
    // OPPORTUNITY ATTACK" (Cloak of Quills, Charging Rebuke) names a fact the hit does not carry; both had answered every hit.
    'ID_FMP_POWER_11479', 'ID_FMP_POWER_12445',
    // Sub-step 2 (the ally as the victim): "when any enemy hits THAT ALLY" (Storm Guardian Spirit) names the ally the power
    // chose, which no filter can pick out from the power's target; it had read as the enemy hitting the USER.
    'ID_FMP_POWER_3879']);
  it('the corpus is the retained snapshot: 236 cards, each compiling to at least one such trigger (bar the ones noted on purpose)', () => {
    assert.equal(rows.length, 236);
    let triggers = 0;
    for (const row of rows) {
      const n = hitTriggers(compile(row)).length;
      if (NOTED_ON_PURPOSE.has(row.id)) { assert.equal(n, 0, `${row.source.name} is noted, not a hit trigger`); continue; }
      assert.ok(n > 0, `${row.source.name} (${row.id}) no longer compiles a free/no-action hit trigger`);
      triggers += n;
    }
    assert.ok(triggers >= 236 - NOTED_ON_PURPOSE.size, `${triggers} triggers`);
  });

  for (const seat of ['engine', 'declines'] as const) {
    it(`no hit trigger in the corpus answers one hit twice (${seat === 'engine' ? 'the engine answers' : 'a seat offered a window declines it'})`, () => {
      const twice: string[] = [];
      const silent: string[] = [];
      let total = 0;
      for (const row of rows) {
        for (const t of hitTriggers(compile(row))) {
          total += 1;
          const { fired, offered } = answers(t, seat);
          const n = seat === 'engine' ? fired : fired + offered;
          const name = `${row.source.name} [${t.when}/${t.who ?? 'self'}/${t.actionCost}]`;
          if (n > 1) twice.push(`${name} ×${n}`);
          // Not vacuous: with its conditions met, every trigger answers the probe hit — except a response that can do
          // nothing (never a candidate — `isEmptyResponse`), and an attack offered to a seat that the rules refuse on
          // the spot (the probe hero holds no shield, second weapon or beast form — `offeredAttackRefusal`).
          const empty = !t.then.power && !t.then.usePower && !(t.then.effects ?? []).length && !t.then.extraDamage && !t.interruptEffect;
          const refusedOffer = seat === 'declines' && !!t.then.power?.attack;
          if (n === 0 && !empty && !refusedOffer) silent.push(name);
        }
      }
      assert.deepEqual(twice, [], `answered one hit more than once:\n${twice.join('\n')}`);
      assert.deepEqual(silent, [], `never answered the probe hit:\n${silent.join('\n')}`);
      assert.ok(total >= 236 - NOTED_ON_PURPOSE.size, `${total} triggers`);
    });
  }
});

describe('0.8.318 (round 3) — which pass', () => {
  /** A monster's 10-damage slam at the hero, who holds `trigger`. */
  function slamAt(trigger: TriggerDef, seat: 'engine' | 'declines' = 'engine') {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, triggers: [trigger] }),
        monster('m', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [mba(40, '10', { id: 'm-slam' })] }),
      ],
      options: { autoPlayerReactions: seat === 'engine' },
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'm', powerId: 'm-slam', targetIds: ['hero'] });
    return { r, events };
  }
  const hurt: Effect = { kind: 'damage', who: 'target', damage: { dice: '3', type: [] } } as never;

  it('a rider on the hit answers once, after the hit\'s damage has landed', () => {
    // "Whenever an enemy hits you, it takes 3 damage" (no action): once, and after the slam's 10.
    const { r, events } = slamAt({ when: 'hit', who: 'enemy', actionCost: 'none', label: 'Thorns', then: { effects: [hurt] } });
    const fired = events.findIndex(e => e.body.type === 'TriggerFired' && e.body.label === 'Thorns');
    const slam = events.findIndex(e => e.body.type === 'DamageApplied' && e.body.targetId === 'hero');
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === 'Thorns').length, 1, 'answered once');
    assert.ok(slam >= 0 && fired > slam, 'after the damage');
    assert.equal(r.at('m').hp, 97, 'the attacker took the 3 once');
    assert.equal(r.at('hero').hp, 90);
  });

  it('a free-action reduction of the triggering damage answers the defender\'s window, once', () => {
    // A Scattering of Petals' shape: "Free Action … Trigger: an enemy hits you … reduce the damage by 5".
    const { r, events } = slamAt({ when: 'hit', who: 'enemy', actionCost: 'free', label: 'Petals', then: { effects: [{ kind: 'reduceDamage', amount: 5 } as never] } });
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === 'Petals').length, 1);
    assert.equal(r.at('hero').hp, 95, '10 − 5');
  });

  it('a seat is offered a free-action rider on its own hit once, after the hit', () => {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 100, powers: [mba(40, '10', { id: 'hero-mba' })],
          triggers: [{ when: 'hit', who: 'self', actionCost: 'free', label: 'Follow-up', then: { effects: [hurt] } }] }),
        monster('m', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100 }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'hero-mba', targetIds: ['m'] });
    const opened = evs(events, 'DecisionOpened').filter(e => e.decision.forId === 'hero');
    assert.equal(opened.length, 1, 'one window');
    assert.equal(opened[0].decision.kind, 'reaction', 'the answer after the hit, not the defender\'s hit window');
    assert.equal(r.at('m').hp, 90, 'the swing resolved; the rider waits for the seat');
  });
});
