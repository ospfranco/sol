// Characterization (spec 0, step 3): app search and launch, keyboard navigation and the
// web-search fallback, as Sol behaves today, bugs included (each marked "Today:" and listed
// in docs/fork/e2e-step3.md). More on matching and ranking: src/lib/searchRanking.test.js. The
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

	test("Today: with a disabled item, Down moves past the last row and Enter then does nothing", async () => {
		// keystroke.store bounds Down by all matches, the disabled one included.
		await sol().reset({
			...CALENDAR_APPS,
			config: { disabledItemIds: ["file:///Applications/Notion%20Calendar.app/"] },
		});
		await sol().type("calendar");
		await sol().expectRow(0, { text: "Calendar" });
		await sol().expectGone("search-row-1");
		await sol().press("down");
		await sol().press("enter");
		await sol().settled();
		expect(await sol().effects()).toEqual([]);
		// Without the disabled item, Down stops at the last row and Enter runs it.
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
