import { describe, expect, test } from "bun:test";
import {
	bookmarkIds,
	moveIds,
	newBookmarkIds,
	parseChromiumBookmarks,
} from "./bookmarks";

const url = (name, address, guid) => ({
	type: "url",
	name,
	url: address,
	guid,
});
const folder = (name, ...children) => ({ type: "folder", name, children });

const bookmark = (title, address, guid) => ({
	title,
	url: address,
	guid,
	bookmarkFolder: null,
});
const NEWS = bookmark("News", "https://news.example/", "guid-news");
const DOCS = bookmark("Docs", "https://docs.example/", "guid-docs");
const WIKI = bookmark("Wiki", "https://wiki.example/", "guid-wiki");

describe("parseChromiumBookmarks", () => {
	test("lists every root's bookmarks in order, with the folder they are in", () => {
		const text = JSON.stringify({
			roots: {
				bookmark_bar: {
					children: [
						url("News", "https://news.example/", "a"),
						folder("Work", folder("Deep", url("Docs", "https://d.example/"))),
						url("No address"),
						folder("Empty"),
					],
				},
				other: { children: [url("Wiki", "https://wiki.example/", "b")] },
				synced: null,
				sync_transaction_version: "5",
			},
		});
		expect(parseChromiumBookmarks(text)).toEqual([
			bookmark("News", "https://news.example/", "a"),
			{ ...bookmark("Docs", "https://d.example/"), bookmarkFolder: "Deep" },
			bookmark("Wiki", "https://wiki.example/", "b"),
		]);
	});

	test("a file without bookmarks has none; one that isn't JSON throws", () => {
		expect(parseChromiumBookmarks("{}")).toEqual([]);
		expect(() => parseChromiumBookmarks('{ "roots": {')).toThrow();
	});
});

describe("bookmarkIds", () => {
	test("a bookmark keeps its id when it is renamed, or others come before it", () => {
		const [docs] = bookmarkIds("chrome", [DOCS]);
		expect(docs).toBe("chrome:guid-docs");
		const later = [NEWS, { ...DOCS, title: "Handbook" }];
		expect(bookmarkIds("chrome", later)[1]).toBe(docs);
	});

	test("the same bookmark in two browsers has two ids", () => {
		expect(bookmarkIds("edge", [DOCS])).not.toEqual(
			bookmarkIds("chrome", [DOCS]),
		);
	});

	test("without the browser's own id, the address counts and not the place", () => {
		const { guid: _, ...old } = DOCS;
		const ids = bookmarkIds("safari", [NEWS, old, { ...old, guid: "" }]);
		expect(ids).toEqual([
			"safari:guid-news",
			"safari:https://docs.example/",
			"safari:https://docs.example/#2",
		]);
		expect(bookmarkIds("safari", [old])).toEqual([ids[1]]);
	});

	test("all ids differ, also if the browser's own don't", () => {
		const ids = bookmarkIds("chrome", [
			NEWS,
			NEWS,
			{ ...DOCS, guid: "guid-news#2" },
			NEWS,
		]);
		expect(ids).toHaveLength(4);
		expect(new Set(ids).size).toBe(4);
	});
});

describe("moveIds", () => {
	const saved = (values) => ({
		shortcuts: {},
		disabledItemIds: [],
		frequencies: {},
		selectionTimestamps: {},
		openingTimestamps: {},
		...values,
	});
	const IDS = newBookmarkIds("chrome", [NEWS, DOCS, WIKI]);

	test("everything saved for a bookmark moves; the rest stays", () => {
		const before = saved({
			shortcuts: { lock: "command+l", Docs_chrome_1: "command+d" },
			disabledItemIds: ["airdrop", "News_chrome_0", "sleep"],
			frequencies: { Docs_chrome_1: 4, Docs_edge_1: 2 },
			selectionTimestamps: { Docs_chrome_1: 1000 },
			openingTimestamps: { Docs_chrome_1: [500, 1000], lock: [1] },
		});
		const copy = structuredClone(before);
		expect(moveIds(before, IDS)).toEqual({
			shortcuts: { lock: "command+l", "chrome:guid-docs": "command+d" },
			disabledItemIds: ["airdrop", "chrome:guid-news", "sleep"],
			frequencies: { "chrome:guid-docs": 4, Docs_edge_1: 2 },
			selectionTimestamps: { "chrome:guid-docs": 1000 },
			openingTimestamps: { "chrome:guid-docs": [500, 1000], lock: [1] },
		});
		expect(before).toEqual(copy);
	});

	test("an id that no bookmark has now stays: same place with another title, or a place that is gone", () => {
		const shortcuts = { Old_chrome_1: "command+1", Docs_chrome_7: "command+2" };
		expect(moveIds(saved({ shortcuts }), IDS)).toEqual({});
	});

	test("a value the new id already has wins, also an empty shortcut", () => {
		const moved = moveIds(
			saved({
				shortcuts: { Docs_chrome_1: "command+d", "chrome:guid-docs": "" },
				disabledItemIds: ["chrome:guid-docs", "Docs_chrome_1"],
				frequencies: { Docs_chrome_1: 9, "chrome:guid-docs": 1 },
			}),
			IDS,
		);
		expect(moved).toEqual({
			shortcuts: { "chrome:guid-docs": "" },
			disabledItemIds: ["chrome:guid-docs"],
			frequencies: { "chrome:guid-docs": 1 },
		});
	});

	test("once moved, or moved in only one of the files, the rest still moves and nothing moves twice", () => {
		const half = saved({
			shortcuts: { "chrome:guid-docs": "command+d" },
			frequencies: { Docs_chrome_1: 4 },
		});
		const moved = moveIds(half, IDS);
		expect(moved).toEqual({ frequencies: { "chrome:guid-docs": 4 } });
		expect(moveIds({ ...half, ...moved }, IDS)).toEqual({});
	});

	test("two bookmarks with the same title keep what is theirs", () => {
		const ids = newBookmarkIds("safari", [DOCS, { ...DOCS, guid: "second" }]);
		const shortcuts = {
			Docs_safari_0: "command+1",
			Docs_safari_1: "command+2",
		};
		expect(moveIds(saved({ shortcuts }), ids)).toEqual({
			shortcuts: {
				"safari:guid-docs": "command+1",
				"safari:second": "command+2",
			},
		});
	});
});
