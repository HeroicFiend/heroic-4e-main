/** Source accounting for the shared compiler. This is not a second rules runtime.
 * A recognized word, or an empty diagnostic list, is never execution evidence.
 */
export interface LedgerSource {
  id: string;
  /** Content revision of the entire bundle, including linked/raw rules. */
  revision: string;
  record: Record<string, unknown>;
  apiFields?: Record<string, unknown>;
  rawRules?: unknown;
  /** Remaining raw element fields, including original XML and specifics. */
  rawElement?: unknown;
  categoryRefs?: unknown;
  relationships?: unknown;
}

export type LedgerDisposition = 'unresolved' | 'empty' | 'nonmechanical' | 'consumed' | 'prerequisite-bound' | 'linked';
export interface LedgerUnit {
  /** Exact JSON pointer; indentation, stage names and augment numbers survive. */
  path: string;
  value: unknown;
  disposition: LedgerDisposition;
  reason: string;
  evidence?: { handler: string; output: string[] };
}
export interface LedgerReceipt {
  revision: string;
  path: string;
  /** Exact source value, so stale receipts cannot account for changed clauses. */
  value: unknown;
  disposition: 'consumed' | 'prerequisite-bound' | 'linked';
  handler: string;
  output: string[];
}
export interface SourceLedger {
  id: string;
  revision: string;
  units: LedgerUnit[];
  /** Compilation accounting only; does not certify game behavior or dependencies. */
  fullyAccounted: boolean;
  unresolved: string[];
  runtimeVerified: false;
}

export const pointerPart = (s: string): string => s.replace(/~/g, '~0').replace(/\//g, '~1');
/** Stable JSON without object insertion-order dependence. */
export function ledgerJson(value: unknown): string {
  if (value === undefined) throw new Error('Source bundles must contain JSON values');
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(ledgerJson).join(',') + ']';
  return '{' + Object.keys(value).sort().map(k => JSON.stringify(k) + ':' + ledgerJson((value as Record<string, unknown>)[k])).join(',') + '}';
}

// Deliberately small. Class, level, keywords, price, prerequisites and category
// remain obligations. Unknown fields are never inferred to be descriptive.
const recordMetadata = new Set(['id', 'internal_id', 'name', 'flavor', 'source_book', 'source_book_id',
  'source_system', 'is_homebrew', 'homebrew_source', 'created_at', 'updated_at',
  'first_import_id', 'last_import_id', 'search_text', 'search_vector']);
const fieldMetadata = new Set(['Display', 'Flavor', 'Published in', 'Source']);

export function buildSourceLedger(source: LedgerSource, receipts: LedgerReceipt[] = []): SourceLedger {
  if (!source.id || !source.revision) throw new Error('Source identity and bundle revision are required');
  const units: LedgerUnit[] = [];
  function walk(value: unknown, path: string, descriptive = false): void {
    if (value !== null && typeof value === 'object' && Object.keys(value).length) {
      if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}/${i}`, descriptive));
      else for (const k of Object.keys(value).sort()) walk((value as Record<string, unknown>)[k], `${path}/${pointerPart(k)}`, descriptive);
      return;
    }
    // Keep null, numeric zero, false and empty containers as distinct source values.
    const empty = value === null || value === '' || (typeof value === 'object' && Object.keys(value as object).length === 0);
    units.push({ path, value, disposition: empty ? 'empty' : descriptive ? 'nonmechanical' : 'unresolved',
      reason: empty ? 'No content at this source location' : descriptive ? 'Explicit descriptive/provenance field' : 'No compiler receipt for this source location' });
  }
  for (const k of Object.keys(source.record).sort()) {
    if (k === 'fields' && source.record[k] && typeof source.record[k] === 'object' && !Array.isArray(source.record[k])) {
      const fields = source.record[k] as Record<string, unknown>;
      if (!Object.keys(fields).length) walk(fields, '/record/fields');
      for (const field of Object.keys(fields).sort()) walk(fields[field], `/record/fields/${pointerPart(field)}`, fieldMetadata.has(field));
    } else walk(source.record[k], `/record/${pointerPart(k)}`, recordMetadata.has(k));
  }
  if (source.apiFields !== undefined) walk(source.apiFields, '/apiFields');
  if (source.rawElement !== undefined) walk(source.rawElement, '/rawElement');
  if (source.rawRules !== undefined) walk(source.rawRules, '/rawRules');
  if (source.categoryRefs !== undefined) walk(source.categoryRefs, '/categoryRefs');
  if (source.relationships !== undefined) walk(source.relationships, '/relationships');
  const byPath = new Map(units.map(u => [u.path, u]));
  const used = new Set<string>();
  for (const r of receipts) {
    const unit = byPath.get(r.path);
    if (r.revision !== source.revision || !unit || ledgerJson(r.value) !== ledgerJson(unit.value)) throw new Error(`Stale or mismatched source receipt: ${r.path}`);
    if (used.has(r.path) || !r.handler.trim() || !r.output.length || r.output.some(p => !p.trim())) throw new Error(`Incomplete or duplicate receipt: ${r.path}`);
    used.add(r.path);
    unit.disposition = r.disposition;
    unit.reason = 'Accounted for by an explicit compiler/binding receipt; behavior still requires verification';
    unit.evidence = { handler: r.handler, output: [...r.output] };
  }
  const unresolved = units.filter(u => u.disposition === 'unresolved').map(u => u.path);
  return { id: source.id, revision: source.revision, units, unresolved, fullyAccounted: units.length > 0 && unresolved.length === 0, runtimeVerified: false };
}
