/**
 * Replay parity — recorded prod combat logs replayed through the 4e
 * Encounter Engine (ENCOUNTER-ENGINE-PLAN §3.19).
 *
 * For every recorded attack roll the harness rebuilds the smallest
 * encounter that can reproduce it — one attacker whose power carries the
 * RECORDED attack bonus, one target whose recorded defense is the only
 * thing standing in the way — forces the recorded d20 through
 * scriptedRng, executes the Attack, and compares the engine's
 * AttackResolved with what the table logged. Where the record also
 * carries the damage-intake chain, the chain is re-derived: the recorded
 * steps say what resist / vulnerable / halving / temp HP the target had,
 * so the engine gets exactly those and its DamageApplied.intake must
 * reproduce the recorded deltas and the final hit-point loss.
 *
 * It proves ONE thing, precisely: for the rules that did not change, the
 * engine reaches the same verdict the live VTT reached at a real table.
 *
 * Usage:
 *   node scripts/replay-parity.mjs [--file <a.json[,b.json]>] [--verbose]
 *   npm run test:replay-parity
 *
 * Exit 1 on any mismatch that is not listed in
 * tests/parity/combat-log/known-deltas.json.
 */
import './lib/ensure-tsx.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const H = await import('../packages/shared/tests/combat/harness.ts');

const argv = process.argv.slice(2);
const verbose = argv.includes('--verbose');
const fileArg = (() => {
  const out = [];
  argv.forEach((a, i) => { if (a === '--file' && argv[i + 1]) out.push(...argv[i + 1].split(',')); });
  return out;
})();
const DEFAULT_FILES = [
  'tests/parity/combat-log/sample.json',
  'tests/parity/combat-log/synthetic-intake.json',
];
const files = (fileArg.length ? fileArg : DEFAULT_FILES).filter(f => {
  if (existsSync(resolve(process.cwd(), f))) return true;
  if (fileArg.length) { console.error(`no such fixture: ${f}`); process.exit(2); }
  return false;   // an optional default fixture that isn't there
});
const KNOWN_PATH = 'tests/parity/combat-log/known-deltas.json';
const known = existsSync(resolve(process.cwd(), KNOWN_PATH))
  ? JSON.parse(readFileSync(resolve(process.cwd(), KNOWN_PATH), 'utf8'))
  : [];

// ── Recorded → engine vocabulary ────────────────────────────────────────

const DEFENSES = {
  ac: 'ac', 'armor class': 'ac',
  fort: 'fort', fortitude: 'fort',
  ref: 'ref', reflex: 'ref',
  will: 'will', wil: 'will',
};
function mapDefense(raw) {
  return DEFENSES[String(raw ?? '').trim().toLowerCase()] ?? null;
}

/** The recorded damage type as the engine's type list (untyped = none). */
function typesOf(damageType) {
  const t = String(damageType ?? '').trim().toLowerCase();
  return !t || t === 'untyped' || t === 'null' ? [] : [t];
}

/** First integer in an intake label ("Resist fire 5" → 5, "Temporary HP (3)" → 3). */
function labelValue(label, fallback) {
  const m = String(label ?? '').match(/-?\d+/);
  return m ? Math.abs(parseInt(m[0], 10)) : fallback;
}

// ── Scenario builders ───────────────────────────────────────────────────

/**
 * Two combatants, adjacent, take-10 initiative (the attacker's bonus is
 * absurd so it acts first), and ONE power carrying the recorded attack
 * bonus. Every other defense is 10 so nothing but the recorded one is
 * ever consulted.
 */
function stage(rec, { vs, damage, targetOver = {} }) {
  const defenses = { ac: 10, fort: 10, ref: 10, will: 10 };
  defenses[vs] = rec.defenseValue;
  const pw = H.power({
    name: 'Recorded Attack',
    action: 'standard',
    usage: { kind: 'atWill' },
    keywords: [],
    kind: 'attack',
    area: { kind: 'melee', reach: 1 },
    targets: { count: 'one', filter: 'creature' },
    attack: { vs, bonus: rec.bonus, kind: 'melee' },
    hit: [{ kind: 'damage', damage }],
  });
  const attacker = H.pc('atk', {
    name: 'Replay Attacker', side: 'party', initiativeBonus: 50,
    pos: { x: 2, y: 2, elev: 0 }, maxHp: 999, weapon: null, powers: [pw],
  });
  const target = H.pc('tgt', {
    name: 'Replay Target', side: 'enemy', initiativeBonus: 0,
    pos: { x: 3, y: 2, elev: 0 }, maxHp: 999, weapon: null, powers: [],
    defenses, ...targetOver,
  });
  const state = H.encounter({ combatants: [attacker, target] });
  const r = H.runner(state, 7);
  r.start();
  r.untilTurn('atk');
  r.d20(rec.d20);
  const events = r.do({ type: 'Attack', actorId: 'atk', powerId: pw.id, targetIds: ['tgt'] });
  return { runner: r, events };
}

/** Engine outcome for one recorded attack roll. */
function replayOutcome(rec) {
  const vs = mapDefense(rec.vsDefense);
  if (!vs) return { unverifiable: `unmapped defense "${rec.vsDefense}"` };
  if (!rec.defenseValue) {
    // `defenseValue: 0` is the VTT's "I could not resolve this defense"
    // (it then compares against a placeholder 15). Nothing to replay.
    return { unverifiable: 'the record carries no defense value (VTT used its 15 placeholder)' };
  }
  const { events } = stage(rec, { vs, damage: { flat: 0, type: [] } });
  const ar = H.evs(events, 'AttackResolved')[0];
  if (!ar) return { error: 'engine emitted no AttackResolved' };
  return { outcome: ar.outcome, total: ar.total, natural: ar.natural, defenseValue: ar.defenseValue, ca: ar.ca };
}

const OUTCOME_OK = {
  hit: new Set(['hit']),
  crit: new Set(['crit']),
  miss: new Set(['miss', 'autoMiss']),
};

// ── Intake reconstruction ───────────────────────────────────────────────

/**
 * Read the recorded intake chain back into the modifiers that produced it,
 * then let the engine redo the arithmetic. `initial` is derived from the
 * chain itself (step 1's `after − delta`), so a record whose logged damage
 * disagrees with its own chain reports as ambiguous instead of silently
 * passing.
 */
function replayIntake(rec) {
  const steps = rec.intake ?? [];
  if (steps.length === 0) return null;
  const derivedInitial = steps[0].after - steps[0].delta;
  const notes = [];
  if (rec.damageTotal != null && rec.damageTotal !== derivedInitial) {
    return {
      status: 'unverifiable',
      why: `record is inconsistent: logged damage ${rec.damageTotal} but the intake chain starts at ${derivedInitial}`,
    };
  }
  const halves = steps.filter(s => s.kind === 'half');
  if (halves.length > 1) {
    return { status: 'unverifiable', why: `${halves.length} halvings recorded; the engine models a single halving (insubstantial)` };
  }
  const resistSteps = steps.filter(s => s.kind === 'resist');
  const vulnSteps = steps.filter(s => s.kind === 'vuln');
  const tempSteps = steps.filter(s => s.kind === 'tempHp');
  if (tempSteps.length > 1) return { status: 'unverifiable', why: 'more than one temp-HP step' };
  const order = steps.map(s => s.kind).join('→');
  const expectedOrder = [...vulnSteps, ...resistSteps, ...halves, ...tempSteps].map(s => s.kind).join('→');
  if (order !== expectedOrder) notes.push(`recorded step order ${order} is not book order ${expectedOrder}`);

  const vs = mapDefense(rec.vsDefense);
  if (!vs) return { status: 'unverifiable', why: `unmapped defense "${rec.vsDefense}"` };
  const types = typesOf(rec.damageType);
  // Recorded steps say a resist/vulnerability APPLIED; they do not say how
  // it was typed. Reconstruct as "all" so it applies to whatever the
  // record's damage type was — the arithmetic is what is under test.
  const resist = resistSteps.map(s => ({ type: 'all', value: labelValue(s.label, -s.delta) }));
  const vulnerable = vulnSteps.map(s => ({ type: 'all', value: labelValue(s.label, s.delta) }));
  const tempHp = tempSteps.length ? labelValue(tempSteps[0].label, -tempSteps[0].delta) : 0;
  if (resistSteps.length > 1) notes.push('multiple resist steps — replayed with the resistAllStacks house rule');

  const targetOver = {
    tempHp,
    ...(resist.length ? { resist } : {}),
    ...(vulnerable.length ? { vulnerable } : {}),
    ...(halves.length ? { traits: ['insubstantial'] } : {}),
  };
  // Guarantee the hit: the intake replay is about the damage pipeline, so
  // the attack itself is a formality (defense 1, no crit, flat damage).
  const hitRec = { d20: 10, bonus: 0, defenseValue: 1 };
  const { runner, events } = stage(hitRec, {
    vs: 'ac',
    damage: { flat: derivedInitial, type: types },
    targetOver,
  });
  const da = H.evs(events, 'DamageApplied').find(e => e.targetId === 'tgt');
  if (!da) return { status: 'mismatch', why: 'engine applied no damage at all', notes };

  const recorded = {
    initial: derivedInitial,
    resisted: resistSteps.reduce((s, x) => s - x.delta, 0),
    vulnerable: vulnSteps.reduce((s, x) => s + x.delta, 0),
    halved: halves.reduce((s, x) => s - x.delta, 0),
    tempAbsorbed: tempSteps.reduce((s, x) => s - x.delta, 0),
    final: steps[steps.length - 1].after,
  };
  const engine = {
    initial: da.intake.initial,
    resisted: da.intake.resisted,
    vulnerable: da.intake.vulnerable,
    halved: da.intake.halved,
    tempAbsorbed: da.intake.tempAbsorbed,
    final: da.amount,
  };
  const hpLost = 999 - runner.at('tgt').hp;
  const diffs = Object.keys(recorded).filter(k => recorded[k] !== engine[k]);
  if (hpLost !== recorded.final) diffs.push(`hpDelta(${hpLost})`);
  return diffs.length
    ? { status: 'mismatch', why: `intake differs on ${diffs.join(', ')}`, recorded, engine, notes }
    : { status: 'ok', recorded, engine, notes };
}

// ── Run ─────────────────────────────────────────────────────────────────

function isKnown(entryId, targetName, kind) {
  return known.find(k => k.id === entryId && (k.targetName == null || k.targetName === targetName)
    && (k.kind == null || k.kind === kind));
}

const tally = {
  files: 0, entries: 0, targets: 0,
  outcomeOk: 0, outcomeMismatch: 0, outcomeKnown: 0, outcomeSkipped: 0, outcomeUnverifiable: 0, outcomeError: 0,
  intakeOk: 0, intakeMismatch: 0, intakeKnown: 0, intakeUnverifiable: 0, intakeNone: 0,
};
const problems = [];
const notes = [];
const usedKnown = new Set();

for (const file of files) {
  const abs = resolve(process.cwd(), file);
  const data = JSON.parse(readFileSync(abs, 'utf8'));
  const synthetic = data.some(e => e.synthetic);
  tally.files++;
  console.log(`\n── ${file} — ${data.length} entries${synthetic ? ' (SYNTHETIC fixture)' : ''}`);
  for (const entry of data) {
    tally.entries++;
    for (const t of entry.targets ?? []) {
      const where = `${entry.id} · ${entry.power?.name ?? '?'} → ${t.name}`;
      if (t.outcome === 'effect') {
        tally.outcomeSkipped++;
        if (verbose) console.log(`  skip   ${where}: outcome "effect" (no attack roll to compare)`);
        continue;
      }
      tally.targets++;

      // 1. Outcome parity.
      const res = replayOutcome(t);
      if (res.unverifiable) {
        tally.outcomeUnverifiable++;
        console.log(`  ???    ${where}: outcome unverifiable — ${res.unverifiable}`);
      } else if (res.error) {
        tally.outcomeError++;
        problems.push({ where, kind: 'outcome', detail: res.error });
      } else {
        const ok = (OUTCOME_OK[t.outcome] ?? new Set()).has(res.outcome);
        const rollNote = res.total !== t.total
          ? ` [engine total ${res.total} vs recorded ${t.total}]` : '';
        if (ok && !rollNote) {
          tally.outcomeOk++;
          if (verbose) {
            console.log(`  ok     ${where}: d20 ${t.d20}${t.bonus >= 0 ? '+' : ''}${t.bonus} = ${t.total} `
              + `vs ${mapDefense(t.vsDefense)} ${t.defenseValue} → ${t.outcome}`);
          }
        } else {
          const k = isKnown(entry.id, t.name, 'outcome');
          const detail = `recorded ${t.outcome}, engine ${res.outcome} `
            + `(d20 ${t.d20}${t.bonus >= 0 ? '+' : ''}${t.bonus} = ${t.total} vs ${mapDefense(t.vsDefense)} ${t.defenseValue})${rollNote}`;
          if (k) { tally.outcomeKnown++; usedKnown.add(k); console.log(`  KNOWN  ${where}: ${detail}\n         reason: ${k.reason}`); }
          else { tally.outcomeMismatch++; problems.push({ where, kind: 'outcome', detail }); }
        }
      }

      // 2. Intake parity (only where the record carries the chain).
      const intake = replayIntake(t);
      if (!intake) { tally.intakeNone++; continue; }
      for (const n of intake.notes ?? []) notes.push(`${where}: ${n}`);
      if (intake.status === 'ok') {
        tally.intakeOk++;
        if (verbose) {
          console.log(`  ok     ${where}: intake ${intake.recorded.initial} → ${intake.recorded.final} `
            + `(resist ${intake.engine.resisted}, vuln ${intake.engine.vulnerable}, half ${intake.engine.halved}, temp ${intake.engine.tempAbsorbed})`);
        }
      } else if (intake.status === 'unverifiable') {
        tally.intakeUnverifiable++;
        console.log(`  ???    ${where}: intake unverifiable — ${intake.why}`);
      } else {
        const k = isKnown(entry.id, t.name, 'intake');
        const detail = `${intake.why}\n         recorded ${JSON.stringify(intake.recorded)}\n         engine   ${JSON.stringify(intake.engine)}`;
        if (k) { tally.intakeKnown++; usedKnown.add(k); console.log(`  KNOWN  ${where}: ${detail}\n         reason: ${k.reason}`); }
        else { tally.intakeMismatch++; problems.push({ where, kind: 'intake', detail }); }
      }
    }
  }
}

const row = (label, ...cells) => console.log(`  ${label.padEnd(22)}${cells.map(c => String(c).padStart(16)).join('')}`);
console.log('\n─── replay parity ───────────────────────────────────────────────────────');
row('', 'ok', 'mismatch', 'known', 'other');
row(`outcome (${tally.targets})`, tally.outcomeOk, tally.outcomeMismatch, tally.outcomeKnown,
  `${tally.outcomeUnverifiable} unverifiable`);
row(`intake (${tally.intakeOk + tally.intakeMismatch + tally.intakeKnown + tally.intakeUnverifiable})`,
  tally.intakeOk, tally.intakeMismatch, tally.intakeKnown, `${tally.intakeUnverifiable} unverifiable`);
console.log(`  ${tally.files} fixture(s), ${tally.entries} entries, ${tally.targets} attack rolls, `
  + `${tally.outcomeSkipped} "effect" rows skipped, ${tally.intakeNone} rows without an intake chain`
  + `${tally.outcomeError ? `, ${tally.outcomeError} engine errors` : ''}`);

if (notes.length) {
  console.log('\nnotes:');
  for (const n of [...new Set(notes)]) console.log(`  · ${n}`);
}
const stale = known.filter(k => !usedKnown.has(k));
if (stale.length) {
  console.log(`\nstale known-deltas (no longer reproduced — refresh ${KNOWN_PATH}):`);
  for (const k of stale) console.log(`  · ${k.id} / ${k.targetName ?? '*'} — ${k.reason}`);
}
if (problems.length) {
  console.log(`\n${problems.length} MISMATCH(es):`);
  for (const p of problems) console.log(`  ✗ [${p.kind}] ${p.where}\n         ${p.detail}`);
  console.log(`\nAdd deliberate divergences to ${KNOWN_PATH} as { "id", "targetName", "kind", "reason" }.`);
  process.exit(1);
}
console.log('\nGREEN — the engine agrees with every recorded roll.');
process.exit(0);
