import { TestBed } from '@angular/core/testing';
import { escapeHtml, MapComponent } from '@shared/components';

const hostile = '<img src=x onerror="alert(1)"> Tom & \'Ann\'';

describe('MapComponent tooltips', () => {
  it('shows marker and overlay names as text', () => {
    const fixture = TestBed.createComponent(MapComponent);
    fixture.componentRef.setInput('markers', [{ lat: 0, lng: 0, title: hostile }]);
    fixture.componentRef.setInput('overlays', [
      {
        type: 'country',
        geoJson: {
          type: 'Feature',
          properties: { name: hostile },
          geometry: { type: 'Point', coordinates: [1, 1] },
        },
      },
    ]);
    fixture.detectChanges();

    const tooltips: string[] = [];
    fixture.componentInstance.getMap()?.eachLayer((layer) => {
      const content = layer.getTooltip()?.getContent();
      if (typeof content === 'string') tooltips.push(content);
    });
    expect(tooltips.length).toBeGreaterThanOrEqual(2);
    for (const content of tooltips) {
      const element = document.createElement('div');
      element.innerHTML = content;
      expect(element.children).toHaveLength(0);
      expect(element.textContent).toBe(hostile);
    }
    fixture.destroy();
  });

  it('escapes missing text as an empty string', () => {
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });
});
