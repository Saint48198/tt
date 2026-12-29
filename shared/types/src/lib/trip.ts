export interface Trip {
  id: number;
  name: string;
  startDate?: string;
  endDate?: string;
  notes?: string;
  plan: PlanItem[];
  created_date?: string;
  updated_date?: string;
}

/**
 * The city picked for a field of a plan item. The name itself is in the field. A place
 * that was typed instead of picked has no such city, and no country.
 */
export interface PlanCity {
  /** The city in our list */
  city_id?: number;
  /** The id of a CitySuggestion that is not in our list yet. Saving the trip adds it. */
  place_id?: number;
  state?: string;
  country?: string;
}

export interface PlanItem {
  id: number;
  order: number;
  type: string;
  startDate: string;
  endDate: string;
  /** Picked cities by the name of their field, such as "from" */
  cities?: Record<string, PlanCity>;
  [key: string]: unknown;
}

export interface PlanFlight extends PlanItem {
  type: 'flight';
  from: string;
  fromCountryId: number | null;
  to: string;
  toCountryId: number | null;
}

export interface PlanAttraction extends PlanItem {
  type: 'attraction';
  attractionId: number;
  attractionName: string;
  typeOfAttraction: 'UNESCO' | 'National Park' | 'Other';
  countryId: number;
}

export interface PlanAccommodation extends PlanItem {
  type: 'accommodation';
  name: string;
  city: string;
  countryId: number | null;
}

export interface PlanCarRental extends PlanItem {
  type: 'car_rental';
  company: string;
  pickupLocation: string;
  dropoffLocation: string;
}

export interface PlanFerry extends PlanItem {
  type: 'ferry';
  from: string;
  countryIdFrom: number | null;
  to: string;
  countryIdTo: number | null;
}

export interface TrainPlan extends PlanItem {
  type: 'train';
  from: string;
  countryIdFrom: number | null;
  to: string;
  countryIdTo: number | null;
}

export type AnyPlanItem =
  | PlanFlight
  | PlanAttraction
  | PlanAccommodation
  | PlanCarRental
  | PlanFerry
  | TrainPlan;
export type PlanItemType = AnyPlanItem['type'];

export interface CreateTripRequest {
  name: string;
  notes?: string;
}

export interface TripResponse {
  id?: number;
  changes?: number;
  message?: string;
  error?: string;
}
