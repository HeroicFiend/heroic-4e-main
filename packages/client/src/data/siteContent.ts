/**
 * Site content that is not a compendium entry (0.8.369): tables the site shows — monster themes and templates,
 * the ghost character template — kept in the database and fetched by key from GET /api/site-content/:key.
 *
 * Each key is fetched at most once per page load (the promise is kept); a failed fetch is forgotten so a later
 * use can try again. A result is one of:
 *   ready       — the content, checked by the reader (shape test, then the full check);
 *   missing     — the server has no such content (404): this site has not installed it;
 *   error       — it could not be loaded (network or server error); a later use retries;
 *   unreadable  — it is there, but this version of the app cannot read it (unknown format, wrong shape, or the
 *                 check found problems). The first few problems go to the console, never the content.
 * Nothing here throws; pages show a plain line for each state and keep working.
 */
import { ref, type Ref } from 'vue';
import { fetchWithRetry, type RetryOptions } from '../api/fetch-retry';

export type SiteContentState = 'loading' | 'ready' | 'missing' | 'error' | 'unreadable';

export interface SiteContentResult<T> {
  state: Exclude<SiteContentState, 'loading'>;
  content: T | null;
}

/** How a page reads one key's content. */
export interface SiteContentReader<T> {
  /** The format numbers this app understands. */
  formats: readonly number[];
  /** The cheap shape test. */
  accept: (content: unknown) => content is T;
  /** The full check: every problem it finds (empty when the content is usable). */
  problems?: (content: unknown) => string[];
}

const BASE: string = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';

let fetchOptions: RetryOptions = {};
/** Replaces how the loader fetches (tests pass a stand-in fetch and no retry delay). */
export function setSiteContentFetch(opts: RetryOptions): void {
  fetchOptions = opts;
}

const pending = new Map<string, Promise<SiteContentResult<unknown>>>();
const settled = new Map<string, SiteContentResult<unknown>>();

/** Forgets every loaded key (tests). */
export function resetSiteContentCache(): void {
  pending.clear();
  settled.clear();
}

async function fetchAndRead<T>(key: string, reader: SiteContentReader<T>): Promise<SiteContentResult<T>> {
  let res: Response;
  try {
    res = await fetchWithRetry(`${BASE}/api/site-content/${encodeURIComponent(key)}`, undefined, fetchOptions);
  } catch {
    return { state: 'error', content: null };
  }
  if (res.status === 404) return { state: 'missing', content: null };
  if (!res.ok) return { state: 'error', content: null };
  let body: { format?: unknown; content?: unknown };
  try {
    body = await res.json();
  } catch {
    return { state: 'error', content: null };
  }
  const format = body?.format;
  if (typeof format !== 'number' || !reader.formats.includes(format)) {
    console.warn(`Site content "${key}": format ${String(format)} is not one this version reads.`);
    return { state: 'unreadable', content: null };
  }
  if (!reader.accept(body.content)) {
    console.warn(`Site content "${key}": not the shape this version reads.`);
    return { state: 'unreadable', content: null };
  }
  const problems = reader.problems?.(body.content) ?? [];
  if (problems.length) {
    console.warn(`Site content "${key}": ${problems.length} problem(s), first: ${problems.slice(0, 3).join(' | ')}`);
    return { state: 'unreadable', content: null };
  }
  return { state: 'ready', content: body.content };
}

/** Loads one key's content (once per page load). Never rejects. */
export function loadSiteContent<T>(key: string, reader: SiteContentReader<T>): Promise<SiteContentResult<T>> {
  let p = pending.get(key) as Promise<SiteContentResult<T>> | undefined;
  if (!p) {
    p = fetchAndRead(key, reader).catch(() => ({ state: 'error' as const, content: null }));
    pending.set(key, p as Promise<SiteContentResult<unknown>>);
    void p.then(r => {
      settled.set(key, r as SiteContentResult<unknown>);
      if (r.state === 'error') pending.delete(key); // the next use fetches again
    });
  }
  return p;
}

/** The result already loaded for a key, without waiting (undefined while loading or before the first use). */
export function peekSiteContent<T>(key: string): SiteContentResult<T> | undefined {
  return settled.get(key) as SiteContentResult<T> | undefined;
}

/** The plain line a page shows for a state other than ready (empty for ready). */
export function siteContentNotice(state: SiteContentState, subject: string, plural = true): string {
  const be = plural ? 'are' : 'is';
  switch (state) {
    case 'loading': return `Loading ${subject.charAt(0).toLowerCase()}${subject.slice(1)}…`;
    case 'missing': return `${subject} ${be} not installed on this site.`;
    case 'error': return `${subject} could not be loaded. Reload the page to try again.`;
    case 'unreadable': return `${subject} on this site ${be} in a form this version of the app cannot read.`;
    default: return '';
  }
}

/** For components: the content (null until ready) and its state. Starts loading at once; after an earlier
 *  error it shows that error and tries again behind it. */
export function useSiteContent<T>(key: string, reader: SiteContentReader<T>): { data: Ref<T | null>; state: Ref<SiteContentState> } {
  const known = peekSiteContent<T>(key);
  const data = ref(known?.content ?? null) as Ref<T | null>;
  const state = ref<SiteContentState>(known?.state ?? 'loading');
  if (!known || known.state === 'error') {
    void loadSiteContent(key, reader).then(r => {
      data.value = r.content;
      state.value = r.state;
    });
  }
  return { data, state };
}
