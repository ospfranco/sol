// Characterization: settings, and what persists under the config root
// across a relaunch, as Sol behaves today.

import { describe, expect, test } from "bun:test";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

async function search(query: string) {
	await sol().show();
	await sol().settled();
	await sol().press("cmd+a");
	await sol().type(query);
	await sol().settled();
}

async function openSettings() {
	await search("sol settings");
	await sol().expectRow(0, { text: "Sol Settings" });
	await sol().press("enter");
	await sol().waitForText("Search engine");
}

/** Waits until the dropdown has closed on `engine`: it shows that one, not `other`. */
async function engineShown(engine: string, other: string) {
	await waitFor(async () => {
		const texts = (await sol().tree()).filter((n) => !n.hidden).map((n) => n.text);
		return texts.includes(engine) && !texts.includes(other) ? true : undefined;
	}, `the search engine dropdown to show ${engine} only`);
}

/** Searches the web for `query` from the row that offers it; returns what was opened. */
async function webSearch(query: string, row: string) {
	await search(query);
	await sol().expectRow(0, { text: row });
	const mark = await sol().effectsMark();
	await sol().press("enter");
	return sol().expectEffects([{ kind: "openURL" }], { since: mark });
}

describe("settings", () => {
	test("the search engine is chosen from a dropdown in General", async () => {
		await openSettings();
		await sol().click({ text: "Google" });
		await sol().expectElement("dropdown-chosen", { text: "Google" });
		await sol().settled();
		expect((await sol().window()).inputFocused).toBe(false); // too short for a filter
		await sol().waitForText("DuckDuckGo");
		await sol().click({ text: "DuckDuckGo" });
		await engineShown("DuckDuckGo", "Google");
		await sol().click({ text: "DuckDuckGo" });
		await sol().expectElement("dropdown-chosen", { text: "DuckDuckGo" });
		await sol().press("escape");
		await sol().settled();
		const [opened] = await webSearch("qwxzv", 'Search DuckDuckGo for "qwxzv"');
		expect(opened.url).toBe("https://duckduckgo.com/?q=qwxzv");
	});

	test("typing while a global shortcut's question shows doesn't filter an open dropdown", async () => {
		await sol().reset({ config: { shortcuts: { empty_trash: "command+option+3" } } });
		await openSettings();
		await sol().click({ text: "Translation" });
		await sol().click({ text: "German" }); // enough languages for a filter
		await sol().waitForText("Bulgarian");
		await sol().settled(); // its filter has taken the focus
		expect((await sol().window()).inputFocused).toBe(true);
		await sol().hotkey("empty_trash");
		await sol().waitForText("Clear Trash");
		await sol().type("czech");
		await sol().settled();
		await sol().press("escape");
		await sol().settled();
		const texts = (await sol().tree()).filter((n) => !n.hidden).map((n) => n.text);
		expect(texts).not.toContain("Clear Trash");
		expect(texts).toContain("Bulgarian");
		await sol().type("czech"); // now it does
		await waitFor(
			async () => ((await sol().tree()).some((n) => !n.hidden && n.text === "Bulgarian") ? undefined : true),
			"the dropdown to be filtered",
		);
	});

	test("the shortcut recorder is gone after Sol was hidden", async () => {
		const RECORDER = "Enter Key Combination";
		await openSettings();
		await sol().click({ text: "Items" });
		await sol().expectElement("item-shortcut");
		await sol().click("item-shortcut");
		await sol().waitForText(RECORDER);
		await sol().expectEffects([{ kind: "recordShortcut" }]);
		await sol().hide();
		await openSettings();
		await sol().settled();
		expect((await sol().tree()).map((n) => n.text)).not.toContain(RECORDER);
	});

	test("settings and quick links survive a relaunch @relaunch", async () => {
		// The search engine, through the settings.
		await openSettings();
		await sol().click({ text: "Google" });
		await sol().waitForText("DuckDuckGo");
		await sol().click({ text: "DuckDuckGo" });
		await engineShown("DuckDuckGo", "Google");
		await sol().press("escape");
		// A quick link, through its form.
		await search("create quick link");
		await sol().press("enter");
		await sol().expectElement("quick-link-name", { text: "" });
		await sol().settled(); // the Name field has taken the focus
		await sol().type("My Docs");
		await sol().click("quick-link-link");
		await sol().type("https://docs.example.com");
		await sol().click({ text: "Create" });
		await sol().expectElement("search-input", { text: "" }); // back to search

		await sol().relaunch();

		const [opened] = await webSearch("qwxzv", 'Search DuckDuckGo for "qwxzv"');
		expect(opened.url).toBe("https://duckduckgo.com/?q=qwxzv");
		await search("my docs");
		await sol().expectRow(0, { text: "My Docs" });
	}, 30_000);
});
