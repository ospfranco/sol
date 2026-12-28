import { Assets } from "assets";
import { canReadIcon, keepIcons } from "lib/bookmarkIcons";
import {
	type Bookmark,
	type Browser,
	bookmarkIds,
	moveIds,
	newBookmarkIds,
	parseChromiumBookmarks,
} from "lib/bookmarks";
import { now } from "lib/clock";
import { type Item, ItemType } from "lib/item";
import { solNative } from "lib/SolNative";
import { makeAutoObservable, runInAction } from "mobx";
import { Linking } from "react-native";
import type { IRootStore } from "store";
import { registerHotkeys } from "./shortcuts.store";

// Under the home directory from native, not /Users/<name> (a fixture's in the E2E build).
const LIBRARY = `${solNative.homeDirectory}/Library`;
const SUPPORT = `${LIBRARY}/Application Support`;

/** Where each browser has its bookmarks; its icons are in the same folder. */
const SOURCES: {
	browser: Browser;
	icon: any;
	folder: string;
	file: string;
}[] = [
	{
		browser: "safari",
		icon: Assets.Safari,
		folder: `${LIBRARY}/Safari`,
		file: "Bookmarks.plist",
	},
	{
		browser: "brave",
		icon: Assets.Brave,
		folder: `${SUPPORT}/BraveSoftware/Brave-Browser/Default`,
		file: "Bookmarks",
	},
	{
		browser: "chrome",
		icon: Assets.Chrome,
		folder: `${SUPPORT}/Google/Chrome/Default`,
		file: "Bookmarks",
	},
	{
		browser: "vivaldi",
		icon: Assets.Vivaldi,
		folder: `${SUPPORT}/Vivaldi/Default`,
		file: "Bookmarks",
	},
	{
		browser: "edge",
		icon: Assets.Edge,
		folder: `${SUPPORT}/Microsoft Edge/Default`,
		file: "Bookmarks",
	},
];
type Source = (typeof SOURCES)[number];

/** All of a browser's bookmarks, or null if its file can't be read now. */
async function read({
	browser,
	folder,
	file,
}: Source): Promise<Bookmark[] | null> {
	if (browser === "safari") {
		const bookmarks = await solNative.getSafariBookmarks();
		return (
			bookmarks?.map((bookmark) => ({ ...bookmark, bookmarkFolder: null })) ??
			null
		);
	}
	const text = solNative.readFile(`${folder}/${file}`);
	if (!text) return null;
	try {
		return parseChromiumBookmarks(text);
	} catch (e) {
		console.error(`Could not read ${browser} bookmarks: ${e}`);
		return null;
	}
}

function toItems(
	{ browser, icon, folder }: Source,
	bookmarks: Bookmark[],
): Item[] {
	const ids = bookmarkIds(browser, bookmarks);
	return bookmarks.map(({ title, url, bookmarkFolder }, i) => ({
		id: ids[i],
		name: title,
		bookmarkFolder,
		type: ItemType.BOOKMARK,
		faviconFallback: icon,
		iconFolder: folder,
		url,
		callback: () => {
			Linking.openURL(url);
		},
	}));
}

export type BookmarksStore = ReturnType<typeof createBookmarksStore>;

export const createBookmarksStore = (root: IRootStore) => {
	/** What each browser had at the last read, and its file's stamp then (null: no file). */
	const known = new Map<Browser, { stamp: string | null; items: Item[] }>();
	/**
	 * Per browser, the ids of its bookmarks by those of before, from the first read since launch that
	 * found any: later the old ids, which held the place in the list, would be other bookmarks'.
	 */
	const newIds = new Map<Browser, Map<string, string>>();
	let lastRead = Promise.resolve();

	/** Reads the browsers whose file changed since the last time. */
	const readChanged = async () => {
		const stamps = await solNative.getFileStamps(
			SOURCES.map(({ folder, file }) => `${folder}/${file}`),
		);
		let hasChanged = false;
		let hasNewIds = false;
		for (const [i, source] of SOURCES.entries()) {
			const { browser } = source;
			const canRead = browser !== "safari" || root.ui.hasFullDiskAccess;
			const stamp = canRead ? stamps[i] : null;
			if (known.get(browser)?.stamp === stamp) continue;

			const bookmarks = stamp === null ? [] : await read(source);
			if (!bookmarks) continue; // what it had stays, and the next time Sol opens it tries again
			known.set(browser, { stamp, items: toItems(source, bookmarks) });
			hasChanged = true;
			if (bookmarks.length > 0 && !newIds.has(browser)) {
				newIds.set(browser, newBookmarkIds(browser, bookmarks));
				hasNewIds = true;
			}
		}
		if (!hasChanged) return;

		const bookmarks = SOURCES.flatMap(
			({ browser }) => known.get(browser)?.items ?? [],
		);
		runInAction(() => {
			keepIcons(bookmarks, store.bookmarks);
			store.bookmarks = bookmarks;
			if (hasNewIds) {
				root.ui.loadIfChanged(); // edits by hand first
				store.moveSavedIds();
			}
		});
	};

	const store = makeAutoObservable({
		bookmarks: [] as Item[],

		/** Called each time Sol opens. */
		getBookmarks: () => {
			// One at a time, so an older read never replaces a newer one
			lastRead = lastRead
				.then(readChanged)
				.catch((e) => console.error(`Could not read the bookmarks: ${e}`))
				.then(() => {
					store.getBookmarkIcons();
				});
			return lastRead;
		},
		/** Gives what is saved under a bookmark's id of before to the id it has now. */
		moveSavedIds: () => {
			for (const ids of newIds.values()) {
				const moved = moveIds(root.ui, ids);
				Object.assign(root.ui, moved);
				if (moved.shortcuts || moved.disabledItemIds) registerHotkeys(root.ui);
			}
		},
		// What each browser has on disk, once per bookmark. Rows show a generic icon meanwhile.
		getBookmarkIcons: async () => {
			const missing = store.bookmarks.filter((b) => canReadIcon(b, now()));
			for (const folder of new Set(missing.map((b) => b.iconFolder))) {
				if (!folder) continue;
				const bookmarks = missing.filter((b) => b.iconFolder === folder);
				const { icons, complete } = await solNative.getBookmarkIcons(
					folder,
					bookmarks.map((b) => b.url ?? ""),
				);
				runInAction(() => {
					for (const bookmark of bookmarks) {
						const icon = icons[bookmark.url ?? ""];
						if (icon || complete) bookmark.favicon = icon ?? null;
						else bookmark.iconFailedAt = now();
					}
				});
			}
		},
		/** As at launch, for the e2e reset (src/testing/). */
		forget: () => {
			known.clear();
			newIds.clear();
			store.bookmarks = [];
		},
	});

	return store;
};
