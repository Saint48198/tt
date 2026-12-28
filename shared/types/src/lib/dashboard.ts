export interface DashboardStats {
  totalUsers: number;
  totalCountries: number;
  totalStates: number;
  totalCities: number;
  totalAttractions: number;
  totalPhotos: number;
  /** Places the signed-in user has visited */
  visitedCountries: number;
  visitedStates: number;
  visitedCities: number;
  visitedAttractions: number;
}
