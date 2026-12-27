import { S3Client } from '@aws-sdk/client-s3';
import { db } from '../db';
import { photoService } from './photoService';

jest.mock('../db', () => ({
  db: { get: jest.fn(), run: jest.fn(), pool: { connect: jest.fn() } },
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
  (db.get as jest.Mock).mockResolvedValueOnce({ photo_id: oldKey, name: 'New Zealand' });
  (db.run as jest.Mock).mockResolvedValue({ rowCount: 1 });
  (db.pool.connect as jest.Mock).mockResolvedValue({ query, release });
});

it('saves the new S3 key and URL together before deleting the original', async () => {
  await move();
  const key = send.mock.calls[0][0].input.Key;
  expect(key).toMatch(/^uploads\/new-zealand\/.+\.jpg$/);
  expect(db.run).toHaveBeenCalledWith(
    expect.stringContaining('photo_id = $3, url = $4 WHERE id = $5 AND photo_id = $6'),
    ['caption', 4, key, base + key, 7, oldKey]
  );
  expect(send.mock.calls[1][0].input.Key).toBe(oldKey);
  expect(send.mock.invocationCallOrder[1]).toBeGreaterThan(
    (db.run as jest.Mock).mock.invocationCallOrder[0]
  );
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
