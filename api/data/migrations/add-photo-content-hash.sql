-- =====================================================================
-- Migration: detect duplicate photos by content instead of by filename
--
-- content_hash is the SHA-256 of the original file. Existing photos keep
-- NULL, which the unique index ignores.
--
-- Run before starting an API version that uses the column.
-- Safe to re-run.
-- =====================================================================

ALTER TABLE photos ADD COLUMN IF NOT EXISTS content_hash TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_content_hash_unique
  ON photos (content_hash)
  WHERE disabled_date IS NULL AND content_hash IS NOT NULL;
