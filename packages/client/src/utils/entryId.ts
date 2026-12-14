/** Duplicate equipped copies of the same item carry an instance-suffixed
 *  store id ("<entry-uuid>#2") so twin weapons can coexist (a user's
 *  two-blade ranger). Strip the suffix wherever the real entry uuid is
 *  needed — detail fetches, entry previews, exports. */
export function baseEntryId(id: string | undefined | null): string {
  return String(id ?? '').split('#')[0];
}
