import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { convertImage, UnreadableImageError } from './convertImage';

/** 320x240 with four colored corners, Display P3 colors, GPS, a date and a 90 degree rotation */
const heic = path.join(__dirname, '__fixtures__', 'rotated-gps.heic');
let dir: string;
let consoleError: jest.SpyInstance;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'convert-spec-'));
  consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true });
  consoleError.mockRestore();
});

function save(content: Buffer | string): string {
  const file = path.join(dir, 'photo.jpg');
  fs.writeFileSync(file, content);
  return file;
}
const toBuffer = (file: string) =>
  convertImage(file, (image, format) => image.toFormat(format).toBuffer());

it('turns a HEIC photo into an upright JPEG with the right colors', async () => {
  const jpeg = await toBuffer(heic);
  const { data, info } = await sharp(jpeg).raw().toBuffer({ resolveWithObject: true });
  expect((await sharp(jpeg).metadata()).format).toBe('jpeg');
  expect([info.width, info.height]).toEqual([240, 320]);

  const colors = { topLeft: [60, 80], topRight: [180, 80], bottomLeft: [60, 240] };
  const pixel = ([x, y]: number[]) => {
    const start = (y * info.width + x) * info.channels;
    return Array.from(data.subarray(start, start + 3));
  };
  const expected = { topLeft: [32, 32, 208], topRight: [208, 32, 32], bottomLeft: [208, 208, 32] };
  for (const corner of Object.keys(colors) as (keyof typeof colors)[]) {
    pixel(colors[corner]).forEach((value, i) => {
      expect(Math.abs(value - expected[corner][i])).toBeLessThan(12);
    });
  }
});

it('converts several HEIC photos at once, also after one that is cut off', async () => {
  const cutOff = save(fs.readFileSync(heic).subarray(0, 1500));
  const results = await Promise.allSettled([toBuffer(cutOff), toBuffer(heic), toBuffer(heic)]);
  expect(results.map(({ status }) => status)).toEqual(['rejected', 'fulfilled', 'fulfilled']);
});

it('keeps PNG files as PNG', async () => {
  const png = await sharp({ create: { width: 4, height: 4, channels: 4, background: '#0000' } })
    .png()
    .toBuffer();
  expect((await sharp(await toBuffer(save(png))).metadata()).format).toBe('png');
});

it('refuses files that are cut off or are not images', async () => {
  const noise = { type: 'gaussian' as const, mean: 128, sigma: 50 };
  const jpeg = await sharp({ create: { width: 200, height: 200, channels: 3, noise } } as never)
    .jpeg()
    .toBuffer();
  await expect(toBuffer(save(jpeg))).resolves.toBeInstanceOf(Buffer);
  for (const content of [jpeg.subarray(0, jpeg.length / 2), 'not an image', '']) {
    await expect(toBuffer(save(content))).rejects.toBeInstanceOf(UnreadableImageError);
  }
});

it('refuses a HEIC photo that would need too much memory', async () => {
  const large = fs.readFileSync(heic);
  // The size is in the "ispe" box, after its name and four bytes of flags
  const size = large.indexOf('ispe') + 8;
  for (let at = size - 8; at >= 0; at = large.indexOf('ispe', at + 1)) {
    large.writeUInt32BE(8064, at + 8);
    large.writeUInt32BE(6048, at + 12);
  }
  await expect(toBuffer(save(large))).rejects.toThrow('up to 25 megapixels');
});
