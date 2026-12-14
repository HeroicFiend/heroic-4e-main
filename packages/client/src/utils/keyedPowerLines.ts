/**
 * 0.8.360 — the powers a class choice changes (tracker GYJHeDpAdKHoY6CS4Dlp: "Some classes like invoker
 * involve a choice that changes multiple abilities … It would be nice to have the sidebar … show a list of all powers
 * that are extended by that choice").
 *
 * The books print such a line on the power itself, under the choice's own name — "Covenant of Wrath: You also push
 * the target …", "Tactical Presence: …", "Infernal Pact: …" — and the compendium keeps it as a field of that name
 * (1,060 such lines; the delve reads the same fields, proving/heroSetup.ts `withFeatureRiderLines`). So the list is
 * read, not kept: the class's powers whose fields carry a line named for the choice.
 *
 * A choice's name is matched to a line's name three ways, in this order:
 *   1. the same name ("Covenant of Wrath"), ignoring a trailing "(Fear)" on the line;
 *   2. the name without its hybrid marking ("Hybrid …", "… (Hybrid)");
 *   3. the same thing after "of" under another first word, when nothing matched by name — the hybrid invoker's
 *      "Manifestation of Wrath" is the manifestation OF the Covenant of Wrath, and the powers print the covenant.
 * The heading says which line was found, so a match by (3) is never passed off as the choice's own name.
 */
export interface KeyedPowerSource {
  id: string;
  name: string;
  level?: number | null;
  powerUsage?: string | null;
  displayText?: string | null;
  fields?: Record<string, string> | null;
}

export interface KeyedPowerRow {
  id: string;
  name: string;
  level: number | null;
  usage: string | null;
  display: string | null;
  /** The line's printed text. */
  text: string;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s*\([^)]*\)\s*$/, '').replace(/\s+/g, ' ');
const ofTail = (s: string): { head: string; tail: string } | null => {
  const m = /^(.+?) of (.+)$/.exec(norm(s));
  return m ? { head: m[1], tail: m[2] } : null;
};

/** The printed line names (as the powers spell them, trimmed) that belong to this choice. */
export function keyedLineLabels(choiceName: string, fieldNames: Iterable<string>): string[] {
  const names = [...new Set([...fieldNames].map(k => k.trim()).filter(Boolean))];
  const want = norm(choiceName);
  const exact = names.filter(k => norm(k) === want);
  if (exact.length) return exact;
  const plain = want.replace(/^hybrid\s+/, '').replace(/\s*\(hybrid\)$/, '');
  if (plain !== want) {
    const hybrid = names.filter(k => norm(k) === plain);
    if (hybrid.length) return hybrid;
  }
  const mine = ofTail(plain);
  if (!mine) return [];
  return names.filter(k => { const t = ofTail(k); return !!t && t.tail === mine.tail && t.head !== mine.head; });
}

/** The class's powers that print a line for this choice, lowest level first, and the line's name as printed. */
export function powersWithKeyedLine(choiceName: string, powers: readonly KeyedPowerSource[]): { label: string | null; rows: KeyedPowerRow[] } {
  const allNames = new Set<string>();
  for (const p of powers) for (const k of Object.keys(p.fields ?? {})) allNames.add(k);
  const labels = new Set(keyedLineLabels(choiceName, allNames));
  if (!labels.size) return { label: null, rows: [] };
  const rows: KeyedPowerRow[] = [];
  const seen = new Set<string>();
  for (const p of powers) {
    const text = Object.entries(p.fields ?? {}).filter(([k, v]) => labels.has(k.trim()) && String(v ?? '').trim()).map(([, v]) => String(v).trim()).join(' ');
    if (!text || seen.has(p.name)) continue;
    seen.add(p.name);
    rows.push({ id: p.id, name: p.name, level: p.level ?? null, usage: p.powerUsage ?? null, display: p.displayText ?? null, text });
  }
  rows.sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name));
  // The shortest spelling is the plain one ("Covenant of Malediction", not "… (Fear)").
  const label = [...labels].sort((a, b) => a.length - b.length)[0];
  return { label, rows };
}
