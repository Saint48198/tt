import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Trip } from '@shared/types';

export type { Trip, PlanItem } from '@shared/types';

@Injectable({
  providedIn: 'root',
})
export class TripService {
  private readonly http = inject(HttpClient);
  private readonly apiUrl = '/api/trips';

  /**
   * Get the trips of a user
   */
  getTrips(username: string): Observable<Trip[]> {
    return this.http.get<Trip[]>(this.apiUrl, { params: { username } });
  }

  /**
   * Get a trip of a user by ID
   */
  getTrip(username: string, id: number): Observable<Trip> {
    return this.http.get<Trip>(`${this.apiUrl}/${id}`, { params: { username } });
  }
}
