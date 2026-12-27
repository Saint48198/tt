import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { escapeHtml, MapComponent, MapMarker, PhotoGridComponent } from '@shared/components';
import { attractionMarkerColor } from '../attraction-marker-color';
import { ExploreDetailService } from '../../../services/explore.service';

@Component({
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-entity-detail',
  imports: [MapComponent, RouterLink, PhotoGridComponent],
  templateUrl: './entity-detail.component.html',
  styleUrl: './entity-detail.component.scss',
})
export class EntityDetailComponent {
  readonly detail = inject(ExploreDetailService);

  /** Link to the photo-map page, e.g. '/user/explore/photo-map' */
  photoMapLink = input.required<string>();

  // --- Computed map data ---

  get mapMarkers(): MapMarker[] {
    const e = this.detail.entity();
    if (!e) return [];
    const attraction = this.detail.attraction();
    return [
      {
        lat: e.lat,
        lng: e.lng,
        title: e.name,
        popup: `<strong>${escapeHtml(e.name)}</strong>`,
        color: attraction ? attractionMarkerColor(attraction) : undefined,
      },
    ];
  }

  get mapCenter(): [number, number] {
    const e = this.detail.entity();
    return e ? [e.lat, e.lng] : [0, 0];
  }

  get idPrefix(): string {
    return this.detail.entityType() === 'city' ? 'city' : 'attr';
  }

  /** Filters for the photo-map link. The country and state tell apart places that share a name. */
  get photoMapQuery(): Record<string, string | undefined> {
    const e = this.detail.entity();
    if (!e) return {};
    const country = e.country_name && this.toSlug(e.country_name);
    if (this.detail.entityType() !== 'city') return { attraction: this.toSlug(e.name), country };
    return {
      city: this.toSlug(e.name),
      country,
      state: e.state_name && this.toSlug(e.state_name),
    };
  }

  // --- Helpers ---

  toSlug(name: string): string {
    return name
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^a-z0-9-]/g, '');
  }

  formatDate(dateStr?: string): string {
    if (!dateStr) return '';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      timeZone: 'UTC',
    });
  }

  scrollTo(id: string): void {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  onPhotoPageChange(page: number): void {
    this.detail.fetchPhotosPage(page);
  }
}
