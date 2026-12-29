-- migrate:up
-- Angkor was placed in Phnom Penh and the Medina of Fes in Casablanca.
-- Correct coordinates from Wikidata (CC0). A row is changed only while it still has the
-- wrong location, so a correction someone already made is kept.
UPDATE public.attractions
SET lat = 13.433333, lng = 103.833333
WHERE name = 'Angkor'
  AND abs(lat - 11.5717546) < 0.0001 AND abs(lng - 104.9284652) < 0.0001;

UPDATE public.attractions
SET lat = 34.0625, lng = -4.9725
WHERE name = 'Medina of Fes'
  AND abs(lat - 33.5981621) < 0.0001 AND abs(lng + 7.617424) < 0.0001;

-- migrate:down
-- Puts back the old locations, unless someone has moved the attraction since.
UPDATE public.attractions
SET lat = 11.5717546, lng = 104.9284652
WHERE name = 'Angkor'
  AND abs(lat - 13.433333) < 0.0001 AND abs(lng - 103.833333) < 0.0001;

UPDATE public.attractions
SET lat = 33.5981621, lng = -7.617424
WHERE name = 'Medina of Fes'
  AND abs(lat - 34.0625) < 0.0001 AND abs(lng + 4.9725) < 0.0001;
