import { requireAdmin } from '../utils/authUtil';
import { Router, Request, Response } from 'express';
import { statsService } from '../services/statsService';

const router = Router();

// GET /api/stats
router.get('/api/stats', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const stats = await statsService.getDashboardStats(res.locals.actor.id);
    return res.status(200).json(stats);
  } catch (error) {
    console.error('Failed to fetch stats:', error);
    return res.status(500).json({ error: 'Failed to fetch dashboard stats' });
  }
});

// GET /api/stats/analytics
router.get('/api/stats/analytics', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const analytics = await statsService.getAnalytics(res.locals.actor.id);
    return res.status(200).json(analytics);
  } catch (error) {
    console.error('Failed to fetch analytics:', error);
    return res.status(500).json({ error: 'Failed to fetch analytics data' });
  }
});

export default router;
