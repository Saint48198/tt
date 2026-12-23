import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { MapComponent } from '@shared/components';
import { Marker } from 'leaflet';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { ExploreComponent } from './explore.component';

describe('Explore map', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ExploreComponent],
      providers: [provideRouter([]), provideHttpClient()],
    });
  });

  it('shows attraction pins with valid coordinates, including zero, and fits their locations', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'United States', abbreviation: 'US' });
    component.level.set('attractions');
    component.attractions.set([
      { id: 1, name: 'Museum', lat: 42, lng: -83 },
      { id: 2, name: 'Point & Park', lat: 0, lng: -123 },
      { id: 3, name: 'Invalid location', lat: 100, lng: 20 },
    ]);
    fixture.detectChanges();

    const map = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    expect(map.markers).toEqual([
      { lat: 42, lng: -83, title: 'Museum', onClick: expect.any(Function) },
      { lat: 0, lng: -123, title: 'Point &amp; Park', onClick: expect.any(Function) },
    ]);
    expect(map.fitBounds).toBe(true);
    expect(map.enableDrag).toBe(true);
  });

  it('opens the clicked attraction detail and updates the URL', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    const attraction = { id: 2, name: 'Point Park', lat: 30, lng: 0 };
    component.selectedCountry.set({ id: 1, name: 'Example', abbreviation: 'EX' });
    component.level.set('attractions');
    component.attractions.set([{ id: 1, name: 'Museum', lat: 42, lng: -83 }, attraction]);
    fixture.detectChanges();
    component.username.set('traveler');
    const loadDetail = vi
      .spyOn(component.detailService, 'loadAttractionDetail$')
      .mockReturnValue(of(undefined));

    const map = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    const layers: Marker[] = [];
    map.getMap()?.eachLayer((layer) => {
      if (layer instanceof Marker) layers.push(layer);
    });
    const pin = layers.find((marker) => marker.getLatLng().lat === attraction.lat);
    expect(pin).toBeDefined();
    pin!.fire('click');

    expect(loadDetail).toHaveBeenCalledWith(attraction);
    expect(component.level()).toBe('attraction');
    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX/attractions/point-park');
  });

  it.each([
    { state: null, url: '/traveler/explore/EX/point-city' },
    {
      state: { id: 1, name: 'Example State', abbr: 'ES', country_id: 1 },
      url: '/traveler/explore/EX/ES/point-city',
    },
  ])('opens a clicked city detail at $url', ({ state, url }) => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    const city = { id: 2, name: 'Point City', lat: 30, lng: 0 };
    component.selectedCountry.set({ id: 1, name: 'Example', abbreviation: 'EX' });
    component.selectedState.set(state);
    component.level.set('cities');
    component.cities.set([{ id: 1, name: 'Other City', lat: 42, lng: -83 }, city]);
    fixture.detectChanges();
    component.username.set('traveler');
    const loadDetail = vi
      .spyOn(component.detailService, 'loadCityDetail$')
      .mockReturnValue(of(undefined));

    const map = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    const layers: Marker[] = [];
    map.getMap()?.eachLayer((layer) => {
      if (layer instanceof Marker) layers.push(layer);
    });
    const pin = layers.find((marker) => marker.getLatLng().lat === city.lat);
    expect(pin).toBeDefined();
    pin!.fire('click');

    expect(loadDetail).toHaveBeenCalledWith(city);
    expect(component.level()).toBe('city');
    expect(TestBed.inject(Location).path()).toBe(url);
  });

  it('centers a single attraction without fitting bounds and clears markers on other levels', () => {
    const component = TestBed.createComponent(ExploreComponent).componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example country' });
    component.level.set('attractions');
    component.attractions.set([{ id: 1, name: 'Park', lat: 30, lng: 0 }]);

    expect(component.countryMapCenter()).toEqual([30, 0]);
    expect(component.countryMapFitBounds()).toBe(false);

    component.level.set('states');
    expect(component.countryMapMarkers()).toEqual([]);
  });
});
