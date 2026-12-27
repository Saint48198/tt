import { provideHttpClient } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { providePageTitles } from '@shared/services';
import { appRoutes } from './app.routes';

describe('Page titles', () => {
  it('gives every page a route title', () => {
    const untitled = appRoutes.filter((route) => !route.title && route.redirectTo === undefined);
    expect(untitled).toEqual([]);
  });

  it('adds the admin app name to the page name', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes),
        providePageTitles('Travel Tracker Admin'),
        provideHttpClient(),
      ],
    });
    await RouterTestingHarness.create('/login');
    expect(TestBed.inject(Title).getTitle()).toBe('Sign In | Travel Tracker Admin');
  });
});
