// shared/services/auth.service.ts
import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {
  BehaviorSubject,
  NEVER,
  Observable,
  catchError,
  defer,
  finalize,
  map,
  of,
  tap,
  timer,
} from 'rxjs';

export interface LoginResponse {
  message: string;
  token: string;
}

export interface UserPayload {
  id: number;
  username: string;
  email: string;
  roles: string[];
}

interface TokenPayload extends UserPayload {
  /** Expiry in seconds since 1970 */
  exp?: number;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly http: HttpClient = inject(HttpClient);
  private apiUrl = '/api'; // Configure based on environment
  private currentUserSubject = new BehaviorSubject<UserPayload | null>(null);

  currentUser$ = this.currentUserSubject.asObservable();

  /** Synchronous access to the current user value */
  get currentUser(): UserPayload | null {
    return this.currentUserSubject.value;
  }

  constructor() {
    this.loadUserFromToken();
  }

  /** `headers` carries the captcha token when the captcha is on. */
  login(
    username: string,
    password: string,
    headers: Record<string, string> = {}
  ): Observable<LoginResponse> {
    return this.http
      .post<LoginResponse>(
        `${this.apiUrl}/login`,
        { username, password },
        { withCredentials: true, headers }
      )
      .pipe(
        tap((response) => {
          if (response.token) {
            localStorage.setItem('auth_token', response.token);
            this.decodeAndSetUser(response.token);
          }
        })
      );
  }

  readonly signingOut = signal(false);
  readonly logoutError = signal('');

  /**
   * Signs out when subscribed to. Emits true once the server has ended the session, or false if
   * that failed or a sign-out is already running. Leaving the page should not cancel it, so don't
   * use takeUntilDestroyed on it.
   */
  logout(): Observable<boolean> {
    return defer(() => {
      if (this.signingOut()) return of(false);
      this.signingOut.set(true);
      this.logoutError.set('');
      return this.http.post('/api/logout', {}, { withCredentials: true }).pipe(
        map(() => {
          this.clearSession();
          return true;
        }),
        catchError(() => {
          this.logoutError.set('Sign out failed. Please try again.');
          return of(false);
        }),
        finalize(() => this.signingOut.set(false))
      );
    });
  }

  /** Forget the current session. Use when the server no longer accepts it. */
  clearSession(): void {
    localStorage.removeItem('auth_token');
    this.currentUserSubject.next(null);
  }

  getToken(): string | null {
    return localStorage.getItem('auth_token');
  }

  isAuthenticated(): boolean {
    const token = this.getToken();
    if (!token) return false;
    const payload = this.decodeToken(token);
    if (payload && !this.isExpired(payload)) return true;
    this.clearSession();
    return false;
  }

  /** Emits once when the current token runs out. Never emits for a token without an expiry. */
  sessionExpiry(): Observable<unknown> {
    const token = this.getToken();
    const exp = token ? this.decodeToken(token)?.exp : undefined;
    return exp === undefined ? NEVER : timer(Math.max(0, exp * 1000 - Date.now()));
  }

  hasRole(role: string): boolean {
    const user = this.currentUserSubject.value;
    return user?.roles?.includes(role) ?? false;
  }

  private loadUserFromToken(): void {
    const token = this.getToken();
    if (token) {
      this.decodeAndSetUser(token);
    }
  }

  private decodeAndSetUser(token: string): void {
    const payload = this.decodeToken(token);
    if (payload && !this.isExpired(payload)) this.currentUserSubject.next(payload);
    else this.clearSession();
  }

  private decodeToken(token: string): TokenPayload | null {
    try {
      // JWTs use the URL-safe base64 alphabet, which atob does not accept.
      const encoded = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return JSON.parse(atob(encoded)) as TokenPayload;
    } catch {
      return null;
    }
  }

  private isExpired(payload: TokenPayload): boolean {
    return payload.exp !== undefined && payload.exp * 1000 <= Date.now();
  }
}
