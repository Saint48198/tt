import { db } from '../db';

const TABLES = {
  country: 'countries',
  state: 'states',
  city: 'cities',
  attraction: 'attractions',
} as const;

export type VisitedType = keyof typeof TABLES;

export function isVisitedType(type: string): type is VisitedType {
  return Object.keys(TABLES).includes(type);
}

/** The places a visit also counts for, as rows of (type, id) */
const PARENTS: Partial<Record<VisitedType, string>> = {
  state: `SELECT 'country' AS type, country_id AS id FROM states WHERE id = $2`,
  city: `SELECT 'state' AS type, state_id AS id FROM cities WHERE id = $2
         UNION ALL SELECT 'country', country_id FROM cities WHERE id = $2`,
  attraction: `SELECT 'country' AS type, country_id AS id FROM attractions WHERE id = $2`,
};

/** Joins the visit of the user in the given parameter as `v`. A null user has no visits. */
export function joinVisits(type: VisitedType, idColumn: string, userParam: number): string {
  return `LEFT JOIN user_visits v ON v.entity_type = '${type}' AND v.entity_id = ${idColumn}
          AND v.user_id = $${userParam}::int`;
}

/** SQL for a name without accents, capitals and surrounding spaces, to compare names. */
export const plainName = (value: string): string =>
  `LOWER(REGEXP_REPLACE(NORMALIZE(TRIM(${value}), NFD), '[\\u0300-\\u036f]', '', 'g'))`;

/** The direction for an ORDER BY. Never-visited places come last either way. */
export function sortDirection(sortBy: string, sortOrder: string): string {
  return sortOrder.toUpperCase() + (sortBy === 'last_visited' ? ' NULLS LAST' : '');
}

class VisitService {
  public async placeExists(type: VisitedType, id: number): Promise<boolean> {
    const place = await db.get(
      `SELECT id FROM ${TABLES[type]} WHERE id = $1 AND disabled_date IS NULL`,
      [id]
    );
    return place !== undefined;
  }

  /**
   * Save the date a user entered for a place. An empty date removes the visit,
   * and undefined leaves it as it is.
   */
  public async setVisit(
    userId: number,
    type: VisitedType,
    id: number,
    date: string | null | undefined
  ): Promise<void> {
    if (date === undefined) return;
    if (!date) {
      await db.run(
        'DELETE FROM user_visits WHERE user_id = $1 AND entity_type = $2 AND entity_id = $3',
        [userId, type, id]
      );
      return;
    }
    const result = await db.run(
      `INSERT INTO user_visits (user_id, entity_type, entity_id, last_visited)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE SET last_visited = EXCLUDED.last_visited
       WHERE user_visits.last_visited <> EXCLUDED.last_visited`,
      [userId, type, id, date]
    );
    if (result.rowCount > 0) await this.raiseParents(userId, type, id, date);
  }

  /** Record a visit, for example from a photo. Never moves a date backwards. */
  public async recordVisit(
    userId: number,
    type: VisitedType,
    id: number,
    date: string | Date
  ): Promise<void> {
    await this.raise(userId, id, date, `SELECT '${type}' AS type, $2::int AS id`);
    await this.raiseParents(userId, type, id, date);
  }

  private async raiseParents(
    userId: number,
    type: VisitedType,
    id: number,
    date: string | Date
  ): Promise<void> {
    const parents = PARENTS[type];
    if (parents) await this.raise(userId, id, date, parents);
  }

  private async raise(
    userId: number,
    id: number,
    date: string | Date,
    places: string
  ): Promise<void> {
    await db.run(
      `INSERT INTO user_visits (user_id, entity_type, entity_id, last_visited)
       SELECT $1::int, place.type, place.id, $3::timestamp
       FROM (${places}) place WHERE place.id IS NOT NULL
       ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE SET last_visited = EXCLUDED.last_visited
       WHERE user_visits.last_visited < EXCLUDED.last_visited`,
      [userId, id, date]
    );
  }
}

export const visitService = new VisitService();
