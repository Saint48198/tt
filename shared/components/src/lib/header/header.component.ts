import { ChangeDetectionStrategy, Component, Input, inject, signal } from '@angular/core';
import { AsyncPipe, UpperCasePipe } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { AuthService } from '@shared/services';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'lib-header',
  imports: [AsyncPipe, UpperCasePipe, RouterModule],
  templateUrl: './header.component.html',
  styleUrl: './header.component.scss',
})
export class HeaderComponent {
  @Input() title = 'Travel Tracker';
  @Input() showNav = true;
  @Input() navLinks: { label: string; path: string }[] = [
    { label: 'Home', path: '/' },
    { label: 'Explore', path: '/explore' },
    { label: 'My Trips', path: '/trips' },
  ];
  @Input() adminUrl = '';
  @Input() mainAppUrl = '';

  private authService = inject(AuthService);
  private router = inject(Router);

  currentUser$ = this.authService.currentUser$;
  showUserMenu = signal(false);
  protected readonly trailingSlash = /\/$/;

  toggleUserMenu(): void {
    this.showUserMenu.update((value) => !value);
  }

  closeUserMenu(): void {
    this.showUserMenu.set(false);
  }

  readonly signingOut = this.authService.signingOut;
  readonly logoutError = this.authService.logoutError;

  logout(): void {
    this.authService.logout().subscribe((signedOut) => {
      if (!signedOut) return;
      this.closeUserMenu();
      this.router.navigate(['/login'], { replaceUrl: true });
    });
  }
}
