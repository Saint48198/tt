import { Request } from 'express';
import { db } from '../db';
import { requestToken, sessionUser } from './authUtil';

/**
 * The user whose visited dates and trips a request is about: the one named in
 * `?username=` (the public pages), or else the signed-in user. Null when there is none.
 */
export async function travelerId(req: Request): Promise<number | null> {
  const { username } = req.query;
  if (username !== undefined) {
    const user = await db.get<{ id: number }>(
      'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND disabled_date IS NULL',
      [String(username)]
    );
    return user?.id ?? null;
  }
  return (await sessionUser(requestToken(req)))?.id ?? null;
}
