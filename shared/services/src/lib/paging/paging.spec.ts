import { lastPage, pageFromUrl } from './paging';

describe('paging', () => {
  it.each([
    ['3', 3],
    [null, 1],
    [undefined, 1],
    ['', 1],
    ['0', 1],
    ['-2', 1],
    ['1.5', 1],
    ['abc', 1],
    ['99999999999999999999', 1],
  ])('reads %s from the URL as page %i', (value, page) => {
    expect(pageFromUrl(value)).toBe(page);
  });

  it('finds the last page', () => {
    expect(lastPage(0, 25)).toBe(1);
    expect(lastPage(25, 25)).toBe(1);
    expect(lastPage(26, 25)).toBe(2);
  });
});
