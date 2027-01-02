import { inject } from '@angular/core';
import { Route } from '@angular/router';
import { AuthService, adminGuard, authGuard } from '@shared/services';
import { unsavedChangesGuard } from './guards/unsaved-changes.guard';

/** Pages for admins only. Other signed-in users go to their photos instead. */
const adminOnly = { canActivate: [adminGuard], data: { unauthorizedRoute: '/photos' } };

export const appRoutes: Route[] = [
  {
    path: 'login',
    title: 'Sign In',
    loadComponent: () => import('./pages/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: '',
    title: 'Dashboard',
    loadComponent: () =>
      import('./pages/dashboard/dashboard.component').then((m) => m.DashboardComponent),
    ...adminOnly,
  },
  {
    path: 'users',
    title: 'Users',
    loadComponent: () =>
      import('./pages/users-list/users-list.component').then((m) => m.UsersListComponent),
    ...adminOnly,
  },
  {
    path: 'users/new',
    title: 'Add User',
    loadComponent: () =>
      import('./pages/user-edit/user-edit.component').then((m) => m.UserEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'users/:id',
    title: 'Edit User',
    loadComponent: () =>
      import('./pages/user-edit/user-edit.component').then((m) => m.UserEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'countries',
    title: 'Countries',
    loadComponent: () =>
      import('./pages/countries-list/countries-list.component').then(
        (m) => m.CountriesListComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'countries/new',
    title: 'Add Country',
    loadComponent: () =>
      import('./pages/country-edit/country-edit.component').then((m) => m.CountryEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'countries/:id',
    title: 'Edit Country',
    loadComponent: () =>
      import('./pages/country-edit/country-edit.component').then((m) => m.CountryEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'states',
    title: 'States',
    loadComponent: () =>
      import('./pages/states-list/states-list.component').then((m) => m.StatesListComponent),
    canActivate: [authGuard],
  },
  {
    path: 'states/new',
    title: 'Add State',
    loadComponent: () =>
      import('./pages/state-edit/state-edit.component').then((m) => m.StateEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'states/:id',
    title: 'Edit State',
    loadComponent: () =>
      import('./pages/state-edit/state-edit.component').then((m) => m.StateEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'cities',
    title: 'Cities',
    loadComponent: () =>
      import('./pages/cities-list/cities-list.component').then((m) => m.CitiesListComponent),
    canActivate: [authGuard],
  },
  {
    path: 'cities/new',
    title: () => (inject(AuthService).hasRole('admin') ? 'Add City' : 'Add Visited City'),
    loadComponent: () =>
      import('./pages/city-edit/city-edit.component').then((m) => m.CityEditComponent),
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'cities/:id',
    title: 'Edit City',
    loadComponent: () =>
      import('./pages/city-edit/city-edit.component').then((m) => m.CityEditComponent),
    ...adminOnly,
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'attraction-types',
    title: 'Attraction Types',
    loadComponent: () =>
      import('./pages/attraction-types/attraction-types.component').then(
        (m) => m.AttractionTypesComponent
      ),
    ...adminOnly,
  },
  {
    path: 'attractions',
    title: 'Attractions',
    loadComponent: () =>
      import('./pages/attractions-list/attractions-list.component').then(
        (m) => m.AttractionsListComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'attractions/new',
    title: () =>
      inject(AuthService).hasRole('admin') ? 'Add Attraction' : 'Add Visited Attraction',
    loadComponent: () =>
      import('./pages/attraction-edit/attraction-edit.component').then(
        (m) => m.AttractionEditComponent
      ),
    canActivate: [authGuard],
  },
  {
    path: 'attractions/:id',
    title: 'Edit Attraction',
    loadComponent: () =>
      import('./pages/attraction-edit/attraction-edit.component').then(
        (m) => m.AttractionEditComponent
      ),
    ...adminOnly,
  },
  {
    path: 'photos',
    title: 'Photos',
    loadComponent: () =>
      import('./pages/photos-list/photos-list.component').then((m) => m.PhotosListComponent),
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'analytics',
    title: 'Analytics',
    loadComponent: () =>
      import('./pages/analytics/analytics.component').then((m) => m.AnalyticsComponent),
    ...adminOnly,
  },
  {
    path: 'trips',
    title: 'Trips',
    loadComponent: () =>
      import('./pages/trips-list/trips-list.component').then((m) => m.TripsListComponent),
    canActivate: [authGuard],
  },
  {
    path: 'trips/new',
    title: 'Create Trip',
    loadComponent: () =>
      import('./pages/trip-create/trip-create.component').then((m) => m.TripCreateComponent),
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'trips/:id',
    title: 'Edit Trip',
    loadComponent: () =>
      import('./pages/trip-edit/trip-edit.component').then((m) => m.TripEditComponent),
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
