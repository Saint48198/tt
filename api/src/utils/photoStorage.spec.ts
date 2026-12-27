import {
  countrySlugOfKey,
  isOwnUpload,
  isStoredPhotoUrl,
  photoFolder,
  photoKey,
  photoUrl,
} from './photoStorage';

it('puts the username in front of the existing folders', () => {
  expect(photoKey('ScottD', 'a.jpg', 'New Zealand')).toBe('ScottD/uploads/new-zealand/a.jpg');
  expect(photoKey('ScottD', 'a.jpg')).toBe('ScottD/uploads/uncategorized/a.jpg');
});

it('gives different usernames different, safe folders', () => {
  const names = ['a b', 'a-b', 'a/b', 'a.b', 'a!20b', '..', 'José', 'JosE'];
  const folders = names.map(photoFolder);
  expect(new Set(folders).size).toBe(names.length);
  folders.forEach((folder) => expect(folder).toMatch(/^[A-Za-z0-9_!-]+$/));
});

it('reads the country from old and new keys', () => {
  expect(countrySlugOfKey('uploads/italy/a.jpg')).toBe('italy');
  expect(countrySlugOfKey('ScottD/uploads/italy/a.jpg')).toBe('italy');
  expect(countrySlugOfKey('ScottD/uploads/uncategorized/a.jpg')).toBeUndefined();
  expect(countrySlugOfKey('other/italy/a.jpg')).toBeUndefined();
});

it('accepts only files in the own folder of the user', () => {
  const own = 'member/uploads/italy/a.jpg';
  expect(isOwnUpload('member', own, photoUrl(own))).toBe(true);
  expect(isOwnUpload('member', own, 'https://example.org/a.jpg')).toBe(false);
  for (const key of ['ScottD/uploads/italy/a.jpg', 'uploads/italy/a.jpg', 'member2/uploads/a/b']) {
    expect(isOwnUpload('member', key, photoUrl(key))).toBe(false);
  }
  expect(isOwnUpload('member', undefined, undefined)).toBe(false);
});

it('recognizes only URLs in the photo bucket', () => {
  expect(isStoredPhotoUrl(photoUrl('uploads/italy/a.jpg'))).toBe(true);
  for (const url of [
    'http://169.254.169.254/latest',
    photoUrl('').slice(0, -1) + '.evil.test/',
    5,
  ]) {
    expect(isStoredPhotoUrl(url)).toBe(false);
  }
});
