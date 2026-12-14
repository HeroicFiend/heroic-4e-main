/**
 * Authenticated API client for Proving Grounds server endpoints
 * (week seed + gauntlet submission). Same bearer-token pattern as
 * api/campaigns.ts.
 */

import { getAuth } from 'firebase/auth';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : 'http://localhost:3000';

async function getIdToken(): Promise<string | null> {
  const user = getAuth().currentUser;
  return user ? user.getIdToken() : null;
}

async function request<T>(method: 'GET' | 'POST', path: string, body?: Record<string, unknown>): Promise<T> {
  const token = await getIdToken();
  const url = BASE ? new URL(path, BASE) : new URL(path, window.location.origin);
  const res = await fetch(url.toString(), {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) throw new Error((data as { error?: string; reason?: string }).error || (data as { reason?: string }).reason || res.statusText || `HTTP ${res.status}`);
  return data as T;
}

export const provingApi = {
  get<T>(path: string): Promise<T> { return request<T>('GET', path); },
  post<T>(path: string, body: Record<string, unknown>): Promise<T> { return request<T>('POST', path, body); },
};
