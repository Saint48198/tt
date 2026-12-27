import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { vi } from 'vitest';
import { EntityListComponent, EntityListItem } from '../entity-list/entity-list.component';
import { ExploreTileComponent } from './explore-tile.component';
import { requireValue } from '../require-value.testing';

describe('ExploreTileComponent', () => {
  const city: EntityListItem = { id: 42, name: 'Vicenza', icon: 'skyline' };

  // The list owns navigation, so exercise the tile with its real click handlers.
  function renderTile(showPhotoButton = true) {
    const fixture = TestBed.createComponent(EntityListComponent);
    fixture.componentRef.setInput('items', [city]);
    fixture.componentRef.setInput('showPhotoButton', showPhotoButton);
    const navigate = vi.fn();
    const viewPhotos = vi.fn();
    fixture.componentInstance.cardClick.subscribe(navigate);
    fixture.componentInstance.photoClick.subscribe(viewPhotos);
    fixture.detectChanges();

    const tile: HTMLElement = fixture.debugElement.query(
      By.directive(ExploreTileComponent)
    ).nativeElement;
    const photos = tile.querySelector<HTMLButtonElement>('button.card-photos-btn');
    return { tile, photos, navigate, viewPhotos };
  }

  it('opens the selected city when its tile is clicked', () => {
    const { tile, navigate, viewPhotos } = renderTile();
    expect(tile.querySelector('h3')?.textContent).toBe(city.name);
    tile.click();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(city);
    expect(viewPhotos).not.toHaveBeenCalled();
  });

  it('opens photos for the selected city without navigating when View photos is clicked', () => {
    const { photos, navigate, viewPhotos } = renderTile();
    expect(photos?.getAttribute('aria-label')).toBe('View photos for Vicenza');
    requireValue(photos, 'photos').click();
    expect(viewPhotos).toHaveBeenCalledExactlyOnceWith(city);
    expect(navigate).not.toHaveBeenCalled();
  });

  it.each(['Enter', ' '])('keeps %j on View photos from activating the tile', (key) => {
    const { photos, tile, navigate } = renderTile();
    requireValue(photos, 'photos').dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true })
    );
    expect(navigate).not.toHaveBeenCalled();
    tile.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    expect(navigate).toHaveBeenCalledExactlyOnceWith(city);
  });

  it('keeps the tile clickable when the photo button is hidden', () => {
    const { tile, photos, navigate } = renderTile(false);
    expect(photos).toBeNull();
    tile.click();
    expect(navigate).toHaveBeenCalledExactlyOnceWith(city);
  });
});
