// Browser bookmarks: what changed in a browser is there the next time Sol opens, and what the user set
// for a bookmark stays with it, whatever comes before it in the browser's list.

import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { setupSol, waitFor } from "../driver";

const sol = setupSol();

const CHROME = "e2e/home/Library/Application Support/Google/Chrome/Default/Bookmarks";
const EDGE = "e2e/home/Library/Application Support/Microsoft Edge/Default/Bookmarks";
const SAFARI = "e2e/home/Library/Safari/Bookmarks.plist";

type Bookmark = { name: string; url: string; guid: string };
const NEWS = { name: "Morning news", url: "https://news.example/", guid: "0a000000-0000-4000-8000-000000000001" };
const DOCS = { name: "Handbook", url: "https://docs.example/", guid: "0a000000-0000-4000-8000-000000000002" };
/** Another one with the same name. */
const OTHER = { name: "Handbook", url: "https://other.example/", guid: "0a000000-0000-4000-8000-000000000003" };

const chromium = (...bookmarks: Bookmark[]) =>
	JSON.stringify({ roots: { bookmark_bar: { children: bookmarks.map((bookmark) => ({ type: "url", ...bookmark })) } } });

const safari = (...bookmarks: Bookmark[]) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Children</key><array>${bookmarks
	.map(
		({ name, url, guid }) => `<dict><key>URLString</key><string>${url}</string>
<key>URIDictionary</key><dict><key>title</key><string>${name}</string></dict>
<key>WebBookmarkUUID</key><string>${guid}</string></dict>`,
	)
	.join("")}</array></dict></plist>`;

function put(path: string, content: string) {
	const file = join(sol().configRoot, path);
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, content);
}

async function reopen() {
	await sol().hide();
	await sol().show();
}

/** Replaces the query, and waits until the bookmark with this name is the first row. */
async function find(name: string) {
	await sol().press("cmd+a");
	await sol().type(name);
	await sol().expectRow(0, { text: name });
	await sol().expectRow(0, { text: "Browser Bookmark" });
}

describe("bookmarks", () => {
	test("one added while Sol runs is found the next time it opens, also with Full Disk Access", async () => {
		await sol().reset({ files: { [SAFARI]: safari(NEWS), [CHROME]: chromium(NEWS) } });
		await reopen();
		put(CHROME, chromium(NEWS, DOCS));
		await reopen();
		await find("Handbook");
		put(SAFARI, safari(NEWS, { ...DOCS, name: "Garden plan" }));
		await reopen();
		await find("Garden plan");
	});

	test("one that is gone from the browser is gone from Sol", async () => {
		await sol().reset({ files: { [SAFARI]: safari(NEWS), [CHROME]: chromium(DOCS) } });
		await find("Handbook");
		put(CHROME, chromium());
		await reopen();
		await sol().type("Handbook");
		await sol().expectRow(0, { text: 'Search Google for "Handbook"' });
	});

	for (const [browser, file, write] of [
		["chrome", CHROME, chromium],
		["edge", EDGE, chromium],
		["safari", SAFARI, safari],
	] as const) {
		test(`a shortcut from before stays with its bookmark when others come before it: ${browser}`, async () => {
			const SHORTCUT = "command+option+d";
			await sol().reset({
				config: { shortcuts: { [`Handbook_${browser}_1`]: SHORTCUT } },
				files: { [file]: write(NEWS, DOCS) },
			});
			await find("Handbook");
			put(file, write(NEWS, OTHER, DOCS));
			await reopen();
			await find("Handbook");
			await sol().expectRow(1, { text: "Handbook" });

			const id = await waitFor(() => {
				const { shortcuts } = JSON.parse(readFileSync(join(sol().configRoot, "config.json"), "utf8"));
				return Object.keys(shortcuts).find((key) => shortcuts[key] === SHORTCUT);
			}, "the shortcut in config.json");
			await sol().hide();
			const mark = await sol().effectsMark();
			await sol().hotkey(id);
			await sol().expectEffects([{ kind: "openURL", url: DOCS.url }], { since: mark });
			await sol().settled();
			expect((await sol().effects(mark)).map(({ kind }) => kind)).toEqual(["openURL"]);
		});
	}
});
