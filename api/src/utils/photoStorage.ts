export const photoBucket = () => process.env.S3_PHOTO_BUCKET || 'app-tt-photos';
export const photoRegion = () => process.env.AWS_REGION || 'us-east-2';

/** Public URL of an object in the photo bucket. */
export function photoUrl(key: string): string {
  return `https://${photoBucket()}.s3.${photoRegion()}.amazonaws.com/${key}`;
}

/** True for files in our own photo bucket. Check this before the server fetches a URL it was sent. */
export function isStoredPhotoUrl(url: unknown): url is string {
  return typeof url === 'string' && url.startsWith(photoUrl(''));
}

/**
 * Root folder of a user's photos: their username. Characters that are awkward in S3 keys become
 * !XX codes, so that two different usernames can never share a folder.
 * Keep in sync with api/data/move-photos-to-user-folders.cjs.
 */
export function photoFolder(username: string): string {
  return Array.from(Buffer.from(username, 'utf8'), (byte) => {
    const char = String.fromCharCode(byte);
    return /[A-Za-z0-9_-]/.test(char)
      ? char
      : '!' + byte.toString(16).toUpperCase().padStart(2, '0');
  }).join('');
}

/** S3 object key of a photo: {username}/uploads/{country}/{file} */
export function photoKey(username: string, file: string, country?: string): string {
  const slug = country
    ? country
        .toLowerCase()
        .replace(/\s+/g, '-')
        .replace(/[^a-z0-9-]/g, '')
    : 'uncategorized';
  return `${photoFolder(username)}/uploads/${slug}/${file}`;
}

/** Country part of a photo key, with or without a user folder in front. */
export function countrySlugOfKey(key: string): string | undefined {
  const slug = /^(?:[^/]+\/)?uploads\/([^/]+)\/[^/]+$/.exec(key)?.[1];
  return slug === 'uncategorized' ? undefined : slug;
}

/** True when the key and URL are a file in this user's own folder. */
export function isOwnUpload(username: string, key: unknown, url: unknown): boolean {
  return (
    typeof key === 'string' &&
    key.startsWith(`${photoFolder(username)}/uploads/`) &&
    url === photoUrl(key)
  );
}
