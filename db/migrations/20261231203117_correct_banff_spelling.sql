-- migrate:up
-- "Baniff National Park" was a typing mistake. The row is left alone if the correct name
-- is already in the list, so that the attraction is not listed twice.
UPDATE public.attractions
SET name = 'Banff National Park'
WHERE name = 'Baniff National Park'
  AND country_id = (SELECT id FROM public.countries WHERE abbreviation = 'CA')
  AND NOT EXISTS (SELECT 1 FROM public.attractions WHERE name = 'Banff National Park');

-- migrate:down
-- Puts back the old spelling, unless the up left it in place.
UPDATE public.attractions
SET name = 'Baniff National Park'
WHERE name = 'Banff National Park'
  AND country_id = (SELECT id FROM public.countries WHERE abbreviation = 'CA')
  AND NOT EXISTS (SELECT 1 FROM public.attractions WHERE name = 'Baniff National Park');
