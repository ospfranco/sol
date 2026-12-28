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
	await sol().waitForText("Search Engine");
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
		await sol().reset({ config: { searchEngine: "duckduckgo", customItems: {}, shortcuts: { lock: null } } });
		const [copy, ...others] = copiesOf("config");
		expect(others).toEqual([]);
		expect(JSON.parse(read(copy))).toMatchObject({ customItems: {}, shortcuts: { lock: null } });
		await sol().type("qwxzv");
		await sol().press("enter");
		await sol().expectEffects([{ kind: "openURL", url: /duckduckgo/ }]);
		await saved("state.json", "qwxzv");
	});

	test("an edit by hand survives opening Sol and using it, and Reload Config takes it", async () => {
		await searchFor("qwxzv"); // both files are complete now
		const edited = read("config.json").replace('"google"', '"duckduckgo"');
		expect(edited).toContain("duckduckgo");
		writeFileSync(path("config.json"), edited);
		await searchFor("vzxwq");
		expect(read("config.json")).toBe(edited);

		await sol().show();
		await openSettings();
		await sol().click({ text: "Reload" });
		await sol().waitForText("DuckDuckGo");
		expect(read("config.json")).toBe(edited);
	});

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
