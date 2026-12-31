-- migrate:up
INSERT INTO public.attraction_types (name, slug)
VALUES ('Stadium', 'stadium');

-- migrate:down
-- Attractions that are only a stadium become landmarks, so that they are not left without a type.
INSERT INTO public.attraction_type_assignments (attraction_id, type_id)
SELECT a.attraction_id, landmark.id
FROM public.attraction_type_assignments a
JOIN public.attraction_types stadium ON stadium.id = a.type_id AND stadium.slug = 'stadium'
JOIN public.attraction_types landmark ON landmark.slug = 'landmark'
WHERE NOT EXISTS (
  SELECT 1
  FROM public.attraction_type_assignments other
  WHERE other.attraction_id = a.attraction_id AND other.type_id <> a.type_id
);

-- Also removes the type from the attractions that have it.
DELETE FROM public.attraction_types
WHERE slug = 'stadium';
