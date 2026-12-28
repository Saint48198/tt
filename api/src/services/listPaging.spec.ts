import { db } from '../db';
import { attractionService } from './attractionService';
import { cityService } from './cityService';
import { countryService } from './countryService';
import { stateService } from './stateService';
import { userService } from './userService';

jest.mock('../db', () => ({
  db: { get: jest.fn(), all: jest.fn(), run: jest.fn(), exec: jest.fn() },
}));

const all = db.all as jest.Mock;

beforeEach(() => {
  jest.resetAllMocks();
  all.mockResolvedValue([]);
  (db.get as jest.Mock).mockResolvedValue({ count: '0' });
});

/** The query that loads the list itself, with its whitespace collapsed. */
const listQuery = (): string =>
  all.mock.calls.map(([sql]) => sql.replace(/\s+/g, ' ')).find((sql) => sql.includes('ORDER BY'));

// Rows that tie on the sorted column have no fixed order, so without a unique
// last column the same row can appear on several pages while others never do.
describe.each([
  [
    'attractions',
    (all: boolean) =>
      attractionService.getAttractions({ sortBy: 'country_name', sortOrder: 'asc', all }),
    'ORDER BY country_name ASC, attractions.name, attractions.id',
  ],
  [
    'cities',
    (all: boolean) => cityService.getCities({ sortBy: 'country_name', sort: 'asc', all }),
    'ORDER BY country_name ASC, cities.name, cities.id',
  ],
  [
    'states',
    (all: boolean) => stateService.getStates({ sortBy: 'last_visited', sortOrder: 'asc', all }),
    'ORDER BY last_visited ASC NULLS LAST, states.name, states.id',
  ],
  [
    'countries',
    (all: boolean) =>
      countryService.getCountries({ sortBy: 'last_visited', sortOrder: 'asc', all }),
    'ORDER BY v.last_visited ASC NULLS LAST, c.name, c.id',
  ],
  [
    'users',
    (all: boolean) => userService.getUsers({ sortBy: 'email', sortOrder: 'asc', all }),
    'ORDER BY email ASC, u.id',
  ],
])('%s list', (_name, load, orderBy) => {
  it('puts tied rows in a fixed order on every page', async () => {
    await load(false);
    expect(listQuery()).toContain(`${orderBy} LIMIT`);
  });

  it('uses the same order for the full list', async () => {
    await load(true);
    expect(listQuery()).toContain(orderBy);
  });
});

describe.each(['asc', 'desc'] as const)('sorting by last visited, %s', (order) => {
  it.each([
    [
      'attractions',
      () => attractionService.getAttractions({ sortBy: 'last_visited', sortOrder: order }),
    ],
    ['cities', () => cityService.getCities({ sortBy: 'last_visited', sort: order })],
    ['states', () => stateService.getStates({ sortBy: 'last_visited', sortOrder: order })],
    ['countries', () => countryService.getCountries({ sortBy: 'last_visited', sortOrder: order })],
  ])('puts never-visited %s last', async (_name, load) => {
    await load();
    expect(listQuery()).toContain(`last_visited ${order.toUpperCase()} NULLS LAST, `);
  });
});
