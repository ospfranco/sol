import { type Item, ItemType } from "./item";

const KINDS: Partial<Record<ItemType, string>> = {
	[ItemType.APPLICATION]: "Application",
	[ItemType.CONFIGURATION]: "Command",
	[ItemType.PREFERENCE_PANE]: "System Settings",
	[ItemType.CUSTOM]: "Quick Link",
	[ItemType.USER_SCRIPT]: "Script",
	[ItemType.BOOKMARK]: "Browser Bookmark",
};

// Commands by type, but what they do is open the browser.
const WEB = ["open_url", "web_search"];

/** What a row of the search calls the kind of its item. */
export const itemKind = (item: Item) =>
	WEB.includes(item.id) ? "Web" : KINDS[item.type];
