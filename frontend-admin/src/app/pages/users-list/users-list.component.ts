import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  ViewChild,
  AfterViewInit,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, filter, switchMap } from 'rxjs';
import { RouterModule } from '@angular/router';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatChipsModule } from '@angular/material/chips';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { UsersService } from '../../services/users.service';
import { User } from '../../interfaces';
import { ConfirmDialogComponent } from '../../components/confirm-dialog/confirm-dialog.component';
import { ListPage } from '../../utils/list-page';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-users-list',
  imports: [
    RouterModule,
    MatTableModule,
    MatPaginatorModule,
    MatSortModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatDialogModule,
    MatTooltipModule,
    MatChipsModule,
    MatSlideToggleModule,
  ],
  templateUrl: './users-list.component.html',
  styleUrl: './users-list.component.scss',
})
export class UsersListComponent implements OnInit, AfterViewInit {
  private readonly usersService = inject(UsersService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);

  displayedColumns: string[] = ['username', 'email', 'roles', 'actions'];
  dataSource = new MatTableDataSource<User>([]);

  readonly listPage = new ListPage();
  private request?: Subscription;
  total = signal(0);
  loading = signal(false);
  loadFailed = signal(false);
  includeDisabled = signal(false);

  @ViewChild(MatSort) sort!: MatSort;

  ngOnInit(): void {
    this.listPage.changedInUrl$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadUsers());
    this.loadUsers();
  }

  ngAfterViewInit(): void {
    this.dataSource.sort = this.sort;
  }

  loadUsers(): void {
    this.listPage.updateUrl();
    this.request?.unsubscribe();
    this.loading.set(true);
    this.loadFailed.set(false);

    this.request = this.usersService
      .getUsers({
        page: this.listPage.number(),
        limit: this.listPage.size(),
        sortBy: (this.sort?.active || 'username') as 'username' | 'email' | 'id',
        sortOrder: this.sort?.direction || 'asc',
        includeDisabled: this.includeDisabled(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (this.listPage.moveIntoRange(response.total)) {
            this.loadUsers();
            return;
          }
          this.dataSource.data = response.users;
          this.total.set(response.total);
          this.loading.set(false);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load users', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.dataSource.data = [];
          this.total.set(0);
          this.loadFailed.set(true);
          this.loading.set(false);
        },
      });
  }

  onPageChange(event: PageEvent): void {
    this.listPage.number.set(event.pageIndex + 1);
    this.listPage.size.set(event.pageSize);
    this.loadUsers();
  }

  onSortChange(): void {
    this.listPage.number.set(1);
    this.loadUsers();
  }

  onToggleDisabled(checked: boolean): void {
    this.includeDisabled.set(checked);
    this.listPage.number.set(1);
    this.loadUsers();
  }

  deleteUser(user: User): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: 'Delete User',
          message: `Are you sure you want to delete "${user.username}"?`,
          confirmText: 'Delete',
          cancelText: 'Cancel',
          icon: 'delete',
          color: 'warn',
        },
        width: '420px',
        autoFocus: false,
        panelClass: 'confirm-dialog-panel',
      })
      .afterClosed()
      .pipe(
        filter((confirmed) => !!confirmed),
        switchMap(() => this.usersService.deleteUser(user.id)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.snackBar.open('User deleted successfully', 'Close', {
            duration: 3000,
          });
          this.loadUsers();
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to delete user', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }

  getRolesArray(roles: string | string[] | undefined): string[] {
    if (!roles) {
      return [];
    }
    if (typeof roles === 'string') {
      return roles
        .split(',')
        .map((r) => r.trim())
        .filter((r) => r);
    }
    return Array.isArray(roles) ? roles : [];
  }
}
