/**
 * 0.8.348 — lane D-GRAMMAR: the shared kit of the lane's test files. Cards are compiled from their PRINTED prod text
 * (heroic4e.com/api/entries/<id>, fields pasted below each card) through `compilePcPower`, the path the sheet takes.
 */
import { compilePcPower, stageLinesFrom, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { PowerDef } from '../../src/combat/index.js';

export const ABILITIES = { str: 16, con: 14, dex: 12, int: 10, wis: 18, cha: 14 };

/** The printed fields of a prod entry (the keys the compendium prints). */
export interface Printed {
  id: string; name: string; usage: string; action: string; attackType: string; keywords?: string; className?: string;
  Target?: string; Attack?: string; Hit?: string; Miss?: string; Effect?: string; Trigger?: string; Special?: string; Requirement?: string;
  [k: string]: string | undefined;
}

export function inputOf(f: Printed): PcPowerInput {
  const def = f.Attack ? /\bvs\.?\s+(AC|Fortitude|Reflex|Will)/i.exec(f.Attack) : null;
  return {
    id: f.id, name: f.name, usage: f.usage, usageRaw: f.usage, actionType: f.action, attackType: f.attackType, rangeLine: f.attackType,
    keywords: String(f.keywords ?? '').split(',').map(s => s.trim()).filter(Boolean), className: f.className ?? null,
    target: f.Target ?? null, attackLine: f.Attack ?? null, hitLine: f.Hit ?? null, missLine: f.Miss ?? null, effectLine: f.Effect ?? null,
    // 0.8.351 (O-GRAMMAR-A): the sheet passes "<key>: <value>" (heroSetup.ts sustainLine) — the line's own action word
    // ("Sustain Minor") is what the compiler reads the sustain from.
    triggerLine: f.Trigger ?? null, sustainLine: (() => { const kv = Object.entries(f).find(([k, v]) => /^Sustain/.test(k) && v); return kv ? (/^\s*sustain\b/i.test(String(kv[1])) ? String(kv[1]) : `${kv[0]}: ${kv[1]}`) : null; })(), specialLine: f.Special ?? null, requirementLine: f.Requirement ?? null,
    // 0.8.351 (O-GRAMMAR-C item 5): and EVERY Sustain line, as heroSetup.ts `sustainLinesOf` passes them.
    sustainLines: ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].flatMap(k => { const v = f[k] ?? f[` ${k}`]; return v ? [`${k}: ${v}`] : []; }),
    computedAttackBonus: f.Attack ? 9 : null, computedDamageExpression: null, targetDefense: def ? def[1] : null, type: null,
    ...stageLinesFrom(f as Record<string, unknown>), ...companionLinesFrom(f as Record<string, unknown>),
  } as PcPowerInput;
}

export function compileCard(f: Printed, level = 11): { def: PowerDef; notAutomated: string[] } {
  const cp = compilePcPower(inputOf(f), { level, abilities: ABILITIES, weaponDieExpr: '1d8', enduranceTrained: false });
  return { def: cp.def as PowerDef, notAutomated: cp.notAutomated ?? [] };
}
