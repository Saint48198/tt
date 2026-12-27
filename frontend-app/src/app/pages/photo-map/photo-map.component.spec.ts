import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { PhotoService } from '../../services/photo.service';
import { PhotoMapComponent } from './photo-map.component';

const hostile = '"><img src=x onerror="alert(1)"> Tom & \'Ann\'';

function popupFor(photo: object): HTMLElement {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      {
        provide: PhotoService,
        useValue: {
          getPhotosForMap: () => of({ photos: [{ latitude: 1, longitude: 2, ...photo }] }),
        },
      },
    ],
  });
  const component = TestBed.createComponent(PhotoMapComponent).componentInstance;
  component.ngOnInit();
  const popup = document.createElement('div');
  popup.innerHTML = component.markers()[0].popup ?? '';
  component.ngOnDestroy();
  return popup;
}

describe('PhotoMapComponent popups', () => {
  it('shows captions, place names and URLs as text', () => {
    const popup = popupFor({ url: `/a.jpg?${hostile}`, caption: hostile, city_name: hostile });

    expect(popup.querySelectorAll('img')).toHaveLength(1);
    expect(popup.querySelector('[onerror]')).toBeNull();
    expect(popup.querySelector('img')?.alt).toBe(hostile);
    expect(Array.from(popup.querySelectorAll('p'), (p) => p.textContent)).toEqual([
      hostile,
      hostile,
    ]);
    // The lightbox reads these back, so they must decode to the original values.
    const button = popup.querySelector<HTMLElement>('[data-lightbox-url]');
    expect(button?.dataset['lightboxUrl']).toBe(`/a.jpg?${hostile}`);
    expect(button?.dataset['lightboxCaption']).toBe(hostile);
  });

  it('still handles a photo without a caption', () => {
    const popup = popupFor({ url: '/a.jpg', caption: null });
    expect(popup.querySelector('img')?.alt).toBe('Photo');
    expect(Array.from(popup.querySelectorAll('p'), (p) => p.textContent)).toEqual([
      'Unknown location',
    ]);
  });
});
