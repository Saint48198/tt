import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  OnInit,
  inject,
  signal,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subscription, filter, switchMap } from 'rxjs';
import { DatePipe } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatSortModule, MatSort } from '@angular/material/sort';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { StatesService } from '../../services/states.service';
import { State, StateListParams } from '../../interfaces';
import { AuthService } from '@shared/services';
import { VisitsService } from '../../services/visits.service';
import { ConfirmDialogComponent } from '../../components/confirm-dialog/confirm-dialog.component';
import { ListPage } from '../../utils/list-page';

const sortFields = [
  'name',
  'abbr',
  'country_name',
  'country_id',
  'last_visited',
] satisfies StateListParams['sortBy'][];

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-states-list',
  imports: [
    DatePipe,
    RouterModule,
    MatTableModule,
    MatPaginatorModule,
    MatSortModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSnackBarModule,
    MatTooltipModule,
    MatSlideToggleModule,
    MatDialogModule,
  ],
  templateUrl: './states-list.component.html',
  styleUrl: './states-list.component.scss',
})
export class StatesListComponent implements OnInit {
  private readonly statesService = inject(StatesService);
  private readonly snackBar = inject(MatSnackBar);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly visitsService = inject(VisitsService);
  /** Users share these entries, so others can only change their own visited dates. */
  readonly isAdmin = inject(AuthService).hasRole('admin');

  displayedColumns: string[] = ['name', 'abbr', 'country_name', 'last_visited', 'actions'];
  dataSource = new MatTableDataSource<State>([]);

  readonly listPage = new ListPage();
  private request?: Subscription;
  total = signal(0);
  loading = signal(false);
  includeDisabled = signal(false);

  @ViewChild(MatSort) sort!: MatSort;

  ngOnInit(): void {
    this.listPage.changedInUrl$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadStates());
    this.loadStates();
  }

  loadStates(): void {
    this.listPage.updateUrl();
    this.request?.unsubscribe();
    this.loading.set(true);

    this.request = this.statesService
      .getStates({
        page: this.listPage.number(),
        limit: this.listPage.size(),
        sortBy: sortFields.find((field) => field === this.sort?.active) ?? 'name',
        sortOrder: this.sort?.direction || 'asc',
        includeDisabled: this.includeDisabled(),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (response) => {
          if (this.listPage.moveIntoRange(response.total)) {
            this.loadStates();
            return;
          }
          this.dataSource.data = response.states;
          this.total.set(response.total);
          this.loading.set(false);
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to load states', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
          this.loading.set(false);
        },
      });
  }

  onPageChange(event: PageEvent): void {
    this.listPage.number.set(event.pageIndex + 1);
    this.listPage.size.set(event.pageSize);
    this.loadStates();
  }

  onSortChange(): void {
    this.listPage.number.set(1);
    this.loadStates();
  }

  onToggleDisabled(checked: boolean): void {
    this.includeDisabled.set(checked);
    this.listPage.number.set(1);
    this.loadStates();
  }

  editVisit(state: State): void {
    this.visitsService
      .editDate('state', state)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadStates());
  }

  deleteState(state: State): void {
    this.dialog
      .open(ConfirmDialogComponent, {
        data: {
          title: 'Delete State',
          message: `Are you sure you want to delete "${state.name}"?`,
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
        switchMap(() => this.statesService.deleteState(state.id)),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe({
        next: () => {
          this.snackBar.open('State deleted successfully', 'Close', {
            duration: 3000,
          });
          this.loadStates();
        },
        error: (err) => {
          this.snackBar.open(err?.error?.message || 'Failed to delete state', 'Close', {
            duration: 5000,
            panelClass: 'error-snackbar',
          });
        },
      });
  }
}
