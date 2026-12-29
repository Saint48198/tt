import type { PlanCity } from '@shared/types';
import { db } from '../db';
import { cityService } from './cityService';
import { geocodeService } from './geocodeService';
import { infoService } from './infoService';
import { joinVisits } from './visitService';

/** Thrown when a city of the plan cannot be added. The trip is not saved. */
export class PlanCityError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 502
  ) {
    super(message);
    this.name = 'PlanCityError';
  }
}

/** Most cities that saving one trip can add */
const MAX_NEW_CITIES = 50;

type NewCity = Parameters<typeof cityService.findOrAddCity>[1];

interface PlanItem {
  id: number;
  order: number;
  type: string;
  startDate: string;
  endDate: string;
  cities?: Record<string, PlanCity>;
  [key: string]: unknown;
}

interface Trip {
  id: number;
  user_id: number;
  name: string;
  notes?: string;
  plan: PlanItem[];
  created_date?: string;
  updated_date?: string;
}

interface CountryVisited {
  country: string;
  lastVisited: string;
  lat: number;
  lng: number;
}

interface CreateTripData {
  name: string;
  notes?: string;
  plan?: PlanItem[];
}

interface UpdateTripData {
  name?: string;
  notes?: string;
  plan?: PlanItem[];
}

class TripService {
  private static instance: TripService;

  private constructor() {
    // Private constructor prevents direct instantiation
  }

  public static getInstance(): TripService {
    if (!TripService.instance) {
      TripService.instance = new TripService();
    }
    return TripService.instance;
  }

  /**
   * Get the trips of a user
   */
  public async getTrips(userId: number | null): Promise<Trip[]> {
    return db.all<Trip>('SELECT * FROM trips WHERE user_id = $1 ORDER BY created_date DESC', [
      userId,
    ]);
  }

  /**
   * Get a trip of a user by ID
   */
  public async getTripById(id: number | string, userId: number | null): Promise<Trip | undefined> {
    return db.get<Trip>('SELECT * FROM trips WHERE id = $1 AND user_id = $2', [id, userId]);
  }

  /**
   * Normalize plan items: sort by `order` (falling back to `startDate` for
   * legacy items that pre-date the order field), then reassign sequential
   * `id` and `order` values (1, 2, 3…).  This guarantees both fields are
   * always unique, positive, and reflect the intended display order.
   */
  private normalizePlan(items: PlanItem[]): PlanItem[] {
    const sorted = [...items].sort((a, b) => {
      const aOrder = a.order != null ? a.order : Infinity;
      const bOrder = b.order != null ? b.order : Infinity;
      if (aOrder !== bOrder) return aOrder - bOrder;
      // Fallback: sort by startDate for items without order
      const dateA = a.startDate ? new Date(a.startDate).getTime() : Infinity;
      const dateB = b.startDate ? new Date(b.startDate).getTime() : Infinity;
      return dateA - dateB;
    });
    return sorted.map((item, index) => ({ ...item, id: index + 1, order: index + 1 }));
  }

  /** The picked cities of a plan that are not in our list yet */
  private newCities(plan: PlanItem[]): PlanCity[] {
    return plan
      .flatMap((item) => Object.values(item?.cities ?? {}))
      .filter((city) => city?.place_id !== undefined);
  }

  /**
   * Look up the new cities of a plan by their place id. Their details come from the
   * lookup, not from the request.
   */
  private async lookUpNewCities(plan: PlanItem[]): Promise<Map<number, NewCity>> {
    const ids = [...new Set(this.newCities(plan).map((city) => city.place_id as number))];
    if (!ids.every((id) => Number.isSafeInteger(id) && id > 0)) {
      throw new PlanCityError('Pick the cities of the plan from the suggestions.', 400);
    }
    if (ids.length > MAX_NEW_CITIES) {
      throw new PlanCityError(`A trip can add at most ${MAX_NEW_CITIES} new cities at once.`, 400);
    }

    const cities = await Promise.all(
      ids.map(async (id): Promise<[number, NewCity]> => {
        const city = await geocodeService.getSuggestedCity(id).catch((error) => {
          console.error('City lookup error:', error instanceof Error ? error.message : error);
          throw new PlanCityError(
            'City lookup is unavailable right now, so the trip was not saved. Try again later.',
            502
          );
        });
        if (!city) throw new PlanCityError('A place in the plan is not a city.', 400);
        if (city.country_id === null) {
          throw new PlanCityError(`${city.country} is not in the countries list.`, 400);
        }
        // The city can do without a Wikipedia term.
        const article = await infoService.findCityArticle(city).catch(() => null);
        const { name, lat, lng, country_id, state_id } = city;
        return [
          id,
          {
            name,
            lat,
            lng,
            country_id,
            state_id: state_id ?? undefined,
            wiki_term: article ?? undefined,
          },
        ];
      })
    );
    return new Map(cities);
  }

  /**
   * Save a trip together with the new cities of its plan. Nothing is saved if one of
   * them fails, or if the statement changes no trip.
   */
  private async saveWithCities(
    plan: PlanItem[],
    sql: string,
    params: (plan: string) => unknown[]
  ): Promise<{ rowCount: number; rows: { id: number }[] }> {
    if (this.newCities(plan).length === 0) return db.run(sql, params(JSON.stringify(plan)));

    const found = await this.lookUpNewCities(plan);
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      const cityIds = new Map<number, number>();
      for (const [placeId, city] of found) {
        cityIds.set(placeId, await cityService.findOrAddCity(client, city));
      }
      const saved = plan.map((item) => {
        if (!item.cities) return item;
        const cities = Object.entries(item.cities).map(([field, city]) => {
          if (city?.place_id === undefined) return [field, city];
          const { place_id, ...rest } = city;
          return [field, { ...rest, city_id: cityIds.get(place_id) }];
        });
        return { ...item, cities: Object.fromEntries(cities) };
      });
      const result = await client.query(sql, params(JSON.stringify(saved)));
      await client.query(result.rowCount ? 'COMMIT' : 'ROLLBACK');
      return { rowCount: result.rowCount ?? 0, rows: result.rows };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Create a new trip
   */
  public async createTrip(data: CreateTripData, userId: number): Promise<{ id: number }> {
    const { name, notes, plan } = data;
    const sortedPlan = this.normalizePlan(plan || []);
    const result = await this.saveWithCities(
      sortedPlan,
      'INSERT INTO trips (name, notes, plan, user_id) VALUES ($1, $2, $3, $4) RETURNING id',
      (savedPlan) => [name, notes || null, savedPlan, userId]
    );
    return { id: result.rows[0].id };
  }

  /**
   * Update a trip
   */
  public async updateTrip(
    id: number | string,
    data: UpdateTripData,
    userId: number
  ): Promise<{ success: boolean; changes: number }> {
    const { name, notes, plan } = data;
    const sortedPlan = this.normalizePlan(plan || []);
    const result = await this.saveWithCities(
      sortedPlan,
      'UPDATE trips SET name = $1, notes = $2, plan = $3, updated_date = NOW() WHERE id = $4 AND user_id = $5',
      (savedPlan) => [name, notes || null, savedPlan, id, userId]
    );
    return { success: result.rowCount > 0, changes: result.rowCount };
  }

  /**
   * Delete a trip
   */
  public async deleteTrip(
    id: number | string,
    userId: number
  ): Promise<{ success: boolean; changes: number }> {
    const result = await db.run('DELETE FROM trips WHERE id = $1 AND user_id = $2', [id, userId]);
    return { success: result.rowCount > 0, changes: result.rowCount };
  }

  /**
   * Get the countries a user visited in the last 5 years
   */
  public async getCountriesVisitedLastFiveYears(userId: number | null): Promise<CountryVisited[]> {
    const fiveYearsAgo = new Date();
    fiveYearsAgo.setFullYear(fiveYearsAgo.getFullYear() - 5);

    return db.all<CountryVisited>(
      `SELECT
         countries.name AS country,
         v.last_visited AS "lastVisited",
         lat,
         lng
       FROM countries
       ${joinVisits('country', 'countries.id', 2)}
       WHERE v.last_visited >= $1 AND disabled_date IS NULL
       ORDER BY v.last_visited DESC`,
      [fiveYearsAgo, userId]
    );
  }
}

export const tripService = TripService.getInstance();
