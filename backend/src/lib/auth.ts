import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Database } from '../db/index.js';
import type { AppConfig } from '../config.js';
import { credentialVersion, verifyAccessToken } from './jwt.js';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string | null;
  created_at: string;
  updated_at: string;
}

export interface PublicUser {
  id: string;
  email: string;
  display_name: string | null;
  created_at: string;
}

export function publicUser(user: UserRow): PublicUser {
  return {
    id: user.id,
    email: user.email,
    display_name: user.display_name,
    created_at: user.created_at
  };
}

export async function requireUser(
  request: FastifyRequest,
  reply: FastifyReply,
  db: Database,
  config: AppConfig
): Promise<UserRow | null> {
  const header = request.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    reply.code(401).send({ detail: 'Authentication required.' });
    return null;
  }
  const claims = await verifyAccessToken(header.slice('Bearer '.length).trim(), config.secretKey);
  if (!claims) {
    reply.code(401).send({ detail: 'Invalid or expired access token.' });
    return null;
  }
  const user = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [claims.sub]);
  if (!user || claims.credential !== credentialVersion(user.password_hash, config.secretKey)) {
    reply.code(401).send({ detail: 'Account no longer exists.' });
    return null;
  }
  return user;
}
