/**
 * 0.8.353 — lane O-GRAMMAR-E item 8 (O-GRAMMAR-B's unverified client half): the delve bar's "Stabilize <ally>" button says the
 * action the engine prices the Stabilize command at. With Combat Medic ("You can administer first aid to stabilize a dying creature
 * as a minor action, instead of a standard action") the engine's legality answers `minor` (`stabilizeAction`, the `stabilizeAsMinor`
 * trait); the button had always said "Standard action" and asked for a standard action. Off the host the engine cannot be asked
 * (`propose` answers null) and the rule's default, a standard action, stands.
 */
export function stabilizeButtonCopy(cost: string | null | undefined): { need: 'minor' | 'standard'; hint: string } {
  const need = cost === 'minor' ? 'minor' : 'standard';
  return { need, hint: `${need === 'minor' ? 'Minor action (Combat Medic)' : 'Standard action'}: Heal DC 15 stops their death saves until they take damage.` };
}
