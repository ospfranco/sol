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

const UUID =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[45][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NEW_ITEM_ID = /^([0-9a-z]{8})-[0-9a-z]+$/;
/** When Sol began to make ids with `newItemId`, a day early for time zones. */
const FIRST_NEW_ITEM_ID = Date.parse("2026-12-27T00:00:00Z");

/**
 * Whether Sol made this id for a quick link: `newItemId`, which starts with the time, or a uuid
 * before that and for a link without an id (persisted-config). Nothing else in Sol has such ids.
 */
function isQuickLinkId(id: string) {
	if (UUID.test(id)) return true;
	const time = Number.parseInt(id.match(NEW_ITEM_ID)?.[1] ?? "", 36);
	return time >= FIRST_NEW_ITEM_ID && time <= Date.now();
}

/**
 * The shortcuts without those of deleted quick links, which Sol once left behind. `links` must be all
 * there are. Another id that has no item stays: an app, script or bookmark can be missing for a
 * moment, and the id of a link added by hand can't be told from those.
 */
export function withoutDeletedLinks(
	shortcuts: Record<string, string>,
	links: Pick<Item, "id">[],
): Record<string, string> {
	const ids = new Set(links.map(({ id }) => id));
	return Object.fromEntries(
		Object.entries(shortcuts).filter(
			([id]) => ids.has(id) || !isQuickLinkId(id),
		),
	);
}
