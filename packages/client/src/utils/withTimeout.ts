/**
 * 0.8.351 (T-TOUCH): the value of `work`, or a rejection once `ms` have passed without it — for loads that can hang
 * for ever on a phone (a token's art), where the caller has a stand-in to draw instead. A late result is dropped.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, message = 'timed out'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); }),
  ]).finally(() => { if (timer !== undefined) clearTimeout(timer); });
}
