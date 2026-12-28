/** Reads a page number from the URL. Anything other than a positive whole number means page 1. */
export function pageFromUrl(value: string | null | undefined): number {
  return /^[1-9]\d{0,8}$/.test(value ?? '') ? Number(value) : 1;
}

/** The last page of a list, which is page 1 when the list is empty. */
export function lastPage(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize));
}
