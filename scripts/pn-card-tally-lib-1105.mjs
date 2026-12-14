/**
 * pn-card-tally-lib-1105.mjs — PLAYABLE-NOTES-PLAN Phase 2 item 2, built in 0.8.351 (lane O-FLOW-UX, decision 23):
 * "an aggregate count of card ids across saved characters (counts only — no names, no content, nothing stored beyond the
 * tally)". The pure part: one saved character document in, card ids out; a tally of them. No character id, character
 * name, owner, notes or any other field of the document ever leaves `cardIdsOf` — only compendium element ids (and the
 * card's own compendium name, when the row carries one, so the list is readable).
 */

/** Element ids as the builder stores them ("ID_FMP_POWER_1234"). */
const ELEMENT_ID = /^ID_[A-Z0-9_]+$/;

/** The id of one selection row, whatever shape the builder version wrote it in. */
export function rowId(row) {
  if (typeof row === 'string') return ELEMENT_ID.test(row) ? row : null;
  if (!row || typeof row !== 'object') return null;
  for (const k of ['internalId', 'elementId', 'id', 'powerId', 'featId']) {
    const v = row[k];
    if (typeof v === 'string' && ELEMENT_ID.test(v)) return v;
  }
  return null;
}

/** The card's compendium name on its row, when there is one (never anything the player typed: only `name` on a row
 *  that also carries an element id). */
export function rowName(row) {
  return row && typeof row === 'object' && typeof row.name === 'string' && rowId(row) ? row.name.slice(0, 80) : null;
}

/** Rows of a selection field, whether an array or a map keyed by level/slot. */
function rowsOf(v) {
  if (Array.isArray(v)) return v;
  if (v && typeof v === 'object') return Object.values(v).flatMap(x => (Array.isArray(x) ? x : [x]));
  return [];
}

/**
 * The card ids one saved character carries, by kind. `doc` is the Firestore document data (`payload` = the builder
 * state). Equipment counts the base item and, when the row carries one, its enchantment (the magic item).
 */
export function cardIdsOf(doc) {
  const p = doc?.payload ?? {};
  const out = { power: [], feat: [], item: [], class: [], race: [], path: [], destiny: [] };
  const push = (kind, row) => { const id = rowId(row); if (id) out[kind].push({ id, name: rowName(row) }); };
  for (const r of rowsOf(p.selectedPowers)) push('power', r);
  for (const r of rowsOf(p.selectedFeats)) push('feat', r);
  for (const r of rowsOf(p.selectedEquipment)) {
    push('item', r);
    if (r && typeof r === 'object' && r.enchantment) push('item', r.enchantment);
  }
  for (const [k, kind] of [['classInternalId', 'class'], ['raceInternalId', 'race'], ['paragonPathInternalId', 'path'], ['epicDestinyInternalId', 'destiny']]) {
    if (typeof p[k] === 'string' && ELEMENT_ID.test(p[k])) out[kind].push({ id: p[k], name: null });
  }
  return out;
}

/** Add one character to the tally: each id counted once per character (how many characters carry it). */
export function addToTally(tally, doc) {
  const ids = cardIdsOf(doc);
  tally.characters = (tally.characters ?? 0) + 1;
  tally.kinds ??= {};
  for (const [kind, rows] of Object.entries(ids)) {
    const seen = new Set();
    const bucket = (tally.kinds[kind] ??= {});
    for (const { id, name } of rows) {
      if (seen.has(id)) continue;
      seen.add(id);
      const e = (bucket[id] ??= { count: 0, name: null });
      e.count += 1;
      if (!e.name && name) e.name = name;
    }
  }
  return tally;
}

/** The tally as ranked lists, most-carried first; ids carried by fewer than `min` characters are left out. */
export function rankTally(tally, { top = 200, min = 1 } = {}) {
  const out = { characters: tally.characters ?? 0, kinds: {} };
  for (const [kind, bucket] of Object.entries(tally.kinds ?? {})) {
    out.kinds[kind] = Object.entries(bucket)
      .filter(([, e]) => e.count >= min)
      .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
      .slice(0, top)
      .map(([id, e]) => ({ id, name: e.name, characters: e.count }));
  }
  return out;
}
