// The browsers' bookmarks: what is in a Chromium file, the id each bookmark gets in Sol, and moving
// what was saved under the ids of before. Pure: the caller reads and saves.

export type Browser = "safari" | "brave" | "chrome" | "vivaldi" | "edge";

export interface Bookmark {
	title: string;
	url: string;
	/** What the browser itself calls it: Chromium's `guid`, Safari's `WebBookmarkUUID`. */
	guid?: string;
	bookmarkFolder: string | null;
}

type Node = {
	type?: string;
	name: string;
	url?: string;
	guid?: string;
	children?: Node[];
};

/** The bookmarks in a Chromium profile's `Bookmarks` file. Throws if it isn't JSON. */
export function parseChromiumBookmarks(text: string): Bookmark[] {
	const bookmarks: Bookmark[] = [];
	const add = (nodes: Node[], bookmarkFolder: string | null) => {
		for (const { type, name, url, guid, children } of nodes) {
			if (type === "folder") add(children ?? [], name);
			else if (type === "url" && url) {
				bookmarks.push({ title: name, url, guid, bookmarkFolder });
			}
		}
	};
	const roots: Record<string, Node | undefined> = JSON.parse(text).roots ?? {};
	for (const root of Object.values(roots)) add(root?.children ?? [], null);
	return bookmarks;
}

/**
 * An id per bookmark of one browser, all different. It goes by the browser's own id, so it stays when
 * the bookmark is renamed or moved, or others come and go; without one, by the address.
 */
export function bookmarkIds(browser: Browser, bookmarks: Bookmark[]): string[] {
	const ids = new Set<string>();
	for (const { guid, url } of bookmarks) {
		const base = `${browser}:${guid || url}`;
		let id = base;
		for (let i = 2; ids.has(id); i++) id = `${base}#${i}`;
		ids.add(id);
	}
	return [...ids];
}

/**
 * The new id by the one Sol used before, which held the bookmark's place in the list. So `bookmarks`
 * must be the browser's whole list, as Sol listed it then.
 */
export function newBookmarkIds(browser: Browser, bookmarks: Bookmark[]) {
	const ids = bookmarkIds(browser, bookmarks);
	return new Map(
		bookmarks.map(({ title }, i) => [`${title}_${browser}_${i}`, ids[i]]),
	);
}

/** Everything saved by item id. */
export interface SavedById {
	shortcuts: Record<string, string>;
	disabledItemIds: string[];
	frequencies: Record<string, number>;
	selectionTimestamps: Record<string, number>;
	openingTimestamps: Record<string, number[]>;
}

function moveKeys<T>(values: Record<string, T>, newIds: Map<string, string>) {
	const old = Object.keys(values).filter((id) => newIds.has(id));
	if (old.length === 0) return undefined;
	const moved = { ...values };
	for (const id of old) {
		const newId = newIds.get(id) as string;
		if (moved[newId] === undefined) moved[newId] = moved[id];
		delete moved[id];
	}
	return moved;
}

/**
 * What is saved under an old id, under the new one instead; a value the new id already has stays.
 * Only the values that change: none when nothing has an old id, also after an earlier move that was
 * saved in part.
 */
export function moveIds(
	saved: SavedById,
	newIds: Map<string, string>,
): Partial<SavedById> {
	const { disabledItemIds } = saved;
	const moved: Partial<SavedById> = {
		shortcuts: moveKeys(saved.shortcuts, newIds),
		disabledItemIds: disabledItemIds.some((id) => newIds.has(id))
			? [...new Set(disabledItemIds.map((id) => newIds.get(id) ?? id))]
			: undefined,
		frequencies: moveKeys(saved.frequencies, newIds),
		selectionTimestamps: moveKeys(saved.selectionTimestamps, newIds),
		openingTimestamps: moveKeys(saved.openingTimestamps, newIds),
	};
	return Object.fromEntries(
		Object.entries(moved).filter(([, value]) => value !== undefined),
	);
}
