-- Run with psql -v photo_base_url=https://BUCKET.s3.REGION.amazonaws.com/
-- Use the same bucket and region as PhotoService.getPublicUrl.
\set ON_ERROR_STOP on
BEGIN;
SELECT :'photo_base_url' ~ '^https://[a-z0-9.-]+[.]s3[.][a-z0-9-]+[.]amazonaws[.]com/$' AS valid_base \gset
\if :valid_base
UPDATE public.photos
SET url = :'photo_base_url' || photo_id
WHERE photo_id ~ '^([^/]+/)?uploads/'
  AND url IS DISTINCT FROM :'photo_base_url' || photo_id;
COMMIT;
\else
ROLLBACK;
DO $$ BEGIN RAISE EXCEPTION 'Invalid S3 photo base URL'; END $$;
\endif
