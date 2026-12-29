// The row Sol shows when a query has no results: "Search <engine> for "<query>"" (spec 3). What
// Enter opens: search.test.ts; an engine chosen in the settings: settings.test.ts.

import { describe, expect, test } from "bun:test";
import { decodePng, setupSol, waitFor, COMMAND } from "../driver";

const sol = setupSol();

/** Replaces the query, as selecting the field's text and typing over it would. */
async function search(query: string) {
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().settled();
}

/** Any "Search … for …" text on screen. */
async function fallbackTexts() {
	const tree = await sol().tree();
	return tree.filter((n) => !n.hidden && /^Search .+ for "/.test(n.text ?? "")).map((n) => n.text);
}

/** The panel's pixels, one number per pixel. */
async function pixels() {
	const { rgba } = decodePng((await sol().screenshot()).png);
	const view = new DataView(rgba.buffer, rgba.byteOffset, rgba.byteLength);
	return Array.from({ length: rgba.length / 4 }, (_, i) => view.getUint32(i * 4));
}

describe("web-search row", () => {
	test("no results: one row, without [ ]", async () => {
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		await sol().expectGone("search-row-1");
		expect((await sol().tree()).map((n) => n.text)).not.toContain("[ ]");
	});

	test("the footer says what Enter does, and the other keys while ⌘ is held", async () => {
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		expect(await sol().expectElement("search-footer", { text: "Search" })).toEqual(["More", "⌘", "Search", "⏎"]);
		await sol().key(COMMAND);
		expect(await sol().expectElement("search-footer", { text: "Translate" })).toEqual(["Translate", "⇧", "⏎", "Search", "⏎"]);
		await sol().hide(); // lets go of ⌘
		await sol().show();
		await search("safari");
		await sol().expectRow(0, { text: "Safari" });
		expect(await sol().expectElement("search-footer", { text: "Open" })).toEqual(["More", "⌘", "Open", "⏎"]);
		await sol().key(COMMAND);
		expect(await sol().expectElement("search-footer", { text: "Translate" })).toEqual([
			"Translate", "⇧", "⏎", "Search the web", "⌘", "⏎", "Open", "⏎",
		]);
	});

	test("⌘Enter on the web-search row searches the web and hides Sol", async () => {
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		await sol().press("cmd+enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://google.com/search?q=qwxzv" },
			{ kind: "hide" },
		]);
	});

	test("clicking the web-search row searches the web and hides Sol", async () => {
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		await sol().click("search-row-0");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://google.com/search?q=qwxzv" },
			{ kind: "hide" },
		]);
	});

	test("a long query is cut in the web-search row; the search gets all of it", async () => {
		const query = "qwxzv ".repeat(10).trim();
		await sol().type(query);
		await sol().expectRow(0, { text: /^Search Google for "qwxzv qwxzv [qwxzv ]*…"$/ });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openURL", url: `https://google.com/search?q=${encodeURIComponent(query)}` },
		]);
	});

	test("the web-search row names a custom engine by its host, and Enter opens its URL", async () => {
		await sol().reset({
			config: { searchEngine: "custom", customSearchUrl: "https://www.example.com/find?q=%s" },
		});
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search example.com for "qwxzv"' });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://www.example.com/find?q=qwxzv" }]);
	});

	test("the web-search row says `the web` for an invalid custom URL", async () => {
		await sol().reset({ config: { searchEngine: "custom", customSearchUrl: "not a url" } });
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search the web for "qwxzv"' });
	});

	// Google's logo is an image, which the tree doesn't show; the other engines get a 🔍.
	test("the web-search row's icon follows the engine", async () => {
		await sol().type("qwxzv");
		expect(await sol().expectRow(0, { text: 'Search Google for "qwxzv"' })).not.toContain("🔍");
		await sol().reset({ config: { searchEngine: "bing" } });
		await sol().type("qwxzv");
		expect(await sol().expectRow(0, { text: 'Search Bing for "qwxzv"' })).toContain("🔍");
	});

	test("an app, a calculator result and Open URL count as results: no web-search row", async () => {
		// The queries match nothing else, so the row would show if these didn't count.
		for (const [query, row] of [["safari", "Safari"], ["9*9", "81"], ["qwxzv.com", "Open URL"]]) {
			await search("qwxzv");
			await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
			await search(query);
			await sol().expectRow(0, { text: row });
			await sol().expectGone("search-row-1");
			expect(await fallbackTexts()).toEqual([]);
		}
	});

	test("an empty query shows neither the web-search row nor [ ]", async () => {
		await sol().type("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		await sol().press("cmd+a");
		await sol().press("backspace");
		await sol().expectElement("search-input", { text: "" });
		await sol().expectGone("search-row-0");
		expect(await fallbackTexts()).toEqual([]);
		expect((await sol().tree()).map((n) => n.text)).not.toContain("[ ]");
	});

	// The tree doesn't show the selection, so this looks at the pixels: the highlight's colour is
	// what most of row 0 loses when Down moves on to row 1.
	test("the web-search row is highlighted, and stays so after Down", async () => {
		await sol().type("wi-fi password");
		await sol().expectRow(1, { text: "Reveal Wi-Fi Password" });
		await sol().settled();
		const first = await pixels();
		await sol().press("down");
		await sol().settled();
		const [highlight, size] = await waitFor(async () => {
			const second = await pixels();
			const changed = [...first.keys()].filter((i) => first[i] !== second[i]);
			// The upper half is row 0, which loses the highlight; the lower half is row 1, which gains it.
			const colors = new Map<number, number>();
			for (const i of changed.slice(0, changed.length / 2)) {
				colors.set(first[i], (colors.get(first[i]) ?? 0) + 1);
			}
			const [top] = [...colors].sort((a, b) => b[1] - a[1]);
			return top && top[1] > first.length / 50 ? top : undefined;
		}, "Down to move the highlight");
		const highlighted = async () =>
			(await pixels()).filter((color) => color === highlight).length > size / 2 ? true : undefined;
		await search("qwxzv");
		await sol().expectRow(0, { text: 'Search Google for "qwxzv"' });
		await waitFor(highlighted, "the web-search row to be highlighted");
		await sol().press("down");
		await sol().settled();
		await waitFor(highlighted, "the web-search row to stay highlighted after Down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: "https://google.com/search?q=qwxzv" }]);
	});
});
