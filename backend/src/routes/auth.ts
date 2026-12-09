import { randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z, type ZodError } from 'zod';
import { createRemoteJWKSet, jwtVerify } from 'jose';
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
  needs_password?: boolean;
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
const setPasswordSchema = changePasswordSchema.pick({ new_password: true });
const noPassword = 'google-sign-in-only';
const androidVerifier = z.string().regex(/^[a-f0-9]{64}$/);
const googleCredentialSchema = z.object({
  credential: z.string().min(1).max(8192),
  android_challenge: androidVerifier.optional()
});
const androidExchangeSchema = z.object({ code: z.string().regex(/^[\w-]{43}$/), verifier: androidVerifier });
const googleKeys = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
const googleNonceCookie = '__Host-avocado-google';
const googleCookieAttributes = 'Path=/; Secure; HttpOnly; SameSite=Strict';
const googleUserQuery = 'SELECT users.* FROM users JOIN google_identities ON google_identities.user_id = users.id WHERE subject = ?';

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
    user: publicUser(user),
    ...(user.password_hash === noPassword ? { needs_password: true } : {})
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
  const googleClientId = config.googleClientId;

  app.get('/api/v1/auth/google', async (_request, reply) => {
    if (!googleClientId) return reply.code(204).send();
    const nonce = randomBytes(32).toString('base64url');
    reply.header('Set-Cookie', `${googleNonceCookie}=${nonce}; ${googleCookieAttributes}; Max-Age=600`);
    return { client_id: googleClientId, nonce };
  });

  app.post('/api/v1/auth/google', async (request, reply) => {
    if (!googleClientId) return reply.code(404).send({ detail: 'Google sign-in is unavailable.' });
    const parsed = googleCredentialSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const nonce = request.headers.cookie?.match(/(?:^|;\s*)__Host-avocado-google=([\w-]{43})(?:;|$)/)?.[1];
    if (!nonce) return reply.code(400).send({ detail: 'Refresh this page and try Google sign-in again.' });

    let identity;
    try {
      ({ payload: identity } = await jwtVerify(parsed.data.credential, googleKeys, {
        issuer: ['https://accounts.google.com', 'accounts.google.com'], audience: googleClientId,
        algorithms: ['RS256'], maxTokenAge: '10m', clockTolerance: 5,
        requiredClaims: ['exp', 'sub', 'nonce', 'email', 'email_verified']
      }));
    } catch {
      return reply.code(400).send({ detail: 'Google sign-in could not be verified. Try again.' });
    }
    if (identity.nonce !== nonce || !identity.sub ||
        identity.email_verified !== true || typeof identity.email !== 'string') {
      return reply.code(400).send({ detail: 'Google sign-in could not be verified. Try again.' });
    }

    if (request.headers.authorization) {
      if (parsed.data.android_challenge) return reply.code(400).send({ detail: 'Start Android sign-in from the Sync screen.' });
      const user = await requireUser(request, reply, db, config);
      if (!user) return;
      if (identity.email.toLowerCase() !== user.email) {
        return reply.code(409).send({ detail: 'Choose the Google account that matches your Avocado email.' });
      }
      await db.run('INSERT INTO google_identities (subject, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
        [identity.sub, user.id]);
      const linked = await db.get<{ user_id: string }>('SELECT user_id FROM google_identities WHERE subject = ?',
        [identity.sub]);
      if (linked?.user_id !== user.id) {
        return reply.code(409).send({ detail: 'This Google account could not be linked.' });
      }
      await writeAudit(db, { userId: user.id, action: 'auth.google_link', ip: request.ip });
      return reply.code(204).send();
    }

    let user = await db.get<UserRow>(googleUserQuery, [identity.sub]);
    if (!user) {
      const email = loginSchema.shape.email.safeParse(identity.email);
      if (!email.success) return reply.code(400).send({ detail: 'Choose a Google account with a valid email.' });
      // A stable ID lets retries finish linking the same new account after an interrupted request.
      const id = `google-${sha256(identity.sub)}`;
      const now = nowIso();
      await db.run(`INSERT INTO users (id, email, password_hash, display_name, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        [id, email.data, noPassword, email.data.split('@')[0] ?? null, now, now]);
      const created = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [id]);
      if (!created) {
        return reply.code(409).send({ detail: 'An Avocado account already uses this email. Sign in with its password, then select Link Google.' });
      }
      await db.run('INSERT INTO google_identities (subject, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
        [identity.sub, id]);
      user = await db.get<UserRow>(googleUserQuery, [identity.sub]);
      if (!user) return reply.code(409).send({ detail: 'This Google account could not be linked.' });
    }
    if (parsed.data.android_challenge) {
      const code = randomBytes(32).toString('base64url');
      await db.run('DELETE FROM android_google_grants WHERE expires_at <= ?', [nowIso()]);
      await db.run('INSERT INTO android_google_grants (code_hash, code_challenge, user_id, expires_at) VALUES (?, ?, ?, ?)',
        [sha256(code), parsed.data.android_challenge, user.id, new Date(Date.now() + 120_000).toISOString()]);
      return { code };
    }
    const session = await createSession(db, config, user);
    await writeAudit(db, { userId: user.id, action: 'auth.google_login', ip: request.ip });
    return session;
  });

  app.post('/api/v1/auth/google/android/exchange', async (request, reply) => {
    if (!googleClientId) return reply.code(404).send({ detail: 'Google sign-in is unavailable.' });
    const parsed = androidExchangeSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const { code, verifier } = parsed.data;
    const grant = await db.get<{ user_id: string }>(
      'DELETE FROM android_google_grants WHERE code_hash = ? AND code_challenge = ? AND expires_at > ? RETURNING user_id',
      [sha256(code), sha256(verifier), nowIso()]
    );
    if (!grant) return reply.code(400).send({ detail: 'This Android sign-in has expired or was already used. Try again.' });
    const user = await db.get<UserRow>('SELECT * FROM users WHERE id = ?', [grant.user_id]);
    if (!user) return reply.code(401).send({ detail: 'Account no longer exists.' });
    const session = await createSession(db, config, user);
    await writeAudit(db, { userId: user.id, action: 'auth.google_android_login', ip: request.ip });
    return session;
  });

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
    if (!user || user.password_hash === noPassword) {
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
      user: publicUser(user),
      ...(user.password_hash === noPassword ? { needs_password: true } : {})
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

  app.post('/api/v1/auth/set-password', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    if (user.password_hash !== noPassword) return reply.code(409).send({ detail: 'Your account already has a password.' });
    const parsed = setPasswordSchema.safeParse(request.body);
    if (!parsed.success) return invalid(reply, parsed.error);
    const updated = await db.get<{ id: string }>(
      'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND password_hash = ? RETURNING id',
      [await hashPassword(parsed.data.new_password), nowIso(), user.id, noPassword]
    );
    if (!updated) return reply.code(409).send({ detail: 'Your account already has a password.' });
    await writeAudit(db, { userId: user.id, action: 'auth.password_set', ip: request.ip });
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', async (request, reply) => {
    const user = await requireUser(request, reply, db, config);
    if (!user) return;
    return publicUser(user);
  });
}
