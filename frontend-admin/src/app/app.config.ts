import { ApplicationConfig } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { providePageTitles, provideSessionWatch, sessionExpiryInterceptor } from '@shared/services';
import { appRoutes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideRouter(appRoutes),
    providePageTitles('Travel Tracker Admin'),
    provideHttpClient(withInterceptors([sessionExpiryInterceptor])),
    provideSessionWatch(),
  ],
};
