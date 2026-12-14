/**
 * Telling the caller's mistake from the server's own, for the app's error answers (app.ts).
 *
 * Postgres reports a value it cannot read under one code (22P02) whether the value came from the caller (an id in
 * the address that is not a uuid) or from our own data (a text field cast to a number in a query). Only the first is
 * the caller's doing, so the code is not enough by itself: a uuid is recognised by the routine that refused it, or,
 * where a server does not name the routine, by the type named in its message. A failed number cast stays a server
 * error, because the data and the query that met are ours.
 *
 * Text the database cannot hold (22021: a NUL byte, a broken byte sequence) can only have arrived in the request.
 */

/** The answer for a value of the caller's that the database refused, or null when the error is not one of those. */
export function refusedCallerValue(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  const { code, routine, message } = error as { code?: unknown; routine?: unknown; message?: unknown };
  if (code === '22P02') {
    const namesUuid = typeof message === 'string' && /^invalid input syntax for type uuid\b/i.test(message);
    return routine === 'string_to_uuid' || namesUuid ? 'Invalid ID format' : null;
  }
  if (code === '22021') return 'Invalid characters in request';
  return null;
}

/** The status an error asks for when it is a real 4xx or 5xx, else 500 (a thrown value can carry anything). */
export function errorStatus(error: unknown): number {
  const status = (error as { statusCode?: unknown } | null | undefined)?.statusCode;
  return typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599 ? status : 500;
}
