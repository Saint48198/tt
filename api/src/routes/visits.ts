import { Router, Request, Response } from 'express';
import { isVisitedType, visitService } from '../services/visitService';
import { requireUser } from '../utils/authUtil';

const router = Router();

function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/**
 * PUT /api/visits/:type/:id
 * Saves when the signed-in user last visited a country, state, city or attraction.
 * A null date removes it. Changes nothing for other users.
 */
router.put('/api/visits/:type/:id', requireUser, async (req: Request, res: Response) => {
  const { type, id } = req.params;
  const { last_visited } = req.body ?? {};
  if (!isVisitedType(type) || !/^\d{1,9}$/.test(id)) {
    return res.status(400).json({ error: 'Invalid place' });
  }
  if (last_visited !== null && !isDate(last_visited)) {
    return res.status(400).json({ error: 'last_visited must be a YYYY-MM-DD date or null' });
  }

  try {
    if (!(await visitService.placeExists(type, Number(id)))) {
      return res.status(404).json({ error: 'Place not found' });
    }
    await visitService.setVisit(res.locals.actor.id, type, Number(id), last_visited);
    return res.status(200).json({ message: 'Visited date saved' });
  } catch (error) {
    console.error('Error saving a visited date:', error);
    return res.status(500).json({ error: 'Failed to save the visited date' });
  }
});

export default router;
