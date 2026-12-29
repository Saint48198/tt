import { provideHttpClient } from '@angular/common/http';
import { DebugElement, getDebugNode } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { MatButtonHarness } from '@angular/material/button/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MatDialogHarness } from '@angular/material/dialog/testing';
import { MatInputHarness } from '@angular/material/input/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { MapComponent } from '@shared/components';
import { latLng } from 'leaflet';
import { of } from 'rxjs';
import { LocationDetailsDialogComponent } from '../components/location-details-dialog/location-details-dialog.component';
import { AttractionsService } from '../services/attractions.service';
import { CountriesService } from '../services/countries.service';
import { StatesService } from '../services/states.service';
import { WorldRegionsService } from '../services/world-regions.service';
import { AttractionEditComponent } from './attraction-edit/attraction-edit.component';
import { CountryEditComponent } from './country-edit/country-edit.component';

const pages = [
  { title: 'Add Country', component: CountryEditComponent },
  { title: 'Edit city details', component: LocationDetailsDialogComponent },
  { title: 'Edit Attraction', component: AttractionEditComponent, id: '5' },
];

type AddPage = CountryEditComponent | LocationDetailsDialogComponent | AttractionEditComponent;

function clickMap(lat: number, lng: number): void {
  const mapElement = document.querySelector('mat-dialog-container lib-map');
  if (!mapElement) throw new Error('Expected the coordinate picker map');
  const debugElement = getDebugNode(mapElement) as DebugElement;
  const map = debugElement.injector.get(MapComponent).getMap();
  if (!map) throw new Error('Expected an initialized Leaflet map');
  map.fire('click', { latlng: latLng(lat, lng) });
}

for (const { title, component, id } of pages) {
  describe(`${title} map picker`, () => {
    beforeEach(() => {
      TestBed.configureTestingModule({
        imports: [component],
        providers: [
          provideRouter([]),
          provideHttpClient(),
          provideNoopAnimations(),
          { provide: CountriesService, useValue: { getAllCountries: () => of({ countries: [] }) } },
          { provide: StatesService, useValue: { getAllStates: () => of({ states: [] }) } },
          {
            provide: AttractionsService,
            useValue: {
              getAttractionTypes: () => of({ types: [] }),
              getAttraction: () => of({ id: 5, name: 'Park', aliases: [] }),
            },
          },
          {
            provide: ActivatedRoute,
            useValue: { snapshot: { paramMap: convertToParamMap(id ? { id } : {}) } },
          },
          // Only the city details dialog uses these.
          { provide: MatDialogRef, useValue: {} },
          {
            provide: MAT_DIALOG_DATA,
            useValue: {
              type: 'city',
              name: '',
              details: { country_id: null, state_id: null, lat: null, lng: null },
              countries: [],
              states: [],
            },
          },
          { provide: WorldRegionsService, useValue: { getRegions: () => of([]) } },
        ],
      });
    });

    async function openPicker() {
      const fixture = TestBed.createComponent<AddPage>(component);
      const page = TestbedHarnessEnvironment.loader(fixture);
      const overlay = TestbedHarnessEnvironment.documentRootLoader(fixture);
      const latitude = await page.getHarness(
        MatInputHarness.with({ selector: '[formControlName="lat"]' })
      );
      const longitude = await page.getHarness(
        MatInputHarness.with({ selector: '[formControlName="lng"]' })
      );
      const host = fixture.nativeElement as HTMLElement;
      expect(host.querySelector('h1, h2')?.textContent?.trim()).toBe(title);
      const link = host.querySelector<HTMLButtonElement>('app-coordinate-picker-link button');
      if (!link) throw new Error('Expected the coordinate picker button');
      expect(link.textContent).toContain('Pick on map');
      const open = async () => {
        link.click();
        return overlay.getHarness(MatDialogHarness);
      };
      return { fixture, overlay, latitude, longitude, open };
    }

    it('fills both coordinate fields only after confirming a map selection', async () => {
      const { fixture, overlay, latitude, longitude, open } = await openPicker();
      const dialog = await open();
      expect(await dialog.getTitleText()).toBe('Select coordinates');
      const confirm = await dialog.getHarness(MatButtonHarness.with({ text: 'Use coordinates' }));
      expect(await confirm.isDisabled()).toBe(true);

      clickMap(42.3314, -83.0458);
      expect(await confirm.isDisabled()).toBe(false);
      expect(await latitude.getValue()).toBe('');
      expect(await longitude.getValue()).toBe('');
      await confirm.click();

      expect(await overlay.hasHarness(MatDialogHarness)).toBe(false);
      expect(Number(await latitude.getValue())).toBeCloseTo(42.3314, 6);
      expect(Number(await longitude.getValue())).toBeCloseTo(-83.0458, 6);
      expect(fixture.componentInstance.form.dirty).toBe(true);
    });

    it('starts with the current coordinates and preserves them on cancel', async () => {
      const { fixture, overlay, latitude, longitude, open } = await openPicker();
      await latitude.setValue('12.5');
      await longitude.setValue('-45.25');
      fixture.componentInstance.form.markAsPristine();

      const dialog = await open();
      expect(await dialog.getContentText()).toContain('Latitude 12.5, Longitude -45.25');
      clickMap(20, 30);
      const cancel = await dialog.getHarness(MatButtonHarness.with({ text: 'Cancel' }));
      await cancel.click();

      expect(await overlay.hasHarness(MatDialogHarness)).toBe(false);
      expect(await latitude.getValue()).toBe('12.5');
      expect(await longitude.getValue()).toBe('-45.25');
      expect(fixture.componentInstance.form.dirty).toBe(false);
    });
  });
}
