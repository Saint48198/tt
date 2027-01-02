import express from 'express';
import cookieParser from 'cookie-parser';
import { once } from 'events';
import { Server } from 'http';
import { AddressInfo } from 'net';
import { db } from '../db';
import { generateToken } from '../utils/jwt';
import { photoService } from '../services/photoService';
import users from './users';
import roles from './roles';
import photos from './photos';
import cities from './cities';
import attractions from './attractions';
import tags from './tags';
import { photoUrl } from '../utils/photoStorage';
import session from './session';
import { attractionService, DuplicateAttractionError } from '../services/attractionService';
import { cityService, DuplicateCityError } from '../services/cityService';
import { geocodeService } from '../services/geocodeService';
import { infoService } from '../services/infoService';
import { sessionService } from '../services/sessionService';
import { DuplicateUserError, userService } from '../services/userService';

jest.mock('../db', () => ({
  db: { get: jest.fn(), all: jest.fn(), run: jest.fn(), pool: { connect: jest.fn() } },
}));
jest.mock('../services/photoService', () => ({
  photoService: {
    updatePhoto: jest.fn(),
    deletePhotoById: jest.fn(),
    uploadPhotos: jest.fn(),
    bulkRemovePhotos: jest.fn(),
    getPhotosForMap: jest.fn().mockResolvedValue([]),
    getAllPhotosMerged: jest.fn().mockResolvedValue({ photos: [] }),
    addPhotoToDb: jest.fn().mockResolvedValue({ id: 9 }),
    bulkAddPhotos: jest.fn().mockResolvedValue({ duplicates: [] }),
    removePhoto: jest.fn(),
    suggestTitles: jest.fn(),
    // Photo 1 belongs to the member and photo 2 to the admin
    getPhotoOwnerId: jest.fn(async (id: number) => (id <= 2 ? id : undefined)),
  },
}));

const member = { id: 1, username: 'member', email: 'member@example.test', roles: [] };
const admin = { id: 2, username: 'admin', email: 'admin@example.test', roles: ['admin'] };
const originalSecret = process.env.JWT_SECRET;
let server: Server;
let origin: string;
let memberToken: string;
let adminToken: string;
const sessions = new Map<string, typeof admin | typeof member>();

beforeAll(async () => {
  delete process.env.TURNSTILE_SITE_KEY;
  delete process.env.TURNSTILE_SECRET_KEY;
  process.env.JWT_SECRET = 'local-access-test';
  memberToken = generateToken(member);
  adminToken = generateToken(admin);
  sessions.set(memberToken, member);
  sessions.set(adminToken, admin);
  (db.get as jest.Mock).mockImplementation((sql: string, params: unknown[]) => {
    if (sql.includes('JOIN user_tokens')) return sessions.get(String(params[1]));
    if (/google_|password_hash|SELECT\s+(u\.)?\*/i.test(sql))
      throw new Error('Sensitive fields selected');
    return Number(params[0]) === 1 ? member : admin;
  });
  (db.all as jest.Mock).mockImplementation((sql: string) => {
    if (/google_|password_hash|SELECT\s+(u\.)?\*/i.test(sql))
      throw new Error('Sensitive fields selected');
    return [member, admin];
  });
  (db.run as jest.Mock).mockResolvedValue({ rowCount: 1 });
  const app = express();
  app.use(express.json(), cookieParser(), session, users, roles, photos, cities, attractions, tags);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
  if (originalSecret === undefined) delete process.env.JWT_SECRET;
  else process.env.JWT_SECRET = originalSecret;
});

beforeEach(() => jest.clearAllMocks());

function request(method: string, path: string, token?: string, body: object = {}) {
  return fetch(origin + '/api/' + path, {
    method,
    headers: { 'Content-Type': 'application/json', Cookie: token ? 'auth_token=' + token : '' },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  });
}

it.each([
  'GET users',
  'POST users',
  'GET users/2',
  'PUT users/2',
  'DELETE users/2',
  'POST users/2/avatar',
  'DELETE users/2/avatar',
  'PUT users/2/password',
  'POST user/change-password',
  'POST user-roles',
  'DELETE user-roles',
  'GET roles',
  'GET roles/2',
  'PUT roles/2',
  'POST roles',
  'DELETE roles/2',
  'GET photos',
  'PATCH photos/2',
  'DELETE photos/2',
  'POST photos/add',
  'POST photos/add/cities/2',
  'POST photos/bulk/add',
  'DELETE photos/remove/cities/2',
  'POST cities',
  'PUT cities/2',
  'DELETE cities/2',
  'POST cities/2/aliases',
  'DELETE cities/2/aliases/3',
  'POST attractions',
  'PUT attractions/2',
  'DELETE attractions/2',
  'POST attractions/2/aliases',
  'DELETE attractions/2/aliases/3',
  'POST attraction-types',
  'PUT attraction-types/2',
  'DELETE attraction-types/2',
  'POST tags/cleanup',
  'POST tags/merge',
])('blocks signed-out and unauthorized requests to %s', async (route) => {
  const [method, path] = route.split(' ');
  const foreign = {
    photo_id: 'admin/uploads/italy/a.jpg',
    url: photoUrl('admin/uploads/italy/a.jpg'),
  };
  const body = {
    ...foreign,
    userId: 2,
    country_id: 2,
    email: 'changed@example.test',
    roles: ['admin'],
    photoId: 2,
    entityType: 'cities',
    entityId: 2,
    photos: [foreign],
  };
  expect((await request(method, path, undefined, body)).status).toBe(401);
  expect((await request(method, path, memberToken, body)).status).toBe(403);
  expect(db.run).not.toHaveBeenCalled();
  expect(photoService.updatePhoto).not.toHaveBeenCalled();
  expect(photoService.uploadPhotos).not.toHaveBeenCalled();
  expect(photoService.deletePhotoById).not.toHaveBeenCalled();
  expect(photoService.addPhotoToDb).not.toHaveBeenCalled();
  expect(photoService.bulkAddPhotos).not.toHaveBeenCalled();
  expect(photoService.removePhoto).not.toHaveBeenCalled();
});

it('allows self-service edits and blocks credential, role and avatar overrides', async () => {
  expect((await request('PUT', 'users/1', memberToken, { email: 'new@example.test' })).status).toBe(
    200
  );
  for (const field of ['passwordHash', 'password_hash', 'roles', 'profile_icon']) {
    expect((await request('PUT', 'users/1', memberToken, { [field]: 'override' })).status).toBe(
      400
    );
  }
  expect(db.run).toHaveBeenCalledTimes(1);
});

it('explains when a profile picture is not an image', async () => {
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  const body = new FormData();
  body.append('file', new Blob(['not an image'], { type: 'image/jpeg' }), 'me.jpg');
  const response = await fetch(`${origin}/api/users/1/avatar`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${memberToken}` },
    body,
  });
  log.mockRestore();
  error.mockRestore();
  expect(response.status).toBe(400);
  expect((await response.json()).error).toContain('could not be read');
  expect(db.run).not.toHaveBeenCalled();
});

it('returns only profile fields for self, admin detail and admin list', async () => {
  for (const [path, token] of [
    ['users/1', memberToken],
    ['users/2', adminToken],
    ['users?all=true', adminToken],
  ]) {
    const result = await request('GET', path, token);
    expect(result.status).toBe(200);
    const data = await result.json();
    expect(data.users ?? [data]).toContainEqual(
      member.id === data.id || data.users ? member : admin
    );
    expect(JSON.stringify(data)).not.toMatch(/google_|password_hash/);
  }
  expect((await request('GET', 'users/token', adminToken)).status).toBe(404);
});

it('uses current permissions and rejects revoked and invalid tokens', async () => {
  const token = generateToken(admin);
  sessions.set(token, { ...admin, roles: [] });
  expect((await request('GET', 'users', token)).status).toBe(403);
  sessions.delete(token);
  expect((await request('GET', 'session', token)).status).toBe(401);
  expect((await request('POST', 'verify-token', undefined, { token })).status).toBe(401);
  expect((await request('GET', 'users', 'invalid')).status).toBe(401);
});

it('allows administrators to move and delete photos', async () => {
  expect((await request('PATCH', 'photos/2', adminToken, { country_id: 3 })).status).toBe(200);
  expect(photoService.updatePhoto).toHaveBeenCalledTimes(1);
  expect((await request('DELETE', 'photos/2', adminToken)).status).toBe(200);
  expect(photoService.deletePhotoById).toHaveBeenCalledWith(2);
});

describe('signed-in users who are not admins', () => {
  const own = {
    photo_id: 'member/uploads/italy/a.jpg',
    url: photoUrl('member/uploads/italy/a.jpg'),
  };

  it('changes and deletes own photos', async () => {
    expect((await request('PATCH', 'photos/1', memberToken, { caption: 'Mine' })).status).toBe(200);
    expect((await request('DELETE', 'photos/1', memberToken)).status).toBe(200);
    const removal = await request('DELETE', 'photos/remove/cities/3', memberToken, { photoId: 1 });
    expect(removal.status).toBe(200);
    expect(photoService.updatePhoto).toHaveBeenCalledTimes(1);
    expect(photoService.deletePhotoById).toHaveBeenCalledWith(1);
    expect(photoService.removePhoto).toHaveBeenCalledTimes(1);
  });

  describe('adding a city', () => {
    const rome = {
      id: 3169070,
      name: 'Rome',
      country: 'Italy',
      country_code: 'IT',
      country_id: 8,
      state_id: null,
      lat: 41.89,
      lng: 12.51,
    };
    let find: jest.SpyInstance;
    let create: jest.SpyInstance;
    beforeEach(() => {
      find = jest.spyOn(geocodeService, 'getSuggestedCity').mockResolvedValue(rome);
      create = jest.spyOn(cityService, 'createCity').mockResolvedValue({ id: 5 });
      jest.spyOn(infoService, 'findCityArticle').mockRejectedValue(new Error('offline'));
    });
    afterEach(() =>
      [find, create, infoService.findCityArticle as jest.Mock].forEach((spy) => spy.mockRestore())
    );

    it('takes the details from the lookup and not from the request', async () => {
      const response = await request('POST', 'cities', memberToken, {
        place_id: rome.id,
        last_visited: '2024-05-01',
        name: 'Fake',
        lat: 1,
        lng: 1,
        country_id: 2,
        wiki_term: 'Fake',
      });
      expect(response.status).toBe(201);
      expect(create).toHaveBeenCalledWith(
        {
          name: 'Rome',
          lat: 41.89,
          lng: 12.51,
          country_id: 8,
          state_id: undefined,
          last_visited: '2024-05-01',
          wiki_term: undefined,
        },
        member.id
      );
    });

    it('works for an admin as well, and names the city that already exists', async () => {
      create.mockRejectedValueOnce(new DuplicateCityError('Rome', undefined, 'Italy', 12));
      const response = await request('POST', 'cities', adminToken, { place_id: rome.id });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'DUPLICATE_CITY', id: 12 });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ lat: 41.89 }), admin.id);
    });

    it('names the city that already exists when an admin enters the details', async () => {
      create.mockRejectedValueOnce(new DuplicateCityError('Rome', undefined, 'Italy', 12));
      const details = { name: 'Rome', lat: 41.89, lng: 12.51, country_id: 8 };
      const response = await request('POST', 'cities', adminToken, details);
      expect(response.status).toBe(409);
      expect((await response.json()).id).toBe(12);
    });

    it('is refused without a known city and country', async () => {
      const add = (place_id: unknown) => request('POST', 'cities', memberToken, { place_id });
      expect((await add('3169070')).status).toBe(403);
      find.mockResolvedValueOnce(undefined);
      expect((await add(1)).status).toBe(400);
      find.mockResolvedValueOnce({ ...rome, country_id: null });
      expect((await add(1)).status).toBe(400);
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('adding an attraction', () => {
    const tower = {
      id: 'R1',
      name: 'Eiffel Tower',
      kind: 'Towers',
      wikidata: 'Q243',
      lat: 48.86,
      lng: 2.29,
    };
    const france = { country: 'France', country_id: 8, state_id: null };
    const types = [
      { id: 1, name: 'UNESCO', slug: 'unesco' },
      { id: 4, name: 'Landmark', slug: 'landmark' },
    ];
    let find: jest.SpyInstance;
    let locate: jest.SpyInstance;
    let facts: jest.SpyInstance;
    let create: jest.SpyInstance;
    beforeEach(() => {
      find = jest.spyOn(geocodeService, 'getSuggestedAttraction').mockResolvedValue(tower);
      locate = jest.spyOn(geocodeService, 'findPlace').mockResolvedValue(france);
      facts = jest.spyOn(infoService, 'getAttractionFacts').mockResolvedValue({
        title: 'Eiffel Tower',
        types: ['unesco'],
        description: 'tower in Paris, France',
      });
      jest.spyOn(attractionService, 'getAttractionTypes').mockResolvedValue(types);
      create = jest.spyOn(attractionService, 'createAttraction').mockResolvedValue({ id: 5 });
    });
    afterEach(() =>
      [find, locate, facts, create, attractionService.getAttractionTypes as jest.Mock].forEach(
        (spy) => spy.mockRestore()
      )
    );
    const add = (place_id: unknown, more = {}) =>
      request('POST', 'attractions', memberToken, { place_id, ...more });

    it('takes the details from the lookups and not from the request', async () => {
      const fake = { name: 'Fake', lat: 1, lng: 1, country_id: 2, type_ids: [4] };
      const text = { wiki_term: 'Fake', description: 'Fake' };
      const response = await add('R1', { last_visited: '2024-05-01', ...fake, ...text });
      expect(response.status).toBe(201);
      expect(create).toHaveBeenCalledWith(
        {
          name: 'Eiffel Tower',
          lat: 48.86,
          lng: 2.29,
          country_id: 8,
          state_ids: [],
          type_ids: [1],
          last_visited: '2024-05-01',
          wiki_term: 'Eiffel Tower',
          description: 'tower in Paris, France',
        },
        member.id
      );
    });

    it('works for an admin as well, and names the attraction that already exists', async () => {
      const existing = { id: 12, name: 'Eiffel Tower', country_name: 'France' };
      create.mockRejectedValueOnce(new DuplicateAttractionError(existing));
      const response = await request('POST', 'attractions', adminToken, { place_id: 'R1' });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: 'DUPLICATE_ATTRACTION', id: 12 });
      expect(create).toHaveBeenCalledWith(expect.objectContaining({ lat: 48.86 }), admin.id);
    });

    it('names the attraction that already exists when an admin enters the details', async () => {
      const existing = { id: 12, name: 'Eiffel Tower', country_name: 'France' };
      create.mockRejectedValueOnce(new DuplicateAttractionError(existing));
      const details = { name: 'Eiffel Tower', lat: 48.86, lng: 2.29, country_id: 8 };
      const response = await request('POST', 'attractions', adminToken, details);
      expect(response.status).toBe(409);
      expect((await response.json()).id).toBe(12);
    });

    it('works without the article, types and description', async () => {
      facts.mockRejectedValueOnce(new Error('offline'));
      expect((await add('R1')).status).toBe(201);
      expect(create.mock.calls[0][0]).toMatchObject({ name: 'Eiffel Tower', type_ids: [] });
    });

    it('is refused without a known attraction and country', async () => {
      jest.spyOn(console, 'error').mockImplementation();
      expect((await add(undefined, { name: 'Mine', country_id: 1, lat: 1, lng: 1 })).status).toBe(
        403
      );
      expect((await add('../R1')).status).toBe(403);
      find.mockResolvedValueOnce(undefined);
      expect((await add('R1')).status).toBe(400);
      locate.mockResolvedValueOnce({ ...france, country_id: null });
      expect((await add('R1')).status).toBe(400);
      locate.mockRejectedValueOnce(new Error('offline'));
      expect((await add('R1')).status).toBe(502);
      expect(create).not.toHaveBeenCalled();
      (console.error as jest.Mock).mockRestore();
    });
  });

  it('reports a missing photo', async () => {
    expect((await request('PATCH', 'photos/7', memberToken, {})).status).toBe(404);
    expect((await request('DELETE', 'photos/abc', memberToken)).status).toBe(400);
  });

  it('lists only own photos, and all photos for an admin', async () => {
    expect((await request('GET', 'photos/all', undefined)).status).toBe(401);
    expect((await request('GET', 'photos/all?userId=2', memberToken)).status).toBe(200);
    expect(photoService.getAllPhotosMerged).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: 1 })
    );
    expect((await request('GET', 'photos/all', adminToken)).status).toBe(200);
    expect(photoService.getAllPhotosMerged).toHaveBeenLastCalledWith(
      expect.objectContaining({ userId: undefined })
    );
  });

  it('saves own uploads under the own account', async () => {
    const added = await request('POST', 'photos/add', memberToken, { ...own, user_id: 2 });
    expect(added.status).toBe(201);
    expect(photoService.addPhotoToDb).toHaveBeenCalledWith(expect.objectContaining({ user_id: 1 }));
    const body = { entityType: 'cities', entityId: 3, photos: [own], userId: '2' };
    expect((await request('POST', 'photos/bulk/add', memberToken, body)).status).toBe(201);
    expect(photoService.bulkAddPhotos).toHaveBeenCalledWith({ ...body, userId: '1' });
  });

  it.each(['photos/suggest-titles', 'tags/suggest'])(
    'does not let %s fetch other addresses',
    async (path) => {
      const body = { imageUrl: origin + '/api/photos/map' };
      expect((await request('POST', path, memberToken, body)).status).toBe(400);
      expect(photoService.getPhotosForMap).not.toHaveBeenCalled();
    }
  );
});

it('uses the authenticated owner for bulk removal and keeps map reads public', async () => {
  const body = { entityType: 'city', entityId: 3, photos: [2], userId: '2' };
  expect((await request('DELETE', 'photos/bulk/remove', undefined, body)).status).toBe(401);
  expect((await request('DELETE', 'photos/bulk/remove', memberToken, body)).status).toBe(200);
  expect(photoService.bulkRemovePhotos).toHaveBeenCalledWith({ ...body, userId: '1' });
  expect((await request('GET', 'photos/map')).status).toBe(200);
});

it.each([member, admin])(
  'revokes $username sessions and expires the login cookie',
  async (user) => {
    const token = generateToken(user);
    sessions.set(token, user);
    (db.run as jest.Mock).mockImplementationOnce((sql: string, params: string[]) => {
      expect(sql).toMatch(/DELETE FROM user_tokens WHERE token = \$1/i);
      expect(params).toEqual([token]);
      return { rowCount: Number(sessions.delete(params[0])) };
    });
    expect((await request('GET', 'users/' + user.id, token)).status).toBe(200);
    const response = await request('POST', 'logout', token);
    expect(response.status).toBe(200);
    const cookie = response.headers.get('set-cookie');
    expect(cookie).toMatch(/^auth_token=;/);
    expect(cookie).toContain('Path=/');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toMatch(/Expires=.*1970|Max-Age=0/);
    expect((await request('GET', 'session', token)).status).toBe(401);
    expect((await request('GET', 'users/' + user.id, token)).status).toBe(401);
    expect((await request('POST', 'verify-token', undefined, { token })).status).toBe(401);
    expect(
      (
        await fetch(origin + '/api/users/' + user.id, {
          headers: { Authorization: 'Bearer ' + token },
        })
      ).status
    ).toBe(401);
  }
);

it('clears a stale cookie on retry and accepts signed-out logout', async () => {
  (db.run as jest.Mock).mockResolvedValueOnce({ rowCount: 0 });
  for (const token of ['stale', undefined]) {
    const response = await request('POST', 'logout', token);
    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toMatch(/^auth_token=;/);
  }
  expect(db.run).toHaveBeenCalledTimes(1);
});

it('reports a failed revocation so the client can retry', async () => {
  (db.run as jest.Mock).mockRejectedValueOnce(new Error('DB offline'));
  expect((await request('POST', 'logout', memberToken)).status).toBe(500);
});

it.each(['production', 'development'])(
  'uses consistent %s cookie flags on login and logout',
  async (env) => {
    const previous = process.env.NODE_ENV;
    const login = jest.spyOn(sessionService, 'login').mockResolvedValueOnce({
      token: memberToken,
      message: 'Login successful',
    });
    try {
      process.env.NODE_ENV = env;
      const signedIn = await request('POST', 'login', undefined, {
        username: member.username,
        password: 'fixture',
      });
      const signedOut = await request('POST', 'logout', memberToken);
      expect(signedIn.status).toBe(200);
      expect(signedOut.status).toBe(200);
      expect(signedIn.headers.get('set-cookie')).toContain('auth_token=' + memberToken + ';');
      expect(signedOut.headers.get('set-cookie')).toMatch(/^auth_token=;/);
      for (const response of [signedIn, signedOut]) {
        const flags = response.headers.get('set-cookie')?.split('; ');
        expect(flags).toEqual(expect.arrayContaining(['Path=/', 'HttpOnly', 'SameSite=Lax']));
        expect(flags?.includes('Secure')).toBe(env === 'production');
      }
    } finally {
      login.mockRestore();
      if (previous === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previous;
    }
  }
);

it('does not check a password without a valid captcha when the captcha is on', async () => {
  const login = jest.spyOn(sessionService, 'login');
  process.env.TURNSTILE_SITE_KEY = 'site';
  process.env.TURNSTILE_SECRET_KEY = 'secret';
  try {
    const body = { username: member.username, password: 'fixture' };
    expect((await request('POST', 'login', undefined, body)).status).toBe(400);
    expect(login).not.toHaveBeenCalled();
  } finally {
    delete process.env.TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    login.mockRestore();
  }
});

describe('creating users', () => {
  const valid = { username: 'new', email: 'new@example.test', password: 'Example!1234' };
  let createUser: jest.SpyInstance;
  beforeEach(() => {
    createUser = jest.spyOn(userService, 'createUser').mockResolvedValue({ id: 9 });
  });
  afterEach(() => createUser.mockRestore());

  it('creates a user and returns no credentials', async () => {
    const response = await request('POST', 'users', adminToken, { ...valid, username: ' new ' });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 9, message: 'User created successfully' });
    expect(createUser).toHaveBeenCalledWith(expect.objectContaining({ username: 'new' }));
  });

  it.each([
    ['username', ' '],
    ['username', 'x'.repeat(256)],
    ['email', 'not-an-email'],
    ['password', 'short1!'],
    ['password', 'onlyletters!!!!'],
    ['password', 123456789012],
  ])('rejects an invalid %s', async (field, value) => {
    const response = await request('POST', 'users', adminToken, { ...valid, [field]: value });
    expect(response.status).toBe(400);
    expect(createUser).not.toHaveBeenCalled();
  });

  it('reports a duplicate username or email as a conflict', async () => {
    createUser.mockRejectedValueOnce(new DuplicateUserError('email'));
    const response = await request('POST', 'users', adminToken, valid);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toBe('That email is already in use.');
  });
});

describe('changing a password', () => {
  const newPassword = 'Replacement!123';
  const query = jest.fn();
  beforeEach(() => {
    query.mockReset().mockResolvedValue({ rowCount: 1 });
    (db.pool.connect as jest.Mock).mockResolvedValue({ query, release: jest.fn() });
    jest.spyOn(userService, 'getUserPasswordHash').mockResolvedValue('hash');
    jest.spyOn(userService, 'verifyPassword').mockResolvedValue(true);
  });
  afterEach(() => jest.restoreAllMocks());

  const revoked = () => query.mock.calls.find(([sql]) => /DELETE FROM user_tokens/.test(sql))?.[1];
  const change = (id: number, token: string) =>
    request('PUT', `users/${id}/password`, token, { currentPassword: 'old', newPassword });

  it('signs out the other sessions and keeps the current one', async () => {
    expect((await change(1, memberToken)).status).toBe(200);
    expect(revoked()).toEqual(['1', memberToken]);
    expect(query).toHaveBeenLastCalledWith('COMMIT');
  });

  it('signs out every session of a user whose password an administrator changes', async () => {
    expect((await change(1, adminToken)).status).toBe(200);
    expect(revoked()).toEqual(['1', null]);
  });

  it('keeps the old password when the sessions cannot be revoked', async () => {
    query.mockImplementation(async (sql: string) => {
      if (sql.startsWith('DELETE')) throw new Error('DB offline');
    });
    expect((await change(1, memberToken)).status).toBe(500);
    expect(query).toHaveBeenLastCalledWith('ROLLBACK');
  });
});

it.each(['country', 'state', 'city', 'attraction'])(
  'returns no photos for an unknown %s on the map',
  async (filter) => {
    (db.get as jest.Mock).mockResolvedValueOnce(undefined);
    const response = await request('GET', `photos/map?${filter}=nowhere`);
    expect(await response.json()).toEqual({ photos: [] });
    expect(photoService.getPhotosForMap).not.toHaveBeenCalled();
  }
);
