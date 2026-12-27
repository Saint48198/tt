import { randomUUID } from 'crypto';
import jwt from 'jsonwebtoken';

export interface JWTPayload {
  id: number;
  username: string;
  email: string;
  roles: string[];
}

function signingKey(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error('JWT_SECRET is not configured');
  return secret;
}

export function generateToken(payload: JWTPayload): string {
  return jwt.sign(payload, signingKey(), {
    algorithm: 'HS256',
    expiresIn: '1h',
    jwtid: randomUUID(),
  });
}

export function verifyToken(token: string): number {
  const claims = jwt.verify(token, signingKey(), { algorithms: ['HS256'] });
  if (typeof claims === 'string' || !Number.isSafeInteger(claims.id) || claims.id <= 0) {
    throw new Error('Invalid user ID');
  }
  return claims.id;
}
