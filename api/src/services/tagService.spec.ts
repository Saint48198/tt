import { db } from '../db';
import { tagService } from './tagService';

jest.mock('../db', () => ({
  db: { all: jest.fn(), exec: jest.fn(), pool: { connect: jest.fn() } },
}));

describe('searchTags', () => {
  const names = ['beach', 'Beach-House', 'c++', 'a.b', 'axb', 'new-york', '東京', 'a'.repeat(200)];
  const search = async (query: string) => (await tagService.searchTags(query)).tags;

  beforeEach(() => (db.all as jest.Mock).mockResolvedValue(names.map((name) => ({ name }))));

  it.each(['beach', 'BEACH*', 'each', 'b*h', 'b?ach', '*house', 'n*y*k', 'zzz', '東', '*', '??-*'])(
    'returns the same tags as before for %s',
    async (query) => {
      const before = new RegExp(query.replace(/\*/g, '.*').replace(/\?/g, '.'), 'i');
      expect(await search(query)).toEqual(names.filter((name) => before.test(name)));
    }
  );

  it('treats regular expression characters as plain text', async () => {
    expect(await search('c++')).toEqual(['c++']);
    expect(await search('a.b')).toEqual(['a.b']);
    for (const query of ['(', '[', '\\', '^beach', 'beach|axb'])
      expect(await search(query)).toEqual([]);
  });

  it('answers patterns that used to backtrack without stalling', async () => {
    const start = Date.now();
    expect(await search('(a+)+$')).toEqual([]);
    expect(await search('a*'.repeat(49) + '!')).toEqual([]);
    expect(Date.now() - start).toBeLessThan(500);
  });

  it('rejects queries over 100 characters', async () => {
    await expect(search('a'.repeat(100))).resolves.toHaveLength(1);
    await expect(search('a'.repeat(101))).rejects.toThrow('Invalid query');
  });
});

describe('cleanupTags', () => {
  // Applies the service's statements to in-memory rows. No database is involved.
  async function cleanup(names: string[]) {
    const tags = new Map(names.map((name, i) => [i + 1, name]));
    const links = new Map(names.map((_name, i) => [i + 1, i + 1])); // photo id -> tag id
    const query = jest.fn(async (sql: string, params: (string | number)[] = []) => {
      if (sql.startsWith('SELECT id, name')) {
        return { rows: [...tags].map(([id, name]) => ({ id, name })) };
      }
      if (sql.startsWith('UPDATE photo_tags')) {
        for (const [photo, tag] of links)
          if (tag === params[1]) links.set(photo, Number(params[0]));
      } else if (sql.startsWith('DELETE FROM photo_tags')) {
        for (const [photo, tag] of links) if (tag === params[0]) links.delete(photo);
      } else if (sql.startsWith('DELETE FROM tags')) {
        tags.delete(Number(params[0]));
      } else if (sql.startsWith('UPDATE tags')) {
        const [name, id] = params;
        if ([...tags].some(([other, used]) => other !== id && used === name))
          throw new Error('dup');
        tags.set(Number(id), String(name));
      } else if (!['BEGIN', 'COMMIT'].includes(sql)) throw new Error(`Unexpected SQL: ${sql}`);
      return { rows: [] };
    });
    (db.pool.connect as jest.Mock).mockResolvedValue({ query, release: jest.fn() });
    const result = await tagService.cleanupTags();
    return {
      result,
      photoTags: [...links.values()].map((id) => tags.get(id)),
      tags: [...tags.values()],
    };
  }

  it('keeps tags in different scripts apart', async () => {
    const names = ['日本', '東京', 'москва', 'हिन्दी', 'می\u200Cخواهم', 'café', 'cafe'];
    const { result, photoTags } = await cleanup(names);
    expect(photoTags).toEqual(names);
    expect(result.removed).toBe(0);
  });

  it('still merges spelling variants', async () => {
    const { result, tags, photoTags } = await cleanup([
      'New York',
      'new-york',
      'Café',
      'cafe\u0301',
    ]);
    expect(tags).toEqual(['new-york', 'café']);
    expect(photoTags).toEqual(['new-york', 'new-york', 'café', 'café']);
    expect(result.removed).toBe(2);
  });

  it('leaves tags without letters or numbers unchanged', async () => {
    const names = ['❤️', '🏖️', '!!!', 'beach'];
    expect((await cleanup(names)).tags).toEqual(names);
  });
});
