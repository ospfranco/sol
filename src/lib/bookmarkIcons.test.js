import { expect, test } from "bun:test";
import { canReadIcon, keepIcons, RETRY_AFTER_MS } from "./bookmarkIcons";

test("a bookmark read again keeps its icon, or that it has none; another browser's doesn't count", () => {
	const previous = [
		{ url: "https://a.example", iconFolder: "/chrome", favicon: "data:a" },
		{ url: "https://b.example", iconFolder: "/chrome", favicon: null },
	];
	const again = [
		{ url: "https://b.example", iconFolder: "/chrome" },
		{ url: "https://a.example", iconFolder: "/safari" },
		{ url: "https://new.example", iconFolder: "/chrome" },
		{ url: "https://a.example", iconFolder: "/chrome" },
	];
	keepIcons(again, previous);
	expect(again.map((b) => b.favicon)).toEqual([null, undefined, undefined, "data:a"]);
});

test("a read that failed is remembered with the bookmark, and tried again after a while", () => {
	const failed = { url: "https://a.example", iconFolder: "/chrome", iconFailedAt: 1000 };
	const again = [{ url: "https://a.example", iconFolder: "/chrome" }];
	keepIcons(again, [failed]);
	expect(canReadIcon(again[0], 1000)).toBe(false);
	expect(canReadIcon(again[0], 999 + RETRY_AFTER_MS)).toBe(false);
	expect(canReadIcon(again[0], 1000 + RETRY_AFTER_MS)).toBe(true);
});

test("an icon is read once, and only for an address", () => {
	expect(canReadIcon({ url: "https://a.example" }, 0)).toBe(true);
	expect(canReadIcon({ url: "https://a.example", favicon: "data:a" }, 0)).toBe(false);
	expect(canReadIcon({ url: "https://a.example", favicon: null }, 0)).toBe(false);
	for (const url of [5, true, {}, null, undefined]) {
		expect(canReadIcon({ url }, 0)).toBe(false);
	}
});
