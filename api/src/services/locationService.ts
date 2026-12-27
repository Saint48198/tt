import { db } from '../db';
import { visitService, VisitedType } from './visitService';

interface UpdateLocationParams {
  userId: number;
  city?: string;
  state?: string;
  country?: string;
}

class LocationService {
  private static instance: LocationService;

  private constructor() {
    // Private constructor prevents direct instantiation
  }

  public static getInstance(): LocationService {
    if (!LocationService.instance) {
      LocationService.instance = new LocationService();
    }
    return LocationService.instance;
  }

  /**
   * Record that the user is in a city, state and country now
   */
  public async updateLocationVisited(params: UpdateLocationParams): Promise<{
    success: boolean;
    updated: boolean;
  }> {
    const { userId, city, state, country } = params;

    if (!country) {
      throw new Error('Country is required for location update.');
    }

    const now = new Date();
    let updated = false;
    const visit = async (type: VisitedType, table: string, name: string) => {
      const places = await db.all<{ id: number }>(`SELECT id FROM ${table} WHERE name = $1`, [
        name,
      ]);
      for (const { id } of places) await visitService.recordVisit(userId, type, id, now);
      if (places.length > 0) updated = true;
    };

    if (city) await visit('city', 'cities', city);
    if (state && (country === 'United States' || country === 'Canada')) {
      await visit('state', 'states', state);
    }
    await visit('country', 'countries', country);

    return {
      success: true,
      updated,
    };
  }
}

export const locationService = LocationService.getInstance();
