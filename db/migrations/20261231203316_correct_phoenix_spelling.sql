-- migrate:up
-- "Pheonix" in Arizona was a typing mistake. The row is left alone if the correct name is
-- already in the list, so that the city is not listed twice.
UPDATE public.cities
SET name = 'Phoenix'
WHERE name = 'Pheonix'
  AND state_id = (
    SELECT s.id
    FROM public.states s
    JOIN public.countries c ON c.id = s.country_id
    WHERE s.name = 'Arizona' AND c.abbreviation = 'US'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.cities other
    WHERE lower(other.name) = 'phoenix' AND other.state_id = cities.state_id
  );

-- migrate:down
-- Puts back the old spelling, unless the up left it in place.
UPDATE public.cities
SET name = 'Pheonix'
WHERE name = 'Phoenix'
  AND state_id = (
    SELECT s.id
    FROM public.states s
    JOIN public.countries c ON c.id = s.country_id
    WHERE s.name = 'Arizona' AND c.abbreviation = 'US'
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.cities other
    WHERE lower(other.name) = 'pheonix' AND other.state_id = cities.state_id
  );
