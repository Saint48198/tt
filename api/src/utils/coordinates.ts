function isNumber(value: unknown): boolean {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  return Number.isFinite(Number(value));
}

/** True when both values are numbers. 0 is valid: it is the equator or the prime meridian. */
export function hasCoordinates(lat: unknown, lng: unknown): boolean {
  return isNumber(lat) && isNumber(lng);
}

/** Distance between two points in kilometers. */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}
