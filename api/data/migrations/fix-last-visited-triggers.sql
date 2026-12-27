-- =====================================================================
-- Migration: last_visited triggers must never move a date backwards
--
-- The old functions replaced the stored date with the latest date from
-- one or two tables, so adding a city or attraction without a visit date
-- could erase or lower the last_visited date of its country.
--
-- The new functions only raise the stored date. This replaces function
-- bodies only: existing triggers pick them up, and no rows are changed.
-- Keep in sync with api/data/init.ts.
--
-- Safe to re-run.
-- =====================================================================

CREATE OR REPLACE FUNCTION update_country_last_visited_from_attraction()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE countries
  SET last_visited = NEW.last_visited
  WHERE id = NEW.country_id
    AND NEW.last_visited IS NOT NULL
    AND (last_visited IS NULL OR last_visited < NEW.last_visited);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_country_last_visited_from_city()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE countries
  SET last_visited = NEW.last_visited
  WHERE id = NEW.country_id
    AND NEW.last_visited IS NOT NULL
    AND (last_visited IS NULL OR last_visited < NEW.last_visited);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_country_last_visited_from_state()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE countries
  SET last_visited = NEW.last_visited
  WHERE id = NEW.country_id
    AND NEW.last_visited IS NOT NULL
    AND (last_visited IS NULL OR last_visited < NEW.last_visited);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION update_state_last_visited_from_city()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE states
  SET last_visited = NEW.last_visited
  WHERE id = NEW.state_id
    AND NEW.last_visited IS NOT NULL
    AND (last_visited IS NULL OR last_visited < NEW.last_visited);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
