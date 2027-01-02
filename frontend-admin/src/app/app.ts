import { ChangeDetectionStrategy, Component, inject, isDevMode } from '@angular/core';
import { NavigationEnd, RouterModule, Router } from '@angular/router';
import { AsyncPipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { filter, map } from 'rxjs';
import { HeaderComponent, FooterComponent } from '@shared/components';
import { AuthService } from '@shared/services';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterModule, AsyncPipe, HeaderComponent, FooterComponent],
  selector: 'app-root',
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App {
  protected title = 'Travel Tracker Admin';
  protected mainAppUrl = isDevMode() ? 'http://localhost:4200' : '/';
  private authService = inject(AuthService);
  private router = inject(Router);
  private dialog = inject(MatDialog);

  constructor() {
    // Dialogs outlive the page that opened them, so close them when a session ends.
    this.router.events
      .pipe(
        filter((event) => event instanceof NavigationEnd),
        filter((event) => event.urlAfterRedirects.split('?')[0] === '/login'),
        takeUntilDestroyed()
      )
      .subscribe(() => this.dialog.closeAll());
  }

  currentUser$ = this.authService.currentUser$;

  private readonly navLinks = [
    { label: 'Dashboard', path: '/', adminOnly: true },
    { label: 'Countries', path: '/countries', adminOnly: false },
    { label: 'States', path: '/states', adminOnly: false },
    { label: 'Cities', path: '/cities', adminOnly: false },
    { label: 'Attractions', path: '/attractions', adminOnly: false },
    { label: 'Trips', path: '/trips', adminOnly: false },
    { label: 'Photos', path: '/photos', adminOnly: false },
  ];

  /** Links to the pages that the signed-in user may open */
  navLinks$ = this.currentUser$.pipe(
    map((user) => this.navLinks.filter((link) => !link.adminOnly || user?.roles?.includes('admin')))
  );
}
