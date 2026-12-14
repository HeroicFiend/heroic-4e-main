import {compilePcPower, type PcPowerInput, type PcPowerCtx} from './compilePcPower.js';
import {buildSourceLedger, pointerPart, type LedgerSource, type LedgerReceipt} from './sourceLedger.js';

/** First source-aware adapter. Existing consumers can keep compilePcPower;
 * tooling supplies the full source bundle here to expose dropped fields.
 * This delegates execution definitions to the same compiler and runtime.
 */
export function compilePowerWithLedger(input: PcPowerInput, ctx: PcPowerCtx, source: LedgerSource) {
  if (input.id !== source.id) throw new Error('Power/source identity mismatch');
  const compiled = compilePcPower(input, ctx);
  const receipts: LedgerReceipt[] = [];
  const fields = source.record.fields as Record<string, unknown> | undefined;
  const mappings: Array<[string, keyof PcPowerInput, string[]]> = [
    ['Action Type', 'actionType', ['def.action']], ['Power Usage', 'usage', ['def.usage']],
    ['Attack Type', 'attackType', ['def.area']], ['Target', 'target', ['def.targets']],
    ['Attack', 'attackLine', ['def.attack']], ['Hit', 'hitLine', ['def.hit']],
    ['Miss', 'missLine', ['def.miss']], ['Effect', 'effectLine', ['def.effect']],
    ['Trigger', 'triggerLine', ['def.trigger']],
  ];
  // A receipt only claims a source value was supplied to a successful compiler.
  // Secondary, augment, prerequisite and raw grant/select fields stay unresolved
  // until their adapters issue their own receipts. No global 'no notes => ready'.
  if (!compiled.notAutomated.length) {
    for (const [field, key, output] of mappings) {
      const value = fields?.[field];
      if (typeof value !== 'string' || !value || input[key] !== value) continue;
      // A more detailed range overrides Attack Type. Do not claim it was parsed.
      if (field === 'Attack Type' && input.rangeLine && input.rangeLine !== value) continue;
      receipts.push({ revision: source.revision, path: `/record/fields/${pointerPart(field)}`, value,
        disposition: 'consumed', handler: 'compilePcPower', output });
    }
  }
  return {...compiled, sourceLedger: buildSourceLedger(source, receipts)};
}
