/**
 * "Did this finish, and did it finish in time?"
 *
 * Written for the clipboard: `navigator.clipboard.writeText` does not reject when the document lacks
 * transient user activation or the permission prompt is never answered — it simply stays pending, forever.
 * Code that awaits it stops there, so a Copy button sits on "Copying…" with no result and no fallback (seen
 * on the monster export, and the same shape the character export's Copy button has always had).
 *
 * A rejection and a hang are the same answer to the caller — "that did not work, try the other way" — so
 * this collapses both to false rather than surfacing the difference.
 */

/**
 * True when `work` resolves within `ms`; false if it rejects, or if it has not settled by then.
 *
 * A late resolution is ignored: the answer is whatever was true at the deadline, so a caller that has
 * already moved on to its fallback is never contradicted.
 */
export async function succeededWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work.then(() => true, () => false),
      new Promise<boolean>(resolve => { timer = setTimeout(() => resolve(false), ms); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
