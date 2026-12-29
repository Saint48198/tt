import { requireUser } from '../utils/authUtil';
import { hasCoordinates } from '../utils/coordinates';
import { Router, Request, Response } from 'express';
import { geocodeService } from '../services/geocodeService';

const router = Router();

// POST /api/geocode
router.post('/api/geocode', requireUser, async (req: Request, res: Response) => {
  const { city, country, place, state, latitude, longitude } = req.body;

  try {
    // Case 1: Reverse Geocoding (Lat, Lng → City, State, Country)
    if (hasCoordinates(latitude, longitude)) {
      const result = await geocodeService.reverseGeocode({ latitude, longitude });
      return res.status(200).json(result);
    }

    // Case 2: Forward Geocoding (City, Country → Lat, Lng) or Place → Lat, Lng
    const result = await geocodeService.forwardGeocode({
      city,
      country,
      place,
      state,
    });
    return res.status(200).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'An unknown error occurred.';

    // Determine status code based on error message
    if (message.includes('No results found')) {
      return res.status(404).json({ error: message });
    }
    if (message.includes('required')) {
      return res.status(400).json({ error: message });
    }

    console.error('Geocode error:', error);
    return res.status(500).json({ error: message });
  }
});

// GET /api/geocode/cities?q=
router.get('/api/geocode/cities', requireUser, async (req: Request, res: Response) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 3 || query.length > 100) {
    return res.status(400).json({ error: 'Enter between 3 and 100 characters.' });
  }

  try {
    return res.status(200).json({ suggestions: await geocodeService.suggestCities(query) });
  } catch (error) {
    console.error('City lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'City lookup is unavailable right now.' });
  }
});

// GET /api/geocode/attractions?q=
router.get('/api/geocode/attractions', requireUser, async (req: Request, res: Response) => {
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  if (query.length < 3 || query.length > 100) {
    return res.status(400).json({ error: 'Enter between 3 and 100 characters.' });
  }

  try {
    return res.status(200).json({ suggestions: await geocodeService.suggestAttractions(query) });
  } catch (error) {
    console.error('Attraction lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'Attraction lookup is unavailable right now.' });
  }
});

// GET /api/geocode/place?lat=&lng=
router.get('/api/geocode/place', requireUser, async (req: Request, res: Response) => {
  const { lat, lng } = req.query;
  if (!hasCoordinates(lat, lng)) {
    return res.status(400).json({ error: 'Latitude and longitude are required.' });
  }

  try {
    const place = await geocodeService.findPlace(Number(lat), Number(lng));
    if (!place) return res.status(404).json({ error: 'No country was found at this location.' });
    return res.status(200).json(place);
  } catch (error) {
    console.error('Place lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'Country lookup is unavailable right now.' });
  }
});

export default router;
