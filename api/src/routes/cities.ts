import { isAdmin, requireAdmin, requireUser } from '../utils/authUtil';
import { hasCoordinates } from '../utils/coordinates';
import { travelerId } from '../utils/traveler';
import { Router, Request, Response } from 'express';
import { cityService, DuplicateCityError } from '../services/cityService';
import { geocodeService } from '../services/geocodeService';
import { infoService } from '../services/infoService';

const router = Router();

router.get('/api/cities', async (req: Request, res: Response) => {
  const { country_id, state_id, search, page, limit, all, sortBy, sort, includeDisabled } =
    req.query;
  const pageNum = page !== undefined ? Number(Array.isArray(page) ? page[0] : page) : 1;
  const limitNum = limit !== undefined ? Number(Array.isArray(limit) ? limit[0] : limit) : 25;
  const allFlag = all === 'true';
  const rawSortBy = Array.isArray(sortBy) ? sortBy?.[0] : sortBy;
  const sortByStr = (rawSortBy ?? 'cities.name').toString();
  const rawSort = Array.isArray(sort) ? sort?.[0] : sort;
  const sortOrderStr = (rawSort ?? 'asc').toString().toLowerCase();
  const rawCountryId = Array.isArray(country_id) ? country_id?.[0] : country_id;
  const countryIdNum = rawCountryId !== undefined ? Number(rawCountryId) : undefined;
  const rawStateId = Array.isArray(state_id) ? state_id?.[0] : state_id;
  const stateIdNum = rawStateId !== undefined ? Number(rawStateId) : undefined;
  const rawSearch = Array.isArray(search) ? search?.[0] : search;
  const searchStr = rawSearch ? rawSearch.toString() : undefined;

  try {
    const result = await cityService.getCities({
      country_id: countryIdNum,
      state_id: stateIdNum,
      search: searchStr,
      page: pageNum,
      limit: limitNum,
      all: allFlag,
      sortBy: sortByStr,
      sort: sortOrderStr,
      includeDisabled: includeDisabled === 'true',
      userId: await travelerId(req),
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch cities:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch cities';
    return res.status(message.includes('Invalid') ? 400 : 500).json({ error: message });
  }
});

/**
 * Adds a suggested city for someone who is not an admin. They choose the city and
 * their own visited date. Everything else comes from the lookup, not the request.
 */
async function addSuggestedCity(req: Request, res: Response) {
  const { place_id, last_visited } = req.body;
  if (!Number.isSafeInteger(place_id) || place_id <= 0) {
    return res.status(403).json({ error: 'Only admins can enter city details. Pick a city.' });
  }

  let city;
  try {
    city = await geocodeService.getSuggestedCity(place_id);
  } catch (error) {
    console.error('City lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'City lookup is unavailable right now.' });
  }
  if (!city) return res.status(400).json({ error: 'That place is not a city.' });
  if (city.country_id === null) {
    return res.status(400).json({ error: `${city.country} is not in the countries list.` });
  }

  try {
    // The city can do without a Wikipedia term.
    const article = await infoService.findCityArticle(city).catch(() => null);
    const { id } = await cityService.createCity(
      {
        name: city.name,
        lat: city.lat,
        lng: city.lng,
        state_id: city.state_id ?? undefined,
        country_id: city.country_id,
        last_visited,
        wiki_term: article ?? undefined,
      },
      res.locals.actor.id
    );
    return res.status(201).json({ message: 'City added successfully.', id });
  } catch (error) {
    if (error instanceof DuplicateCityError) {
      return res.status(409).json({ error: error.message, code: error.code, id: error.id });
    }
    console.error('Failed to add city:', error);
    return res.status(500).json({ error: 'Failed to add city' });
  }
}

// POST /api/cities
router.post('/api/cities', requireUser, async (req: Request, res: Response) => {
  if (!isAdmin(res.locals.actor) || req.body.place_id !== undefined) {
    return addSuggestedCity(req, res);
  }

  const { name, lat, lng, state_id, country_id, last_visited, wiki_term } = req.body;

  if (typeof name !== 'string' || !name.trim() || !country_id || !hasCoordinates(lat, lng)) {
    return res.status(400).json({
      error: 'City name, latitude, longitude, and country are required.',
    });
  }

  try {
    const result = await cityService.createCity(
      {
        name,
        lat,
        lng,
        state_id,
        country_id,
        last_visited,
        wiki_term,
      },
      res.locals.actor.id
    );

    return res.status(201).json({
      message: 'City added successfully.',
      id: result.id,
    });
  } catch (error) {
    if (error instanceof DuplicateCityError) {
      return res.status(409).json({ error: error.message, code: error.code, id: error.id });
    }
    console.error('Failed to add city:', error);
    return res.status(500).json({ error: 'Failed to add city' });
  }
});

// GET /api/cities/:id
router.get('/api/cities/:id', async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const city = await cityService.getCityById(id, await travelerId(req));

    if (!city) {
      return res.status(404).json({ error: 'City not found.' });
    }

    return res.status(200).json(city);
  } catch (error) {
    console.error('Failed to fetch city:', error);
    return res.status(500).json({ error: 'Failed to fetch city' });
  }
});

// PUT /api/cities/:id
router.put('/api/cities/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { name, lat, lng, state_id, country_id, last_visited, wiki_term } = req.body;

  if (typeof name !== 'string' || !name.trim() || !country_id || !hasCoordinates(lat, lng)) {
    return res.status(400).json({
      error: 'City name, latitude, longitude, and country are required.',
    });
  }

  try {
    const result = await cityService.updateCity(
      id,
      {
        name,
        lat,
        lng,
        state_id,
        country_id,
        last_visited,
        wiki_term,
      },
      res.locals.actor.id
    );

    if (!result.success) {
      return res.status(404).json({ error: 'City not found.' });
    }

    return res.status(200).json({ message: 'City updated successfully.' });
  } catch (error) {
    if (error instanceof DuplicateCityError) {
      return res.status(409).json({ error: error.message, code: error.code });
    }
    console.error('Failed to update city:', error);
    return res.status(500).json({ error: 'Failed to update city' });
  }
});

// DELETE /api/cities/:id
router.delete('/api/cities/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const result = await cityService.deleteCity(id);

    if (!result.success) {
      return res.status(404).json({ error: 'City not found.' });
    }

    return res.status(200).json({ message: 'City deleted successfully.' });
  } catch (error) {
    console.error('Failed to delete city:', error);
    return res.status(500).json({ error: 'Failed to delete city' });
  }
});

// --- City Alias Routes ---

// GET /api/cities/:id/aliases
router.get('/api/cities/:id/aliases', async (req: Request, res: Response) => {
  const { id } = req.params;
  try {
    const aliases = await cityService.getAliases(id);
    return res.status(200).json({ aliases });
  } catch (error) {
    console.error('Failed to fetch aliases:', error);
    return res.status(500).json({ error: 'Failed to fetch aliases' });
  }
});

// POST /api/cities/:id/aliases
router.post('/api/cities/:id/aliases', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { alias } = req.body;

  if (!alias || typeof alias !== 'string' || !alias.trim()) {
    return res.status(400).json({ error: 'Alias is required.' });
  }

  try {
    const city = await cityService.getCityById(id);
    if (!city) {
      return res.status(404).json({ error: 'City not found.' });
    }

    const result = await cityService.addAlias(id, alias);
    return res.status(201).json({ id: result.id });
  } catch (error) {
    console.error('Failed to add alias:', error);
    const message = error instanceof Error ? error.message : '';
    if (message.includes('unique') || message.includes('duplicate')) {
      return res.status(409).json({ error: 'This alias already exists for this city.' });
    }
    return res.status(500).json({ error: 'Failed to add alias.' });
  }
});

// DELETE /api/cities/:cityId/aliases/:aliasId
router.delete(
  '/api/cities/:cityId/aliases/:aliasId',
  requireAdmin,
  async (req: Request, res: Response) => {
    const { aliasId } = req.params;
    try {
      const result = await cityService.removeAlias(aliasId);
      if (!result.success) {
        return res.status(404).json({ error: 'Alias not found.' });
      }
      return res.status(200).json({ success: true });
    } catch (error) {
      console.error('Failed to remove alias:', error);
      return res.status(500).json({ error: 'Failed to remove alias.' });
    }
  }
);

export default router;
