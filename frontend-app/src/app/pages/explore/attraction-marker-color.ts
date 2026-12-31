import { MapMarker } from '@shared/components';
import { Attraction } from '@shared/types';

export function attractionMarkerColor(attraction: Attraction): MapMarker['color'] {
  if (attraction.types?.length !== 1) return undefined;

  switch (attraction.types[0].slug) {
    case 'unesco':
      return 'gold';
    case 'national-park':
      return 'green';
    case 'state-park':
      return 'light-green';
    case 'landmark':
      return 'red';
    case 'stadium':
      return 'purple';
    default:
      return undefined;
  }
}
