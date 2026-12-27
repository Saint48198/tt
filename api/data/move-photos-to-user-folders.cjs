/**
 * Moves photos from uploads/{country}/{file} to {username}/uploads/{country}/{file}.
 *
 *   node move-photos-to-user-folders.cjs               Show what would change. Writes nothing.
 *   node move-photos-to-user-folders.cjs --apply       Copy each file, check the copy, then point
 *                                                      its database row to it. Keeps the old files.
 *   node move-photos-to-user-folders.cjs --delete-old  Remove the old files, only once every row
 *                                                      uses the new layout and has its new file.
 *
 * Every mode is safe to repeat, and continues where a stopped run left off.
 *
 * All environments share one bucket. Run --apply against every database that uses it (live and
 * local) before --delete-old, or the ones that were skipped lose their photos.
 *
 * Needs DATABASE_URL, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY and S3_PHOTO_BUCKET.
 */
const {
  S3Client,
  CopyObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} = require('@aws-sdk/client-s3');
const { Pool } = require('pg');

const CONCURRENCY = 8;
const OLD_KEY = /^uploads\/[^/]+\/[^/]+$/;

// Keep in sync with api/src/utils/photoStorage.ts.
function photoFolder(username) {
  return Array.from(Buffer.from(username, 'utf8'), (byte) => {
    const char = String.fromCharCode(byte);
    return /[A-Za-z0-9_-]/.test(char)
      ? char
      : '!' + byte.toString(16).toUpperCase().padStart(2, '0');
  }).join('');
}

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

/** Run the task for every item, a few at a time. Returns the items that failed. */
async function forEach(items, label, task) {
  const queue = items.slice();
  const failed = [];
  let done = 0;
  const worker = async () => {
    for (let item = queue.shift(); item; item = queue.shift()) {
      try {
        await task(item);
      } catch (error) {
        failed.push(item);
        console.error(`Photo ${item.id} (${item.photo_id}): ${error.name}: ${error.message}`);
      }
      if (++done % 250 === 0) console.log(`${label}: ${done} of ${items.length}`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return failed;
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args[0] ?? '--preview';
  if (args.length > 1 || !['--preview', '--apply', '--delete-old'].includes(mode)) {
    throw new Error('Use --apply, --delete-old, or no option for a preview.');
  }
  const bucket = required('S3_PHOTO_BUCKET');
  const region = required('AWS_REGION');
  const pool = new Pool({ connectionString: required('DATABASE_URL') });
  const s3 = new S3Client({
    region,
    credentials: {
      accessKeyId: required('AWS_ACCESS_KEY_ID'),
      secretAccessKey: required('AWS_SECRET_ACCESS_KEY'),
    },
  });

  /** Size of an object, or null when it does not exist. */
  const sizeOf = async (key) => {
    try {
      return (await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }))).ContentLength;
    } catch (error) {
      // Without permission to list the bucket, S3 answers 403 for a missing object.
      if ([403, 404].includes(error.$metadata?.httpStatusCode)) return null;
      throw error;
    }
  };

  try {
    const { rows } = await pool.query(
      `SELECT p.id, p.photo_id, u.username FROM photos p JOIN users u ON u.id = p.user_id
       WHERE p.photo_id IS NOT NULL ORDER BY p.id`
    );
    const oldRows = [];
    const newRows = [];
    const otherRows = [];
    for (const row of rows) {
      const folder = photoFolder(row.username) + '/';
      if (OLD_KEY.test(row.photo_id)) oldRows.push({ ...row, newKey: folder + row.photo_id });
      else if (row.photo_id.startsWith(folder) && OLD_KEY.test(row.photo_id.slice(folder.length)))
        newRows.push({ ...row, oldKey: row.photo_id.slice(folder.length) });
      else otherRows.push(row);
    }
    console.log(
      `${rows.length} photos: ${oldRows.length} in the old layout, ${newRows.length} in the new layout, ${otherRows.length} other`
    );
    otherRows.slice(0, 5).forEach((row) => console.log(`  other: ${row.id} ${row.photo_id}`));

    if (mode === '--preview') {
      oldRows.slice(0, 5).forEach((row) => console.log(`  ${row.photo_id} -> ${row.newKey}`));
      console.log('Preview only. Nothing was changed.');
      return;
    }

    if (mode === '--apply') {
      const failed = await forEach(oldRows, 'Moved', async (row) => {
        const size = await sizeOf(row.photo_id);
        if (size === null || (await sizeOf(row.newKey)) !== size) {
          await s3.send(
            new CopyObjectCommand({
              Bucket: bucket,
              CopySource: `${bucket}/${row.photo_id}`,
              Key: row.newKey,
            })
          );
          if (size === null || (await sizeOf(row.newKey)) !== size) {
            throw new Error('The copy could not be checked');
          }
        }
        const result = await pool.query(
          'UPDATE photos SET photo_id = $1, url = $2 WHERE id = $3 AND photo_id = $4',
          [
            row.newKey,
            `https://${bucket}.s3.${region}.amazonaws.com/${row.newKey}`,
            row.id,
            row.photo_id,
          ]
        );
        if (result.rowCount !== 1) throw new Error('The photo changed during the move');
      });
      console.log(`Moved ${oldRows.length - failed.length}, failed ${failed.length}.`);
      if (failed.length) process.exitCode = 1;
      return;
    }

    if (oldRows.length) {
      throw new Error(`${oldRows.length} photos still use the old layout. Run --apply first.`);
    }
    let deleted = 0;
    const failed = await forEach(newRows, 'Checked', async (row) => {
      const oldSize = await sizeOf(row.oldKey);
      if (oldSize === null) return;
      if ((await sizeOf(row.photo_id)) !== oldSize) throw new Error('The new file is not complete');
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.oldKey }));
      deleted++;
    });
    console.log(`Deleted ${deleted} old files, failed ${failed.length}.`);
    if (failed.length) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
