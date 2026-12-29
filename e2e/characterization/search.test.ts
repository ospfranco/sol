// Characterization: app search and launch, keyboard navigation and the
// web-search fallback, as Sol behaves today, bugs included (each marked "Today:"). More on matching and ranking: src/lib/searchRanking.test.js. The
// web-search row a query without results shows: web-search-row.test.ts.

import { describe, expect, test } from "bun:test";
import { setupSol } from "../driver";

const sol = setupSol();

const CALENDAR_APPS = {
	apps: [
		{ name: "Calendar", path: "/System/Applications/Calendar.app" },
		{ name: "Calculator", path: "/System/Applications/Calculator.app" },
		{ name: "Notion Calendar", path: "/Applications/Notion Calendar.app" },
	],
};

/** Replaces the query, as selecting the field's text and typing over it would. */
async function search(query: string) {
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().settled();
}

describe("app search and launch", () => {
	test("an app is listed by name; Enter opens it and hides Sol @smoke", async () => {
		await sol().type("safari");
		await sol().expectRow(0, { text: "Safari" });
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openFile", path: /\/Applications\/Safari\.app\/?$/ },
			{ kind: "hide" },
		]);
	});

	test("the selected row says what kind of item it is", async () => {
		await sol().reset({
			config: {
				customItems: [
					{ id: "team-wiki", name: "Team Wiki", icon: "Book", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" },
				],
			},
			scripts: { "hello.sh": "# name: Say Hello\necho hello\n" },
		});
		for (const [query, name, kind] of [
			["safari", "Safari", "Application"],
			["downloads", "Downloads", "Command"],
			["trackpad", "Trackpad", "System Settings"],
			["team wiki", "Team Wiki", "Quick Link"],
			["say hello", "Say Hello", "Script"],
			["qwxzv", 'Search Google for "qwxzv"', "Web"],
		]) {
			await search(query);
			expect(await sol().expectRow(0, { text: name })).toContain(kind);
		}
		await search("s");
		await sol().expectElement("search-row-1");
		const kinds = ["Application", "Command", "System Settings", "Quick Link", "Script"];
		expect((await sol().textsOf("search-row-1"))?.filter((text) => kinds.includes(text))).toEqual([]);
	});

	test("an app shows its localized name and is found by it and by its initials", async () => {
		await sol().reset({
			apps: [
				{
					name: "Visual Studio Code",
					path: "/Applications/Visual Studio Code.app",
					localizedName: "Code",
				},
			],
		});
		await sol().type("vsc");
		await sol().expectRow(0, { text: "Code" });
		await search("code");
		await sol().expectRow(0, { text: "Code" });
	});

	test("prefix matches list alphabetically until one is used; then it comes first", async () => {
		await sol().reset(CALENDAR_APPS);
		await sol().type("cal");
		await sol().expectRow(0, { text: "Calculator" });
		await sol().expectRow(1, { text: "Calendar" });
		await sol().expectRow(2, { text: "Notion Calendar" });
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openFile", path: /^\/System\/Applications\/Calendar\.app\/?$/ },
		]);
		await sol().show();
		await search("cal");
		await sol().expectRow(0, { text: "Calendar" });
		await sol().expectRow(1, { text: "Calculator" });
	});

	test("a row that moves up while typing is known by its new place, and a click runs it", async () => {
		await sol().reset(CALENDAR_APPS);
		await sol().type("c"); // commands with a C are listed too, above Notion Calendar
		await sol().settled();
		await sol().type("al");
		await sol().expectRow(0, { text: "Calculator" });
		await sol().expectRow(1, { text: "Calendar" });
		await sol().expectRow(2, { text: "Notion Calendar" });
		await sol().click({ text: "Notion Calendar" });
		await sol().expectEffects([
			{ kind: "openFile", path: /^\/Applications\/Notion Calendar\.app\/?$/ },
		]);
	});

	test("an app much used lately comes first, by the usage saved in state.json", async () => {
		const notion = "file:///Applications/Notion%20Calendar.app/";
		const calendar = "file:///System/Applications/Calendar.app/";
		await sol().reset({
			...CALENDAR_APPS,
			state: {
				frequencies: { [notion]: 20, [calendar]: 1 },
				selectionTimestamps: {
					[notion]: Date.parse("2026-12-18T10:00:00Z"),
					[calendar]: Date.parse("2026-10-20T10:00:00Z"),
				},
			},
		});
		await sol().type("cal");
		await sol().expectRow(0, { text: "Notion Calendar" });
		await sol().expectRow(1, { text: "Calendar" });
		await sol().expectRow(2, { text: "Calculator" });
	});

	test("a much-used app that only has the letters in order ranks below a word start", async () => {
		const tropical = "file:///Applications/Tropical.app/";
		await sol().reset({
			apps: [
				{ name: "Tropical", path: "/Applications/Tropical.app" },
				{ name: "Notion Calendar", path: "/Applications/Notion Calendar.app" },
			],
			state: {
				frequencies: { [tropical]: 20 },
				selectionTimestamps: { [tropical]: Date.parse("2026-12-18T10:00:00Z") },
			},
		});
		await sol().type("cal");
		await sol().expectRow(0, { text: "Notion Calendar" });
		await sol().expectRow(1, { text: "Tropical" });
	});

	test("after a restart, earlier openings still count, not only the last one @relaunch", async () => {
		await sol().reset({
			apps: [
				{ name: "Notes Max", path: "/Applications/Notes Max.app" },
				{ name: "Notes Pro", path: "/Applications/Notes Pro.app" },
			],
		});
		// Both twice. Max most recently, but its other opening was long ago.
		for (const [name, day] of [
			["Notes Max", "2026-08-01"],
			["Notes Pro", "2026-12-10"],
			["Notes Pro", "2026-12-11"],
			["Notes Max", "2026-12-18"],
		]) {
			await sol().clock({ set: `${day}T10:00:00Z` });
			await sol().show();
			await search(name);
			await sol().expectRow(0, { text: name });
			const mark = await sol().effectsMark();
			await sol().press("enter");
			await sol().expectEffects([{ kind: "openFile" }], { since: mark });
		}

		await sol().relaunch(); // back at the fixture's time, 2026-12-19

		await search("notes");
		await sol().expectRow(0, { text: "Notes Pro" });
		await sol().expectRow(1, { text: "Notes Max" });
	}, 30_000);
});

describe("keyboard navigation", () => {
	test("Enter on the empty search does nothing", async () => {
		const mark = await sol().effectsMark();
		await sol().press("enter");
		await sol().settled();
		expect(await sol().effects(mark)).toEqual([]);
		// Sol is still there, on the search.
		await sol().type("sol settings");
		await sol().expectRow(0, { text: "Sol Settings" });
	});

	test("Down and Up move the selection; Enter runs the selected row @smoke", async () => {
		await sol().reset(CALENDAR_APPS);
		await sol().type("cal");
		await sol().expectRow(0, { text: "Calculator" });
		await sol().expectRow(1, { text: "Calendar" });
		await sol().expectRow(2, { text: "Notion Calendar" });
		await sol().press("down");
		await sol().press("up");
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /\/Applications\/Calendar\.app/ }, { kind: "hide" }]);
	});

	test("Ctrl+N and Ctrl+P move the selection like Down and Up", async () => {
		await sol().reset(CALENDAR_APPS);
		await sol().type("cal");
		await sol().expectRow(2, { text: "Notion Calendar" });
		await sol().press("ctrl+n");
		await sol().press("ctrl+p");
		await sol().press("ctrl+n");
		await sol().settled();
		// The letters never reach the field.
		expect(await sol().textsOf("search-input")).toContain("cal");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /\/Applications\/Calendar\.app/ }]);
	});

	test("Escape hides Sol and clears the query", async () => {
		await sol().type("note");
		await sol().expectRow(0, { text: "Notes" });
		await sol().press("escape");
		await sol().expectEffects([{ kind: "hide" }]);
		await sol().show();
		await sol().expectElement("search-input", { text: "" });
		await sol().expectGone("search-row-0");
	});

	test("Up in an empty list recalls the last query run", async () => {
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter"); // a web search: the query goes into the history
		await sol().expectEffects([{ kind: "hide" }]);
		await sol().show();
		await sol().settled();
		await sol().press("up");
		await sol().expectElement("search-input", { text: "qwxzv" });
	});

	test("Up on the first row leaves typed text alone", async () => {
		await sol().reset({ state: { history: ["older query", "safari"] } });
		await sol().type("note");
		await sol().expectRow(0, { text: "Notes" });
		await sol().press("up");
		await sol().settled();
		expect(await sol().textsOf("search-input")).toContain("note");
		await sol().expectRow(0, { text: "Notes" });
	});

	test("Up again recalls older queries, until the recalled text is edited", async () => {
		await sol().reset({ state: { history: ["note", "safari"] } });
		await sol().press("up");
		await sol().expectElement("search-input", { text: "safari" });
		await sol().press("up");
		await sol().expectElement("search-input", { text: "note" });
		await sol().type("s");
		await sol().press("up");
		await sol().settled();
		expect(await sol().textsOf("search-input")).toContain("notes");
		// Emptied: from the last query again.
		await sol().press("cmd+a");
		await sol().press("delete");
		await sol().expectElement("search-input", { text: "" });
		await sol().press("up");
		await sol().expectElement("search-input", { text: "safari" });
	});

	test("Up leaves a recalled calculation alone once Sol was hidden", async () => {
		await sol().reset({ state: { history: ["2+2", "safari"] } });
		await sol().press("up");
		await sol().press("up");
		await sol().expectElement("search-temporary-result", { text: "4" });
		await sol().hide();
		await sol().show();
		await sol().expectElement("search-input", { text: "2+2" });
		await sol().press("up");
		await sol().settled();
		expect(await sol().textsOf("search-input")).toContain("2+2");
	});

	test("Today: ⌘1–⌘9 do nothing (swallowed, no action, no digit typed)", async () => {
		await sol().type("note");
		await sol().expectRow(0, { text: "Notes" });
		const mark = await sol().effectsMark();
		for (const digit of ["1", "2", "5", "9"]) await sol().press(`cmd+${digit}`);
		await sol().settled();
		expect(await sol().effects(mark)).toEqual([]);
		expect(await sol().textsOf("search-input")).toContain("note");
		await sol().expectRow(0, { text: "Notes" });
	});

	test("with a disabled item, Down stays on the last row and Enter opens it", async () => {
		await sol().reset({
			...CALENDAR_APPS,
			config: { disabledItemIds: ["file:///Applications/Notion%20Calendar.app/"] },
		});
		await sol().type("calendar");
		await sol().expectRow(0, { text: "Calendar" });
		await sol().expectGone("search-row-1");
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /\/Calendar\.app/ }]);
		// Without the disabled item, the last row is that one.
		await sol().reset(CALENDAR_APPS);
		await sol().type("calendar");
		await sol().expectRow(1, { text: "Notion Calendar" });
		await sol().press("down");
		await sol().press("down");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openFile", path: /\/Notion Calendar\.app/ }]);
	});
});

describe("web-search fallback", () => {
	test("Enter with no results searches the web with Google and hides Sol @smoke", async () => {
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://google.com/search?q=qwxzv" },
			{ kind: "hide" },
		]);
	});

	test("the search engine from the settings is used", async () => {
		await sol().reset({ config: { searchEngine: "duckduckgo" } });
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://duckduckgo.com/?q=qwxzv" },
		]);
	});

	test("a custom search URL gets the encoded query", async () => {
		await sol().reset({
			config: {
				searchEngine: "custom",
				customSearchUrl: "https://search.example.com/?q=%s",
			},
		});
		await sol().type("hello world");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://search.example.com/?q=hello%20world" },
		]);
	});

	test("an invalid custom search URL shows an error toast and opens nothing", async () => {
		await sol().reset({
			config: { searchEngine: "custom", customSearchUrl: "not a url" },
		});
		await sol().type("qwxzv");
		await sol().settled();
		await sol().press("enter");
		await sol().expectEffects([
			{ kind: "toast", variant: "error", text: /^Invalid search URL/ },
			{ kind: "hide" },
		]);
		expect((await sol().effects()).map((e) => e.kind)).not.toContain("openURL");
	});

	test("⌘Enter searches the web even when there are results", async () => {
		await sol().type("safari");
		await sol().expectRow(0, { text: "Safari" });
		await sol().press("cmd+enter");
		await sol().expectEffects([
			{ kind: "openURL", url: "https://google.com/search?q=safari" },
			{ kind: "hide" },
		]);
		expect((await sol().effects()).map((e) => e.kind)).not.toContain("openFile");
	});
});

describe("the height of the window", () => {
	const [ROW, FIELD_AND_FOOTER, FULL] = [48, 114, 450];

	/** In points: the screenshot is as wide as the window, which is 700. */
	async function height() {
		await sol().settled();
		const shot = await sol().screenshot();
		return (shot.height * 700) / shot.width;
	}

	test("follows the results, up to seven rows; an answer is as high as two", async () => {
		await search("qwxzv"); // one row, which offers the web search
		expect(await height()).toBe(FIELD_AND_FOOTER + ROW);
		await search("2+2");
		expect(await height()).toBe(FIELD_AND_FOOTER + 2 * ROW);
		await search("151.101.193.140"); // Open URL, then the number it also is
		await sol().expectRow(0, { text: "Open URL" });
		await sol().expectElement("search-temporary-result");
		await sol().expectGone("search-row-2");
		expect(await height()).toBe(FIELD_AND_FOOTER + 3 * ROW);
		await search(":train2");
		await sol().expectRow(0, { text: ":train2:" });
		await sol().expectGone("search-row-1");
		expect(await height()).toBe(FIELD_AND_FOOTER + ROW);
		await search("s");
		await sol().expectElement("search-row-6");
		expect(await height()).toBe(FULL);
	});

	test("is full while a question shows", async () => {
		await sol().reset({ config: { shortcuts: { empty_trash: "command+option+3" } } });
		await search("qwxzv");
		await sol().hotkey("empty_trash");
		await sol().waitForText("Clear Trash");
		expect(await height()).toBe(FULL);
		await sol().press("escape");
		await sol().settled();
		expect(await height()).toBe(FIELD_AND_FOOTER + ROW);
	});
});
