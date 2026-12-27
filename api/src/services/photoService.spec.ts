import { S3Client } from '@aws-sdk/client-s3';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { db } from '../db';
import { DuplicatePhotoError, photoService } from './photoService';

jest.mock('../db', () => ({
  db: { get: jest.fn(), run: jest.fn(), exec: jest.fn(), pool: { connect: jest.fn() } },
}));

const send = jest.spyOn(S3Client.prototype, 'send') as jest.Mock;
const query = jest.fn();
const release = jest.fn();
const oldKey = 'uploads/italy/test.jpg';
const base = `https://${process.env.S3_PHOTO_BUCKET || 'app-tt-photos'}.s3.${process.env.AWS_REGION || 'us-east-2'}.amazonaws.com/`;
const move = () =>
  photoService.updatePhoto(
    7,
    'caption',
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    4
  );

beforeEach(() => {
  jest.resetAllMocks();
  send.mockImplementation(async () => ({}));
  (db.get as jest.Mock).mockResolvedValueOnce({
    photo_id: oldKey,
    name: 'New Zealand',
    username: 'ScottD',
  });
  (db.run as jest.Mock).mockResolvedValue({ rowCount: 1 });
  (db.pool.connect as jest.Mock).mockResolvedValue({ query, release });
});

it('saves the new S3 key and URL together before deleting the original', async () => {
  await move();
  const key = send.mock.calls[0][0].input.Key;
  expect(key).toMatch(/^ScottD\/uploads\/new-zealand\/.+\.jpg$/);
  expect(db.run).toHaveBeenCalledWith(
    expect.stringContaining('photo_id = $3, url = $4 WHERE id = $5 AND photo_id = $6'),
    ['caption', 4, key, base + key, 7, oldKey]
  );
  expect(send.mock.calls[1][0].input.Key).toBe(oldKey);
  expect(send.mock.invocationCallOrder[1]).toBeGreaterThan(
    (db.run as jest.Mock).mock.invocationCallOrder[0]
  );
});

it('leaves the S3 file alone when the country stays the same', async () => {
  (db.get as jest.Mock).mockReset();
  (db.get as jest.Mock).mockResolvedValueOnce({
    photo_id: oldKey,
    country_id: 4,
    name: 'Italy',
    username: 'ScottD',
  });
  await move();
  expect(send).not.toHaveBeenCalled();
  expect(db.run).toHaveBeenCalledWith(expect.not.stringContaining('photo_id ='), ['caption', 4, 7]);
});

it('derives an empty country from the assigned city and moves the file there', async () => {
  (db.get as jest.Mock).mockReset();
  (db.get as jest.Mock)
    .mockResolvedValueOnce({ country_id: 4, state_id: null })
    .mockResolvedValueOnce({
      photo_id: oldKey,
      country_id: null,
      name: 'New Zealand',
      username: 'ScottD',
    });
  await photoService.updatePhoto(7, null, undefined, 12, null, undefined, undefined, null, null);
  expect((db.run as jest.Mock).mock.calls[0][1]).toEqual(expect.arrayContaining([12, 4]));
  expect(send.mock.calls[0][0].input.Key).toMatch(/^ScottD\/uploads\/new-zealand\//);
});

it('keeps the original on a failed copy', async () => {
  send.mockRejectedValueOnce(new Error('copy failed'));
  await expect(move()).rejects.toThrow('copy failed');
  expect(db.run).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
});

it('keeps the original when another edit changed the key', async () => {
  (db.run as jest.Mock).mockResolvedValueOnce({ rowCount: 0 });
  await expect(move()).rejects.toThrow('changed');
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][0].input.Key).toBe(send.mock.calls[0][0].input.Key);
});

const request = {
  entityType: 'cities',
  entityId: 9,
  userId: '2',
  photos: [{ url: base + oldKey }],
};

it('matches the current key even when the stored URL is stale, scoped to owner and city', async () => {
  query.mockResolvedValue({ rowCount: 1 });
  await photoService.bulkRemovePhotos(request);
  expect(query).toHaveBeenCalledWith(expect.stringContaining('user_id = $1 AND city_id = $2'), [
    '2',
    9,
    oldKey,
    base + oldKey,
    null,
  ]);
  expect(query).toHaveBeenLastCalledWith('COMMIT');
});

it('supports URL-only attraction records without deriving a key from another host', async () => {
  query.mockResolvedValue({ rowCount: 1 });
  const url = 'https://example.org/pic.jpg';
  await photoService.bulkRemovePhotos({ ...request, entityType: 'attractions', photos: [{ url }] });
  expect(query).toHaveBeenCalledWith(expect.stringContaining('attraction_id = $2'), [
    '2',
    9,
    null,
    url,
    null,
  ]);
});

it.each([0, 2])('rolls back the entire batch when a removal matches %i rows', async (rowCount) => {
  query
    .mockResolvedValueOnce({})
    .mockResolvedValueOnce({ rowCount: 1 })
    .mockResolvedValueOnce({ rowCount });
  await expect(
    photoService.bulkRemovePhotos({ ...request, photos: [...request.photos, { url: 'another' }] })
  ).rejects.toThrow('Invalid');
  expect(query).toHaveBeenLastCalledWith('ROLLBACK');
  expect(release).toHaveBeenCalled();
});

describe('uploading and saving', () => {
  let dir: string;
  let consoleSpies: jest.SpyInstance[];
  let library: { content_hash: string | null; filename: string; created: string | null }[];

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-spec-'));
    library = [];
    consoleSpies = (['log', 'warn', 'error'] as const).map((method) =>
      jest.spyOn(console, method).mockImplementation(() => undefined)
    );
    (db.get as jest.Mock).mockReset();
    (db.get as jest.Mock).mockImplementation(async (sql: string, [hash, filename, date]) => {
      if (!sql.includes('content_hash')) return { id: 1 };
      return library.find(
        (p) =>
          p.content_hash === hash ||
          (p.content_hash === null && p.filename === filename && p.created === date)
      );
    });
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true });
    // Not jest.restoreAllMocks(): that would also restore S3Client.send and reach the real bucket.
    consoleSpies.forEach((spy) => spy.mockRestore());
  });

  async function file(name: string, color: string, orientation?: number) {
    const newFilename = `${path.basename(dir)}-${color}-${Math.random()}.jpg`;
    const filepath = path.join(dir, newFilename);
    let image = sharp({ create: { width: 40, height: 20, channels: 3, background: color } });
    if (orientation) image = image.withMetadata({ orientation });
    await image.jpeg().toFile(filepath);
    return { filepath, newFilename, originalFilename: name };
  }
  const sha256 = (filepath: string) =>
    createHash('sha256').update(fs.readFileSync(filepath)).digest('hex');

  it('uploads different photos that share a filename', async () => {
    const files = [await file('IMG_1.jpg', 'red'), await file('IMG_1.jpg', 'blue')];
    library.push({ content_hash: 'f'.repeat(64), filename: 'IMG_1.jpg', created: null });
    const result = await photoService.uploadPhotos({ username: 'ScottD', files });
    expect(result.images.map(({ index }) => index)).toEqual([0, 1]);
    expect(result.duplicates).toEqual([]);
  });

  it('skips identical photos before S3, in the library and within one upload', async () => {
    const stored = await file('stored.jpg', 'red');
    const fresh = await file('fresh.jpg', 'blue');
    const copy = { ...fresh, filepath: fresh.filepath + '2', originalFilename: 'copy.jpg' };
    fs.copyFileSync(fresh.filepath, copy.filepath);
    library.push({ content_hash: sha256(stored.filepath), filename: 'other.jpg', created: null });

    const result = await photoService.uploadPhotos({
      username: 'ScottD',
      files: [stored, fresh, copy],
    });
    expect(result.images.map(({ index }) => index)).toEqual([1]);
    expect(result.duplicates).toEqual([
      { index: 0, filename: 'stored.jpg' },
      { index: 2, filename: 'copy.jpg' },
    ]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input.Key).toMatch(/^ScottD\/uploads\/uncategorized\/.+\.jpg$/);
  });

  it('matches photos saved without a hash on filename and capture date', async () => {
    const created_date = '2020-01-02T03:04:05.000Z';
    library.push({ content_hash: null, filename: 'IMG_1.jpg', created: created_date });
    const files = [await file('IMG_1.jpg', 'red'), await file('IMG_1.jpg', 'blue')];
    const result = await photoService.uploadPhotos({
      username: 'ScottD',
      files,
      clientExifData: [{ created_date }, { created_date: '2021-01-02T03:04:05.000Z' }],
    });
    expect(result.duplicates.map(({ index }) => index)).toEqual([0]);
    expect(result.images.map(({ index }) => index)).toEqual([1]);
  });

  it('reports a failed file and still uploads the others', async () => {
    const files = [await file('a.jpg', 'red'), await file('b.jpg', 'blue')];
    send.mockRejectedValueOnce(new Error('S3 offline'));
    const result = await photoService.uploadPhotos({ username: 'ScottD', files });
    expect(result.success).toBe(false);
    expect(result.failed).toEqual([{ index: 0, filename: 'a.jpg', error: 'S3 offline' }]);
    expect(result.images.map(({ index }) => index)).toEqual([1]);
    expect(files.some(({ filepath }) => fs.existsSync(filepath))).toBe(false);
  });

  it('fails when no file could be uploaded', async () => {
    send.mockRejectedValue(new Error('S3 offline'));
    await expect(
      photoService.uploadPhotos({ username: 'ScottD', files: [await file('a.jpg', 'red')] })
    ).rejects.toThrow('S3 offline');
  });

  it('turns the image upright before the orientation is dropped', async () => {
    await photoService.uploadPhotos({ username: 'ScottD', files: [await file('a.jpg', 'red', 6)] });
    const meta = await sharp(send.mock.calls[0][0].input.Body).metadata();
    expect([meta.width, meta.height]).toEqual([20, 40]);
  });

  it('stores a HEIC photo as a JPEG with its date and location', async () => {
    const heic = await file('IMG_1.HEIC', 'red');
    fs.copyFileSync(path.join(__dirname, '../utils/__fixtures__/rotated-gps.heic'), heic.filepath);
    const { images } = await photoService.uploadPhotos({ username: 'ScottD', files: [heic] });
    const { Body, ContentType, Key } = send.mock.calls[0][0].input;
    expect((await sharp(Body).metadata()).format).toBe('jpeg');
    expect(ContentType).toBe('image/jpeg');
    expect(Key).toMatch(/^ScottD\/uploads\/uncategorized\/[0-9a-f-]{36}\.jpg$/);
    expect(images[0].created_date).toBe('2024-07-04T18:30:15.000Z');
    expect(images[0].exif?.latitude).toBeCloseTo(-33.8568, 4);
    expect(images[0].exif?.longitude).toBeCloseTo(151.2153, 4);
  });

  it('never stores a file that is not an image, and still uploads the others', async () => {
    const files = [await file('notes.jpg', 'red'), await file('b.jpg', 'blue')];
    fs.writeFileSync(files[0].filepath, 'not an image');
    const result = await photoService.uploadPhotos({ username: 'ScottD', files });
    expect(result.success).toBe(false);
    expect(result.failed).toEqual([
      { index: 0, filename: 'notes.jpg', error: expect.stringContaining('could not be read') },
    ]);
    expect(result.images.map(({ index }) => index)).toEqual([1]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(files.some((f) => fs.existsSync(`/tmp/optimized-${f.newFilename}`))).toBe(false);
  });

  it('tells a duplicate from any other error when saving', async () => {
    const save = () => photoService.addPhotoToDb({ photo_id: 'key', url: 'url', user_id: 1 });
    (db.run as jest.Mock).mockRejectedValueOnce(
      Object.assign(new Error('unique'), { constraint: 'idx_photos_content_hash_unique' })
    );
    await expect(save()).rejects.toBeInstanceOf(DuplicatePhotoError);
    (db.run as jest.Mock).mockRejectedValueOnce(new Error('DB offline'));
    await expect(save()).rejects.toThrow('DB offline');
  });

  it('stores the capture date, filename, hash and zero coordinates of gallery photos', async () => {
    query.mockResolvedValue({ rows: [] });
    const created_date = '2020-01-02T03:04:05.000Z';
    const result = await photoService.bulkAddPhotos({
      entityType: 'cities',
      entityId: 9,
      userId: '2',
      photos: [
        {
          photo_id: 'key',
          url: 'url',
          latitude: 0,
          longitude: 7,
          created_date,
          original_filename: 'a.jpg',
          content_hash: 'abc',
        },
      ],
    });
    const insert = query.mock.calls.find(([sql]) => sql.includes('INSERT INTO photos'));
    expect(insert?.[1]).toEqual(expect.arrayContaining([0, 7, created_date, 'a.jpg', 'abc']));
    // No row came back, so the database skipped it as a duplicate.
    expect(result.duplicates).toEqual(['a.jpg']);
  });
});
