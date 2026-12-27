/** Read a query value as a slug. Repeated parameters use the first value. */
export function slugOf(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first.trim().toLowerCase() : '';
}

/**
 * SQL that compares a name column with the slug in $1. The slug rules must match `toSlug` in
 * frontend-app, which drops accents and punctuation and keeps hyphens.
 */
export function slugMatches(column: string): string {
  return `REGEXP_REPLACE(REGEXP_REPLACE(LOWER(${column}), '\\s+', '-', 'g'), '[^a-z0-9-]', '', 'g') = $1`;
}
