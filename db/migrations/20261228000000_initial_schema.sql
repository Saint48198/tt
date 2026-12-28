-- migrate:up
-- Adopt an installed database without replaying historical backfills, seeds or drops.
-- Refuse a partial restore instead of silently creating empty replacement tables.
DO $baseline$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_tables
    WHERE schemaname = 'public' AND tablename <> 'schema_migrations'
  ) THEN
    PERFORM id, name, created_date FROM world_regions LIMIT 0;
    PERFORM id, name, world_region_id, created_date FROM world_sub_regions LIMIT 0;
    PERFORM id, name, alt_name, abbreviation, lat, lng, slug, region, sub_region, world_region_id, world_sub_region_id, geo_map_id, created_date, updated_date, disabled_date FROM countries LIMIT 0;
    PERFORM id, country_id, alias, created_date FROM country_aliases LIMIT 0;
    PERFORM id, name, abbr, geo_map_id, country_id, created_date, updated_date, disabled_date FROM states LIMIT 0;
    PERFORM id, name, lat, lng, state_id, country_id, wiki_term, created_date, updated_date, disabled_date FROM cities LIMIT 0;
    PERFORM id, city_id, alias, created_date FROM city_aliases LIMIT 0;
    PERFORM id, name, lat, lng, country_id, wiki_term, created_date, updated_date, disabled_date FROM attractions LIMIT 0;
    PERFORM id, attraction_id, alias, created_date FROM attraction_aliases LIMIT 0;
    PERFORM id, name, slug FROM attraction_types LIMIT 0;
    PERFORM attraction_id, type_id FROM attraction_type_assignments LIMIT 0;
    PERFORM attraction_id, state_id, created_date FROM attraction_state_assignments LIMIT 0;
    PERFORM id, username, email, password_hash, google_access_token, google_refresh_token, google_token_expiry, profile_icon, instagram, portfolio_url, created_date, updated_date, disabled_date FROM users LIMIT 0;
    PERFORM id, user_id, name, notes, plan, created_date, updated_date FROM trips LIMIT 0;
    PERFORM user_id, entity_type, entity_id, last_visited FROM user_visits LIMIT 0;
    PERFORM id, user_id, type, name, country_id, city_id, attraction_id, notes, priority, created_date, updated_date FROM wish_list LIMIT 0;
    PERFORM id, name FROM roles LIMIT 0;
    PERFORM user_id, role_id FROM user_roles LIMIT 0;
    PERFORM user_id, google_account_id FROM user_google_accounts LIMIT 0;
    PERFORM id, url, user_id, city_id, attraction_id, state_id, country_id, caption, created_at, photo_id, latitude, longitude, original_filename, content_hash, created_date, updated_date, disabled_date FROM photos LIMIT 0;
    PERFORM id, name FROM tags LIMIT 0;
    PERFORM id, photo_id, tag_id FROM photo_tags LIMIT 0;
    PERFORM id, user_id, token, created_at FROM user_tokens LIMIT 0;
    PERFORM id, user_id, latitude, longitude, created_at FROM user_locations LIMIT 0;
    PERFORM id, check_in_id, user_id, message, created_at FROM user_locations_messages LIMIT 0;
    IF NOT EXISTS (
      SELECT 1 FROM pg_index
      WHERE indexrelid = to_regclass('public.idx_photos_content_hash_unique')
        AND indisvalid AND indisunique
    ) OR NOT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = 'public.trips'::regclass AND attname = 'user_id' AND attnotnull
    ) THEN
      RAISE EXCEPTION 'Incomplete legacy schema: check photo hashes and trip ownership before baselining';
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'attractions' AND column_name = 'state_id'
    ) THEN
      RAISE EXCEPTION 'Legacy attraction state assignments need migration before baseline';
    END IF;
    RETURN;
  END IF;

  -- Fresh database only. Do not import user data or credentials.
  CREATE TABLE world_regions (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    created_date TIMESTAMP DEFAULT NOW()
  );

  CREATE TABLE world_sub_regions (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    world_region_id INTEGER NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (world_region_id) REFERENCES world_regions(id) ON DELETE CASCADE,
    UNIQUE (name, world_region_id)
  );

  CREATE INDEX idx_world_sub_regions_region
    ON world_sub_regions (world_region_id);

  CREATE TABLE countries (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    alt_name TEXT,
    abbreviation TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    slug TEXT NOT NULL,
    region TEXT,
    sub_region TEXT,
    world_region_id INTEGER REFERENCES world_regions(id),
    world_sub_region_id INTEGER REFERENCES world_sub_regions(id),
    geo_map_id TEXT NOT NULL UNIQUE,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP
  );

  CREATE TABLE country_aliases (
    id SERIAL PRIMARY KEY,
    country_id INTEGER NOT NULL,
    alias TEXT NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (country_id) REFERENCES countries(id) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX idx_country_aliases_unique
    ON country_aliases (country_id, LOWER(alias));

  CREATE INDEX idx_country_aliases_alias
    ON country_aliases (LOWER(alias));

  CREATE TABLE states (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    abbr TEXT,
    geo_map_id TEXT,
    country_id INTEGER NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP,
    FOREIGN KEY (country_id) REFERENCES countries(id)
  );

  CREATE TABLE cities (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    state_id INTEGER,
    country_id INTEGER NOT NULL,
    wiki_term TEXT,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP,
    FOREIGN KEY (state_id) REFERENCES states(id),
    FOREIGN KEY (country_id) REFERENCES countries(id)
  );

  CREATE UNIQUE INDEX idx_cities_unique_name_country_state
    ON cities (LOWER(name), country_id, COALESCE(state_id, 0))
    WHERE disabled_date IS NULL;

  CREATE TABLE city_aliases (
    id SERIAL PRIMARY KEY,
    city_id INTEGER NOT NULL,
    alias TEXT NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (city_id) REFERENCES cities(id) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX idx_city_aliases_unique
    ON city_aliases (city_id, LOWER(alias));

  CREATE INDEX idx_city_aliases_alias
    ON city_aliases (LOWER(alias));

  CREATE TABLE attractions (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    country_id INTEGER NOT NULL,
    wiki_term TEXT,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP,
    FOREIGN KEY (country_id) REFERENCES countries(id)
  );

  CREATE TABLE attraction_aliases (
    id           SERIAL PRIMARY KEY,
    attraction_id INTEGER NOT NULL,
    alias        TEXT NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (attraction_id) REFERENCES attractions(id) ON DELETE CASCADE
  );

  CREATE UNIQUE INDEX idx_attraction_aliases_unique
      ON attraction_aliases (attraction_id, LOWER(alias));

  CREATE INDEX idx_attraction_aliases_alias
      ON attraction_aliases (LOWER(alias));

  CREATE TABLE attraction_types (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    slug TEXT NOT NULL UNIQUE
  );

  INSERT INTO attraction_types (name, slug) VALUES
    ('UNESCO', 'unesco'),
    ('National Park', 'national-park'),
    ('State Park', 'state-park')
  ON CONFLICT (slug) DO NOTHING;

  CREATE TABLE attraction_type_assignments (
    attraction_id INTEGER NOT NULL,
    type_id INTEGER NOT NULL,
    FOREIGN KEY (attraction_id) REFERENCES attractions(id) ON DELETE CASCADE,
    FOREIGN KEY (type_id) REFERENCES attraction_types(id) ON DELETE CASCADE,
    PRIMARY KEY (attraction_id, type_id)
  );

  CREATE TABLE attraction_state_assignments (
    attraction_id INTEGER NOT NULL,
    state_id INTEGER NOT NULL,
    created_date TIMESTAMP DEFAULT NOW(),
    PRIMARY KEY (attraction_id, state_id),
    FOREIGN KEY (attraction_id) REFERENCES attractions(id) ON DELETE CASCADE,
    FOREIGN KEY (state_id) REFERENCES states(id) ON DELETE CASCADE
  );

  CREATE INDEX idx_attraction_state_assignments_state
    ON attraction_state_assignments (state_id);

  CREATE TABLE users (
    id SERIAL PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    google_access_token TEXT,
    google_refresh_token TEXT,
    google_token_expiry TIMESTAMP,
    profile_icon TEXT,
    instagram TEXT,
    portfolio_url TEXT,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP
  );

  CREATE TABLE trips (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL,
    notes TEXT,
    plan JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW()
  );

  CREATE INDEX idx_trips_user ON trips (user_id);

  CREATE TABLE user_visits (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    entity_type TEXT NOT NULL CHECK (entity_type IN ('country', 'state', 'city', 'attraction')),
    entity_id INTEGER NOT NULL,
    last_visited TIMESTAMP NOT NULL,
    PRIMARY KEY (user_id, entity_type, entity_id)
  );

  CREATE TABLE wish_list (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('country', 'city', 'attraction')),
    name TEXT NOT NULL,
    country_id INTEGER,
    city_id INTEGER,
    attraction_id INTEGER,
    notes TEXT,
    priority INTEGER NOT NULL DEFAULT 0,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW()
  );

  CREATE INDEX idx_wish_list_user ON wish_list (user_id);

  CREATE INDEX idx_wish_list_type ON wish_list (type);

  CREATE INDEX idx_wish_list_priority
    ON wish_list (priority DESC, created_date DESC);

  CREATE TABLE roles (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE
  );

  CREATE TABLE user_roles (
    user_id INTEGER NOT NULL,
    role_id INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users (id),
    FOREIGN KEY (role_id) REFERENCES roles (id),
    PRIMARY KEY (user_id, role_id)
  );

  CREATE TABLE user_google_accounts (
    user_id INTEGER PRIMARY KEY,
    google_account_id TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id)
  );

  CREATE TABLE photos (
    id SERIAL PRIMARY KEY,
    url TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    city_id INTEGER,
    attraction_id INTEGER,
    state_id INTEGER,
    country_id INTEGER,
    caption TEXT,
    created_at TIMESTAMP DEFAULT NOW(),
    photo_id TEXT,
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    original_filename TEXT,
    content_hash TEXT,
    created_date TIMESTAMP DEFAULT NOW(),
    updated_date TIMESTAMP DEFAULT NOW(),
    disabled_date TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (city_id) REFERENCES cities(id),
    FOREIGN KEY (attraction_id) REFERENCES attractions(id),
    FOREIGN KEY (state_id) REFERENCES states(id),
    FOREIGN KEY (country_id) REFERENCES countries(id)
  );

  CREATE UNIQUE INDEX idx_photos_content_hash_unique
    ON photos (content_hash)
    WHERE disabled_date IS NULL AND content_hash IS NOT NULL;

  CREATE TABLE tags (
    id SERIAL PRIMARY KEY,
    name TEXT UNIQUE
  );

  CREATE TABLE photo_tags (
    id SERIAL PRIMARY KEY,
    photo_id INTEGER NOT NULL,
    tag_id INTEGER NOT NULL,
    FOREIGN KEY (photo_id) REFERENCES photos(id) ON DELETE CASCADE,
    FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE,
    UNIQUE(photo_id, tag_id)
  );

  CREATE TABLE user_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    token TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE user_locations (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    latitude DOUBLE PRECISION NOT NULL,
    longitude DOUBLE PRECISION NOT NULL,
    created_at TIMESTAMP DEFAULT NOW()
  );

  CREATE TABLE user_locations_messages (
    id SERIAL PRIMARY KEY,
    check_in_id INTEGER NOT NULL,
    user_id INTEGER,
    message TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT NOW(),
    FOREIGN KEY (check_in_id) REFERENCES user_locations(id) ON DELETE CASCADE
  );

  CREATE INDEX idx_countries_region ON countries (region);

  CREATE INDEX idx_countries_sub_region ON countries (sub_region);

  CREATE INDEX idx_countries_world_region_id ON countries (world_region_id);

  CREATE INDEX idx_countries_world_sub_region_id ON countries (world_sub_region_id);
END;
$baseline$;

-- migrate:down
-- Removing the baseline must never drop an existing installation or its history.
DO $baseline$
BEGIN
  RAISE EXCEPTION 'Cannot roll back the initial schema. Restore a verified backup instead.';
END;
$baseline$;
