import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { DateAdapter } from '@angular/material/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { AttractionEditComponent } from '../pages/attraction-edit/attraction-edit.component';
import { CityEditComponent } from '../pages/city-edit/city-edit.component';
import { CountryEditComponent } from '../pages/country-edit/country-edit.component';
import { StateEditComponent } from '../pages/state-edit/state-edit.component';
import { MonthYearDateAdapter, provideMonthYearDates } from './month-year-date';

describe('MonthYearDateAdapter', () => {
  function parse(text: string) {
    TestBed.configureTestingModule({ providers: [provideMonthYearDates()] });
    return (TestBed.inject(DateAdapter) as MonthYearDateAdapter).parse(text);
  }

  it.each([
    '05/2024',
    '5/2024',
    '05-2024',
    '2024-05',
    '2024/5',
    '5/1/2024',
    '2024-05-31',
    ' 05/2024 ',
  ])('reads %s as May 2024', (text) => expect(parse(text)).toEqual(new Date(2024, 4, 1)));

  it.each(['5', '05/20', '05/202', '13/2024', '00/2024', '2024-13', 'May', '05/20245'])(
    'rejects %s',
    (text) => expect(parse(text)?.getTime()).toBeNaN()
  );

  it('reads an empty field as no date', () => expect(parse(' ')).toBeNull());
});

describe.each([
  ['country', CountryEditComponent],
  ['state', StateEditComponent],
  ['city', CityEditComponent],
  ['attraction', AttractionEditComponent],
])('the visited date on the %s page', (_name, page) => {
  it('takes a typed month and explains a wrong one', () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    });
    const fixture = TestBed.createComponent<
      CountryEditComponent | StateEditComponent | CityEditComponent | AttractionEditComponent
    >(page);
    fixture.detectChanges();
    TestBed.inject(HttpTestingController)
      .match(() => true)
      .forEach((request) =>
        request.flush(
          request.request.url.includes('regions') ? [] : { countries: [], states: [], types: [] }
        )
      );
    fixture.detectChanges();
    const host = fixture.nativeElement as HTMLElement;
    const input = host.querySelector<HTMLInputElement>('input[formcontrolname=last_visited]');
    const type = (text: string) => {
      if (!input) throw new Error('No date field');
      input.value = text;
      input.dispatchEvent(new Event('input'));
      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
    };
    const control = fixture.componentInstance.form.controls['last_visited'];

    type('2024-05');
    expect(control.value).toEqual(new Date(2024, 4, 1));
    expect(input?.value).toBe('05/2024');
    type('06/2023');
    expect(control.value).toEqual(new Date(2023, 5, 1));
    expect(control.valid).toBe(true);
    type('nonsense');
    expect(control.invalid).toBe(true);
    expect(host.textContent).toContain('Enter a month and year, such as 05/2024');
    type('');
    expect(control.valid).toBe(true);
    expect(control.value).toBeNull();
  });
});
