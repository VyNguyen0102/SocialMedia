/** Lowercase without accents and spaces, so 'cafe' finds 'Cà Phê'. */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}|\s/gu, '')
    .toLowerCase()
    .replace(/đ/g, 'd');
}

/** Matches accounts by name and by at least one of the selected tags. */
export function matchesFilter(
  account: { name: string; tagIds: string[] },
  query: string,
  tagIds: readonly string[],
): boolean {
  return (
    normalizeForSearch(account.name).includes(normalizeForSearch(query)) &&
    (tagIds.length === 0 || account.tagIds.some((id) => tagIds.includes(id)))
  );
}
