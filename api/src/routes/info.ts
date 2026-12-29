import { Router, Request, Response } from 'express';
import { infoService } from '../services/infoService';
import { requireUser } from '../utils/authUtil';
import { hasCoordinates } from '../utils/coordinates';

const router = Router();

// GET /api/info?query=...
router.get('/api/info', async (req: Request, res: Response) => {
  const rawQuery = req.query.query;
  const query = Array.isArray(rawQuery) ? rawQuery[0] : rawQuery;

  try {
    const result = await infoService.getInfo(query as string);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch data from Wikipedia:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch data from Wikipedia.';

    if (message.includes('required') || message.includes('must be a string')) {
      return res.status(400).json({ error: message });
    }

    if (message.includes('No results found') || message.includes('Page not found')) {
      return res.status(404).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// GET /api/info/city?name=&state=&country=&lat=&lng=
router.get('/api/info/city', requireUser, async (req: Request, res: Response) => {
  const { name, state, country, lat, lng } = req.query;
  if (
    typeof name !== 'string' ||
    !name.trim() ||
    typeof country !== 'string' ||
    !country.trim() ||
    !hasCoordinates(lat, lng)
  ) {
    return res
      .status(400)
      .json({ error: 'City name, country, latitude, and longitude are required.' });
  }

  try {
    const title = await infoService.findCityArticle({
      name,
      state: typeof state === 'string' ? state : undefined,
      country,
      lat: Number(lat),
      lng: Number(lng),
    });
    return res.status(200).json({ title });
  } catch (error) {
    console.error('Wikipedia lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'Wikipedia lookup is unavailable right now.' });
  }
});

// GET /api/info/attraction?name=&wikidata=&lat=&lng=
router.get('/api/info/attraction', requireUser, async (req: Request, res: Response) => {
  const { name, wikidata, lat, lng } = req.query;
  if (typeof name !== 'string' || !name.trim() || !hasCoordinates(lat, lng)) {
    return res
      .status(400)
      .json({ error: 'Attraction name, latitude, and longitude are required.' });
  }

  try {
    const facts = await infoService.getAttractionFacts({
      name,
      wikidata: typeof wikidata === 'string' && /^Q\d{1,12}$/.test(wikidata) ? wikidata : undefined,
      lat: Number(lat),
      lng: Number(lng),
    });
    return res.status(200).json(facts);
  } catch (error) {
    console.error('Attraction facts error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'Attraction lookup is unavailable right now.' });
  }
});

export default router;
