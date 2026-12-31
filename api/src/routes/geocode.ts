import { requireUser } from '../utils/authUtil';
import { hasCoordinates } from '../utils/coordinates';
import { Router, Request, Response } from 'express';
import { Area, geocodeService } from '../services/geocodeService';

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

/**
 * Answers a type-ahead. The suggestions can be limited to a country or state in our lists
 * with country_id and state_id.
 */
const answerSuggestions =
  (what: string, suggest: (query: string, area?: Area) => Promise<unknown[]>) =>
  async (req: Request, res: Response) => {
    const { q, country_id, state_id } = req.query;
    const query = typeof q === 'string' ? q.trim() : '';
    if (query.length < 3 || query.length > 100) {
      return res.status(400).json({ error: 'Enter between 3 and 100 characters.' });
    }
    const ids = [country_id, state_id];
    if (!ids.every((id) => id === undefined || /^[1-9]\d{0,8}$/.test(String(id)))) {
      return res.status(400).json({ error: 'Invalid country_id or state_id.' });
    }

    try {
      const [countryId, stateId] = ids.map((id) => (id === undefined ? undefined : Number(id)));
      if (countryId === undefined && stateId === undefined) {
        return res.status(200).json({ suggestions: await suggest(query) });
      }
      const area = await geocodeService.getArea(countryId, stateId);
      if (!area) return res.status(400).json({ error: 'Unknown country or state.' });
      return res.status(200).json({ suggestions: await suggest(query, area) });
    } catch (error) {
      console.error(`${what} lookup error:`, error instanceof Error ? error.message : error);
      return res.status(502).json({ error: `${what} lookup is unavailable right now.` });
    }
  };

// GET /api/geocode/cities?q=&country_id=&state_id=
router.get(
  '/api/geocode/cities',
  requireUser,
  answerSuggestions('City', (query, area) => geocodeService.suggestCities(query, area))
);

// GET /api/geocode/attractions?q=&country_id=&state_id=
router.get(
  '/api/geocode/attractions',
  requireUser,
  answerSuggestions('Attraction', (query, area) => geocodeService.suggestAttractions(query, area))
);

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

/** Answers with the place where a photo was probably taken. The photo itself is not a clue. */
const answerGuess =
  (what: string, guess: (lat: number, lng: number, photoId?: number) => Promise<unknown>) =>
  async (req: Request, res: Response) => {
    const { lat, lng, photo_id } = req.query;
    if (!hasCoordinates(lat, lng)) {
      return res.status(400).json({ error: 'Latitude and longitude are required.' });
    }
    if (photo_id !== undefined && !/^[1-9]\d{0,8}$/.test(String(photo_id))) {
      return res.status(400).json({ error: 'Invalid photo_id.' });
    }

    try {
      const photoId = photo_id === undefined ? undefined : Number(photo_id);
      const place = await guess(Number(lat), Number(lng), photoId);
      if (!place) {
        return res.status(404).json({ error: `No ${what} was found near this location.` });
      }
      return res.status(200).json(place);
    } catch (error) {
      console.error(`Guess of ${what} failed:`, error instanceof Error ? error.message : error);
      return res.status(502).json({ error: `The ${what} lookup is unavailable right now.` });
    }
  };

// GET /api/geocode/city-guess?lat=&lng=&photo_id=
router.get(
  '/api/geocode/city-guess',
  requireUser,
  answerGuess('city', (lat, lng, photoId) => geocodeService.guessCity(lat, lng, photoId))
);

// GET /api/geocode/attraction-guess?lat=&lng=&photo_id=
router.get(
  '/api/geocode/attraction-guess',
  requireUser,
  answerGuess('attraction', async (lat, lng, photoId) => {
    const guesses = await geocodeService.guessAttractions(lat, lng, photoId);
    return guesses.length > 0 ? { guesses } : undefined;
  })
);

export default router;
