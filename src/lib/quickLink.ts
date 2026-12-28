import type { Item } from "./item";

/** What the quick-link form asks for. */
export interface QuickLinkFields {
	name: string;
	text: string;
	icon: string;
	color: string;
}

/** The open form: what is in it, and which quick link it edits (null: a new one). */
export interface QuickLinkForm extends QuickLinkFields {
	itemId: string | null;
	/** That link as it was when the form opened, */
	original: Item | null;
	/** and the ids of all links then. */
	knownIds: string[];
}

/**
 * The link the form edits, among `links` as they are now. An edit of config.json by hand can give
 * it another id, also one that has none there: its id then comes from all that is in it. So a link
 * that is new since the form opened, and the only one that looks the same, is that link.
 */
export function findEdited(
	links: Item[],
	{ itemId, original, knownIds }: QuickLinkForm,
): Item | undefined {
	const same = links.find(({ id }) => id === itemId);
	if (same || !original) return same;
	const alike = links.filter(
		(link) =>
			!knownIds.includes(link.id) &&
			link.name === original.name &&
			link.text === original.text &&
			link.icon === original.icon &&
			link.color === original.color &&
			!!link.isApplescript === !!original.isApplescript,
	);
	return alike.length === 1 ? alike[0] : undefined;
}

export const QUICK_LINK_COLORS = [
	"#bec2c8",
	"#e2e2e2",
	"#5e6ad2",
	"#26b5ce",
	"#0f7488",
	"#4cb782",
	"#0f783c",
	"#f2c94c",
	"#5a450d",
	"#f2994a",
	"#db6e1f",
	"#f7c8c1",
	"#eb5757",
	"#c52828",
];

/** The item with the form's fields in it; null when the name or the link is empty. */
export function fillInQuickLink<T extends object>(
	item: T,
	fields: QuickLinkFields,
): (T & QuickLinkFields) | null {
	if (!fields.name.trim() || !fields.text.trim()) return null;
	return { ...item, ...fields };
}
