import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodError } from 'zod';
import type { AppConfig } from '../config.js';
import type { Database } from '../db/index.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signAccessToken } from '../lib/jwt.js';
import { publicUser, requireUser, type PublicUser, type UserRow } from '../lib/auth.js';
import { sha256 } from '../lib/crypto.js';
import { writeAudit } from '../lib/audit.js';

interface RefreshRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  revoked_at: string | null;
  replaced_by: string | null;
  created_at: string;
}

interface SessionResponse {
  access_token: string;
  refresh_token: string;
  token_type: 'bearer';
  expires_in: number;
  user: PublicUser;
}

const credentialsSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required.').max(254),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(200),
  display_name: z.string().trim().max(80).optional()
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('A valid email is required.').max(254),
  password: z.string().min(1).max(200)
});

const refreshSchema = z.object({ refresh_token: z.string().min(10).max(500) });
const changePasswordSchema = z.object({
  current_password: z.string().min(1).max(200),
  new_password: z.string().min(8, 'New password must be at least 8 characters.').max(200)
});

// Equalise login timing for unknown emails without storing a real account.
const dummyPasswordHash = hashPassword(randomBytes(24).toString('hex'));

function invalid(reply: FastifyReply, error: ZodError): FastifyReply {
  const detail = error.issues.map((issue) => `${issue.path.join('.') || 'body'}: ${issue.message}`).join('; ');
  return reply.code(400).send({ detail });
}

function nowIso(): string {
  return new Date().toISOString();
}

async function createSession(
  db: Database,
  config: AppConfig,
  user: UserRow
): Promise<SessionResponse> {
  const { token: accessToken, expiresIn } = await signAccessToken(
    { id: user.id, email: user.email },
    config.secretKey,
    config.accessTokenMinutes
  );
  const refreshToken = randomBytes(48).toString('base64url');
  const tokenId = randomUUID();
  const createdAt = nowIso();
  const expiresAt = new Date(Date.now() + config.refreshTokenDays * 86_400_000).toISOString();
  await db.run(
    `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at)
     VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
    [tokenId, user.id, sha256(refreshToken), expiresAt, createdAt]
  );
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'bearer',
    expires_in: expiresIn,
    user: publicUser(user)
  };
}

async function revokeAllTokens(db: Database, userId: string): Promise<void> {
  await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL', [
    nowIso(),
    userId
  ]);
}

export async function registerAuthRoutes(app: FastifyInstance, deps: { db: Database; config: AppConfig }) {
  const { db, config } = deps;

  app.post('/api/v1/auth/register', async (request, reply) => {
    const parsed = credentialsSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { email, password, display_name } = parsed.data;

    const existing = await db.get<{ id: string }>('SELECT id FROM users WHERE email = ?', [email]);
    if (existing) {
      await writeAudit(db, {
        action: 'auth.register_conflict',
        ip: request.ip,
        metadata: { email }
      });
      return reply.code(409).send({ detail: 'An account with this email already exists.' });
    }

    const now = nowIso();
    const user: UserRow = {
      id: randomUUID(),
      email,
      password_hash: await hashPassword(password),
      display_name: display_name || email.split('@')[0] || null,
      created_at: now,
      updated_at: now
    };
    await db.run(
      `INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [user.id, user.email, user.password_hash, user.display_name, user.created_at, user.updated_at]
    );
    const session = await createSession(db, config, user);
    await writeAudit(db, { userId: user.id, action: 'auth.register', ip: request.ip });
    return reply.code(201).send(session);
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { email, password } = parsed.data;
    const user = await db.get<UserRow>('SELECT * FROM users WHERE email = ?', [email]);
    if (!user) {
      await verifyPassword(password, await dummyPasswordHash);
      await writeAudit(db, { action: 'auth.login_failed', ip: request.ip, metadata: { email } });
      return reply.code(401).send({ detail: 'Invalid email or password.' });
    }
    if (!(await verifyPassword(password, user.password_hash))) {
      await writeAudit(db, { action: 'auth.login_failed', ip: request.ip, metadata: { email } });
      return reply.code(401).send({ detail: 'Invalid email or password.' });
    }
    const session = await createSession(db, config, user);
    await writeAudit(db, { userId: user.id, action: 'auth.login', ip: request.ip });
    return session;
  });

  app.post('/api/v1/auth/refresh', async (request, reply) => {
    const parsed = refreshSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const tokenHash = sha256(parsed.data.refresh_token);
    const token = await db.get<RefreshRow>('SELECT * FROM refresh_tokens WHERE token_hash = ?', [tokenHash]);
    if (!token) {
      return reply.code(401).send({ detail: 'Invalid refresh token.' });
    }

    if (token.revoked_at) {
      // A rotated token being replayed is a strong signal of theft. Kill the family.
      await revokeAllTokens(db, token.user_id);
      await writeAudit(db, {
        userId: token.user_id,
        action: 'auth.refresh_replay',
        ip: request.ip,
        metadata: { token_id: token.id }
      });
      return reply.code(401).send({ detail: 'Refresh token has already been used.' });
    }

    if (new Date(token.expires_at).getTime() <= Date.now()) {
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?', [nowIso(), token.id]);
      return reply.code(401).send({ detail: 'Refresh token has expired.' });
    }

    const user = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [token.user_id]);
    if (!user) {
      return reply.code(401).send({ detail: 'Account no longer exists.' });
    }

    const raw = randomBytes(48).toString('base64url');
    const newId = randomUUID();
    const createdAt = nowIso();
    const expiresAt = new Date(Date.now() + config.refreshTokenDays * 86_400_000).toISOString();
    await db.run(
      `INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, revoked_at, replaced_by, created_at)
       VALUES (?, ?, ?, ?, NULL, NULL, ?)`,
      [newId, user.id, sha256(raw), expiresAt, createdAt]
    );
    await db.run('UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? WHERE id = ?', [
      createdAt,
      newId,
      token.id
    ]);

    const access = await signAccessToken(
      { id: user.id, email: user.email },
      config.secretKey,
      config.accessTokenMinutes
    );
    await writeAudit(db, { userId: user.id, action: 'auth.refresh', ip: request.ip });
    return {
      access_token: access.token,
      refresh_token: raw,
      token_type: 'bearer',
      expires_in: access.expiresIn,
      user: publicUser(user)
    } satisfies SessionResponse;
  });

  app.post('/api/v1/auth/logout', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = refreshSchema.safeParse(request.body);
    if (parsed.success) {
      await db.run('UPDATE refresh_tokens SET revoked_at = ? WHERE user_id = ? AND token_hash = ? AND revoked_at IS NULL', [
        nowIso(),
        user.id,
        sha256(parsed.data.refresh_token)
      ]);
    }
    await writeAudit(db, { userId: user.id, action: 'auth.logout', ip: request.ip });
    return reply.code(204).send();
  });

  app.post('/api/v1/auth/change-password', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    const parsed = changePasswordSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    if (!(await verifyPassword(parsed.data.current_password, user.password_hash))) {
      await writeAudit(db, {
        userId: user.id,
        action: 'auth.password_change_failed',
        ip: request.ip
      });
      return reply.code(400).send({ detail: 'Current password is incorrect.' });
    }
    const passwordHash = await hashPassword(parsed.data.new_password);
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', [
      passwordHash,
      nowIso(),
      user.id
    ]);
    await revokeAllTokens(db, user.id);
    await writeAudit(db, { userId: user.id, action: 'auth.password_changed', ip: request.ip });
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    return publicUser(user);
  });
}
