import { requireUser } from '../utils/authUtil';
import { travelerId } from '../utils/traveler';
import { Router, Request, Response } from 'express';
import { PlanCityError, tripService } from '../services/tripService';

const router = Router();

/**
 * GET /api/trips
 * The trips of ?username=, or else of the signed-in user
 */
router.get('/api/trips', async (req: Request, res: Response) => {
  try {
    const trips = await tripService.getTrips(await travelerId(req));
    return res.status(200).json(trips);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to fetch trips' });
  }
});

/**
 * POST /api/trips
 */
router.post('/api/trips', requireUser, async (req: Request, res: Response) => {
  try {
    const { name, notes, plan } = req.body ?? {};

    if (!name) {
      return res.status(400).json({ error: 'Trip name is required' });
    }

    const result = await tripService.createTrip({ name, notes, plan }, res.locals.actor.id);

    return res.status(201).json({ id: result.id });
  } catch (error) {
    if (error instanceof PlanCityError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error(error);
    return res.status(500).json({ error: 'Failed to create trip' });
  }
});

router.all('/api/trips', (req: Request, res: Response) => {
  res.setHeader('Allow', 'GET, POST');
  return res.status(405).end(`Method ${req.method} Not Allowed`);
});

/**
 * GET /api/trips/countries-visited
 * Returns countries visited in the last 5 years with name, dates, and lat/lng
 */
router.get('/api/trips/countries-visited', async (req: Request, res: Response) => {
  try {
    const countries = await tripService.getCountriesVisitedLastFiveYears(await travelerId(req));
    return res.status(200).json(countries);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to fetch countries visited' });
  }
});

/**
 * GET /api/trips/:id
 */
router.get('/api/trips/:id', async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const trip = await tripService.getTripById(id, await travelerId(req));

    if (!trip) {
      return res.status(404).json({ error: 'Trip not found' });
    }

    return res.status(200).json(trip);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to fetch trip' });
  }
});

/**
 * PUT /api/trips/:id
 */
router.put('/api/trips/:id', requireUser, async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const { name, notes, plan } = req.body ?? {};

    const result = await tripService.updateTrip(id, { name, notes, plan }, res.locals.actor.id);
    if (!result.success) return res.status(404).json({ error: 'Trip not found' });

    return res.status(200).json({ changes: result.changes });
  } catch (error) {
    if (error instanceof PlanCityError) {
      return res.status(error.status).json({ error: error.message });
    }
    console.error(error);
    return res.status(500).json({ error: 'Failed to update trip' });
  }
});

/**
 * DELETE /api/trips/:id
 */
router.delete('/api/trips/:id', requireUser, async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const result = await tripService.deleteTrip(id, res.locals.actor.id);
    if (!result.success) return res.status(404).json({ error: 'Trip not found' });
    return res.status(200).json({ changes: result.changes });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: 'Failed to delete trip' });
  }
});

router.all('/api/trips/:id', (req: Request, res: Response) => {
  res.setHeader('Allow', 'GET, PUT, DELETE');
  return res.status(405).end(`Method ${req.method} Not Allowed`);
});

export default router;
