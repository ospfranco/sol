import type { Item } from "./item";

/** What the quick-link form asks for. */
export interface QuickLinkFields {
	name: string;
	text: string;
	icon: string;
	color: string;
}

/** The open form: what is in it, and the quick link it edits as it was then (null: a new one). */
export interface QuickLinkForm extends QuickLinkFields {
	original: Item | null;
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
 * Left out on purpose: the ids that were once `Math.random().toString()`, such as "0.7234…". Their
 * shortcuts stay.
 */
function isQuickLinkId(id: string) {
	if (UUID.test(id)) return true;
	const time = Number.parseInt(id.match(NEW_ITEM_ID)?.[1] ?? "", 36);
	return time >= FIRST_NEW_ITEM_ID && time <= Date.now();
}

/**
 * The shortcuts without those of deleted quick links, which Sol once left behind. `links` must be all
 * there are, with the one that is open in the form. Another id that has no item stays: an app, script
 * or bookmark can be missing for a moment, and the id of a link added by hand can't be told from those.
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
