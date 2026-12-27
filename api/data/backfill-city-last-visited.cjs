/**
 * Moves each user's visited dates forward to the newest of their own photos
 * of a city, attraction, state or country. Dates never move backwards.
 *
 * Uses the capture date of a photo, or else its upload date. A photo of a city
 * or attraction also counts for the country, and a photo of a city for the state.
 *
 * Usage:
 *   node api/data/backfill-city-last-visited.cjs            # preview (no writes)
 *   node api/data/backfill-city-last-visited.cjs --apply    # apply changes
 */

const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://localhost:5432/trip_tracker',
});
const APPLY = process.argv.includes('--apply');

const NEWEST_PHOTOS = `
  SELECT p.user_id, place.type, place.id, MAX(COALESCE(p.created_date, p.created_at)) AS newest
  FROM photos p
  LEFT JOIN cities ci ON ci.id = p.city_id
  LEFT JOIN attractions a ON a.id = p.attraction_id
  LEFT JOIN states s ON s.id = COALESCE(p.state_id, ci.state_id)
  CROSS JOIN LATERAL (VALUES
    ('city', p.city_id),
    ('attraction', p.attraction_id),
    ('state', s.id),
    ('country', COALESCE(p.country_id, ci.country_id, a.country_id, s.country_id))
  ) AS place (type, id)
  WHERE p.disabled_date IS NULL
    AND place.id IS NOT NULL
    AND COALESCE(p.created_date, p.created_at) IS NOT NULL
  GROUP BY p.user_id, place.type, place.id`;

const PREVIEW = `
  SELECT u.username, n.type, COUNT(*)::int AS changes
  FROM (${NEWEST_PHOTOS}) n
  JOIN users u ON u.id = n.user_id
  LEFT JOIN user_visits v
    ON v.user_id = n.user_id AND v.entity_type = n.type AND v.entity_id = n.id
  WHERE v.last_visited IS NULL OR v.last_visited < n.newest
  GROUP BY u.username, n.type
  ORDER BY u.username, n.type`;

const UPDATE = `
  INSERT INTO user_visits (user_id, entity_type, entity_id, last_visited)
  ${NEWEST_PHOTOS}
  ON CONFLICT (user_id, entity_type, entity_id) DO UPDATE SET last_visited = EXCLUDED.last_visited
  WHERE user_visits.last_visited < EXCLUDED.last_visited`;

async function run() {
  const { rows } = await pool.query(PREVIEW);
  if (rows.length === 0) console.log('All visited dates are up to date.');
  else console.table(rows);
  if (rows.length > 0 && !APPLY) console.log('Preview only. Add --apply to write these changes.');
  if (APPLY) console.log(`Updated ${(await pool.query(UPDATE)).rowCount} visited date(s).`);
}

run()
  .catch((error) => {
    console.error('Backfill failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
