/**
 * Lane E1 (UtnQLLbf item 4 — "it doesn't know Wild Dilettante lets me cast hand of radiance in beast form").
 * Wild Dilettante (ID_FMP_FEAT_2880) has no rule nodes; its text is the rule:
 *   "You can choose to treat the power you selected for your Dilettante racial trait as though it has the beast form keyword."
 * The power is the one the build chose through the trait's `select name="Dilettante" type="Power"` (resolvedChoices keyed
 * "Power:<the select's source id>[:…]", as selectScopedPowerUsages reads it). The keyword is added to that card marked
 * "(optional)" — the compiler makes it the card's keyword without binding the card to it (`PowerDef.optionalKeywords`): in
 * beast form the implement power is no longer refused, and out of beast form it is not "requires beast form".
 *
 * Read by shape, not by name: any feature that says "treat the power you selected for your <trait> … as though it has the
 * <keyword> keyword" adds that keyword to that trait's pick.
 *
 * 0.8.363 (E, NXh6logE: "formless predator paragon path allows the use of a designated power as though it had
 * the beast form keyword (magic stones in the case of moose). moose was unable to use magic stones in beast form.").
 * Fluid Form (Formless Predator 16, ID_FMP_CLASS_FEATURE_3507): "Choose a 1st-level at-will attack power that you know.
 * That power gains the beast form keyword while you are in beast form." The second shape: the feature makes the choice
 * itself (resolvedChoices "Power:<the feature's id>"), and the keyword is held only in beast form — marked
 * "(in beast form)", which the compiler keeps out of the card's keywords and puts in `PowerDef.keywordsInBeastForm`
 * (read by the beast-form gate and the keyword predicate while the user is in beast form). A condition other than beast
 * form has no representation, and such a feature is left alone (its line stays noted on the sheet).
 */
export interface KeywordGrantEntry { internalId: string; name: string; rules?: ReadonlyArray<{ tag: string; attrs?: Record<string, string> }> }

const SHAPE = /\btreat the power you (?:selected|chose|chosen) (?:for|with|through) (?:your|the) ([a-z' -]+?) (?:racial trait|class feature|feat|feature)\b[^.]*?\bas though it (?:has|had) the ([a-z ]+?) keyword\b/i;
/** "Choose a 1st-level at-will attack power that you know. That power gains the beast form keyword while you are in beast form." */
const OWN_CHOICE_SHAPE = /\bchoose an? [^.]*?\bpower (?:that )?you know\b[^.]*\.\s*(?:that|the chosen) power (?:gains|has) the ([a-z ]+?) keyword\b(?:\s+(while you are in beast form|while you are not in beast form|[^.]+))?/i;

const titleKeyword = (k: string): string => k.trim().replace(/\b\w/g, c => c.toUpperCase());

/** The single power the build chose under `Power:<ownerId>` (or the one `Power:<ownerId>:…` key). */
function chosenPower(resolvedChoices: Readonly<Record<string, unknown>>, ownerId: string): string | null {
  // 0.8.363 (verify lane, NXh6logE): a save from before 0.8.326 holds the Powers step's pick as "Existing Power:<source>",
  // which the builder still reads (builder-v3 existingPowerChoice) — the seat reads it too.
  const exact = resolvedChoices[`Power:${ownerId}`] ?? resolvedChoices[`Existing Power:${ownerId}`];
  const keyed = Object.entries(resolvedChoices).filter(([k, v]) => k.startsWith(`Power:${ownerId}:`) && typeof v === 'string' && v);
  return typeof exact === 'string' && exact ? exact : keyed.length === 1 ? keyed[0][1] as string : null;
}

/** Chosen power id → the keywords to add (each marked "(optional)" when the text says "can choose", "(in beast form)"
 *  when it is held only in beast form), with the source. */
export function selectKeywordGrants(
  features: ReadonlyArray<{ id?: string; name: string; text?: string | null }>,
  entries: ReadonlyArray<KeywordGrantEntry>,
  resolvedChoices: Readonly<Record<string, unknown>> | null | undefined,
): Map<string, { keywords: string[]; source: string }> {
  const out = new Map<string, { keywords: string[]; source: string }>();
  if (!resolvedChoices) return out;
  const add = (chosen: string, keyword: string, source: string): void => {
    const prev = out.get(chosen);
    out.set(chosen, { keywords: [...new Set([...(prev?.keywords ?? []), keyword])], source });
  };
  for (const f of features) {
    const text = (f.text ?? '').replace(/\s+/g, ' ');
    const m = SHAPE.exec(text);
    if (m) {
      const trait = m[1].trim().toLowerCase();
      const optional = /\b(?:can|may) choose to treat\b/i.test(text);
      const keyword = titleKeyword(m[2]) + (optional ? ' (optional)' : '');
      // The entry that owns a power select named for the trait (the Dilettante racial trait's own select).
      const owner = entries.find(e => (e.rules ?? []).some(n => n.tag === 'select'
        && (n.attrs?.type ?? n.attrs?.Type ?? '').trim().toLowerCase() === 'power'
        && (n.attrs?.name ?? n.attrs?.Name ?? '').trim().toLowerCase() === trait));
      if (!owner) continue;
      const chosen = chosenPower(resolvedChoices, owner.internalId);
      if (chosen) add(chosen, keyword, f.name);
      continue;
    }
    const own = f.id ? OWN_CHOICE_SHAPE.exec(text) : null;
    if (own) {
      const kw = own[1].trim().toLowerCase();
      const when = (own[2] ?? '').trim().toLowerCase();
      // Only "while you are in beast form", and only for the beast form keyword itself, has a representation.
      if (when && !(when === 'while you are in beast form' && kw === 'beast form')) continue;
      const chosen = chosenPower(resolvedChoices, f.id!);
      if (chosen) add(chosen, titleKeyword(kw) + (when ? ' (in beast form)' : ''), f.name);
    }
  }
  return out;
}
