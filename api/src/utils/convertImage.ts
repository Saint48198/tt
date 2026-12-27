import fs from 'fs';
import sharp, { type Sharp } from 'sharp';
import { Worker } from 'worker_threads';

/**
 * Allows the usual iPhone sizes of 12 and 24 megapixels. Decoding needs a lot of memory: a
 * 48 megapixel photo used more than 1 GB, which is about what the live server has free.
 */
const MAX_HEIC_PIXELS = 25_000_000;
const HEIC_DECODE_TIMEOUT_MS = 60_000;

/** The file could not be converted to a normal image. The message can be shown to the user. */
export class UnreadableImageError extends Error {
  override name = 'UnreadableImageError';
}

interface DecodedImage {
  width: number;
  height: number;
  /** Four bytes per pixel: red, green, blue, alpha */
  data: Uint8Array;
}

// Decoding blocks its thread, and its memory is only freed when the thread ends.
const DECODE_HEIC = `
  const { parentPort, workerData } = require('worker_threads');
  require(workerData.decoder)({ buffer: workerData.file }).then(({ width, height, data }) =>
    parentPort.postMessage({ width, height, data }, [data.buffer])
  );
`;

async function decodeHeic(filePath: string): Promise<DecodedImage> {
  const worker = new Worker(DECODE_HEIC, {
    eval: true,
    workerData: { decoder: require.resolve('heic-decode'), file: fs.readFileSync(filePath) },
  });
  let timeout: NodeJS.Timeout | undefined;
  try {
    return await new Promise((resolve, reject) => {
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', () => reject(new Error('HEIC decoding stopped early')));
      timeout = setTimeout(
        () => reject(new Error('HEIC decoding timed out')),
        HEIC_DECODE_TIMEOUT_MS
      );
    });
  } finally {
    clearTimeout(timeout);
    await worker.terminate();
  }
}

/** Add a color profile to a JPEG. sharp can't label pixels that already use that profile. */
function withColorProfile(jpeg: Buffer, icc: Buffer | undefined): Buffer {
  const length = icc ? icc.length + 16 : 0;
  if (!icc || length > 0xffff) return jpeg;
  const header = Buffer.from('\xff\xe2\0\0ICC_PROFILE\0\x01\x01', 'latin1');
  header.writeUInt16BE(length, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, icc, jpeg.subarray(2)]);
}

// One at a time, because the live server has 2 GB of memory.
let lastHeic: Promise<unknown> = Promise.resolve();

/** iPhones save HEIC photos, which most browsers can't show and sharp can't decode. */
function heicToJpeg(filePath: string, icc: Buffer | undefined): Promise<Buffer> {
  const jpeg = lastHeic.then(async () => {
    // The decoder already turns the image upright.
    const { width, height, data } = await decodeHeic(filePath);
    return sharp(Buffer.from(data.buffer, data.byteOffset, data.byteLength), {
      raw: { width, height, channels: 4 },
    })
      .removeAlpha()
      .jpeg({ quality: 95, chromaSubsampling: '4:4:4' })
      .toBuffer();
  });
  lastHeic = jpeg.catch(() => undefined);
  return jpeg.then((buffer) => withColorProfile(buffer, icc));
}

/**
 * Open an uploaded image, turn it upright and pass it to `convert`. Throws UnreadableImageError
 * when that fails, so that a file nobody can view is never stored as a photo.
 */
export async function convertImage<T>(
  filePath: string,
  convert: (image: Sharp, format: 'jpeg' | 'png') => Promise<T>
): Promise<T> {
  try {
    const { format, compression, width, height, icc } = await sharp(filePath).metadata();
    let input: string | Buffer = filePath;
    if (format === 'heif' && compression === 'hevc') {
      if (width * height > MAX_HEIC_PIXELS) {
        throw new UnreadableImageError(
          'HEIC photos can have up to 25 megapixels. Upload a JPG copy of this one instead.'
        );
      }
      input = await heicToJpeg(filePath, icc);
    }
    // Accept small flaws that browsers also accept, but not a file that is cut off.
    // The orientation is applied first because it is lost with the rest of the metadata.
    const image = sharp(input, { failOn: 'error' }).rotate();
    return await convert(image, format === 'png' ? 'png' : 'jpeg');
  } catch (error) {
    if (error instanceof UnreadableImageError) throw error;
    console.error('Image conversion failed:', error);
    throw new UnreadableImageError(
      'This file could not be read as a photo. It may be damaged. Try a JPG or PNG copy.'
    );
  }
}
