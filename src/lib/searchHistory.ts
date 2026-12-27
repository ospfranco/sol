// Fork: the search history (Up in an empty search) keeps the last searches only.

export const MAX_SEARCHES = 500;

/** The last searches, oldest first, from a list or from what a saved file holds. */
export function lastSearches(history: unknown): string[] {
	return Array.isArray(history) ? history.slice(-MAX_SEARCHES) : [];
}
