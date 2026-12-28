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
