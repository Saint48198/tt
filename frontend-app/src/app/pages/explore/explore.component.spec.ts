import { Location } from '@angular/common';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatSelectHarness } from '@angular/material/select/testing';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { MapComponent } from '@shared/components';
import { Marker, Polygon } from 'leaflet';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { appRoutes } from '../../app.routes';
import { PhotoMapComponent } from '../photo-map/photo-map.component';
import { ExploreService } from '../../services/explore.service';
import { PhotoService } from '../../services/photo.service';
import { ExploreTileComponent } from './explore-tile/explore-tile.component';
import { ExploreComponent } from './explore.component';
import { requireValue } from './require-value.testing';

describe('Explore map', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [ExploreComponent],
      providers: [provideRouter([]), provideHttpClient()],
    });
  });

  it.each(['countries', 'states', 'cities', 'attractions'] as const)(
    'shows Total: 0 on an empty %s list and hides it while loading',
    (level) => {
      const fixture = TestBed.createComponent(ExploreComponent);
      const component = fixture.componentInstance;
      component.selectedCountry.set({ id: 1, name: 'Example' });
      component.level.set(level);
      component.loading.set(true);
      fixture.detectChanges();

      const root = fixture.nativeElement as HTMLElement;
      expect(root.querySelector('.entity-total')).toBeNull();
      component.loading.set(false);
      fixture.detectChanges();
      expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
    }
  );

  it('shows attraction pins with valid coordinates, including zero, and fits their locations', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'United States', abbreviation: 'US' });
    component.level.set('attractions');
    component.attractions.set([
      { id: 1, name: 'Museum', lat: 42, lng: -83, last_visited: '2024-06-01' },
      { id: 2, name: 'Point & Park', lat: 0, lng: -123, last_visited: '2024-06-01' },
      { id: 3, name: 'Invalid location', lat: 100, lng: 20, last_visited: '2024-06-01' },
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

  it('pairs each legend label with the correct pin color and style', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    fixture.componentInstance.selectedCountry.set({ id: 1, name: 'Example' });
    fixture.componentInstance.level.set('attractions');
    fixture.detectChanges();

    const legend = (fixture.nativeElement as HTMLElement).querySelector('.attraction-map-legend');
    const entries = Array.from(requireValue(legend, 'legend').querySelectorAll('li'), (item) => {
      const pin = item.querySelector<HTMLElement>('.legend-pin');
      expect(pin).not.toBeNull();
      return {
        label: item.textContent?.trim(),
        classes: Array.from(requireValue(pin, 'pin').classList),
        filter: getComputedStyle(requireValue(pin, 'pin')).filter || 'none',
      };
    });

    expect(entries).toEqual([
      {
        label: 'UNESCO',
        classes: ['legend-pin', 'gold'],
        filter: 'hue-rotate(200deg) brightness(1.35)',
      },
      {
        label: 'National Park',
        classes: ['legend-pin', 'green'],
        filter: 'hue-rotate(265deg)',
      },
      {
        label: 'State Park',
        classes: ['legend-pin', 'light-green'],
        filter: 'hue-rotate(235deg) brightness(1.35)',
      },
      {
        label: 'Landmark',
        classes: ['legend-pin', 'red'],
        filter: 'hue-rotate(145deg) saturate(1.3)',
      },
      {
        label: 'Stadium',
        classes: ['legend-pin', 'purple'],
        filter: 'hue-rotate(65deg)',
      },
      {
        label: 'Other or multiple types',
        classes: ['legend-pin'],
        filter: 'none',
      },
    ]);
  });

  it.each([
    {
      level: 'countries' as const,
      icon: 'pin',
      path: 'M12 2a7.5 7.5 0 0 0-7.5 7.5C4.5 15 12 22 12 22s7.5-7 7.5-12.5A7.5 7.5 0 0 0 12 2Zm0 4a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7Z',
    },
    {
      level: 'states' as const,
      icon: 'capitol',
      path: 'M2 9 12 3l10 6v2H2V9Zm2 3h2v7H4zm5 0h2v7H9zm4 0h2v7h-2zm5 0h2v7h-2zM2 20h20v2H2z',
    },
    {
      level: 'cities' as const,
      icon: 'skyline',
      path: 'M2 20h20v2H2zm1-2V9h4v9zm6 0V3h5v15zm7 0V7h5v11z',
    },
  ])('uses a centered, two-color square icon on $level shared tiles', ({ level, icon, path }) => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example' });
    component.countries.set([{ id: 1, name: 'Example' }]);
    component.states.set([{ id: 1, name: 'State', country_id: 1, last_visited: '2024-06-01' }]);
    component.cities.set([{ id: 1, name: 'City', lat: 30, lng: 1, last_visited: '2024-06-01' }]);
    component.level.set(level);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const gridStyle = getComputedStyle(
      requireValue(
        root.querySelector<HTMLElement>('app-entity-list .card-grid'),
        'app-entity-list .card-grid'
      )
    );
    expect(gridStyle.alignItems).toBe('stretch');
    expect(gridStyle.gridAutoRows).toBe('auto');
    const tile: HTMLElement = fixture.debugElement.query(
      By.directive(ExploreTileComponent)
    ).nativeElement;
    expect(tile.querySelector('h3')?.textContent).toBe(component[level]()[0].name);
    const cardIcon = requireValue(tile.querySelector<HTMLElement>('.card-icon'), '.card-icon');
    expect(cardIcon.classList.contains(`icon-${icon}`)).toBe(true);
    const style = getComputedStyle(cardIcon);
    expect(style.width).toBe('44px');
    expect(style.height).toBe('44px');
    expect(style.borderRadius).toBe('4px');
    expect(style.alignItems).toBe('center');
    expect(style.justifyContent).toBe('center');
    expect(style.backgroundColor).toBe('rgb(219, 234, 254)');
    expect(style.color).toBe('rgb(30, 64, 175)');
    const svg = requireValue(cardIcon.querySelector('svg'), 'svg');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('width')).toBe('28');
    expect(svg.getAttribute('height')).toBe('28');
    expect(svg.querySelector('path')?.getAttribute('d')).toBe(path);
    expect(svg.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
    expect(svg.querySelector('circle')).toBeNull();
  });

  it('uses matching two-color square icons on shared attraction tiles, including a globe for multiple types', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example' });
    component.level.set('attractions');

    const unesco = { id: 1, name: 'UNESCO', slug: 'unesco' };
    const nationalPark = { id: 2, name: 'National Park', slug: 'national-park' };
    const statePark = { id: 3, name: 'State Park', slug: 'state-park' };
    const landmark = { id: 4, name: 'Landmark', slug: 'landmark' };
    const stadium = { id: 5, name: 'Stadium', slug: 'stadium' };
    const types = [
      [unesco],
      [nationalPark],
      [statePark],
      [landmark],
      [stadium],
      [unesco, landmark],
      [],
    ];
    component.attractions.set(
      types.map((types, index) => ({
        id: index + 1,
        name: `Attraction ${index + 1}`,
        lat: index + 10,
        lng: 1,
        last_visited: '2024-06-01',
        types,
      }))
    );
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const gridStyle = getComputedStyle(
      requireValue(
        root.querySelector<HTMLElement>('app-entity-list .card-grid'),
        'app-entity-list .card-grid'
      )
    );
    expect(gridStyle.alignItems).toBe('stretch');
    expect(gridStyle.gridAutoRows).toBe('auto');
    const tiles = fixture.debugElement.queryAll(By.directive(ExploreTileComponent));
    const icons = tiles.map(
      (tile) => tile.query(By.css('.card-icon')).nativeElement as HTMLElement
    );
    const expected = [
      [
        'unesco',
        'rgb(254, 243, 199)',
        'rgb(146, 64, 14)',
        'M12 2 2 8v2h20V8L12 2ZM3 19h18v2H3zM1 22h22v1H1zM3 11h2v7H3zm4 0h2v7H7zm4 0h2v7h-2zm4 0h2v7h-2zm4 0h2v7h-2z',
      ],
      [
        'mountain',
        'rgb(209, 250, 229)',
        'rgb(6, 95, 70)',
        'M2 20 9 5l5 9 3-5 5 11H2Zm7-12-2.5 5 2.5-1.5 2.5 1.5L9 8Z',
      ],
      ['tree', 'rgb(236, 252, 203)', 'rgb(54, 83, 20)', 'M12 2 5 10h4l-6 7h7v5h4v-5h7l-6-7h4z'],
      [
        'building',
        'rgb(254, 226, 226)',
        'rgb(153, 27, 27)',
        'M3 22V8h4V3h10v5h4v14H3Zm6-17v2h2V5H9Zm4 0v2h2V5h-2ZM5 10v2h2v-2H5Zm4 0v2h2v-2H9Zm4 0v2h2v-2h-2Zm4 0v2h2v-2h-2ZM5 15v2h2v-2H5Zm4 0v2h2v-2H9Zm4 0v2h2v-2h-2Zm4 0v2h2v-2h-2Zm-7 4v3h4v-3h-4Z',
      ],
      [
        'stadium',
        'rgb(237, 233, 254)',
        'rgb(91, 33, 182)',
        'M12 7C6.5 7 2 8.8 2 11v6c0 2.2 4.5 4 10 4s10-1.8 10-4v-6c0-2.2-4.5-4-10-4Zm0 2c4.4 0 7.5 1.1 7.5 2.2s-3.1 2.2-7.5 2.2-7.5-1.1-7.5-2.2S7.6 9 12 9ZM5.2 15.5v3.2l1.8.5V16zM9 16.3v3.2l1.9.1v-3.2zM13.1 16.4v3.2l1.9-.1v-3.2zM17 16v3.2l1.8-.5v-3.2zM5 1v6l1.5-.4V4.5L10 3 5 1Zm9 0v5l1.5.1V4.5L19 3l-5-2Z',
      ],
      ['globe', 'rgb(219, 234, 254)', 'rgb(30, 64, 175)', 'M3 12h18M5 6.8h14M5 17.2h14'],
      ['globe', 'rgb(219, 234, 254)', 'rgb(30, 64, 175)', 'M3 12h18M5 6.8h14M5 17.2h14'],
    ];
    expect(icons).toHaveLength(expected.length);
    expected.forEach(([icon, background, color, path], index) => {
      const element = icons[index];
      const style = getComputedStyle(element);
      expect(element.classList.contains(`icon-${icon}`)).toBe(true);
      const svg = requireValue(element.querySelector('svg'), 'svg');
      expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
      expect(svg.getAttribute('width')).toBe('28');
      expect(svg.getAttribute('height')).toBe('28');
      expect(svg.querySelector('path')?.getAttribute('d')).toBe(path);
      if (icon === 'globe') {
        expect(svg.querySelector('g')?.getAttribute('stroke')).toBe('currentColor');
        expect(svg.querySelector('circle')?.getAttribute('r')).toBe('9');
        expect(svg.querySelector('ellipse')?.getAttribute('rx')).toBe('4.5');
      } else {
        expect(svg.querySelector('path')?.getAttribute('fill')).toBe('currentColor');
        expect(svg.querySelector('circle')).toBeNull();
      }
      expect(style.width).toBe('44px');
      expect(style.height).toBe('44px');
      expect(style.borderRadius).toBe('4px');
      expect(style.alignItems).toBe('center');
      expect(style.justifyContent).toBe('center');
      expect(style.backgroundColor).toBe(background);
      expect(style.color).toBe(color);
    });
  });

  it('colors single-type attraction pins and keeps multi-type and other pins blue', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    const unesco = { id: 1, name: 'UNESCO', slug: 'unesco' };
    const nationalPark = { id: 2, name: 'National Park', slug: 'national-park' };
    const statePark = { id: 3, name: 'State Park', slug: 'state-park' };
    const landmark = { id: 4, name: 'Landmark', slug: 'landmark' };
    const stadium = { id: 5, name: 'Stadium', slug: 'stadium' };
    const attractions = [
      { id: 1, name: 'Heritage', lat: 10, lng: 1, last_visited: '2024-06-01', types: [unesco] },
      {
        id: 2,
        name: 'National Park',
        lat: 20,
        lng: 2,
        last_visited: '2024-06-01',
        types: [nationalPark],
      },
      {
        id: 3,
        name: 'Both',
        lat: 30,
        lng: 3,
        last_visited: '2024-06-01',
        types: [unesco, nationalPark],
      },
      {
        id: 4,
        name: 'State Park',
        lat: 40,
        lng: 4,
        last_visited: '2024-06-01',
        types: [statePark],
      },
      { id: 5, name: 'Other', lat: 50, lng: 5, last_visited: '2024-06-01' },
      {
        id: 6,
        name: 'Both Parks',
        lat: 60,
        lng: 6,
        last_visited: '2024-06-01',
        types: [nationalPark, statePark],
      },
      { id: 7, name: 'Landmark', lat: 70, lng: 7, last_visited: '2024-06-01', types: [landmark] },
      {
        id: 8,
        name: 'Heritage Landmark',
        lat: 80,
        lng: 8,
        last_visited: '2024-06-01',
        types: [landmark, unesco],
      },
      { id: 9, name: 'Stadium', lat: 85, lng: 9, last_visited: '2024-06-01', types: [stadium] },
    ];
    component.selectedCountry.set({ id: 1, name: 'Example' });
    component.level.set('attractions');
    component.attractions.set(attractions);
    fixture.detectChanges();

    const map = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    expect(map.markers.map((marker) => marker.color)).toEqual([
      'gold',
      'green',
      undefined,
      'light-green',
      undefined,
      undefined,
      'red',
      undefined,
      'purple',
    ]);

    const classes = new Map<number, DOMTokenList>();
    map.getMap()?.eachLayer((layer) => {
      if (layer instanceof Marker) {
        classes.set(
          layer.getLatLng().lat,
          requireValue(layer.getElement(), 'layer.getElement()').classList
        );
      }
    });
    expect(classes.get(10)?.contains('marker-gold')).toBe(true);
    expect(classes.get(20)?.contains('marker-green')).toBe(true);
    expect(classes.get(40)?.contains('marker-light-green')).toBe(true);
    expect(classes.get(70)?.contains('marker-red')).toBe(true);
    expect(classes.get(85)?.contains('marker-purple')).toBe(true);
    const landmarkTag = requireValue(
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        'app-entity-list .tag-landmark'
      ),
      'app-entity-list .tag-landmark'
    );
    expect(getComputedStyle(landmarkTag).backgroundColor).toBe('rgb(254, 226, 226)');
    expect(getComputedStyle(landmarkTag).color).toBe('rgb(153, 27, 27)');
    const stateParkTag = requireValue(
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        'app-entity-list .tag-state-park'
      ),
      'app-entity-list .tag-state-park'
    );
    expect(getComputedStyle(stateParkTag).backgroundColor).toBe('rgb(236, 252, 203)');
    expect(getComputedStyle(stateParkTag).color).toBe('rgb(54, 83, 20)');
    for (const latitude of [30, 50, 60, 80]) {
      expect(classes.get(latitude)?.contains('marker-gold')).toBe(false);
      expect(classes.get(latitude)?.contains('marker-green')).toBe(false);
      expect(classes.get(latitude)?.contains('marker-light-green')).toBe(false);
      expect(classes.get(latitude)?.contains('marker-red')).toBe(false);
    }

    component.detailService.entityType.set('attraction');
    component.detailService.attraction.set(attractions[6]);
    component.level.set('attraction');
    fixture.detectChanges();
    const detailMap = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    expect(detailMap.markers[0].color).toBe('red');
    const detailTag = requireValue(
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        'app-entity-detail .tag-landmark'
      ),
      'app-entity-detail .tag-landmark'
    );
    expect(getComputedStyle(detailTag).backgroundColor).toBe('rgb(254, 226, 226)');
    expect(getComputedStyle(detailTag).color).toBe('rgb(153, 27, 27)');

    component.detailService.attraction.set(attractions[3]);
    fixture.detectChanges();
    const stateParkDetailTag = requireValue(
      (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>(
        'app-entity-detail .tag-state-park'
      ),
      'app-entity-detail .tag-state-park'
    );
    expect(getComputedStyle(stateParkDetailTag).backgroundColor).toBe('rgb(236, 252, 203)');
    expect(getComputedStyle(stateParkDetailTag).color).toBe('rgb(54, 83, 20)');
  });

  it('combines and removes multiple legend filters for both attraction cards and map pins', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example' });
    component.level.set('attractions');
    const unesco = { id: 1, name: 'UNESCO', slug: 'unesco' };
    const nationalPark = { id: 2, name: 'National Park', slug: 'national-park' };
    const statePark = { id: 3, name: 'State Park', slug: 'state-park' };
    const landmark = { id: 4, name: 'Landmark', slug: 'landmark' };
    const stadium = { id: 5, name: 'Stadium', slug: 'stadium' };
    component.attractions.set([
      { id: 1, name: 'Heritage', lat: 10, lng: 1, last_visited: '2024-06-01', types: [unesco] },
      {
        id: 2,
        name: 'National Park',
        lat: 20,
        lng: 2,
        last_visited: '2024-06-01',
        types: [nationalPark],
      },
      {
        id: 3,
        name: 'State Park',
        lat: 30,
        lng: 3,
        last_visited: '2024-06-01',
        types: [statePark],
      },
      {
        id: 4,
        name: 'Both',
        lat: 40,
        lng: 4,
        last_visited: '2024-06-01',
        types: [unesco, nationalPark],
      },
      { id: 5, name: 'Other', lat: 50, lng: 5, last_visited: '2024-06-01' },
      { id: 6, name: 'Landmark', lat: 60, lng: 6, last_visited: '2024-06-01', types: [landmark] },
      { id: 9, name: 'Stadium', lat: 62, lng: 9, last_visited: '2024-06-01', types: [stadium] },
      { id: 7, name: 'Unvisited Heritage', lat: 65, lng: 7, types: [unesco] },
      { id: 8, name: 'Unvisited Landmark', lat: 66, lng: 8, types: [landmark] },
    ]);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const map = fixture.debugElement.query(By.directive(MapComponent))
      .componentInstance as MapComponent;
    const legendButtons = Array.from(root.querySelectorAll<HTMLButtonElement>('.legend-filter'));
    const names = () =>
      Array.from(root.querySelectorAll('app-entity-list .card-content h3'), (card) =>
        card.textContent?.trim()
      );
    const total = () =>
      root.querySelector('.entity-total')?.textContent?.trim().replace(/\s+/g, ' ');
    expect(total()).toBe('Total: 7');
    const header = requireValue(root.querySelector('.explore-header'), '.explore-header');
    expect(header.lastElementChild).toBe(root.querySelector('.entity-total'));
    expect(
      header.lastElementChild?.previousElementSibling?.classList.contains('view-photos-btn')
    ).toBe(true);

    for (const [index, expected] of [
      ['Heritage'],
      ['Heritage', 'National Park'],
      ['Heritage', 'National Park', 'State Park'],
      ['Heritage', 'National Park', 'State Park', 'Landmark'],
      ['Heritage', 'National Park', 'State Park', 'Landmark', 'Stadium'],
      ['Heritage', 'National Park', 'State Park', 'Both', 'Other', 'Landmark', 'Stadium'],
    ].entries()) {
      legendButtons[index].click();
      fixture.detectChanges();
      expect(
        legendButtons.slice(0, index + 1).map((button) => button.getAttribute('aria-pressed'))
      ).toEqual(Array(index + 1).fill('true'));
      expect(names()).toEqual(expected);
      expect(total()).toBe(`Total: ${expected.length}`);
      expect(map.markers.map((marker) => marker.title)).toEqual(expected);
      const renderedPins: Marker[] = [];
      map.getMap()?.eachLayer((layer) => {
        if (layer instanceof Marker) renderedPins.push(layer);
      });
      expect(renderedPins).toHaveLength(expected.length);
    }

    legendButtons[5].click();
    fixture.detectChanges();
    expect(legendButtons[5].getAttribute('aria-pressed')).toBe('false');
    expect(names()).toEqual(['Heritage', 'National Park', 'State Park', 'Landmark', 'Stadium']);
    expect(total()).toBe('Total: 5');
    expect(map.markers).toHaveLength(5);

    legendButtons[0].click();
    legendButtons[1].click();
    legendButtons[3].click();
    legendButtons[4].click();
    fixture.detectChanges();
    expect(names()).toEqual(['State Park']);
    expect(total()).toBe('Total: 1');
    expect(map.markers.map((marker) => marker.title)).toEqual(['State Park']);
    legendButtons[2].click();
    fixture.detectChanges();
    expect(names()).toHaveLength(7);
    expect(total()).toBe('Total: 7');
    expect(map.markers).toHaveLength(7);

    legendButtons[0].click();
    legendButtons[1].click();
    fixture.detectChanges();
    requireValue(
      root.querySelector<HTMLButtonElement>('.clear-attraction-filter'),
      '.clear-attraction-filter'
    ).click();
    fixture.detectChanges();
    expect(names()).toHaveLength(7);
    expect(total()).toBe('Total: 7');
    expect(map.markers).toHaveLength(7);
    expect(legendButtons.map((button) => button.getAttribute('aria-pressed'))).toEqual(
      Array(6).fill('false')
    );
  });

  it('shows zero when an attraction filter has no matches and restores the overall total', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example' });
    component.level.set('attractions');
    component.attractions.set([
      { id: 1, name: 'Other Attraction', lat: 30, lng: 10, last_visited: '2024-06-01' },
    ]);
    fixture.detectChanges();

    const root = fixture.nativeElement as HTMLElement;
    const total = () => root.querySelector('.entity-total')?.textContent?.trim();
    const legend = requireValue(
      root.querySelector<HTMLButtonElement>('.legend-filter'),
      '.legend-filter'
    );
    expect(total()).toBe('Total: 1');
    legend.click();
    fixture.detectChanges();

    expect(total()).toBe('Total: 0');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
    expect(component.countryMapMarkers()).toHaveLength(0);
    requireValue(
      root.querySelector<HTMLButtonElement>('.clear-attraction-filter'),
      '.clear-attraction-filter'
    ).click();
    fixture.detectChanges();
    expect(total()).toBe('Total: 1');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(1);
  });

  it('opens the clicked attraction detail and updates the URL', () => {
    const fixture = TestBed.createComponent(ExploreComponent);
    const component = fixture.componentInstance;
    const attraction = { id: 2, name: 'Point Park', lat: 30, lng: 0, last_visited: '2024-06-01' };
    component.selectedCountry.set({ id: 1, name: 'Example', abbreviation: 'EX' });
    component.level.set('attractions');
    component.attractions.set([
      { id: 1, name: 'Museum', lat: 42, lng: -83, last_visited: '2024-06-01' },
      attraction,
    ]);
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
    requireValue(pin, 'pin').fire('click');

    expect(loadDetail).toHaveBeenCalledWith(attraction, 'traveler', 1);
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
    const city = { id: 2, name: 'Point City', lat: 30, lng: 0, last_visited: '2024-06-01' };
    component.selectedCountry.set({ id: 1, name: 'Example', abbreviation: 'EX' });
    component.selectedState.set(state);
    component.level.set('cities');
    component.cities.set([
      { id: 1, name: 'Other City', lat: 42, lng: -83, last_visited: '2024-06-01' },
      city,
    ]);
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
    requireValue(pin, 'pin').fire('click');

    expect(loadDetail).toHaveBeenCalledWith(city, 'traveler', 1);
    expect(component.level()).toBe('city');
    expect(TestBed.inject(Location).path()).toBe(url);
  });

  it('centers a single attraction without fitting bounds and clears markers on other levels', () => {
    const component = TestBed.createComponent(ExploreComponent).componentInstance;
    component.selectedCountry.set({ id: 1, name: 'Example country' });
    component.level.set('attractions');
    component.attractions.set([
      { id: 1, name: 'Park', lat: 30, lng: 0, last_visited: '2024-06-01' },
    ]);

    expect(component.countryMapCenter()).toEqual([30, 0]);
    expect(component.countryMapFitBounds()).toBe(false);

    component.level.set('states');
    expect(component.countryMapMarkers()).toEqual([]);
  });
});

describe('Explore list and detail page navigation', () => {
  const country = { id: 1, name: 'Example Country', abbreviation: 'EX' };
  const state = {
    id: 7,
    name: 'Example State',
    abbr: 'ES',
    country_id: 1,
    last_visited: '2024-06-01',
  };
  const first = { id: 1, name: 'First Place', lat: 42, lng: -83, last_visited: '2024-06-01' };
  const second = { id: 2, name: 'Second Place', lat: 30, lng: 0, last_visited: '2024-06-01' };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter(appRoutes), provideHttpClient(), provideHttpClientTesting()],
    });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('shows the blue Photos on Map icon and opens the current user’s photo map on click', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/traveler/explore', ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([]);
    harness.detectChanges();

    const tile: HTMLElement = requireValue(
      harness.routeDebugElement,
      'harness.routeDebugElement'
    ).query(By.directive(ExploreTileComponent)).nativeElement;
    expect(tile.querySelector('h3')?.textContent).toBe('Photos on Map');
    const icon = requireValue(
      tile.querySelector<HTMLElement>('.card-icon.icon-photo-map'),
      '.card-icon.icon-photo-map'
    );
    const style = getComputedStyle(icon);
    expect(style.backgroundColor).toBe('rgb(219, 234, 254)');
    expect(style.color).toBe('rgb(30, 64, 175)');
    expect(style.borderRadius).toBe('4px');
    expect(icon.querySelector('svg g')?.getAttribute('stroke')).toBe('currentColor');
    expect(icon.querySelector('svg circle')?.getAttribute('fill')).toBe('currentColor');
    expect(icon.querySelector('svg path')?.getAttribute('d')).toBe('m4 18 5-5 3 3 4-5 5 6');

    tile.click();
    await harness.fixture.whenStable();
    harness.detectChanges();
    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/photo-map');
    expect(harness.routeDebugElement?.componentInstance).toBeInstanceOf(PhotoMapComponent);
    http.expectOne('/api/photos/map').flush({ photos: [] });
  });

  it('filters country pins by region and opens the pinned country’s cities when it has no states', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/traveler/explore', ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([
      { id: 1, name: 'Gabon', abbreviation: 'GA', lat: 0, lng: 15, region: 'Africa' },
      { id: 5, name: 'Mexico', abbreviation: 'MX', lat: 23, lng: -102, region: 'Americas' },
      { id: 2, name: 'Canada', abbreviation: 'CA', lat: 56, lng: -106, region: 'Americas' },
      { id: 3, name: 'Missing coordinates' },
      { id: 4, name: 'Invalid coordinates', lat: 95, lng: 10 },
    ]);
    harness.detectChanges();
    const root = requireValue(harness.routeNativeElement, 'Explore page');
    const map = requireValue(root.querySelector('lib-map'), 'country map');
    const list = requireValue(root.querySelector('app-entity-list'), 'country tiles');
    expect(map.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const regions = await TestbedHarnessEnvironment.loader(harness.fixture).getHarness(
      MatSelectHarness
    );
    const renderedPins = () => {
      const mapComponent = requireValue(harness.routeDebugElement, 'Explore page').query(
        By.directive(MapComponent)
      ).componentInstance as MapComponent;
      const pins: Marker[] = [];
      requireValue(mapComponent.getMap(), 'Leaflet map').eachLayer((layer) => {
        if (layer instanceof Marker) pins.push(layer);
      });
      return pins.sort((a, b) => a.getLatLng().lat - b.getLatLng().lat);
    };
    const coordinates = () =>
      renderedPins().map((pin) => [pin.getLatLng().lat, pin.getLatLng().lng]);
    const all = [
      [0, 15],
      [23, -102],
      [56, -106],
    ];
    expect(coordinates()).toEqual(all);
    expect(component.countryMapFitBounds()).toBe(true);

    await regions.clickOptions({ text: 'Africa' });
    expect(coordinates()).toEqual([[0, 15]]);
    expect(component.countryMapCenter()).toEqual([0, 15]);
    await regions.clickOptions({ text: 'All regions' });
    expect(coordinates()).toEqual(all);
    await regions.clickOptions({ text: 'Americas' });
    expect(coordinates()).toEqual([
      [23, -102],
      [56, -106],
    ]);

    renderedPins()[1].fire('click');
    http
      .expectOne((req) => req.url === '/api/states' && req.params.get('country_id') === '2')
      .flush({ states: [] });
    const cities = http.expectOne((req) => req.url === '/api/cities');
    expect(cities.request.params.get('country_id')).toBe('2');
    expect(cities.request.params.has('state_id')).toBe(false);
    cities.flush({
      cities: [{ ...first, name: 'Toronto', country_id: 2, lat: 43.65, lng: -79.38 }],
    });
    harness.detectChanges();

    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/CA');
    expect(component.level()).toBe('cities');
    expect(root.querySelector('.explore-header h1')?.textContent?.trim()).toBe('Canada');
    expect(
      Array.from(root.querySelectorAll('app-entity-list h3'), (title) => title.textContent?.trim())
    ).toEqual(['Toronto']);
  });

  it.each(['pin', 'tile'])(
    'opens the selected country’s states page from its %s',
    async (target) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const component = await harness.navigateByUrl('/traveler/explore', ExploreComponent);
      http.expectOne('/api/countries/visited/traveler').flush([
        { id: 2, name: 'Canada', abbreviation: 'CA', lat: 56, lng: -106 },
        { ...country, lat: 35, lng: -85 },
      ]);
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'Explore page');
      if (target === 'pin') {
        const map = requireValue(harness.routeDebugElement, 'Explore page').query(
          By.directive(MapComponent)
        ).componentInstance as MapComponent;
        const pins: Marker[] = [];
        requireValue(map.getMap(), 'country map').eachLayer((layer) => {
          if (layer instanceof Marker) pins.push(layer);
        });
        const pin = pins.find((marker) => marker.getLatLng().equals([35, -85]));
        requireValue(pin, 'Example Country pin').fire('click');
      } else {
        const tiles = root.querySelectorAll<HTMLElement>('app-entity-list [role="button"]');
        const selected = Array.from(tiles).find(
          (tile) => tile.querySelector('h3')?.textContent === country.name
        );
        requireValue(selected, 'country tile').click();
      }
      harness.detectChanges();
      http
        .expectOne((req) => req.url === '/api/states' && req.params.get('country_id') === '1')
        .flush({ states: [state] });
      http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
      harness.detectChanges();

      expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX');
      expect(component.level()).toBe('states');
      expect(root.querySelector('.explore-header h1')?.textContent?.trim()).toBe(country.name);
      expect(root.querySelector('app-entity-list h3')?.textContent?.trim()).toBe(state.name);
    }
  );

  it.each([
    { entity: 'countries', id: country.id, name: country.name, path: '' },
    { entity: 'states', id: state.id, name: state.name, path: '/EX' },
    { entity: 'cities', id: second.id, name: second.name, path: '/EX/ES' },
    { entity: 'attractions', id: second.id, name: second.name, path: '/EX/attractions' },
    { entity: 'cities', id: second.id, name: second.name, path: '/EX' },
  ] as const)(
    'opens only the selected $entity tile’s photos without leaving /traveler/explore$path',
    async ({ entity, id, name, path }) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const url = `/traveler/explore${path}`;
      const component = await harness.navigateByUrl(url, ExploreComponent);
      http.expectOne('/api/countries/visited/traveler').flush([country]);
      const hasStates = entity === 'states' || path === '/EX/ES';
      if (entity !== 'countries') {
        http
          .expectOne((req) => req.url === '/api/states')
          .flush({ states: hasStates ? [state] : [] });
      }
      if (hasStates) {
        http
          .expectOne('/data/us-states.geojson')
          .flush({ type: 'FeatureCollection', features: [] });
      }
      if (entity === 'cities' || entity === 'attractions') {
        const list = http.expectOne((req) => req.url === `/api/${entity}`);
        expect(list.request.params.get('country_id')).toBe(String(country.id));
        if (hasStates) {
          expect(list.request.params.get('state_id')).toBe(String(state.id));
        } else {
          expect(list.request.params.has('state_id')).toBe(false);
        }
        list.flush({ [entity]: [first, second] });
      }
      harness.detectChanges();

      const tiles = requireValue(
        harness.routeNativeElement,
        'harness.routeNativeElement'
      ).querySelectorAll<HTMLElement>('app-entity-list [role="button"]');
      const selected = Array.from(tiles).find(
        (tile) => tile.querySelector('h3')?.textContent === name
      );
      const tile = requireValue(selected, 'selected tile');
      requireValue(
        tile.querySelector<HTMLButtonElement>('.card-photos-btn'),
        'photo button'
      ).click();
      const photos = [{ url: '/' + entity + '-' + id + '.jpg', caption: name }];
      http.expectOne((req) => req.url === `/api/photos/${entity}/${id}`).flush({ photos });
      harness.detectChanges();
      expect(component.lightboxOpen()).toBe(true);
      expect(component.lightboxPhotos()).toEqual(photos);
      expect(component.level()).toBe(entity);
      expect(TestBed.inject(Location).path()).toBe(url);
    }
  );

  it('opens the selected attraction’s photos from a state attractions list', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const url = '/traveler/explore/EX/ES/attractions';
    const component = await harness.navigateByUrl(url, ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http.expectOne((req) => req.url === '/api/states').flush({ states: [state] });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    http
      .expectOne((req) => req.url === '/api/attractions')
      .flush({
        attractions: [first, second].map((place) => ({ ...place, state_id: state.id })),
      });
    harness.detectChanges();

    const tiles = requireValue(
      harness.routeNativeElement,
      'harness.routeNativeElement'
    ).querySelectorAll<HTMLElement>('app-entity-list .explore-card');
    expect(tiles).toHaveLength(2);
    expect(tiles[1].querySelector('h3')?.textContent).toBe(second.name);
    requireValue(
      tiles[1].querySelector<HTMLButtonElement>('.card-photos-btn'),
      '.card-photos-btn'
    ).click();

    const photos = [{ url: '/second-place.jpg', caption: second.name }];
    http.expectOne((req) => req.url === `/api/photos/attractions/${second.id}`).flush({ photos });
    harness.detectChanges();
    expect(component.lightboxOpen()).toBe(true);
    expect(component.lightboxPhotos()).toEqual(photos);
    expect(TestBed.inject(Location).path()).toBe(url);
  });

  it('shows the countries total in the header and updates it when a region is selected or cleared', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/traveler/explore', ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([
      { id: 1, name: 'Italy', abbreviation: 'IT', world_region_name: 'Europe' },
      { id: 2, name: 'France', abbreviation: 'FR', world_region_name: 'Europe' },
      { id: 3, name: 'Japan', abbreviation: 'JP', world_region_name: 'Asia' },
    ]);
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    const total = requireValue(root.querySelector('.entity-total'), '.entity-total');
    const count = () => total.textContent?.trim();
    const cards = () => root.querySelectorAll('app-entity-list .explore-card[role="button"]');
    expect(root.querySelector('.explore-header')?.lastElementChild).toBe(total);
    expect(count()).toBe('Total: 3');
    expect(cards()).toHaveLength(3);

    const loader = TestbedHarnessEnvironment.loader(harness.fixture);
    const regions = await loader.getHarness(MatSelectHarness);
    await regions.clickOptions({ text: 'Europe' });
    expect(count()).toBe('Total: 2');
    expect(cards()).toHaveLength(2);
    await regions.clickOptions({ text: 'Asia' });
    expect(count()).toBe('Total: 1');
    expect(cards()).toHaveLength(1);
    await regions.clickOptions({ text: 'All regions' });
    expect(count()).toBe('Total: 3');
    expect(cards()).toHaveLength(3);
  });

  it('opens the clicked state’s cities from the country map', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/traveler/explore/EX', ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    const other = { ...state, id: 8, name: 'Second State', abbr: 'SS' };
    http.expectOne((req) => req.url === '/api/states').flush({ states: [state, other] });
    http.expectOne('/data/us-states.geojson').flush({
      type: 'FeatureCollection',
      features: [state, other].map(({ name }, index) => {
        const west = -90 + index * 10;
        return {
          type: 'Feature',
          properties: { name },
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [west, 40],
                [west + 5, 40],
                [west + 5, 45],
                [west, 45],
                [west, 40],
              ],
            ],
          },
        };
      }),
    });
    harness.detectChanges();

    const map = requireValue(harness.routeDebugElement, 'Explore page').query(
      By.directive(MapComponent)
    ).componentInstance as MapComponent;
    const boundaries: Polygon[] = [];
    requireValue(map.getMap(), 'state map').eachLayer((layer) => {
      if (layer instanceof Polygon) boundaries.push(layer);
    });
    const selected = boundaries.find((layer) => layer.getBounds().contains([42, -78]));
    requireValue(selected, 'Second State boundary').fire('click');

    const request = http.expectOne((req) => req.url === '/api/cities');
    expect(request.request.params.get('country_id')).toBe(String(country.id));
    expect(request.request.params.get('state_id')).toBe(String(other.id));
    request.flush({ cities: [{ ...first, name: 'Lake City', state_id: other.id, lng: -78 }] });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'Cities page');
    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX/SS');
    expect(component.level()).toBe('cities');
    expect(root.querySelector('.explore-header h1')?.textContent?.trim()).toBe(
      'Second State, Example Country'
    );
    expect(root.querySelector('app-entity-list h3')?.textContent?.trim()).toBe('Lake City');
  });

  it('shows only visited states and counts them in the states header', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/traveler/explore/EX', ExploreComponent);

    http.expectOne('/api/countries/visited/traveler').flush([country]);
    const request = http.expectOne((req) => req.url === '/api/states');
    expect(request.request.params.get('country_id')).toBe('1');
    expect(request.request.params.get('all')).toBe('true');
    request.flush({
      states: [
        state,
        { id: 8, name: 'Second State', abbr: 'SS', country_id: 1, last_visited: '2023-06-01' },
        { id: 9, name: 'Unvisited State', abbr: 'US', country_id: 1 },
        { id: 10, name: 'No Visit Date', abbr: 'NV', country_id: 1, last_visited: null },
      ],
    });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    expect(component.level()).toBe('states');
    const total = root.querySelector('.entity-total');
    expect(total?.textContent?.trim().replace(/\s+/g, ' ')).toBe('Total: 2');
    expect(root.querySelector('.explore-header')?.lastElementChild).toBe(total);
    const stateNames = () =>
      Array.from(root.querySelectorAll('app-entity-list .card-content h3'), (card) =>
        card.textContent?.trim()
      );
    expect(stateNames()).toEqual(['Example State', 'Second State']);

    // Sorting the states does not affect the total.
    const sortButtons = Array.from(
      root.querySelectorAll<HTMLButtonElement>('.state-sort-controls button')
    );
    for (const button of sortButtons) {
      button.click();
      harness.detectChanges();
      expect(total?.textContent?.trim()).toBe('Total: 2');
      expect(stateNames().sort()).toEqual(['Example State', 'Second State']);
    }

    // Selecting a state changes the scope of the total to its cities.
    const stateCard = Array.from(
      root.querySelectorAll<HTMLElement>('app-entity-list .explore-card')
    ).find((card) => card.textContent?.includes(state.name));
    requireValue(stateCard, 'stateCard').click();
    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX/ES');
    harness.detectChanges();
    expect(root.querySelector('.entity-total')).toBeNull();
    const citiesRequest = http.expectOne((req) => req.url === '/api/cities');
    expect(citiesRequest.request.params.get('state_id')).toBe(String(state.id));
    citiesRequest.flush({ cities: [first] });
    harness.detectChanges();
    expect(component.level()).toBe('cities');
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');

    requireValue(root.querySelector<HTMLButtonElement>('.back-btn'), '.back-btn').click();
    harness.detectChanges();
    expect(component.level()).toBe('states');
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 2');
  });

  it.each([
    { entity: 'cities', url: '/traveler/explore/EX', emptyMessage: 'No visited cities found.' },
    {
      entity: 'attractions',
      url: '/traveler/explore/EX/attractions',
      emptyMessage: 'No visited attractions found for this country.',
    },
  ])(
    'shows zero when all $entity returned by the API are unvisited',
    async ({ entity, url, emptyMessage }) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const component = await harness.navigateByUrl(url, ExploreComponent);
      http.expectOne('/api/countries/visited/traveler').flush([country]);
      http.expectOne((req) => req.url === '/api/states').flush({ states: [] });
      http
        .expectOne((req) => req.url === `/api/${entity}`)
        .flush({
          [entity]: [
            { id: 1, name: 'Unvisited', lat: 10, lng: 20 },
            { id: 2, name: 'No Visit Date', lat: 30, lng: 40, last_visited: null },
          ],
        });
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
      expect(component.level()).toBe(entity);
      expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
      expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
      expect(component.countryMapMarkers()).toHaveLength(0);
      expect(root.querySelector('app-entity-list .empty-state')?.textContent?.trim()).toBe(
        emptyMessage
      );
    }
  );

  it('shows zero visited states when all returned states have missing or null visit dates', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const component = await harness.navigateByUrl('/traveler/explore/EX', ExploreComponent);

    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http
      .expectOne((request) => request.url === '/api/states')
      .flush({
        states: [
          { id: 7, name: 'First Unvisited State', country_id: 1 },
          { id: 8, name: 'Second Unvisited State', country_id: 1, last_visited: null },
        ],
      });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    expect(component.level()).toBe('states');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
    expect(root.querySelector('app-entity-list .empty-state')?.textContent?.trim()).toBe(
      'No visited states, provinces or territories found for this country.'
    );
  });

  it.each([
    { destination: 'states', label: 'View States', states: [state] },
    { destination: 'cities', label: 'View Cities', states: [] },
  ])(
    'offers $label on a directly opened country Attractions page',
    async ({ destination, label, states }) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const component = await harness.navigateByUrl(
        '/traveler/explore/EX/attractions',
        ExploreComponent
      );
      http.expectOne('/api/countries/visited/traveler').flush([country]);
      http
        .expectOne((req) => req.url === '/api/states' && req.params.get('country_id') === '1')
        .flush({ states });
      http.expectOne((req) => req.url === '/api/attractions').flush({ attractions: [] });
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
      const buttons = root.querySelectorAll<HTMLButtonElement>(
        '.explore-header .states-btn, .explore-header .cities-btn'
      );
      expect(buttons).toHaveLength(1);
      expect(buttons[0].textContent?.trim()).toBe(label);
      expect(buttons[0].nextElementSibling?.classList.contains('photos-map-btn')).toBe(true);
      buttons[0].click();
      if (destination === 'cities') {
        const request = http.expectOne((req) => req.url === '/api/cities');
        expect(request.request.params.get('country_id')).toBe(String(country.id));
        expect(request.request.params.has('state_id')).toBe(false);
        request.flush({ cities: [first] });
      } else {
        http
          .expectOne('/data/us-states.geojson')
          .flush({ type: 'FeatureCollection', features: [] });
      }
      harness.detectChanges();
      expect(component.level()).toBe(destination);
      expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX');
      expect(root.querySelector('app-entity-list .card-content h3')?.textContent?.trim()).toBe(
        destination === 'states' ? state.name : first.name
      );
      expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
      expect(root.querySelector('.attractions-btn')?.textContent?.trim()).toBe('View Attractions');
    }
  );

  it('opens state-specific visited attractions from View Attractions and returns to that state', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const stateUrl = '/traveler/explore/EX/ES';
    const component = await harness.navigateByUrl(stateUrl, ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http.expectOne((request) => request.url === '/api/states').flush({ states: [state] });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    http.expectOne((request) => request.url === '/api/cities').flush({ cities: [first] });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    const stateAttractions = [
      {
        ...first,
        states: [{ id: 8, name: 'Other state' }, state],
        types: [{ id: 1, name: 'UNESCO', slug: 'unesco' }],
      },
      {
        ...second,
        state_id: state.id,
        types: [{ id: 2, name: 'State Park', slug: 'state-park' }],
      },
    ];
    requireValue(
      root.querySelector<HTMLButtonElement>('.attractions-btn'),
      '.attractions-btn'
    ).click();
    const listRequest = http.expectOne((request) => request.url === '/api/attractions');
    expect(listRequest.request.params.get('country_id')).toBe('1');
    expect(listRequest.request.params.get('state_id')).toBe(String(state.id));
    expect(listRequest.request.params.get('all')).toBe('true');
    listRequest.flush({
      attractions: [
        ...stateAttractions,
        { ...first, id: 3, name: 'Country-wide Attraction', states: [] },
        {
          ...first,
          id: 4,
          name: 'Other State Attraction',
          states: [{ id: 8, name: 'Other state' }],
        },
        {
          ...first,
          id: 5,
          name: 'Unvisited State Attraction',
          states: [state],
          last_visited: null,
        },
      ],
    });
    harness.detectChanges();

    expect(TestBed.inject(Location).path()).toBe(`${stateUrl}/attractions`);
    expect(component.level()).toBe('attractions');
    expect(root.querySelector('h1')?.textContent).toBe(
      'Example State, Example Country — Attractions'
    );
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 2');
    expect(
      Array.from(
        root.querySelectorAll('app-entity-list .card-content h3'),
        (card) => card.textContent
      )
    ).toEqual([first.name, second.name]);
    expect(component.countryMapMarkers().map((marker) => marker.title)).toEqual([
      first.name,
      second.name,
    ]);

    const unescoFilter = requireValue(
      Array.from(root.querySelectorAll<HTMLButtonElement>('.legend-filter')).find(
        (button) => button.textContent?.trim() === 'UNESCO'
      ),
      'matching element'
    );
    unescoFilter.click();
    harness.detectChanges();
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(1);
    expect(component.countryMapMarkers().map((marker) => marker.title)).toEqual([first.name]);
    requireValue(
      root.querySelector<HTMLButtonElement>('.clear-attraction-filter'),
      '.clear-attraction-filter'
    ).click();
    harness.detectChanges();
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 2');

    requireValue(
      root.querySelector<HTMLElement>('app-entity-list .explore-card'),
      'app-entity-list .explore-card'
    ).click();
    http.expectOne('/api/attractions/1?username=traveler').flush(stateAttractions[0]);
    http
      .expectOne((request) => request.url === '/api/photos/attractions/1')
      .flush({
        photos: [],
        total: 0,
        page: 1,
        limit: 15,
      });
    harness.detectChanges();
    expect(TestBed.inject(Location).path()).toBe(`${stateUrl}/attractions/first-place`);

    const attractionBreadcrumb = Array.from(
      root.querySelectorAll<HTMLButtonElement>('.breadcrumb-link')
    ).find((button) => button.textContent?.trim() === 'Attractions');
    requireValue(attractionBreadcrumb, 'attractionBreadcrumb').click();
    harness.detectChanges();
    expect(TestBed.inject(Location).path()).toBe(`${stateUrl}/attractions`);
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 2');

    const viewCities = requireValue(
      root.querySelector<HTMLButtonElement>('.cities-btn'),
      '.cities-btn'
    );
    expect(viewCities.textContent?.trim()).toBe('View Cities');
    expect(viewCities.nextElementSibling?.classList.contains('photos-map-btn')).toBe(true);
    expect(root.querySelector('.attractions-btn')).toBeNull();
    viewCities.click();
    const citiesRequest = http.expectOne((request) => request.url === '/api/cities');
    expect(citiesRequest.request.params.get('state_id')).toBe(String(state.id));
    expect(citiesRequest.request.params.get('country_id')).toBe('1');
    expect(citiesRequest.request.params.get('all')).toBe('true');
    citiesRequest.flush({
      cities: [
        { ...first, id: 10, name: 'Visited State City', state_id: state.id },
        { ...second, id: 11, name: 'Unvisited State City', state_id: state.id, last_visited: null },
      ],
    });
    harness.detectChanges();
    expect(TestBed.inject(Location).path()).toBe(stateUrl);
    expect(component.selectedState()?.id).toBe(state.id);
    expect(component.level()).toBe('cities');
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
    expect(
      Array.from(root.querySelectorAll('app-entity-list .card-content h3'), (card) =>
        card.textContent?.trim()
      )
    ).toEqual(['Visited State City']);
    expect(component.countryMapMarkers().map((marker) => marker.title)).toEqual([
      'Visited State City',
    ]);
    expect(root.querySelector('.cities-btn')).toBeNull();
    expect(root.querySelector('.attractions-btn')?.textContent?.trim()).toBe('View Attractions');
  });

  it('shows no attractions and Total: 0 when switching to a state with an empty attraction response', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const emptyState = {
      id: 8,
      name: 'Empty State',
      abbr: 'NS',
      country_id: 1,
      last_visited: '2024-06-01',
    };
    const component = await harness.navigateByUrl('/traveler/explore/EX/ES', ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http
      .expectOne((request) => request.url === '/api/states')
      .flush({ states: [state, emptyState] });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    http.expectOne((request) => request.url === '/api/cities').flush({ cities: [first] });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    requireValue(
      root.querySelector<HTMLButtonElement>('.attractions-btn'),
      '.attractions-btn'
    ).click();
    http
      .expectOne((request) => request.url === '/api/attractions')
      .flush({
        attractions: [{ ...first, states: [state] }],
      });
    harness.detectChanges();
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
    expect(component.countryMapMarkers()).toHaveLength(1);

    requireValue(root.querySelector<HTMLButtonElement>('.back-btn'), '.back-btn').click();
    http.expectOne((request) => request.url === '/api/cities').flush({ cities: [first] });
    harness.detectChanges();
    requireValue(root.querySelector<HTMLButtonElement>('.back-btn'), '.back-btn').click();
    harness.detectChanges();
    const emptyStateCard = requireValue(
      Array.from(root.querySelectorAll<HTMLElement>('app-entity-list .explore-card')).find((card) =>
        card.textContent?.includes(emptyState.name)
      ),
      'matching element'
    );
    emptyStateCard.click();
    const citiesRequest = http.expectOne((request) => request.url === '/api/cities');
    expect(citiesRequest.request.params.get('state_id')).toBe(String(emptyState.id));
    citiesRequest.flush({ cities: [] });
    harness.detectChanges();

    requireValue(
      root.querySelector<HTMLButtonElement>('.attractions-btn'),
      '.attractions-btn'
    ).click();
    const attractionsRequest = http.expectOne((request) => request.url === '/api/attractions');
    expect(attractionsRequest.request.params.get('country_id')).toBe('1');
    expect(attractionsRequest.request.params.get('state_id')).toBe(String(emptyState.id));
    attractionsRequest.flush({ attractions: [] });
    harness.detectChanges();

    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX/NS/attractions');
    expect(component.selectedState()?.id).toBe(emptyState.id);
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
    expect(component.countryMapMarkers()).toHaveLength(0);
    expect(root.querySelector('app-entity-list .empty-state')?.textContent?.trim()).toBe(
      'No visited attractions found for this state, province or territory.'
    );

    requireValue(root.querySelector<HTMLButtonElement>('.cities-btn'), '.cities-btn').click();
    const emptyCitiesRequest = http.expectOne((request) => request.url === '/api/cities');
    expect(emptyCitiesRequest.request.params.get('state_id')).toBe(String(emptyState.id));
    emptyCitiesRequest.flush({ cities: [] });
    harness.detectChanges();
    expect(component.level()).toBe('cities');
    expect(component.selectedState()?.id).toBe(emptyState.id);
    expect(TestBed.inject(Location).path()).toBe('/traveler/explore/EX/NS');
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
    expect(component.countryMapMarkers()).toHaveLength(0);
  });

  it.each([
    state,
    { id: 8, name: 'Second State', abbr: 'SS', country_id: 1, last_visited: '2024-06-01' },
  ])(
    'View Cities restores cities for $name from a directly opened state attractions page',
    async (selectedState) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const stateUrl = `/traveler/explore/EX/${selectedState.abbr}`;
      const component = await harness.navigateByUrl(`${stateUrl}/attractions`, ExploreComponent);

      http.expectOne('/api/countries/visited/traveler').flush([country]);
      http.expectOne((request) => request.url === '/api/states').flush({ states: [selectedState] });
      http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
      http.expectOne((request) => request.url === '/api/attractions').flush({ attractions: [] });
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
      requireValue(root.querySelector<HTMLButtonElement>('.cities-btn'), '.cities-btn').click();
      const request = http.expectOne((req) => req.url === '/api/cities');
      expect(request.request.params.get('country_id')).toBe(String(selectedState.country_id));
      expect(request.request.params.get('state_id')).toBe(String(selectedState.id));
      expect(request.request.params.get('all')).toBe('true');
      const cityName = `City in ${selectedState.name}`;
      request.flush({
        cities: [
          { ...first, name: cityName, state_id: selectedState.id },
          { ...second, name: 'Not Visited', state_id: selectedState.id, last_visited: null },
        ],
      });
      harness.detectChanges();

      expect(TestBed.inject(Location).path()).toBe(stateUrl);
      expect(component.selectedState()?.id).toBe(selectedState.id);
      expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
      expect(
        Array.from(root.querySelectorAll('app-entity-list .card-content h3'), (card) =>
          card.textContent?.trim()
        )
      ).toEqual([cityName]);
      expect(component.countryMapMarkers().map((marker) => marker.title)).toEqual([cityName]);
    }
  );

  it.each([
    {
      scope: 'state',
      stateScoped: true,
      photos: [{ url: '/state-photo.jpg', caption: 'State photo' }],
    },
    { scope: 'empty state', stateScoped: true, photos: [] },
    {
      scope: 'country',
      stateScoped: false,
      photos: [{ url: '/country-photo.jpg', caption: 'Country photo' }],
    },
  ])(
    'loads only the $scope photos from View Photos on the attractions page',
    async ({ stateScoped, photos }) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const statePath = stateScoped ? '/ES' : '';
      const component = await harness.navigateByUrl(
        `/traveler/explore/EX${statePath}/attractions`,
        ExploreComponent
      );

      http.expectOne('/api/countries/visited/traveler').flush([country]);
      http
        .expectOne((request) => request.url === '/api/states')
        .flush({ states: stateScoped ? [state] : [] });
      if (stateScoped) {
        http
          .expectOne('/data/us-states.geojson')
          .flush({ type: 'FeatureCollection', features: [] });
      }
      http
        .expectOne((request) => request.url === '/api/attractions')
        .flush({
          attractions: [{ ...first, ...(stateScoped ? { states: [state] } : {}) }],
        });
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
      const viewPhotos = root.querySelectorAll<HTMLButtonElement>('.view-photos-btn');
      expect(viewPhotos).toHaveLength(1);
      viewPhotos[0].click();

      const expectedUrl = stateScoped
        ? `/api/photos/states/${state.id}`
        : '/api/photos/countries/1';
      const photoRequest = http.expectOne((request) => request.url === expectedUrl);
      expect(photoRequest.request.params.get('page')).toBe('1');
      expect(photoRequest.request.params.get('limit')).toBe('100');
      http.expectNone(
        (request) =>
          request.url ===
          (stateScoped ? '/api/photos/countries/1' : `/api/photos/states/${state.id}`)
      );
      photoRequest.flush({ photos, total: photos.length, page: 1, limit: 100 });
      harness.detectChanges();

      expect(component.lightboxPhotos()).toEqual(photos);
      expect(component.lightboxOpen()).toBe(photos.length > 0);
    }
  );

  it('restores a state attractions URL and shows zero if no visited attractions belong to the state', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const url = '/traveler/explore/EX/ES/attractions';
    const component = await harness.navigateByUrl(url, ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http.expectOne((request) => request.url === '/api/states').flush({ states: [state] });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    const request = http.expectOne((req) => req.url === '/api/attractions');
    expect(request.request.params.get('state_id')).toBe(String(state.id));
    request.flush({
      attractions: [
        { ...first, states: [] },
        { ...second, states: [state], last_visited: null },
      ],
    });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    expect(component.selectedState()?.id).toBe(state.id);
    expect(component.level()).toBe('attractions');
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 0');
    expect(root.querySelectorAll('app-entity-list .explore-card')).toHaveLength(0);
    expect(component.countryMapMarkers()).toHaveLength(0);
    expect(root.querySelector('app-entity-list .empty-state')?.textContent?.trim()).toBe(
      'No visited attractions found for this state, province or territory.'
    );
  });

  it('opens a place whose URL has an encoded name and a query string', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const url = '/traveler/explore/New%20Zealand/North%20Island?utm=mail';
    const component = await harness.navigateByUrl(url, ExploreComponent);
    const island = { ...state, name: 'North Island', abbr: undefined };
    http
      .expectOne('/api/countries/visited/traveler')
      .flush([{ ...country, name: 'New Zealand', abbreviation: '' }]);
    http.expectOne((request) => request.url === '/api/states').flush({ states: [island] });
    http.match('/data/us-states.geojson').forEach((r) => r.flush({ features: [] }));
    http.expectOne((request) => request.url === '/api/cities').flush({ cities: [] });
    expect(component.selectedCountry()?.name).toBe('New Zealand');
    expect(component.selectedState()?.name).toBe('North Island');
  });

  it('restores a state attraction detail URL with the state scope intact', async () => {
    const http = TestBed.inject(HttpTestingController);
    const harness = await RouterTestingHarness.create();
    const listUrl = '/traveler/explore/EX/ES/attractions';
    const component = await harness.navigateByUrl(`${listUrl}/first-place`, ExploreComponent);
    http.expectOne('/api/countries/visited/traveler').flush([country]);
    http.expectOne((request) => request.url === '/api/states').flush({ states: [state] });
    http.expectOne('/data/us-states.geojson').flush({ type: 'FeatureCollection', features: [] });
    const request = http.expectOne((req) => req.url === '/api/attractions');
    expect(request.request.params.get('state_id')).toBe(String(state.id));
    request.flush({ attractions: [{ ...first, states: [state] }] });
    http.expectOne('/api/attractions/1?username=traveler').flush({ ...first, states: [state] });
    http
      .expectOne((req) => req.url === '/api/photos/attractions/1')
      .flush({
        photos: [],
        total: 0,
        page: 1,
        limit: 15,
      });
    harness.detectChanges();

    const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
    expect(component.selectedState()?.id).toBe(state.id);
    expect(root.querySelector('app-entity-detail h2')?.textContent).toBe(first.name);
    requireValue(root.querySelector<HTMLButtonElement>('.back-btn'), '.back-btn').click();
    harness.detectChanges();
    expect(TestBed.inject(Location).path()).toBe(listUrl);
    expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 1');
  });

  it.each([
    { entity: 'attractions', url: '/traveler/explore/EX/attractions', state: null },
    { entity: 'cities', url: '/traveler/explore/EX', state: null },
    { entity: 'cities', url: '/traveler/explore/EX/ES', state },
  ])(
    'loads $url and supports pin and card navigation back to the list',
    async ({ entity, url, state }) => {
      const http = TestBed.inject(HttpTestingController);
      const harness = await RouterTestingHarness.create();
      const component = await harness.navigateByUrl(url, ExploreComponent);

      http.expectOne('/api/countries/visited/traveler').flush([country]);
      http
        .expectOne(
          (request) => request.url === '/api/states' && request.params.get('country_id') === '1'
        )
        .flush({ states: state ? [state] : [] });
      if (state) {
        http
          .expectOne('/data/us-states.geojson')
          .flush({ type: 'FeatureCollection', features: [] });
      }
      const listRequest = http.expectOne((request) => request.url === `/api/${entity}`);
      expect(listRequest.request.params.get('username')).toBe('traveler');
      expect(listRequest.request.params.get('country_id')).toBe('1');
      expect(listRequest.request.params.get('all')).toBe('true');
      if (entity === 'attractions') expect(listRequest.request.params.has('state_id')).toBe(false);
      if (state) {
        expect(listRequest.request.params.get('state_id')).toBe(String(state.id));
      }
      listRequest.flush({
        [entity]: [
          first,
          second,
          { id: 3, name: 'Unvisited Place', lat: 60, lng: 5 },
          { id: 4, name: 'No Visit Date', lat: 61, lng: 6, last_visited: null },
        ],
      });
      harness.detectChanges();

      const root = requireValue(harness.routeNativeElement, 'harness.routeNativeElement');
      const listMap = () =>
        requireValue(harness.routeDebugElement, 'harness.routeDebugElement').query(
          By.directive(MapComponent)
        ).componentInstance as MapComponent;
      expect(component.level()).toBe(entity);
      expect(!!root.querySelector('.cities-btn')).toBe(entity === 'attractions');
      const total = root.querySelector('.entity-total');
      expect(total?.textContent?.trim().replace(/\s+/g, ' ')).toBe('Total: 2');
      expect(root.querySelector('.explore-header')?.lastElementChild).toBe(total);
      const cardNames = Array.from(
        root.querySelectorAll('app-entity-list .card-content h3'),
        (card) => card.textContent?.trim()
      );
      expect(cardNames).toEqual([first.name, second.name]);
      expect(listMap().markers.map((marker) => marker.title)).toEqual([first.name, second.name]);

      const markers: Marker[] = [];
      listMap()
        .getMap()
        ?.eachLayer((layer) => {
          if (layer instanceof Marker) markers.push(layer);
        });
      const selectedPin = markers.find((marker) => marker.getLatLng().lat === second.lat);
      expect(selectedPin).toBeDefined();
      requireValue(selectedPin, 'selectedPin').fire('click');

      function respondToDetailRequest(place: typeof first): void {
        http.expectOne(`/api/${entity}/${place.id}?username=traveler`).flush(place);
        if (entity === 'cities') {
          http
            .expectOne(
              `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(place.name)}`
            )
            .flush({});
        }
        http
          .expectOne((request) => request.url === `/api/photos/${entity}/${place.id}`)
          .flush({
            photos: [],
            total: 0,
            page: 1,
            limit: 15,
          });
        harness.detectChanges();
      }

      respondToDetailRequest(second);
      expect(root.querySelector('app-entity-detail h2')?.textContent).toBe(second.name);
      expect(root.querySelector('.entity-total')).toBeNull();
      expect(TestBed.inject(Location).path()).toBe(`${url}/second-place`);

      requireValue(root.querySelector<HTMLButtonElement>('.back-btn'), '.back-btn').click();
      harness.detectChanges();
      expect(TestBed.inject(Location).path()).toBe(url);
      expect(root.querySelector('.entity-total')?.textContent?.trim()).toBe('Total: 2');
      expect(listMap().markers.map((marker) => marker.title)).toEqual([first.name, second.name]);

      const tile = requireValue(
        root.querySelector<HTMLElement>('app-entity-list .explore-card'),
        'app-entity-list .explore-card'
      );
      tile.click();
      respondToDetailRequest(first);
      expect(root.querySelector('app-entity-detail h2')?.textContent).toBe(first.name);
      expect(TestBed.inject(Location).path()).toBe(`${url}/first-place`);
    }
  );

  describe('photo page in the URL', () => {
    const paris = '/traveler/explore/FR/paris';

    function openCity(url: string, total: number) {
      const fixture = TestBed.createComponent(ExploreComponent);
      const component = fixture.componentInstance;
      const location = TestBed.inject(Location);
      const getCityPhotos = vi
        .spyOn(TestBed.inject(PhotoService), 'getCityPhotos')
        .mockImplementation((_id, page = 1, limit = 15) => of({ photos: [], total, page, limit }));
      location.replaceState(url);
      component.level.set('city');
      const city = { id: 2, name: 'Paris', lat: 48, lng: 2 };
      vi.spyOn(TestBed.inject(ExploreService), 'getCityById').mockReturnValue(of(city));
      vi.spyOn(TestBed.inject(ExploreService), 'getWikipediaContent').mockReturnValue(of(null));
      component['loadCityDetail$'](city).subscribe();
      TestBed.tick();
      return { component, location, getCityPhotos };
    }

    it('adds page=1 when it is missing and follows the page buttons', () => {
      const { component, location } = openCity(paris, 40);
      expect(location.path()).toBe(`${paris}?page=1`);
      component.detailService.fetchPhotosPage(2);
      TestBed.tick();
      expect(location.path()).toBe(`${paris}?page=2`);
    });

    it('opens the page in the URL', () => {
      const { component, location } = openCity(`${paris}?page=3`, 40);
      expect(component.detailService.photosPage()).toBe(3);
      expect(location.path()).toBe(`${paris}?page=3`);
    });

    it('shows the last page when the page is past the end', () => {
      const { location, getCityPhotos } = openCity(`${paris}?page=99`, 40);
      expect(getCityPhotos.mock.calls.map(([, page]) => page)).toEqual([99, 3]);
      expect(location.path()).toBe(`${paris}?page=3`);
    });

    it('leaves the URL alone when all photos fit on one page', () => {
      expect(openCity(paris, 15).location.path()).toBe(paris);
    });
  });
});
