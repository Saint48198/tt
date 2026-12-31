import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, catchError, switchMap, timer } from 'rxjs';

const NOTE_MS = 3000;

/** Guesses a place for the photo, one at a time. Create it in an injection context. */
export class PlaceGuess<T extends { source: 'photos' | 'location' }> {
  /** The outcome, shown for a few seconds */
  readonly note = signal('');
  readonly busy = signal(false);
  /** Null drops a guess that is still on its way. */
  private readonly lookups = new Subject<Observable<T> | null>();

  /** Uses the guess. Returns why it cannot be used, or an empty text. */
  constructor(what: 'city' | 'attraction', use: (guess: T) => string) {
    this.lookups
      .pipe(
        switchMap((lookup) => {
          this.note.set('');
          this.busy.set(lookup !== null);
          return (lookup ?? EMPTY).pipe(
            catchError((error: HttpErrorResponse) => {
              this.busy.set(false);
              const name = what.charAt(0).toUpperCase() + what.slice(1);
              this.note.set(
                error.status === 404
                  ? `No ${what} found near this photo.`
                  : `${name} lookup is unavailable.`
              );
              return EMPTY;
            })
          );
        }),
        takeUntilDestroyed()
      )
      .subscribe((guess) => {
        this.busy.set(false);
        const outcome =
          guess.source === 'photos' ? 'Guessed from photos nearby.' : 'Guessed from the location.';
        this.note.set(use(guess) || outcome);
      });

    toObservable(this.note)
      .pipe(
        switchMap((note) => (note ? timer(NOTE_MS) : EMPTY)),
        takeUntilDestroyed()
      )
      .subscribe(() => this.note.set(''));
  }

  start(lookup: Observable<T>): void {
    this.lookups.next(lookup);
  }

  drop(): void {
    this.lookups.next(null);
  }
}
