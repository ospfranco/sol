// Characterization: the files Sol saves under the config root (config.json, state.json).

import { describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

/** Who may read and write a saved file, as `ls` and `chmod` count it: "600" is the user only. */
const mode = (name: string) => (statSync(join(sol().configRoot, name)).mode & 0o777).toString(8);

const path = (name: string) => join(sol().configRoot, name);
const read = (name: string) => readFileSync(path(name), "utf8");
const copiesOf = (name: string) => readdirSync(sol().configRoot).filter((file) => file.startsWith(`${name}.backup-`));

/** Searches the web for something, which saves the search history. */
async function searchFor(query: string) {
	await sol().show();
	await sol().type(query);
	await sol().press("enter");
	await saved("state.json", query);
}

/** Waits until the file has `text`. */
const saved = (name: string, text: string) =>
	waitFor(() => (read(name).includes(text) ? true : undefined), `${name} to have ${text}`);

async function openSettings() {
	await sol().type("sol settings");
	await sol().expectRow(0, { text: "Sol Settings" });
	await sol().press("enter");
	await sol().waitForText("Search engine");
	await sol().settled();
}

describe("saved files", () => {
	test("only the user can read them", async () => {
		// Copying a result remembers the query, and saves both files.
		await sol().type("2+2");
		await sol().expectElement("search-temporary-result", { text: "4" });
		await sol().press("enter");
		await sol().expectEffects([{ kind: "hide" }]);
		const modes = await waitFor(() => {
			const now = ["state.json", "config.json"].map(mode);
			return now.includes("644") ? undefined : now;
		}, "both files to be saved");
		expect(modes).toEqual(["600", "600"]);
	});

	test("a config.json with a mistake in it is left alone and copied, and Sol starts and says so @relaunch", async () => {
		const broken = '{ "searchEngine": "bing", oops';
		writeFileSync(path("config.json"), broken);
		await sol().relaunch();
		await sol().expectEffects([{ kind: "toast", variant: "error", text: /config\.json can't be read/ }]);
		await searchFor("qwxzv");
		expect(read("config.json")).toBe(broken);
		expect(copiesOf("config").map(read)).toEqual([broken]);
	}, 30_000);

	test("one value of the wrong type costs only that setting, and the old file is kept", async () => {
		await sol().reset({ config: { searchEngine: "duckduckgo", customItems: {}, shortcuts: 5 } });
		const [copy, ...others] = copiesOf("config");
		expect(others).toEqual([]);
		expect(JSON.parse(read(copy))).toMatchObject({ customItems: {}, shortcuts: 5 });
		expect(mode(copy)).toBe("600");
		await sol().type("qwxzv");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: /duckduckgo/ }]);
		await saved("state.json", "qwxzv");
	});

	test("opening Sol takes an edit by hand and leaves the file alone; Reload config does it in between", async () => {
		await searchFor("qwxzv"); // both files are complete now
		const edited = read("config.json").replace('"google"', '"duckduckgo"');
		expect(edited).toContain("duckduckgo");
		writeFileSync(path("config.json"), edited);
		const mark = await sol().effectsMark();
		await searchFor("vzxwq");
		await sol().expectEffects([{ kind: "openURL", url: /duckduckgo/ }], { since: mark });
		expect(read("config.json")).toBe(edited);

		await sol().show();
		await openSettings();
		const again = edited.replace('"duckduckgo"', '"bing"');
		writeFileSync(path("config.json"), again);
		await sol().click({ text: "Reload" });
		await sol().waitForText("Bing");
		expect(read("config.json")).toBe(again);
	});

	test("a config.json that isn't valid UTF-8 is left alone and copied as it is", async () => {
		// "Café" in Latin-1: read leniently it would parse, and be saved damaged.
		const latin1 = Buffer.from('{ "searchEngine": "bing", "customSearchUrl": "https://example.com/Café?q=%s" }', "latin1");
		await sol().hide();
		writeFileSync(path("config.json"), latin1);
		await sol().show();
		await sol().expectEffects([{ kind: "toast", variant: "error", text: /config\.json can't be read/ }]);
		await openSettings();
		await sol().click({ text: "Google" });
		await sol().waitForText("DuckDuckGo");
		await sol().click({ text: "DuckDuckGo" });
		await sol().settled();
		expect(readFileSync(path("config.json")).equals(latin1)).toBe(true);
		expect(copiesOf("config").map((copy) => readFileSync(path(copy)).equals(latin1))).toEqual([true]);
	});

	test("the copy of a linked file is a file of its own, and only the newest five stay", async () => {
		mkdirSync(path("dotfiles"));
		rmSync(path("config.json"));
		symlinkSync("dotfiles/sol.json", path("config.json"));
		writeFileSync(path("config.backup-mine.json"), "mine");
		const texts = Array.from({ length: 7 }, (_, i) => `{ "searchEngine": "bing", oops ${i}`);
		for (const text of texts) {
			await sol().hide();
			await sol().clock({ advance: 1000 }); // the time is in a copy's name
			writeFileSync(path("dotfiles/sol.json"), text);
			const mark = await sol().effectsMark();
			await sol().show();
			await sol().expectEffects([{ kind: "toast", text: /config\.json can't be read/ }], { since: mark });
		}
		const copies = copiesOf("config").filter((name) => name !== "config.backup-mine.json");
		expect(copies.map(read).sort()).toEqual(texts.slice(2));
		for (const copy of copies) {
			expect(lstatSync(path(copy)).isFile()).toBe(true);
			expect(mode(copy)).toBe("600");
		}
		expect(read("config.backup-mine.json")).toBe("mine");
	});

	test("a linked file with a wrong value is copied before it is saved @relaunch", async () => {
		const original = '{ "searchEngine": "duckduckgo", "customItems": 5 }';
		mkdirSync(path("dotfiles"));
		writeFileSync(path("dotfiles/sol.json"), original);
		rmSync(path("config.json"));
		symlinkSync("dotfiles/sol.json", path("config.json"));
		await sol().relaunch();
		await sol().expectEffects([{ kind: "toast", variant: "error", text: /customItems/ }]);
		await saved("dotfiles/sol.json", '"customItems": []');
		const [copy, ...others] = copiesOf("config");
		expect(others).toEqual([]);
		expect(lstatSync(path(copy)).isFile()).toBe(true);
		expect(read(copy)).toBe(original);
		expect(lstatSync(path("config.json")).isSymbolicLink()).toBe(true);
	}, 30_000);

	test("opening Sol writes nothing when nothing changed", async () => {
		await searchFor("qwxzv");
		await sol().hide();
		const before = ["config.json", "state.json"].map((name) => statSync(path(name)).ino);
		for (let i = 0; i < 2; i++) {
			await sol().show(); // scans the apps again
			await sol().type("safari");
			await sol().expectRow(0, { text: "Safari" });
			await sol().hide();
		}
		// A save writes a new file in place of the old one.
		expect(["config.json", "state.json"].map((name) => statSync(path(name)).ino)).toEqual(before);
	});

	test("a config.json that is a link stays one; what it points to is saved, for the user only", async () => {
		await sol().reset({ files: { "dotfiles/sol.json": read("config.json") } });
		mkdirSync(path("links"));
		symlinkSync("../dotfiles/sol.json", path("links/config.json"));
		rmSync(path("config.json"));
		symlinkSync("links/config.json", path("config.json"));

		await openSettings();
		await sol().click({ text: "Google" });
		await sol().waitForText("DuckDuckGo");
		await sol().click({ text: "DuckDuckGo" });
		await saved("dotfiles/sol.json", "duckduckgo");
		for (const link of ["config.json", "links/config.json"]) expect(lstatSync(path(link)).isSymbolicLink()).toBe(true);
		expect(mode("dotfiles/sol.json")).toBe("600");
	});
});

describe("quick links edited by hand in config.json", () => {
	const WIKI = { id: "team-wiki", name: "Team Wiki", icon: "Apple", color: "#007AFF", text: "https://wiki.example.com", type: "CUSTOM" };

	async function find(name: string) {
		await sol().press("cmd+a");
		await sol().type(name);
		await sol().expectRow(0, { text: name });
	}

	test("a script stays one when it was taken out while its form was open", async () => {
		const script = { ...WIKI, id: "hello", name: "Say Hello", text: 'say "hello"', isApplescript: true };
		await sol().reset({ config: { customItems: [WIKI, script] } });
		await find("Say Hello");
		await sol().press("cmd+e");
		await sol().expectElement("quick-link-name", { text: "Say Hello" });
		await sol().hide();
		writeFileSync(path("config.json"), JSON.stringify({ customItems: [WIKI] }));
		await sol().show();
		await sol().click({ text: "Update" });
		await sol().expectElement("search-input", { text: "" });
		await find("Say Hello");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "appleScript", source: script.text }]);
	});

	test("of two with the same id, deleting one keeps the other", async () => {
		await sol().reset({ config: { customItems: [WIKI, { ...WIKI, name: "Handbook" }] } });
		await find("Handbook");
		await sol().press("shift+backspace");
		await sol().waitForText('Delete "Handbook"');
		await sol().press("enter");
		await waitFor(() => (read("config.json").includes("Handbook") ? undefined : true), "Handbook to be deleted");
		await find("Team Wiki");
	});
});
