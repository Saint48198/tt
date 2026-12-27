import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MatSnackBar } from '@angular/material/snack-bar';
import { provideRouter, Router } from '@angular/router';
import { of, throwError } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { UsersService } from '../../services/users.service';
import { UserEditComponent } from './user-edit.component';

describe('Adding a user', () => {
  const createUser = vi.fn();
  const uploadAvatar = vi.fn();

  beforeEach(() => {
    createUser.mockReset();
    uploadAvatar.mockReset();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: UsersService, useValue: { createUser, uploadAvatar } },
      ],
    });
  });

  function submit() {
    const fixture = TestBed.createComponent(UserEditComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    const open = vi
      .spyOn(fixture.debugElement.injector.get(MatSnackBar), 'open')
      .mockReturnValue(undefined as never);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    component.form.patchValue({
      username: 'new',
      email: 'new@example.test',
      password: 'example',
      instagram: ' travel ',
    });
    const avatar = new File(['x'], 'me.png', { type: 'image/png' });
    component.onAvatarSelected({ target: { files: [avatar], value: '' } } as unknown as Event);
    component.onSubmit();
    return { component, open, navigate, avatar };
  }

  it('sends the profile fields and uploads the chosen icon to the new account', () => {
    createUser.mockReturnValue(of({ id: 9 }));
    uploadAvatar.mockReturnValue(of({ profile_icon: '/icon' }));
    const { navigate, avatar } = submit();
    expect(createUser).toHaveBeenCalledWith(
      expect.objectContaining({ instagram: 'travel', portfolio_url: null })
    );
    expect(uploadAvatar).toHaveBeenCalledWith(9, avatar);
    expect(navigate).toHaveBeenCalledWith(['/users']);
  });

  it('shows why the server refused the user and stays on the form', () => {
    const error = { error: 'That email is already in use.' };
    createUser.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error })));
    const { component, open, navigate } = submit();
    expect(open.mock.calls[0][0]).toBe(error.error);
    expect(component.saving()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
  });
});
