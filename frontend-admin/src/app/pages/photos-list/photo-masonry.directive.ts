import { afterNextRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';

@Directive({ selector: '[appPhotoMasonry]' })
export class PhotoMasonryDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);
  private cards = new Set<HTMLElement>();
  private frame: number | undefined;

  constructor() {
    afterNextRender(() => {
      const resize = new ResizeObserver(() => this.scheduleLayout());
      const observeCards = () => {
        const cards = new Set(
          Array.from(this.host.querySelectorAll<HTMLElement>(':scope > .photo-card'))
        );
        for (const card of this.cards) {
          if (!cards.has(card)) resize.unobserve(card);
        }
        for (const card of cards) {
          if (!this.cards.has(card)) resize.observe(card);
        }
        this.cards = cards;
        this.scheduleLayout();
      };
      const mutations = new MutationObserver(observeCards);
      mutations.observe(this.host, { childList: true });
      resize.observe(this.host);
      observeCards();

      this.destroyRef.onDestroy(() => {
        mutations.disconnect();
        resize.disconnect();
        if (this.frame !== undefined) cancelAnimationFrame(this.frame);
      });
    });
  }

  private scheduleLayout(): void {
    if (this.frame !== undefined) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = undefined;
      this.layout();
    });
  }

  layout(): void {
    const width = this.host.clientWidth;
    if (!width) return;

    const style = getComputedStyle(this.host);
    const count = Number(style.getPropertyValue('--masonry-columns'));
    const gap = parseFloat(style.columnGap);
    const columnWidth = (width - gap * (count - 1)) / count;
    const heights = Array<number>(count).fill(0);
    const cards = Array.from(this.host.querySelectorAll<HTMLElement>(':scope > .photo-card'));
    this.host.classList.add('masonry-positioned');
    const cardHeights = cards.map((card) => card.offsetHeight);

    // Fill the shortest column first, with left-to-right placement on ties.
    cards.forEach((card, index) => {
      const top = Math.min(...heights);
      const column = heights.indexOf(top);
      card.style.transform = `translate(${column * (columnWidth + gap)}px, ${top}px)`;
      heights[column] += cardHeights[index] + gap;
    });
    this.host.style.height = `${Math.max(0, Math.max(...heights) - gap)}px`;
  }
}
