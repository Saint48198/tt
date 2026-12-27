import { Request, Response, RequestHandler } from 'express';
import { db } from '../db';
import { verifyToken, JWTPayload } from './jwt';

export function requestToken(req: Request): string | undefined {
  const cookie = req.cookies?.auth_token;
  if (typeof cookie === 'string' && cookie) return cookie;
  return req.headers.authorization?.match(/^Bearer (\S+)$/i)?.[1];
}

// Look up the session and current permissions together. A signed JWT can outlive
// logout, account deactivation, or a change to the user's roles.
export async function sessionUser(token: unknown): Promise<JWTPayload | undefined> {
  if (!token || typeof token !== 'string') return undefined;
  let id: number;
  try {
    id = verifyToken(token);
  } catch {
    return undefined;
  }

  return db.get<JWTPayload>(
    `SELECT u.id, u.username, u.email,
            ARRAY(SELECT r.name FROM roles r JOIN user_roles ur ON ur.role_id = r.id
                  WHERE ur.user_id = u.id ORDER BY r.name) AS roles
     FROM users u
     JOIN user_tokens t ON t.user_id = u.id
     WHERE u.id = $1 AND t.token = $2 AND u.disabled_date IS NULL`,
    [id, token]
  );
}

export async function authenticateRequest(
  req: Request,
  res: Response,
  token: unknown = requestToken(req)
): Promise<JWTPayload | null> {
  try {
    const user = await sessionUser(token);
    if (user) return user;
    res.status(401).json({ error: 'Unauthorized' });
  } catch {
    res.status(500).json({ error: 'Unable to verify session' });
  }
  return null;
}

function authorize(allowed: (actor: JWTPayload, req: Request) => boolean): RequestHandler {
  return async (req, res, next) => {
    const actor = await authenticateRequest(req, res);
    if (!actor) return;
    if (!allowed(actor, req)) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    res.locals.actor = actor;
    next();
  };
}

export const isAdmin = (actor: JWTPayload) => actor.roles.includes('admin');
/** Any signed-in user */
export const requireUser = authorize(() => true);
export const requireAdmin = authorize(isAdmin);
export const requireSelfOrAdmin = authorize(
  (actor, req) => String(actor.id) === req.params.id || isAdmin(actor)
);
export const requireOwnPassword = authorize((actor, req) => {
  const userId = req.body?.userId;
  return actor.id === userId || String(actor.id) === userId;
});
