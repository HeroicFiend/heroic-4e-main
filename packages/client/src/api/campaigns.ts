/**
 * Authenticated API client for campaign server endpoints.
 * These endpoints require a Firebase ID token in the Authorization header.
 */

import { getAuth } from 'firebase/auth';
import { normalizeInviteCode } from '../utils/inviteCode.js';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : 'http://localhost:3000';

async function getIdToken(): Promise<string | null> {
  const auth = getAuth();
  const user = auth.currentUser;
  if (!user) return null;
  return user.getIdToken();
}

async function authPost<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const token = await getIdToken();
  const url = BASE ? new URL(path, BASE) : new URL(path, window.location.origin);

  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const data = await res.json().catch(() => ({ error: res.statusText }));
  if (!res.ok) {
    throw new Error(data.error || res.statusText);
  }
  return data as T;
}

export interface JoinCampaignResult {
  campaignId: string;
  alreadyMember?: boolean;
}

export const campaignApi = {
  async joinCampaign(inviteCode: string): Promise<JoinCampaignResult> {
    return authPost<JoinCampaignResult>('/api/campaigns/join', { inviteCode: normalizeInviteCode(inviteCode) });
  },
};
