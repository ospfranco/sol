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
	/** and all other links then. */
	others: Item[];
}

const LOOKS = ["name", "text", "icon", "color", "isApplescript"] as const;
/** In how many fields two links are the same. */
const likeness = (a: Item, b: Item) =>
	[...LOOKS, "alias" as const].filter(
		(key) => (a[key] || "") === (b[key] || ""),
	).length;
const looksLike = (a: Item, b: Item) =>
	LOOKS.every((key) => (a[key] || "") === (b[key] || ""));

/**
 * The link the form edits, among `links` as they are now. An edit of config.json by hand can give it
 * another id, or its id to another link. So a link that was another one when the form opened is
 * never it, whatever its id. Without a sure answer there is none: saving then adds a link, which is
 * better than losing one.
 */
export function findEdited(
	links: Item[],
	{ itemId, original, others }: QuickLinkForm,
): Item | undefined {
	if (!original) return undefined;
	const candidates = links.filter((link) => {
		const own = likeness(link, original);
		return !others.some((other) => {
			const theirs = likeness(link, other);
			return theirs > own || (theirs === own && link.id === other.id);
		});
	});
	const same = candidates.find(({ id }) => id === itemId);
	if (same && looksLike(same, original)) return same;
	const alike = candidates.filter((link) => looksLike(link, original));
	if (alike.length > 0) return alike.length === 1 ? alike[0] : undefined;
	return same?.name === original.name || same?.text === original.text
		? same
		: undefined;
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
