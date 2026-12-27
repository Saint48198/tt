-- =====================================================================
-- Migration: visited dates and trips belong to a user
--
-- Countries, states, cities and attractions stay shared by all users. When
-- a user last visited them moves to user_visits, and each trip gets an owner.
--
-- Existing dates and trips go to the only active admin. The migration stops,
-- and changes nothing, when there is no such single account.
--
-- The old last_visited columns stay in place, unused, so the previous
-- release still runs if this one has to be rolled back.
--
-- Run in one transaction with the API stopped. Safe to re-run: dates are
-- copied only when the table is created.
-- Keep in sync with api/data/init.ts.
-- =====================================================================

DO $$
DECLARE
  owner_id INTEGER;
  owners INTEGER;
BEGIN
  IF to_regclass('public.user_visits') IS NOT NULL THEN
    RETURN;
  END IF;

  SELECT MIN(u.id), COUNT(*) INTO owner_id, owners
  FROM users u
  JOIN user_roles ur ON ur.user_id = u.id
  JOIN roles r ON r.id = ur.role_id
  WHERE r.name = 'admin' AND u.disabled_date IS NULL;
  IF owners <> 1 THEN
    RAISE EXCEPTION 'Expected one active admin to own the existing data, found %', owners;
  END IF;

  CREATE TABLE user_visits (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('country', 'state', 'city', 'attraction')),
    entity_id INTEGER NOT NULL,
    last_visited TIMESTAMP NOT NULL,
    PRIMARY KEY (user_id, entity_type, entity_id)
  );

  INSERT INTO user_visits (user_id, entity_type, entity_id, last_visited)
  SELECT owner_id, 'country', id, last_visited FROM countries WHERE last_visited IS NOT NULL
  UNION ALL
  SELECT owner_id, 'state', id, last_visited FROM states WHERE last_visited IS NOT NULL
  UNION ALL
  SELECT owner_id, 'city', id, last_visited FROM cities WHERE last_visited IS NOT NULL
  UNION ALL
  SELECT owner_id, 'attraction', id, last_visited FROM attractions WHERE last_visited IS NOT NULL;

  ALTER TABLE trips ADD COLUMN user_id INTEGER REFERENCES users(id);
  UPDATE trips SET user_id = owner_id;
  ALTER TABLE trips ALTER COLUMN user_id SET NOT NULL;
  CREATE INDEX idx_trips_user ON trips (user_id);
END;
$$;

-- The API now carries a visit up to the state and country of the same user.
DROP TRIGGER IF EXISTS trg_update_country_last_visited_from_attraction ON attractions;
DROP TRIGGER IF EXISTS trg_update_country_last_visited_from_city ON cities;
DROP TRIGGER IF EXISTS trg_update_country_last_visited_from_state ON states;
DROP TRIGGER IF EXISTS trg_update_state_last_visited_from_city ON cities;
DROP FUNCTION IF EXISTS update_country_last_visited_from_attraction();
DROP FUNCTION IF EXISTS update_country_last_visited_from_city();
DROP FUNCTION IF EXISTS update_country_last_visited_from_state();
DROP FUNCTION IF EXISTS update_state_last_visited_from_city();
