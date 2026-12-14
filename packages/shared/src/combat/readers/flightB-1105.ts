/**
 * 0.8.351 (O-FLIGHT-B) — two flying cards whose whole shape is read off the compiled card (read from prod, Nov 5):
 *
 *  - Buoyancy of Thought (Psion Utility 2, Immediate Interrupt): "Trigger: You take falling damage or an attack knocks you
 *    prone. Effect: You reduce any falling damage by a number of points equal to your level, and you are not knocked prone
 *    by the triggering attack or the triggering fall." The trigger had been misread as "an enemy attacks you" (it fired on
 *    every attack and did nothing). It is the card's `fallGuard`: the fall and an attack's prone answer it from inside the
 *    engine (engine/flightB1105.ts), the level read here.
 *  - Pinioning Vortex (Wizard Attack 3): "you slide the target 10 feet (2 squares) vertically. The target remains aloft until
 *    the start of its next turn; while aloft, it is dazed and immobilized, and it grants combat advantage to you and your
 *    allies. At the start of its next turn, it lands on its feet in the space it formerly occupied …" → the target rises 2
 *    and hovers until the start of its next turn (a soft landing: on its feet, in the square it rose from — straight down),
 *    dazed, immobilized and granting combat advantage on the same clock.
 */
import type { ConditionKind, Effect } from '../types.js';
import type { CompiledPcPower, PcPowerCtx, PcPowerInput } from '../compilePcPower.js';

function dropNotes(out: CompiledPcPower, gone: (n: string) => boolean): void {
  out.notAutomated = out.notAutomated.filter(n => !gone(n));
  if (out.def.notAutomated) {
    out.def.notAutomated = out.def.notAutomated.filter(n => !gone(n));
    if (!out.def.notAutomated.length) delete out.def.notAutomated;
  }
}

const BUOY_TRIGGER = /^you take falling damage or an attack knocks you prone\.?$/i;
const BUOY_EFFECT = /^you reduce any falling damage by a number of points equal to your level, and you are not knocked prone by the triggering attack or the triggering fall\.?$/i;

export function readFallGuard(out: CompiledPcPower, p: PcPowerInput, ctx: PcPowerCtx): CompiledPcPower {
  if (!BUOY_TRIGGER.test((p.triggerLine ?? '').trim()) || !BUOY_EFFECT.test((p.effectLine ?? '').trim())) return out;
  delete out.def.trigger;
  out.def.fallGuard = { reduce: Math.max(0, ctx.level) };
  // (0.8.354: the head is no longer read as "an enemy attacks you" — it is this card's own, answered from inside the
  // engine — so the trigger compiler's "not understood" goes with it.)
  dropNotes(out, n => /falling damage by a number of points equal to your level|not knocked prone by the triggering|^trigger not understood: you take falling damage or an attack knocks you prone/i.test(n));
  return out;
}

const VORTEX = /you slide the target (?:\d+ feet \()?(\d+) squares?\)? vertically\.\s*The target remains aloft until the start of its next turn; while aloft, it is ([a-z, ]+?)(, and it grants combat advantage to you and your allies)?\.\s*At the start of its next turn, it lands on its feet in the space it formerly occupied or in the nearest unoccupied space of its choice\.?/i;
const ALOFT_CONDITIONS = new Set(['dazed', 'immobilized', 'stunned', 'restrained', 'slowed', 'weakened', 'blinded', 'helpless']);

export function readAloftSlide(out: CompiledPcPower, p: PcPowerInput): CompiledPcPower {
  const m = VORTEX.exec(p.hitLine ?? '');
  if (!m) return out;
  const n = parseInt(m[1], 10);
  const words = m[2].split(/,\s*|\s+and\s+/).map(w => w.trim().toLowerCase()).filter(Boolean);
  if (!words.every(w => ALOFT_CONDITIONS.has(w))) return out;
  const at = out.def.hit.findIndex(e => e.kind === 'forcedMove' && e.move === 'slide' && e.squares === n);
  if (at < 0) return out;
  const lift: Effect[] = [
    { kind: 'rise', squares: n, who: 'target', hover: 'sotnt', softLanding: true },
    ...words.map(w => ({ kind: 'condition', condition: w as ConditionKind, duration: 'sotnt', who: 'target' }) as Effect),
    ...(m[3] ? [{ kind: 'condition', condition: 'grantingAdvantage', duration: 'sotnt', who: 'target' } as Effect] : []),
  ];
  out.def.hit.splice(at, 1, ...lift);
  dropNotes(out, x => /^vertically$|remains aloft until the start of its next turn|^while aloft, it is|grants combat advantage to you and your allies|lands on its feet in the space it formerly occupied/i.test(x.trim()));
  return out;
}
