function isNumber(value: unknown): boolean {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  return Number.isFinite(Number(value));
}

/** True when both values are numbers. 0 is valid: it is the equator or the prime meridian. */
export function hasCoordinates(lat: unknown, lng: unknown): boolean {
  return isNumber(lat) && isNumber(lng);
}
