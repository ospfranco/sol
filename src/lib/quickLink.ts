/** What the quick-link form asks for. */
interface QuickLinkFields {
	name: string;
	text: string;
	icon: string;
	color: string;
}

/** The item with the form's fields in it; null when the name or the link is empty. */
export function fillInQuickLink<T extends object>(
	item: T,
	fields: QuickLinkFields,
): (T & QuickLinkFields) | null {
	if (!fields.name.trim() || !fields.text.trim()) return null;
	return { ...item, ...fields };
}
