import { randomUUID } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

export interface AccessClaims {
  sub: string;
  email: string;
  type: 'access';
}

export async function signAccessToken(
  user: { id: string; email: string },
  secret: string,
  minutes: number
): Promise<{ token: string; expiresIn: number }> {
  const expiresIn = minutes * 60;
  const token = await new SignJWT({ email: user.email, type: 'access' })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(user.id)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${expiresIn}s`)
    .sign(new TextEncoder().encode(secret));
  return { token, expiresIn };
}

export async function verifyAccessToken(token: string, secret: string): Promise<AccessClaims | null> {
  try {
    const { payload } = await jwtVerify(token, new TextEncoder().encode(secret), {
      algorithms: ['HS256']
    });
    if (payload.type !== 'access' || typeof payload.sub !== 'string' || typeof payload.email !== 'string') {
      return null;
    }
    return { sub: payload.sub, email: payload.email, type: 'access' };
  } catch {
    return null;
  }
}
