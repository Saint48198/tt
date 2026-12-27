import { Route } from '@angular/router';
import { authGuard } from '@shared/services';

export const appRoutes: Route[] = [
  {
    path: 'login',
    title: 'Sign In',
    loadComponent: () => import('./pages/login/login.component').then((m) => m.LoginComponent),
  },
  {
    path: '',
    title: '',
    pathMatch: 'full',
    loadComponent: () => import('./pages/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: 'about',
    title: 'About',
    loadComponent: () => import('./pages/about/about.component').then((m) => m.AboutComponent),
  },
  {
    path: 'contact',
    title: 'Contact',
    loadComponent: () =>
      import('./pages/contact/contact.component').then((m) => m.ContactComponent),
  },
  {
    // ExploreComponent sets its own title because it changes levels outside the router.
    path: ':username/explore',
    children: [
      {
        path: '',
        pathMatch: 'full',
        loadComponent: () =>
          import('./pages/explore/explore.component').then((m) => m.ExploreComponent),
      },
      {
        path: 'photo-map',
        title: 'Photos on Map',
        loadComponent: () =>
          import('./pages/photo-map/photo-map.component').then((m) => m.PhotoMapComponent),
      },
      {
        path: '**',
        loadComponent: () =>
          import('./pages/explore/explore.component').then((m) => m.ExploreComponent),
      },
    ],
  },
  {
    path: ':username/trips',
    title: 'My Trips',
    pathMatch: 'full',
    loadComponent: () => import('./pages/trips/trips.component').then((m) => m.TripsComponent),
  },
  {
    path: ':username/trips/:id',
    title: 'Trip Details',
    loadComponent: () =>
      import('./pages/trip-detail/trip-detail.component').then((m) => m.TripDetailComponent),
  },
  {
    path: ':username/wish-list',
    title: 'Wish List',
    loadComponent: () =>
      import('./pages/wish-list/wish-list.component').then((m) => m.WishListComponent),
  },
  {
    path: ':username/wish-list/add',
    title: 'Add to Wish List',
    loadComponent: () =>
      import('./pages/wish-list/wish-list.component').then((m) => m.WishListComponent),
    data: { mode: 'add' },
  },
  {
    path: ':username/wish-list/:id/edit',
    title: 'Edit Wish List Item',
    loadComponent: () =>
      import('./pages/wish-list/wish-list.component').then((m) => m.WishListComponent),
    data: { mode: 'edit' },
  },
  {
    path: 'profile',
    title: 'Profile',
    canActivate: [authGuard],
    loadComponent: () =>
      import('./pages/profile/profile.component').then((m) => m.ProfileComponent),
  },
  {
    path: ':username',
    title: 'Travel Map',
    pathMatch: 'full',
    loadComponent: () => import('./pages/home/home.component').then((m) => m.HomeComponent),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
