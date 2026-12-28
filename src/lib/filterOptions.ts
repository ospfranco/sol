/** The options with `query` anywhere in their label, whatever the case; all without a query. */
export function filterOptions<T extends { label: string }>(
	options: T[],
	query: string,
): T[] {
	const text = query.trim().toLowerCase();
	return options.filter(({ label }) => label.toLowerCase().includes(text));
}
