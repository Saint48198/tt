import { Route } from '@angular/router';
import { adminGuard } from '@shared/services';
import { unsavedChangesGuard } from './guards/unsaved-changes.guard';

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
    canActivate: [adminGuard],
  },
  {
    path: 'users',
    title: 'Users',
    loadComponent: () =>
      import('./pages/users-list/users-list.component').then((m) => m.UsersListComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'users/new',
    title: 'Add User',
    loadComponent: () =>
      import('./pages/user-edit/user-edit.component').then((m) => m.UserEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'users/:id',
    title: 'Edit User',
    loadComponent: () =>
      import('./pages/user-edit/user-edit.component').then((m) => m.UserEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'countries',
    title: 'Countries',
    loadComponent: () =>
      import('./pages/countries-list/countries-list.component').then(
        (m) => m.CountriesListComponent
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'countries/new',
    title: 'Add Country',
    loadComponent: () =>
      import('./pages/country-edit/country-edit.component').then((m) => m.CountryEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'countries/:id',
    title: 'Edit Country',
    loadComponent: () =>
      import('./pages/country-edit/country-edit.component').then((m) => m.CountryEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'states',
    title: 'States',
    loadComponent: () =>
      import('./pages/states-list/states-list.component').then((m) => m.StatesListComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'states/new',
    title: 'Add State',
    loadComponent: () =>
      import('./pages/state-edit/state-edit.component').then((m) => m.StateEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'states/:id',
    title: 'Edit State',
    loadComponent: () =>
      import('./pages/state-edit/state-edit.component').then((m) => m.StateEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'cities',
    title: 'Cities',
    loadComponent: () =>
      import('./pages/cities-list/cities-list.component').then((m) => m.CitiesListComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'cities/new',
    title: 'Add City',
    loadComponent: () =>
      import('./pages/city-edit/city-edit.component').then((m) => m.CityEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'cities/:id',
    title: 'Edit City',
    loadComponent: () =>
      import('./pages/city-edit/city-edit.component').then((m) => m.CityEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'attraction-types',
    title: 'Attraction Types',
    loadComponent: () =>
      import('./pages/attraction-types/attraction-types.component').then(
        (m) => m.AttractionTypesComponent
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'attractions',
    title: 'Attractions',
    loadComponent: () =>
      import('./pages/attractions-list/attractions-list.component').then(
        (m) => m.AttractionsListComponent
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'attractions/new',
    title: 'Add Attraction',
    loadComponent: () =>
      import('./pages/attraction-edit/attraction-edit.component').then(
        (m) => m.AttractionEditComponent
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'attractions/:id',
    title: 'Edit Attraction',
    loadComponent: () =>
      import('./pages/attraction-edit/attraction-edit.component').then(
        (m) => m.AttractionEditComponent
      ),
    canActivate: [adminGuard],
  },
  {
    path: 'photos',
    title: 'Photos',
    loadComponent: () =>
      import('./pages/photos-list/photos-list.component').then((m) => m.PhotosListComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'analytics',
    title: 'Analytics',
    loadComponent: () =>
      import('./pages/analytics/analytics.component').then((m) => m.AnalyticsComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'trips',
    title: 'Trips',
    loadComponent: () =>
      import('./pages/trips-list/trips-list.component').then((m) => m.TripsListComponent),
    canActivate: [adminGuard],
  },
  {
    path: 'trips/new',
    title: 'Create Trip',
    loadComponent: () =>
      import('./pages/trip-create/trip-create.component').then((m) => m.TripCreateComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: 'trips/:id',
    title: 'Edit Trip',
    loadComponent: () =>
      import('./pages/trip-edit/trip-edit.component').then((m) => m.TripEditComponent),
    canActivate: [adminGuard],
    canDeactivate: [unsavedChangesGuard],
  },
  {
    path: '**',
    redirectTo: '',
  },
];
