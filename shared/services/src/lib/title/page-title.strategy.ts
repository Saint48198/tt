import { FactoryProvider, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

/** Builds tab text such as "About | Travel Tracker", or just the app name when page is empty. */
export function formatPageTitle(page: string, appName = 'Travel Tracker'): string {
  return page ? `${page} | ${appName}` : appName;
}

/** Adds the app name to route titles. Routes without a title set their own from the component. */
export function providePageTitles(appName?: string): FactoryProvider {
  return {
    provide: TitleStrategy,
    useFactory: () => new PageTitleStrategy(inject(Title), appName),
  };
}

class PageTitleStrategy extends TitleStrategy {
  constructor(
    private readonly title: Title,
    private readonly appName?: string
  ) {
    super();
  }

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const page = this.buildTitle(snapshot);
    if (page !== undefined) this.title.setTitle(formatPageTitle(page, this.appName));
  }
}
