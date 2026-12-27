import { authenticateRequest, isAdmin, requireAdmin, requireUser } from '../utils/authUtil';
import { Router, Request, RequestHandler, Response } from 'express';
import { DuplicatePhotoError, photoService } from '../services/photoService';
import { db } from '../db';
import { slugMatches, slugOf } from '../utils/slug';
import { isOwnUpload, isStoredPhotoUrl } from '../utils/photoStorage';
import formidable from 'formidable';

const router = Router();

/** Lets a user change only their own photos. Admins can change every photo. */
function requirePhotoOwner(photoId: (req: Request) => unknown): RequestHandler[] {
  return [
    requireUser,
    async (req, res, next) => {
      if (isAdmin(res.locals.actor)) return next();
      const id = Number(photoId(req));
      if (!Number.isSafeInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'Invalid photo id' });
      }
      try {
        const ownerId = await photoService.getPhotoOwnerId(id);
        if (ownerId === undefined) return res.status(404).json({ error: 'Photo not found.' });
        if (ownerId !== res.locals.actor.id) return res.status(403).json({ error: 'Forbidden' });
        return next();
      } catch (error) {
        console.error('Failed to check the photo owner:', error);
        return res.status(500).json({ error: 'Failed to check the photo owner' });
      }
    },
  ];
}

/**
 * A photo row controls its S3 file, so a user may only save files from their own folder.
 * Otherwise they could add someone else's file and then delete it.
 */
function maySave(res: Response, photo: { photo_id?: unknown; url?: unknown }): boolean {
  const { actor } = res.locals;
  return isAdmin(actor) || isOwnUpload(actor.username, photo?.photo_id, photo?.url);
}

// GET /api/photos
router.get('/api/photos', requireAdmin, async (req: Request, res: Response) => {
  try {
    const result = await photoService.getPhotos();
    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch photos:', error);
    return res.status(500).json({ error: 'Failed to fetch photos' });
  }
});

// GET /api/photos/map — photos with resolved location coordinates for map display
router.get('/api/photos/map', async (req: Request, res: Response) => {
  try {
    let cityId: number | undefined;
    let attractionId: number | undefined;
    let countryId: number | undefined;
    let stateId: number | undefined;
    let entityName: string | undefined;
    // A filter that matches nothing must not fall back to every photo.
    const noMatch = () => res.status(200).json({ photos: [] });

    const countrySlug = slugOf(req.query.country);
    if (countrySlug) {
      const country = await db.get<{ id: number; name: string }>(
        `SELECT id, name FROM countries
         WHERE (LOWER(abbreviation) = $1 OR LOWER(name) = $1 OR ${slugMatches('name')})
           AND disabled_date IS NULL
         ORDER BY id LIMIT 1`,
        [countrySlug]
      );
      if (!country) return noMatch();
      countryId = country.id;
      entityName = country.name;
    }

    const stateSlug = slugOf(req.query.state);
    if (stateSlug) {
      const state = await db.get<{ id: number; name: string }>(
        `SELECT id, name FROM states
         WHERE (LOWER(abbr) = $1 OR LOWER(name) = $1 OR ${slugMatches('name')})
           AND ($2::int IS NULL OR country_id = $2)
           AND disabled_date IS NULL
         ORDER BY id LIMIT 1`,
        [stateSlug, countryId ?? null]
      );
      if (!state) return noMatch();
      stateId = state.id;
      entityName = state.name;
    }

    const citySlug = slugOf(req.query.city);
    if (citySlug) {
      const city = await db.get<{ id: number; name: string }>(
        `SELECT id, name FROM cities
         WHERE (LOWER(name) = $1 OR ${slugMatches('name')})
           AND ($2::int IS NULL OR country_id = $2)
           AND ($3::int IS NULL OR state_id = $3)
           AND disabled_date IS NULL
         ORDER BY id LIMIT 1`,
        [citySlug, countryId ?? null, stateId ?? null]
      );
      if (!city) return noMatch();
      cityId = city.id;
      entityName = city.name;
    }

    const attractionSlug = slugOf(req.query.attraction);
    if (attractionSlug) {
      const attraction = await db.get<{ id: number; name: string }>(
        `SELECT id, name FROM attractions
         WHERE (LOWER(name) = $1 OR ${slugMatches('name')})
           AND ($2::int IS NULL OR country_id = $2)
           AND ($3::int IS NULL OR EXISTS (
             SELECT 1 FROM attraction_state_assignments asa
             WHERE asa.attraction_id = attractions.id AND asa.state_id = $3))
           AND disabled_date IS NULL
         ORDER BY id LIMIT 1`,
        [attractionSlug, countryId ?? null, stateId ?? null]
      );
      if (!attraction) return noMatch();
      attractionId = attraction.id;
      entityName = attraction.name;
    }

    const photos = await photoService.getPhotosForMap({ cityId, attractionId, countryId, stateId });
    return res.status(200).json({ photos, entityName });
  } catch (error) {
    console.error('Failed to fetch photos for map:', error);
    return res.status(500).json({ error: 'Failed to fetch photos for map' });
  }
});

// GET /api/photos/all
router.get('/api/photos/all', requireUser, async (req: Request, res: Response) => {
  try {
    const page = req.query.page ? Number(req.query.page) : 1;
    const limit = req.query.limit ? Number(req.query.limit) : 25;
    const search = req.query.search as string | undefined;
    const noTags = req.query.noTags === 'true';
    const entityType = req.query.entityType as string | undefined;
    const entityId = req.query.entityId ? Number(req.query.entityId) : undefined;
    const sortBy = req.query.sortBy as string | undefined;
    const sortOrder = req.query.sortOrder as string | undefined;

    const result = await photoService.getAllPhotosMerged({
      page,
      limit,
      search,
      noTags,
      entityType,
      entityId,
      sortBy,
      sortOrder,
      userId: isAdmin(res.locals.actor) ? undefined : res.locals.actor.id,
    });
    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch all photos:', error);
    return res.status(500).json({ error: 'Failed to fetch photos' });
  }
});

// GET /api/photos/:entityType/:entityId
router.get('/api/photos/:entityType/:entityId', async (req: Request, res: Response) => {
  const { entityType, entityId } = req.params;
  const { page, limit } = req.query;

  if (!entityType || !entityId || Number.isNaN(Number(entityId))) {
    return res.status(400).json({ error: 'Invalid entityType or entityId' });
  }

  const pageNum = page !== undefined ? Number(Array.isArray(page) ? page[0] : page) : 1;
  const limitNum = limit !== undefined ? Number(Array.isArray(limit) ? limit[0] : limit) : 15;

  try {
    const result = await photoService.getPhotosByEntity(entityType, entityId, pageNum, limitNum);
    return res.status(200).json(result);
  } catch (error) {
    console.error('Failed to fetch photos:', error);
    const message = error instanceof Error ? error.message : 'Failed to fetch photos';

    if (message.includes('Invalid')) {
      return res.status(400).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// ...existing code...

// POST /api/photos/suggest-titles
router.post('/api/photos/suggest-titles', requireUser, async (req: Request, res: Response) => {
  try {
    const { imageBase64, imageUrl, mimeType, hints } = req.body || {};

    let base64 = imageBase64;

    // If a URL is provided instead of base64, fetch the image server-side
    if (!base64 && imageUrl) {
      if (!isStoredPhotoUrl(imageUrl)) {
        return res.status(400).json({ error: 'The image must be one of the stored photos' });
      }
      const imgResp = await fetch(imageUrl);
      if (!imgResp.ok) {
        return res.status(400).json({ error: 'Failed to fetch image from URL' });
      }
      const contentType = imgResp.headers.get('content-type') || 'image/jpeg';
      const arrayBuffer = await imgResp.arrayBuffer();
      const b64 = Buffer.from(arrayBuffer).toString('base64');
      base64 = `data:${contentType};base64,${b64}`;
    }

    const result = await photoService.suggestTitles({
      imageBase64: base64,
      mimeType,
      hints,
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error('suggest-titles error:', error);
    const message = error instanceof Error ? error.message : 'Failed to generate suggestions';

    if (message.includes('required') || message.includes('Missing')) {
      return res.status(400).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// POST /api/photos/add/:entityType/:entityId
router.post(
  '/api/photos/add/:entityType/:entityId',
  requireAdmin,
  async (req: Request, res: Response) => {
    const { entityType, entityId } = req.params;

    if (!entityType || !entityId || Number.isNaN(Number(entityId))) {
      return res.status(400).json({ error: 'Invalid entityType or entityId' });
    }

    const { url, caption } = req.body;

    try {
      const result = await photoService.addPhotoByEntity({
        entityType,
        entityId: Number(entityId),
        url,
        userId: String(res.locals.actor.id),
        caption,
      });

      return res.status(201).json({
        message: 'Photo added successfully.',
        id: result.id,
      });
    } catch (error) {
      console.error('Failed to add photo:', error);
      const message = error instanceof Error ? error.message : 'Failed to add photo';

      if (message.includes('Invalid') || message.includes('Missing')) {
        return res.status(400).json({ error: message });
      }

      return res.status(500).json({ error: message });
    }
  }
);

// POST /api/photos/bulk/add
router.post('/api/photos/bulk/add', requireUser, async (req: Request, res: Response) => {
  try {
    const { entityType, entityId, photos } = req.body;

    if (!entityType || !entityId || !photos) {
      return res.status(400).json({ error: 'Missing required fields' });
    }
    if (!Array.isArray(photos)) {
      return res.status(400).json({ error: 'Invalid photos' });
    }
    if (!photos.every((photo) => maySave(res, photo))) {
      return res.status(403).json({ error: 'You can only add photos that you uploaded.' });
    }

    const result = await photoService.bulkAddPhotos({
      entityType,
      entityId,
      photos,
      userId: String(res.locals.actor.id),
    });

    return res
      .status(201)
      .json({ message: 'Photos added successfully', duplicates: result.duplicates });
  } catch (error) {
    console.error('Failed to add photos:', error);
    const message = error instanceof Error ? error.message : 'Failed to add photos';

    if (message.includes('Invalid') || message.includes('Missing')) {
      return res.status(400).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// DELETE /api/photos/bulk/remove
router.delete('/api/photos/bulk/remove', async (req: Request, res: Response) => {
  try {
    const payload = await authenticateRequest(req, res);
    if (!payload) return;

    const { entityType, entityId, photos } = req.body;

    if (!entityType || !entityId || !photos) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const result = await photoService.bulkRemovePhotos({
      entityType,
      entityId,
      photos,
      userId: String(payload.id),
    });

    return res.status(200).json({ message: 'Photos removed successfully' });
  } catch (error) {
    console.error('Failed to remove photos:', error);
    const message = error instanceof Error ? error.message : 'Failed to remove photos';

    if (message.includes('Invalid') || message.includes('Missing')) {
      return res.status(400).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// GET /api/photos/search
router.get('/api/photos/search', requireAdmin, async (req: Request, res: Response) => {
  try {
    const rawFolder = req.query.folder;
    const folder = (
      typeof rawFolder === 'string'
        ? rawFolder
        : Array.isArray(rawFolder)
          ? rawFolder[0]
          : undefined
    ) as string | undefined;

    const rawTag = req.query.tag;
    const tag = (
      typeof rawTag === 'string' ? rawTag : Array.isArray(rawTag) ? rawTag[0] : undefined
    ) as string | undefined;

    const rawMaxResults = req.query.max_results;
    const maxResultsStr = (
      typeof rawMaxResults === 'string'
        ? rawMaxResults
        : Array.isArray(rawMaxResults)
          ? rawMaxResults[0]
          : undefined
    ) as string | undefined;

    const maxResults = maxResultsStr ? Number(maxResultsStr) : 10;

    const rawNextCursor = req.query.next_cursor;
    const nextCursor = (
      typeof rawNextCursor === 'string'
        ? rawNextCursor
        : Array.isArray(rawNextCursor)
          ? rawNextCursor[0]
          : undefined
    ) as string | undefined;

    const result = await photoService.searchPhotos({
      folder,
      tag,
      max_results: maxResults,
      next_cursor: nextCursor,
    });

    return res.status(200).json(result);
  } catch (error) {
    console.error('Cloudinary API error:', error);
    return res.status(500).json({ error: 'Failed to fetch photos' });
  }
});

// POST /api/photos/upload
router.post('/api/photos/upload', requireUser, async (req: Request, res: Response) => {
  const reqId = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  console.log(`[${reqId}] ▶ POST /api/photos/upload received`);
  try {
    const form = formidable({
      multiples: true,
      uploadDir: '/tmp',
      keepExtensions: true,
      maxFileSize: 50 * 1024 * 1024, // 50MB per file
      maxTotalFileSize: 500 * 1024 * 1024, // 500MB total
      maxFiles: 50,
    });

    console.log(`[${reqId}] stage=form-parse starting`);

    // Wire up granular event logging so a stalled parse is never silent
    form.on('error', (err) => console.error(`[${reqId}] form:error`, err));
    form.on('aborted', () => console.error(`[${reqId}] form:aborted (client disconnected)`));
    form.on('progress', (received, expected) => {
      console.log(`[${reqId}] form:progress ${received}/${expected}`);
    });
    // Files are reported as they finish writing. Keep the order they were sent in, because the
    // client matches metadata and results by position.
    const sentOrder: unknown[] = [];
    form.on('fileBegin', (_name, file) => sentOrder.push(file));
    form.on('file', (name, file) => {
      console.log(
        `[${reqId}] form:file name=${name} originalFilename=${file.originalFilename} size=${file.size}`
      );
    });
    req.on('close', () => console.log(`[${reqId}] req:close`));
    req.on('aborted', () => console.error(`[${reqId}] req:aborted`));
    req.on('error', (err) => console.error(`[${reqId}] req:error`, err));

    const { fields, files } = await new Promise<{ fields: unknown; files: unknown }>(
      (resolve, reject) => {
        form.parse(req, (err, parsedFields, parsedFiles) => {
          if (err) return reject(err);
          return resolve({ fields: parsedFields, files: parsedFiles });
        });
      }
    );
    console.log(`[${reqId}] stage=form-parse done`);

    const fieldsObj = (fields || {}) as Record<string, unknown>;
    const filesObj = (files || {}) as Record<string, unknown>;

    console.log(`[${reqId}] Files keys:`, Object.keys(filesObj));
    const fileField = filesObj['files'];
    console.log(
      `[${reqId}] fileField type:`,
      typeof fileField,
      'isArray:',
      Array.isArray(fileField),
      'length:',
      Array.isArray(fileField) ? fileField.length : fileField ? 1 : 0
    );

    if (!fileField) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const uploadedFilesRaw = Array.isArray(fileField) ? fileField : [fileField];
    const uploadedFiles = uploadedFilesRaw.filter(
      (f): f is { filepath: string; newFilename: string; originalFilename?: string } =>
        !!f &&
        typeof f === 'object' &&
        typeof (f as { filepath?: unknown }).filepath === 'string' &&
        typeof (f as { newFilename?: unknown }).newFilename === 'string'
    );
    uploadedFiles.sort((a, b) => sentOrder.indexOf(a) - sentOrder.indexOf(b));

    if (uploadedFiles.length === 0) {
      return res.status(400).json({ error: 'No valid files uploaded' });
    }

    const firstFieldValue = (v: unknown): string | undefined => {
      if (v == null) return undefined;
      if (Array.isArray(v)) return v[0] != null ? String(v[0]) : undefined;
      return String(v);
    };

    const visibility = firstFieldValue(fieldsObj['visibility']);
    const tagsRaw = firstFieldValue(fieldsObj['tags']);
    const title = firstFieldValue(fieldsObj['title']) ?? '';
    const description = firstFieldValue(fieldsObj['description']) ?? '';
    const country = firstFieldValue(fieldsObj['country']);
    const exifDataRaw = firstFieldValue(fieldsObj['exifData']);
    let clientExifData:
      | Array<{
          title?: string;
          keywords?: string[];
          latitude?: number;
          longitude?: number;
          created_date?: string;
          content_hash?: string;
        }>
      | undefined;
    try {
      if (exifDataRaw) clientExifData = JSON.parse(exifDataRaw);
    } catch {
      /* ignore parse errors */
    }

    console.log(
      `[${reqId}] stage=uploadPhotos starting — ${uploadedFiles.length} file(s), country=${country}`
    );

    const result = await photoService.uploadPhotos({
      username: res.locals.actor.username,
      files: uploadedFiles.map((f) => ({
        filepath: f.filepath,
        newFilename: f.newFilename,
        originalFilename: f.originalFilename || undefined,
      })),
      visibility,
      tags: tagsRaw,
      title,
      description,
      country,
      clientExifData,
    });

    console.log(`[${reqId}] stage=uploadPhotos done — ${result.images.length} image(s) uploaded`);
    return res.status(200).json(result);
  } catch (error) {
    console.error(`[${reqId}] Upload error:`, error);
    const message = error instanceof Error ? error.message : 'Failed to upload images';
    if ((error as { code?: number }).code === 1009) {
      return res.status(400).json({ error: 'Upload file is too large' });
    }
    return res.status(500).json({ error: message });
  }
});

// POST /api/photos/add — add a Cloudinary photo to the database
router.post('/api/photos/add', requireUser, async (req: Request, res: Response) => {
  const {
    photo_id,
    url,
    caption,
    city_id,
    attraction_id,
    latitude,
    longitude,
    tags,
    country_id,
    state_id,
    created_date,
    original_filename,
    content_hash,
  } = req.body;

  if (!photo_id || !url) {
    return res.status(400).json({ error: 'Missing required fields: photo_id and url.' });
  }
  if (!maySave(res, { photo_id, url })) {
    return res.status(403).json({ error: 'You can only add photos that you uploaded.' });
  }

  try {
    const result = await photoService.addPhotoToDb({
      photo_id,
      url,
      caption,
      city_id,
      attraction_id,
      user_id: res.locals.actor.id,
      latitude: latitude != null ? Number(latitude) : undefined,
      longitude: longitude != null ? Number(longitude) : undefined,
      country_id: country_id != null ? Number(country_id) : undefined,
      state_id: state_id != null ? Number(state_id) : undefined,
      tags: Array.isArray(tags) ? tags : undefined,
      created_date: created_date || undefined,
      original_filename: original_filename || undefined,
      content_hash: content_hash || undefined,
    });
    return res.status(201).json({ message: 'Photo added to database.', id: result.id });
  } catch (error) {
    if (error instanceof DuplicatePhotoError) {
      return res.status(409).json({ error: error.message, code: error.code });
    }
    console.error('Failed to add photo:', error);
    const message = error instanceof Error ? error.message : 'Failed to add photo';
    return res.status(500).json({ error: message });
  }
});

const ownPhotoById = requirePhotoOwner((req) => req.params.id);

// PATCH /api/photos/:id
router.patch('/api/photos/:id', ownPhotoById, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id || Number.isNaN(Number(id))) {
    return res.status(400).json({ error: 'Invalid photo id' });
  }

  const { caption, tags, city_id, attraction_id, latitude, longitude, state_id, country_id } =
    req.body;

  try {
    await photoService.updatePhoto(
      Number(id),
      caption ?? null,
      tags,
      city_id,
      attraction_id,
      latitude,
      longitude,
      state_id,
      country_id
    );
    return res.status(200).json({ message: 'Photo updated successfully.' });
  } catch (error) {
    console.error('Failed to update photo:', error);
    const message = error instanceof Error ? error.message : 'Failed to update photo';

    if (message.includes('not found')) {
      return res.status(404).json({ error: message });
    }

    return res.status(500).json({ error: message });
  }
});

// DELETE /api/photos/remove/:entityType/:entityId
router.delete(
  '/api/photos/remove/:entityType/:entityId',
  requirePhotoOwner((req) => req.body?.photoId),
  async (req: Request, res: Response) => {
    const { entityType, entityId } = req.params;

    if (!entityType || !entityId || Number.isNaN(Number(entityId))) {
      return res.status(400).json({ error: 'Invalid entityType or entityId' });
    }

    const { photoId } = req.body;

    if (!photoId) {
      return res.status(400).json({ error: 'Missing required field: photoId.' });
    }

    try {
      await photoService.removePhoto({
        entityType,
        entityId: Number(entityId),
        photoId,
      });

      return res.status(200).json({ message: 'Photo removed successfully.' });
    } catch (error) {
      console.error('Failed to remove photo:', error);
      const message = error instanceof Error ? error.message : 'Failed to remove photo';

      if (
        message.includes('Invalid') ||
        message.includes('Missing') ||
        message.includes('not found')
      ) {
        return res.status(message.includes('not found') ? 404 : 400).json({ error: message });
      }

      return res.status(500).json({ error: message });
    }
  }
);

// DELETE /api/photos/:id — delete a photo by DB id (removes from S3 and database)
router.delete('/api/photos/:id', ownPhotoById, async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id || Number.isNaN(Number(id))) {
    return res.status(400).json({ error: 'Invalid photo id' });
  }

  try {
    await photoService.deletePhotoById(Number(id));
    return res.status(200).json({ message: 'Photo deleted successfully.' });
  } catch (error) {
    console.error('Failed to delete photo:', error);
    const message = error instanceof Error ? error.message : 'Failed to delete photo';
    if (message.includes('not found')) {
      return res.status(404).json({ error: message });
    }
    return res.status(500).json({ error: message });
  }
});

export default router;
