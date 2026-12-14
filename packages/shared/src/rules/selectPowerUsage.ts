/**
 * 0.8.349 (qewUw6Zj0nWbsbU5zYrm — the half-elf's Dilettante power showed as an at-will): a power chosen
 * through a named `select` whose usage a `modify` re-states by that select's name.
 *
 * The data, as prod serves it (2026-11-03):
 *   Dilettante (ID_FMP_RACIAL_TRAIT_643):  select name="Dilettante" type="Power" Category="$$NOT_CLASS,at-will,1"
 *                                          modify Field="Power Usage" value="Encounter" select="Dilettante"
 *   Versatile Master (ID_FMP_FEAT_1082):   modify Field="Power Usage" value="At-Will" select="Dilettante"
 * "You choose a 1st-level at-will attack power from a class different from yours. You can use that power as an
 * encounter power." The builder's slot reader already honours a select-scoped usage modify for SLOT picks (context.ts,
 * the Bladesinger's spellbook); the Dilettante pick is an inline choice, not a slot, so nothing read it and the power
 * kept its printed At-Will on the sheet, the bar and the delve.
 *
 * Precedence, order-free: a modify written by the entry that owns the select is the baseline (the trait's
 * Encounter); a modify from ANY OTHER entry overrides it (Versatile Master's At-Will) — the later-learned feature is
 * the one that changes the rule. Among several outside overrides the last one read wins.
 *
 * Pure: the store (stores/builder-v3) and the delve seat (proving/heroSetup) both call it with their own bundles and
 * the build's resolvedChoices (keyed "Power:<select's source id>[:…]").
 */
export interface SelectUsageEntry {
  internalId: string;
  rules?: ReadonlyArray<{ tag: string; attrs?: Record<string, string> }>;
}

/** Chosen power id (as resolvedChoices stores it) → the usage the build gives it, with the deciding entry. */
export function selectScopedPowerUsages(
  entries: ReadonlyArray<SelectUsageEntry>,
  resolvedChoices: Readonly<Record<string, unknown>> | null | undefined,
): Map<string, { usage: string; source: string }> {
  const out = new Map<string, { usage: string; source: string }>();
  if (!resolvedChoices) return out;
  const attr = (a: Record<string, string> | undefined, k: string) => (a?.[k] ?? a?.[k.toLowerCase()] ?? a?.[k[0].toUpperCase() + k.slice(1)] ?? '').trim();
  // select name (lowercase) → the entry that owns it
  const owners = new Map<string, string>();
  for (const e of entries) {
    for (const n of e.rules ?? []) {
      if (n.tag !== 'select') continue;
      if (attr(n.attrs, 'type').toLowerCase() !== 'power') continue;
      const name = attr(n.attrs, 'name').toLowerCase();
      if (name && !owners.has(name)) owners.set(name, e.internalId);
    }
  }
  const chosenFor = (owner: string): string | null => {
    const exact = resolvedChoices[`Power:${owner}`];
    if (typeof exact === 'string' && exact) return exact;
    const keyed = Object.entries(resolvedChoices).filter(([k, v]) => k.startsWith(`Power:${owner}:`) && typeof v === 'string' && v);
    return keyed.length === 1 ? keyed[0][1] as string : null;
  };
  const baseline = new Map<string, { usage: string; source: string }>();
  const override = new Map<string, { usage: string; source: string }>();
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.internalId)) continue;
    seen.add(e.internalId);
    for (const n of e.rules ?? []) {
      if (n.tag !== 'modify') continue;
      if (attr(n.attrs, 'field').toLowerCase() !== 'power usage') continue;
      const sel = attr(n.attrs, 'select').toLowerCase();
      const usage = attr(n.attrs, 'value');
      if (!sel || !usage) continue;
      const owner = owners.get(sel);
      if (!owner) continue;
      const chosen = chosenFor(owner);
      if (!chosen) continue;
      (owner === e.internalId ? baseline : override).set(chosen, { usage, source: e.internalId });
    }
  }
  for (const [id, v] of baseline) out.set(id, v);
  for (const [id, v] of override) out.set(id, v);
  return out;
}

/**
 * 0.8.349 (qewUw6Zj0nWbsbU5zYrm — Adept Dilettante): a ":key ability" channel scoped by a select's NAME.
 * Adept Dilettante (ID_FMP_FEAT_2871) carries `textstring name="dilettante:key ability" value="Con,Wis,Cha"` — "You can
 * use your Constitution, Wisdom, or Charisma modifier to determine bonuses to attack rolls and damage rolls with the
 * power you chose for your Dilettante racial trait instead of the ability modifier that power normally uses." The
 * basic-attack channel reader (powerMath.parseKeyAbilityChannels) refuses a scope it does not know, so the feat
 * changed nothing. Read here: the scope names the "Dilettante" select, whose chosen power gets the abilities as
 * alternatives on BOTH its attack and its damage (the readers pick the best, as for Attack Finesse).
 */
export function selectScopedAbilityAlternatives(
  entries: ReadonlyArray<SelectUsageEntry>,
  resolvedChoices: Readonly<Record<string, unknown>> | null | undefined,
): Map<string, { abilities: string[]; source: string }> {
  const out = new Map<string, { abilities: string[]; source: string }>();
  if (!resolvedChoices) return out;
  const FULL: Record<string, string> = {
    str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
    strength: 'Strength', constitution: 'Constitution', dexterity: 'Dexterity', intelligence: 'Intelligence', wisdom: 'Wisdom', charisma: 'Charisma',
  };
  const owners = new Map<string, string>();
  for (const e of entries) for (const n of e.rules ?? []) {
    if (n.tag !== 'select' || (n.attrs?.type ?? n.attrs?.Type ?? '').trim().toLowerCase() !== 'power') continue;
    const name = (n.attrs?.name ?? n.attrs?.Name ?? '').trim().toLowerCase();
    if (name && !owners.has(name)) owners.set(name, e.internalId);
  }
  for (const e of entries) for (const n of e.rules ?? []) {
    if (n.tag !== 'textstring') continue;
    const m = /^(.+):key ability$/i.exec((n.attrs?.name ?? n.attrs?.Name ?? '').trim());
    if (!m) continue;
    const owner = owners.get(m[1].trim().toLowerCase());
    if (!owner) continue;
    const exact = resolvedChoices[`Power:${owner}`];
    const keyed = Object.entries(resolvedChoices).filter(([k, v]) => k.startsWith(`Power:${owner}:`) && typeof v === 'string' && v);
    const chosen = typeof exact === 'string' && exact ? exact : keyed.length === 1 ? keyed[0][1] as string : null;
    if (!chosen) continue;
    const abilities = (n.attrs?.value ?? n.attrs?.Value ?? '').split(',')
      .map(a => FULL[a.trim().toLowerCase().replace(/[*!]+$/, '')]).filter((a): a is string => !!a);
    if (!abilities.length) continue;
    const prev = out.get(chosen);
    out.set(chosen, { abilities: [...new Set([...(prev?.abilities ?? []), ...abilities])], source: e.internalId });
  }
  return out;
}
