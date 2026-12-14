/**
 * Firebase Auth middleware.
 *
 * When Firebase is configured:
 *   - Extracts Bearer token from Authorization header
 *   - Verifies it with the Firebase Admin SDK
 *   - Attaches the user, built from the verified token ALONE, to the request
 *
 * The server stores no user data (Postgres is the read-only compendium; all user data lives in Firestore), so there
 * is no database read or write here: the Firebase uid is the user's id everywhere the server needs one.
 *
 * When Firebase is NOT configured (local dev):
 *   - request.user stays null
 *   - Protected routes return 401
 *   - Public routes work normally
 */

import type { FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken, isFirebaseEnabled } from '../firebase.js';

/** The parts of a verified Firebase ID token the server reads (firebase-admin's DecodedIdToken satisfies it). */
export interface VerifiedToken {
  uid: string;
  email?: string;
  name?: unknown;
}

export interface AuthUser {
  /** The Firebase Auth uid: the key of the user's documents in Firestore. */
  firebaseUid: string;
  email: string | null;
  displayName: string | null;
}

declare module 'fastify' {
  interface FastifyRequest {
    user: AuthUser | null;
  }
}

export interface AuthDeps {
  verifyToken: (token: string) => Promise<VerifiedToken | null>;
  isFirebaseEnabled: () => boolean;
}

/** The user a verified ID token names. */
export function authUserFromToken(decoded: VerifiedToken): AuthUser {
  return {
    firebaseUid: decoded.uid,
    email: typeof decoded.email === 'string' ? decoded.email : null,
    displayName: typeof decoded.name === 'string' ? decoded.name : null,
  };
}

/** The middleware over its two Firebase calls (tests pass stand-ins). */
export function createAuthMiddleware(deps: AuthDeps) {
  return async function authMiddleware(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
    request.user = null;

    if (!deps.isFirebaseEnabled()) return;

    const authHeader = request.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) return;

    const decoded = await deps.verifyToken(authHeader.substring(7));
    if (!decoded?.uid) return;

    request.user = authUserFromToken(decoded);
  };
}

export const authMiddleware = createAuthMiddleware({ verifyToken, isFirebaseEnabled });

export async function requireAuth(
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<void> {
  if (!request.user) {
    reply.code(401).send({ error: 'Authentication required' });
  }
}
