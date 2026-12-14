/**
 * 0.8.351 (B-RULES3): the coin-ledger rows a .dnd4e import writes for `<Details><CarriedMoney>` and `<StoredMoney>`.
 *
 * B-RULES2 made the stash (coins owned, not carried) CB's StoredMoney on export; the importer never read it back, so a
 * round trip lost the stash. The purse is `starting budget − gear spend + ledger − stash` and a stash row MOVES coins
 * from the purse into the stash (utils/coinLedger computePurse), so the stored money arrives as two rows: a plain row
 * that adds it to what the character owns, and a stash row that puts the same coins away. Carried coins stay what
 * CarriedMoney said (on top of the level budget, as before — the budget is ours, not the file's), and the stash is
 * exactly what StoredMoney said.
 */
import { toCopper, type CoinDelta, type CoinTxn } from './coinLedger.js';

export function importedCoinLedger(carried: CoinDelta | null, stored: CoinDelta | null, ts = Date.now()): CoinTxn[] {
  const rows: CoinTxn[] = [];
  if (carried && toCopper(carried) !== 0) {
    rows.push({ ts, delta: { ...carried }, note: 'Carried money from the imported file' });
  }
  if (stored && toCopper(stored) > 0) {
    rows.push({ ts, delta: { ...stored }, note: 'Stored money from the imported file (owned)' });
    rows.push({ ts, delta: { ...stored }, note: 'Stored money from the imported file (put in the stash)', stash: true });
  }
  return rows;
}
