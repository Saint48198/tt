import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { UsersListComponent } from './users-list.component';

describe('UsersListComponent', () => {
  function open() {
    TestBed.configureTestingModule({
      imports: [UsersListComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        provideNoopAnimations(),
      ],
    });
    const fixture = TestBed.createComponent(UsersListComponent);
    fixture.detectChanges();
    const request = TestBed.inject(HttpTestingController).expectOne(
      (req) => req.url === '/api/users'
    );
    const text = () => {
      fixture.detectChanges();
      return (fixture.nativeElement as HTMLElement).textContent;
    };
    return { request, text };
  }

  it('lists the users', () => {
    const { request, text } = open();
    request.flush({ total: 1, users: [{ id: 2, username: 'someone', email: 'a@example.com' }] });
    expect(text()).toContain('someone');
    expect(text()).not.toContain('No users found');
  });

  it('says there are no users only when the list is empty', () => {
    const { request, text } = open();
    request.flush({ total: 0, users: [] });
    expect(text()).toContain('No users found');
  });

  it('says so when the users could not be loaded', () => {
    const { request, text } = open();
    request.flush({ error: 'broken' }, { status: 500, statusText: 'Server Error' });
    expect(text()).toContain('Users could not be loaded');
    expect(text()).not.toContain('No users found');
  });
});
