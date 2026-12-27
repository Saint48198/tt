import { db } from '../db';
import { joinVisits } from './visitService';

interface PlanItem {
  id: number;
  order: number;
  type: string;
  startDate: string;
  endDate: string;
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

  /**
   * Create a new trip
   */
  public async createTrip(data: CreateTripData, userId: number): Promise<{ id: number }> {
    const { name, notes, plan } = data;
    const sortedPlan = this.normalizePlan(plan || []);
    const result = await db.run(
      'INSERT INTO trips (name, notes, plan, user_id) VALUES ($1, $2, $3, $4) RETURNING id',
      [name, notes || null, JSON.stringify(sortedPlan), userId]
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
    const result = await db.run(
      'UPDATE trips SET name = $1, notes = $2, plan = $3, updated_date = NOW() WHERE id = $4 AND user_id = $5',
      [name, notes || null, JSON.stringify(sortedPlan), id, userId]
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
