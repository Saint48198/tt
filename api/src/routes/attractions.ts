import { isAdmin, requireAdmin, requireUser } from '../utils/authUtil';
import { hasCoordinates } from '../utils/coordinates';
import { travelerId } from '../utils/traveler';
import { Router, Request, Response } from 'express';
import { attractionService, DuplicateAttractionError } from '../services/attractionService';
import { geocodeService } from '../services/geocodeService';
import { infoService } from '../services/infoService';

const router = Router();

// GET /api/attraction-types
router.get('/api/attraction-types', async (_req: Request, res: Response) => {
  try {
    const types = await attractionService.getAttractionTypes();
    return res.status(200).json({ types });
  } catch (error) {
    console.error('Failed to fetch attraction types:', error);
    return res.status(500).json({ error: 'Failed to fetch attraction types.' });
  }
});

// POST /api/attraction-types
router.post('/api/attraction-types', requireAdmin, async (req: Request, res: Response) => {
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required.' });
  }
  try {
    const result = await attractionService.createAttractionType(name.trim());
    return res.status(201).json({ message: 'Type created.', id: result.id });
  } catch (error) {
    console.error('Failed to create attraction type:', error);
    const msg = error instanceof Error ? error.message : 'Failed to create attraction type.';
    return res.status(msg.includes('already exists') ? 409 : 500).json({ error: msg });
  }
});

// PUT /api/attraction-types/:id
router.put('/api/attraction-types/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { name } = req.body;
  if (!name || !name.trim()) {
    return res.status(400).json({ error: 'Name is required.' });
  }
  try {
    const result = await attractionService.updateAttractionType(Number(id), name.trim());
    if (!result.success) {
      return res.status(404).json({ error: 'Type not found.' });
    }
    return res.status(200).json({ message: 'Type updated.' });
  } catch (error) {
    console.error('Failed to update attraction type:', error);
    const msg = error instanceof Error ? error.message : 'Failed to update attraction type.';
    return res.status(msg.includes('already exists') ? 409 : 500).json({ error: msg });
  }
});

// DELETE /api/attraction-types/:id
router.delete('/api/attraction-types/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  try {
    const result = await attractionService.deleteAttractionType(Number(id));
    if (!result.success) {
      return res.status(404).json({ error: 'Type not found.' });
    }
    return res.status(200).json({ message: 'Type deleted.' });
  } catch (error) {
    console.error('Failed to delete attraction type:', error);
    return res.status(500).json({ error: 'Failed to delete attraction type.' });
  }
});

// GET /api/attractions
router.get('/api/attractions', async (req: Request, res: Response) => {
  const { country_id, state_id, search, page, limit, all, sortBy, sortOrder, includeDisabled } =
    req.query;

  const pageNum = page !== undefined ? Number(Array.isArray(page) ? page[0] : page) : 1;

  const limitNum = limit !== undefined ? Number(Array.isArray(limit) ? limit[0] : limit) : 25;

  const rawSortBy = Array.isArray(sortBy) ? sortBy?.[0] : sortBy;
  const sortByStr = (rawSortBy ?? 'attractions.name').toString();

  const rawSortOrder = Array.isArray(sortOrder) ? sortOrder?.[0] : sortOrder;
  const sortOrderStr = (rawSortOrder ?? 'asc').toString().toLowerCase();

  const rawCountryId = Array.isArray(country_id) ? country_id?.[0] : country_id;
  const countryIdNum = rawCountryId !== undefined ? Number(rawCountryId) : undefined;

  const rawStateId = Array.isArray(state_id) ? state_id?.[0] : state_id;
  const stateIdNum = rawStateId !== undefined ? Number(rawStateId) : undefined;

  const rawSearch = Array.isArray(search) ? search?.[0] : search;
  const searchStr = rawSearch ? rawSearch.toString() : undefined;

  try {
    const result = await attractionService.getAttractions({
      country_id: countryIdNum,
      state_id: stateIdNum,
      search: searchStr,
      page: pageNum,
      limit: limitNum,
      all: all === 'true',
      sortBy: sortByStr,
      sortOrder: sortOrderStr,
      includeDisabled: includeDisabled === 'true',
      userId: await travelerId(req),
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch attractions:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch attractions.';
    return res.status(message.includes('Invalid') ? 400 : 500).json({ error: message });
  }
});

/**
 * Adds a suggested attraction. This is the only way for non-admins. They choose the attraction
 * and their own visited date. Everything else comes from the lookups, not the request.
 */
async function addSuggestedAttraction(req: Request, res: Response) {
  const { place_id, last_visited } = req.body;
  if (typeof place_id !== 'string' || !/^([A-Z]|PAD-|WD-Q)\d{1,15}$/.test(place_id)) {
    return res
      .status(403)
      .json({ error: 'Only admins can enter attraction details. Pick an attraction.' });
  }

  let attraction, place;
  try {
    attraction = await geocodeService.getSuggestedAttraction(place_id);
    if (!attraction) return res.status(400).json({ error: 'That place is not an attraction.' });
    place = await geocodeService.findPlace(attraction.lat, attraction.lng);
  } catch (error) {
    console.error('Attraction lookup error:', error instanceof Error ? error.message : error);
    return res.status(502).json({ error: 'Attraction lookup is unavailable right now.' });
  }
  if (!place) return res.status(400).json({ error: 'No country was found at this location.' });
  if (place.country_id === null) {
    return res.status(400).json({ error: `${place.country} is not in the countries list.` });
  }

  try {
    const { name, lat, lng } = attraction;
    // The attraction can do without these.
    const facts = await infoService.getAttractionFacts(attraction).catch(() => null);
    const types = facts ? await attractionService.getAttractionTypes() : [];
    const { id } = await attractionService.createAttraction(
      {
        name,
        lat,
        lng,
        country_id: place.country_id,
        state_ids: place.state_id === null ? [] : [place.state_id],
        type_ids: types.filter(({ slug }) => facts?.types.includes(slug)).map((type) => type.id),
        last_visited,
        wiki_term: facts?.title ?? undefined,
        description: facts?.description,
      },
      res.locals.actor.id
    );
    return res.status(201).json({ message: 'Attraction added successfully.', id });
  } catch (error) {
    if (error instanceof DuplicateAttractionError) {
      return res.status(409).json({ error: error.message, code: error.code, id: error.id });
    }
    console.error('Failed to add attraction:', error);
    return res.status(500).json({ error: 'Failed to add attraction.' });
  }
}

// POST /api/attractions
router.post('/api/attractions', requireUser, async (req: Request, res: Response) => {
  if (!isAdmin(res.locals.actor) || req.body.place_id !== undefined) {
    return addSuggestedAttraction(req, res);
  }

  const {
    name,
    country_id,
    state_id,
    state_ids,
    type_ids,
    lat,
    lng,
    last_visited,
    wiki_term,
    description,
  } = req.body;

  if (typeof name !== 'string' || !name.trim() || !country_id || !hasCoordinates(lat, lng)) {
    return res.status(400).json({
      error: 'Name, country_id, latitude, and longitude are required.',
    });
  }
  if (typeof description === 'string' && description.length > 255) {
    return res.status(400).json({ error: 'Description must be 255 characters or less.' });
  }

  try {
    const result = await attractionService.createAttraction(
      {
        name,
        country_id: Number(country_id),
        state_id: state_id ? Number(state_id) : null,
        state_ids: Array.isArray(state_ids)
          ? state_ids.map(Number).filter((n) => !isNaN(n))
          : undefined,
        type_ids: Array.isArray(type_ids) ? type_ids.map(Number) : [],
        lat: parseFloat(lat),
        lng: parseFloat(lng),
        last_visited,
        wiki_term,
        description: typeof description === 'string' ? description : undefined,
      },
      res.locals.actor.id
    );

    return res.status(201).json({
      message: 'Attraction added successfully.',
      id: result.id,
    });
  } catch (error) {
    if (error instanceof DuplicateAttractionError) {
      return res.status(409).json({ error: error.message, code: error.code, id: error.id });
    }
    console.error('Failed to add attraction:', error);
    return res.status(500).json({ error: 'Failed to add attraction.' });
  }
});

// GET /api/attractions/:id
router.get('/api/attractions/:id', async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const attraction = await attractionService.getAttractionById(id, await travelerId(req));

    if (!attraction) {
      return res.status(404).json({ error: 'Attraction not found.' });
    }

    return res.status(200).json(attraction);
  } catch (error) {
    console.error('Failed to fetch attraction:', error);
    return res.status(500).json({ error: 'Failed to fetch attraction.' });
  }
});

// PUT /api/attractions/:id
router.put('/api/attractions/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const {
    name,
    country_id,
    state_id,
    state_ids,
    type_ids,
    lat,
    lng,
    last_visited,
    wiki_term,
    description,
  } = req.body;

  if (!name || !country_id || !hasCoordinates(lat, lng)) {
    return res.status(400).json({
      error: 'Name, country_id, latitude, and longitude are required.',
    });
  }
  if (typeof description === 'string' && description.length > 255) {
    return res.status(400).json({ error: 'Description must be 255 characters or less.' });
  }

  try {
    const result = await attractionService.updateAttraction(
      id,
      {
        name,
        country_id: Number(country_id),
        state_id: state_id ? Number(state_id) : null,
        state_ids: Array.isArray(state_ids)
          ? state_ids.map(Number).filter((n) => !isNaN(n))
          : undefined,
        type_ids: Array.isArray(type_ids) ? type_ids.map(Number) : [],
        lat: parseFloat(lat),
        lng: parseFloat(lng),
        last_visited,
        wiki_term,
        description: typeof description === 'string' ? description : undefined,
      },
      res.locals.actor.id
    );

    if (!result.success) {
      return res.status(404).json({ error: 'Attraction not found.' });
    }

    return res.status(200).json({ message: 'Attraction updated successfully.' });
  } catch (error) {
    console.error('Failed to update attraction:', error);
    return res.status(500).json({ error: 'Failed to update attraction.' });
  }
});
// DELETE /api/attractions/:id
router.delete('/api/attractions/:id', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;

  try {
    const result = await attractionService.deleteAttraction(id);

    if (!result.success) {
      return res.status(404).json({ error: 'Attraction not found.' });
    }

    return res.status(200).json({ message: 'Attraction deleted successfully.' });
  } catch (error) {
    console.error('Failed to delete attraction:', error);
    return res.status(500).json({ error: 'Failed to delete attraction.' });
  }
});

// --- Attraction Alias Routes ---

// GET /api/attractions/:id/aliases
router.get('/api/attractions/:id/aliases', async (req: Request, res: Response) => {
  const { id } = req.params;
  try {
    const aliases = await attractionService.getAliases(id);
    return res.status(200).json({ aliases });
  } catch (error) {
    console.error('Failed to fetch aliases:', error);
    return res.status(500).json({ error: 'Failed to fetch aliases' });
  }
});

// POST /api/attractions/:id/aliases
router.post('/api/attractions/:id/aliases', requireAdmin, async (req: Request, res: Response) => {
  const { id } = req.params;
  const { alias } = req.body;

  if (!alias || typeof alias !== 'string' || !alias.trim()) {
    return res.status(400).json({ error: 'Alias is required.' });
  }

  try {
    const attraction = await attractionService.getAttractionById(id);
    if (!attraction) {
      return res.status(404).json({ error: 'Attraction not found.' });
    }

    const result = await attractionService.addAlias(id, alias);
    return res.status(201).json({ id: result.id });
  } catch (error) {
    console.error('Failed to add alias:', error);
    const message = error instanceof Error ? error.message : '';
    if (message.includes('unique') || message.includes('duplicate')) {
      return res.status(409).json({ error: 'This alias already exists for this attraction.' });
    }
    return res.status(500).json({ error: 'Failed to add alias.' });
  }
});

// DELETE /api/attractions/:attractionId/aliases/:aliasId
router.delete(
  '/api/attractions/:attractionId/aliases/:aliasId',
  requireAdmin,
  async (req: Request, res: Response) => {
    const { aliasId } = req.params;
    try {
      const result = await attractionService.removeAlias(aliasId);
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
